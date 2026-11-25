import fs from 'node:fs';
import path from 'node:path';
import { MEMBER_IDS } from './members.js';

export const STATUSES = ['queued', 'sending', 'typing', 'done', 'error', 'needs_login', 'captcha', 'timeout', 'cancelled', 'interrupted'];
const IN_FLIGHT = new Set(['queued', 'sending', 'typing']);

const pad = (n) => String(n).padStart(2, '0');

export function slugify(text, max = 40) {
  const s = (text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return s || 'phien';
}

function sanitizeFileName(name) {
  const base = (name ?? '').split(/[\\/]/).pop();
  const clean = base.replace(/[:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').trim();
  return clean || 'tep';
}

function uniqueName(dir, name) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = name;
  for (let i = 2; fs.existsSync(path.join(dir, candidate)); i++) candidate = `${stem} (${i})${ext}`;
  return candidate;
}

function writeAtomic(file, content) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function stripFrontMatter(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n\n?/, '');
}

export class Storage {
  constructor(rootDir, { now = () => new Date() } = {}) {
    this.rootDir = rootDir;
    this.now = now;
    fs.mkdirSync(rootDir, { recursive: true });
    this.#markInterrupted();
  }

  sessionDir(id) {
    return path.join(this.rootDir, id);
  }

  roundDir(id, roundNo) {
    return path.join(this.sessionDir(id), `round-${pad(roundNo)}`);
  }

  createSession(title) {
    const d = this.now();
    const prefix = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
    const base = `${prefix}-${slugify(title)}`;
    let id = base;
    for (let i = 2; fs.existsSync(this.sessionDir(id)); i++) id = `${base}-${i}`;
    fs.mkdirSync(this.sessionDir(id), { recursive: true });
    const session = {
      id,
      title: title || 'Phiên mới',
      createdAt: d.toISOString(),
      chats: Object.fromEntries(MEMBER_IDS.map((m) => [m, null])),
      rounds: [],
    };
    this.#save(session);
    return session;
  }

  getSession(id) {
    const file = path.join(this.sessionDir(id), 'session.json');
    if (!fs.existsSync(file)) throw Object.assign(new Error(`Không tìm thấy phiên ${id}`), { code: 'ENOSESSION' });
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  listSessions() {
    return fs
      .readdirSync(this.rootDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && fs.existsSync(path.join(this.rootDir, e.name, 'session.json')))
      .map((e) => {
        const s = this.getSession(e.name);
        return { id: s.id, title: s.title, createdAt: s.createdAt };
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  }

  nextRoundNo(id) {
    return this.getSession(id).rounds.length + 1;
  }

  /** `prompt` = nội dung thực gửi cho AI, `extraFiles` = tệp hệ thống đính kèm (all-answers.md) — dùng khi Thử lại. */
  addRound(id, { question, mode = 'ask', synthesizer = null, targets = [], prompt = null, extraFiles = [] }) {
    const session = this.getSession(id);
    const no = session.rounds.length + 1;
    const round = {
      no,
      question: question ?? '',
      prompt: prompt ?? question ?? '',
      extraFiles,
      attachments: [],
      mode,
      synthesizer,
      targets,
      createdAt: this.now().toISOString(),
      answers: Object.fromEntries(targets.map((t) => [t, { status: 'queued', file: null, warnings: [], chatUrl: null }])),
    };
    session.rounds.push(round);
    fs.mkdirSync(this.roundDir(id, no), { recursive: true });
    const header = [
      '---',
      `round: ${no}`,
      `mode: ${mode}`,
      `targets: ${JSON.stringify(targets)}`,
      `time: ${round.createdAt}`,
      '---',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(this.roundDir(id, no), 'question.md'), `${header}\n${round.question}\n`, 'utf8');
    this.#save(session);
    return round;
  }

  saveAttachments(id, roundNo, files) {
    const session = this.getSession(id);
    const round = this.#round(session, roundNo);
    const dir = path.join(this.roundDir(id, roundNo), 'attachments');
    fs.mkdirSync(dir, { recursive: true });
    const saved = [];
    for (const f of files) {
      const name = uniqueName(dir, sanitizeFileName(f.originalname));
      const dest = path.join(dir, name);
      fs.copyFileSync(f.path, dest);
      try { fs.unlinkSync(f.path); } catch { /* tệp tạm có thể đã bị xoá */ }
      round.attachments.push(name);
      saved.push(dest);
    }
    this.#save(session);
    return saved;
  }

  answerFileName(round, aiId) {
    return round.mode === 'synthesis' ? `summary-${aiId}.md` : `${aiId}.md`;
  }

  writeAnswer(id, roundNo, aiId, { markdown, status, chatUrl = null, warnings = [] }) {
    const session = this.getSession(id);
    const round = this.#round(session, roundNo);
    const name = this.answerFileName(round, aiId);
    const file = path.join(this.roundDir(id, roundNo), name);
    const header = [
      '---',
      `ai: ${aiId}`,
      `round: ${roundNo}`,
      `time: ${this.now().toISOString()}`,
      `status: ${status}`,
      `chat_url: ${chatUrl ?? ''}`,
      `warnings: ${JSON.stringify(warnings)}`,
      '---',
      '',
    ].join('\n');
    fs.writeFileSync(file, `${header}\n${markdown ?? ''}\n`, 'utf8');
    round.answers[aiId] = { status, file: `round-${pad(roundNo)}/${name}`, warnings, chatUrl };
    this.#save(session);
    return file;
  }

  setAnswerStatus(id, roundNo, aiId, status, extra = {}) {
    const session = this.getSession(id);
    const round = this.#round(session, roundNo);
    const prev = round.answers[aiId] ?? { status: 'queued', file: null, warnings: [], chatUrl: null };
    round.answers[aiId] = { ...prev, ...extra, status };
    this.#save(session);
  }

  setChatUrl(id, aiId, url) {
    const session = this.getSession(id);
    session.chats[aiId] = url;
    this.#save(session);
  }

  readAnswerBody(id, roundNo, aiId) {
    const round = this.#round(this.getSession(id), roundNo);
    const file = path.join(this.roundDir(id, roundNo), this.answerFileName(round, aiId));
    if (!fs.existsSync(file)) return '';
    return stripFrontMatter(fs.readFileSync(file, 'utf8')).trim();
  }

  #round(session, roundNo) {
    const round = session.rounds.find((r) => r.no === roundNo);
    if (!round) throw new Error(`Không có vòng ${roundNo} trong phiên ${session.id}`);
    return round;
  }

  #save(session) {
    writeAtomic(path.join(this.sessionDir(session.id), 'session.json'), JSON.stringify(session, null, 2));
  }

  #markInterrupted() {
    for (const e of fs.readdirSync(this.rootDir, { withFileTypes: true })) {
      const file = path.join(this.rootDir, e.name, 'session.json');
      if (!e.isDirectory() || !fs.existsSync(file)) continue;
      const session = JSON.parse(fs.readFileSync(file, 'utf8'));
      let changed = false;
      for (const r of session.rounds) {
        for (const a of Object.values(r.answers)) {
          if (IN_FLIGHT.has(a.status)) { a.status = 'interrupted'; changed = true; }
        }
      }
      if (changed) this.#save(session);
    }
  }
}
