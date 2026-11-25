import { test, before, after } from 'node:test';
import { equal, match, deepEqual, ok } from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createWebProvider } from '../src/providers/base.js';

const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
].find((p) => fs.existsSync(p));

// Trang chat giả: gửi → hiện nút Stop, nội dung "gõ" dần, có một khoảng dừng giữa chừng.
const MOCK = `<!doctype html><meta charset="utf-8"><body>
<div id="log"></div>
<div id="input" contenteditable="true"></div>
<input type="file" id="file" multiple>
<div id="previews"></div>
<button id="send">Send</button>
<script>
  const params = new URLSearchParams(location.search);
  const pauseMs = Number(params.get('pause') || 0);
  const login = params.get('login') === '1';
  if (login) document.getElementById('input').remove();
  document.getElementById('file').addEventListener('change', (e) => {
    for (const f of e.target.files) {
      const d = document.createElement('div'); d.className = 'preview'; d.textContent = f.name;
      document.getElementById('previews').append(d);
    }
  });
  document.getElementById('send').addEventListener('click', async () => {
    const q = document.getElementById('input').innerText;
    document.getElementById('input').innerHTML = '';
    const msg = document.createElement('div'); msg.className = 'assistant';
    msg.innerHTML = '<div class="content"></div>';
    document.getElementById('log').append(msg);
    const stop = document.createElement('button'); stop.id = 'stop'; stop.textContent = 'Stop';
    document.body.append(stop);
    const words = ('Trả lời cho: ' + q + ' — một hai ba bốn năm').split(' ');
    for (let i = 0; i < words.length; i++) {
      await new Promise(r => setTimeout(r, i === 3 ? pauseMs : 60));
      msg.querySelector('.content').innerHTML = '<p>' + words.slice(0, i + 1).join(' ') + '</p>';
    }
    msg.querySelector('.content').innerHTML += '<table><tr><th>A</th></tr><tr><td>1</td></tr></table>';
    stop.remove();
  });
</script></body>`;

let browser;
let mockDir;
let mockUrl;

const def = {
  id: 'mock',
  newChatUrl: '',
  selectors: {
    input: '#input',
    sendButton: '#send',
    stopButton: '#stop',
    fileInput: '#file',
    attachmentPreview: '.preview',
    assistantMessage: '.assistant',
    assistantContent: '.content',
  },
};

before(async () => {
  if (!CHROME) return;
  mockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-'));
  fs.writeFileSync(path.join(mockDir, 'chat.html'), MOCK);
  mockUrl = `file:///${path.join(mockDir, 'chat.html').replace(/\\/g, '/')}`;
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
});

after(async () => browser?.close());

async function openMock(query = '') {
  const page = await browser.newPage();
  const provider = createWebProvider({ ...def, newChatUrl: `${mockUrl}${query}` });
  await provider.ensureChat(page, null);
  return { page, provider };
}

test('send → waitForDone waits through a pause, extract returns full answer', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?pause=1500');
  equal(await provider.checkState(page), 'ok');
  await provider.send(page, 'Xin chào');
  const r = await provider.waitForDone(page, { timeoutMs: 15000, stableMs: 800 });
  equal(r.timedOut, false);
  const html = await provider.extract(page);
  match(html, /Trả lời cho: Xin chào — một hai ba bốn năm/);
  match(html, /<table>/);
});

test('second message: extracts the newest answer only', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock();
  await provider.send(page, 'Câu một');
  await provider.waitForDone(page, { timeoutMs: 10000, stableMs: 500 });
  await provider.send(page, 'Câu hai');
  await provider.waitForDone(page, { timeoutMs: 10000, stableMs: 500 });
  const html = await provider.extract(page);
  match(html, /Câu hai/);
  ok(!html.includes('Câu một'));
});

test('timeout returns timedOut with partial content available', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?pause=5000');
  await provider.send(page, 'Chậm');
  const r = await provider.waitForDone(page, { timeoutMs: 1200, stableMs: 300 });
  equal(r.timedOut, true);
  match(await provider.extract(page), /Trả lời cho/);
});

test('abort signal stops waiting', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?pause=5000');
  await provider.send(page, 'Huỷ');
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 400);
  const t0 = Date.now();
  const r = await provider.waitForDone(page, { timeoutMs: 20000, stableMs: 300, signal: ctl.signal });
  equal(r.timedOut, true);
  ok(Date.now() - t0 < 3000);
});

test('attach uses file input and reports no failures', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock();
  const f = path.join(mockDir, 'ảnh 1.png');
  fs.writeFileSync(f, 'x');
  deepEqual(await provider.attach(page, [f]), { failed: [] });
  equal(await page.locator('.preview').count(), 1);
});

test('missing input → needs_login', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?login=1');
  equal(await provider.checkState(page), 'needs_login');
});
