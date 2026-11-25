import { chromium } from 'playwright-core';
import { getMember } from './members.js';

/**
 * Kết nối tới Chrome thật qua CDP, giữ 1 tab cho mỗi AI (dùng chung giữa các phiên).
 */
export class BrowserHub {
  constructor({ cdpPort = 9222, retryMs = 5000 } = {}) {
    this.endpoint = `http://127.0.0.1:${cdpPort}`;
    this.retryMs = retryMs;
    this.browser = null;
    this.error = 'Chưa kết nối';
    this.pages = new Map();
    this.timer = null;
  }

  status() {
    return this.browser?.isConnected() ? { connected: true } : { connected: false, error: this.error };
  }

  /** Thử kết nối; nếu lỗi thì tự thử lại nền mỗi retryMs. */
  async connect() {
    clearTimeout(this.timer);
    try {
      this.browser = await chromium.connectOverCDP(this.endpoint);
      this.error = null;
      this.browser.on('disconnected', () => {
        this.browser = null;
        this.pages.clear();
        this.error = 'Chrome đã đóng';
        this.#scheduleRetry();
      });
      console.log('Đã kết nối Chrome qua CDP.');
    } catch (err) {
      this.browser = null;
      this.error = `Không kết nối được Chrome (${this.endpoint})`;
      this.#scheduleRetry();
    }
  }

  #scheduleRetry() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), this.retryMs);
    this.timer.unref?.();
  }

  #context() {
    if (!this.browser?.isConnected()) throw new Error('Chưa kết nối được Chrome. Hãy chạy npm run chrome.');
    return this.browser.contexts()[0] ?? null;
  }

  /** Tab của AI: dùng lại tab đã giữ, hoặc tab đang mở cùng origin, hoặc mở tab mới. */
  async getPage(aiId) {
    const context = this.#context();
    const cached = this.pages.get(aiId);
    if (cached && !cached.isClosed()) return cached;

    const member = getMember(aiId);
    const origin = new URL(member.url).origin;
    let page = context.pages().find((p) => {
      try { return new URL(p.url()).origin === origin; } catch { return false; }
    });
    if (!page) {
      page = await context.newPage();
      await page.goto(member.url, { waitUntil: 'domcontentloaded' });
    }
    this.pages.set(aiId, page);
    return page;
  }
}
