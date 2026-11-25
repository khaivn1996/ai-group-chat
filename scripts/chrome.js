// npm run chrome       → mở Chrome của công cụ ở chế độ ẩn (headless)
// npm run chrome:show  → mở cửa sổ Chrome để đăng nhập / giải captcha
import path from 'node:path';
import { loadConfig, ROOT_DIR } from '../src/config.js';
import { launchChrome } from '../src/chrome.js';

const show = process.argv.includes('--show');
const config = loadConfig();
try {
  const { mode, changed } = await launchChrome({ port: config.cdpPort, profileDir: path.join(ROOT_DIR, '.chrome-profile'), show });
  const label = mode === 'shown' ? 'có cửa sổ' : 'chạy ẩn';
  console.log(changed ? `Đã mở Chrome (${label}).` : `Chrome đã đang chạy (${label}).`);
  if (mode === 'shown') console.log('Đăng nhập / xác minh xong thì chạy: npm run chrome (để chạy ẩn lại).');
  process.exit(0);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
