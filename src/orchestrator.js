import { EventEmitter } from 'node:events';
import path from 'node:path';
import { parseMessage } from './router.js';
import { prepareSynthesis } from './synthesis.js';
import { htmlToMarkdown } from './markdown.js';

export class BusyError extends Error {
  constructor() {
    super('Đang có vòng hỏi chưa xong.');
    this.name = 'BusyError';
  }
}

const DEFAULT_SYNTHESIS_INSTRUCTION = 'Hãy review và tổng hợp giúp tôi kết luận.';

/**
 * Điều phối một vòng hỏi: gửi song song tới các AI, cập nhật trạng thái, lưu .md.
 * Events: 'status' {sessionId, round, ai, status, warnings?, error?}, 'answer' {...markdown}, 'round' {sessionId, round}, 'idle'.
 */
export class Orchestrator extends EventEmitter {
  #controller = null;

  constructor({ storage, providers, hub, config, models = null }) {
    super();
    this.models = models;
    this.storage = storage;
    this.providers = providers;
    this.hub = hub;
    this.config = config;
  }

  get busy() {
    return this.#controller !== null;
  }

  /** Bắt đầu một vòng (đồng bộ: validate + tạo round), trả về {round, done}. */
  start(sessionId, { text = '', files = [], forceSynthesis = null, enabled } = {}) {
    if (this.busy) throw new BusyError();
    const parsed = parseMessage(text, { enabled: enabled ?? this.config.enabled, forceSynthesis });
    let prompt = parsed.text;
    let extraFiles = [];

    if (parsed.mode === 'synthesis') {
      const session = this.storage.getSession(sessionId);
      const prep = prepareSynthesis({
        session,
        storage: this.storage,
        synthesizer: parsed.synthesizer,
        instruction: parsed.text || DEFAULT_SYNTHESIS_INSTRUCTION,
        threshold: this.config.synthesisAttachThreshold,
        roundDir: this.storage.roundDir(sessionId, this.storage.nextRoundNo(sessionId)),
      });
      prompt = prep.text;
      extraFiles = prep.attachments;
    }

    const question = text.trim() || (parsed.mode === 'synthesis' ? DEFAULT_SYNTHESIS_INSTRUCTION : '');
    let round = this.storage.addRound(sessionId, {
      question,
      mode: parsed.mode,
      synthesizer: parsed.synthesizer,
      targets: parsed.targets,
      prompt,
      extraFiles,
    });
    if (files.length) this.storage.saveAttachments(sessionId, round.no, files);
    round = this.storage.getSession(sessionId).rounds.find((r) => r.no === round.no);

    this.#controller = new AbortController();
    this.emit('round', { sessionId, round });
    const done = this.#runTargets(sessionId, round, round.targets);
    return { round, done };
  }

  async run(sessionId, opts) {
    const { round, done } = this.start(sessionId, opts);
    await done;
    return round;
  }

  async retry(sessionId, roundNo, aiId) {
    if (this.busy) throw new BusyError();
    const round = this.storage.getSession(sessionId).rounds.find((r) => r.no === roundNo);
    if (!round) throw new Error(`Không có vòng ${roundNo}`);
    this.#controller = new AbortController();
    await this.#runTargets(sessionId, round, [aiId]);
  }

  cancel() {
    this.#controller?.abort();
  }

  async #runTargets(sessionId, round, targets) {
    const runSignal = this.#controller.signal;
    const files = [
      ...round.attachments.map((name) => path.join(this.storage.roundDir(sessionId, round.no), 'attachments', name)),
      ...(round.extraFiles ?? []),
    ];
    try {
      for (const ai of targets) this.#setStatus(sessionId, round.no, ai, 'queued');
      await Promise.allSettled(targets.map((ai) => this.#runOne(sessionId, round, ai, files, runSignal)));
    } finally {
      this.#controller = null;
      this.emit('idle');
    }
  }

  async #runOne(sessionId, round, ai, files, runSignal) {
    const provider = this.providers[ai];
    // setTimeout thường (không unref) để AI treo chắc chắn được đánh dấu timeout
    const timeoutCtl = new AbortController();
    // timeoutMs = 0 → không giới hạn: chờ tới khi AI trả lời xong (người dùng vẫn có nút Dừng)
    const timer = this.config.timeoutMs > 0 ? setTimeout(() => timeoutCtl.abort(), this.config.timeoutMs) : null;
    const aiSignal = AbortSignal.any([runSignal, timeoutCtl.signal]);
    let page = null;
    const warnings = [];
    try {
      if (!provider) throw new Error(`Không có provider cho ${ai}`);
      this.#setStatus(sessionId, round.no, ai, 'sending');
      page = await this.hub.getPage(ai);
      const chatUrl = this.storage.getSession(sessionId).chats[ai] ?? null;
      await provider.ensureChat(page, chatUrl);
      const state = await provider.checkState(page);
      if (state !== 'ok') {
        this.#setStatus(sessionId, round.no, ai, state);
        return;
      }
      const preferred = this.models?.get(ai);
      if (preferred && provider.setModel) {
        const r = await provider.setModel(page, preferred).catch(() => ({ ok: false, current: null }));
        if (!r.ok) warnings.push(`Không chọn được model "${preferred}", đang dùng "${r.current ?? 'mặc định'}"`);
      }
      if (files.length) {
        const { failed } = await provider.attach(page, files);
        if (failed.length) warnings.push(`Không nhận được tệp: ${failed.join(', ')}`);
      }
      if (runSignal.aborted) throw new Error('cancelled');
      await provider.send(page, round.prompt);
      this.#setStatus(sessionId, round.no, ai, 'typing', { warnings });

      const { timedOut } = await provider.waitForDone(page, {
        timeoutMs: this.config.timeoutMs,
        startTimeoutMs: this.config.startTimeoutMs,
        stableMs: this.config.stableMs,
        signal: aiSignal,
        onProgress: (chars) => this.emit('progress', { sessionId, round: round.no, ai, chars }),
      });
      const status = !timedOut ? 'done' : runSignal.aborted ? 'cancelled' : 'timeout';
      // hết giờ / bị huỷ: bấm Dừng trên trang để lần gửi sau không bị kẹt
      if (timedOut) await provider.stop?.(page).catch(() => {});
      let html = '';
      try {
        html = await provider.extract(page);
      } catch (err) {
        if (status === 'done') throw err;
      }
      const markdown = htmlToMarkdown(html);
      const chatUrlNow = page.url();
      this.storage.writeAnswer(sessionId, round.no, ai, { markdown, status, chatUrl: chatUrlNow, warnings });
      if (chatUrlNow) this.storage.setChatUrl(sessionId, ai, chatUrlNow);
      this.emit('answer', { sessionId, round: round.no, ai, markdown, status, warnings });
      this.emit('status', { sessionId, round: round.no, ai, status, warnings });
    } catch (err) {
      const cancelled = runSignal.aborted;
      const status = cancelled ? 'cancelled' : 'error';
      const error = cancelled ? undefined : err.message;
      this.#setStatus(sessionId, round.no, ai, status, { warnings, ...(error ? { error } : {}) });
    } finally {
      clearTimeout(timer);
    }
  }

  #setStatus(sessionId, roundNo, ai, status, extra = {}) {
    this.storage.setAnswerStatus(sessionId, roundNo, ai, status, extra);
    this.emit('status', { sessionId, round: roundNo, ai, status, ...extra });
  }
}
