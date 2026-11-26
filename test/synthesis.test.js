import { test, beforeEach } from 'node:test';
import { equal, match, doesNotMatch, deepEqual, throws, ok } from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Storage } from '../src/storage.js';
import { collectOthers, buildSynthesisPrompt, prepareSynthesis } from '../src/synthesis.js';

let storage;
let sid;

beforeEach(() => {
  storage = new Storage(fs.mkdtempSync(path.join(os.tmpdir(), 'syn-')));
  sid = storage.createSession('Câu hỏi').id;
  // Vòng 1: chatgpt, gemini, perplexity xong
  // Claude được hỏi ở vòng 1 nhưng lỗi; Muse chưa từng được hỏi trong phiên này
  storage.addRound(sid, { question: 'Câu hỏi 1', mode: 'ask', targets: ['chatgpt', 'gemini', 'perplexity', 'claude'] });
  storage.writeAnswer(sid, 1, 'chatgpt', { markdown: 'GPT trả lời V1', status: 'done' });
  storage.writeAnswer(sid, 1, 'gemini', { markdown: 'Gemini trả lời V1', status: 'done' });
  storage.writeAnswer(sid, 1, 'perplexity', { markdown: 'PPLX trả lời V1', status: 'timeout' });
  storage.setAnswerStatus(sid, 1, 'claude', 'error');
  // Vòng 2: gemini xong, perplexity lỗi
  storage.addRound(sid, { question: 'Câu hỏi 2', mode: 'ask', targets: ['gemini', 'perplexity'] });
  storage.writeAnswer(sid, 2, 'gemini', { markdown: 'Gemini trả lời V2', status: 'done' });
  storage.writeAnswer(sid, 2, 'perplexity', { markdown: 'lỗi gì đó', status: 'error' });
  // Vòng 3: bản tổng hợp cũ của gemini
  storage.addRound(sid, { question: '@gemini tổng hợp', mode: 'synthesis', synthesizer: 'gemini', targets: ['gemini'] });
  storage.writeAnswer(sid, 3, 'gemini', { markdown: 'BẢN TỔNG HỢP CŨ', status: 'done' });
});

test('collectOthers for claude: all usable answers from ask rounds, sorted by round', () => {
  const { sections, missing } = collectOthers(storage.getSession(sid), storage, 'claude');
  deepEqual(sections.map((s) => `${s.round}:${s.aiId}`), ['1:chatgpt', '1:gemini', '1:perplexity', '2:gemini']);
  equal(sections[0].question, 'Câu hỏi 1');
  equal(sections[0].name, 'ChatGPT');
  deepEqual(missing, []);
});

test('collectOthers excludes the synthesizer and reports missing members', () => {
  const { sections, missing } = collectOthers(storage.getSession(sid), storage, 'chatgpt');
  ok(sections.every((s) => s.aiId !== 'chatgpt'));
  deepEqual(missing, ['Claude.ai']);
});

test('prompt for claude: headings, no old summary, instruction, timeout marker', () => {
  const { sections, missing } = collectOthers(storage.getSession(sid), storage, 'claude');
  const p = buildSynthesisPrompt({ instruction: 'Claude hãy tổng hợp', sections, missing, synthesizerName: 'Claude.ai' });
  match(p, /^Bạn là Claude\.ai\./);
  match(p, /### Vòng 1 — ChatGPT\n\*\*Câu hỏi:\*\* Câu hỏi 1\n\nGPT trả lời V1/);
  match(p, /### Vòng 2 — Gemini/);
  match(p, /### Vòng 1 — Perplexity \(chưa hoàn chỉnh\)/);
  doesNotMatch(p, /BẢN TỔNG HỢP CŨ/);
  doesNotMatch(p, /lỗi gì đó/);
  match(p, /Yêu cầu của người dùng: Claude hãy tổng hợp/);
  match(p, /4\. Kết luận cuối cùng$/);
  doesNotMatch(p, /Lưu ý: không có câu trả lời từ/);
});

test('prompt mentions missing members', () => {
  const { sections, missing } = collectOthers(storage.getSession(sid), storage, 'chatgpt');
  const p = buildSynthesisPrompt({ instruction: 'x', sections, missing, synthesizerName: 'ChatGPT' });
  match(p, /Lưu ý: không có câu trả lời từ: Claude\.ai/);
  doesNotMatch(p, /GPT trả lời V1/);
});

test('prepareSynthesis throws when no other answers exist', () => {
  const s2 = storage.createSession('rỗng').id;
  storage.addRound(s2, { question: 'q', mode: 'ask', targets: ['claude'] });
  storage.writeAnswer(s2, 1, 'claude', { markdown: 'chỉ claude', status: 'done' });
  throws(
    () => prepareSynthesis({ session: storage.getSession(s2), storage, synthesizer: 'claude', instruction: 'x', threshold: 30000, roundDir: storage.roundDir(s2, 1) }),
    { message: 'Chưa có câu trả lời nào của các AI khác để tổng hợp.' },
  );
});

test('prepareSynthesis inlines text under threshold', () => {
  const r = prepareSynthesis({ session: storage.getSession(sid), storage, synthesizer: 'claude', instruction: 'x', threshold: 30000, roundDir: storage.roundDir(sid, 3) });
  deepEqual(r.attachments, []);
  match(r.text, /GPT trả lời V1/);
});

test('prepareSynthesis attaches all-answers.md over threshold', () => {
  const dir = storage.roundDir(sid, 3);
  const r = prepareSynthesis({ session: storage.getSession(sid), storage, synthesizer: 'claude', instruction: 'Tổng hợp giúp', threshold: 100, roundDir: dir });
  equal(r.attachments.length, 1);
  equal(r.attachments[0], path.join(dir, 'all-answers.md'));
  match(fs.readFileSync(r.attachments[0], 'utf8'), /### Vòng 1 — ChatGPT/);
  doesNotMatch(r.text, /GPT trả lời V1/);
  match(r.text, /tệp đính kèm all-answers\.md/);
  match(r.text, /Yêu cầu của người dùng: Tổng hợp giúp/);
  match(r.text, /4\. Kết luận cuối cùng/);
});

test('missing only lists AIs that were asked in this session (never-asked members are not "missing")', () => {
  const { missing } = collectOthers(storage.getSession(sid), storage, 'gemini');
  deepEqual(missing, ['Claude.ai']);
});
