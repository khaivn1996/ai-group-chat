// Kiểm tra nhanh 1 provider thật: node scripts/smoke.js <aiId> "<câu hỏi>" [tệp...]
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { BrowserHub } from '../src/browser.js';
import { getProviders } from '../src/providers/index.js';
import { htmlToMarkdown } from '../src/markdown.js';

const [aiId, question = 'Xin chào, trả lời ngắn gọn: 1 + 1 bằng mấy?', ...files] = process.argv.slice(2);
if (!aiId) {
  console.error('Cách dùng: node scripts/smoke.js <chatgpt|gemini|claude|perplexity> "<câu hỏi>" [tệp...]');
  process.exit(1);
}

const config = loadConfig();
const hub = new BrowserHub({ cdpPort: config.cdpPort });
await hub.connect();
if (!hub.status().connected) {
  console.error(hub.status().error, '— hãy chạy npm run chrome trước.');
  process.exit(1);
}
const provider = (await getProviders('live'))[aiId];
const page = await hub.getPage(aiId);
const t0 = Date.now();
const log = (msg) => console.error(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`);

await provider.ensureChat(page, null);
const state = await provider.checkState(page);
log(`trạng thái: ${state}`);
if (state !== 'ok') process.exit(2);
if (files.length) log(`đính kèm: ${JSON.stringify(await provider.attach(page, files.map((f) => path.resolve(f))))}`);
await provider.send(page, question);
log('đã gửi, chờ trả lời…');
const r = await provider.waitForDone(page, { timeoutMs: config.timeoutMs, stableMs: config.stableMs, onProgress: (n) => log(`${n} ký tự`) });
log(`xong (timedOut=${r.timedOut}), url: ${page.url()}`);
console.log(htmlToMarkdown(await provider.extract(page)));
process.exit(0);
