import { test, before, after } from 'node:test';
import { equal, match, deepEqual, ok, rejects } from 'node:assert/strict';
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
<button id="model">Model A</button>
<div id="menu" role="menu" hidden>
  <div role="menuitemradio" aria-checked="true">Model A<br><small>nhanh, gọn</small></div>
  <div role="menuitemradio" aria-checked="false">Model B</div>
  <div role="menuitem">Model Pro Upgrade</div>
  <div role="menuitem" aria-haspopup="menu" id="more">More models</div>
  <div id="submenu" hidden><div role="menuitemradio" aria-checked="false">Model C</div></div>
</div>
<script>
  const menu = document.getElementById('menu');
  document.getElementById('more').addEventListener('mouseenter', () => { document.getElementById('submenu').hidden = false; });
  document.getElementById('model').addEventListener('click', () => { menu.hidden = !menu.hidden; });
  // như Radix (ChatGPT): Escape → menu còn hiện thêm 400ms nhưng 'inert' (không bấm được)
  const closeDelay = Number(new URLSearchParams(location.search).get('closeDelay') || 0);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || menu.hidden) return;
    if (!closeDelay) { menu.hidden = true; return; }
    menu.inert = true;
    setTimeout(() => { menu.hidden = true; menu.inert = false; }, closeDelay);
  });
  for (const opt of menu.querySelectorAll('[role=menuitemradio]')) {
    opt.addEventListener('click', () => {
      for (const o of menu.querySelectorAll('[role=menuitemradio]')) o.setAttribute('aria-checked', String(o === opt));
      document.getElementById('model').textContent = opt.innerText.split('\\n')[0];
      menu.hidden = true;
    });
  }
  const params = new URLSearchParams(location.search);
  const pauseMs = Number(params.get('pause') || 0);
  const login = params.get('login') === '1';
  if (login) document.getElementById('input').remove();
  if (params.get('hiddenInput') === '1') {
    const h = document.createElement('div'); h.id = 'input-hidden'; h.className = 'ed'; h.setAttribute('contenteditable', 'true'); h.style.display = 'none';
    document.body.prepend(h);
  }
  document.getElementById('input')?.classList.add('ed');
  if (params.get('noSend') === '1') {
    document.getElementById('send').remove();
    document.getElementById('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); window.__go(); } });
  }
  const multi = params.get('multi') === '1';
  document.getElementById('file').addEventListener('change', (e) => {
    for (const f of e.target.files) {
      const d = document.createElement('div'); d.className = 'preview'; d.textContent = f.name;
      document.getElementById('previews').append(d);
    }
  });
  const startDelay = Number(params.get('startDelay') || 0);
  let generating = false;
  let cancelled = false;
  let gen = 0;
  window.__go = async () => {
    if (generating) return; // như trang thật: đang trả lời thì không gửi được
    generating = true;
    cancelled = false;
    const my = ++gen;
    const q = document.getElementById('input').innerText;
    document.getElementById('input').innerHTML = '';
    const um = document.createElement('div'); um.className = 'user'; um.textContent = q;
    document.getElementById('log').append(um);
    const stop = document.createElement('button'); stop.id = 'stop'; stop.textContent = 'Stop';
    stop.addEventListener('click', () => { cancelled = true; generating = false; stop.remove(); });
    document.body.append(stop);
    await new Promise(r => setTimeout(r, startDelay));
    const msg = document.createElement('div'); msg.className = 'assistant';
    msg.innerHTML = '<div class="content"></div>';
    document.getElementById('log').append(msg);
    const words = ('Trả lời cho: ' + q + ' — một hai ba bốn năm').split(' ');
    for (let i = 0; i < words.length; i++) {
      await new Promise(r => setTimeout(r, i === 3 ? pauseMs : 60));
      if (cancelled || gen !== my) break;
      msg.querySelector('.content').innerHTML = '<p>' + words.slice(0, i + 1).join(' ') + '</p>';
    }
    if (!cancelled && gen === my) msg.querySelector('.content').innerHTML += '<table><tr><th>A</th></tr><tr><td>1</td></tr></table>';
    if (multi) { const extra = document.createElement('div'); extra.className = 'content'; extra.innerHTML = '<p>Khối thứ hai</p>'; msg.append(extra); }
    if (params.get('bubbles') === '1' && gen === my) {
      const b2 = document.createElement('div'); b2.className = 'assistant';
      b2.innerHTML = '<div class="content"><p>Bong bóng thứ hai</p></div>';
      document.getElementById('log').append(b2);
    }
    if (gen === my) { stop.remove(); generating = false; }
  };
  document.getElementById('send')?.addEventListener('click', () => window.__go());
</script></body>`;

let browser;
let mockDir;
let mockUrl;

const def = {
  id: 'mock',
  newChatUrl: '',
  selectors: {
    input: '.ed',
    sendButton: '#send',
    stopButton: '#stop',
    fileInput: '#file',
    attachmentPreview: '.preview',
    assistantMessage: '.assistant',
    assistantContent: '.content',
    modelButton: '#model',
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

test('hidden duplicate input is skipped', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?hiddenInput=1');
  await provider.send(page, 'Ẩn');
  await provider.waitForDone(page, { timeoutMs: 10000, stableMs: 300 });
  match(await provider.extract(page), /Trả lời cho: Ẩn/);
});

test('no send button → Enter fallback, quickly', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?noSend=1');
  const t0 = Date.now();
  await provider.send(page, 'Enter');
  ok(Date.now() - t0 < 8000);
  await provider.waitForDone(page, { timeoutMs: 10000, stableMs: 300 });
  match(await provider.extract(page), /Trả lời cho: Enter/);
});

test('extract joins all content blocks of the last message', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?multi=1');
  await provider.send(page, 'Nhiều khối');
  await provider.waitForDone(page, { timeoutMs: 10000, stableMs: 300 });
  const html = await provider.extract(page);
  match(html, /Trả lời cho: Nhiều khối/);
  match(html, /Khối thứ hai/);
});

test('minStableMs from def raises the stable window', { skip: !CHROME }, async () => {
  const page = await browser.newPage();
  const provider = createWebProvider({ ...def, newChatUrl: `${mockUrl}?pause=1200`, selectors: { ...def.selectors, stopButton: '#nope' }, minStableMs: 2000 });
  await provider.ensureChat(page, null);
  await provider.send(page, 'Không có nút dừng');
  await provider.waitForDone(page, { timeoutMs: 15000, stableMs: 100 });
  match(await provider.extract(page), /một hai ba bốn năm/);
});

test('def.setFiles hook is used for attachments', { skip: !CHROME }, async () => {
  const page = await browser.newPage();
  let called = 0;
  const provider = createWebProvider({
    ...def,
    newChatUrl: mockUrl,
    selectors: { ...def.selectors, fileInput: undefined },
    async setFiles(p, paths) { called++; await p.locator('#file').setInputFiles(paths); },
  });
  await provider.ensureChat(page, null);
  const f = path.join(mockDir, 'hook.pdf');
  fs.writeFileSync(f, 'x');
  deepEqual(await provider.attach(page, [f]), { failed: [] });
  equal(called, 1);
});

test('extract returns empty when the new reply has not appeared yet', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?startDelay=1500');
  await provider.send(page, 'Câu A');
  await provider.waitForDone(page, { timeoutMs: 15000, stableMs: 300 });
  await provider.send(page, 'Câu B');
  equal(await provider.extract(page), '');
});

test('stop() clicks the site stop button and ends generation', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?pause=8000');
  await provider.send(page, 'Dừng');
  const r = await provider.waitForDone(page, { timeoutMs: 800, stableMs: 300 });
  equal(r.timedOut, true);
  await provider.stop(page);
  await page.waitForTimeout(300);
  equal(await page.locator('#stop').count(), 0);
});

test('send while previous reply still generating stops it first', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?pause=8000');
  await provider.send(page, 'Cũ');
  await page.waitForTimeout(500);
  await provider.send(page, 'Mới');
  const r = await provider.waitForDone(page, { timeoutMs: 20000, stableMs: 300 });
  equal(r.timedOut, false);
  match(await provider.extract(page), /Trả lời cho: Mới/);
});

test('closed tab → waitForDone throws quickly instead of waiting for timeout', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?pause=8000');
  await provider.send(page, 'Đóng tab');
  setTimeout(() => page.close(), 400);
  const t0 = Date.now();
  await rejects(provider.waitForDone(page, { timeoutMs: 30000, stableMs: 300 }), /đóng/);
  ok(Date.now() - t0 < 5000);
});

test('timeoutMs 0 = wait until the reply is complete, however long', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?pause=2500');
  await provider.send(page, 'Lâu');
  const r = await provider.waitForDone(page, { timeoutMs: 0, stableMs: 300 });
  equal(r.timedOut, false);
  match(await provider.extract(page), /một hai ba bốn năm/);
});

test('startTimeoutMs: no reply ever starts → error after the start limit', { skip: !CHROME }, async () => {
  const page = await browser.newPage();
  const provider = createWebProvider({ ...def, newChatUrl: `${mockUrl}?startDelay=999999`, selectors: { ...def.selectors, stopButton: '#nope' } });
  await provider.ensureChat(page, null);
  await provider.send(page, 'Không ai trả lời');
  const t0 = Date.now();
  await rejects(provider.waitForDone(page, { timeoutMs: 0, stableMs: 300, startTimeoutMs: 1500 }), /bắt đầu trả lời/);
  ok(Date.now() - t0 < 5000);
});

test('getModels lists selectable models (not locked ones) and the current one', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock();
  const m = await provider.getModels(page);
  equal(m.current, 'Model A');
  deepEqual(m.options, [{ name: 'Model A', description: 'nhanh, gọn' }, { name: 'Model B', description: '' }, { name: 'Model C', description: '' }]);
  ok(await page.locator('#menu').isHidden());
});

test('setModel switches model; already-selected is a no-op; unknown → ok false', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock();
  deepEqual(await provider.setModel(page, 'Model B'), { ok: true, current: 'Model B' });
  equal(await page.locator('#model').innerText(), 'Model B');
  deepEqual(await provider.setModel(page, 'Model B'), { ok: true, current: 'Model B' });
  deepEqual(await provider.setModel(page, 'Không có'), { ok: false, current: 'Model B' });
  ok(await page.locator('#menu').isHidden());
});

test('provider without modelButton → getModels null', { skip: !CHROME }, async () => {
  const page = await browser.newPage();
  const provider = createWebProvider({ ...def, newChatUrl: mockUrl, selectors: { ...def.selectors, modelButton: undefined } });
  await provider.ensureChat(page, null);
  equal(await provider.getModels(page), null);
});

test('getModels then setModel right away works when the menu closes with an animation', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock('?closeDelay=400');
  equal((await provider.getModels(page)).current, 'Model A');
  deepEqual(await provider.setModel(page, 'Model B'), { ok: true, current: 'Model B' });
  equal((await provider.getModels(page)).current, 'Model B');
});

test('userMessage: extract joins every reply bubble after the last question', { skip: !CHROME }, async () => {
  const page = await browser.newPage();
  const provider = createWebProvider({ ...def, newChatUrl: `${mockUrl}?bubbles=1`, selectors: { ...def.selectors, userMessage: '.user' } });
  await provider.ensureChat(page, null);
  await provider.send(page, 'Câu một');
  await provider.waitForDone(page, { timeoutMs: 10000, stableMs: 400 });
  await provider.send(page, 'Câu hai');
  await provider.waitForDone(page, { timeoutMs: 10000, stableMs: 400 });
  const html = await provider.extract(page);
  match(html, /Trả lời cho: Câu hai/);
  match(html, /Bong bóng thứ hai/);
  ok(!html.includes('Câu một'));
});

test('models hidden under a "More models" submenu are listed and selectable', { skip: !CHROME }, async () => {
  const { page, provider } = await openMock();
  deepEqual((await provider.getModels(page)).options.map((o) => o.name), ['Model A', 'Model B', 'Model C']);
  deepEqual(await provider.setModel(page, 'Model C'), { ok: true, current: 'Model C' });
  equal(await page.locator('#model').innerText(), 'Model C');
});
