import path from 'node:path';

/*
 * Provider web dùng chung. Mỗi trang (ChatGPT, Gemini, …) chỉ khai báo selector + vài hook.
 *
 * def = {
 *   id, newChatUrl,
 *   selectors: {
 *     input,               // ô nhập (thường là contenteditable)
 *     sendButton,          // nút gửi
 *     stopButton,          // nút dừng — chỉ hiện khi AI đang sinh câu trả lời
 *     fileInput?,          // <input type=file> (nếu trang có sẵn trong DOM)
 *     attachmentPreview?,  // phần tử xem trước tệp đã đính kèm
 *     assistantMessage,    // mỗi tin nhắn trả lời của AI
 *     assistantContent?,   // phần nội dung bên trong tin nhắn (bỏ nút, avatar…)
 *     loginMarker?,        // có mặt = chưa đăng nhập
 *     captchaMarker?,      // có mặt = đang bị Cloudflare/captcha chặn
 *   },
 *   openFilePicker?: async (page) => void,  // bấm nút để mở hộp chọn tệp (khi không có fileInput)
 *   isGenerating?: async (page) => boolean,  // ghi đè cách nhận biết "đang sinh"
 * }
 */

const STATE = new WeakMap(); // page → { n0 }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function visible(page, selector) {
  if (!selector) return false;
  try {
    return await page.locator(selector).first().isVisible();
  } catch {
    return false;
  }
}

async function count(page, selector) {
  try {
    return await page.locator(selector).count();
  } catch {
    return 0;
  }
}

export function createWebProvider(def) {
  const s = def.selectors;

  const lastMessage = (page) => page.locator(s.assistantMessage).last();

  async function lastText(page) {
    if ((await count(page, s.assistantMessage)) === 0) return '';
    try {
      return (await lastMessage(page).innerText({ timeout: 2000 })).trim();
    } catch {
      return '';
    }
  }

  async function isGenerating(page) {
    if (def.isGenerating) return def.isGenerating(page);
    return visible(page, s.stopButton);
  }

  return {
    id: def.id,
    def,

    async ensureChat(page, chatUrl) {
      const target = chatUrl || def.newChatUrl;
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60000 });
      const waitFor = [s.input, s.loginMarker, s.captchaMarker].filter(Boolean).join(', ');
      await page.locator(waitFor).first().waitFor({ state: 'attached', timeout: 30000 }).catch(() => {});
      await sleep(500);
    },

    async checkState(page) {
      if (await visible(page, s.captchaMarker)) return 'captcha';
      const title = await page.title().catch(() => '');
      if (/just a moment|một chút|verify you are human/i.test(title)) return 'captcha';
      if (await visible(page, s.loginMarker)) return 'needs_login';
      if ((await count(page, s.input)) === 0) return 'needs_login';
      return 'ok';
    },

    async attach(page, paths) {
      const names = paths.map((p) => path.basename(p));
      try {
        const before = s.attachmentPreview ? await count(page, s.attachmentPreview) : 0;
        if (s.fileInput && (await count(page, s.fileInput)) > 0) {
          await page.locator(s.fileInput).first().setInputFiles(paths);
        } else if (def.openFilePicker) {
          const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15000 }), def.openFilePicker(page)]);
          await chooser.setFiles(paths);
        } else {
          return { failed: names };
        }
        if (s.attachmentPreview) {
          const deadline = Date.now() + 20000;
          while (Date.now() < deadline && (await count(page, s.attachmentPreview)) < before + paths.length) await sleep(300);
          if ((await count(page, s.attachmentPreview)) < before + paths.length) {
            // không đủ preview: coi những tệp không thấy tên trên trang là bị từ chối
            // (ảnh thường không hiện tên → nếu không xác định được thì báo cả nhóm tệp)
            const text = await page.locator('body').innerText().catch(() => '');
            const failed = names.filter((n) => !text.includes(n));
            return { failed: failed.length ? failed : names };
          }
        } else {
          await sleep(3000);
        }
        return { failed: [] };
      } catch {
        return { failed: names };
      }
    },

    async send(page, text) {
      STATE.set(page, { n0: await count(page, s.assistantMessage) });
      const input = page.locator(s.input).first();
      await input.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Delete');
      if (def.fillInput) await def.fillInput(page, text);
      else await page.keyboard.insertText(text);

      // chờ nút gửi bật (tệp đang tải lên thì nút còn bị khoá)
      const button = page.locator(s.sendButton).first();
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        if ((await button.count()) && (await button.isEnabled().catch(() => false)) && (await button.isVisible().catch(() => false))) break;
        await sleep(300);
      }
      if ((await button.count()) && (await button.isEnabled().catch(() => false))) await button.click();
      else await page.keyboard.press('Enter');
    },

    async waitForDone(page, { timeoutMs = 300000, stableMs = 3000, signal, onProgress } = {}) {
      const { n0 } = STATE.get(page) ?? { n0: 0 };
      const deadline = Date.now() + timeoutMs;
      const stopped = () => signal?.aborted || Date.now() >= deadline;

      // 1) chờ AI bắt đầu trả lời
      const startDeadline = Math.min(deadline, Date.now() + 60000);
      for (;;) {
        if (stopped()) return { timedOut: true };
        if ((await count(page, s.assistantMessage)) > n0 || (await isGenerating(page))) break;
        if (Date.now() >= startDeadline) throw new Error('Không thấy AI bắt đầu trả lời');
        await sleep(300);
      }

      // 2) chờ hết sinh + nội dung đứng yên stableMs
      let prev = null;
      let stableSince = Date.now();
      for (;;) {
        if (stopped()) return { timedOut: true };
        const gen = await isGenerating(page);
        const newMessage = (await count(page, s.assistantMessage)) > n0;
        const text = newMessage ? await lastText(page) : '';
        if (text !== prev) {
          prev = text;
          stableSince = Date.now();
          onProgress?.(text.length);
        }
        if (!gen && newMessage && text && Date.now() - stableSince >= stableMs) return { timedOut: false };
        await sleep(400);
      }
    },

    async extract(page) {
      if ((await count(page, s.assistantMessage)) === 0) return '';
      const msg = lastMessage(page);
      if (s.assistantContent) {
        const content = msg.locator(s.assistantContent);
        if (await content.count()) return content.last().innerHTML();
      }
      return msg.innerHTML();
    },
  };
}
