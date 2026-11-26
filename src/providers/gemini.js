// Gemini (gemini.google.com) — selector khảo sát ngày 2026-11-25.
// Giao diện đổi ngôn ngữ theo tài khoản (vi/en) → ưu tiên tag/class, aria-label chỉ để dự phòng.
// Ô chọn tệp chỉ xuất hiện khi menu "tải lên" đang mở, và tách riêng ảnh/video với tài liệu.
import path from 'node:path';
import { createWebProvider, anyVisible } from './base.js';

const UPLOAD_MENU = 'button[aria-label*="tải lên"], button[aria-label*="Upload"]';
const IMAGE_INPUT = 'input.hidden-file-input[accept^="image"]';
const DOC_INPUT = 'input.hidden-file-input:not([accept^="image"])';
const MEDIA_EXT = /\.(png|jpe?g|gif|webp|bmp|heic|heif|avif|mp4|mov|webm|avi|mkv)$/i;

async function putFiles(page, selector, files) {
  if (!files.length) return;
  await page.locator(`${UPLOAD_MENU} >> visible=true`).first().click();
  const input = page.locator(selector).first();
  await input.waitFor({ state: 'attached', timeout: 5000 });
  const before = await page.locator('uploader-file-preview').count();
  await input.setInputFiles(files);
  // chờ preview xuất hiện rồi mới đóng menu (Escape sớm làm Gemini bỏ tệp)
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && (await page.locator('uploader-file-preview').count()) < before + files.length) {
    await page.waitForTimeout(300);
  }
  if (await page.locator(`${UPLOAD_MENU} >> visible=true`).count()) {
    await page.locator('.cdk-overlay-backdrop').first().click({ timeout: 1000 }).catch(() => {});
  }
  await page.waitForTimeout(500);
}

export default createWebProvider({
  id: 'gemini',
  newChatUrl: 'https://gemini.google.com/app',
  selectors: {
    input: 'rich-textarea .ql-editor',
    sendButton: 'button.send-button, button[aria-label="Gửi tin nhắn"], button[aria-label="Send message"]',
    stopButton: 'button[aria-label*="Ngừng"], button[aria-label*="Stop"]',
    attachmentPreview: 'uploader-file-preview',
    assistantMessage: 'model-response',
    assistantContent: 'message-content',
    captchaMarker: 'iframe[src*="recaptcha"]',
    modelButton: 'button[aria-label*="chọn chế độ"], button[aria-label*="mode picker"]',
  },
  async isGenerating(page) {
    if ((await page.locator('pending-response, thinking-dots-animation').count().catch(() => 0)) > 0) return true;
    return anyVisible(page, 'button[aria-label*="Ngừng"], button[aria-label*="Stop"]');
  },
  async setFiles(page, paths) {
    const media = paths.filter((p) => MEDIA_EXT.test(path.basename(p)));
    const docs = paths.filter((p) => !MEDIA_EXT.test(path.basename(p)));
    await putFiles(page, IMAGE_INPUT, media);
    await putFiles(page, DOC_INPUT, docs);
  },
});
