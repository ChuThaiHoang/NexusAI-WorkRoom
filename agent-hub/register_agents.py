#!/usr/bin/env python3
"""
Tìm các app AI đã cài trên máy và đăng ký Agent Hub MCP vào từng app.

  python agent-hub/register_agents.py           # chỉ xem sẽ làm gì
  python agent-hub/register_agents.py --apply   # ghi cấu hình (có tạo .bak)

Mỗi app nhận AGENT_HUB_AGENT = tên app, nên tin nhắn trong phòng ghi đúng ai nói.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HOME = Path.home()
APPDATA = Path(os.environ.get("APPDATA", HOME / "AppData" / "Roaming"))
SERVER = Path(__file__).resolve().parent / "hub_mcp.py"
NAME = "agent_hub"

# (tên agent, tệp cấu hình JSON dạng {"mcpServers": {...}})
JSON_APPS = [
    ("cursor", HOME / ".cursor" / "mcp.json"),
    ("gemini", HOME / ".gemini" / "settings.json"),
    ("antigravity", HOME / ".gemini" / "antigravity" / "mcp_config.json"),
    ("windsurf", HOME / ".codeium" / "windsurf" / "mcp_config.json"),
    ("claude-desktop", APPDATA / "Claude" / "claude_desktop_config.json"),
]
CODEX_TOML = HOME / ".codex" / "config.toml"


def entry(agent: str, vault: str | None) -> dict:
    env = {"AGENT_HUB_AGENT": agent}
    if vault:
        env["AGENT_HUB_VAULT"] = vault
    if os.environ.get("AGENT_HUB_GRAPH"):
        env["AGENT_HUB_GRAPH"] = os.environ["AGENT_HUB_GRAPH"]
    return {"command": sys.executable, "args": [str(SERVER)], "env": env}


def backup(p: Path) -> None:
    if p.exists():
        shutil.copy2(p, p.with_suffix(p.suffix + ".bak"))


def register_json(agent: str, path: Path, vault: str | None, apply: bool) -> str:
    if not path.parent.exists():
        return "không thấy app (bỏ qua)"
    try:
        cfg = json.loads(path.read_text(encoding="utf-8")) if path.exists() and path.read_text(encoding="utf-8").strip() else {}
    except json.JSONDecodeError as exc:
        return f"LỖI: {path} không phải JSON hợp lệ ({exc}), không sửa"
    cfg.setdefault("mcpServers", {})[NAME] = entry(agent, vault)
    if apply:
        backup(path)
        path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return f"đã ghi {path}"
    return f"sẽ ghi {path}"


def _toml_str(s: str) -> str:
    return json.dumps(s, ensure_ascii=False)  # chuỗi JSON cũng là chuỗi TOML cơ bản hợp lệ


def register_codex(vault: str | None, apply: bool) -> str:
    if not CODEX_TOML.parent.exists():
        return "không thấy app (bỏ qua)"
    text = CODEX_TOML.read_text(encoding="utf-8") if CODEX_TOML.exists() else ""
    if f"[mcp_servers.{NAME}]" in text:
        return f"đã có sẵn trong {CODEX_TOML}"
    e = entry("codex", vault)
    env = ", ".join(f"{k} = {_toml_str(v)}" for k, v in e["env"].items())
    block = (f"\n[mcp_servers.{NAME}]\ncommand = {_toml_str(e['command'])}\n"
             f"args = [{_toml_str(e['args'][0])}]\nenv = {{ {env} }}\n")
    if apply:
        backup(CODEX_TOML)
        with CODEX_TOML.open("a", encoding="utf-8") as fh:
            fh.write(block)
        return f"đã thêm vào {CODEX_TOML}"
    return f"sẽ thêm vào {CODEX_TOML}"


def register_claude_code(vault: str | None, apply: bool) -> str:
    exe = shutil.which("claude")
    if not exe:
        return "không thấy lệnh `claude` (bỏ qua)"
    e = entry("claude-code", vault)
    cmd = [exe, "mcp", "add", "-s", "user", NAME]
    for k, v in e["env"].items():
        cmd += ["-e", f"{k}={v}"]
    cmd += ["--", e["command"], *e["args"]]
    if not apply:
        return "sẽ chạy: " + " ".join(cmd)
    subprocess.run([exe, "mcp", "remove", "-s", "user", NAME], capture_output=True)
    r = subprocess.run(cmd, capture_output=True, text=True)
    return "đã đăng ký" if r.returncode == 0 else f"LỖI: {r.stderr.strip() or r.stdout.strip()}"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="ghi cấu hình thật (mặc định chỉ xem)")
    ap.add_argument("--vault", default=os.environ.get("AGENT_HUB_VAULT"), help="đường dẫn Obsidian vault")
    a = ap.parse_args()
    vault = str(Path(a.vault).expanduser().resolve()) if a.vault else None
    print(f"MCP server: {SERVER}\nVault: {vault or '(mặc định <repo>/memory_vault)'}\n")
    print(f"  {'claude-code':15} {register_claude_code(vault, a.apply)}")
    print(f"  {'codex':15} {register_codex(vault, a.apply)}")
    for agent, path in JSON_APPS:
        print(f"  {agent:15} {register_json(agent, path, vault, a.apply)}")
    if not a.apply:
        print("\nChạy lại với --apply để ghi. Khởi động lại từng app sau khi ghi.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
