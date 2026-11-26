import { test, beforeEach } from 'node:test';
import { equal, match, deepEqual, rejects, ok, throws } from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Storage } from '../src/storage.js';
import { Orchestrator, BusyError } from '../src/orchestrator.js';
import { createFakeProvider, createFakeHub } from '../src/providers/fake.js';

const all = ['chatgpt', 'gemini', 'claude', 'perplexity'];
const config = { timeoutMs: 5000, stableMs: 10, synthesisAttachThreshold: 30000, enabled: all };

let storage;
let sid;

function make(overrides = {}, cfg = {}) {
  const providers = Object.fromEntries(all.map((id) => [id, createFakeProvider(id, overrides[id] ?? {})]));
  const orch = new Orchestrator({ storage, providers, hub: createFakeHub(), config: { ...config, ...cfg } });
  const events = [];
  orch.on('status', (e) => events.push(e));
  return { orch, providers, events };
}

function upload(name, content = 'img') {
  const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'up-')), 'f');
  fs.writeFileSync(p, content);
  return { originalname: name, path: p };
}

beforeEach(() => {
  storage = new Storage(fs.mkdtempSync(path.join(os.tmpdir(), 'orch-')));
  sid = storage.createSession('test').id;
});

test('4 AIs answer in parallel, files written, chat urls saved', async () => {
  const { orch, events } = make();
  const round = await orch.run(sid, { text: 'câu hỏi' });
  equal(round.no, 1);
  const s = storage.getSession(sid);
  for (const id of all) {
    equal(s.rounds[0].answers[id].status, 'done');
    match(storage.readAnswerBody(sid, 1, id), new RegExp(`${id}: câu hỏi`));
  }
  equal(s.chats.chatgpt, 'fake://chatgpt/chat');
  ok(events.some((e) => e.ai === 'gemini' && e.status === 'typing'));
  equal(orch.busy, false);
});

test('failure isolation: one AI errors, others done', async () => {
  const { orch, events } = make({ gemini: { fail: 'hỏng rồi' } });
  await orch.run(sid, { text: 'q' });
  const a = storage.getSession(sid).rounds[0].answers;
  equal(a.gemini.status, 'error');
  equal(a.gemini.error, 'hỏng rồi');
  for (const id of ['chatgpt', 'claude', 'perplexity']) equal(a[id].status, 'done');
  ok(events.some((e) => e.ai === 'gemini' && e.status === 'error' && e.error === 'hỏng rồi'));
});

test('needs_login: status set, send not called', async () => {
  const { orch, providers } = make({ claude: { state: 'needs_login' } });
  await orch.run(sid, { text: 'q' });
  equal(storage.getSession(sid).rounds[0].answers.claude.status, 'needs_login');
  deepEqual(providers.claude.sent, []);
});

test('timeout keeps partial answer', async () => {
  const { orch } = make({ claude: { hang: true } }, { timeoutMs: 200 });
  await orch.run(sid, { text: 'q' });
  const a = storage.getSession(sid).rounds[0].answers.claude;
  equal(a.status, 'timeout');
  match(storage.readAnswerBody(sid, 1, 'claude'), /partial/);
});

test('busy: second run rejects with BusyError', async () => {
  const { orch } = make({ chatgpt: { delayMs: 200 } });
  const first = orch.run(sid, { text: 'q1' });
  equal(orch.busy, true);
  await rejects(orch.run(sid, { text: 'q2' }), BusyError);
  await first;
});

test('cancel: hanging AI becomes cancelled, run resolves', async () => {
  const { orch } = make({ perplexity: { hang: true } });
  const p = orch.run(sid, { text: 'q' });
  setTimeout(() => orch.cancel(), 100);
  await p;
  const a = storage.getSession(sid).rounds[0].answers;
  equal(a.perplexity.status, 'cancelled');
  equal(a.chatgpt.status, 'done');
  equal(orch.busy, false);
});

test('file refused: done with warning', async () => {
  const { orch, providers } = make({ chatgpt: { rejectFiles: true } });
  await orch.run(sid, { text: 'xem ảnh', files: [upload('a.png')] });
  const a = storage.getSession(sid).rounds[0].answers;
  equal(a.chatgpt.status, 'done');
  deepEqual(a.chatgpt.warnings, ['Không nhận được tệp: a.png']);
  deepEqual(a.gemini.warnings, []);
  equal(path.basename(providers.gemini.attached[0][0]), 'a.png');
});

test('synthesis via "@claude tổng hợp" writes summary and sends other answers', async () => {
  const { orch, providers } = make();
  await orch.run(sid, { text: 'câu hỏi gốc' });
  const round = await orch.run(sid, { text: '@claude tổng hợp giúp tôi' });
  equal(round.mode, 'synthesis');
  ok(fs.existsSync(path.join(storage.roundDir(sid, 2), 'summary-claude.md')));
  const sent = providers.claude.sent.at(-1);
  match(sent, /### Vòng 1 — ChatGPT/);
  match(sent, /Yêu cầu của người dùng: tổng hợp giúp tôi/);
  equal(providers.gemini.sent.length, 1);
});

test('synthesis with nothing to read throws before creating a round', () => {
  const { orch } = make();
  throws(() => orch.start(sid, { text: '@claude tổng hợp' }), { message: 'Chưa có câu trả lời nào của các AI khác để tổng hợp.' });
  equal(storage.getSession(sid).rounds.length, 0);
  equal(orch.busy, false);
});

test('retry an errored AI → done, file overwritten', async () => {
  const { orch, providers } = make({ gemini: { fail: 'lỗi' } });
  await orch.run(sid, { text: 'q' });
  providers.gemini.opts.fail = null;
  await orch.retry(sid, 1, 'gemini');
  equal(storage.getSession(sid).rounds[0].answers.gemini.status, 'done');
  match(storage.readAnswerBody(sid, 1, 'gemini'), /gemini: q/);
});

test('follow-up reuses saved chat url', async () => {
  const { orch, providers } = make();
  await orch.run(sid, { text: 'q1' });
  await orch.run(sid, { text: '@gemini q2' });
  deepEqual(providers.gemini.ensured, [null, 'fake://gemini/chat']);
  equal(storage.getSession(sid).rounds[1].targets.length, 1);
});

test('timeout and cancel press the site stop button', async () => {
  const { orch, providers } = make({ claude: { hang: true } }, { timeoutMs: 200 });
  await orch.run(sid, { text: 'q' });
  equal(providers.claude.stopped, 1);
  equal(providers.chatgpt.stopped, 0);
  const p = orch.run(sid, { text: '@perplexity q2' });
  providers.perplexity.opts.hang = true;
  setTimeout(() => orch.cancel(), 100);
  await p;
  equal(providers.perplexity.stopped, 1);
});

test('round with empty extract after cancel stores empty answer, not stale text', async () => {
  const { orch, providers } = make();
  await orch.run(sid, { text: 'q1' });
  providers.chatgpt.opts.hang = true;
  providers.chatgpt.opts.partial = '';
  const p = orch.run(sid, { text: '@gpt q2' });
  setTimeout(() => orch.cancel(), 100);
  await p;
  equal(storage.getSession(sid).rounds[1].answers.chatgpt.status, 'cancelled');
  equal(storage.readAnswerBody(sid, 2, 'chatgpt'), '');
});

test('timeoutMs 0 = no limit: slow AI still finishes as done', async () => {
  const { orch } = make({ gemini: { delayMs: 400 } }, { timeoutMs: 0 });
  await orch.run(sid, { text: 'chậm' });
  equal(storage.getSession(sid).rounds[0].answers.gemini.status, 'done');
});

import { ModelPrefs } from '../src/models.js';

test('preferred model is applied before sending; failure becomes a warning', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-'));
  const models = new ModelPrefs(path.join(dir, 'models.json'));
  models.set('gemini', 'Neon');
  models.set('claude', 'Không tồn tại');
  const providers = Object.fromEntries(all.map((id) => [id, createFakeProvider(id)]));
  const orch = new Orchestrator({ storage, providers, hub: createFakeHub(), config, models });
  await orch.run(sid, { text: 'q' });
  deepEqual(providers.gemini.modelCalls, ['Neon']);
  deepEqual(providers.chatgpt.modelCalls, []);
  const a = storage.getSession(sid).rounds[0].answers;
  equal(a.gemini.status, 'done');
  deepEqual(a.gemini.warnings, []);
  equal(a.claude.status, 'done');
  deepEqual(a.claude.warnings, ['Không chọn được model "Không tồn tại", đang dùng "Fake Mini"']);
});

test('ModelPrefs persists to disk and null clears', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-')), 'models.json');
  const a = new ModelPrefs(file);
  a.set('chatgpt', 'GPT-6.1 Terra');
  equal(new ModelPrefs(file).get('chatgpt'), 'GPT-6.1 Terra');
  a.set('chatgpt', null);
  equal(new ModelPrefs(file).get('chatgpt'), null);
  deepEqual(new ModelPrefs(file).all(), {});
});
