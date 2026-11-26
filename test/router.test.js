import { test } from 'node:test';
import { deepEqual, equal } from 'node:assert/strict';
import { parseMessage } from '../src/router.js';
import { MEMBERS } from '../src/members.js';
import { loadConfig } from '../src/config.js';

const all = ['chatgpt', 'gemini', 'claude', 'perplexity'];

test('members: the four originals plus Muse', () => {
  deepEqual(MEMBERS.map((m) => m.id), [...all, 'muse']);
  equal(MEMBERS.find((m) => m.id === 'muse').url, 'https://muse.ai/');
});

test('@muse mention targets Muse', () => {
  deepEqual(parseMessage('@muse lên kế hoạch giúp', { enabled: all }).targets, ['muse']);
});

test('loadConfig reads defaults and --fake flag', () => {
  const c = loadConfig('config.json', { argv: ['node', 'x', '--fake'], env: {} });
  equal(c.mode, 'fake');
  equal(c.port, 3777);
  equal(c.timeoutMs, 0);
  equal(loadConfig('config.json', { argv: [], env: { AIGC_MODE: 'fake' } }).mode, 'fake');
  equal(loadConfig('config.json', { argv: [], env: {} }).mode, 'live');
});

test('no mention → all enabled', () => {
  deepEqual(parseMessage('Thủ đô Pháp?', { enabled: all }).targets, all);
});

test('disabled AI excluded', () => {
  deepEqual(parseMessage('hi', { enabled: ['gemini', 'claude'] }).targets, ['gemini', 'claude']);
});

test('@mention → only mentioned, tokens stripped', () => {
  const r = parseMessage('@Gemini @gpt so sánh giúp', { enabled: all });
  deepEqual(r.targets, ['gemini', 'chatgpt']);
  equal(r.text, 'so sánh giúp');
  equal(r.mode, 'ask');
});

test('leading name → only that AI, text kept', () => {
  const r = parseMessage('Gemini, giải thích thêm', { enabled: all });
  deepEqual(r.targets, ['gemini']);
  equal(r.text, 'Gemini, giải thích thêm');
});

test('synthesis trigger', () => {
  const r = parseMessage('Claude hãy review và tổng hợp giúp tôi kết luận', { enabled: all });
  equal(r.mode, 'synthesis');
  equal(r.synthesizer, 'claude');
  deepEqual(r.targets, ['claude']);
});

test('"review" alone is not synthesis', () => {
  equal(parseMessage('Claude review đoạn code này', { enabled: all }).mode, 'ask');
});

test('keyword without single target is not synthesis', () => {
  equal(parseMessage('tổng hợp tin tức hôm nay', { enabled: all }).mode, 'ask');
});

test('NFD + no-diacritics keywords', () => {
  equal(parseMessage('@gemini tổng hợp'.normalize('NFD'), { enabled: all }).mode, 'synthesis');
  equal(parseMessage('@gemini tong hop giup', { enabled: all }).mode, 'synthesis');
  equal(parseMessage('@gemini ket luan di', { enabled: all }).mode, 'synthesis');
});

test('forceSynthesis', () => {
  const r = parseMessage('', { enabled: all, forceSynthesis: 'gemini' });
  equal(r.synthesizer, 'gemini');
  equal(r.mode, 'synthesis');
  deepEqual(r.targets, ['gemini']);
});

test('mention of disabled AI still targets it', () => {
  deepEqual(parseMessage('@claude hi', { enabled: ['gemini'] }).targets, ['claude']);
});

test('"gptx" is not a mention', () => {
  deepEqual(parseMessage('@gptx hi', { enabled: all }).targets, all);
});

test('synthesis requires explicit addressing even if one AI enabled', () => {
  equal(parseMessage('tổng hợp tin tức hôm nay', { enabled: ['gemini'] }).mode, 'ask');
});

test('@mention keeps newlines of multi-line message', () => {
  equal(parseMessage('@claude xem code:\nline1\n  line2', { enabled: all }).text, 'xem code:\nline1\n  line2');
});

test('loadConfig --port=N overrides port', () => {
  equal(loadConfig('config.json', { argv: ['--fake', '--port=3780'], env: {} }).port, 3780);
});
