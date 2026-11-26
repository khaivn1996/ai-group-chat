// Muse (muse.ai) — agent AI của Meta. Selector khảo sát ngày 2026-11-26 trên giao diện đã đăng nhập.
// - Muse có MỘT cuộc chat chính liên tục (như nhắn tin): mọi phiên của công cụ đều gửi vào cuộc chat này.
// - Một lượt trả lời có thể gồm nhiều bong bóng (data-message-group-position first/middle/last) → khai báo
//   userMessage để base gom mọi bong bóng sau câu hỏi cuối.
// - Không có menu chọn model.
import { createWebProvider } from './base.js';

export default createWebProvider({
  id: 'muse',
  newChatUrl: 'https://muse.ai/',
  selectors: {
    input: 'textarea[aria-label="Message"]',
    sendButton: 'button[aria-label="Send"]',
    stopButton: '[data-testid="hatch-composer-stop-button"], [data-testid="hatch-chat-typing-indicator"]',
    stopClick: '[data-testid="hatch-composer-stop-button"]',
    fileInput: 'input[type="file"]',
    attachmentPreview: 'button[aria-label="Remove attachment"]',
    userMessage: '[data-message-item][data-message-role="user"]',
    assistantMessage: '[data-message-item][data-message-role="assistant"]',
    assistantContent: '.prose',
    captchaMarker: 'iframe[src*="challenges.cloudflare.com"], iframe[src*="recaptcha"]',
  },
});
