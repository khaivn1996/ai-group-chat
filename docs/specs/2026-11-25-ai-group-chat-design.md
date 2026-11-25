# AI Group Chat — thiết kế & kế hoạch

## Context

Người dùng hay hỏi cùng một câu cho nhiều AI để có nhiều góc nhìn, nhưng phải copy câu hỏi qua từng trang, rồi khó đối chiếu chéo kết quả. Mục tiêu: một "phòng chat nhóm" — hỏi **một lần**, 4 AI trả lời **độc lập** như trong group chat, mỗi câu trả lời lưu thành `.md`. Khi gọi "X hãy review và tổng hợp giúp tôi kết luận", AI X đọc hết câu trả lời của các AI khác và viết kết luận cuối.

**Ràng buộc cứng:** không trả phí, không mua/đăng ký API token → dùng **web chat miễn phí** của từng hãng qua trình duyệt đã đăng nhập.

## Quyết định của người dùng

- Nguồn AI: **web chat qua trình duyệt** (không CLI, không API, không Ollama).
- Thành viên: **ChatGPT, Gemini, Claude.ai, Perplexity**.
- Giao diện: **trang web** gửi được **text, hình, tệp**.
- Cách xây: **A — server Node trên localhost + Playwright điều khiển một Chrome thật (profile riêng, đăng nhập 1 lần)**.

## Approaches đã cân nhắc

| | Cách | Đánh đổi | Kết quả |
|---|---|---|---|
| A | Web local + Playwright `connectOverCDP` vào Chrome thật | Upload tệp ổn định nhất (`setInputFiles`), ghi `.md` thẳng ổ đĩa, ít bị chặn bot; phải để 1 cửa sổ Chrome chạy | **Được chọn** |
| B | Chrome extension + trang chat riêng | Không cần server, dùng Chrome chính; đính kèm tệp phải giả lập drop/paste → hay hỏng; ghi file ra D: phức tạp | Loại |
| C | App có sẵn (ChatALL, ChatHub) | Không có lệnh tổng hợp chéo, không lưu `.md`, ChatHub giới hạn bản free | Loại |

## Goals / Non-goals / Anti-goals

- **Goals:** hỏi 1 lần → 4 AI trả lời song song; đính kèm hình/tệp tới tất cả; lưu mỗi câu trả lời thành `.md`; lệnh tổng hợp gọi 1 AI đọc câu trả lời của các AI khác; hỏi tiếp trong cùng cuộc (mỗi AI nhớ ngữ cảnh của chính nó).
- **Non-goals:** không dùng API trả phí; không vượt captcha/giới hạn lượt (gặp captcha → báo người dùng tự xử lý trong cửa sổ Chrome); không chạy trên máy khác / không public ra mạng; không đăng nhập hộ (người dùng tự đăng nhập).
- **Anti-goals:** câu trả lời bị cắt cụt hoặc lấy khi AI chưa trả lời xong mà vẫn báo "xong"; một AI lỗi làm treo cả nhóm; mất lịch sử khi tắt server.

## Thiết kế

### Kiến trúc

```
Trình duyệt người dùng ──HTTP/SSE──► Server Node (127.0.0.1:3777)
   (trang chat nhóm)                    │  Express + multer (upload)
                                        │  Orchestrator (song song, timeout riêng từng AI)
                                        │  Storage (.md + session.json)
                                        ▼
                         Playwright connectOverCDP(127.0.0.1:9222)
                                        ▼
                Chrome thật, --user-data-dir=<project>/.chrome-profile
                  tab ChatGPT │ tab Gemini │ tab Claude.ai │ tab Perplexity
```

### Thành phần (dự án tại `D:\DESST\ai-group-chat\`)

- `scripts/start-chrome.ps1` — tìm `chrome.exe` (Program Files / LocalAppData), mở với `--remote-debugging-port=9222 --remote-debugging-address=127.0.0.1 --user-data-dir=.chrome-profile`. Profile riêng là bắt buộc (Chrome ≥136 chặn remote debugging trên profile mặc định). Lần đầu người dùng đăng nhập 4 trang trong cửa sổ này.
- `src/server.js` — Express: phục vụ `public/`, API `POST /api/sessions`, `POST /api/sessions/:id/messages` (multipart: text + files), `GET /api/sessions/:id/events` (SSE trạng thái/kết quả), `GET /api/sessions`, `POST /api/sessions/:id/retry/:ai`.
- `src/browser.js` — kết nối CDP, giữ 4 tab dùng chung (1 tab/AI), tự mở lại tab nếu bị đóng.
- `src/providers/{chatgpt,gemini,claude,perplexity}.js` — mỗi file 1 adapter cùng interface:
  `url`, `newChat(page)`, `attach(page, files)`, `send(page, text)`, `waitForDone(page, {timeout})`, `extract(page) → markdown`, `checkLoggedIn(page)`. Toàn bộ selector của 1 trang nằm gọn trong file đó để sửa nhanh khi web đổi giao diện.
- `src/orchestrator.js` — gửi song song tới các AI đang bật (`Promise.allSettled`), mỗi AI có trạng thái riêng: `queued → sending → typing → done | error | needs_login | captcha | timeout`. Lỗi 1 AI không chặn AI khác; có nút **Thử lại** từng AI.
- `src/router.js` — phân tích tin nhắn:
  - Không mention → gửi **tất cả** AI đang bật.
  - `@Gemini …` (một hoặc nhiều mention) → chỉ gửi AI được mention.
  - Lệnh tổng hợp: tin nhắn nhắm tới **đúng 1 AI** (`@X` hoặc bắt đầu bằng tên X) **và** chứa `tổng hợp` hoặc `kết luận` → chế độ synthesis (xem Quy tắc vận hành).
- `src/synthesis.js` — dựng prompt cho X: mọi câu trả lời `.md` của **các AI khác** trong phiên (kèm câu hỏi từng vòng) (đọc từ đĩa) có ghi rõ tên nguồn + lời dặn của người dùng + khung yêu cầu (điểm đồng thuận, điểm khác biệt, đánh giá ai đúng/sai, kết luận cuối). Prompt dài > ~30k ký tự → ghép thành `round-NN-all-answers.md` và **đính kèm tệp** thay vì dán text.
- `src/storage.js` — ghi file (UTF-8).
- `src/markdown.js` — HTML câu trả lời → Markdown bằng `turndown` (+ GFM plugin cho bảng/code); giữ link nguồn của Perplexity.
- `public/index.html`, `app.js`, `style.css` — vanilla JS, không build step:
  - Sidebar: danh sách phiên, nút **Phiên mới**, công tắc bật/tắt từng AI, chấm trạng thái kết nối Chrome/đăng nhập từng AI.
  - Khung chat: bong bóng người dùng (kèm thumbnail hình/tên tệp), mỗi AI một bong bóng màu riêng có nhãn tên + trạng thái "đang trả lời…", render Markdown (`marked` + `DOMPurify`), nút copy / mở file `.md` / thử lại.
  - Ô nhập: text nhiều dòng, nút đính kèm, kéo-thả và dán (Ctrl+V) hình; gợi ý `@` tên AI.

### Lưu trữ

```
data/sessions/2026-11-25-1430-<slug-cau-hoi>/
  session.json                 # metadata + thứ tự tin nhắn để UI tải lại
  round-01/
    question.md
    attachments/<file gốc>
    chatgpt.md  gemini.md  claude.md  perplexity.md
  round-02/ …
  round-03/summary-gemini.md   # vòng tổng hợp
```

Mỗi `<ai>.md` có front-matter: `ai`, `round`, `thời gian`, `trạng thái`, URL cuộc chat trên web (để mở lại).

### Phát hiện "đã trả lời xong"

Kết hợp: nút Stop/đang-sinh biến mất **và** nội dung tin nhắn cuối không đổi trong ~3 giây **và** (nếu có) nút copy/feedback của tin nhắn đó đã xuất hiện. Timeout mặc định 5 phút/AI (chỉnh trong `config.json`); khi timeout vẫn lưu phần đã có, đánh dấu `timeout`.

### Cấu hình

`config.json`: port server, port CDP, danh sách AI + bật/tắt mặc định, timeout, ngưỡng chuyển sang đính kèm cho synthesis.

### Quy tắc vận hành (chốt sau reviewer — các mục đánh dấu *[call]* là quyết định của Claude)

- **Phiên ↔ tab** *[call]*: chỉ có **4 tab dùng chung** (1 tab/AI). `session.json` lưu URL cuộc chat của từng AI. Khi gửi vào một phiên, tab đó điều hướng về URL đã lưu (hoặc `newChat()` nếu AI chưa có cuộc chat trong phiên này), rồi mới gửi. Mở lại phiên cũ sau khi restart vẫn tiếp tục đúng cuộc chat trên web.
- **Mỗi lúc chỉ chạy 1 vòng** *[call]*: khi một vòng chưa xong, nút Gửi bị khoá. Có nút **Dừng** để huỷ các AI chưa xong (lưu phần đã có, đánh dấu `cancelled`).
- **Router** *[call]*:
  - `@Tên` hoặc tin nhắn **bắt đầu bằng tên AI** (`Gemini, giải thích thêm`) → chỉ gửi cho AI đó.
  - Chế độ tổng hợp chỉ bật khi tin nhắn nhắm tới **đúng 1 AI** **và** có chữ `tổng hợp` hoặc `kết luận`. Chữ `review` đứng một mình không đủ, để "Claude review đoạn code này" vẫn là câu hỏi thường.
  - Ngoài ra còn có nút **Tổng hợp bởi…** trên UI để gọi tổng hợp một cách tường minh.
- **Phạm vi tổng hợp** (theo ý người dùng: "đọc hết các câu trả lời của các AI kia"): X đọc **mọi câu trả lời của các AI khác trong phiên**, sắp theo vòng, mỗi đoạn kèm câu hỏi của vòng đó. Không lấy các bản tổng hợp trước đó. Prompt được gửi vào **cuộc chat hiện có của X**, nên X đã sẵn có câu trả lời của chính mình trong ngữ cảnh.
- **AI từ chối tệp** *[call]* (sai định dạng, quá dung lượng, hết lượt upload free): vẫn gửi phần text, gắn cảnh báo "⚠ không nhận được tệp X" lên bong bóng của AI đó và ghi vào front-matter `.md`. Không chặn cả vòng.

## Việc để người build tự quyết

Selector cụ thể của từng trang (khảo sát thực tế khi build), tên/màu bong bóng, chi tiết CSS, cơ chế đặt slug.

## Kế hoạch thực hiện

1. Lưu bản thiết kế này vào `D:\DESST\ai-group-chat\docs\specs\2026-11-25-ai-group-chat-design.md` rồi `git init`. Sau đó dùng skill `superpowers:writing-plans` để chia các bước dưới đây thành task chi tiết có test.
2. Scaffold: `package.json` (express, multer, playwright-core, turndown, turndown-plugin-gfm), `config.json`, `scripts/start-chrome.ps1`.
3. `browser.js` + adapter **ChatGPT** trước, test end-to-end 1 AI (text → `.md`).
4. Thêm adapter Gemini, Claude.ai, Perplexity; thêm `attach()` cho hình + tệp.
5. Orchestrator song song + SSE + router mention.
6. Synthesis.
7. Giao diện web.
8. README tiếng Việt: cách chạy, đăng nhập lần đầu, sửa selector khi web đổi.

Các file chính: `src/providers/*.js` (dễ vỡ nhất), `src/orchestrator.js`, `src/synthesis.js`, `public/app.js`.

## Verification

- Unit test (`node --test`): `router.js` (mention, lệnh tổng hợp), `synthesis.js` (dựng prompt, ngưỡng đính kèm), `markdown.js` (bảng, code block, link).
- Test thật với Chrome đã đăng nhập, dùng skill `playwright-cli`/Browser pane để kiểm tra UI:
  1. Câu hỏi text → 4 bong bóng trả lời, 4 file `.md` đúng nội dung (so với web).
  2. Đính kèm 1 ảnh + 1 PDF → AI nào nhận được thì xử lý tệp. AI nào từ chối thì vẫn trả lời phần text và hiện cảnh báo.
  3. `@Gemini câu hỏi tiếp` → chỉ Gemini trả lời, cùng cuộc chat cũ.
  4. "Claude hãy review và tổng hợp giúp tôi kết luận" → `summary-claude.md` trích dẫn đủ 3 AI còn lại, gồm cả các vòng hỏi tiếp.
  4b. "Claude review đoạn code này" → câu hỏi thường gửi riêng cho Claude, không phải tổng hợp.
  4c. Bấm Gửi khi vòng trước chưa xong → nút bị khoá. Bấm Dừng → các AI chưa xong được đánh dấu `cancelled`.
  5. Tắt 1 tab / đăng xuất 1 AI → AI đó báo lỗi, 3 AI còn lại vẫn xong.
  6. Restart server → lịch sử phiên tải lại đầy đủ.
