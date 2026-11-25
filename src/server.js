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

function parseEnabled(raw) {
  if (!raw) return undefined;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => MEMBERS.some((m) => m.id === x)) : undefined;
  } catch {
    return undefined;
  }
}

export function createApp({ storage, orchestrator, hub, config }) {
  const app = express();
  const upload = multer({ dest: os.tmpdir(), limits: { fileSize: 50 * 1024 * 1024 } });
  const clients = new Set();

  const broadcast = (event) => (data) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`;
    for (const res of clients) res.write(payload);
  };
  for (const ev of ['status', 'answer', 'round', 'idle', 'progress']) orchestrator.on(ev, broadcast(ev));

  app.use(express.json());
  app.use(express.static(path.join(ROOT_DIR, 'public')));
  app.get('/vendor/marked.js', (req, res) => res.sendFile(path.join(ROOT_DIR, 'node_modules/marked/lib/marked.umd.js')));
  app.get('/vendor/purify.js', (req, res) => res.sendFile(path.join(ROOT_DIR, 'node_modules/dompurify/dist/purify.min.js')));

  app.get('/api/members', (req, res) => {
    res.json(MEMBERS.map((m) => ({ id: m.id, name: m.name, color: m.color, enabled: config.enabled.includes(m.id) })));
  });

  app.get('/api/status', (req, res) => {
    res.json({ mode: config.mode, chrome: hub.status(), busy: orchestrator.busy });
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
    orchestrator.retry(req.params.id, roundNo, req.params.ai).catch((err) => console.error('Lỗi thử lại:', err));
    res.status(202).json({ ok: true });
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
    const root = storage.sessionDir(req.params.sessionId);
    const target = path.resolve(root, rest);
    if (!target.startsWith(path.resolve(root) + path.sep)) return res.status(400).json({ error: 'Đường dẫn không hợp lệ.' });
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
  if (config.mode === 'fake') {
    const { createFakeHub } = await import('./providers/fake.js');
    hub = createFakeHub();
  } else {
    const { BrowserHub } = await import('./browser.js');
    hub = new BrowserHub({ cdpPort: config.cdpPort });
    hub.connect();
  }
  const orchestrator = new Orchestrator({ storage, providers, hub, config });
  const app = createApp({ storage, orchestrator, hub, config });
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
