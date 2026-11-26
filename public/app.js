/* AI Group Chat — giao diện (vanilla JS) */
const $ = (id) => document.getElementById(id);
const EMPTY_NODE = document.getElementById('empty');

const STATUS_LABEL = {
  queued: 'Đang chờ',
  sending: 'Đang gửi',
  typing: 'Đang trả lời',
  done: 'Xong',
  error: 'Lỗi',
  needs_login: 'Cần đăng nhập trong cửa sổ Chrome',
  captcha: 'Cần xác minh trong cửa sổ Chrome',
  timeout: 'Quá thời gian (đã lưu phần có)',
  cancelled: 'Đã dừng',
  interrupted: 'Bị gián đoạn',
};
const RETRYABLE = new Set(['error', 'needs_login', 'captcha', 'timeout', 'cancelled', 'interrupted']);
const ALIASES = { chatgpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity' };

const state = {
  members: [],
  enabled: new Set(),
  session: null, // session đang mở
  busy: false,
  pending: [], // File[] chờ gửi
  answers: new Map(), // `${round}:${ai}` → markdown
};

/* ---------- tiện ích ---------- */
const storageGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const storageSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* bỏ qua */ } };
const member = (id) => state.members.find((m) => m.id === id) ?? { id, name: id, color: '#888' };
const stripFrontMatter = (t) => t.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n\r?\n?/, '');
const renderMd = (md) => DOMPurify.sanitize(marked.parse(md ?? ''));
const isImage = (name) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
const fileUrl = (rel) => `/files/${encodeURIComponent(state.session.id)}/${rel.split('/').map(encodeURIComponent).join('/')}`;

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Lỗi ${res.status}`);
  return body;
}

function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'style') n.style.cssText = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) n.append(c);
  return n;
}

function showError(msg) {
  const box = $('composerError');
  box.textContent = msg;
  box.hidden = !msg;
}

/* ---------- thành viên & trạng thái ---------- */
async function loadMembers() {
  state.members = await api('/api/members');
  const parse = (k) => { try { return JSON.parse(storageGet(k) ?? 'null'); } catch { return null; } };
  const savedIds = parse('aigc.enabled');
  // 'aigc.known' = các AI đã có lúc lưu công tắc; AI mới thêm sau đó dùng mặc định của server (bật)
  const known = new Set(parse('aigc.known') ?? ['chatgpt', 'gemini', 'claude', 'perplexity']);
  const defaults = state.members.filter((m) => m.enabled).map((m) => m.id);
  state.enabled = new Set(savedIds ? [...savedIds, ...defaults.filter((id) => !known.has(id))] : defaults);
  storageSet('aigc.known', JSON.stringify(state.members.map((m) => m.id)));
  renderMembers();
  renderSynthMenu();
}

function renderMembers() {
  $('members').replaceChildren(
    ...state.members.map((m) =>
      el('li', {},
        el('span', { class: 'dot', style: `background:${m.color}` }),
        el('div', { class: 'member-info' },
          el('span', { class: 'name' }, m.name),
          el('button', {
            type: 'button',
            class: 'model-btn',
            title: 'Đổi model của AI này',
            onclick: (e) => { e.stopPropagation(); openModelMenu(m, e.currentTarget.closest('li')); },
          }, m.model ? `Model: ${m.model}` : 'Model: mặc định của trang')),
        el('label', { class: 'switch', title: 'Bật/tắt trong câu hỏi chung' },
          el('input', {
            type: 'checkbox',
            checked: state.enabled.has(m.id),
            'aria-label': `Bật ${m.name}`,
            onchange: (e) => {
              e.target.checked ? state.enabled.add(m.id) : state.enabled.delete(m.id);
              storageSet('aigc.enabled', JSON.stringify([...state.enabled]));
              storageSet('aigc.known', JSON.stringify(state.members.map((x) => x.id)));
            },
          }),
          el('span'))),
    ),
  );
}

/* ---------- chọn model ---------- */
function closeModelMenus() {
  for (const n of document.querySelectorAll('.model-menu')) n.remove();
}

async function openModelMenu(m, li) {
  const existing = li.querySelector('.model-menu');
  closeModelMenus();
  if (existing) return; // bấm lại → đóng
  if (state.busy) return showError('Đang có vòng hỏi chưa xong.');
  const menu = el('ul', { class: 'model-menu' }, el('li', { class: 'muted' }, `Đang đọc model của ${m.name}…`));
  li.append(menu);
  let data;
  try {
    data = await api(`/api/models/${m.id}`);
  } catch (err) {
    menu.replaceChildren(el('li', { class: 'muted' }, err.message));
    return;
  }
  if (!menu.isConnected) return;
  const chosen = data.preferred ?? null;
  const pick = async (name) => {
    closeModelMenus();
    try {
      const r = await api(`/api/models/${m.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
      m.model = r.preferred;
      renderMembers();
    } catch (err) { showError(err.message); }
  };
  const items = [
    el('li', { class: chosen ? '' : 'active', onclick: () => pick(null) },
      el('span', { class: 'check' }, chosen ? '' : '✓'),
      el('span', {}, el('strong', {}, 'Mặc định của trang'), el('small', {}, data.current ? `Hiện tại: ${data.current}` : 'Không ép model'))),
    ...data.options.map((o) => el('li', { class: chosen === o.name ? 'active' : '', onclick: () => pick(o.name) },
      el('span', { class: 'check' }, chosen === o.name ? '✓' : ''),
      el('span', {}, el('strong', {}, o.name), o.description ? el('small', {}, o.description) : null))),
  ];
  if (!data.options.length) items.push(el('li', { class: 'muted' }, 'Trang này chưa hỗ trợ chọn model.'));
  menu.replaceChildren(...items);
}

async function refreshStatus() {
  try {
    const st = await api('/api/status');
    setBusy(st.busy);
    const box = $('chromeStatus');
    const ok = st.chrome.connected;
    box.className = `chrome-status ${ok ? 'ok' : 'bad'}`;
    const shown = st.chrome.mode === 'shown';
    const label = st.mode === 'fake'
      ? 'Chế độ thử (AI giả lập)'
      : !ok ? 'Chưa kết nối Chrome' : shown ? 'Chrome đang hiện cửa sổ' : 'Chrome đang chạy ẩn';
    const toggle = st.mode !== 'fake' && st.chrome.mode
      ? el('button', {
        type: 'button',
        class: 'link-btn',
        title: shown ? 'Ẩn cửa sổ Chrome, chạy ngầm' : 'Mở cửa sổ Chrome để đăng nhập hoặc xác minh captcha',
        onclick: (e) => switchChrome(!shown, e.target),
      }, shown ? 'Ẩn Chrome' : 'Hiện cửa sổ')
      : null;
    box.replaceChildren(...[el('span', { class: 'led' }), el('span', { class: 'chrome-label' }, label), toggle].filter(Boolean));
  } catch { /* server tắt */ }
}

async function switchChrome(show, btn) {
  if (state.busy) return showError('Đang có vòng hỏi chưa xong.');
  btn.disabled = true;
  btn.textContent = 'Đang chuyển…';
  showError('');
  try {
    await api('/api/chrome', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ show }) });
  } catch (err) { showError(err.message); }
  refreshStatus();
}

function setBusy(busy) {
  state.busy = busy;
  $('sendBtn').hidden = busy;
  $('stopBtn').hidden = !busy;
  $('synthBtn').disabled = busy;
  document.body.classList.toggle('busy', busy);
}

/* ---------- phiên ---------- */
async function loadSessions() {
  const list = await api('/api/sessions');
  $('sessions').replaceChildren(
    ...list.map((s) =>
      el('li', { class: state.session?.id === s.id ? 'active' : '' },
        el('button', { onclick: () => openSession(s.id), title: s.title },
          s.title, el('small', {}, new Date(s.createdAt).toLocaleString('vi-VN'))))),
  );
}

async function openSession(id) {
  state.session = await api(`/api/sessions/${encodeURIComponent(id)}`);
  state.answers.clear();
  storageSet('aigc.session', id);
  $('sidebar').classList.remove('open');
  await loadAnswerFiles();
  renderSession();
  loadSessions();
}

function newSession() {
  state.session = null;
  state.answers.clear();
  storageSet('aigc.session', '');
  $('sidebar').classList.remove('open');
  renderSession();
  loadSessions();
  $('input').focus();
}

async function loadAnswerFiles() {
  const jobs = [];
  for (const r of state.session.rounds) {
    for (const [ai, a] of Object.entries(r.answers)) {
      if (!a.file) continue;
      jobs.push(
        fetch(fileUrl(a.file)).then((res) => (res.ok ? res.text() : '')).then((t) => {
          state.answers.set(`${r.no}:${ai}`, stripFrontMatter(t).trim());
        }),
      );
    }
  }
  await Promise.all(jobs);
}

/* ---------- hiển thị ---------- */
function renderSession() {
  const box = $('messages');
  $('sessionTitle').textContent = state.session?.title ?? 'Phiên mới';
  if (!state.session || !state.session.rounds.length) {
    box.replaceChildren(EMPTY_NODE);
    return;
  }
  box.replaceChildren(...state.session.rounds.map(renderRound));
  box.scrollTop = box.scrollHeight;
}


function renderRound(r) {
  const tag = r.mode === 'synthesis'
    ? `Tổng hợp bởi ${member(r.synthesizer).name}`
    : r.targets.length < state.members.length ? `Gửi: ${r.targets.map((t) => member(t).name).join(', ')}` : null;
  const files = r.attachments.map((name) => {
    const url = fileUrl(`round-${String(r.no).padStart(2, '0')}/attachments/${name}`);
    return isImage(name)
      ? el('a', { href: url, target: '_blank' }, el('img', { src: url, alt: name }))
      : el('a', { href: url, target: '_blank' }, `📄 ${name}`);
  });
  const user = el('div', { class: 'user-msg' },
    tag && el('div', { class: 'tag' }, tag),
    el('div', {}, r.question),
    files.length ? el('div', { class: 'user-files' }, files) : null);
  const answers = el('div', { class: `answers${r.targets.length === 1 ? ' single' : ''}` },
    ...r.targets.map((ai) => renderAnswer(r, ai)));
  return el('div', { class: 'round', 'data-round': r.no }, user, answers);
}

function renderAnswer(r, ai) {
  const a = r.answers[ai] ?? { status: 'queued', warnings: [] };
  const m = member(ai);
  const md = state.answers.get(`${r.no}:${ai}`) ?? '';
  const body = el('div', { class: 'ai-body' });
  if (md) body.innerHTML = renderMd(md);
  else if (a.error) body.textContent = a.error;

  const actions = el('div', { class: 'ai-actions' },
    md ? el('button', { type: 'button', onclick: (e) => copyText(md, e.target) }, 'Copy') : null,
    a.file ? el('a', { href: fileUrl(a.file), target: '_blank' }, 'Mở .md') : null,
    a.chatUrl && /^https?:/.test(a.chatUrl) ? el('a', { href: a.chatUrl, target: '_blank', title: 'Mở cuộc chat trên web' }, 'Web') : null,
    RETRYABLE.has(a.status) ? el('button', { type: 'button', class: 'retry-btn', onclick: () => retry(r.no, ai) }, 'Thử lại') : null);

  return el('article', { class: 'ai-msg', style: `--ai-color:${m.color}`, 'data-ai': ai },
    el('div', { class: 'ai-head' },
      el('span', { class: 'who' }, r.mode === 'synthesis' ? `${m.name} · Tổng hợp` : m.name),
      statusNode(r, a),
      actions),
    body,
    a.warnings?.length ? el('div', { class: 'ai-warn' }, a.warnings.map((w) => `⚠ ${w}`).join(' · ')) : null);
}

const IN_FLIGHT = new Set(['queued', 'sending', 'typing']);

function fmtElapsed(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Nhãn trạng thái; khi AI đang chạy thì kèm đồng hồ đếm thời gian chờ. */
function statusNode(r, a) {
  const label = STATUS_LABEL[a.status] ?? a.status;
  if (!IN_FLIGHT.has(a.status)) return el('span', { class: `status ${a.status}` }, label);
  const since = a.since ?? Date.parse(r.createdAt);
  return el('span', { class: `status ${a.status}`, 'data-since': since, 'data-label': label }, `${label} · ${fmtElapsed(Date.now() - since)}`);
}

function tickElapsed() {
  for (const n of document.querySelectorAll('.ai-head .status[data-since]')) {
    n.textContent = `${n.dataset.label} · ${fmtElapsed(Date.now() - Number(n.dataset.since))}`;
  }
}

function rerenderAnswer(roundNo, ai) {
  const r = state.session?.rounds.find((x) => x.no === roundNo);
  const node = document.querySelector(`.round[data-round="${roundNo}"] .ai-msg[data-ai="${ai}"]`);
  if (!r || !node) return;
  const box = $('messages');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  node.replaceWith(renderAnswer(r, ai));
  if (atBottom) box.scrollTop = box.scrollHeight;
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Đã copy';
    setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
  } catch { btn.textContent = 'Không copy được'; }
}

/* ---------- gửi ---------- */
async function ensureSession(text) {
  if (state.session) return state.session;
  const title = (text || state.pending[0]?.name || 'Phiên mới').replace(/\s+/g, ' ').slice(0, 80);
  state.session = await api('/api/sessions', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title }),
  });
  storageSet('aigc.session', state.session.id);
  loadSessions();
  return state.session;
}

async function send({ forceSynthesis } = {}) {
  const input = $('input');
  const text = input.value;
  if (!text.trim() && !state.pending.length && !forceSynthesis) return;
  if (state.busy) return;
  showError('');
  try {
    const session = await ensureSession(text);
    const fd = new FormData();
    fd.append('text', text);
    fd.append('enabled', JSON.stringify([...state.enabled]));
    if (forceSynthesis) fd.append('forceSynthesis', forceSynthesis);
    for (const f of state.pending) fd.append('files', f, f.name);
    setBusy(true);
    const { round } = await api(`/api/sessions/${encodeURIComponent(session.id)}/messages`, { method: 'POST', body: fd });
    upsertRound(round);
    input.value = '';
    autosize();
    state.pending = [];
    renderPending();
  } catch (err) {
    showError(err.message);
    refreshStatus();
  }
}

async function retry(roundNo, ai) {
  if (state.busy) return showError('Đang có vòng hỏi chưa xong.');
  showError('');
  try {
    await api(`/api/sessions/${encodeURIComponent(state.session.id)}/retry/${ai}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ round: roundNo }),
    });
    setBusy(true);
  } catch (err) { showError(err.message); }
}

function upsertRound(round) {
  if (!state.session) return;
  const i = state.session.rounds.findIndex((r) => r.no === round.no);
  if (i >= 0) state.session.rounds[i] = round;
  else state.session.rounds.push(round);
  renderSession();
}

/* ---------- đính kèm ---------- */
function addFiles(list) {
  for (const f of list) {
    const name = f.name && f.name !== 'image.png' ? f.name : `anh-dan-${Date.now()}.png`;
    state.pending.push(f.name === name ? f : new File([f], name, { type: f.type }));
  }
  renderPending();
}

function renderPending() {
  $('attachments').replaceChildren(
    ...state.pending.map((f, i) =>
      el('div', { class: 'chip' },
        f.type.startsWith('image/') ? el('img', { src: URL.createObjectURL(f), alt: '' }) : el('span', {}, '📄'),
        el('span', { title: f.name }, f.name),
        el('button', { type: 'button', 'aria-label': `Bỏ ${f.name}`, onclick: () => { state.pending.splice(i, 1); renderPending(); } }, '✕'))),
  );
}

/* ---------- @mention ---------- */
let mentionIndex = 0;
function mentionQuery() {
  const input = $('input');
  const before = input.value.slice(0, input.selectionStart);
  const m = /(^|\s)@([\p{L}]*)$/u.exec(before);
  return m ? m[2].toLowerCase() : null;
}

function updateMentionPop() {
  const q = mentionQuery();
  const pop = $('mentionPop');
  if (q === null) { pop.hidden = true; return; }
  const items = state.members.filter((m) => ALIASES[m.id].toLowerCase().startsWith(q) || m.name.toLowerCase().startsWith(q));
  if (!items.length) { pop.hidden = true; return; }
  mentionIndex = Math.min(mentionIndex, items.length - 1);
  pop.replaceChildren(...items.map((m, i) =>
    el('li', { class: i === mentionIndex ? 'active' : '', 'data-id': m.id, onmousedown: (e) => { e.preventDefault(); insertMention(m.id); } },
      el('span', { class: 'dot', style: `background:${m.color}` }), m.name)));
  pop.hidden = false;
}

function insertMention(id) {
  const input = $('input');
  const pos = input.selectionStart;
  const before = input.value.slice(0, pos).replace(/@[\p{L}]*$/u, `@${ALIASES[id]} `);
  input.value = before + input.value.slice(pos);
  input.selectionStart = input.selectionEnd = before.length;
  $('mentionPop').hidden = true;
  input.focus();
}

/* ---------- tổng hợp ---------- */
function renderSynthMenu() {
  $('synthMenu').replaceChildren(...state.members.map((m) =>
    el('li', { onclick: () => { $('synthMenu').hidden = true; send({ forceSynthesis: m.id }); } },
      el('span', { class: 'dot', style: `background:${m.color}` }), m.name)));
}

/* ---------- SSE ---------- */
function connectEvents() {
  const es = new EventSource('/api/events');
  const mine = (d) => state.session && d.sessionId === state.session.id;
  es.addEventListener('round', (e) => {
    const d = JSON.parse(e.data);
    setBusy(true);
    if (mine(d)) upsertRound(d.round);
  });
  es.addEventListener('status', (e) => {
    const d = JSON.parse(e.data);
    if (!mine(d)) return;
    const r = state.session.rounds.find((x) => x.no === d.round);
    if (!r) return;
    const prev = r.answers[d.ai] ?? {};
    const since = IN_FLIGHT.has(d.status) ? (prev.since ?? Date.now()) : undefined;
    r.answers[d.ai] = { ...prev, status: d.status, warnings: d.warnings ?? prev.warnings ?? [], error: d.error, since };
    if (!r.targets.includes(d.ai)) r.targets.push(d.ai);
    rerenderAnswer(d.round, d.ai);
  });
  es.addEventListener('answer', async (e) => {
    const d = JSON.parse(e.data);
    if (!mine(d)) return;
    state.answers.set(`${d.round}:${d.ai}`, d.markdown);
    // lấy lại session để có đường dẫn file + chatUrl
    const fresh = await api(`/api/sessions/${encodeURIComponent(state.session.id)}`);
    if (!state.session || fresh.id !== state.session.id) return;
    const r = fresh.rounds.find((x) => x.no === d.round);
    const local = state.session.rounds.find((x) => x.no === d.round);
    if (r && local) local.answers[d.ai] = r.answers[d.ai];
    rerenderAnswer(d.round, d.ai);
  });
  es.addEventListener('idle', () => { setBusy(false); loadSessions(); });
  es.onerror = () => setTimeout(refreshStatus, 2000);
}

/* ---------- khởi động ---------- */
function autosize() {
  const t = $('input');
  t.style.height = 'auto';
  // + viền 2px (box-sizing: border-box) để không hiện thanh cuộn thừa
  const h = t.scrollHeight + 2;
  t.style.height = `${Math.min(h, 200)}px`;
  t.style.overflowY = h > 200 ? 'auto' : 'hidden';
}

function bind() {
  $('composer').addEventListener('submit', (e) => { e.preventDefault(); send(); });
  $('stopBtn').addEventListener('click', () => api('/api/cancel', { method: 'POST' }).catch(() => {}));
  $('newSession').addEventListener('click', newSession);
  $('menuBtn').addEventListener('click', () => $('sidebar').classList.toggle('open'));
  $('fileInput').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  $('synthBtn').addEventListener('click', () => { $('synthMenu').hidden = !$('synthMenu').hidden; });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.synth-wrap')) $('synthMenu').hidden = true;
    if (!e.target.closest('.model-menu') && !e.target.closest('.model-btn')) closeModelMenus();
  });

  const input = $('input');
  input.addEventListener('input', () => { autosize(); mentionIndex = 0; updateMentionPop(); });
  input.addEventListener('keydown', (e) => {
    const pop = $('mentionPop');
    if (!pop.hidden) {
      const items = [...pop.children];
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        mentionIndex = (mentionIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        updateMentionPop();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertMention(items[mentionIndex].dataset.id);
        return;
      }
      if (e.key === 'Escape') { pop.hidden = true; return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { $('mentionPop').hidden = true; }, 100));
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });

  const main = $('main');
  let depth = 0;
  main.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; $('dropOverlay').hidden = false; } });
  main.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) $('dropOverlay').hidden = true; });
  main.addEventListener('dragover', (e) => e.preventDefault());
  main.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    $('dropOverlay').hidden = true;
    if (e.dataTransfer?.files.length) addFiles(e.dataTransfer.files);
  });
}

(async function init() {
  bind();
  setInterval(tickElapsed, 1000);
  autosize();
  await loadMembers();
  await refreshStatus();
  setInterval(refreshStatus, 10000);
  connectEvents();
  const last = storageGet('aigc.session');
  if (last) {
    try { await openSession(last); return; } catch { /* phiên đã bị xoá */ }
  }
  newSession();
})();
