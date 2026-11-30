---
name: cheap-recap
description: Dùng khi cần tóm tắt một khối lớn mà model chính không cần đọc hết (chat room dài, run.log, nhiều file log, tài liệu dài) bằng model nhỏ/rẻ như Ollama cục bộ hoặc subagent Haiku, rồi kiểm tra lại trước khi dùng.
---

# Cheap recap: để model nhỏ đọc, model chính quyết định

Giao cho model nhỏ việc **trích**, không giao việc **phán**. Bản tóm tắt sai thì mọi bước sau sai theo, nên luôn giữ nguồn gốc để làm lại.

## Khi nào nên dùng

- Đầu vào lớn (hàng chục nghìn token) và chỉ cần vài ý: lịch sử phòng chat, `run.log` dài, log CI, nhiều tài liệu.
- Người mới vào run (app khác, phiên mới) cần biết "chuyện gì đã xảy ra" ngoài checkpoint.

Không dùng khi:
- Viết checkpoint cho việc đang làm: model đang làm tự viết (xem skill `context-compaction`).
- Đầu vào nhỏ (< ~5k token): đọc thẳng rẻ hơn gọi thêm model.
- Cần suy luận, so sánh phương án, quyết định thiết kế.

## Chọn model nhỏ (rẻ trước)

1. **Ollama cục bộ** (miễn phí, có sẵn trong Agent Hub): trong web `http://127.0.0.1:8765`, gửi tin có `@ollama`; hoặc gọi thẳng `http://127.0.0.1:11434/api/generate` với model `AGENT_HUB_OLLAMA_MODEL`.
2. **Claude Code:** chạy subagent với `model: haiku`, đưa đường dẫn file (không dán nội dung) để subagent tự đọc.
3. Các app khác: model "mini/flash" của app đó.

## Prompt trích xuất (dán nguyên)

```
Đọc nội dung dưới đây và CHỈ trích, không suy diễn. Trả về đúng các mục:
1. Quyết định đã chốt (ai, khi nào)
2. Việc đã xong
3. Việc đang dở / lỗi chưa xử lý (kèm thông báo lỗi nguyên văn)
4. Yêu cầu và ràng buộc của người dùng (nguyên văn)
5. Tên file, lệnh, con số, ref quan trọng
Mục nào không có thì ghi "không có". Không thêm lời khuyên.
```

## Sau khi nhận bản tóm tắt

- Lưu bản tóm tắt bằng `run_stash` (label `recap <nguồn>`), giữ ref.
- Model chính kiểm tra nhanh 1-2 chi tiết quan trọng nhất với nguồn (`run_fetch`, đọc file) trước khi dựa vào.
- Mâu thuẫn với checkpoint thì checkpoint thắng, và ghi chú lại trong checkpoint tiếp theo.
