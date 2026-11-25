import { test } from 'node:test';
import { equal, match, doesNotMatch } from 'node:assert/strict';
import { htmlToMarkdown } from '../src/markdown.js';

test('table → GFM table', () => {
  const md = htmlToMarkdown('<table><thead><tr><th>Nước</th><th>Thủ đô</th></tr></thead><tbody><tr><td>Pháp</td><td>Paris</td></tr></tbody></table>');
  match(md, /\| Nước \| Thủ đô \|/);
  match(md, /\| --- \| --- \|/);
  match(md, /\| Pháp \| Paris \|/);
});

test('code block keeps language', () => {
  const md = htmlToMarkdown('<pre><code class="language-js">const a = 1;</code></pre>');
  match(md, /```js\nconst a = 1;\n```/);
});

test('links kept', () => {
  equal(htmlToMarkdown('<p>Xem <a href="https://x.com">nguồn</a></p>'), 'Xem [nguồn](https://x.com)');
});

test('buttons, svg, script removed', () => {
  const md = htmlToMarkdown('<p>Nội dung</p><button>Copy</button><svg><path/></svg><script>x()</script>');
  equal(md, 'Nội dung');
  doesNotMatch(md, /Copy/);
});
