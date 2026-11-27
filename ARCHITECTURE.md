# AI Group Chat — Kiến trúc

Cập nhật: 2026-11-27 · Bản gốc (có thể comment): [Claude Docs](https://claude.ai/artifact/Y3aVLWLpVvHJGHts6eMLPD)

## Tổng quan & mục tiêu

AI Group Chat là một server Node chạy trên `127.0.0.1`. Nó điều khiển một Chrome thật qua Playwright để hỏi **cùng lúc 5 AI** (ChatGPT, Gemini, Claude.ai, Perplexity, Muse) qua web chat miễn phí, rồi lưu mỗi câu trả lời thành file `.md`.

Ràng buộc cứng của hệ thống là **không dùng API trả phí**, nên mọi tương tác đều đi qua giao diện web của từng hãng, trong một profile Chrome riêng mà người dùng tự đăng nhập.

- **Goals:** hỏi 1 lần → các AI trả lời song song; đính kèm hình/tệp; lưu `.md`; lệnh tổng hợp chéo (1 AI đọc câu trả lời của các AI khác); hỏi tiếp trong cùng cuộc chat; chọn model cho từng AI.
- **Non-goals:** không vượt captcha hay giới hạn lượt; không đăng nhập hộ; không public ra mạng.
- **Anti-goals:** báo "xong" khi câu trả lời còn bị cắt; một AI lỗi làm treo cả nhóm; mất lịch sử khi tắt server.

Phương án đã chọn là server local + Playwright `connectOverCDP`. Chrome extension (đính kèm tệp không ổn định) và các app có sẵn như ChatALL/ChatHub (không có tổng hợp chéo) đã bị loại.

## Sơ đồ kiến trúc

```mermaid
flowchart TB
    UI["Trình duyệt người dùng<br/>public/ · vanilla JS · marked + DOMPurify"]
    TRAY["Khay hệ thống · launcher<br/>tray.ps1 · start.js · ai-group-chat.cmd"]

    subgraph SERVER["Server Node · Express · 127.0.0.1:3777"]
        S["server.js<br/>REST API · SSE · upload<br/>localOnly chặn Host/Origin lạ"]
        O["orchestrator.js<br/>Song song, 1 vòng mỗi lúc<br/>dùng router.js, synthesis.js"]
        ST["storage.js<br/>session.json + file .md<br/>trong data/sessions/"]
        P["providers/*.js<br/>base.js + 5 adapter<br/>selector riêng từng trang"]
        H["browser.js · BrowserHub<br/>1 tab cho mỗi AI<br/>tự kết nối lại sau 5 giây"]
    end

    subgraph CHROME["Chrome riêng · .chrome-profile · ẩn hoặc hiện"]
        T1[ChatGPT]
        T2[Gemini]
        T3[Claude.ai]
        T4[Perplexity]
        T5[Muse]
    end

    UI -- "HTTP + SSE" --> S
    TRAY -- "chạy, restart khi exit 75" --> SERVER
    S --> O
    O --> ST
    O --> P
    H --> P
    P -- "điều khiển DOM" --> CHROME
    H -- "CDP · cổng 9222" --> CHROME
```

Tất cả chạy trên một máy. Trình duyệt của người dùng nói chuyện với server qua HTTP + SSE. `orchestrator.js` điều phối vòng hỏi, các provider thao tác trên DOM của từng tab, còn `BrowserHub` giữ kết nối CDP tới Chrome riêng.

## Thành phần server

Server là Express 5 trong `src/`, ES module, Node ≥ 22, không có build step. Mỗi module giữ một việc.

| Module | Trách nhiệm |
| --- | --- |
| `src/server.js` | `createApp()`: REST API + SSE `/api/events`, upload qua `multer` (tối đa 50 MB/tệp), phục vụ `public/` và `/files/:sessionId/*`. `main()` dựng toàn bộ dependency (live hoặc fake) và chỉ listen trên `127.0.0.1`. |
| `src/router.js` | `parseMessage()`: tách `@mention` hoặc tên AI ở đầu tin nhắn, xác định `targets` và `mode` (`ask` hoặc `synthesis`). |
| `src/orchestrator.js` | `Orchestrator` (EventEmitter): chạy một vòng hỏi song song bằng `Promise.allSettled`, mỗi lúc chỉ một vòng (`BusyError`), hỗ trợ `cancel()` và `retry()`. |
| `src/synthesis.js` | `prepareSynthesis()`: gom câu trả lời của các AI khác từ các vòng `ask`, dựng prompt 4 mục. Prompt dài hơn `synthesisAttachThreshold` (30.000 ký tự) thì ghi ra `all-answers.md` và đính kèm tệp này. |
| `src/storage.js` | `Storage`: tạo phiên, vòng, lưu tệp đính kèm, ghi `.md` kèm front-matter, ghi `session.json` kiểu atomic (tmp + rename). Lúc khởi động, câu trả lời còn dang dở được đánh dấu `interrupted`. |
| `src/markdown.js` | `htmlToMarkdown()`: chuyển HTML sang Markdown bằng `turndown` + GFM, bỏ `button`/`svg`/`script`. |
| `src/members.js` | Danh sách 5 AI: id, tên, alias (`gpt`, `pplx`…), màu, URL. |
| `src/models.js` | `ModelPrefs`: model ưu tiên của từng AI, lưu ở `data/models.json`. |
| `src/config.js` | `loadConfig()`: gộp giá trị mặc định, `config.json`, `--fake`, `AIGC_MODE`, `--port=`. |
| `src/version.js` | `codeVersion()`: băm SHA-1 nội dung `src/` + `public/` để biết server đang chạy code cũ hay mới. `RESTART_EXIT_CODE = 75`. |

Về bảo mật, middleware `localOnly` từ chối mọi `Host` không phải localhost (chặn DNS rebinding) và mọi `Origin` lạ với request ghi (chặn gửi chéo trang). Route `/files/...` kiểm tra path traversal.

## Lớp trình duyệt & provider

Mọi thao tác với trang AI đều đi qua **một Chrome riêng** (`.chrome-profile`, cổng CDP 9222). Mỗi AI có đúng một tab, dùng chung cho mọi phiên.

- **`src/chrome.js`** mở Chrome bằng `--remote-debugging-port`, ở chế độ **ẩn** (`--headless=new` với user-agent giả Chrome thường) hoặc **hiện** (mở sẵn tab của 5 AI để đăng nhập hoặc giải captcha). Các cờ chống throttling giữ cho tab nền vẫn trả lời. Chế độ hiện tại được lưu trong `aigc-mode.txt`. Khi đổi chế độ, Chrome được đóng êm bằng `Browser.close` để cookie kịp ghi xuống đĩa.
- **`src/browser.js`** — `BrowserHub` kết nối bằng `chromium.connectOverCDP`. Mất kết nối thì tự thử lại mỗi 5 giây. `getPage(ai)` dùng lại tab đã giữ, nếu không có thì tìm tab cùng origin, cuối cùng mới mở tab mới.
- **`src/cookies.js`** chuyển file export JSON của Cookie-Editor sang định dạng cookie của Playwright rồi nạp vào Chrome đang chạy. Giá trị cookie không bao giờ được in ra.

**Provider** là adapter của từng trang. `src/providers/base.js` có `createWebProvider(def)` chứa toàn bộ logic dùng chung. Mỗi file provider chỉ khai báo selector và vài hook, nên khi một trang đổi giao diện thì chỉ cần sửa đúng một file.

Interface mà `Orchestrator` gọi:

| Method | Việc làm |
| --- | --- |
| `ensureChat(page, chatUrl)` | Mở lại cuộc chat đã lưu của phiên, hoặc tạo chat mới |
| `checkState(page)` | Trả về `ok`, `needs_login` hoặc `captcha` |
| `getModels` / `setModel` | Đọc menu model (có mở mục con "More models") và chọn model theo tên |
| `attach(page, paths)` | Đưa tệp qua `setInputFiles`, trả về danh sách tệp `failed` |
| `send(page, text)` | Gõ vào ô nhập, chờ nút gửi mở khoá (tối đa 60 giây khi đang tải tệp) rồi bấm gửi |
| `waitForDone(page, opts)` | Chờ AI bắt đầu trả lời (`startTimeoutMs`), rồi chờ nút dừng biến mất **và** nội dung đứng yên `stableMs` |
| `extract(page)` | Lấy HTML của câu trả lời **mới** (sau lần gửi gần nhất) |
| `stop(page)` | Bấm nút dừng của trang khi bị huỷ hoặc hết giờ |

Các adapter hiện có:

| Adapter | Điểm riêng |
| --- | --- |
| `chatgpt.js` | Trang có 2 ô `.ProseMirror`, chỉ lấy ô đang hiện |
| `gemini.js` | Hook `isGenerating` và `setFiles` riêng. Ảnh/video và tài liệu đi qua hai input khác nhau. Giao diện đổi theo ngôn ngữ vi/en |
| `claude.js` | Model phụ nằm trong mục con "More models" |
| `perplexity.js` | Giữ link nguồn khi chuyển sang Markdown |
| `muse.js` | Một cuộc chat chính dùng chung cho mọi phiên. Một lượt trả lời gồm nhiều bong bóng, gom qua `userMessage`. Không có menu model |
| `fake.js` | AI giả cho `npm run fake` và test. Không cần Playwright |

`src/providers/index.js` nạp động các provider thật, nên chế độ fake không cần Playwright.

## Luồng xử lý một tin nhắn

Mỗi tin nhắn tạo ra một **vòng** (`round`). `router.js` quyết định gửi cho AI nào và có phải lệnh tổng hợp không:

| Người dùng gõ | Gửi tới | Mode |
| --- | --- | --- |
| Không mention | Mọi AI đang bật | `ask` |
| `@gemini …`, `@gpt @claude …` | Các AI được mention | `ask` |
| `Gemini, …` (bắt đầu bằng tên hoặc alias) | AI đó | `ask` |
| Gọi đúng 1 AI và có "tổng hợp" hoặc "kết luận" (so khớp không dấu) | AI đó | `synthesis` |
| Nút Tổng hợp bởi… (`forceSynthesis`) | AI được chọn | `synthesis` |

Các bước của một vòng:

1. `POST /api/sessions/:id/messages` trả `202` ngay. Nếu đang có vòng khác chạy thì trả `409 BusyError`. Nếu Chrome chưa kết nối thì trả `503`.
2. `parseMessage()`. Nếu là `synthesis` thì `prepareSynthesis()` gom câu trả lời có trạng thái `done`, `timeout` hoặc `cancelled` của các AI khác, từ mọi vòng `ask`.
3. `storage.addRound()` ghi `question.md` và lưu tệp đính kèm.
4. Với mỗi AI, chạy song song bằng `Promise.allSettled`: `getPage` → `ensureChat(chatUrl)` → `checkState` → `setModel` (nếu có model ưu tiên) → `attach` → `send` → `waitForDone` → `extract` → `htmlToMarkdown` → `writeAnswer` + `setChatUrl`.
5. Mỗi bước phát sự kiện qua SSE (`status`, `progress`, `answer`). Khi mọi AI xong thì phát `idle` và mở khoá nút Gửi.

Trạng thái của mỗi AI trong một vòng (lỗi của một AI không chặn AI khác):

```mermaid
stateDiagram-v2
    direction LR
    queued: queued · đã xếp hàng
    sending: sending · mở chat, gửi tin
    typing: typing · chờ trả lời xong
    done: done · lưu .md + chat URL
    blocked: Cần người xử lý (needs_login · captcha)
    stopped: Dừng giữa chừng (timeout · cancelled)

    [*] --> queued
    queued --> sending
    sending --> typing
    typing --> done
    sending --> blocked: checkState ≠ ok
    typing --> stopped: hết giờ / bấm Dừng
    stopped --> done: vẫn lưu phần đã có
    blocked --> queued: Thử lại (retry)
    stopped --> queued: Thử lại (retry)
```

Mọi ngoại lệ khác đưa AI về trạng thái `error` (có ghi lý do và có nút Thử lại). Câu trả lời đang dở khi server tắt được đánh dấu `interrupted`. Mặc định `timeoutMs = 0`, nghĩa là không giới hạn thời gian trả lời, chỉ giới hạn thời gian bắt đầu trả lời (`startTimeoutMs` = 3 phút).

## Lưu trữ

Mọi dữ liệu nằm trên đĩa, trong `data/` (đã bị `.gitignore`), dưới dạng file JSON và Markdown. Không có database. Chế độ fake dùng thư mục riêng `data/fake-sessions` và file `data/fake-models.json`.

```
data/
  sessions/<YYYY-MM-DD-HHmm>-<slug>/
    session.json            # nguồn sự thật: chats, rounds, answers, status
    round-01/
      question.md
      attachments/<tệp người dùng gửi>
      chatgpt.md  gemini.md  claude.md  perplexity.md  muse.md
    round-02/
      all-answers.md        # chỉ có khi prompt tổng hợp quá dài
      summary-claude.md     # vòng tổng hợp
  models.json               # model ưu tiên từng AI
  logs/server.log           # khi chạy qua tray
```

- **`session.json`** giữ `chats` (URL cuộc chat trên web của từng AI, để tiếp tục đúng cuộc chat cũ sau khi restart) và `rounds[]`. Mỗi vòng gồm `question`, `prompt` (nội dung thực sự gửi đi, dùng lại khi Thử lại), `mode`, `targets`, `attachments`, `extraFiles` và `answers{ai: {status, file, warnings, chatUrl}}`.
- **Front-matter của mỗi `.md`:** `ai`, `round`, `time`, `status`, `chat_url`, `warnings`. `readAnswerBody()` bỏ phần này khi đọc lại để tổng hợp.
- **An toàn ghi:** `session.json` được ghi atomic (tmp + rename). Tên tệp đính kèm được làm sạch và đánh số khi trùng. Khi server khởi động, mọi câu trả lời còn `queued`, `sending` hoặc `typing` được chuyển sang `interrupted`.

## Vận hành & khởi động

Người dùng chỉ cần gõ `npm start` hoặc `ai-group-chat`. Script sẽ chọn chạy ở khay hệ thống hay trong terminal, và tự cập nhật server nếu đang chạy code cũ.

| Thành phần | Vai trò |
| --- | --- |
| `ai-group-chat.cmd` | Launcher toàn cục, gọi `npm --prefix <repo> start -- %*` (hỗ trợ `--tray` và `--here`). |
| `setup.ps1` | Thêm thư mục repo vào User PATH (không cần quyền admin, không thêm trùng) và phát `WM_SETTINGCHANGE`. Tuỳ chọn `-Remove` để gỡ. |
| `scripts/start.js` | Gọi `/api/status`. Nếu server đang chạy và `version` khác `codeVersion()` hiện tại thì `POST /api/restart`, chờ tối đa 30 giây cho bản mới lên (vòng hỏi đang chạy → 409, không restart). Nếu chưa chạy thì hỏi chế độ: khay (mặc định) hoặc chạy tại chỗ. |
| `scripts/tray.ps1` | Biểu tượng khay (WinForms `NotifyIcon`, mutex chỉ cho chạy một bản). Chạy server ngầm, ghi log vào `data/logs/server.log`, có menu hiện/ẩn Chrome, mở thư mục dữ liệu, xem log, khởi động lại, thoát. |
| `scripts/chrome.js` | `npm run chrome` / `chrome:show`: đổi Chrome giữa chế độ ẩn và hiện. |
| `scripts/import-cookies.js` | Nạp cookie vào Chrome đang chạy. Chỉ in số lượng và tên miền, có `--delete` để xoá tệp ngay sau khi nạp. |

**Giao ước restart bằng exit code 75:** `/api/restart` cho server tự thoát với `RESTART_EXIT_CODE = 75`. Tiến trình cha (`runHere` trong `start.js`, hoặc vòng kiểm tra trong `tray.ps1`) thấy mã này thì chạy lại server ngay, không báo lỗi. Mọi mã thoát khác được coi là server chết, và tray hiện thông báo balloon.

Tiến trình khay được tạo qua WMI (`Win32_Process.Create`) để tách hẳn khỏi terminal. Nhờ vậy, đóng VS Code hoặc cửa sổ cmd không làm tắt server. Khi server khởi động mà Chrome chưa chạy, nó tự mở Chrome ẩn (`autoStartChrome`).

## Frontend

Frontend là vanilla JS, không framework và không build step: `public/index.html`, `app.js` (~560 dòng) và `style.css`. Server phục vụ `marked` và `DOMPurify` trực tiếp từ `node_modules` qua `/vendor/*.js`.

- **Nhận dữ liệu:** một `EventSource('/api/events')` nhận các sự kiện `round`, `status`, `answer`, `progress`, `idle` mà `Orchestrator` phát ra. Server gửi ping mỗi 25 giây để giữ kết nối.
- **Gửi đi:** `POST /api/sessions/:id/messages` (multipart gồm `text`, `files`, `enabled`, `forceSynthesis`). Server trả `202` ngay, kết quả về sau qua SSE.
- **Render:** Markdown của AI được hiển thị bằng `DOMPurify.sanitize(marked.parse(md))`, vì nội dung lấy từ trang web bên ngoài.
- **Chức năng:** sidebar gồm danh sách phiên, công tắc và chọn model cho từng AI, trạng thái Chrome, nút Hiện/Ẩn Chrome. Mỗi AI có một bong bóng màu riêng với các nút Copy, Mở .md, Web, Thử lại. Ngoài ra có nút Tổng hợp bởi…, nút Dừng, kéo-thả và dán ảnh.

## Kiểm thử

Test chạy bằng `node --test` (`npm test`), gồm 11 file trong `test/` với khoảng 114 test case, không cần Chrome thật. Phần phụ thuộc vào trang web thật được kiểm tra thủ công.

| Lớp | Cách kiểm tra |
| --- | --- |
| Logic thuần (`router`, `synthesis`, `markdown`, `storage`, `version`, `cookies`, `chrome` args, `start`) | Unit test |
| `server` + `orchestrator` | Test với provider/hub giả (`src/providers/fake.js`): song song, `BusyError`, cancel, retry, `localOnly` |
| `providers/base.js` | Test với page giả: chờ xong, `extract` nhiều bong bóng, menu model |
| Selector của trang thật | `node scripts/smoke.js <ai> "<câu hỏi>" [tệp...]` trên Chrome đã đăng nhập |
| Toàn bộ UI không cần AI thật | `npm run fake` |

## Rủi ro & giới hạn

Rủi ro lớn nhất là **selector bị vỡ** khi trang AI đổi giao diện. Kiến trúc đã khóa rủi ro này vào đúng một file provider cho mỗi AI.

| Rủi ro | Ảnh hưởng | Cách hệ thống xử lý |
| --- | --- | --- |
| Trang đổi DOM/selector | AI đó lỗi hoặc lấy sai nội dung | Sửa trong `src/providers/<ai>.js`, kiểm tra bằng `smoke.js`. Các AI khác không bị ảnh hưởng |
| Captcha, hết phiên đăng nhập | Trạng thái `captcha` hoặc `needs_login` | Người dùng bấm Hiện cửa sổ, tự xử lý rồi bấm Thử lại. Hệ thống không tự vượt captcha |
| Nhận "xong" quá sớm | Câu trả lời bị cắt | Chỉ coi là xong khi nút dừng đã biến mất **và** nội dung đứng yên `stableMs` (có thể tăng theo từng trang bằng `minStableMs`) |
| Giới hạn lượt của bản miễn phí | AI từ chối trả lời hoặc không nhận tệp | Hiện cảnh báo ⚠. Vòng hỏi không bị chặn |
| Điều khoản của các hãng | Có thể không cho phép tự động hoá | Chỉ dùng cá nhân, trên máy của người dùng |
| Tab dùng chung | Chỉ một vòng hỏi chạy tại một thời điểm | `BusyError` (409) khoá nút Gửi. Đây là lựa chọn có chủ đích |

Giới hạn theo thiết kế: chỉ chạy trên Windows (tray, launcher, đường dẫn Chrome). Server chỉ lắng nghe `127.0.0.1`, không có xác thực, nên không được mở ra mạng. Muse dùng chung một cuộc chat cho mọi phiên, nên ngữ cảnh giữa các phiên bị lẫn vào nhau.
