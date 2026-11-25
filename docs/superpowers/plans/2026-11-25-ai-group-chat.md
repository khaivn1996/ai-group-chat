# AI Group Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trang web localhost kiểu group chat: hỏi 1 lần → ChatGPT, Gemini, Claude.ai, Perplexity (web miễn phí) trả lời song song, lưu `.md`; gọi 1 AI tổng hợp câu trả lời của các AI khác.

**Architecture:** Server Node (Express + SSE) phục vụ UI vanilla JS. Orchestrator điều khiển 4 tab trong một Chrome thật (profile riêng) qua Playwright `connectOverCDP`; mỗi web AI là một adapter khai báo selector trên một provider dùng chung. Mọi dữ liệu nằm trong `data/sessions/<id>/` dưới dạng `session.json` + file `.md`. Có chế độ `fake` (provider giả, không cần Chrome) để test và phát triển UI.

**Tech Stack:** Node 22 (ESM, `node --test`), express, multer, playwright-core, turndown + turndown-plugin-gfm, marked + dompurify (UI), PowerShell launcher.

**Spec:** `docs/specs/2026-11-25-ai-group-chat-design.md`

## Global Constraints

- Không dùng bất kỳ API trả phí / API key nào; chỉ web chat qua Chrome đã đăng nhập.
- Server chỉ bind `127.0.0.1`, port mặc định `3777`; CDP `127.0.0.1:9222`.
- Chrome chạy với `--user-data-dir=<project>/.chrome-profile` (không dùng profile mặc định).
- Thành viên và id cố định: `chatgpt` (ChatGPT), `gemini` (Gemini), `claude` (Claude.ai), `perplexity` (Perplexity).
- Timeout mặc định 5 phút/AI; nội dung ổn định 3 giây mới coi là xong; ngưỡng chuyển synthesis sang đính kèm: 30000 ký tự.
- Mỗi lúc chỉ chạy 1 vòng (toàn server).
- Toàn bộ chữ trên UI và README bằng tiếng Việt; tên file, code, id giữ tiếng Anh.
- Mọi file ghi ra đĩa là UTF-8; không dùng thư viện build frontend.

## Review Focus

1. Câu trả lời sinh rất lâu (model suy luận > 5 phút) → lưu phần đã có, trạng thái `timeout`, không treo vòng — test ở Task 4 (`timeout keeps partial answer`).
2. Tiếng Việt gõ dạng NFD hoặc không dấu ("tong hop", "ket luan") → vẫn nhận lệnh tổng hợp — test ở Task 1.
3. Tệp đính kèm tên có dấu/khoảng trắng/trùng tên → lưu được, không ghi đè, AI nhận đúng file — test ở Task 2 (`attachment names`).
4. Tổng hợp khi các AI khác lỗi hoặc chưa có câu trả lời nào → prompt ghi rõ AI nào thiếu; không có câu trả lời nào thì từ chối kèm thông báo — test ở Task 3.
5. Chrome chưa mở / CDP không kết nối được, hoặc server tắt giữa vòng → server vẫn chạy, gửi trả 503 có thông báo tiếng Việt; vòng dở dang khi tải lại hiện `interrupted` — test ở Task 2 và Task 5.

---

## File Structure

```
package.json  config.json  .gitignore  README.md
scripts/start-chrome.ps1        mở Chrome debug với profile riêng
scripts/smoke.js                gửi 1 câu hỏi tới 1 provider thật (kiểm tra selector)
src/config.js                   loadConfig()
src/members.js                  MEMBERS (id, name, aliases, color, url)
src/router.js                   parseMessage()
src/markdown.js                 htmlToMarkdown()
src/storage.js                  Storage (session/round/answer/attachments)
src/synthesis.js                buildSynthesisPrompt(), prepareSynthesis()
src/orchestrator.js             Orchestrator (EventEmitter)
src/browser.js                  BrowserHub (CDP, 1 tab/AI)
src/providers/base.js           createWebProvider(def)
src/providers/{chatgpt,gemini,claude,perplexity}.js   def selector từng trang
src/providers/fake.js           provider giả cho test + chế độ fake
src/providers/index.js          getProviders(mode)
src/server.js                   createApp({storage, orchestrator, hub}), main
public/index.html app.js style.css
test/*.test.js
```

---

### Task 1: Scaffold + members + router

**Files:**
- Create: `package.json`, `config.json`, `src/config.js`, `src/members.js`, `src/router.js`
- Test: `test/router.test.js`

**Interfaces:**
- Produces:
  - `MEMBERS: Array<{id, name, aliases: string[], color, url}>` — aliases: chatgpt `['chatgpt','gpt']`, gemini `['gemini']`, claude `['claude']`, perplexity `['perplexity','pplx']`; url: `https://chatgpt.com/`, `https://gemini.google.com/app`, `https://claude.ai/new`, `https://www.perplexity.ai/`.
  - `loadConfig(path='config.json') → {port, cdpPort, mode:'live'|'fake', timeoutMs, stableMs, synthesisAttachThreshold, enabled: string[]}`; env `AIGC_MODE` hoặc cờ `--fake` trong argv ghi đè `mode`.
  - `parseMessage(text, {enabled: string[], forceSynthesis?: string}) → {targets: string[], mode: 'ask'|'synthesis', synthesizer: string|null, text: string}`

- [ ] **Step 1: `package.json`** — `"type":"module"`, scripts `start: node src/server.js`, `fake: node src/server.js --fake`, `test: node --test`, `chrome: powershell -ExecutionPolicy Bypass -File scripts/start-chrome.ps1`. Cài: `npm i express multer playwright-core turndown turndown-plugin-gfm marked dompurify`.
- [ ] **Step 2: Viết test router**

```js
const all = ['chatgpt','gemini','claude','perplexity'];
test('no mention → all enabled', () => deepEqual(parseMessage('Thủ đô Pháp?', {enabled: all}).targets, all));
test('disabled AI excluded', () => deepEqual(parseMessage('hi', {enabled: ['gemini','claude']}).targets, ['gemini','claude']));
test('@mention → only mentioned, tokens stripped', () => {
  const r = parseMessage('@Gemini @gpt so sánh giúp', {enabled: all});
  deepEqual(r.targets, ['gemini','chatgpt']); equal(r.text, 'so sánh giúp'); equal(r.mode, 'ask'); });
test('leading name → only that AI, text kept', () => {
  const r = parseMessage('Gemini, giải thích thêm', {enabled: all});
  deepEqual(r.targets, ['gemini']); equal(r.text, 'Gemini, giải thích thêm'); });
test('synthesis trigger', () => {
  const r = parseMessage('Claude hãy review và tổng hợp giúp tôi kết luận', {enabled: all});
  equal(r.mode, 'synthesis'); equal(r.synthesizer, 'claude'); deepEqual(r.targets, ['claude']); });
test('"review" alone is not synthesis', () => equal(parseMessage('Claude review đoạn code này', {enabled: all}).mode, 'ask'));
test('keyword without single target is not synthesis', () => equal(parseMessage('tổng hợp tin tức hôm nay', {enabled: all}).mode, 'ask'));
test('NFD + no-diacritics keywords', () => {
  equal(parseMessage('@gemini tổng hợp'.normalize('NFD'), {enabled: all}).mode, 'synthesis');
  equal(parseMessage('@gemini tong hop giup', {enabled: all}).mode, 'synthesis');
  equal(parseMessage('@gemini ket luan di', {enabled: all}).mode, 'synthesis'); });
test('forceSynthesis', () => equal(parseMessage('', {enabled: all, forceSynthesis: 'gemini'}).synthesizer, 'gemini'));
test('mention of disabled AI still targets it', () => deepEqual(parseMessage('@claude hi', {enabled: ['gemini']}).targets, ['claude']));
test('"gptx" is not a mention', () => deepEqual(parseMessage('@gptx hi', {enabled: all}).targets, all));
```

- [ ] **Step 3: Chạy `npm test` → FAIL (module chưa có)**
- [ ] **Step 4: Implement** — normalize NFC trước khi phân tích; so khớp từ khoá trên chuỗi đã bỏ dấu (`normalize('NFD').replace(/\p{M}/gu,'')`, `đ→d`) với `/\b(tong hop|ket luan)\b/i`; alias khớp cả từ (`(?![\w])`).
- [ ] **Step 5: `npm test` → PASS**
- [ ] **Step 6: Commit** `feat: scaffold, members, router`

### Task 2: markdown + storage

**Files:**
- Create: `src/markdown.js`, `src/storage.js`
- Test: `test/markdown.test.js`, `test/storage.test.js`

**Interfaces:**
- Produces:
  - `htmlToMarkdown(html: string) → string` (turndown, `headingStyle:'atx'`, `codeBlockStyle:'fenced'`, plugin gfm; bỏ `button`, `svg`, `style`, `script`).
  - `class Storage(rootDir)`:
    - `createSession(title) → session` — id `YYYY-MM-DD-HHmm-<slug ≤40 ký tự, bỏ dấu>`, thêm hậu tố `-2`… nếu trùng.
    - `getSession(id) → session` · `listSessions() → [{id,title,createdAt}]` mới nhất trước.
    - `addRound(id, {question, mode, synthesizer, targets}) → round` — tạo `round-NN/question.md`.
    - `saveAttachments(id, roundNo, files: [{originalname, path}]) → string[]` (đường dẫn tuyệt đối trong `round-NN/attachments/`).
    - `writeAnswer(id, roundNo, aiId, {markdown, status, chatUrl, warnings}) → filePath` — tên `<ai>.md`, hoặc `summary-<ai>.md` nếu round là synthesis; front-matter `ai, round, time, status, chat_url, warnings`.
    - `setAnswerStatus(id, roundNo, aiId, status)` · `setChatUrl(id, aiId, url)`
    - `readAnswerBody(id, roundNo, aiId) → string` (bỏ front-matter).
  - session.json: `{id, title, createdAt, chats: {aiId: url|null}, rounds: [{no, question, attachments: string[], mode, synthesizer, targets, createdAt, answers: {aiId: {status, file, warnings, chatUrl}}}]}`.
  - Status hợp lệ: `queued|sending|typing|done|error|needs_login|captcha|timeout|cancelled|interrupted`.

- [ ] **Step 1: Test markdown** — bảng HTML → có dòng `| --- |`; `<pre><code class="language-js">` → khối ```` ```js ````; `<a href="https://x.com">nguồn</a>` → `[nguồn](https://x.com)`; `<button>Copy</button>` bị bỏ.
- [ ] **Step 2: Test storage** (dùng `fs.mkdtemp`):
  - `createSession('Thủ đô của Pháp là gì?')` → id khớp `/^\d{4}-\d{2}-\d{2}-\d{4}-thu-do-cua-phap-la-gi$/`; gọi 2 lần cùng phút → id thứ hai kết thúc `-2`.
  - **attachment names**: lưu `báo cáo 1.pdf` hai lần → 2 file khác nhau, cả hai còn đọc được tên gốc (`báo cáo 1.pdf`, `báo cáo 1 (2).pdf`), session.json liệt kê cả hai.
  - `writeAnswer` trên round synthesis của claude → file `summary-claude.md`; `readAnswerBody` trả đúng body không có front-matter.
  - **interrupted**: ghi status `typing`, tạo `new Storage(sameDir)` → `getSession` trả status `interrupted`.
- [ ] **Step 3: `npm test` → FAIL**
- [ ] **Step 4: Implement** — ghi session.json theo kiểu ghi file tạm rồi `rename` (tránh hỏng khi tắt đột ngột). Khi khởi tạo Storage, quét các session và đổi `queued|sending|typing` → `interrupted`.
- [ ] **Step 5: `npm test` → PASS**
- [ ] **Step 6: Commit** `feat: markdown conversion and session storage`

### Task 3: Synthesis

**Files:**
- Create: `src/synthesis.js`
- Test: `test/synthesis.test.js`

**Interfaces:**
- Consumes: `Storage.getSession`, `Storage.readAnswerBody`, `MEMBERS`.
- Produces:
  - `collectOthers(session, storage, synthesizer) → {sections: [{round, question, aiId, name, status, body}], missing: string[]}` — chỉ round `mode==='ask'`, bỏ AI = synthesizer, lấy status `done|timeout|cancelled` có body không rỗng; `missing` = tên các AI khác chưa từng có câu trả lời dùng được.
  - `buildSynthesisPrompt({instruction, sections, missing, synthesizerName}) → string`
  - `prepareSynthesis({session, storage, synthesizer, instruction, threshold, roundDir}) → {text, attachments: string[]}` — throw `Error('Chưa có câu trả lời nào của các AI khác để tổng hợp.')` khi `sections` rỗng; nếu prompt > threshold → ghi `<roundDir>/all-answers.md` chứa các section, `text` = phần khung yêu cầu + "Toàn bộ câu trả lời nằm trong tệp đính kèm all-answers.md", `attachments=[đường dẫn file]`.

Khung prompt (copy chính xác):

```
Bạn là {synthesizerName}. Dưới đây là câu trả lời của các AI khác cho cùng câu hỏi (bạn đã có câu trả lời của chính mình trong cuộc trò chuyện này).

{sections: mỗi phần "### Vòng {round} — {name}{status==='timeout'?' (chưa hoàn chỉnh)':''}\n**Câu hỏi:** {question}\n\n{body}"}

{missing.length ? "Lưu ý: không có câu trả lời từ: " + missing.join(', ') : ''}

Yêu cầu của người dùng: {instruction}

Hãy review và tổng hợp theo cấu trúc:
1. Điểm các AI đồng thuận
2. Điểm khác biệt / mâu thuẫn và đánh giá bên nào hợp lý hơn, vì sao
3. Thông tin sai hoặc thiếu cần lưu ý
4. Kết luận cuối cùng
```

- [ ] **Step 1: Test** — 2 round ask (chatgpt, gemini, perplexity done; perplexity round 2 error) + 1 round synthesis cũ của gemini: prompt cho `claude` chứa `### Vòng 1 — ChatGPT`, `### Vòng 2 — Gemini`, không chứa nội dung bản tổng hợp cũ, chứa `Yêu cầu của người dùng:`; synthesizer `chatgpt` không chứa body của chatgpt; khi claude chưa trả lời lần nào → `missing` có `Claude.ai`; session chỉ có câu trả lời của synthesizer → throw đúng thông báo; threshold 100 → `attachments.length===1` và file tồn tại chứa `### Vòng 1`.
- [ ] **Step 2: `npm test` → FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: `npm test` → PASS**
- [ ] **Step 5: Commit** `feat: synthesis prompt builder`

### Task 4: Provider contract, fake provider, orchestrator

**Files:**
- Create: `src/providers/fake.js`, `src/providers/index.js`, `src/orchestrator.js`
- Test: `test/orchestrator.test.js`

**Interfaces:**
- Provider contract (mọi provider, kể cả live ở Task 7–8):

```
{ id,
  ensureChat(page, chatUrl|null) → Promise<void>      // goto chatUrl, hoặc mở chat mới
  checkState(page) → Promise<'ok'|'needs_login'|'captcha'>
  attach(page, paths: string[]) → Promise<{failed: string[]}>   // tên file AI không nhận
  send(page, text) → Promise<void>
  waitForDone(page, {timeoutMs, stableMs, signal, onProgress}) → Promise<{timedOut: boolean}>
  extract(page) → Promise<string /* HTML câu trả lời cuối */> }
```
- Hub contract: `hub.getPage(aiId) → Promise<Page>`; `hub.status() → {connected: boolean, error?: string}`.
- `createFakeProvider(id, {delayMs=50, reply=(text)=>`<p>[${id}] ${text}</p>`, fail, state, hang, rejectFiles}) ` — page giả `{url: () => 'fake://'+id+'/chat'}`; `hang` = không bao giờ xong (để test timeout/cancel).
- `getProviders(mode) → Record<aiId, provider>`; `createFakeHub()`.
- `class Orchestrator extends EventEmitter` — `constructor({storage, providers, hub, config})`
  - `get busy: boolean`
  - `run(sessionId, {text, files, forceSynthesis, enabled}) → Promise<round>` (`enabled` mặc định `config.enabled`) — throw `BusyError` khi đang chạy; parse bằng `parseMessage`; synthesis → `prepareSynthesis`; tạo round; chạy các target song song (`Promise.allSettled`); trả về khi mọi target kết thúc.
  - `retry(sessionId, roundNo, aiId) → Promise<void>` (cũng chịu khoá busy).
  - `cancel() → void`
  - Events: `'status' {sessionId, round, ai, status, warnings?, error?}`, `'answer' {sessionId, round, ai, markdown, status}`, `'round' {sessionId, round}`, `'idle'`.
- Luồng mỗi AI: `queued → sending` (`hub.getPage` → `ensureChat(session.chats[ai])` → `checkState` (khác `ok` → dừng với status đó) → `attach` → `send`) `→ typing` (`waitForDone`) → `extract` → `htmlToMarkdown` → `writeAnswer` → `setChatUrl(page.url())` → `done|timeout|cancelled`. Lỗi bất kỳ → `error` + message.

- [ ] **Step 1: Test** (Storage thật trên thư mục tạm + fake providers/hub):
  - 4 AI → 4 file `.md` chứa `[chatgpt] câu hỏi`…; `session.chats.chatgpt === 'fake://chatgpt/chat'`.
  - **failure isolation**: gemini `fail` → status `error`, 3 AI còn lại `done`.
  - `state:'needs_login'` → status `needs_login`, không gọi `send`.
  - **timeout keeps partial answer**: claude `hang`, `timeoutMs: 200` → status `timeout`, file `.md` tồn tại với phần đã extract.
  - **busy**: gọi `run` lần 2 khi lần 1 chưa xong → reject `BusyError`.
  - **cancel**: perplexity `hang`, gọi `cancel()` → status `cancelled`, `run` resolve, `busy===false`.
  - **file refused**: chatgpt `rejectFiles` → `done` với `warnings: ['Không nhận được tệp: a.png']`.
  - synthesis qua `'@claude tổng hợp'` → file `round-02/summary-claude.md`, fake nhận text chứa `### Vòng 1 — ChatGPT`.
  - `retry` AI lỗi → chuyển `done`, ghi đè file.
- [ ] **Step 2: `npm test` → FAIL**
- [ ] **Step 3: Implement** — `AbortController` cho mỗi run; timeout và cancel đều đi qua `signal`; khi kết thúc bằng timeout/cancel vẫn gọi `extract` (bọc try) để lưu phần có.
- [ ] **Step 4: `npm test` → PASS**
- [ ] **Step 5: Commit** `feat: orchestrator with fake providers`

### Task 5: HTTP server + SSE

**Files:**
- Create: `src/server.js`
- Test: `test/server.test.js`

**Interfaces:**
- Consumes: Storage, Orchestrator, hub, `loadConfig`.
- Produces `createApp({storage, orchestrator, hub, config}) → express.Application`; `main()` chạy khi file được gọi trực tiếp, chọn `getProviders(config.mode)` và `BrowserHub` (live) hoặc `createFakeHub()` (fake).
- Routes:
  - `GET /api/members` → `[{id,name,color,enabled}]`
  - `GET /api/status` → `{mode, chrome: hub.status(), busy}`
  - `GET /api/sessions` · `POST /api/sessions {title?}` → session · `GET /api/sessions/:id` → session
  - `POST /api/sessions/:id/messages` multipart `text`, `files[]`, `forceSynthesis?` → `202 {round}` (chạy nền); `409 {error:'Đang có vòng hỏi chưa xong.'}` khi busy; `503 {error:'Chưa kết nối được Chrome. Hãy chạy npm run chrome.'}` khi mode live và hub chưa kết nối; `400` khi text rỗng và không có tệp/forceSynthesis; lỗi synthesis → `400 {error}`.
  - `POST /api/sessions/:id/retry/:ai` · `POST /api/cancel`
  - `GET /api/events` SSE — phát lại mọi event orchestrator (`event: status|answer|round|idle`).
  - `GET /files/:sessionId/*` → phục vụ file trong thư mục session (chặn `..`).
  - Static `public/`, `/vendor/marked.js` và `/vendor/purify.js` từ node_modules.
  - multer lưu tạm vào `os.tmpdir()`, giới hạn 50 MB/tệp; tên gốc giải mã `latin1→utf8`.

- [ ] **Step 1: Test** (listen port 0, fake mode): tạo session → POST message `hello` → đọc SSE tới `idle` → `GET session` có 4 answer `done`; POST thứ hai khi đang chạy (fake `delayMs: 300`) → 409; hub `{connected:false}` ở mode live → 503 đúng thông báo; upload `ảnh 1.png` → `attachments[0]` kết thúc bằng `ảnh 1.png`; `GET /files/<id>/../../package.json` → 400/404.
- [ ] **Step 2: `npm test` → FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: `npm test` → PASS**
- [ ] **Step 5: Commit** `feat: http api and sse`

### Task 6: Giao diện web

**Files:**
- Create: `public/index.html`, `public/app.js`, `public/style.css`

**Interfaces:**
- Consumes: toàn bộ API Task 5.

- [ ] **Step 1: Implement UI** theo spec: sidebar (Phiên mới, danh sách phiên, công tắc bật/tắt từng AI lưu `localStorage`, chấm trạng thái Chrome); khung chat (bong bóng người dùng với thumbnail ảnh / tên tệp; mỗi AI 1 bong bóng màu `member.color`, nhãn tên + trạng thái tiếng Việt: `queued` "Đang chờ", `sending` "Đang gửi", `typing` "Đang trả lời…", `done` "Xong", `error` "Lỗi", `needs_login` "Cần đăng nhập trong cửa sổ Chrome", `captcha` "Cần xác minh trong cửa sổ Chrome", `timeout` "Quá thời gian (đã lưu phần có)", `cancelled` "Đã dừng", `interrupted` "Bị gián đoạn"; Markdown render bằng `marked` + `DOMPurify`; nút Copy, Mở .md, Thử lại); ô nhập (Enter gửi, Shift+Enter xuống dòng, nút đính kèm, kéo-thả, Ctrl+V ảnh, gợi ý `@` tên AI); nút **Tổng hợp bởi…** (menu 4 AI → gửi `forceSynthesis`); khoá nút Gửi khi `busy`, hiện nút **Dừng**. Bật/tắt AI gửi kèm `enabled` trong form message (server truyền vào `parseMessage`).
- [ ] **Step 2: Kiểm tra trong Browser pane** với `npm run fake`: tạo phiên, gửi câu hỏi kèm 1 ảnh → 4 bong bóng xong; `@gemini tiếp` → chỉ Gemini; nút Tổng hợp bởi Claude → bong bóng tổng hợp; reload trang → lịch sử còn nguyên; khung hẹp 375px không tràn ngang.
- [ ] **Step 3: Commit** `feat: group chat web ui`

### Task 7: Chrome launcher, BrowserHub, provider web chung + ChatGPT

**Files:**
- Create: `scripts/start-chrome.ps1`, `src/browser.js`, `src/providers/base.js`, `src/providers/chatgpt.js`, `scripts/smoke.js`

**Interfaces:**
- `start-chrome.ps1`: tìm `chrome.exe` ở `Program Files`, `Program Files (x86)`, `%LOCALAPPDATA%\Google\Chrome\Application`; nếu CDP 9222 đã trả lời thì báo "Chrome đã chạy" và thoát; mở với các cờ ở Global Constraints + 4 URL của MEMBERS.
- `class BrowserHub({cdpPort})`: `connect()` (thử lại mỗi 5 giây nền, cập nhật `status()`), `getPage(aiId)` — tìm tab có origin khớp `member.url`, không có/đã đóng thì `newPage()` + goto.
- `createWebProvider(def) → provider` với `def = {id, newChatUrl, selectors: {input, sendButton, stopButton, fileInput, assistantMessage, loginMarker?, captchaMarker?}, fillInput?(page, text), afterAttachWait?}`. Mặc định `fillInput` = click input + `insertText` (không dùng `fill` vì input là contenteditable).
- `waitForDone` thuật toán (dùng chung):

```
n0 = số assistantMessage trước khi send (send() lưu vào page-state)
chờ tới khi count > n0 hoặc stopButton hiện (tối đa 60s, không thì error 'Không thấy AI bắt đầu trả lời')
lặp mỗi 500ms tới timeout/signal:
  gen  = stopButton visible
  text = innerText của assistantMessage cuối
  onProgress?.(text.length)
  nếu !gen && text không rỗng && text không đổi trong stableMs → return {timedOut:false}
hết giờ/abort → return {timedOut:true}
```
- `attach`: `setInputFiles` vào `fileInput` (nhiều file một lần); sau đó chờ preview tối đa 20s; tệp có toast lỗi/không hiện preview → đưa vào `failed`.
- `scripts/smoke.js <aiId> "<câu hỏi>" [file...]` — kết nối hub thật, chạy luồng provider, in Markdown ra stdout.

- [ ] **Step 1: Viết launcher + hub + base + chatgpt.js**; tìm selector bằng cách mở chatgpt.com trong Chrome debug và kiểm tra DOM qua CDP (ghi chú nguồn selector bằng comment đầu file).
- [ ] **Step 2: Người dùng chạy `npm run chrome` và đăng nhập ChatGPT** (Claude chờ, không đăng nhập hộ).
- [ ] **Step 3: `node scripts/smoke.js chatgpt "Liệt kê 3 thủ đô châu Âu dạng bảng"`** → in bảng Markdown khớp nội dung trên web; chạy lại kèm 1 ảnh PNG → câu trả lời nhắc tới ảnh.
- [ ] **Step 4: Commit** `feat: cdp browser hub and chatgpt provider`

### Task 8: Gemini, Claude.ai, Perplexity

**Files:**
- Create: `src/providers/gemini.js`, `src/providers/claude.js`, `src/providers/perplexity.js`; Modify: `src/providers/index.js`

- [ ] **Step 1: Viết def từng trang** theo cùng cách Task 7 (Perplexity: giữ link nguồn trong HTML trích ra).
- [ ] **Step 2: Người dùng đăng nhập 3 trang trong cửa sổ Chrome debug.**
- [ ] **Step 3: Smoke từng AI** với câu hỏi + 1 ảnh + 1 PDF → mỗi AI ra Markdown đúng; AI không nhận PDF → `failed` có tên file.
- [ ] **Step 4: Commit** `feat: gemini, claude, perplexity providers`

### Task 9: README + kiểm tra đầu-cuối

**Files:**
- Create: `README.md`

- [ ] **Step 1: README tiếng Việt** — yêu cầu (Node 22, Chrome), cài đặt (`npm i`), chạy (`npm run chrome` → đăng nhập lần đầu → `npm start` → mở `http://127.0.0.1:3777`), cú pháp (`@tên`, "X hãy … tổng hợp/kết luận", nút Tổng hợp bởi…), nơi lưu `.md`, cách sửa selector khi một trang đổi giao diện (file nào, chạy `smoke.js` để thử), lưu ý điều khoản & giới hạn lượt free.
- [ ] **Step 2: Chạy checklist Verification của spec (mục 1–6, 4b, 4c) ở chế độ live**, ghi kết quả từng mục.
- [ ] **Step 3: `npm test` → toàn bộ PASS**
- [ ] **Step 4: Commit** `docs: README`
