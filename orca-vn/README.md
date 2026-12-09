# OrcaVN — Lớp điều khiển & tối ưu Orca (Tiếng Việt)

Lớp web cục bộ siêu nhẹ bằng **Node.js thuần (0 `npm install`, 0 `node_modules`)** chạy trực tiếp lên bản **Orca** (`stablyai/orca`) đã cài sẵn trên máy, giúp tối ưu cài đặt Model/AI, setup môi trường làm việc (`orca.yaml` & `.worktreeinclude`) và giảm tốn RAM / dung lượng đĩa.

## 1. Mở nhanh 1 chạm
Yêu cầu: **Node.js 18+** (không cần cài thêm bất kỳ thư viện nào).

- **Windows:** Nhấp đúp `start-orca-vn.bat` (mở ngay tại `http://127.0.0.1:4789`).
- **macOS / Linux:**
  ```bash
  ./start-orca-vn.sh
  ```
- **Chạy thử không cần Orca (`--demo`):**
  ```bash
  node orca-vn/server.mjs --demo
  ```

## 2. Kết nối với Orca sẵn có trên máy (chỉ làm 1 lần)
Nếu OrcaVN báo chưa thấy `orca` CLI:
1. Mở ứng dụng **Orca** trên máy.
2. Vào **Settings → General → Orca CLI → Register**.
3. Quay lại OrcaVN bấm **Làm mới** (hoặc dán đường dẫn tới `orca` / `orca.cmd` / `orca-ide` ngay trên thanh thông báo).

*(Trên Linux, Orca IDE dùng lệnh `orca-ide` thay vì `orca` để tránh trùng trình đọc màn hình GNOME Orca.)*

## 3. Bốn màn hình chính
1. **Công việc:** Chọn nhanh **Preset Model**, tạo worktree & chạy agent trong 1 khung, xem danh sách công việc đang chạy, đọc hội thoại mới nhất, nhắn tiếp cho agent, mở file thay đổi hoặc chuyển sang cửa sổ Orca.
2. **Cài đặt Model / AI:** Quét tự động CLI agent (`claude`, `codex`, `gemini`, `opencode`, `cursor`, `agy`, `aider`, `ollama`, `git`, `gh`), tải model catalog & chuyển tài khoản trong Orca, quản lý **Ollama cục bộ**, thêm **API tương thích OpenAI / 9Router**, **Chat nhanh tiết kiệm quota**, và lưu **Preset Model**.
3. **Setup Môi trường:** Chọn thư mục dự án → tự phát hiện Git & stack (Node/pnpm/yarn/bun/Python/Rust/Go) → gợi ý nối thư mục nặng (`node_modules`, `.venv`, `.cache`…) qua `worktree.sharedDirectories` (**0 MB**, không cài lại) và chỉ copy file `.env*` nhỏ qua `.worktreeinclude`. Tự kiểm lỗi theo đúng quy chuẩn parser của Orca, sao lưu `.bak` trước khi ghi và thêm thẳng dự án vào Orca (`orca repo add`).
4. **Tối ưu RAM & Đĩa:** Theo dõi RAM máy & RAM tiến trình OrcaVN, chọn chế độ cập nhật **Thông minh (8s khi mở tab)** hoặc **Thủ công (0 timer nền)**, đóng toàn bộ terminal của worktree đã xong để trả RAM ngay, quét dung lượng thật qua `lstat` (không đếm trùng Junction/symlink), và chạy dọn dẹp worktree tự động của Orca.

## 4. Mở từ điện thoại qua Wi-Fi (`--lan`)
Mặc định OrcaVN chỉ mở cho máy cục bộ (`127.0.0.1`). Khi cần theo dõi từ điện thoại cùng Wi-Fi:
```bash
start-orca-vn.bat --lan
# hoặc trên Mac/Linux:
./start-orca-vn.sh --lan
```
Terminal sẽ in ra địa chỉ LAN (ví dụ `http://192.168.1.15:4789`) cùng **mã PIN 6 số** bắt buộc để đăng nhập.

## 5. Nơi lưu cấu hình & kiểm thử
- API key nhà cung cấp, Preset Model và lịch sử dự án lưu riêng ngoài repository tại `~/.orca-vn/state.json` (hoặc `ORCA_VN_CONFIG_DIR`) và được che khi gửi về trình duyệt.
- Chạy kiểm thử tự động (thuần `node:test`):
  ```bash
  node --test orca-vn/test/*.test.mjs
  ```
