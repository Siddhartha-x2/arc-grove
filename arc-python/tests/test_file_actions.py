"""Opening, moving, renaming and tidying files in shared folders, and closing apps: previewed, confirmed, undoable,
and never outside the shared folders, never overwriting, never running programs."""

from __future__ import annotations

import os
import tempfile
import time
import unittest
from pathlib import Path

from arc_agent.config import Settings
from arc_agent.connectors import ConnectorError
from arc_agent.connectors.desktop import DesktopConnector
from arc_agent.connectors.file_ops import FileOps
from arc_agent.connectors.files import FilesConnector
from arc_agent.service import ArcService

from .fakes import ScriptedModel, fixture_router, free_port


def touch(p: Path, text: str = "x", age_s: float = 3600) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, "utf-8")
    t = time.time() - age_s
    os.utime(p, (t, t))
    return p


class FileOpsTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.data = base / "arc"
        self.data.mkdir()
        self.docs = base / "Documents"
        self.dl = base / "Downloads"
        self.outside = base / "Private"
        for d in (self.docs, self.dl, self.outside):
            d.mkdir()
        self.files = FilesConnector(self.data)
        self.files._save([str(self.docs), str(self.dl)])  # temp folders live under AppData, which allow() refuses
        self.opened: list[str] = []
        self.ops = FileOps(self.files, opener=self.opened.append)

    def test_open_only_safe_things_inside_shared_folders(self) -> None:
        pdf = touch(self.docs / "Resume 2026.pdf")
        self.ops.open(str(pdf))
        self.assertEqual(self.opened, [os.path.realpath(pdf)])
        self.ops.open(str(self.docs))
        for runnable in ("setup.exe", "run.bat", "app.lnk", "script.ps1", "tool.py"):
            with self.assertRaises(ConnectorError, msg=runnable):
                self.ops.open(str(touch(self.dl / runnable)))
        with self.assertRaises(ConnectorError):
            self.ops.open(str(touch(self.outside / "diary.txt")))
        with self.assertRaises(ConnectorError):
            self.ops.open(str(touch(self.docs / ".env")))
        with self.assertRaises(ConnectorError):
            self.ops.open(str(touch(self.docs / "secrets" / "notes.txt")))
        self.assertEqual(len(self.opened), 2)

    def test_move_creates_folder_and_undo_restores_exactly(self) -> None:
        src = touch(self.dl / "OS assignment.pdf", "report")
        dest = self.ops.resolve_folder("Documents/Sem 5/OS")
        self.assertEqual(dest, (str(self.docs / "Sem 5" / "OS"), True))
        plan = self.ops.plan_move(str(src), dest[0])
        n, undo = self.ops.apply(plan)
        self.assertEqual(n, 1)
        self.assertFalse(src.exists())
        self.assertEqual((self.docs / "Sem 5" / "OS" / "OS assignment.pdf").read_text("utf-8"), "report")
        self.assertIn("back", undo())
        self.assertEqual(src.read_text("utf-8"), "report")
        self.assertFalse((self.docs / "Sem 5").exists(), "folders ARC made are removed again when empty")

    def test_never_overwrites_never_escapes(self) -> None:
        a = touch(self.dl / "notes.txt", "new")
        touch(self.docs / "notes.txt", "old")
        with self.assertRaises(ConnectorError):
            self.ops.plan_move(str(a), str(self.docs))
        self.assertEqual((self.docs / "notes.txt").read_text("utf-8"), "old")
        with self.assertRaises(ConnectorError):
            self.ops.plan_move(str(a), str(self.outside))
        self.assertIsInstance(self.ops.resolve_folder("Documents/../Private"), str)
        self.assertIsInstance(self.ops.resolve_folder("Documents/con"), str)
        with self.assertRaises(ConnectorError):
            self.ops.plan_move(str(touch(self.outside / "x.txt")), str(self.docs))
        with self.assertRaises(ConnectorError):
            self.ops.plan_move(str(a), str(self.dl), "bad:name")
        with self.assertRaises(ConnectorError):
            self.ops.plan_move(str(self.docs), str(self.docs / "inside"))

    def test_rename_keeps_extension_and_undo_checks_first(self) -> None:
        f = touch(self.docs / "untitled.docx")
        plan = self.ops.plan_move(str(f), str(self.docs), "DBMS notes")
        self.assertEqual(os.path.basename(plan.moves[0].dst), "DBMS notes.docx")
        _, undo = self.ops.apply(plan)
        touch(self.docs / "untitled.docx", "someone made a new one")
        with self.assertRaises(ConnectorError):
            undo()
        self.assertTrue((self.docs / "DBMS notes.docx").exists(), "a refused undo changes nothing")

    def test_tidy_sorts_settled_files_and_undoes_all(self) -> None:
        for name in ("a.pdf", "b.PNG", "c.zip", "setup.exe", "song.mp3", "plan.docx", "weird.xyz"):
            touch(self.dl / name)
        touch(self.dl / "fresh.pdf", age_s=5)  # just downloaded
        touch(self.dl / "big.iso.crdownload")  # still downloading
        touch(self.dl / "PDFs" / "a.pdf", "already there")  # would collide
        touch(self.dl / ".hidden.txt")
        plan = self.ops.plan_tidy(str(self.dl))
        got = {os.path.basename(m.src): os.path.basename(os.path.dirname(m.dst)) for m in plan.moves}
        self.assertEqual(got, {"b.PNG": "Images", "c.zip": "Archives", "setup.exe": "Installers", "song.mp3": "Audio", "plan.docx": "Documents", "weird.xyz": "Other"})
        n, undo = self.ops.apply(plan)
        self.assertEqual(n, 6)
        self.assertTrue((self.dl / "Installers" / "setup.exe").exists())
        self.assertTrue((self.dl / "fresh.pdf").exists() and (self.dl / "a.pdf").exists() and (self.dl / "big.iso.crdownload").exists())
        undo()
        self.assertTrue(all((self.dl / x).exists() for x in got))
        self.assertFalse((self.dl / "Images").exists())
        self.assertTrue((self.dl / "PDFs" / "a.pdf").exists(), "folders that were already there stay")


class AgentFileAndAppTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.dl = base / "Downloads"
        self.docs = base / "Documents"
        self.dl.mkdir()
        self.docs.mkdir()
        self.launched: list[tuple] = []
        self.closed: list[str] = []
        exe = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "notepad.exe")
        self.svc = ArcService(Settings(data_dir=base / "arc", port=free_port()), model=ScriptedModel(fixture_router), protect_secrets=False,
                              desktop_options={"launch": lambda path, *args: self.launched.append((path, *args)),
                                               "known": [{"id": "notepad", "name": "Notepad", "aliases": ["notepad"], "paths": [exe]}],
                                               "closer": lambda path: (self.closed.append(path), 2)[1]})
        self.addCleanup(self.svc.stop)
        self.svc.files._save([str(self.dl), str(self.docs)])
        self.agent = self.svc.agent

    def confirm(self, out: dict) -> dict:
        self.assertIn("proposal", out, out)
        return self.svc.approvals.confirm(out["proposal"]["id"])

    def test_move_rename_tidy_through_approval_and_undo(self) -> None:
        touch(self.dl / "OS Assignment Final.pdf", "pdf")
        out = self.agent._files_move("os assignment", "Documents/Sem 5")
        self.assertTrue((self.dl / "OS Assignment Final.pdf").exists(), "nothing moves before approval")
        self.assertIn("Sem 5", out["proposal"]["summary"])
        done = self.confirm(out)
        self.assertTrue((self.docs / "Sem 5" / "OS Assignment Final.pdf").exists())
        self.assertIn("back", self.agent.undo(done["receipt_id"])["reply"])
        self.assertTrue((self.dl / "OS Assignment Final.pdf").exists())
        done = self.confirm(self.agent._files_rename("os assignment", "OS report"))
        self.assertTrue((self.dl / "OS report.pdf").exists())
        touch(self.dl / "photo.jpg")
        out = self.agent._files_tidy("")
        self.assertIn("Tidy Downloads", out["proposal"]["summary"])
        self.confirm(out)
        self.assertTrue((self.dl / "PDFs" / "OS report.pdf").exists() and (self.dl / "Images" / "photo.jpg").exists())

    def test_open_file_and_refuse_programs(self) -> None:
        touch(self.docs / "Resume.pdf")
        opened: list[str] = []
        from arc_agent.connectors import file_ops

        orig = file_ops._open_default
        file_ops.FileOps.__init__.__defaults__ = (opened.append,)  # type: ignore[attr-defined]
        try:
            self.confirm(self.agent._files_open("resume"))
            self.assertEqual([os.path.basename(p) for p in opened], ["Resume.pdf"])
            touch(self.dl / "installer.exe")
            self.assertNotIn("proposal", self.agent._files_open("installer"))
        finally:
            file_ops.FileOps.__init__.__defaults__ = (orig,)  # type: ignore[attr-defined]

    def test_found_files_open_by_reference_only(self) -> None:
        touch(self.docs / "DBMS notes.pdf")
        touch(self.dl / "setup.exe")
        opened, revealed = [], []
        from arc_agent.connectors import file_ops

        file_ops.FileOps.__init__.__defaults__ = (opened.append,)  # type: ignore[attr-defined]
        self.agent._reveal = revealed.append  # type: ignore[method-assign]
        try:
            out = self.agent._files_find("dbms notes")
            card = out["data"]["files"][0]
            self.assertEqual((card["name"], card["openable"], card["kind"]), ("DBMS notes.pdf", True, "pdf"))
            self.assertNotIn(str(self.docs), str(out), "cards and replies carry no real paths")
            self.assertEqual(card["folder"], "Documents")
            self.assertFalse(self.agent.open_ref(card["ref"]).get("failed"))
            self.assertEqual([os.path.basename(x) for x in opened], ["DBMS notes.pdf"])
            self.agent.open_ref(card["ref"], reveal=True)
            self.assertEqual([os.path.basename(x) for x in revealed], ["DBMS notes.pdf"])
            self.assertTrue(self.agent.open_ref("not-a-ref")["failed"], "only files ARC showed can be opened")
            exe = self.agent._files_find("setup")["data"]["files"][0]
            self.assertFalse(exe["openable"])
            self.assertTrue(self.agent.open_ref(exe["ref"])["failed"], "programs are never run")
            self.assertFalse(self.agent.open_ref(exe["ref"], reveal=True).get("failed"), "but they can be shown in their folder")
            self.svc.files._save([str(self.dl)])
            self.assertTrue(self.agent.open_ref(card["ref"])["failed"], "unshared since: refused")
        finally:
            file_ops.FileOps.__init__.__defaults__ = (file_ops._open_default,)  # type: ignore[attr-defined]

    def test_ambiguous_answers_carry_clickable_candidates(self) -> None:
        touch(self.docs / "COA UNIT-III.pdf")
        touch(self.docs / "COA_Unit_III_answers.docx")
        out = self.agent._files_summarize("coa unit 3")
        self.assertIn("Which one", out["reply"])
        self.assertEqual({c["name"] for c in out["data"]["files"]}, {"COA UNIT-III.pdf", "COA_Unit_III_answers.docx"})

    def test_close_app_and_undo_reopens(self) -> None:
        done = self.confirm(self.agent._close_app("notepad"))
        self.assertEqual(len(self.closed), 1)
        self.assertIn("reopen", done["reply"].lower())
        self.agent.undo(done["receipt_id"])
        self.assertEqual(len(self.launched), 1)

    def test_fixed_launch_options_come_only_from_the_owner_list(self) -> None:
        d: DesktopConnector = self.svc.desktop
        exe = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "notepad.exe")
        d.add("Game", exe, ["--launch-product=valorant"])
        app = d.find("game")
        self.assertEqual(app.args, ("--launch-product=valorant",))  # type: ignore[union-attr]
        d.open(app)  # type: ignore[arg-type]
        self.assertEqual(self.launched[-1], (exe, ("--launch-product=valorant",)))
        with self.assertRaises(ValueError):
            d.add("Bad", exe, ["x" * 500])


if __name__ == "__main__":
    unittest.main()
