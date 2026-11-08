"""Plain text from the owner's documents, with the standard library only, so ARC can find files by what they say.

Word, PowerPoint and OpenDocument files are zip archives of XML; RTF and plain text are read directly. PDFs are
read by decompressing their content streams and decoding text with the fonts' ToUnicode maps (how Word and most
tools export text). Scanned PDFs have no text and yield nothing; that's fine, their names still match.
Everything is best effort, bounded in size and time, and never raises: a document that can't be read is skipped.
"""

from __future__ import annotations

import contextvars
import html
import re
import zipfile
import zlib
from pathlib import Path

MAX_FILE = 40 * 1024 * 1024
MAX_CHARS = 12000
FULL_CHARS = 120000  # the passage index (questions about documents) reads this much of each document
_LIMIT = contextvars.ContextVar("arc_doc_limit", default=MAX_CHARS)


def _cap() -> int:
    return _LIMIT.get()
DOC_TYPES = {".pdf", ".docx", ".pptx", ".odt", ".odp", ".rtf", ".txt", ".md", ".markdown"}

_TAG = re.compile(r"<[^>]+>")
_SPACE = re.compile(r"[ \t\r\f\v]+")


def _tidy(text: str) -> str:
    text = html.unescape(text)
    text = _SPACE.sub(" ", text)
    text = re.sub(r"\n\s*\n+", "\n", text)
    return text.strip()[:_cap()]


def _zip_xml(path: Path, members: list[str] | None, pattern: str | None, para: str) -> str:
    out = []
    with zipfile.ZipFile(path) as z:
        names = members if members else sorted((n for n in z.namelist() if pattern and re.fullmatch(pattern, n)), key=lambda n: [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", n)])
        for n in names:
            try:
                info = z.getinfo(n)
            except KeyError:
                continue
            if info.file_size > 8 * 1024 * 1024:
                continue
            xml = z.read(n).decode("utf-8", "replace")
            xml = re.sub(para, "\n", xml)
            out.append(_TAG.sub("", xml))
            if sum(len(x) for x in out) > _cap() * 2:
                break
    return _tidy("\n".join(out))


def _rtf(raw: str) -> str:
    raw = re.sub(r"\\par[d]?\b", "\n", raw)
    raw = re.sub(r"\\'([0-9a-fA-F]{2})", lambda m: bytes([int(m.group(1), 16)]).decode("cp1252", "replace"), raw)
    raw = re.sub(r"\{\\\*[^{}]*\}", "", raw)
    raw = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", raw)
    return _tidy(raw.replace("{", "").replace("}", ""))


# ---- PDF ---------------------------------------------------------------------------------------------------

_STREAM = re.compile(rb"<<((?:[^<>]|<<(?:[^<>]|<<[^<>]*>>)*>>){0,3000}?)>>\s*stream\r?\n", re.S)
# images, fonts, colour profiles, metadata and cross-reference streams carry no page text
_NOT_TEXT = re.compile(rb"/Subtype\s*/Image|/Length[123]\b|/FontFile|/Type\s*/(?:XRef|Metadata|EmbeddedFile|ObjStm)|/ICCBased")


def _streams(data: bytes) -> list[bytes]:
    out = []
    for m in _STREAM.finditer(data):
        head, start = m.group(1), m.end()
        if _NOT_TEXT.search(head):
            continue  # images, fonts, colour profiles, metadata
        end = data.find(b"endstream", start)
        if end < 0:
            continue
        body = data[start:end]
        if b"FlateDecode" in head:
            for wbits in (15, -15):
                try:
                    body = zlib.decompressobj(wbits).decompress(body, 4 * 1024 * 1024)
                    break
                except zlib.error:
                    continue
            else:
                continue
        elif re.search(rb"/Filter", head):
            continue  # images and other encodings carry no text
        out.append(body)
        if len(out) > 4000:
            break
    return out


def _hexstr(s: bytes) -> bytes:
    s = re.sub(rb"\s", b"", s)
    if len(s) % 2:
        s += b"0"
    try:
        return bytes.fromhex(s.decode("ascii"))
    except ValueError:
        return b""


def _cmaps(streams: list[bytes]) -> tuple[dict[bytes, str], int]:
    """All ToUnicode mappings merged (code bytes -> text), and the usual code width."""
    cmap: dict[bytes, str] = {}
    widths: dict[int, int] = {}

    def uni(h: bytes) -> str:
        b = _hexstr(h)
        try:
            return b.decode("utf-16-be", "replace")
        except Exception:
            return ""

    for s in streams:
        if b"begincmap" not in s:
            continue
        for block in re.findall(rb"beginbfchar(.*?)endbfchar", s, re.S):
            for src, dst in re.findall(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>", block):
                k = _hexstr(src)
                cmap.setdefault(k, uni(dst))
                widths[len(k)] = widths.get(len(k), 0) + 1
        for block in re.findall(rb"beginbfrange(.*?)endbfrange", s, re.S):
            for lo, hi, rest in re.findall(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f]*>)", block):
                a, b = int(lo, 16), int(hi, 16)
                n = len(_hexstr(lo))
                if b - a > 5000:
                    continue
                if rest.startswith(b"["):
                    dsts = re.findall(rb"<([0-9A-Fa-f]*)>", rest)
                    for i, d in enumerate(dsts[: b - a + 1]):
                        cmap.setdefault((a + i).to_bytes(n, "big"), uni(d))
                else:
                    base = int(_hexstr(rest[1:-1]).hex() or "0", 16)
                    for i in range(b - a + 1):
                        try:
                            cmap.setdefault((a + i).to_bytes(n, "big"), chr(base + i))
                        except (ValueError, OverflowError):
                            break
                widths[n] = widths.get(n, 0) + (b - a + 1)
    return cmap, (max(widths, key=lambda k: widths[k]) if widths else 1)


_ESC = {b"n": b"\n", b"r": b"\r", b"t": b"\t", b"b": b"\b", b"f": b"\f", b"(": b"(", b")": b")", b"\\": b"\\"}


def _literal(s: bytes) -> bytes:
    out = bytearray()
    i = 0
    while i < len(s):
        c = s[i : i + 1]
        if c == b"\\" and i + 1 < len(s):
            nxt = s[i + 1 : i + 2]
            if nxt in _ESC:
                out += _ESC[nxt]
                i += 2
                continue
            m = re.match(rb"[0-7]{1,3}", s[i + 1 : i + 4])
            if m:
                out.append(int(m.group(0), 8) & 255)
                i += 1 + len(m.group(0))
                continue
            i += 2
            continue
        out += c
        i += 1
    return bytes(out)


_TEXT_OP = re.compile(rb"\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^()\\]|\\.|\((?:[^()\\]|\\.)*\))*)\)\s*(?:Tj|'|\")|<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|\")|(T\*|Td|TD|ET)", re.S)
_IN_ARRAY = re.compile(rb"\(((?:[^()\\]|\\.)*)\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)")


def _decode(code: bytes, cmap: dict[bytes, str], width: int) -> str:
    if cmap:
        out, i = [], 0
        while i < len(code):
            for w in (width, 2, 1):
                piece = code[i : i + w]
                if len(piece) == w and piece in cmap:
                    out.append(cmap[piece])
                    i += w
                    break
            else:
                ch = code[i]
                out.append(chr(ch) if 32 <= ch < 127 else "")
                i += 1
        return "".join(out)
    return code.decode("latin-1", "replace")


_OBJ = re.compile(rb"(\d+)\s+\d+\s+obj\b")
_REF = rb"(\d+)\s+\d+\s+R"
_FONT_OP = re.compile(rb"/([^\s/\[\]()<>{}]+)\s+-?[\d.]+\s+Tf")


def _inflate(head: bytes, body: bytes) -> bytes | None:
    if b"FlateDecode" in head:
        for wbits in (15, -15):
            try:
                return zlib.decompressobj(wbits).decompress(body, 6 * 1024 * 1024)
            except zlib.error:
                continue
        return None
    return None if re.search(rb"/Filter", head) else body


def _objects(data: bytes) -> tuple[dict[int, bytes], dict[int, bytes]]:
    """Object dictionaries and (decoded) streams by object number, including objects packed in object streams."""
    dicts: dict[int, bytes] = {}
    streams: dict[int, bytes] = {}
    starts = [(int(m.group(1)), m.end()) for m in _OBJ.finditer(data)]
    for k, (num, start) in enumerate(starts):
        end = starts[k + 1][1] if k + 1 < len(starts) else len(data)
        chunk = data[start:end]
        cut = chunk.find(b"endobj")
        chunk = chunk[:cut] if cut >= 0 else chunk
        sm = re.search(rb"stream\r?\n", chunk)
        if not sm:
            dicts[num] = chunk
            continue
        head = chunk[: sm.start()]
        dicts[num] = head
        if re.search(rb"/Subtype\s*/Image|/FontFile|/Length[123]\b|/ICCBased", head):
            continue
        body = chunk[sm.end():]
        stop = body.rfind(b"endstream")
        body = body[:stop] if stop >= 0 else body
        dec = _inflate(head, body)
        if dec is None:
            continue
        if b"/ObjStm" in head:
            first = re.search(rb"/First\s+(\d+)", head)
            if first:
                offs = re.findall(rb"(\d+)\s+(\d+)", dec[: int(first.group(1))])
                base = int(first.group(1))
                for i, (onum, off) in enumerate(offs):
                    a = base + int(off)
                    b = base + int(offs[i + 1][1]) if i + 1 < len(offs) else len(dec)
                    dicts.setdefault(int(onum), dec[a:b])
            continue
        streams[num] = dec
    return dicts, streams


def _value(d: bytes, key: bytes) -> bytes | None:
    m = re.search(rb"/" + key + rb"\s*(" + _REF + rb"|<<(?:[^<>]|<<(?:[^<>]|<<[^<>]*>>)*>>)*>>|\[[^\]]*\])", d)
    return m.group(1) if m else None


def _deref(v: bytes | None, dicts: dict[int, bytes]) -> bytes:
    if v is None:
        return b""
    m = re.fullmatch(_REF, v.strip())
    return dicts.get(int(m.group(1)), b"") if m else v


def _page_jobs(dicts: dict[int, bytes], streams: dict[int, bytes]) -> list[tuple[list[int], dict[bytes, int]]]:
    """For each page, in document order: its content stream numbers and its font names mapped to font objects."""
    jobs = []
    for num in sorted(dicts):
        d = dicts[num]
        if not re.search(rb"/Type\s*/Page\b(?!s)", d):
            continue
        res, node, hops = _value(d, b"Resources"), d, 0
        while res is None and hops < 8:  # resources may be inherited from the page tree
            parent = _value(node, b"Parent")
            node = _deref(parent, dicts)
            if not node:
                break
            res, hops = _value(node, b"Resources"), hops + 1
        fonts = _deref(_value(_deref(res, dicts), b"Font"), dicts)
        fmap = {name: int(ref) for name, ref in re.findall(rb"/([^\s/\[\]()<>{}]+)\s+(\d+)\s+\d+\s+R", fonts)}
        contents = _value(d, b"Contents") or b""
        nums = [int(n) for n in re.findall(_REF, contents)]
        jobs.append(([n for n in nums if n in streams], fmap))
    return jobs


def _pdf(path: Path) -> str:
    data = path.read_bytes()
    if not data.startswith(b"%PDF"):
        return ""
    dicts, streams = _objects(data)
    merged, merged_w = _cmaps([s for s in streams.values() if b"begincmap" in s])
    font_cmaps: dict[int, tuple[dict[bytes, str], int]] = {}

    def cmap_for(font_obj: int | None) -> tuple[dict[bytes, str], int]:
        if font_obj is None:
            return merged, merged_w
        if font_obj not in font_cmaps:
            ref = re.search(rb"/ToUnicode\s+" + _REF, dicts.get(font_obj, b""))
            s = streams.get(int(ref.group(1))) if ref else None
            font_cmaps[font_obj] = _cmaps([s]) if s else ({}, 1)
        return font_cmaps[font_obj]

    jobs = _page_jobs(dicts, streams)
    if not any(j[0] for j in jobs):  # no page tree we understand: fall back to every text stream with one map
        jobs = [([n], {}) for n, s in streams.items() if b"BT" in s and b"Tf" in s and b"begincmap" not in s]
    parts: list[str] = []
    total = 0
    for nums, fmap in jobs:
        cmap, width = merged, merged_w
        for n in nums:
            s = streams[n]
            if b"BT" not in s:
                continue
            pos = 0
            for m in _TEXT_OP.finditer(s):
                # the most recent font selection before this text decides how its bytes map to letters
                for fm in _FONT_OP.finditer(s, pos, m.start()):
                    cmap, width = cmap_for(fmap.get(fm.group(1))) if fmap else (merged, merged_w)
                    if not cmap:
                        cmap, width = merged, merged_w
                pos = m.end()
                arr, lit, hexs, op = m.groups()
                if op:
                    parts.append("\n" if op in (b"T*", b"ET") else " ")
                    continue
                if arr is not None:
                    buf = []
                    for a in _IN_ARRAY.finditer(arr):
                        l, h, num = a.groups()
                        if l is not None:
                            buf.append(_decode(_literal(l), cmap, width))
                        elif h is not None:
                            buf.append(_decode(_hexstr(h), cmap, width))
                        elif num is not None and float(num) < -180:
                            buf.append(" ")
                    parts.append("".join(buf))
                elif lit is not None:
                    parts.append(_decode(_literal(lit), cmap, width))
                elif hexs is not None:
                    parts.append(_decode(_hexstr(hexs), cmap, width))
                total += len(parts[-1])
                if total > _cap() * 2:
                    break
            if total > _cap() * 2:
                break
        parts.append("\n")
        if total > _cap() * 2:
            break
    text = "".join(parts)
    text = "".join(ch for ch in text if ch == "\n" or ch.isprintable())
    return _tidy(_readable(_unspace(text)))


def _unspace(text: str) -> str:
    """Join letters that a PDF placed one by one ("F i ft h N o rm a l" -> "Fifth Normal")."""
    out = []
    for line in text.split("\n"):
        toks = line.split(" ")
        if len(toks) > 4 and sum(len(t) <= 2 for t in toks if t) / max(1, len([t for t in toks if t])) > 0.6:
            line = re.sub(r"(?<=\S) (?=\S)", "", re.sub(r" {2,}", "\x00", line)).replace("\x00", " ")
        out.append(line)
    return "\n".join(out)


def _readable(text: str) -> str:
    """Keep only lines that look like language (mostly letters and spaces), dropping decoding noise."""
    keep = []
    for line in text.split("\n"):
        line = line.strip()
        if len(line) < 2:
            continue
        good = sum(ch.isalpha() or ch.isspace() for ch in line) / len(line)
        if good >= 0.7 and re.search(r"[^\W\d_]{2,}", line):
            keep.append(line)
    return "\n".join(keep)


def extract(path: str | Path, limit: int = MAX_CHARS) -> str:
    """Best-effort plain text of a document (empty when unreadable, too big or not a document type), at most
    `limit` characters."""
    token = _LIMIT.set(max(1000, min(limit, FULL_CHARS)))
    try:
        return _extract(Path(path))
    finally:
        _LIMIT.reset(token)


def _extract(p: Path) -> str:
    ext = p.suffix.lower()
    try:
        if ext not in DOC_TYPES or p.stat().st_size > MAX_FILE:
            return ""
        if ext in (".txt", ".md", ".markdown"):
            return _tidy(p.read_bytes()[: _cap() * 2].decode("utf-8", "replace"))
        if ext == ".rtf":
            return _rtf(p.read_bytes()[: 2 * 1024 * 1024].decode("latin-1", "replace"))
        if ext == ".docx":
            return _zip_xml(p, ["word/document.xml"], None, r"</w:p>|<w:br/>|<w:tab/>")
        if ext == ".pptx":
            return _zip_xml(p, None, r"ppt/slides/slide\d+\.xml", r"</a:p>")
        if ext in (".odt", ".odp"):
            return _zip_xml(p, ["content.xml"], None, r"</text:p>|</text:h>")
        if ext == ".pdf":
            return _pdf(p)
    except Exception:
        return ""
    return ""
