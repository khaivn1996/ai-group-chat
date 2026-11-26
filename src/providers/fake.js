import path from 'node:path';

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

/**
 * Provider giả: dùng cho test và chế độ `--fake` (phát triển UI không cần Chrome).
 * opts: delayMs, reply(text)→html, fail (message), state, hang, rejectFiles
 */
export function createFakeProvider(id, opts = {}) {
  const provider = {
    id,
    opts: { delayMs: 50, ...opts },
    sent: [],
    attached: [],
    ensured: [],
    stopped: 0,
    modelCalls: [],
    models: ['Fake Mini', 'Fake Pro', 'Neon'],
    currentModel: 'Fake Mini',
    async getModels() {
      return { current: provider.currentModel, options: provider.models.map((name) => ({ name, description: '' })) };
    },
    async setModel(page, name) {
      provider.modelCalls.push(name);
      if (!provider.models.includes(name)) return { ok: false, current: provider.currentModel };
      provider.currentModel = name;
      return { ok: true, current: name };
    },
    async stop() {
      provider.stopped++;
    },
    async ensureChat(page, chatUrl) {
      provider.ensured.push(chatUrl);
      page.lastText = '';
    },
    async checkState() {
      return provider.opts.state ?? 'ok';
    },
    async attach(page, paths) {
      provider.attached.push(paths);
      return { failed: provider.opts.rejectFiles ? paths.map((p) => path.basename(p)) : [] };
    },
    async send(page, text) {
      if (provider.opts.fail) throw new Error(provider.opts.fail);
      provider.sent.push(text);
      page.lastText = text;
    },
    async waitForDone(page, { signal, onProgress } = {}) {
      if (provider.opts.hang) {
        await new Promise((resolve) => {
          if (signal?.aborted) return resolve();
          signal?.addEventListener('abort', resolve, { once: true });
        });
        return { timedOut: true };
      }
      await sleep(provider.opts.delayMs, signal);
      onProgress?.(page.lastText.length);
      return { timedOut: Boolean(signal?.aborted) };
    },
    async extract(page) {
      if (provider.opts.hang) return provider.opts.partial ?? `<p>${id}: partial</p>`;
      const reply = provider.opts.reply ?? ((text) => `<p>${id}: ${text}</p>`);
      return reply(page.lastText);
    },
  };
  return provider;
}

export function createFakeHub({ connected = true } = {}) {
  const pages = new Map();
  return {
    async getPage(aiId) {
      if (!pages.has(aiId)) pages.set(aiId, { lastText: '', url: () => `fake://${aiId}/chat` });
      return pages.get(aiId);
    },
    status() {
      return connected ? { connected: true } : { connected: false, error: 'Chưa kết nối Chrome' };
    },
  };
}
