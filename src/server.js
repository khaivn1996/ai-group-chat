import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import multer from 'multer';
import { loadConfig, ROOT_DIR } from './config.js';
import { MEMBERS } from './members.js';
import { Storage } from './storage.js';
import { Orchestrator, BusyError } from './orchestrator.js';
import { NO_ANSWERS_MESSAGE } from './synthesis.js';

const CHROME_MISSING = 'Chưa kết nối được Chrome. Hãy chạy npm run chrome.';

/** multer/busboy giải mã tên tệp theo latin1 → đổi lại sang UTF-8 khi cần. */
function fixFileName(name) {
  if (/[^\u0000-ÿ]/.test(name)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('�') ? name : decoded;
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const SESSION_ID_RE = /^[\w-]+$/;

function hostnameOf(value) {
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return null;
  }
}

/** Chặn DNS rebinding (Host lạ) và gửi chéo trang (Origin lạ) — server chỉ phục vụ máy này. */
function localOnly(req, res, next) {
  const host = hostnameOf(req.headers.host ?? '');
  if (!host || !LOCAL_HOSTS.has(host)) return res.status(403).json({ error: 'Chỉ truy cập từ máy này.' });
  const origin = req.headers.origin;
  if (origin && req.method !== 'GET' && req.method !== 'HEAD') {
    const oh = hostnameOf(origin);
    if (!oh || !LOCAL_HOSTS.has(oh)) return res.status(403).json({ error: 'Yêu cầu từ trang khác bị từ chối.' });
  }
  next();
}

function parseEnabled(raw) {
  if (!raw) return undefined;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => MEMBERS.some((m) => m.id === x)) : undefined;
  } catch {
    return undefined;
  }
}

export function createApp({ storage, orchestrator, hub, config, chrome = null, models = null, providers = {}, version = null, onRestart = null }) {
  const app = express();
  const upload = multer({ dest: os.tmpdir(), limits: { fileSize: 50 * 1024 * 1024 } });
  const clients = new Set();

  const broadcast = (event) => (data) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`;
    for (const res of clients) res.write(payload);
  };
  for (const ev of ['status', 'answer', 'round', 'idle', 'progress']) orchestrator.on(ev, broadcast(ev));

  app.use(localOnly);
  app.use(express.json());
  const checkSessionId = (req, res, next, id) =>
    SESSION_ID_RE.test(id) ? next() : res.status(400).json({ error: 'Mã phiên không hợp lệ.' });
  app.param('id', checkSessionId);
  app.param('sessionId', checkSessionId);
  app.use(express.static(path.join(ROOT_DIR, 'public')));
  app.get('/vendor/marked.js', (req, res) => res.sendFile(path.join(ROOT_DIR, 'node_modules/marked/lib/marked.umd.js')));
  app.get('/vendor/purify.js', (req, res) => res.sendFile(path.join(ROOT_DIR, 'node_modules/dompurify/dist/purify.min.js')));

  app.get('/api/members', (req, res) => {
    res.json(MEMBERS.map((m) => ({ id: m.id, name: m.name, color: m.color, enabled: config.enabled.includes(m.id), model: models?.get(m.id) ?? null })));
  });

  app.get('/api/status', (req, res) => {
    res.json({ mode: config.mode, version, chrome: { ...hub.status(), mode: chrome?.mode() ?? null }, busy: orchestrator.busy });
  });

  app.get('/api/sessions', (req, res) => res.json(storage.listSessions()));

  app.post('/api/sessions', (req, res) => res.json(storage.createSession(req.body?.title ?? '')));

  app.get('/api/sessions/:id', (req, res) => res.json(storage.getSession(req.params.id)));

  app.post('/api/sessions/:id/messages', upload.array('files'), (req, res) => {
    const files = (req.files ?? []).map((f) => ({ originalname: fixFileName(f.originalname), path: f.path }));
    const cleanup = () => files.forEach((f) => fs.rm(f.path, { force: true }, () => {}));
    const text = req.body?.text ?? '';
    const forceSynthesis = req.body?.forceSynthesis || null;
    storage.getSession(req.params.id); // 404 nếu không có

    if (!text.trim() && !files.length && !forceSynthesis) {
      cleanup();
      return res.status(400).json({ error: 'Tin nhắn trống.' });
    }
    if (config.mode === 'live' && !hub.status().connected) {
      cleanup();
      return res.status(503).json({ error: CHROME_MISSING });
    }
    const { round, done } = orchestrator.start(req.params.id, {
      text,
      files,
      forceSynthesis,
      enabled: parseEnabled(req.body?.enabled),
    });
    done.catch((err) => console.error('Lỗi vòng hỏi:', err));
    res.status(202).json({ round });
  });

  app.post('/api/sessions/:id/retry/:ai', (req, res) => {
    if (config.mode === 'live' && !hub.status().connected) return res.status(503).json({ error: CHROME_MISSING });
    const roundNo = Number(req.body?.round);
    const session = storage.getSession(req.params.id);
    const round = session.rounds.find((r) => r.no === roundNo);
    if (!MEMBERS.some((m) => m.id === req.params.ai) || !round || !round.targets.includes(req.params.ai)) {
      return res.status(400).json({ error: 'Vòng hoặc AI không hợp lệ.' });
    }
    if (orchestrator.busy) throw new BusyError();
    orchestrator.retry(req.params.id, roundNo, req.params.ai).catch((err) => console.error('Lỗi thử lại:', err));
    res.status(202).json({ ok: true });
  });

  // Model của từng AI: đọc danh sách trực tiếp từ menu chọn model trên trang của AI đó
  const checkAi = (req, res, next) =>
    MEMBERS.some((m) => m.id === req.params.ai) ? next() : res.status(400).json({ error: 'AI không hợp lệ.' });

  app.get('/api/models/:ai', checkAi, async (req, res) => {
    if (orchestrator.busy) throw new BusyError();
    if (config.mode === 'live' && !hub.status().connected) return res.status(503).json({ error: CHROME_MISSING });
    const provider = providers[req.params.ai];
    const live = provider?.getModels ? await provider.getModels(await hub.getPage(req.params.ai)) : null;
    res.json({ current: live?.current ?? null, options: live?.options ?? [], preferred: models?.get(req.params.ai) ?? null });
  });

  app.post('/api/models/:ai', checkAi, (req, res) => {
    if (!models) return res.status(400).json({ error: 'Không hỗ trợ chọn model.' });
    const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : null;
    models.set(req.params.ai, name);
    res.json({ preferred: models.get(req.params.ai) });
  });

  // Ẩn / hiện cửa sổ Chrome của công cụ (hiện để đăng nhập hoặc giải captcha)
  app.post('/api/chrome', async (req, res) => {
    if (!chrome) return res.status(400).json({ error: 'Chế độ thử không dùng Chrome.' });
    if (orchestrator.busy) throw new BusyError();
    await chrome.setMode(Boolean(req.body?.show));
    res.json({ mode: chrome.mode() });
  });

  // Xin khởi động lại (npm start dùng khi phát hiện server đang chạy code cũ)
  app.post('/api/restart', (req, res) => {
    if (!onRestart) return res.status(400).json({ error: 'Không hỗ trợ khởi động lại.' });
    if (orchestrator.busy) throw new BusyError();
    res.status(202).json({ ok: true });
    setTimeout(onRestart, 100);
  });

  app.post('/api/cancel', (req, res) => {
    orchestrator.cancel();
    res.json({ ok: true });
  });

  app.get('/api/events', (req, res) => {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    res.write(': ok\n\n');
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
  });

  app.get('/files/:sessionId/*rest', (req, res, next) => {
    const rest = [].concat(req.params.rest).join('/');
    const dataRoot = path.resolve(storage.rootDir);
    const root = path.resolve(storage.sessionDir(req.params.sessionId));
    const target = path.resolve(root, rest);
    if (!root.startsWith(dataRoot + path.sep) || !target.startsWith(root + path.sep)) return res.status(400).json({ error: 'Đường dẫn không hợp lệ.' });
    res.sendFile(target, (err) => err && next(err));
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof BusyError) return res.status(409).json({ error: err.message });
    if (err.code === 'ENOSESSION' || err.code === 'ENOENT' || err.status === 404) return res.status(404).json({ error: 'Không tìm thấy.' });
    if (err.message === NO_ANSWERS_MESSAGE) return res.status(400).json({ error: err.message });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: err.message });
  });

  return app;
}

async function main() {
  const config = loadConfig();
  // chế độ fake dùng thư mục riêng để không lẫn với dữ liệu thật
  const storage = new Storage(path.join(ROOT_DIR, 'data', config.mode === 'fake' ? 'fake-sessions' : 'sessions'));
  const { getProviders } = await import('./providers/index.js');
  const providers = await getProviders(config.mode);
  let hub;
  let chrome = null;
  if (config.mode === 'fake') {
    const { createFakeHub } = await import('./providers/fake.js');
    hub = createFakeHub();
  } else {
    const { BrowserHub } = await import('./browser.js');
    const { launchChrome, readMode, cdpRunning } = await import('./chrome.js');
    const profileDir = path.join(ROOT_DIR, '.chrome-profile');
    hub = new BrowserHub({ cdpPort: config.cdpPort });
    chrome = {
      mode: () => readMode(profileDir),
      async setMode(show) {
        await launchChrome({ port: config.cdpPort, profileDir, show });
        await hub.connect();
      },
    };
    // tự mở Chrome ẩn nếu chưa chạy → chỉ cần "npm start"
    if (config.autoStartChrome !== false && !(await cdpRunning(config.cdpPort))) {
      try {
        await launchChrome({ port: config.cdpPort, profileDir, show: false });
        console.log('Đã mở Chrome chạy ẩn.');
      } catch (err) {
        console.error('Không mở được Chrome:', err.message);
      }
    }
    await hub.connect();
  }
  const { ModelPrefs } = await import('./models.js');
  const models = new ModelPrefs(path.join(ROOT_DIR, 'data', config.mode === 'fake' ? 'fake-models.json' : 'models.json'));
  const orchestrator = new Orchestrator({ storage, providers, hub, config, models });
  const { codeVersion, RESTART_EXIT_CODE } = await import('./version.js');
  const app = createApp({
    storage, orchestrator, hub, config, chrome, models, providers,
    version: codeVersion(),
    onRestart: () => {
      console.log('Khởi động lại theo yêu cầu…');
      process.exit(RESTART_EXIT_CODE);
    },
  });
  app.listen(config.port, '127.0.0.1', () => {
    console.log(`AI Group Chat (${config.mode}) đang chạy: http://127.0.0.1:${config.port}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
