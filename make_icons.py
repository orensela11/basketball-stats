#!/usr/bin/env python3
"""Draw the basketball app icons into icons/ using only the standard library."""

import math
import struct
import zlib
from pathlib import Path

NAVY = (29, 42, 68)
ORANGE = (232, 116, 44)
SEAM = (40, 22, 12)
SAMPLES = 3


def color_at(x: float, y: float) -> tuple:
    """x, y in 0..1 icon coordinates."""
    dx, dy = x - 0.5, y - 0.5
    r = math.hypot(dx, dy)
    ball = 0.40
    if r > ball:
        return NAVY
    if r > ball - 0.018:
        return SEAM
    t = 0.012
    seams = [
        abs(dx),
        abs(dy),
        abs(math.hypot(dx - 0.52, dy) - 0.38),
        abs(math.hypot(dx + 0.52, dy) - 0.38),
    ]
    return SEAM if min(seams) < t else ORANGE


def render(size: int) -> bytes:
    rows = []
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            acc = [0, 0, 0]
            for sy in range(SAMPLES):
                for sx in range(SAMPLES):
                    c = color_at((px + (sx + 0.5) / SAMPLES) / size, (py + (sy + 0.5) / SAMPLES) / size)
                    for i in range(3):
                        acc[i] += c[i]
            row += bytes(round(v / SAMPLES**2) for v in acc)
        rows.append(bytes(row))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(b"".join(rows), 9))
        + chunk(b"IEND", b"")
    )


def main() -> None:
    out = Path(__file__).resolve().parent / "icons"
    out.mkdir(exist_ok=True)
    for name, size in [("apple-touch-icon.png", 180), ("icon-192.png", 192), ("icon-512.png", 512)]:
        (out / name).write_bytes(render(size))


if __name__ == "__main__":
    main()
