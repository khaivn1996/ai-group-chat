# AI Group Chat

Phòng chat nhóm cho nhiều AI: **hỏi một lần**, ChatGPT, Gemini, Claude.ai và Perplexity cùng trả lời độc lập. Mỗi câu trả lời được lưu thành file `.md`. Khi cần chốt, gọi một AI đọc hết câu trả lời của các AI kia và viết kết luận.

Không dùng API, không mất phí. Công cụ điều khiển các trang web chat miễn phí trong một cửa sổ Chrome đã đăng nhập sẵn.

## Yêu cầu

- Windows, [Node.js](https://nodejs.org) 22 trở lên
- Google Chrome
- Tài khoản ChatGPT, Google (Gemini), Claude.ai, Perplexity (bản miễn phí là đủ)

## Cài đặt (một lần)

```powershell
cd D:\DESST\ai-group-chat
npm install
```

## Chạy

```powershell
npm start
```

Lệnh sẽ hỏi chạy kiểu nào:

- **[1] Chạy ngầm ở khay hệ thống** (nhấn Enter là chọn cái này). Server chạy ngầm, biểu tượng 4 chấm màu hiện ở góc phải thanh taskbar, trình duyệt tự mở <http://127.0.0.1:3777>. Lúc này **đóng cửa sổ cmd cũng không sao**.
- **[2] Chạy ngay trong cửa sổ này**: như trước, đóng cửa sổ là tắt server.

Bỏ qua câu hỏi: `npm run tray` (khay hệ thống) hoặc `npm run server` (chạy trong cửa sổ). Gõ `npm start` khi đã chạy rồi thì chỉ mở lại trang chat, không chạy thêm bản thứ hai.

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
| `Claude hãy review và tổng hợp giúp tôi kết luận` | **Tổng hợp**: Claude đọc mọi câu trả lời của các AI khác trong phiên và viết kết luận |
| Nút **Tổng hợp bởi…** | Như trên, chọn AI từ menu (có thể gõ thêm yêu cầu vào ô nhập trước khi bấm) |

- Lệnh tổng hợp cần **gọi đúng 1 AI** và có chữ **"tổng hợp"** hoặc **"kết luận"** (gõ không dấu cũng được). Chỉ có chữ "review" thì vẫn là câu hỏi bình thường.
- Đính kèm hình hoặc tệp: bấm 📎, kéo thả vào khung chat, hoặc dán ảnh (Ctrl+V). AI nào không nhận tệp thì vẫn trả lời phần chữ và hiện cảnh báo ⚠.
- Mỗi lúc chỉ chạy một lượt hỏi. Bấm **Dừng** để huỷ các AI chưa trả lời xong.
- Mỗi câu trả lời có các nút **Copy**, **Mở .md** và **Web** (mở cuộc chat gốc trên trang của AI). Câu trả lời lỗi hoặc quá giờ có nút **Thử lại**.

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
