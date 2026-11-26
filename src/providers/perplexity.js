// Perplexity (perplexity.ai) — selector khảo sát ngày 2026-11-25.
// Câu trả lời là .prose[data-renderer="lm"] (tin nhắn người dùng cũng dùng data-renderer="lm" nhưng không có .prose).
// Chưa chắc nút dừng → giữ thêm khoảng "đứng yên" dài hơn (Perplexity tìm kiếm rồi mới viết tiếp).
import { createWebProvider } from './base.js';

export default createWebProvider({
  id: 'perplexity',
  newChatUrl: 'https://www.perplexity.ai/',
  minStableMs: 5000,
  selectors: {
    input: '[contenteditable="true"][aria-label]',
    sendButton: 'button[aria-label="Submit"]',
    stopButton: 'button[aria-label*="Stop"], button[data-testid*="stop"]',
    fileInput: 'input[type="file"]',
    attachmentPreview: 'button[aria-label^="Remove "]', // mỗi tệp đính kèm có 1 nút gỡ
    assistantMessage: '.prose[data-renderer="lm"]',
    captchaMarker: 'iframe[src*="challenges.cloudflare.com"]',
    // nhãn nút = "Model" khi để Best, = tên model khi đã chọn model khác
    modelButton: 'button[aria-label="Model"], div.justify-self-end > button[aria-haspopup="menu"]',
  },
});
