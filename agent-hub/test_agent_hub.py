"""Kiểm thử Agent Hub: python -m unittest agent-hub/test_agent_hub.py"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


class AgentHubTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.vault = Path(self.tmp.name)
        os.environ["AGENT_HUB_VAULT"] = str(self.vault)
        os.environ.pop("AGENT_HUB_GRAPH", None)
        (self.vault / "Studio").mkdir()
        (self.vault / "Studio" / "VRAM GTX 1650.md").write_text("Dùng LOW_VRAM 4096 MiB cho KSampler.", encoding="utf-8")
        (self.vault / ".obsidian").mkdir()
        (self.vault / ".obsidian" / "skip.md").write_text("KSampler", encoding="utf-8")
        g = self.vault / "graphify-out"
        g.mkdir()
        (g / "graph.json").write_text(json.dumps({
            "nodes": [{"id": "ksampler", "label": "KSampler", "source_file": "src/nodes/sampling.rs"},
                      {"id": "vram", "label": "VramBudgetManager"}],
            "links": [{"source": "ksampler", "target": "vram", "relation": "calls"}],
        }), encoding="utf-8")
        import store
        self.store = store

    def tearDown(self):
        self.tmp.cleanup()

    def test_chat_roundtrip_and_markdown_mirror(self):
        s = self.store
        a = s.post_message("cursor", "xin chào @codex")
        b = s.post_message("codex", "chào cursor", room="render")
        self.assertEqual((a["seq"], b["seq"]), (1, 2))
        self.assertEqual([m["seq"] for m in s.read_messages(since=1)], [2])
        self.assertEqual([m["author"] for m in s.read_messages(room="chung")], ["cursor"])
        day = next((self.vault / "AgentHub" / "Chat").glob("*.md")).read_text(encoding="utf-8")
        self.assertIn("**codex**", day)
        with self.assertRaises(ValueError):
            s.post_message("", "x")

    def test_memory_write_append_and_recall(self):
        s = self.store
        r1 = s.write_memory("Quyết định: model ảnh", "Dùng SD1.5 cho GTX 1650", "claude-code", ["studio"])
        r2 = s.write_memory("Quyết định: model ảnh", "Thêm LCM LoRA", "gemini")
        self.assertTrue(r1["created"])
        self.assertFalse(r2["created"])
        note = s.read_note(r1["path"])["content"]
        self.assertIn("SD1.5", note)
        self.assertIn("gemini", note)
        rec = s.recall("KSampler")
        paths = [h["path"] for h in rec["notes"]]
        self.assertIn("Studio/VRAM GTX 1650.md", paths)
        self.assertFalse(any(".obsidian" in p for p in paths))
        self.assertEqual(rec["graph"][0]["neighbors"][0]["label"], "VramBudgetManager")

    def test_path_traversal_blocked(self):
        with self.assertRaises(ValueError):
            self.store.read_note("../etc/passwd.md")

    def test_graph_neighbors_by_label(self):
        g = self.store.graph_neighbors("vrambudgetmanager")
        self.assertEqual(g["neighbors"][0], {"id": "ksampler", "relation": "calls", "dir": "in", "label": "KSampler"})

    def test_run_stash_checkpoint_resume(self):
        s = self.store
        big = "x" * 30000
        st = s.run_stash("fix vram", big, "build log", "codex")
        self.assertEqual(len(st["preview"]), 200)
        page = s.run_fetch("fix vram", st["ref"], 0, 20000)
        self.assertEqual((len(page["content"]), page["next_offset"]), (20000, 20000))
        s.run_log("fix vram", "codex", "đọc lỗi", "done")
        s.run_log("fix vram", "codex", "sửa sampler", "start")
        cp = s.run_checkpoint("fix vram", "codex", "## Mục tiêu\nsửa OOM")
        s.run_log("fix vram", "cursor", "chạy test", "fail", "OOM lần 2")
        r = s.run_resume("fix vram")
        self.assertEqual(r["checkpoint"]["n"], cp["checkpoint"])
        self.assertEqual(r["done"], ["đọc lỗi"])
        self.assertEqual([u["step"] for u in r["unfinished"]], ["sửa sampler", "chạy test"])
        self.assertEqual([e["step"] for e in r["since_checkpoint"]], ["chạy test"])
        self.assertEqual(s.run_resume()["runs"][0]["run"], "fix vram")
        self.assertIn("[checkpoint]", s.read_messages(room="runs")[-1]["text"])
        with self.assertRaises(ValueError):
            s.run_checkpoint("fix vram", "codex", "y" * 7000)
        with self.assertRaises(ValueError):
            s.run_fetch("fix vram", "../../chat")

    def test_mcp_stdio(self):
        reqs = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "hub_post", "arguments": {"text": "hi"}}},
            {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "nope", "arguments": {}}},
        ]
        env = {**os.environ, "AGENT_HUB_AGENT": "gemini"}
        out = subprocess.run([sys.executable, str(HERE / "hub_mcp.py")], input="\n".join(map(json.dumps, reqs)),
                             capture_output=True, text=True, env=env, timeout=30).stdout
        resps = [json.loads(l) for l in out.splitlines()]
        self.assertEqual([r["id"] for r in resps], [1, 2, 3, 4])
        self.assertEqual(resps[0]["result"]["protocolVersion"], "2025-06-18")
        self.assertIn("memory_recall", [t["name"] for t in resps[1]["result"]["tools"]])
        self.assertEqual(json.loads(resps[2]["result"]["content"][0]["text"])["author"], "gemini")
        self.assertTrue(resps[3]["result"]["isError"])


if __name__ == "__main__":
    unittest.main()
