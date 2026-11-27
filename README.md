# AI Group Chat

Phòng chat nhóm cho nhiều AI: **hỏi một lần**, ChatGPT, Gemini, Claude.ai, Perplexity và Muse cùng trả lời độc lập. Mỗi câu trả lời được lưu thành file `.md`. Khi cần chốt, gọi một AI đọc hết câu trả lời của các AI kia và viết kết luận.

Không dùng API, không mất phí. Công cụ điều khiển các trang web chat miễn phí trong một cửa sổ Chrome đã đăng nhập sẵn.

## Yêu cầu

- Windows, [Node.js](https://nodejs.org) 22 trở lên
- Google Chrome
- Tài khoản ChatGPT, Google (Gemini), Claude.ai, Perplexity, Meta (Muse) (bản miễn phí là đủ)

## Cài đặt (một lần)

```powershell
git clone https://github.com/khaivn1996/ai-group-chat.git
cd ai-group-chat
npm install
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1
```

Script tự thêm thư mục vừa clone vào User PATH (không cần Administrator, không thêm trùng). Mở terminal mới để nhận PATH. Nếu đã clone repo, chỉ cần chạy `npm install` và lệnh setup trong thư mục repo.

Từ bất kỳ thư mục nào trong CMD hoặc PowerShell:

```powershell
ai-group-chat          # hỏi cách chạy như npm start
ai-group-chat --tray   # chạy ngầm, tương đương chọn 1
ai-group-chat --here   # chạy trong terminal, tương đương chọn 2
```

Nếu di chuyển hoặc xoá repo, gỡ đường dẫn cũ trước bằng lệnh sau (chạy tại repo cũ), rồi chạy setup ở vị trí mới nếu cần:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1 -Remove
```

Không cần chạy lại setup sau mỗi lần `git pull` nếu vị trí repo không đổi.

## Chạy

```powershell
npm start
```

Lệnh sẽ hỏi chạy kiểu nào:

- **[1] Chạy ngầm ở khay hệ thống** (nhấn Enter là chọn cái này). Server chạy ngầm, biểu tượng 4 chấm màu hiện ở góc phải thanh taskbar, trình duyệt tự mở <http://127.0.0.1:3777>. Lúc này **đóng cửa sổ cmd cũng không sao**.
- **[2] Chạy ngay trong cửa sổ này**: như trước, đóng cửa sổ là tắt server.

Bỏ qua câu hỏi: `npm start -- --tray` hoặc `npm run tray` (khay hệ thống), `npm start -- --here` (chạy trong cửa sổ). `npm run server` khởi chạy server trực tiếp. Dấu `--` trước `--tray` hoặc `--here` là cần thiết khi dùng `npm start`. Các lệnh npm này chạy trong thư mục repo. Gõ `npm start` khi đã chạy rồi thì chỉ mở lại trang chat, không chạy thêm bản thứ hai.

**Biểu tượng ở khay hệ thống:**

- Nhấp đúp: mở trang chat.
- Chuột phải:
  - **Hiện cửa sổ Chrome** / **Ẩn Chrome**: dùng khi cần đăng nhập hoặc giải captcha.
  - **Mở thư mục dữ liệu**: mở thư mục chứa các file `.md`.
  - **Xem nhật ký server**: mở `data/logs/server.log`.
  - **Khởi động lại server**.
  - **Thoát**: tắt cả server lẫn Chrome chạy ẩn.
- Nếu server dừng bất thường, biểu tượng sẽ hiện thông báo.

Server tự mở Chrome của công cụ ở **chế độ ẩn**, không có cửa sổ hay tab nào hiện lên.

**Lần đầu (hoặc khi bị đăng xuất / gặp captcha):** bấm **Hiện cửa sổ** ở cột trái trang chat, ngay dưới danh sách thành viên, hoặc dùng menu ở khay hệ thống. Cửa sổ Chrome sẽ mở 4 trang. Đăng nhập hoặc xác minh xong thì bấm **Ẩn Chrome** để chạy ngầm lại. Thông tin đăng nhập được lưu ở thư mục `.chrome-profile`.

Cũng có thể đổi chế độ bằng lệnh: `npm run chrome:show` (hiện cửa sổ) và `npm run chrome` (chạy ẩn).

Muốn thử giao diện mà không cần Chrome/AI thật: `npm run fake` (các AI giả trả lời ngay, dữ liệu lưu riêng ở `data/fake-sessions`).

## Cách dùng

| Bạn gõ | Kết quả |
| --- | --- |
| `So sánh A và B` | Gửi cho tất cả AI đang bật (công tắc ở cột trái) |
| `@Gemini giải thích thêm` | Chỉ gửi Gemini, trong cùng cuộc chat trước đó (Gemini nhớ ngữ cảnh) |
| `Gemini, giải thích thêm` | Giống trên: bắt đầu tin nhắn bằng tên AI |
| `@gpt @claude …` | Gửi cho nhiều AI chỉ định |
| `@muse …` | Chỉ gửi Muse |
| `Claude hãy review và tổng hợp giúp tôi kết luận` | **Tổng hợp**: Claude đọc mọi câu trả lời của các AI khác trong phiên và viết kết luận |
| Nút **Tổng hợp bởi…** | Như trên, chọn AI từ menu (có thể gõ thêm yêu cầu vào ô nhập trước khi bấm) |

- Lệnh tổng hợp cần **gọi đúng 1 AI** và có chữ **"tổng hợp"** hoặc **"kết luận"** (gõ không dấu cũng được). Chỉ có chữ "review" thì vẫn là câu hỏi bình thường.
- Đính kèm hình hoặc tệp: bấm 📎, kéo thả vào khung chat, hoặc dán ảnh (Ctrl+V). AI nào không nhận tệp thì vẫn trả lời phần chữ và hiện cảnh báo ⚠.
- Mỗi lúc chỉ chạy một lượt hỏi. Bấm **Dừng** để huỷ các AI chưa trả lời xong.
- Mỗi câu trả lời có các nút **Copy**, **Mở .md** và **Web** (mở cuộc chat gốc trên trang của AI). Câu trả lời lỗi hoặc quá giờ có nút **Thử lại**.

### Đổi model của từng AI

Dưới tên mỗi AI ở cột trái có dòng **Model: …**. Bấm vào để xem danh sách model đọc trực tiếp từ trang của AI đó (chỉ các model tài khoản của bạn dùng được), rồi chọn một model hoặc **Mặc định của trang**.

- Model đã chọn được lưu ở `data/models.json` và được áp dụng **trước mỗi lần gửi**, kể cả khi hỏi tiếp trong một cuộc chat cũ.
- Nếu không chọn được (trang đổi giao diện, model bị gỡ…), câu trả lời vẫn chạy bằng model đang có và hiện cảnh báo ⚠ "Không chọn được model…".
- Đổi model trên trang tạo chat mới cũng đổi model mặc định trên tài khoản của bạn ở trang đó (giống khi bạn tự chọn).
- Muse không có menu chọn model.

### Muse

- Muse có **một cuộc chat chính liên tục** (giống nhắn tin), nên mọi phiên của công cụ đều gửi vào cùng cuộc chat đó và Muse nhớ cả các câu hỏi ở phiên khác.
- Muse là agent: có lúc nó làm việc lâu hoặc dừng lại chờ bạn phê duyệt một hành động. Khi đó hãy mở muse.ai (hoặc bấm **Hiện cửa sổ**) để xử lý.

### Đăng nhập bằng cookie (khi không đăng nhập được trong cửa sổ của công cụ)

Ví dụ khi mã OTP lỗi. Bạn tự làm, **không gửi cookie/token cho ai**:

1. Ở trình duyệt đã đăng nhập: cài extension **Cookie-Editor**, mở trang của AI → **Export** → **JSON**.
2. Dán vào Notepad, lưu thành `data\muse-cookies.json` (thư mục `data/` không bao giờ được đưa lên git).
3. Chạy (Chrome của công cụ phải đang chạy):

   ```powershell
   npm run import-cookies -- data\muse-cookies.json --delete
   ```

   Lệnh chỉ in số lượng cookie và tên miền, rồi xoá tệp. Tải lại trang trong cửa sổ Chrome của công cụ để kiểm tra.

### Trạng thái thường gặp

- **Cần đăng nhập trong cửa sổ Chrome**: phiên đăng nhập của trang đó đã hết. Bấm **Hiện cửa sổ**, đăng nhập lại, bấm **Ẩn Chrome** rồi bấm **Thử lại**.
- **Cần xác minh trong cửa sổ Chrome**: trang hiện captcha. Bấm **Hiện cửa sổ**, tự xác minh, bấm **Ẩn Chrome** rồi bấm **Thử lại**.
- **Đang trả lời · 3:25**: thời gian AI đã làm việc. Mặc định không giới hạn: câu hỏi khó cần suy nghĩ lâu vẫn được chờ tới khi xong. Muốn dừng thì bấm **Dừng** (phần đã có vẫn được lưu).
- Cột trái báo **Chưa kết nối Chrome**: chuột phải biểu tượng khay → **Khởi động lại server**, hoặc chạy `npm run chrome`.

## Dữ liệu lưu ở đâu

```
data/sessions/2026-11-25-1019-nguoi-moi-nen-hoc-python-hay/
  session.json                 # thông tin phiên (giao diện đọc lại khi mở)
  round-01/
    question.md
    attachments/               # tệp bạn đính kèm
    chatgpt.md  gemini.md  claude.md  perplexity.md
  round-02/gemini.md           # câu hỏi tiếp cho riêng Gemini
  round-03/summary-claude.md   # bản tổng hợp của Claude
```

Mỗi file `.md` có phần đầu ghi tên AI, thời gian, trạng thái và đường dẫn cuộc chat trên web.

## Cấu hình (`config.json`)

| Khoá | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `port` | 3777 | Cổng của trang web |
| `cdpPort` | 9222 | Cổng điều khiển Chrome |
| `timeoutMs` | 0 | Thời gian chờ tối đa mỗi AI (ms). `0` = không giới hạn: chờ tới khi AI trả lời xong (vẫn bấm **Dừng** được) |
| `startTimeoutMs` | 180000 | Quá thời gian này mà AI chưa bắt đầu trả lời thì báo lỗi (ms) |
| `stableMs` | 3000 | Nội dung đứng yên bao lâu thì coi là đã trả lời xong (ms) |
| `synthesisAttachThreshold` | 30000 | Nội dung tổng hợp dài hơn số ký tự này thì gửi thành tệp `all-answers.md` |
| `enabled` | cả 4 | AI bật sẵn lần đầu mở trang |
| `autoStartChrome` | true | `npm start` tự mở Chrome ẩn nếu chưa chạy |

## Khi một trang AI đổi giao diện

Các trang web thay đổi giao diện thường xuyên. Mỗi AI có một file riêng chứa các selector:

- `src/providers/chatgpt.js`
- `src/providers/gemini.js`
- `src/providers/claude.js`
- `src/providers/perplexity.js`
- `src/providers/muse.js`

Logic dùng chung (gửi, chờ trả lời xong, lấy nội dung) nằm trong `src/providers/base.js`.

Thử một AI riêng lẻ sau khi sửa (Chrome của công cụ phải đang chạy, ẩn hay hiện đều được):

```powershell
node scripts/smoke.js gemini "1+1 bằng mấy?"
node scripts/smoke.js claude "Ảnh này có gì?" D:\anh.png
```

## Chạy test

```powershell
npm test
```

## Lưu ý

- Công cụ tự động thao tác trên các trang web chat thay bạn. Điều khoản của một số hãng có thể không cho phép việc này. Bạn tự cân nhắc và dùng ở mức cá nhân.
- Giới hạn lượt dùng của bản miễn phí vẫn áp dụng như khi bạn tự chat.
- Server chỉ mở trên `127.0.0.1` (máy của bạn), không chia sẻ ra mạng.
