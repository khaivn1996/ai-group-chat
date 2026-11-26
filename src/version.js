import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from './config.js';

/** Mã phiên bản = băm nội dung src/ và public/ → biết server đang chạy có phải code mới nhất không. */
export function codeVersion(root = ROOT_DIR) {
  const hash = crypto.createHash('sha1');
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else {
        hash.update(path.relative(root, full));
        hash.update(fs.readFileSync(full));
      }
    }
  };
  walk(path.join(root, 'src'));
  walk(path.join(root, 'public'));
  return hash.digest('hex').slice(0, 12);
}

/** Mã thoát server dùng để xin "khởi động lại" (khay hệ thống / npm start tự chạy lại). */
export const RESTART_EXIT_CODE = 75;
