"""Finding files the way people ask: loose names, document text and meaning, with honest answers when unsure."""

from __future__ import annotations

import os
import tempfile
import unittest
import zipfile
import zlib
from pathlib import Path

from arc_agent.connectors.files import FilesConnector
from arc_agent.doc_text import extract
from arc_agent.file_finder import FileFinder, FileIndex, name_score, query_words


def docx(path: Path, text: str) -> Path:
    body = "".join(f"<w:p><w:r><w:t>{line}</w:t></w:r></w:p>" for line in text.split("\n"))
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document xmlns:w="w"><w:body>{body}</w:body></w:document>')
    return path


def pdf(path: Path, lines: list[str]) -> Path:
    """A real, minimal PDF with compressed text drawn in a standard font."""
    content = b"BT /F1 12 Tf 72 720 Td " + b" T* ".join(b"(" + ln.encode() + b") Tj" for ln in lines) + b" ET"
    stream = zlib.compress(content)
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
            b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(stream) + stream + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out = b"%PDF-1.4\n" + b"".join(b"%d 0 obj\n" % (i + 1) + o + b"\nendobj\n" for i, o in enumerate(objs)) + b"trailer << /Root 1 0 R >>\n%%EOF"
    path.write_bytes(out)
    return path


class NameTests(unittest.TestCase):
    def score(self, query: str, name: str) -> float:
        return name_score(query_words(query), name)

    def test_loose_names(self) -> None:
        self.assertGreaterEqual(self.score("my resume", "Siddharth_CV_final.pdf"), 0.9, "related words")
        self.assertGreaterEqual(self.score("os assigment", "OS_Assignment_3.docx"), 0.8, "a typo")
        self.assertGreaterEqual(self.score("resume", "myResume_v2.pdf"), 0.8, "camelCase")
        self.assertGreaterEqual(self.score("coa unit 3", "COA UNIT-III.pdf"), 0.95, "Roman numerals")
        self.assertGreaterEqual(self.score("fifth normal form", "5NF.pdf"), 0.9, "number words and initials")
        self.assertGreaterEqual(self.score("dbms 2 mark answers", "DBMS 2M ANS.docx"), 0.85, "abbreviations")
        self.assertGreaterEqual(self.score("assign", "Assignment.pdf"), 0.8, "partial words")
        self.assertLess(self.score("computer arithmetic", "POWERSHELL.EXE-CA1AE517.pf"), 0.5, "hex codes aren't initials")
        self.assertLess(self.score("dbms notes", "holiday photos.zip"), 0.3)


class ReaderTests(unittest.TestCase):
    def test_reads_word_powerpoint_and_pdf(self) -> None:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            p = Path(d)
            self.assertIn("Normal Forms", extract(docx(p / "a.docx", "DBMS\nNormal Forms explained")))
            with zipfile.ZipFile(p / "s.pptx", "w") as z:
                z.writestr("ppt/slides/slide1.xml", "<p:sld><a:p><a:t>Pipeline hazards</a:t></a:p></p:sld>")
            self.assertIn("Pipeline hazards", extract(p / "s.pptx"))
            text = extract(pdf(p / "n.pdf", ["Fifth Normal Form", "Join dependency"]))
            self.assertIn("Fifth Normal Form", text)
            self.assertIn("Join dependency", text)
            (p / "bad.pdf").write_bytes(b"%PDF-1.4 garbage")
            self.assertEqual(extract(p / "bad.pdf"), "", "unreadable files yield nothing, never an error")
            self.assertEqual(extract(p / "x.exe"), "")


def fake_embed(texts: list[str]) -> list[list[float]]:
    """A tiny stand-in for the embedding model: dimensions for 'career documents', databases and computer design."""
    topics = [("resume", "cv", "education", "skills", "experience", "internship"), ("dbms", "database", "normal form", "sql"), ("pipeline", "memory", "cpu")]
    out = []
    for t in texts:
        low = t.lower()
        v = [sum(low.count(w) for w in ws) + 0.01 for ws in topics]
        out.append(v)
    return out


class FinderTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.docs = base / "Documents"
        self.docs.mkdir()
        (base / "arc").mkdir()
        self.files = FilesConnector(base / "arc")
        self.files._save([str(self.docs)])
        docx(self.docs / "Siddharth_profile_2026.docx", "Siddharth\nEducation: B.Tech CSE\nSkills: Python, SQL\nExperience: internship at a startup")
        pdf(self.docs / "unit5.pdf", ["Pipeline and vector processing", "Instruction pipeline hazards"])
        docx(self.docs / "random.docx", "Shopping list: milk, eggs")
        repo = self.docs / "project"
        (repo / ".git").mkdir(parents=True)
        (repo / "README.md").write_text("Resume the download when the network returns.", "utf-8")
        self.index = FileIndex(base / "arc" / "index.sqlite3", self.files, fake_embed)
        self.index.refresh()
        self.finder = FileFinder(self.files, self.index, fake_embed)

    def test_index_covers_documents_but_not_project_docs(self) -> None:
        names = {r[2] for r in self.index.rows()}
        self.assertEqual(names, {"Siddharth_profile_2026.docx", "unit5.pdf", "random.docx"})
        self.assertEqual(self.index.count(), (3, 3))

    def test_finds_by_meaning_and_content(self) -> None:
        top = self.finder.search("my resume", 3)[0]
        self.assertEqual(top["name"], "Siddharth_profile_2026.docx", "found by what it says, not its name")
        self.assertIn(top["why"], ("meaning", "content"))
        self.assertEqual(self.finder.search("notes about the cpu pipeline", 3)[0]["name"], "unit5.pdf")

    def test_forgets_deleted_and_unshared_files(self) -> None:
        os.remove(self.docs / "random.docx")
        self.index.refresh()
        self.assertNotIn("random.docx", {r[2] for r in self.index.rows()})
        self.files._save([])
        self.index.refresh()
        self.assertEqual(self.index.count(), (0, 0))

    def test_works_without_the_embedding_model(self) -> None:
        def down(_: list[str]) -> list[list[float]]:
            raise RuntimeError("LM Studio is off")

        finder = FileFinder(self.files, self.index, down)
        self.assertEqual(finder.search("internship education", 2)[0]["name"], "Siddharth_profile_2026.docx", "keywords still work")


if __name__ == "__main__":
    unittest.main()
