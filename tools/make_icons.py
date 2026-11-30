#!/usr/bin/env python3
"""Generate Play Nice's PNG icons with no third-party libraries.

Draws a round orange badge ringed with white gauge ticks (48 of them,
every fourth one longer), holding a happy speedometer: a white arc (the
gauge), a pointed needle leaning to "fast" that reaches past the arc
toward the ticks, a round hub for a nose, two eyes and a smile. Run from the repo root:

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

# The badge, in a 128-unit design space: an orange disc with white ticks round its edge.
BADGE_C, BADGE_R = 64, 64
TICKS = 48  # evenly spaced round the badge
TICK_IN, TICK_OUT, TICK_HALF = 56.5, 61, 1.2  # radial extent and half width
MAJOR_EVERY, MAJOR_IN = 4, 52.5  # every fourth tick is longer
# The face is drawn in its own 128-unit space, then shrunk into the badge's centre.
FACE_SCALE = 0.82
FACE_OFF = BADGE_C * (1 - FACE_SCALE)

# The face, in its own 128-unit design space.
CX, CY = 64, 72  # the gauge's centre (also the hub, the "nose")
ARC_R, ARC_HALF = 44, 6  # arc radius and half its stroke width
# The needle tapers from the hub to a point 72 units out, up and right, past the arc.
_NX, _NY = 29 / math.hypot(29, 38), -38 / math.hypot(29, 38)
NEEDLE = [(67.9, 75.2), (60.1, 68.8), (CX + 72 * _NX, CY + 72 * _NY)]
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


def in_tick(x, y):
    """Whether badge-space point (x, y) is on a gauge tick."""
    dx, dy = x - BADGE_C, y - BADGE_C
    step = 2 * math.pi / TICKS
    k = round(math.atan2(dy, dx) / step)
    along = dx * math.cos(k * step) + dy * math.sin(k * step)
    across = abs(dy * math.cos(k * step) - dx * math.sin(k * step))
    inner = MAJOR_IN if k % MAJOR_EVERY == 0 else TICK_IN
    return inner <= along <= TICK_OUT and across <= TICK_HALF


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


def render(size, canvas=None):
    """A PNG of the icon drawn `size` px wide, centred in a transparent `canvas` (default: no margin)."""
    canvas = canvas or size
    off = (canvas - size) / 2
    s = size / 128.0
    rows = []
    for j in range(canvas):
        row = bytearray([0])  # PNG filter type 0
        for i in range(canvas):
            bg_hits = fg_hits = 0
            for sj in range(SS):
                for si in range(SS):
                    # Design-space point for this sample.
                    x = (i - off + (si + 0.5) / SS) / s
                    y = (j - off + (sj + 0.5) / SS) / s
                    d2 = (x - BADGE_C) ** 2 + (y - BADGE_C) ** 2
                    if d2 > BADGE_R ** 2:
                        continue  # outside the badge: transparent
                    bg_hits += 1
                    # White: the ticks and the face. (Orange: everything else.)
                    if in_tick(x, y) or in_face((x - FACE_OFF) / FACE_SCALE, (y - FACE_OFF) / FACE_SCALE):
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

    ihdr = struct.pack(">IIBBBBB", canvas, canvas, 8, 6, 0, 0, 0)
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
    # The Chrome Web Store icon: 96 px of artwork in a transparent 128 px square.
    store = os.path.join(os.path.dirname(__file__), "..", "store", "images")
    os.makedirs(store, exist_ok=True)
    path = os.path.join(store, "icon-128.png")
    with open(path, "wb") as fh:
        fh.write(render(96, 128))
    print("wrote", os.path.relpath(path))
