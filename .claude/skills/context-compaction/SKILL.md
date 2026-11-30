---
name: context-compaction
description: Dùng cho mọi việc nhiều bước (hơn ~5 bước, nhiều file, có thể kéo dài qua nhiều phiên hoặc nhiều app AI) để giữ context gọn, lưu checkpoint, khôi phục sau lỗi và bàn giao qua Agent Hub.
---

# Context compaction qua Agent Hub

Trạng thái công việc sống trên đĩa (Obsidian vault, `AgentHub/Runs/<run>/`), không sống trong context.
Context chỉ giữ: checkpoint mới nhất + vài bước gần nhất + các ref ngắn. Mọi app (Claude Code, Cursor,
Codex, Gemini, Antigravity) dùng chung một run nếu dùng chung tên run.

Công cụ (MCP `agent_hub`): `run_resume`, `run_log`, `run_stash`, `run_fetch`, `run_checkpoint`.
Không có MCP? Dùng trực tiếp: `python -c "import sys; sys.path.insert(0,'agent-hub'); import store; print(store.run_resume('<run>'))"`.

## 1. Bắt đầu hoặc tiếp tục

1. Đặt tên run theo việc, dạng kebab ngắn: `fix-vram-oom`, `add-login-page`. Cùng việc thì cùng tên, kể cả khác app.
2. Gọi `run_resume` với tên đó (bỏ trống để xem các run đang có).
   - Có `checkpoint`: đọc nó, coi đó là sự thật hiện tại. Không đọc lại toàn bộ lịch sử chat.
   - `done`: bỏ qua các bước này.
   - `unfinished`: bước bị cắt ngang hoặc lỗi. **Kiểm tra trạng thái thật trước khi làm lại** (git status, file có chưa, test chạy chưa). Bước của app khác đang `start` thì hỏi trong phòng (`hub_post @<app>`) thay vì làm chồng.

## 2. Trong khi làm

- **Ghi bước (replay log):** `run_log status=start` trước bước có tác dụng phụ (sửa file, chạy migration, push, gửi tin), `done`/`fail` ngay sau đó, `note` một dòng kết quả. Bước chỉ đọc không cần log.
- **Đưa output lớn xuống đĩa (state to disk):** output dài hơn ~50 dòng / ~2000 ký tự mà bước kế tiếp không cần nguyên văn (build log, diff lớn, kết quả tìm kiếm, JSON) thì `run_stash`, rồi trong suy nghĩ chỉ giữ `ref` + một câu kết luận. Cần lại thì `run_fetch`.
  Đừng stash thứ cần ngay ở bước sau: đọc lại tốn hơn giữ.

## 3. Checkpoint: khi nào

Theo mốc, không theo đếm bước cứng:
- xong một việc con / một quyết định quan trọng;
- trước thao tác khó hoàn tác (xóa, push, migration, đổi cấu hình);
- trước khi bàn giao cho app khác hoặc kết thúc phiên;
- context đã dài (khoảng 60% hoặc app báo sắp compact);
- dự phòng: đã ~10 bước `run_log` mà chưa checkpoint.

## 4. Checkpoint: viết gì (≤ 6000 ký tự, tool từ chối nếu dài hơn)

Model đang làm việc tự viết checkpoint, vì nó hiểu ngữ cảnh rõ nhất. Mẫu:

```
## Mục tiêu
<một hai câu, theo lời người dùng>
## Đã quyết định
- <quyết định> — vì <lý do ngắn>
## Trạng thái
- Xong: ...
- Đang dở: ... (bước nào, tới đâu)
## Ràng buộc
- <điều người dùng yêu cầu / cấm, giới hạn phần cứng, phiên bản...>
## Tham chiếu
- ref <ref>: <là gì> · file <path> · commit <sha>
## Bước tiếp theo
1. <cụ thể, làm được ngay>
```

Giữ nguyên văn: lời yêu cầu của người dùng, tên file, lệnh, con số, thông báo lỗi chính. Bỏ: quá trình mò mẫm, lý luận đã bỏ đi.
Checkpoint cũ vẫn nằm trong `run.log`; `checkpoint.md` luôn là bản mới nhất và hiện lên phòng `runs`.

## 5. Reset context (flat context)

Sau checkpoint, nếu context đã dài:
- Claude Code: `/clear` rồi nói "tiếp tục run `<run>`" (hoặc `/compact giữ checkpoint run <run>`).
- Cursor / Codex / Gemini / Antigravity: mở chat mới, nói "tiếp tục run `<run>`".
Phiên mới gọi `run_resume` và làm tiếp. Đó là cách giữ context phẳng: không cắt lịch sử trong phiên, mà bắt đầu phiên mới từ checkpoint.

## 6. Kết thúc

Checkpoint cuối với "Trạng thái: xong", `hub_post` tóm tắt một dòng, và `memory_write` những gì đáng nhớ lâu dài (không phải chỉ của run này).
