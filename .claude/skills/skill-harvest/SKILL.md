---
name: skill-harvest
description: Dùng khi một quy trình nhiều bước đã lặp lại lần thứ hai hoặc ba trong dự án (cùng chuỗi lệnh, cùng cách sửa một loại lỗi) để đóng gói nó thành skill dùng chung cho mọi app AI qua repo.
---

# Skill harvest: biến việc lặp lại thành công cụ dùng chung

Skill ở `.claude/skills/<tên>/SKILL.md` trong repo. Claude Code tự nạp; Cursor, Codex, Gemini, Antigravity
được `AGENTS.md` chỉ tới thư mục này. Một skill viết một lần, mọi app dùng.

## Khi nào đóng gói

- Lần thứ 2-3 làm cùng một quy trình, hoặc người dùng bảo "lần sau cứ làm thế này".
- Không đóng gói việc một lần, hoặc việc mà một dòng trong `AGENTS.md` đã đủ.

## Cách viết

1. Tìm skill sẵn có trước (`ls .claude/skills`), sửa skill cũ thay vì tạo bản trùng.
2. `description` một câu: **khi nào** dùng, chứa từ khóa mà người dùng/agent sẽ gõ. Đây là thứ quyết định skill có được gọi hay không.
3. Thân skill ngắn (dưới ~150 dòng): các bước, lệnh chính xác, điều kiện dừng, lỗi hay gặp. Không kể lại lịch sử.
4. Phần tính toán/lặp lại cố định thì viết thành script cạnh `SKILL.md` (`.claude/skills/<tên>/run.py`) và để skill gọi script; script có kiểm thử hoặc tự kiểm tra (assert).
5. Lấy chất liệu từ thực tế: `run_resume` các run cũ, checkpoint, `memory_recall` chủ đề đó.

## Sau khi viết

- Commit trên nhánh riêng, mở PR để người dùng duyệt.
- `hub_post` báo phòng: tên skill + khi nào dùng, để app khác biết.
- Skill lỗi thời (lệnh đổi, quy trình bỏ) thì sửa hoặc xóa luôn; skill sai còn hại hơn không có.
