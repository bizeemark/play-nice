#!/usr/bin/env python3
"""Generate Play Nice's PNG icons with no third-party libraries.

Draws a rounded orange square holding a happy speedometer: a white arc
(the gauge), a pointed needle leaning to "fast", a round hub for a nose,
two eyes and a smile. Run from the repo root:

    python3 tools/make_icons.py
"""
import math
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(__file__), "..", "extension", "icons")
BG = (232, 89, 12)  # #e8590c
FG = (255, 255, 255)
SS = 4  # supersamples per axis

# Everything below is in a 128-unit design space.
CX, CY = 64, 72  # the gauge's centre (also the hub, the "nose")
ARC_R, ARC_HALF = 44, 6  # arc radius and half its stroke width
NEEDLE = [(67.9, 75.2), (60.1, 68.8), (93.0, 34.0)]  # tapers to a point
HUB_R = 8
EYES = [(42, 67), (86, 67)]
EYE_R = 7
SMILE = ((48, 88), (64, 102), (80, 88))  # quadratic curve
SMILE_HALF = 3.5


def _bezier(p0, p1, p2, steps=48):
    pts = []
    for k in range(steps + 1):
        t = k / steps
        a, b, c = (1 - t) ** 2, 2 * (1 - t) * t, t * t
        pts.append((a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]))
    return pts


SMILE_PTS = _bezier(*SMILE)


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


def in_face(x, y):
    """Whether design-space point (x, y) is white."""
    # The arc: the top half of a ring, with round ends.
    d = math.hypot(x - CX, y - CY)
    if y <= CY and abs(d - ARC_R) <= ARC_HALF:
        return True
    for ex in (CX - ARC_R, CX + ARC_R):
        if (x - ex) ** 2 + (y - CY) ** 2 <= ARC_HALF ** 2:
            return True
    if in_tri(x, y, NEEDLE):
        return True
    if (x - CX) ** 2 + (y - CY) ** 2 <= HUB_R ** 2:
        return True
    for ex, ey in EYES:
        if (x - ex) ** 2 + (y - ey) ** 2 <= EYE_R ** 2:
            return True
    return any((x - sx) ** 2 + (y - sy) ** 2 <= SMILE_HALF ** 2 for sx, sy in SMILE_PTS)


def render(size):
    s = size / 128.0
    radius = 28 * s
    rows = []
    for j in range(size):
        row = bytearray([0])  # PNG filter type 0
        for i in range(size):
            bg_hits = fg_hits = 0
            for sj in range(SS):
                for si in range(SS):
                    px = i + (si + 0.5) / SS
                    py = j + (sj + 0.5) / SS
                    if in_rounded(px, py, size, radius):
                        bg_hits += 1
                        if in_face(px / s, py / s):
                            fg_hits += 1
            n = SS * SS
            alpha = bg_hits / n
            f = fg_hits / bg_hits if bg_hits else 0
            col = [round(BG[k] * (1 - f) + FG[k] * f) for k in range(3)]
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
