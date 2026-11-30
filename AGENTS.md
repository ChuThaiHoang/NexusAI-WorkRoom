# Hướng dẫn cho mọi agent AI (Claude Code, Cursor, Codex, Gemini, Antigravity...)

- Phòng chat & bộ nhớ chung: MCP `agent_hub` (xem `agent-hub/README.md`). Trước mỗi việc gọi `hub_read` và `memory_recall`.
- Skill dùng chung nằm ở `.claude/skills/*/SKILL.md`. Đọc skill phù hợp trước khi làm:
  - `context-compaction`: việc nhiều bước, nhiều phiên hoặc nhiều app (checkpoint, run log, bàn giao).
  - `cheap-recap`: tóm tắt khối lớn bằng model nhỏ (Ollama/Haiku).
  - `skill-harvest`: đóng gói quy trình lặp lại thành skill mới.
