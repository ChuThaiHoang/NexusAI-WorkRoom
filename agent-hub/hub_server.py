#!/usr/bin/env python3
"""
Agent Hub web — giao diện phòng chat chung tại http://127.0.0.1:8765 (thuần stdlib).

Người dùng chat cùng các model; tin gửi kèm "@ollama" sẽ được Ollama cục bộ trả lời
có dùng ngữ cảnh từ bộ nhớ chung (Obsidian + Graphify).

  python agent-hub/hub_server.py [--port 8765]
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import store  # noqa: E402

OLLAMA = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
OLLAMA_MODEL = os.environ.get("AGENT_HUB_OLLAMA_MODEL", "qwen2.5:7b")
ALLOWED_HOSTS = {"127.0.0.1", "localhost"}


def ollama_reply(msg: dict) -> None:
    ctx = store.recall(msg["text"], limit=4)
    history = store.read_messages(room=msg["room"], limit=12)
    prompt = (
        "Bạn là Ollama, một thành viên trong phòng chat chung của các AI trên máy người dùng. "
        "Trả lời ngắn gọn bằng tiếng Việt.\n\n"
        f"Bộ nhớ chung liên quan:\n{json.dumps(ctx, ensure_ascii=False)[:4000]}\n\n"
        "Hội thoại gần đây:\n" + "\n".join(f"{m['author']}: {m['text']}" for m in history)
        + "\nollama:"
    )
    body = json.dumps({"model": OLLAMA_MODEL, "prompt": prompt, "stream": False}).encode()
    req = urllib.request.Request(f"{OLLAMA}/api/generate", data=body, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            text = json.loads(r.read()).get("response", "").strip() or "(không có phản hồi)"
    except Exception as exc:
        text = f"(Ollama không phản hồi tại {OLLAMA}: {exc})"
    store.post_message("ollama", text, msg["room"])


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send(self, code: int, data, ctype="application/json; charset=utf-8"):
        body = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _host_ok(self) -> bool:
        # Chống DNS-rebinding: chỉ phục vụ khi Host là localhost.
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
        return host in ALLOWED_HOSTS

    def do_GET(self):
        if not self._host_ok():
            return self._send(403, {"error": "forbidden host"})
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        try:
            if u.path == "/":
                return self._send(200, (HERE / "chat.html").read_bytes(), "text/html; charset=utf-8")
            if u.path == "/api/messages":
                return self._send(200, store.read_messages(int(q.get("since", 0)), q.get("room"), int(q.get("limit", 200))))
            if u.path == "/api/recall":
                return self._send(200, store.recall(q.get("q", "")))
            if u.path == "/api/status":
                return self._send(200, store.status())
        except ValueError as exc:
            return self._send(400, {"error": str(exc)})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        # Yêu cầu JSON để trình duyệt không thể gửi form chéo trang tới hub.
        if not self._host_ok() or "application/json" not in (self.headers.get("Content-Type") or ""):
            return self._send(403, {"error": "forbidden"})
        if urlparse(self.path).path != "/api/messages":
            return self._send(404, {"error": "not found"})
        try:
            n = min(int(self.headers.get("Content-Length") or 0), 1_000_000)
            data = json.loads(self.rfile.read(n) or b"{}")
            msg = store.post_message(data.get("author") or "azura", data.get("text", ""), data.get("room") or "chung")
        except (ValueError, json.JSONDecodeError) as exc:
            return self._send(400, {"error": str(exc)})
        if "@ollama" in msg["text"].lower():
            threading.Thread(target=ollama_reply, args=(msg,), daemon=True).start()
        self._send(200, msg)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=int(os.environ.get("AGENT_HUB_PORT", 8765)))
    args = ap.parse_args()
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Agent Hub: http://127.0.0.1:{args.port}  ·  vault: {store.vault_dir()}  ·  graph: {store.graph_path()}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
