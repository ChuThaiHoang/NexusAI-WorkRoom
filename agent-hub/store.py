"""
Agent Hub — bộ nhớ & phòng chat dùng chung (thuần thư viện chuẩn Python).

Mọi app AI trên máy (Claude Code, Cursor, Gemini CLI, Codex, Antigravity, ...)
cùng đọc/ghi một Obsidian vault:
  <vault>/AgentHub/chat.jsonl          nguồn dữ liệu phòng chat (mỗi dòng 1 tin)
  <vault>/AgentHub/Chat/YYYY-MM-DD.md  bản sao Markdown để đọc trong Obsidian
  <vault>/AgentHub/Memory/<slug>.md    ghi nhớ chung do các model viết
  <graph.json>                         đồ thị tri thức Graphify (graphify-out/graph.json)

Biến môi trường:
  AGENT_HUB_VAULT  đường dẫn Obsidian vault (mặc định: <repo>/memory_vault, đã gitignore)
  AGENT_HUB_GRAPH  đường dẫn graph.json của Graphify (mặc định: <vault>/graphify-out/graph.json)
"""

from __future__ import annotations

import json
import os
import re
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parents[1]
SKIP_DIRS = {".obsidian", ".git", ".trash", "node_modules", "graphify-out"}


def vault_dir() -> Path:
    return Path(os.environ.get("AGENT_HUB_VAULT") or REPO_ROOT / "memory_vault").expanduser().resolve()


def graph_path() -> Path:
    raw = os.environ.get("AGENT_HUB_GRAPH")
    return Path(raw).expanduser().resolve() if raw else vault_dir() / "graphify-out" / "graph.json"


def hub_dir() -> Path:
    d = vault_dir() / "AgentHub"
    d.mkdir(parents=True, exist_ok=True)
    return d


class _FileLock:
    """Khoá liên tiến trình bằng tệp O_EXCL (chạy được trên Windows lẫn Linux)."""

    def __init__(self, path: Path, timeout: float = 5.0):
        self.path, self.timeout = path, timeout

    def __enter__(self):
        deadline = time.monotonic() + self.timeout
        while True:
            try:
                os.close(os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
                return self
            except FileExistsError:
                # Khoá mồ côi (tiến trình chết giữa chừng) quá 30s thì gỡ.
                try:
                    if time.time() - self.path.stat().st_mtime > 30:
                        self.path.unlink()
                        continue
                except OSError:
                    pass
                if time.monotonic() > deadline:
                    raise TimeoutError(f"Không lấy được khoá {self.path}")
                time.sleep(0.02)

    def __exit__(self, *exc):
        try:
            self.path.unlink()
        except OSError:
            pass


# ---------------------------------------------------------------- phòng chat

def _chat_file() -> Path:
    return hub_dir() / "chat.jsonl"


def _read_all() -> List[Dict[str, Any]]:
    f = _chat_file()
    if not f.exists():
        return []
    out = []
    for line in f.read_text(encoding="utf-8").splitlines():
        if line.strip():
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return out


def post_message(author: str, text: str, room: str = "chung") -> Dict[str, Any]:
    author, text, room = (author or "").strip()[:60], (text or "").strip(), (room or "chung").strip()[:60]
    if not author or not text:
        raise ValueError("Cần có `author` và `text`.")
    with _FileLock(hub_dir() / ".chat.lock"):
        seq = len(_read_all()) + 1
        msg = {
            "seq": seq,
            "id": uuid.uuid4().hex[:12],
            "ts": datetime.now().astimezone().isoformat(timespec="seconds"),
            "room": room,
            "author": author,
            "text": text,
        }
        with _chat_file().open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(msg, ensure_ascii=False) + "\n")
        day = hub_dir() / "Chat" / f"{msg['ts'][:10]}.md"
        day.parent.mkdir(exist_ok=True)
        with day.open("a", encoding="utf-8") as fh:
            fh.write(f"\n**{author}** · `{room}` · {msg['ts'][11:19]}\n\n{text}\n")
    return msg


def read_messages(since: int = 0, room: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
    msgs = [m for m in _read_all() if m.get("seq", 0) > since and (not room or m.get("room") == room)]
    return msgs[-max(1, min(limit, 500)):]


# ---------------------------------------------------------------- bộ nhớ Obsidian

def _slug(title: str) -> str:
    s = re.sub(r'[\\/:*?"<>|#^\[\]]+', " ", title).strip()
    s = re.sub(r"\s+", " ", s)[:80].strip(" .")
    if not s:
        raise ValueError("Tiêu đề ghi nhớ không hợp lệ.")
    return s


def _safe_vault_path(rel: str) -> Path:
    root = vault_dir()
    p = (root / rel).resolve()
    if p != root and root not in p.parents:
        raise ValueError("Đường dẫn nằm ngoài vault.")
    return p


def write_memory(title: str, content: str, author: str, tags: Optional[List[str]] = None) -> Dict[str, Any]:
    if not (content or "").strip():
        raise ValueError("Cần có `content`.")
    path = hub_dir() / "Memory" / f"{_slug(title)}.md"
    path.parent.mkdir(exist_ok=True)
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    with _FileLock(hub_dir() / ".memory.lock"):
        if path.exists():
            with path.open("a", encoding="utf-8") as fh:
                fh.write(f"\n\n## {now} · {author}\n\n{content.strip()}\n")
            created = False
        else:
            tag_line = ", ".join(t.strip().lstrip("#") for t in (tags or []) if t.strip())
            path.write_text(
                f"---\nauthor: {author}\ncreated: {now}\ntags: [agent-hub{', ' + tag_line if tag_line else ''}]\n---\n\n"
                f"# {_slug(title)}\n\n{content.strip()}\n",
                encoding="utf-8",
            )
            created = True
    return {"path": str(path.relative_to(vault_dir())).replace("\\", "/"), "created": created}


def read_note(rel_path: str) -> Dict[str, Any]:
    p = _safe_vault_path(rel_path)
    if p.suffix.lower() != ".md" or not p.is_file():
        raise ValueError(f"Không tìm thấy ghi chú: {rel_path}")
    return {"path": rel_path, "content": p.read_text(encoding="utf-8", errors="replace")[:20000]}


def _iter_notes():
    root = vault_dir()
    if not root.exists():
        return
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            if name.endswith(".md"):
                yield Path(dirpath) / name


def _terms(q: str) -> List[str]:
    return [t for t in re.findall(r"\w+", q.lower()) if len(t) > 1]


def search_notes(query: str, limit: int = 8) -> List[Dict[str, Any]]:
    # shortcut: quét toàn văn mỗi lần gọi, đủ nhanh tới vài nghìn ghi chú; vault lớn hơn thì thêm chỉ mục SQLite FTS5.
    terms = _terms(query)
    if not terms:
        return []
    root, hits = vault_dir(), []
    for p in _iter_notes():
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        low = text.lower()
        title_low = p.stem.lower()
        score = sum(low.count(t) + 5 * title_low.count(t) for t in terms)
        if score:
            i = min((low.find(t) for t in terms if t in low), default=0)
            snippet = text[max(0, i - 120): i + 280].replace("\n", " ").strip()
            hits.append({"path": str(p.relative_to(root)).replace("\\", "/"), "score": score, "snippet": snippet})
    hits.sort(key=lambda h: -h["score"])
    return hits[:limit]


# ---------------------------------------------------------------- đồ thị Graphify

_graph_cache: Dict[str, Any] = {"mtime": None, "nodes": {}, "adj": {}}


def _load_graph():
    p = graph_path()
    if not p.is_file():
        return {}, {}
    mtime = p.stat().st_mtime
    if _graph_cache["mtime"] != mtime:
        data = json.loads(p.read_text(encoding="utf-8"))
        # graph.json của Graphify là networkx node-link: {"nodes": [...], "links"|"edges": [...]}
        nodes = {str(n.get("id")): n for n in data.get("nodes", [])}
        adj: Dict[str, List[Dict[str, Any]]] = {}
        for e in data.get("links", data.get("edges", [])):
            s, t = str(e.get("source")), str(e.get("target"))
            rel = e.get("relation") or e.get("label") or e.get("type") or ""
            adj.setdefault(s, []).append({"id": t, "relation": rel, "dir": "out"})
            adj.setdefault(t, []).append({"id": s, "relation": rel, "dir": "in"})
        _graph_cache.update(mtime=mtime, nodes=nodes, adj=adj)
    return _graph_cache["nodes"], _graph_cache["adj"]


def _label(n: Dict[str, Any]) -> str:
    return str(n.get("label") or n.get("name") or n.get("id"))


def search_graph(query: str, limit: int = 8) -> List[Dict[str, Any]]:
    nodes, adj = _load_graph()
    terms = _terms(query)
    if not terms:
        return []
    out = []
    for nid, n in nodes.items():
        hay = f"{nid} {_label(n)} {n.get('source_file', '')} {n.get('community', '')}".lower()
        score = sum(hay.count(t) for t in terms)
        if score:
            out.append((score + len(adj.get(nid, [])) * 0.01, nid))
    out.sort(reverse=True)
    return [graph_neighbors(nid, limit=6) for _, nid in out[:limit]]


def graph_neighbors(node: str, limit: int = 25) -> Dict[str, Any]:
    nodes, adj = _load_graph()
    nid = node if node in nodes else next((k for k, n in nodes.items() if _label(n).lower() == node.lower()), None)
    if nid is None:
        raise ValueError(f"Không có nút `{node}` trong đồ thị Graphify ({graph_path()}).")
    n = nodes[nid]
    return {
        "id": nid,
        "label": _label(n),
        "source_file": n.get("source_file"),
        "community": n.get("community"),
        "neighbors": [
            {**e, "label": _label(nodes.get(e["id"], {"id": e["id"]}))} for e in adj.get(nid, [])[:limit]
        ],
    }


def recall(query: str, limit: int = 8) -> Dict[str, Any]:
    """Tra cứu kết hợp: ghi chú Obsidian + nút Graphify + tin chat gần đây."""
    terms = _terms(query)
    chat = [m for m in _read_all() if any(t in m.get("text", "").lower() for t in terms)][-limit:]
    try:
        graph = search_graph(query, limit)
    except (OSError, json.JSONDecodeError) as exc:
        graph = [{"error": f"Không đọc được graph.json: {exc}"}]
    return {"notes": search_notes(query, limit), "graph": graph, "chat": chat}


def status() -> Dict[str, Any]:
    gp = graph_path()
    nodes, _ = _load_graph() if gp.is_file() else ({}, {})
    return {
        "vault": str(vault_dir()),
        "vault_exists": vault_dir().exists(),
        "graph": str(gp),
        "graph_nodes": len(nodes),
        "messages": len(_read_all()),
    }


# ---------------------------------------------------------------- phiên làm việc (context compaction)
# <vault>/AgentHub/Runs/<run>/run.log         nhật ký append-only (jsonl): stash / step / checkpoint
# <vault>/AgentHub/Runs/<run>/checkpoint.md   bản tóm tắt mới nhất (ghi đè), đọc được trong Obsidian
# <vault>/AgentHub/Runs/<run>/state/<ref>.md  kết quả lớn đưa xuống đĩa; context chỉ giữ ref

CHECKPOINT_MAX = 6000  # ký tự; giữ context phẳng, chi tiết thì run_stash
STEP_STATUS = {"start", "done", "fail", "skip"}
_REF = re.compile(r"^[A-Za-z0-9_-]{1,40}$")


def _now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _run_dir(run: str) -> Path:
    d = hub_dir() / "Runs" / _slug(run)
    (d / "state").mkdir(parents=True, exist_ok=True)
    return d


def _run_log(d: Path) -> List[Dict[str, Any]]:
    f = d / "run.log"
    if not f.exists():
        return []
    out = []
    for line in f.read_text(encoding="utf-8").splitlines():
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            continue  # dòng ghi dở khi tiến trình chết: bỏ qua, phần còn lại vẫn dùng được
    return out


def _append(d: Path, entry: Dict[str, Any]) -> Dict[str, Any]:
    entry = {"ts": _now(), **entry}
    with _FileLock(d / ".lock"):
        with (d / "run.log").open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
    return entry


def run_stash(run: str, content: str, label: str, author: str) -> Dict[str, Any]:
    """State to disk: lưu kết quả lớn, trả về ref ngắn + preview."""
    if not (content or "").strip():
        raise ValueError("Cần có `content`.")
    d = _run_dir(run)
    ref = f"{datetime.now().strftime('%H%M%S')}-{uuid.uuid4().hex[:6]}"
    (d / "state" / f"{ref}.md").write_text(content, encoding="utf-8")
    label = (label or "").strip()[:120] or content.strip().splitlines()[0][:120]
    _append(d, {"kind": "stash", "author": author, "ref": ref, "label": label, "chars": len(content)})
    return {"run": d.name, "ref": ref, "label": label, "chars": len(content), "preview": content[:200]}


def run_fetch(run: str, ref: str, offset: int = 0, limit: int = 20000) -> Dict[str, Any]:
    if not _REF.match(ref or ""):
        raise ValueError("`ref` không hợp lệ.")
    p = _run_dir(run) / "state" / f"{ref}.md"
    if not p.is_file():
        raise ValueError(f"Không có ref `{ref}` trong run `{run}`.")
    text = p.read_text(encoding="utf-8", errors="replace")
    offset, limit = max(0, offset), max(1, min(limit, 50000))
    end = offset + limit
    return {"ref": ref, "content": text[offset:end], "total": len(text), "next_offset": end if end < len(text) else None}


def run_log(run: str, author: str, step: str, status: str, note: str = "") -> Dict[str, Any]:
    """Replay log: ghi `start` trước khi làm, `done`/`fail` sau khi làm."""
    step, status = (step or "").strip()[:120], (status or "").strip().lower()
    if not step or status not in STEP_STATUS:
        raise ValueError(f"Cần `step` và `status` thuộc {sorted(STEP_STATUS)}.")
    return _append(_run_dir(run), {"kind": "step", "author": author, "step": step, "status": status,
                                   "note": (note or "").strip()[:1000]})


def run_checkpoint(run: str, author: str, summary: str) -> Dict[str, Any]:
    """Checkpoint: ghi đè checkpoint.md; bản cũ vẫn nằm trong run.log."""
    summary = (summary or "").strip()
    if not summary:
        raise ValueError("Cần có `summary`.")
    if len(summary) > CHECKPOINT_MAX:
        raise ValueError(f"Tóm tắt dài {len(summary)} ký tự > {CHECKPOINT_MAX}. Đưa chi tiết vào run_stash và chỉ giữ ref.")
    d = _run_dir(run)
    n = 1 + sum(1 for e in _run_log(d) if e.get("kind") == "checkpoint")
    entry = _append(d, {"kind": "checkpoint", "author": author, "n": n, "summary": summary})
    (d / "checkpoint.md").write_text(
        f"---\nrun: {d.name}\ncheckpoint: {n}\nauthor: {author}\nupdated: {entry['ts']}\ntags: [agent-hub, checkpoint]\n---\n\n{summary}\n",
        encoding="utf-8",
    )
    post_message(author, f"[checkpoint] {d.name} #{n}: {summary.splitlines()[0][:200]}", "runs")
    return {"run": d.name, "checkpoint": n, "path": str((d / "checkpoint.md").relative_to(vault_dir())).replace("\\", "/")}


def run_resume(run: str = "", limit: int = 40) -> Dict[str, Any]:
    """Khôi phục: checkpoint mới nhất + những gì xảy ra sau nó. Không có `run` thì liệt kê các run."""
    if not (run or "").strip():
        root = hub_dir() / "Runs"
        runs = []
        for d in sorted(root.iterdir() if root.exists() else [], key=lambda p: p.stat().st_mtime, reverse=True):
            log = _run_log(d) if d.is_dir() else []
            if log:
                runs.append({"run": d.name, "last": log[-1]["ts"], "entries": len(log),
                             "checkpoints": sum(1 for e in log if e.get("kind") == "checkpoint")})
        return {"runs": runs[:limit]}
    d = _run_dir(run)
    log = _run_log(d)
    last_cp = max((i for i, e in enumerate(log) if e.get("kind") == "checkpoint"), default=-1)
    latest: Dict[str, Dict[str, Any]] = {}
    for e in log:
        if e.get("kind") == "step":
            latest[e["step"]] = e
    return {
        "run": d.name,
        "checkpoint": log[last_cp] if last_cp >= 0 else None,
        "since_checkpoint": log[last_cp + 1:][-limit:],
        "done": [s for s, e in latest.items() if e["status"] in ("done", "skip")],
        # `start` không có `done` = bước bị cắt ngang: kiểm tra trạng thái thật trước khi làm lại
        "unfinished": [{"step": s, "status": e["status"], "author": e.get("author"), "note": e.get("note", "")}
                       for s, e in latest.items() if e["status"] in ("start", "fail")],
    }
