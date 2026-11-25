import { MEMBER_IDS } from '../members.js';
import { createFakeProvider } from './fake.js';

/** Trả về map aiId → provider. Live providers được nạp động để chế độ fake không cần Playwright. */
export async function getProviders(mode) {
  if (mode === 'fake') {
    return Object.fromEntries(
      MEMBER_IDS.map((id) => [id, createFakeProvider(id, { delayMs: 800 + Math.floor(Math.random() * 1500), reply: fakeReply(id) })]),
    );
  }
  const entries = await Promise.all(
    MEMBER_IDS.map(async (id) => [id, (await import(`./${id}.js`)).default]),
  );
  return Object.fromEntries(entries);
}

function fakeReply(id) {
  return (text) =>
    `<p><strong>[${id}]</strong> Đây là câu trả lời giả cho:</p><blockquote>${escapeHtml(text.slice(0, 500))}</blockquote>` +
    '<ul><li>Ý thứ nhất</li><li>Ý thứ hai</li></ul><pre><code class="language-js">console.log("demo");</code></pre>';
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
