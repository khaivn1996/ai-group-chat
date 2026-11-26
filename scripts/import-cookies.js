// Nạp phiên đăng nhập (cookie export từ trình duyệt khác bằng Cookie-Editor) vào Chrome của công cụ.
//   npm run import-cookies -- data\muse-cookies.json --delete
// Chỉ in số lượng và tên miền, không bao giờ in giá trị cookie.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, ROOT_DIR } from '../src/config.js';
import { cdpRunning } from '../src/chrome.js';
import { toPlaywrightCookies, importCookies } from '../src/cookies.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('Cách dùng: npm run import-cookies -- <tệp.json> [--delete]');
  process.exit(1);
}
const full = path.resolve(ROOT_DIR, file);
const config = loadConfig();

try {
  if (!(await cdpRunning(config.cdpPort))) throw new Error('Chrome của công cụ chưa chạy. Hãy chạy: npm run chrome:show');
  if (!fs.existsSync(full)) throw new Error(`Không tìm thấy tệp ${full}`);
  let raw = fs.readFileSync(full, 'utf8').replace(/^﻿/, '');
  let list;
  try { list = JSON.parse(raw); } catch { throw new Error('Tệp không phải JSON hợp lệ (dán đúng nội dung Export → JSON của Cookie-Editor).'); }
  raw = null;
  const cookies = toPlaywrightCookies(list);
  const n = await importCookies({ port: config.cdpPort, cookies });
  const domains = [...new Set(cookies.map((c) => c.domain.replace(/^\./, '')))].join(', ');
  console.log(`Đã nạp ${n} cookie cho: ${domains}`);
  console.log('Tải lại (F5) tab của trang đó trong cửa sổ Chrome của công cụ để kiểm tra đã đăng nhập chưa.');
  if (args.includes('--delete')) {
    fs.rmSync(full, { force: true });
    console.log(`Đã xoá tệp ${file}.`);
  } else {
    console.log(`Nhớ xoá tệp ${file} sau khi dùng (tệp này chứa phiên đăng nhập của bạn).`);
  }
  process.exit(0);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
