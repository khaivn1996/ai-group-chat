// Muse (muse.ai) — agent AI của Meta. Selector tạm, sẽ chốt sau khi khảo sát giao diện đã đăng nhập.
import { createWebProvider } from './base.js';

export default createWebProvider({
  id: 'muse',
  newChatUrl: 'https://muse.ai/',
  selectors: {
    input: '[contenteditable="true"], textarea',
    sendButton: 'button[aria-label*="Send"]',
    stopButton: 'button[aria-label*="Stop"]',
    assistantMessage: '[data-testid*="assistant"]',
  },
});
