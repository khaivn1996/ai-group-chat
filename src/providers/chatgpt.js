// ChatGPT (chatgpt.com) — selector khảo sát ngày 2026-11-25 trên giao diện đã đăng nhập.
// Trang có 2 ô .ProseMirror (1 ô ẩn) → base chỉ lấy ô đang hiện.
import { createWebProvider } from './base.js';

export default createWebProvider({
  id: 'chatgpt',
  newChatUrl: 'https://chatgpt.com/',
  selectors: {
    input: '.ProseMirror[contenteditable="true"]',
    sendButton: 'button[aria-label="Send"], button[data-testid="send-button"]',
    stopButton: [
      'button[aria-label="Stop"]',
      'button[data-testid="stop-button"]',
      '[data-talvt-turn-state]:not([data-talvt-turn-state="complete"])',
    ].join(', '),
    stopClick: 'button[aria-label="Stop"], button[data-testid="stop-button"]',
    fileInput: 'input[type="file"][aria-label="Attach files"]',
    attachmentPreview: 'button[aria-label^="Remove "]', // mỗi tệp đính kèm có 1 nút gỡ
    assistantMessage: '[data-chatgpt-search-unit-key$=":assistant"]',
    assistantContent: '[data-markdown-text-style="assistant-message"]',
    captchaMarker: 'iframe[src*="challenges.cloudflare.com"]',
    modelButton: 'button[aria-label="Select ChatGPT model"]',
  },
});
