import { test, beforeEach, afterEach } from 'node:test';
import { equal, ok, match, deepEqual } from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Storage } from '../src/storage.js';
import { Orchestrator } from '../src/orchestrator.js';
import { createFakeProvider, createFakeHub } from '../src/providers/fake.js';
import { createApp } from '../src/server.js';

const all = ['chatgpt', 'gemini', 'claude', 'perplexity'];
let server;
let base;
let storage;

async function boot({ mode = 'fake', connected = true, delay = {} } = {}) {
  storage = new Storage(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-')));
  const config = { mode, timeoutMs: 5000, stableMs: 10, synthesisAttachThreshold: 30000, enabled: all };
  const providers = Object.fromEntries(all.map((id) => [id, createFakeProvider(id, { delayMs: delay[id] ?? 30 })]));
  const hub = createFakeHub({ connected });
  const orchestrator = new Orchestrator({ storage, providers, hub, config });
  const app = createApp({ storage, orchestrator, hub, config });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
}

afterEach(() => new Promise((resolve) => {
  server.closeAllConnections?.();
  server.close(resolve);
}));

async function newSession(title = 'Phiên thử') {
  const r = await fetch(`${base}/api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title }) });
  equal(r.status, 200);
  return r.json();
}

function postMessage(id, fields = {}, files = []) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  for (const f of files) fd.append('files', new Blob([f.content]), f.name);
  return fetch(`${base}/api/sessions/${id}/messages`, { method: 'POST', body: fd });
}

/** Đọc SSE tới khi gặp event `until`, trả về danh sách event. */
async function readEvents(until, ctl) {
  const res = await fetch(`${base}/api/events`, { signal: ctl.signal });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const events = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = /^event: (.+)$/m.exec(chunk)?.[1];
      const data = /^data: (.+)$/m.exec(chunk)?.[1];
      if (ev) events.push({ ev, data: data ? JSON.parse(data) : null });
      if (ev === until) { ctl.abort(); return events; }
    }
  }
  return events;
}

test('members and status endpoints', async () => {
  await boot();
  const members = await (await fetch(`${base}/api/members`)).json();
  deepEqual(members.map((m) => m.id), [...all, 'muse']);
  ok(members[0].color);
  const st = await (await fetch(`${base}/api/status`)).json();
  equal(st.mode, 'fake');
  equal(st.busy, false);
  equal(st.chrome.connected, true);
});

test('message → 202, SSE until idle, 4 answers done', async () => {
  await boot();
  const s = await newSession();
  const ctl = new AbortController();
  const eventsP = readEvents('idle', ctl);
  await new Promise((r) => setTimeout(r, 50));
  const res = await postMessage(s.id, { text: 'hello' });
  equal(res.status, 202);
  equal((await res.json()).round.no, 1);
  const events = await eventsP;
  ok(events.some((e) => e.ev === 'answer' && e.data.ai === 'claude'));
  const fresh = await (await fetch(`${base}/api/sessions/${s.id}`)).json();
  for (const id of all) equal(fresh.rounds[0].answers[id].status, 'done');
  const list = await (await fetch(`${base}/api/sessions`)).json();
  equal(list[0].id, s.id);
});

test('second message while busy → 409', async () => {
  await boot({ delay: { chatgpt: 300 } });
  const s = await newSession();
  equal((await postMessage(s.id, { text: 'a' })).status, 202);
  const r2 = await postMessage(s.id, { text: 'b' });
  equal(r2.status, 409);
  equal((await r2.json()).error, 'Đang có vòng hỏi chưa xong.');
  await new Promise((r) => setTimeout(r, 400));
});

test('live mode without Chrome → 503', async () => {
  await boot({ mode: 'live', connected: false });
  const s = await newSession();
  const r = await postMessage(s.id, { text: 'a' });
  equal(r.status, 503);
  equal((await r.json()).error, 'Chưa kết nối được Chrome. Hãy chạy npm run chrome.');
});

test('empty message → 400', async () => {
  await boot();
  const s = await newSession();
  equal((await postMessage(s.id, { text: '   ' })).status, 400);
});

test('synthesis with no answers → 400 with message', async () => {
  await boot();
  const s = await newSession();
  const r = await postMessage(s.id, { text: '', forceSynthesis: 'claude' });
  equal(r.status, 400);
  equal((await r.json()).error, 'Chưa có câu trả lời nào của các AI khác để tổng hợp.');
});

test('enabled field limits targets', async () => {
  await boot();
  const s = await newSession();
  const r = await postMessage(s.id, { text: 'q', enabled: JSON.stringify(['gemini']) });
  deepEqual((await r.json()).round.targets, ['gemini']);
  await new Promise((res) => setTimeout(res, 150));
});

test('unicode upload name kept', async () => {
  await boot();
  const s = await newSession();
  const r = await postMessage(s.id, { text: 'xem ảnh' }, [{ name: 'ảnh 1.png', content: 'PNG' }]);
  equal(r.status, 202);
  const { round } = await r.json();
  equal(round.attachments[0], 'ảnh 1.png');
  await new Promise((res) => setTimeout(res, 150));
  const f = await fetch(`${base}/files/${s.id}/round-01/attachments/${encodeURIComponent('ảnh 1.png')}`);
  equal(f.status, 200);
  equal(await f.text(), 'PNG');
});

test('files route blocks traversal', async () => {
  await boot();
  const s = await newSession();
  const r = await fetch(`${base}/files/${s.id}/%2e%2e/%2e%2e/package.json`);
  ok(r.status >= 400);
  const body = await r.text();
  ok(!body.includes('"name"'));
});

test('unknown session → 404', async () => {
  await boot();
  equal((await fetch(`${base}/api/sessions/khong-co`)).status, 404);
});

test('static UI served', async () => {
  await boot();
  const r = await fetch(`${base}/vendor/marked.js`);
  equal(r.status, 200);
  match(r.headers.get('content-type'), /javascript/);
});

import http from 'node:http';

function rawRequest(pathname, { method = 'GET', headers = {}, body } = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('files route: encoded slash in session id cannot escape data dir', async () => {
  await boot();
  const secret = path.join(path.dirname(storage.rootDir), 'secret.txt');
  fs.writeFileSync(secret, 'TOP-SECRET');
  for (const p of ['/files/..%2F/secret.txt', '/files/%2E%2E%2F/secret.txt', '/files/..%5C/secret.txt']) {
    const r = await rawRequest(p);
    ok(r.status >= 400, `${p} → ${r.status}`);
    ok(!r.body.includes('TOP-SECRET'), p);
  }
});

test('session id with traversal rejected on api routes', async () => {
  await boot();
  const r = await rawRequest('/api/sessions/..%2F..%2Fpackage');
  ok(r.status === 400 || r.status === 404);
});

test('foreign Host header rejected (DNS rebinding)', async () => {
  await boot();
  const r = await rawRequest('/api/sessions', { headers: { host: 'evil.example:3777' } });
  equal(r.status, 403);
  const okLocal = await rawRequest('/api/sessions', { headers: { host: 'localhost:3777' } });
  equal(okLocal.status, 200);
});

test('cross-site POST with foreign Origin rejected', async () => {
  await boot();
  const s = await newSession();
  const r = await rawRequest(`/api/sessions/${s.id}/messages`, {
    method: 'POST',
    headers: { host: '127.0.0.1', origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
    body: 'text=hi',
  });
  equal(r.status, 403);
});

test('retry while busy → 409, invalid round/ai → 400', async () => {
  await boot({ delay: { chatgpt: 300 } });
  const s = await newSession();
  await postMessage(s.id, { text: 'a' });
  const busy = await fetch(`${base}/api/sessions/${s.id}/retry/gemini`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ round: 1 }) });
  equal(busy.status, 409);
  await new Promise((r) => setTimeout(r, 450));
  const badAi = await fetch(`${base}/api/sessions/${s.id}/retry/khong-co`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ round: 1 }) });
  equal(badAi.status, 400);
  const badRound = await fetch(`${base}/api/sessions/${s.id}/retry/gemini`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ round: 99 }) });
  equal(badRound.status, 400);
});

function fakeChrome() {
  const calls = [];
  let mode = 'hidden';
  return { calls, mode: () => mode, async setMode(show) { calls.push(show); mode = show ? 'shown' : 'hidden'; } };
}

async function bootWithChrome(chrome, opts = {}) {
  storage = new Storage(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-')));
  const config = { mode: 'live', timeoutMs: 5000, stableMs: 10, synthesisAttachThreshold: 30000, enabled: all };
  const providers = Object.fromEntries(all.map((id) => [id, createFakeProvider(id, { delayMs: opts.delay ?? 30 })]));
  const hub = createFakeHub();
  const orchestrator = new Orchestrator({ storage, providers, hub, config });
  const app = createApp({ storage, orchestrator, hub, config, chrome });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
}

test('status reports chrome window mode', async () => {
  await bootWithChrome(fakeChrome());
  equal((await (await fetch(`${base}/api/status`)).json()).chrome.mode, 'hidden');
});

test('POST /api/chrome switches mode', async () => {
  const chrome = fakeChrome();
  await bootWithChrome(chrome);
  const r = await fetch(`${base}/api/chrome`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ show: true }) });
  equal(r.status, 200);
  equal((await r.json()).mode, 'shown');
  deepEqual(chrome.calls, [true]);
});

test('POST /api/chrome while a round runs → 409', async () => {
  const chrome = fakeChrome();
  await bootWithChrome(chrome, { delay: 300 });
  const s = await newSession();
  await postMessage(s.id, { text: 'a' });
  const r = await fetch(`${base}/api/chrome`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ show: true }) });
  equal(r.status, 409);
  deepEqual(chrome.calls, []);
  await new Promise((res) => setTimeout(res, 400));
});

import { ModelPrefs } from '../src/models.js';

async function bootWithModels({ delay = 30 } = {}) {
  storage = new Storage(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-')));
  const config = { mode: 'fake', timeoutMs: 5000, stableMs: 10, synthesisAttachThreshold: 30000, enabled: all };
  const providers = Object.fromEntries([...all, 'muse'].map((id) => [id, createFakeProvider(id, { delayMs: delay })]));
  const hub = createFakeHub();
  const models = new ModelPrefs(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mp-')), 'models.json'));
  const orchestrator = new Orchestrator({ storage, providers, hub, config, models });
  const app = createApp({ storage, orchestrator, hub, config, models, providers });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  return { models, providers };
}

test('GET /api/models/:ai reads live options + saved preference', async () => {
  const { models } = await bootWithModels();
  models.set('gemini', 'Neon');
  const r = await (await fetch(`${base}/api/models/gemini`)).json();
  equal(r.current, 'Fake Mini');
  deepEqual(r.options.map((o) => o.name), ['Fake Mini', 'Fake Pro', 'Neon']);
  equal(r.preferred, 'Neon');
});

test('POST /api/models/:ai saves preference; null resets; unknown ai → 400', async () => {
  const { models } = await bootWithModels();
  const post = (ai, body) => fetch(`${base}/api/models/${ai}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  equal((await (await post('claude', { name: 'Fake Pro' })).json()).preferred, 'Fake Pro');
  equal(models.get('claude'), 'Fake Pro');
  await post('claude', { name: null });
  equal(models.get('claude'), null);
  equal((await post('khong-co', { name: 'x' })).status, 400);
});

test('GET /api/models while a round runs → 409', async () => {
  await bootWithModels({ delay: 300 });
  const s = await newSession();
  await postMessage(s.id, { text: 'a' });
  equal((await fetch(`${base}/api/models/gemini`)).status, 409);
  await new Promise((res) => setTimeout(res, 400));
});

test('members endpoint includes preferred model', async () => {
  const { models } = await bootWithModels();
  models.set('chatgpt', 'Fake Pro');
  const m = await (await fetch(`${base}/api/members`)).json();
  equal(m.find((x) => x.id === 'chatgpt').model, 'Fake Pro');
  equal(m.find((x) => x.id === 'gemini').model, null);
});

test('status reports code version; POST /api/restart asks the host to restart (409 while busy)', async () => {
  storage = new Storage(fs.mkdtempSync(path.join(os.tmpdir(), 'srv-')));
  const config = { mode: 'fake', timeoutMs: 5000, stableMs: 10, synthesisAttachThreshold: 30000, enabled: all };
  const providers = Object.fromEntries(all.map((id) => [id, createFakeProvider(id, { delayMs: 300 })]));
  const hub = createFakeHub();
  const orchestrator = new Orchestrator({ storage, providers, hub, config });
  let restarts = 0;
  const app = createApp({ storage, orchestrator, hub, config, version: 'v123', onRestart: () => { restarts++; } });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  equal((await (await fetch(`${base}/api/status`)).json()).version, 'v123');
  const s = await newSession();
  await postMessage(s.id, { text: 'a' });
  equal((await fetch(`${base}/api/restart`, { method: 'POST' })).status, 409);
  await new Promise((res) => setTimeout(res, 400));
  equal((await fetch(`${base}/api/restart`, { method: 'POST' })).status, 202);
  await new Promise((res) => setTimeout(res, 100));
  equal(restarts, 1);
});
