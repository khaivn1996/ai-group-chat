// Claude.ai — selector khảo sát ngày 2026-11-25 (data-testid ổn định, không phụ thuộc ngôn ngữ).
// Chưa đăng nhập → trang chuyển sang /login, không có ô nhập → base báo needs_login.
import { createWebProvider } from './base.js';

export default createWebProvider({
  id: 'claude',
  newChatUrl: 'https://claude.ai/new',
  selectors: {
    input: '[data-testid="chat-input"]',
    sendButton: '[data-testid="chat-input-send"]',
    stopButton: '[data-testid="chat-input-stop"], [data-testid="assistant-message"][data-is-streaming="true"]',
    stopClick: '[data-testid="chat-input-stop"]',
    fileInput: 'input[data-testid="file-upload"]',
    attachmentPreview: '[data-testid="file-thumbnail"]',
    assistantMessage: '[data-testid="assistant-message"]',
    assistantContent: '.standard-markdown',
    captchaMarker: 'iframe[src*="challenges.cloudflare.com"], iframe[src*="hcaptcha.com"]',
    modelButton: '[data-testid="model-selector-dropdown"]',
  },
});
