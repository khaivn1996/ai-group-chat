import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const service = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
  emDelimiter: '*',
});
service.use(gfm);
service.remove(['button', 'svg', 'style', 'script', 'noscript']);

/** Chuyển HTML câu trả lời của AI thành Markdown (bảng GFM, code fence, link). */
export function htmlToMarkdown(html) {
  return service.turndown(html ?? '').trim();
}
