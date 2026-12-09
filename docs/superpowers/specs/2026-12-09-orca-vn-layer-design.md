# OrcaVN — Lớp điều khiển & tối ưu setup cho Orca bằng tiếng Việt

**Ngày:** 2026-12-09
**Trạng thái:** Đã duyệt
**Mục tiêu triển khai:** `orca-vn/` trong repository `NexusAI-WorkRoom`

---

## 1. Mục đích & Bối cảnh

Người dùng muốn có một lớp chạy lại **Orca** (`stablyai/orca`) ngay trên bản Orca đã cài sẵn trên máy, với giao diện 100% tiếng Việt, thao tác trực quan dễ dùng, đặc biệt tối ưu:
1. **Cài đặt Model / Agent & tài khoản AI** gọn trong một chỗ (hỗ trợ cả các CLI agent được Orca quản lý lẫn Ollama cục bộ / API tương thích OpenAI).
2. **Setup môi trường làm việc 1 chạm** (`orca.yaml`, `.worktreeinclude`, `orca repo add`) để mỗi worktree mới chạy ngay mà không cần cài lại thư viện.
3. **Tối ưu RAM & dung lượng đĩa khi hoạt động**: nối thư mục thư viện bằng link/Junction (`0 MB`) thay vì copy, chặn đưa thư mục nặng vào `.worktreeinclude`, đo dung lượng thật qua `lstat`, tắt polling khi tab ẩn, và hỗ trợ giải phóng RAM bằng cách đóng terminal không dùng nữa.

## 2. Mục tiêu, Phi mục tiêu & Điều cần tránh

### Mục tiêu
- Kết nối trực tiếp vào `orca` CLI chính thức (`orca` trên Windows/macOS, `orca-ide` trên Linux) mà không phải gỡ hay cài lại Orca gốc.
- Không cần `npm install` hay bước build nặng — chạy bằng Node.js 18+ stdlib thuần (`0` package ngoài).
- Cung cấp 4 màn hình tiếng Việt gọn nhẹ: **Công việc**, **Cài đặt Model / AI**, **Setup Môi trường**, **Tối ưu RAM & Đĩa**.
- Cho phép chạy chế độ `--demo` để thử nghiệm hoặc minh họa khi máy chưa có Orca runtime.
- Hỗ trợ truy cập qua Wi-Fi/LAN (`--lan`) bảo vệ bằng mã PIN 6 chữ số và kiểm tra header `Host`.

### Phi mục tiêu
- Không viết lại nhân Electron hay terminal PTY/TUI của Orca (khi cần thao tác TUI sâu, người dùng nhấn **Mở trong Orca** để mở cửa sổ Orca gốc).
- Không triển khai bot Slack/Linear, SSH/Cloud VM hay hệ thống plugin bên thứ ba.

### Điều cần tránh (Anti-Goals)
- Không yêu cầu `npm install`, không sinh `node_modules` cho bản thân OrcaVN.
- Không ghi đè `orca.yaml` hoặc `.worktreeinclude` hiện có mà không tạo bản sao lưu `.bak`.
- Không để lộ API key dạng plaintext về frontend hoặc lưu bí mật vào git repo.
- Không đếm trùng dung lượng thư mục symlink/Junction khi quét ổ đĩa worktree.
- Không cho phép xóa worktree hoặc chạy cleanup khi chưa có xác nhận (`confirm: true`).

## 3. Ràng buộc kỹ thuật

- **Runtime:** Node.js >= 18 (ESM `.mjs`), sử dụng thuần module chuẩn (`node:http`, `node:fs`, `node:fs/promises`, `node:path`, `node:os`, `node:child_process`, `node:crypto`, global `fetch`).
- **Hệ điều hành:** Ưu tiên Windows (hỗ trợ `.cmd`/`.bat` setup syntax, Junction, `.bat` launcher) đồng thời tương thích đầy đủ macOS & Linux (`orca-ide` trên Linux để tránh đụng trình đọc màn hình GNOME Orca).
- **Bảo mật:**
  - Mặc định bind `127.0.0.1:4789`, từ chối `Host` lạ (chống DNS rebinding), yêu cầu `Content-Type: application/json` cho `POST`/`PUT`/`DELETE`.
  - Chế độ `--lan` bind `0.0.0.0` và bắt buộc header `X-OrcaVN-Pin` so sánh bằng `crypto.timingSafeEqual`.
  - Cấu hình riêng và API key lưu ngoài repo tại `~/.orca-vn/state.json` (hoặc `ORCA_VN_CONFIG_DIR`) với quyền `0o600` trên POSIX.
- **Tương thích ngược trong repo:** Giữ nguyên `server.js`, `index.html`, và `agent-hub/` hiện có.

## 4. Các hướng tiếp cận đã cân nhắc & Lý do chọn

1. **Phương án 1 (Được chọn): Lớp điều khiển Node.js thuần không cần `npm install` (`orca-vn/`)**
   - *Ưu điểm:* Tải về chạy ngay trong 1 giây qua `start-orca-vn.bat` / `start-orca-vn.sh`, chiếm ~20–40 MB RAM, không phát sinh `node_modules`, bám sát mục tiêu "tối ưu setup, không phải cài lại".
   - *Đánh đổi:* Không nhúng terminal PTY trực tiếp trên trình duyệt; khi cần dùng TUI tương tác sẽ chuyển sang cửa sổ Orca qua `orca worktree activate` / `orca open`.
2. **Phương án 2: Node.js + React/Vite**
   - Giao diện phong phú hơn nhưng lại bắt người dùng cài hàng trăm MB `node_modules` và build trước khi dùng, mâu thuẫn với mục tiêu tối giản setup & dung lượng.
3. **Phương án 3: Python stdlib thuần**
   - Không có `fetch`/async HTTP sạch và tách rời hệ sinh thái Node.js vốn đã có sẵn cho [server.js](file:///home/antigravity/ChuThaiHoang/NexusAI-WorkRoom/server.js) của repo.

## 5. Kiến trúc hệ thống

### 5.1 Backend (`orca-vn/lib/` + `orca-vn/server.mjs`)
- `config-store.mjs`: Quản lý `~/.orca-vn/state.json`, ghi nguyên tử (`.tmp` + rename), che API key khi trả về client, giữ nguyên API key cũ khi cập nhật provider nếu bỏ trống.
- `security.mjs`: Kiểm tra `Host`, header JSON, mã PIN 6 số cho chế độ LAN, security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`), kiểm tra đường dẫn an toàn.
- `orca-bridge.mjs`: Tầng giao tiếp với `orca` CLI (dùng `execFile` với mảng tham số, không nối chuỗi shell). Phân biệt 4 trạng thái Orca (`connected`, `stopped`, `cli_not_registered`, `not_found`), hỗ trợ `runner` giả lập cho unit test và chế độ `--demo` tương tác đầy đủ trong bộ nhớ.
- `env-scanner.mjs`: Quét các CLI AI cục bộ (`claude`, `codex`, `gemini`, `opencode`, `cursor`, `agy`, `aider`, `ollama`, `git`, `gh`), hợp nhất với danh sách agent từ Orca và kiểm tra sự hiện diện của `agent-hub/`.
- `providers.mjs`: Kiểm tra kết nối, lấy model, tải model Ollama (`/api/tags`, `/api/pull`) và chat nhanh (`/api/chat`, `/chat/completions`) với Ollama & API tương thích OpenAI.
- `project-setup.mjs`: Phân tích repo Git, nhận diện stack (Node/pnpm/yarn/bun/npm, Python/uv/poetry/pip, Rust, Go), tìm `.env*` và thư mục nặng bị gitignore, sinh `orca.yaml` (chế độ *Siêu nhẹ* hoặc *Đầy đủ*, script chuẩn Windows `.cmd` hoặc POSIX Bash) & `.worktreeinclude`, kiểm tra đầy đủ giới hạn & quy tắc parser của Orca (không trùng key, cấm `setupRunPolicy`/`commandSourcePolicy`, cấm glob/traversal trong `.worktreeinclude`, cảnh báo file > 10 MB), sao lưu `.bak` trước khi ghi.
- `resource-monitor.mjs`: Đọc RAM hệ thống & RSS của OrcaVN; quét dung lượng từng worktree bằng `lstat` để tính đúng `ownBytes` và thống kê dung lượng tiết kiệm nhờ symlink/Junction (`sharedLinks`, `totalSavedBytes`).

### 5.2 Giao diện web tiếng Việt (`orca-vn/public/`)
- Không dùng CDN ngoài, hoạt động offline hoàn toàn.
- Chủ đề **Calm Deep-Sea Workbench** (nền sáng dịu mắt mặc định + nút chuyển giao diện tối), tương thích tốt cả desktop lẫn màn hình điện thoại (LAN).
- **Polling thông minh:** Chế độ `smart` chỉ làm mới mỗi 8 giây khi tab đang hiển thị (`document.visibilityState === 'visible'`), tự tạm dừng khi ẩn tab; chế độ `manual` tắt hoàn toàn timer nền.
- 4 tab chính:
  1. **Công việc:** Tạo worktree/chạy agent nhanh theo Preset Model, theo dõi & đọc/nhắn tiếp với agent đang chạy, mở file đã sửa, xem cổng localhost.
  2. **Cài đặt Model / AI:** Bảng tổng hợp CLI agent + model catalog + chuyển đổi tài khoản Orca + Ollama + nhà cung cấp tương thích OpenAI + khung Chat nhanh tiết kiệm quota + quản lý Preset Model.
  3. **Setup Môi trường:** Phân tích dự án 1 chạm, chọn thư mục chia sẻ & file `.env`, chỉnh sửa và kiểm lỗi `orca.yaml` / `.worktreeinclude` theo thời gian thực, ghi file (có `.bak`), thêm dự án vào Orca và liên kết `agent-hub`.
  4. **Tối ưu RAM & Đĩa:** Theo dõi RAM trống, tắt toàn bộ terminal của worktree đã xong để trả RAM, quét dung lượng thật từng worktree, xem trước & chạy dọn dẹp Orca hoặc xóa worktree cũ có xác nhận.
