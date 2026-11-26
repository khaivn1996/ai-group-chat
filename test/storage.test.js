import { test, beforeEach } from 'node:test';
import { equal, match, deepEqual, ok } from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Storage } from '../src/storage.js';

let dir;
let storage;
const fixedNow = () => new Date(2026, 10, 25, 14, 30, 0);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aigc-'));
  storage = new Storage(dir, { now: fixedNow });
});

function tmpFile(name, content = 'x') {
  const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'up-')), 'upload');
  fs.writeFileSync(p, content);
  return { originalname: name, path: p };
}

test('session id from title, unique suffix', () => {
  const s1 = storage.createSession('Thủ đô của Pháp là gì?');
  match(s1.id, /^\d{4}-\d{2}-\d{2}-\d{4}-thu-do-cua-phap-la-gi$/);
  equal(s1.id, '2026-11-25-1430-thu-do-cua-phap-la-gi');
  const s2 = storage.createSession('Thủ đô của Pháp là gì?');
  equal(s2.id, `${s1.id}-2`);
  equal(storage.getSession(s1.id).title, 'Thủ đô của Pháp là gì?');
  deepEqual(storage.getSession(s1.id).chats, { chatgpt: null, gemini: null, claude: null, perplexity: null, muse: null });
});

test('empty title gets generic slug', () => {
  match(storage.createSession('').id, /^2026-11-25-1430-phien$/);
});

test('listSessions newest first', () => {
  const a = storage.createSession('a');
  const later = new Storage(dir, { now: () => new Date(2026, 10, 25, 15, 0, 0) });
  const b = later.createSession('b');
  deepEqual(later.listSessions().map((s) => s.id), [b.id, a.id]);
});

test('addRound writes question.md', () => {
  const s = storage.createSession('q');
  const r = storage.addRound(s.id, { question: 'Câu hỏi 1', mode: 'ask', synthesizer: null, targets: ['chatgpt'] });
  equal(r.no, 1);
  const q = fs.readFileSync(path.join(storage.roundDir(s.id, 1), 'question.md'), 'utf8');
  match(q, /Câu hỏi 1/);
  equal(storage.addRound(s.id, { question: 'Câu 2', mode: 'ask', targets: ['gemini'] }).no, 2);
  ok(fs.existsSync(path.join(dir, s.id, 'round-02')));
});

test('attachment names: unicode, spaces, duplicates', () => {
  const s = storage.createSession('q');
  storage.addRound(s.id, { question: 'q', mode: 'ask', targets: ['chatgpt'] });
  const paths = storage.saveAttachments(s.id, 1, [tmpFile('báo cáo 1.pdf', 'A'), tmpFile('báo cáo 1.pdf', 'B')]);
  equal(path.basename(paths[0]), 'báo cáo 1.pdf');
  equal(path.basename(paths[1]), 'báo cáo 1 (2).pdf');
  equal(fs.readFileSync(paths[0], 'utf8'), 'A');
  equal(fs.readFileSync(paths[1], 'utf8'), 'B');
  ok(path.isAbsolute(paths[0]));
  deepEqual(storage.getSession(s.id).rounds[0].attachments, ['báo cáo 1.pdf', 'báo cáo 1 (2).pdf']);
});

test('attachment name with path separators is sanitized', () => {
  const s = storage.createSession('q');
  storage.addRound(s.id, { question: 'q', mode: 'ask', targets: ['chatgpt'] });
  const [p] = storage.saveAttachments(s.id, 1, [tmpFile('..\\..\\evil:name?.txt')]);
  equal(path.dirname(p), path.join(storage.roundDir(s.id, 1), 'attachments'));
});

test('writeAnswer: ask → <ai>.md, synthesis → summary-<ai>.md, front-matter stripped on read', () => {
  const s = storage.createSession('q');
  storage.addRound(s.id, { question: 'q', mode: 'ask', targets: ['chatgpt'] });
  storage.addRound(s.id, { question: 'tổng hợp', mode: 'synthesis', synthesizer: 'claude', targets: ['claude'] });
  const f1 = storage.writeAnswer(s.id, 1, 'chatgpt', { markdown: '# Trả lời', status: 'done', chatUrl: 'https://chatgpt.com/c/1', warnings: [] });
  equal(path.basename(f1), 'chatgpt.md');
  const f2 = storage.writeAnswer(s.id, 2, 'claude', { markdown: 'Kết luận', status: 'done', chatUrl: 'u', warnings: ['w1'] });
  equal(path.basename(f2), 'summary-claude.md');
  const raw = fs.readFileSync(f1, 'utf8');
  match(raw, /^---\n/);
  match(raw, /ai: chatgpt/);
  match(raw, /status: done/);
  match(raw, /chat_url: https:\/\/chatgpt.com\/c\/1/);
  equal(storage.readAnswerBody(s.id, 1, 'chatgpt'), '# Trả lời');
  equal(storage.readAnswerBody(s.id, 2, 'claude'), 'Kết luận');
  const a = storage.getSession(s.id).rounds[0].answers.chatgpt;
  equal(a.status, 'done');
  equal(a.file, 'round-01/chatgpt.md');
  deepEqual(storage.getSession(s.id).rounds[1].answers.claude.warnings, ['w1']);
});

test('setAnswerStatus and setChatUrl persist', () => {
  const s = storage.createSession('q');
  storage.addRound(s.id, { question: 'q', mode: 'ask', targets: ['gemini'] });
  storage.setAnswerStatus(s.id, 1, 'gemini', 'typing');
  storage.setChatUrl(s.id, 'gemini', 'https://gemini.google.com/app/abc');
  const fresh = JSON.parse(fs.readFileSync(path.join(dir, s.id, 'session.json'), 'utf8'));
  equal(fresh.rounds[0].answers.gemini.status, 'typing');
  equal(fresh.chats.gemini, 'https://gemini.google.com/app/abc');
});

test('interrupted: in-flight statuses become interrupted on restart', () => {
  const s = storage.createSession('q');
  storage.addRound(s.id, { question: 'q', mode: 'ask', targets: ['gemini', 'claude'] });
  storage.setAnswerStatus(s.id, 1, 'gemini', 'typing');
  storage.setAnswerStatus(s.id, 1, 'claude', 'done');
  const restarted = new Storage(dir);
  const r = restarted.getSession(s.id).rounds[0];
  equal(r.answers.gemini.status, 'interrupted');
  equal(r.answers.claude.status, 'done');
});
