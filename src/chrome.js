// Mở / đóng / đổi chế độ Chrome riêng của công cụ (ẩn = headless, hiện = cửa sổ thường).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { MEMBERS } from './members.js';

const MODE_FILE = 'aigc-mode.txt';

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
];

export function findChrome() {
  return CANDIDATES.find((p) => fs.existsSync(p)) ?? null;
}

/** Phiên bản Chrome = tên thư mục số nằm cạnh chrome.exe (vd. 158.0.8127.37). */
export function chromeVersion(chromePath) {
  try {
    return fs.readdirSync(path.dirname(chromePath)).find((n) => /^\d+\.\d+\.\d+\.\d+$/.test(n)) ?? null;
  } catch {
    return null;
  }
}

export function chromeArgs({ port, profileDir, show, version, urls = [] }) {
  const args = [
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    // giữ tab nền chạy bình thường (AI vẫn trả lời khi tab không được xem)
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-features=IntensiveWakeUpThrottling,CalculateNativeWinOcclusion',
  ];
  if (!show) {
    const major = (version ?? '').split('.')[0] || '158';
    args.push(
      '--headless=new',
      '--window-size=1920,1080',
      // headless mặc định lộ "HeadlessChrome" trong user-agent → giả như Chrome thường
      `--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    );
    return args;
  }
  return [...args, ...urls];
}

export function readMode(profileDir) {
  try {
    return fs.readFileSync(path.join(profileDir, MODE_FILE), 'utf8').trim() === 'shown' ? 'shown' : 'hidden';
  } catch {
    return 'hidden';
  }
}

export function writeMode(profileDir, mode) {
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, MODE_FILE), mode, 'utf8');
}

export async function cdpRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await fn()) return true;
    await sleep(300);
  }
  return false;
}

/** Đóng Chrome của công cụ một cách êm (để cookie/đăng nhập được ghi xuống đĩa). */
export async function closeChrome(port) {
  if (!(await cdpRunning(port))) return;
  try {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const session = await browser.newBrowserCDPSession();
    await session.send('Browser.close').catch(() => {});
  } catch { /* đã đóng */ }
  await waitFor(async () => !(await cdpRunning(port)), 10000);
  await sleep(1000); // chờ Chrome nhả khoá profile
}

/**
 * Mở Chrome ở chế độ mong muốn. Nếu đang chạy ở chế độ khác thì đóng rồi mở lại.
 * @returns {Promise<{mode: 'hidden'|'shown', changed: boolean}>}
 */
export async function launchChrome({ port, profileDir, show = false }) {
  const mode = show ? 'shown' : 'hidden';
  if (await cdpRunning(port)) {
    if (readMode(profileDir) === mode) return { mode, changed: false };
    await closeChrome(port);
  }
  const chrome = findChrome();
  if (!chrome) throw new Error('Không tìm thấy chrome.exe. Hãy cài Google Chrome.');
  const args = chromeArgs({ port, profileDir, show, version: chromeVersion(chrome), urls: MEMBERS.map((m) => m.url) });
  const child = spawn(chrome, args, { detached: true, stdio: 'ignore', windowsHide: !show });
  child.unref();
  writeMode(profileDir, mode);
  if (!(await waitFor(() => cdpRunning(port), 20000))) throw new Error('Chrome không khởi động được cổng điều khiển.');
  return { mode, changed: true };
}
