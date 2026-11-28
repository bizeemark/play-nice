#!/usr/bin/env python3
"""Generate Speedrunner's PNG icons with no third-party libraries.

Draws a rounded orange square holding two white "fast-forward" play
triangles. Run from the repo root:

    python3 tools/make_icons.py
"""
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(__file__), "..", "extension", "icons")
BG_TOP = (255, 128, 51)
BG_BOTTOM = (214, 72, 8)
FG = (255, 255, 255)
SS = 4  # supersamples per axis

# Triangles in a 128-unit design space.
TRIANGLES = [
    [(26, 34), (26, 94), (66, 64)],
    [(62, 34), (62, 94), (102, 64)],
]


def in_tri(px, py, tri):
    (ax, ay), (bx, by), (cx, cy) = tri
    d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by)
    d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy)
    d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay)
    neg = d1 < 0 or d2 < 0 or d3 < 0
    pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (neg and pos)


def in_rounded(px, py, size, r):
    cx = min(max(px, r), size - r)
    cy = min(max(py, r), size - r)
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r


def render(size):
    s = size / 128.0
    tris = [[(x * s, y * s) for x, y in t] for t in TRIANGLES]
    radius = 28 * s
    rows = []
    for j in range(size):
        row = bytearray([0])  # PNG filter type 0
        t = j / max(1, size - 1)
        bg = [BG_TOP[k] + (BG_BOTTOM[k] - BG_TOP[k]) * t for k in range(3)]
        for i in range(size):
            bg_hits = fg_hits = 0
            for sj in range(SS):
                for si in range(SS):
                    px = i + (si + 0.5) / SS
                    py = j + (sj + 0.5) / SS
                    if in_rounded(px, py, size, radius):
                        bg_hits += 1
                        if any(in_tri(px, py, tri) for tri in tris):
                            fg_hits += 1
            n = SS * SS
            alpha = bg_hits / n
            f = fg_hits / bg_hits if bg_hits else 0
            col = [round(bg[k] * (1 - f) + FG[k] * f) for k in range(3)]
            row += bytes(col + [round(alpha * 255)])
        rows.append(bytes(row))

    def chunk(kind, data):
        c = struct.pack(">I", len(data)) + kind + data
        return c + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(b"".join(rows), 9))
        + chunk(b"IEND", b"")
    )


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for size in (16, 32, 48, 128):
        path = os.path.join(OUT, f"icon{size}.png")
        with open(path, "wb") as fh:
            fh.write(render(size))
        print("wrote", os.path.relpath(path))
