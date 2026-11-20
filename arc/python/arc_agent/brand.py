"""The ARC mark: a copper planet with a tilted ring that crosses in front of it.

One renderer (standard library only, supersampled for smooth edges) makes every raster version of the mark:
the tray icon at the system's icon size, and the window/taskbar icons (written by `tools/make_icons.py`).
An optional status dot in the lower right shows the assistant's state in the tray.
"""

from __future__ import annotations

import math
import struct
import zlib

HI, MID, LO = (0xF2, 0xB8, 0x8A), (0xC2, 0x63, 0x3A), (0x52, 0x1D, 0x10)  # sphere: highlight, body, shade
RING = (0xF6, 0xEC, 0xDF)
TILT = math.radians(-20)


def _mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[float, float, float]:
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))  # type: ignore[return-value]


def _sample(x: float, y: float, dot: tuple[int, int, int] | None) -> tuple[float, float, float, float]:
    """Colour at a point of the unit square (0..1), as premultiplied-free RGBA floats."""
    cx, cy, r = 0.5, 0.5, 0.29
    # ring (an ellipse band), rotated
    dx, dy = x - cx, y - cy
    rx = dx * math.cos(-TILT) - dy * math.sin(-TILT)
    ry = dx * math.sin(-TILT) + dy * math.cos(-TILT)
    a, b, w = 0.47, 0.135, 0.045
    e = math.sqrt((rx / a) ** 2 + (ry / b) ** 2)
    on_ring = abs(e - 1) < w / a * 1.15
    front = ry > 0  # lower half of the ring passes in front of the sphere
    d = math.hypot(dx, dy)
    out = (0.0, 0.0, 0.0, 0.0)
    if on_ring and not front:
        out = (*RING, 0.9)
    if d <= r:
        # sphere lit from the upper left
        lx, ly = (x - (cx - 0.11)) / (r * 1.35), (y - (cy - 0.13)) / (r * 1.35)
        t = min(1.0, math.hypot(lx, ly))
        col = _mix(HI, MID, min(1.0, t / 0.62)) if t < 0.62 else _mix(MID, LO, (t - 0.62) / 0.38)
        band = 0.07 * (1 + math.sin((y - cy) / r * 9.5))  # soft gas bands
        col = tuple(c * (1 - band) for c in col)
        out = (*col, 1.0)
    if on_ring and front:
        out = (*RING, 1.0)
    if dot:
        if math.hypot(x - 0.8, y - 0.8) <= 0.2:  # dark collar so the dot reads on any taskbar
            out = (24, 22, 26, 1.0)
        if math.hypot(x - 0.8, y - 0.8) <= 0.145:
            out = (*dot, 1.0)
    return out  # type: ignore[return-value]


def render(size: int, dot: tuple[int, int, int] | None = None, ss: int = 4) -> list[tuple[int, int, int, int]]:
    """RGBA pixels, row by row, top to bottom, with ss×ss supersampling."""
    px = []
    n = ss * ss
    for j in range(size):
        for i in range(size):
            r = g = b = a = 0.0
            for sj in range(ss):
                for si in range(ss):
                    cr, cg, cb, ca = _sample((i + (si + 0.5) / ss) / size, (j + (sj + 0.5) / ss) / size, dot)
                    r += cr * ca
                    g += cg * ca
                    b += cb * ca
                    a += ca
            if a:
                px.append((round(r / a), round(g / a), round(b / a), round(255 * a / n)))
            else:
                px.append((0, 0, 0, 0))
    return px


def png(size: int, dot: tuple[int, int, int] | None = None) -> bytes:
    px = render(size, dot)
    raw = b"".join(b"\x00" + b"".join(struct.pack("4B", *px[y * size + x]) for x in range(size)) for y in range(size))

    def chunk(t: bytes, d: bytes) -> bytes:
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def ico(sizes: tuple[int, ...] = (16, 32, 48)) -> bytes:
    """A .ico holding PNG images (Windows Vista and later)."""
    images = [png(s) for s in sizes]
    head = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries, data = b"", b""
    for s, im in zip(sizes, images):
        entries += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(im), offset + len(data))
        data += im
    return head + entries + data


SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<defs>
<radialGradient id="s" cx="38%" cy="32%" r="72%"><stop offset="0" stop-color="#f2b88a"/><stop offset=".6" stop-color="#c2633a"/><stop offset="1" stop-color="#521d10"/></radialGradient>
<clipPath id="back"><rect x="0" y="0" width="64" height="32" transform="rotate(-20 32 32)"/></clipPath>
<clipPath id="front"><rect x="0" y="32" width="64" height="32" transform="rotate(-20 32 32)"/></clipPath>
</defs>
<g clip-path="url(#back)"><ellipse cx="32" cy="32" rx="30" ry="8.6" transform="rotate(-20 32 32)" fill="none" stroke="#f6ecdf" stroke-opacity=".9" stroke-width="3"/></g>
<circle cx="32" cy="32" r="18.5" fill="url(#s)"/>
<g clip-path="url(#front)"><ellipse cx="32" cy="32" rx="30" ry="8.6" transform="rotate(-20 32 32)" fill="none" stroke="#f6ecdf" stroke-width="3"/></g>
</svg>
"""
