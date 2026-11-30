#!/usr/bin/env python3
"""
Agent Hub MCP (stdio JSON-RPC 2.0, thuần stdlib).

Đăng ký server này trong từng app AI (Claude Code, Cursor, Gemini CLI, Codex,
Antigravity, ...) để tất cả vào chung một phòng chat và một bộ nhớ
(Obsidian vault + đồ thị Graphify). Xem agent-hub/README.md.

Đặt AGENT_HUB_AGENT (vd: "cursor") trong cấu hình mỗi app để tin nhắn ghi đúng tên.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any, Dict

sys.path.insert(0, str(Path(__file__).resolve().parent))
import store  # noqa: E402

PROTOCOL_VERSION = "2024-11-05"
AGENT = os.environ.get("AGENT_HUB_AGENT", "agent").strip() or "agent"

INSTRUCTIONS = (
    "Đây là phòng chat & bộ nhớ chung của mọi AI trên máy người dùng. "
    "Trước khi bắt đầu việc: gọi hub_read để xem các model khác đã nói gì, và memory_recall với chủ đề công việc. "
    "Khi xong một bước đáng nhớ (quyết định, kết quả, lỗi đã sửa): hub_post để báo phòng, memory_write để lưu lâu dài. "
    "Việc nhiều bước: đặt tên run, gọi run_resume trước, run_log từng bước, run_stash output lớn, run_checkpoint ở mỗi mốc."
)


def _obj(props: Dict[str, Any], required=()):
    return {"type": "object", "properties": props, "required": list(required), "additionalProperties": False}


S, I = {"type": "string"}, {"type": "integer"}

TOOLS = [
    {"name": "hub_read", "description": "Đọc tin nhắn trong phòng chat chung (tin có seq > since).",
     "inputSchema": _obj({"since": I, "room": S, "limit": I})},
    {"name": "hub_post", "description": f"Gửi tin vào phòng chat chung với tên '{AGENT}'. Gọi @tên để nhắc một model khác.",
     "inputSchema": _obj({"text": S, "room": S}, ["text"])},
    {"name": "memory_recall", "description": "Tra cứu bộ nhớ chung: ghi chú Obsidian + nút đồ thị Graphify + lịch sử chat.",
     "inputSchema": _obj({"query": S, "limit": I}, ["query"])},
    {"name": "memory_write", "description": "Lưu ghi nhớ lâu dài vào Obsidian (AgentHub/Memory/<title>.md); trùng tiêu đề thì nối thêm.",
     "inputSchema": _obj({"title": S, "content": S, "tags": {"type": "array", "items": S}}, ["title", "content"])},
    {"name": "memory_read_note", "description": "Đọc toàn văn một ghi chú .md trong vault (đường dẫn tương đối, lấy từ memory_recall).",
     "inputSchema": _obj({"path": S}, ["path"])},
    {"name": "graph_neighbors", "description": "Xem các nút liên kết với một nút trong đồ thị Graphify (theo id hoặc label).",
     "inputSchema": _obj({"node": S, "limit": I}, ["node"])},
    {"name": "hub_status", "description": "Đường dẫn vault, graph.json và số tin/nút hiện có.",
     "inputSchema": _obj({})},
    # ---- context compaction (xem agent-hub/skills/)
    {"name": "run_stash", "description": "Đưa kết quả lớn (log, diff, output) xuống đĩa; trả ref ngắn + preview. Trong context chỉ giữ ref.",
     "inputSchema": _obj({"run": S, "content": S, "label": S}, ["run", "content"])},
    {"name": "run_fetch", "description": "Đọc lại nội dung một ref đã stash (theo trang: offset/limit ký tự).",
     "inputSchema": _obj({"run": S, "ref": S, "offset": I, "limit": I}, ["run", "ref"])},
    {"name": "run_log", "description": "Ghi một bước vào run.log: status start (trước khi làm), done/fail/skip (sau khi làm).",
     "inputSchema": _obj({"run": S, "step": S, "status": S, "note": S}, ["run", "step", "status"])},
    {"name": "run_checkpoint", "description": "Lưu bản tóm tắt trạng thái hiện tại (≤6000 ký tự, theo mẫu trong skill) để reset context hoặc bàn giao cho model khác.",
     "inputSchema": _obj({"run": S, "summary": S}, ["run", "summary"])},
    {"name": "run_resume", "description": "Tiếp tục một run: checkpoint mới nhất, các bước sau nó, bước đã xong và bước dở. Bỏ trống run để liệt kê các run.",
     "inputSchema": _obj({"run": S, "limit": I})},
]


def call_tool(name: str, a: Dict[str, Any]) -> Any:
    if name == "hub_read":
        return store.read_messages(int(a.get("since", 0)), a.get("room"), int(a.get("limit", 50)))
    if name == "hub_post":
        return store.post_message(AGENT, a.get("text", ""), a.get("room") or "chung")
    if name == "memory_recall":
        return store.recall(a.get("query", ""), int(a.get("limit", 8)))
    if name == "memory_write":
        return store.write_memory(a.get("title", ""), a.get("content", ""), AGENT, a.get("tags"))
    if name == "memory_read_note":
        return store.read_note(a.get("path", ""))
    if name == "graph_neighbors":
        return store.graph_neighbors(a.get("node", ""), int(a.get("limit", 25)))
    if name == "hub_status":
        return store.status()
    if name == "run_stash":
        return store.run_stash(a.get("run", ""), a.get("content", ""), a.get("label", ""), AGENT)
    if name == "run_fetch":
        return store.run_fetch(a.get("run", ""), a.get("ref", ""), int(a.get("offset", 0)), int(a.get("limit", 20000)))
    if name == "run_log":
        return store.run_log(a.get("run", ""), AGENT, a.get("step", ""), a.get("status", ""), a.get("note", ""))
    if name == "run_checkpoint":
        return store.run_checkpoint(a.get("run", ""), AGENT, a.get("summary", ""))
    if name == "run_resume":
        return store.run_resume(a.get("run", ""), int(a.get("limit", 40)))
    raise ValueError(f"Công cụ không tồn tại: {name}")


def handle(msg: Dict[str, Any]):
    method, rid = msg.get("method"), msg.get("id")
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
    if rid is None:
        return None  # notification
    if method == "initialize":
        result = {
            "protocolVersion": params.get("protocolVersion") or PROTOCOL_VERSION,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "agent_hub", "version": "0.1.0"},
            "instructions": INSTRUCTIONS,
        }
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        try:
            data, err = call_tool(str(params.get("name", "")), params.get("arguments") or {}), False
        except Exception as exc:  # lỗi công cụ trả về cho model, không làm sập server
            data, err = {"error": str(exc)}, True
        result = {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=2)}], "isError": err}
    else:
        return {"jsonrpc": "2.0", "id": rid, "error": {"code": -32601, "message": f"Không hỗ trợ: {method}"}}
    return {"jsonrpc": "2.0", "id": rid, "result": result}


def main() -> int:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8-sig", errors="replace")
        sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
            resp = handle(msg) if isinstance(msg, dict) else None
        except json.JSONDecodeError as exc:
            resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": str(exc)}}
        if resp is not None:
            sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
