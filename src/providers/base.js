import path from 'node:path';

/*
 * Provider web dùng chung. Mỗi trang (ChatGPT, Gemini, …) chỉ khai báo selector + vài hook.
 *
 * def = {
 *   id, newChatUrl,
 *   selectors: {
 *     input,               // ô nhập (thường là contenteditable) — chỉ lấy phần tử đang hiện
 *     sendButton,          // nút gửi; không có thì nhấn Enter
 *     stopButton,          // CSS (có thể nhiều selector cách nhau dấu phẩy): hiện = AI đang sinh câu trả lời
 *     stopClick?,          // nút bấm để dừng AI (mặc định = stopButton)
 *     fileInput?,          // <input type=file> có sẵn trong DOM
 *     attachmentPreview?,  // phần tử xem trước tệp đã đính kèm
 *     assistantMessage,    // mỗi tin nhắn trả lời của AI
 *     assistantContent?,   // phần nội dung bên trong tin nhắn (có thể nhiều khối → nối lại)
 *     userMessage?,        // tin nhắn của người dùng; khai báo khi 1 câu trả lời gồm nhiều bong bóng
 *     loginMarker?,        // có mặt = chưa đăng nhập
 *     captchaMarker?,      // có mặt = đang bị Cloudflare/captcha chặn
 *     modelButton?,        // nút mở menu chọn model
 *     modelOption?,        // mỗi model chọn được trong menu (mặc định [role="menuitemradio"], aria-checked = đang dùng)
 *   },
 *   minStableMs?,          // khoảng "đứng yên" tối thiểu riêng cho trang (khi không chắc nút dừng)
 *   setFiles?: async (page, paths) => void, // tự đưa tệp vào trang (ưu tiên hơn fileInput/openFilePicker)
 *   openFilePicker?: async (page) => void,  // bấm nút để mở hộp chọn tệp (khi không có fileInput)
 *   isGenerating?: async (page) => boolean,  // ghi đè cách nhận biết "đang sinh"
 * }
 */

const STATE = new WeakMap(); // page → { n0 }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const visibleLoc = (page, selector) => page.locator(`${selector} >> visible=true`);

export async function anyVisible(page, selector) {
  if (!selector) return false;
  try {
    return (await visibleLoc(page, selector).count()) > 0;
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
    return anyVisible(page, s.stopButton);
  }

  function assertAlive(page) {
    if (page.isClosed()) throw new Error('Tab của AI đã bị đóng');
    const browser = page.context().browser();
    if (browser && !browser.isConnected()) throw new Error('Chrome đã đóng');
  }

  /** Bấm nút dừng của trang (nếu đang sinh) và chờ trang ngừng hẳn. */
  async function stop(page) {
    if (page.isClosed()) return;
    const button = visibleLoc(page, s.stopClick ?? s.stopButton).first();
    if ((await button.count().catch(() => 0)) > 0) await button.click({ timeout: 3000 }).catch(() => {});
    const until = Date.now() + 10000;
    while (Date.now() < until && !page.isClosed() && (await isGenerating(page))) await sleep(300);
  }

  const modelOptionSel = s.modelOption ?? '[role="menuitemradio"]';

  async function openModelMenu(page) {
    if (!s.modelButton) return false;
    // menu có thể đang mở/đang đóng dở (hiệu ứng) → đóng hẳn rồi mới mở lại
    if (await anyVisible(page, modelOptionSel)) await closeModelMenu(page);
    // vài trang vẽ lại nút ngay sau khi đổi model → cú bấm có thể rơi vào nút cũ; thử lại tối đa 3 lần
    for (let attempt = 0; attempt < 3; attempt++) {
      const button = visibleLoc(page, s.modelButton).first();
      await button.waitFor({ timeout: 5000 }).catch(() => {}); // nút có thể hiện muộn hơn ô nhập
      if ((await button.count()) === 0) return false;
      await button.click({ timeout: 5000 }).catch(() => {});
      try {
        await visibleLoc(page, modelOptionSel).first().waitFor({ timeout: 3000 });
        await expandMoreModels(page);
        return true;
      } catch {
        await sleep(500);
      }
    }
    return false;
  }

  // Model phụ nằm trong mục con (vd. Claude: "More models") → rê chuột để mở ra
  const MORE_MODELS = /^\s*(more models|other models|thêm mô hình|mô hình khác|xem thêm mô hình)/i;
  async function expandMoreModels(page) {
    const more = visibleLoc(page, '[role="menuitem"][aria-haspopup="menu"]').filter({ hasText: MORE_MODELS });
    const n = await more.count().catch(() => 0);
    for (let i = 0; i < n; i++) {
      await more.nth(i).hover({ timeout: 2000 }).catch(() => {});
      await sleep(700);
    }
  }

  async function readModelOptions(page) {
    const all = await visibleLoc(page, modelOptionSel).evaluateAll((els) =>
      els.map((e, index) => {
        const lines = e.innerText.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
        return { index, name: lines[0] ?? '', description: lines.slice(1).join(' '), checked: e.getAttribute('aria-checked') === 'true' };
      }));
    const seen = new Set();
    return all.filter((o) => o.name && !seen.has(o.name) && seen.add(o.name));
  }

  async function closeModelMenu(page) {
    await page.keyboard.press('Escape').catch(() => {});
    const until = Date.now() + 3000;
    while (Date.now() < until && (await anyVisible(page, modelOptionSel))) await sleep(150);
  }

  async function clickSend(page) {
    if (!s.sendButton) return page.keyboard.press('Enter');
    const button = visibleLoc(page, s.sendButton).first();
    // nút gửi thường chỉ hiện sau khi gõ chữ
    const appearBy = Date.now() + 2000;
    while (Date.now() < appearBy && (await button.count()) === 0) await sleep(200);
    if ((await button.count()) === 0) return page.keyboard.press('Enter');
    // có nút nhưng còn khoá (đang tải tệp lên) → chờ tối đa 60s
    const enabledBy = Date.now() + 60000;
    while (Date.now() < enabledBy && !(await button.isEnabled().catch(() => false))) await sleep(300);
    if (await button.isEnabled().catch(() => false)) return button.click();
    return page.keyboard.press('Enter');
  }

  return {
    id: def.id,
    def,

    async ensureChat(page, chatUrl) {
      const target = chatUrl || def.newChatUrl;
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60000 });
      const waitFor = [s.input, s.loginMarker, s.captchaMarker].filter(Boolean).join(', ');
      await visibleLoc(page, waitFor).first().waitFor({ state: 'attached', timeout: 30000 }).catch(() => {});
      await sleep(800);
    },

    async checkState(page) {
      if (await anyVisible(page, s.captchaMarker)) return 'captcha';
      const title = await page.title().catch(() => '');
      if (/just a moment|một chút|verify you are human/i.test(title)) return 'captcha';
      if (await anyVisible(page, s.loginMarker)) return 'needs_login';
      if (!(await anyVisible(page, s.input))) return 'needs_login';
      return 'ok';
    },

    async attach(page, paths) {
      const names = paths.map((p) => path.basename(p));
      try {
        const before = s.attachmentPreview ? await count(page, s.attachmentPreview) : 0;
        if (def.setFiles) {
          await def.setFiles(page, paths);
        } else if (s.fileInput && (await count(page, s.fileInput)) > 0) {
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
            // không đủ preview: tệp không thấy tên trên trang coi là bị từ chối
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

    stop,

    /** Đọc danh sách model chọn được từ menu của trang. null = trang không có / chưa hỗ trợ chọn model. */
    async getModels(page) {
      const opened = await openModelMenu(page);
      if (!opened) return null;
      const options = await readModelOptions(page);
      await closeModelMenu(page);
      return {
        current: options.find((o) => o.checked)?.name ?? null,
        options: options.map(({ name, description }) => ({ name, description })),
      };
    },

    /** Chọn model theo tên (dòng đầu của mục trong menu). */
    async setModel(page, name) {
      const opened = await openModelMenu(page);
      if (!opened) return { ok: false, current: null };
      const options = await readModelOptions(page);
      const current = options.find((o) => o.checked)?.name ?? null;
      const target = options.find((o) => o.name === name) ?? options.find((o) => o.name.startsWith(name) || name.startsWith(o.name));
      if (!target) {
        await closeModelMenu(page);
        return { ok: false, current };
      }
      if (target.checked) {
        await closeModelMenu(page);
        return { ok: true, current: target.name };
      }
      // bấm trực tiếp (không rê chuột): ChatGPT mở menu con khi rê chuột qua một model, làm menu chính bị 'inert'
      await visibleLoc(page, modelOptionSel).nth(target.index).evaluate((el) => el.click());
      await sleep(500);
      if (await anyVisible(page, modelOptionSel)) await closeModelMenu(page);
      return { ok: true, current: target.name };
    },

    async send(page, text) {
      // trang vẫn đang trả lời câu trước (vd. lần trước bị dừng/quá giờ) → dừng hẳn rồi mới gửi
      if (await isGenerating(page)) await stop(page);
      STATE.set(page, { n0: await count(page, s.assistantMessage) });
      const input = visibleLoc(page, s.input).first();
      await input.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Delete');
      if (def.fillInput) await def.fillInput(page, text);
      else await page.keyboard.insertText(text);
      await sleep(300);
      await clickSend(page);
    },

    async waitForDone(page, { timeoutMs = 0, startTimeoutMs = 180000, stableMs = 3000, signal, onProgress } = {}) {
      const { n0 } = STATE.get(page) ?? { n0: 0 };
      const stableWindow = Math.max(stableMs, def.minStableMs ?? 0);
      const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : Infinity; // 0 = không giới hạn
      const stopped = () => signal?.aborted || Date.now() >= deadline;

      // 1) chờ AI bắt đầu trả lời
      const startDeadline = Math.min(deadline, Date.now() + (startTimeoutMs || 180000));
      for (;;) {
        assertAlive(page);
        if (stopped()) return { timedOut: true };
        if ((await count(page, s.assistantMessage)) > n0 || (await isGenerating(page))) break;
        if (Date.now() >= startDeadline) throw new Error('Không thấy AI bắt đầu trả lời');
        await sleep(300);
      }

      // 2) chờ hết sinh + nội dung đứng yên đủ lâu
      let prev = null;
      let stableSince = Date.now();
      for (;;) {
        assertAlive(page);
        if (stopped()) return { timedOut: true };
        const gen = await isGenerating(page);
        const newMessage = (await count(page, s.assistantMessage)) > n0;
        const text = newMessage ? await lastText(page) : '';
        if (text !== prev) {
          prev = text;
          stableSince = Date.now();
          onProgress?.(text.length);
        }
        if (!gen && newMessage && text && Date.now() - stableSince >= stableWindow) return { timedOut: false };
        await sleep(400);
      }
    },

    async extract(page) {
      // chỉ lấy câu trả lời MỚI (sau lần gửi gần nhất), tránh lưu nhầm câu trả lời cũ
      const n0 = STATE.get(page)?.n0 ?? 0;
      if ((await count(page, s.assistantMessage)) <= n0) return '';
      if (s.userMessage) {
        // trang trả lời bằng nhiều bong bóng liên tiếp (vd. Muse) → gom mọi bong bóng sau câu hỏi cuối
        return page.evaluate(({ userSel, msgSel, contentSel }) => {
          const users = [...document.querySelectorAll(userSel)];
          const lastUser = users[users.length - 1];
          const replies = [...document.querySelectorAll(msgSel)].filter(
            (m) => !lastUser || (lastUser.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING),
          );
          return replies
            .map((m) => {
              if (!contentSel) return m.innerHTML;
              const els = [...m.querySelectorAll(contentSel)];
              return els.filter((e) => !els.some((o) => o !== e && o.contains(e))).map((e) => e.innerHTML).join('\n');
            })
            .filter(Boolean)
            .join('\n');
        }, { userSel: s.userMessage, msgSel: s.assistantMessage, contentSel: s.assistantContent ?? null });
      }
      const msg = lastMessage(page);
      if (s.assistantContent) {
        const parts = await msg.locator(s.assistantContent).evaluateAll((els) => {
          // bỏ khối lồng trong khối khác để không lặp nội dung
          const top = els.filter((e) => !els.some((o) => o !== e && o.contains(e)));
          return top.map((e) => e.innerHTML);
        });
        if (parts.length) return parts.join('\n');
      }
      return msg.innerHTML();
    },
  };
}
