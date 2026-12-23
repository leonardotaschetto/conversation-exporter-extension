#!/usr/bin/env python3
"""Gera icon16.png, icon48.png e icon128.png sem dependências externas.

Uso:
    python3 tools/generate_icons.py

Opcionalmente, passe uma pasta de saída:
    python3 tools/generate_icons.py /caminho/para/a/pasta
"""

from pathlib import Path
import struct
import sys
import zlib

SIZES = (16, 48, 128)
SUPERSAMPLE = 4


def blend(base, overlay):
    """Compõe uma cor RGBA (0-255) sobre outra."""
    base_r, base_g, base_b, base_a = [channel / 255 for channel in base]
    over_r, over_g, over_b, over_a = [channel / 255 for channel in overlay]
    out_a = over_a + base_a * (1 - over_a)
    if out_a == 0:
        return (0, 0, 0, 0)
    out_r = (over_r * over_a + base_r * base_a * (1 - over_a)) / out_a
    out_g = (over_g * over_a + base_g * base_a * (1 - over_a)) / out_a
    out_b = (over_b * over_a + base_b * base_a * (1 - over_a)) / out_a
    return tuple(round(channel * 255) for channel in (out_r, out_g, out_b, out_a))


def inside_rounded_rect(x, y, left, top, right, bottom, radius):
    nearest_x = min(max(x, left + radius), right - radius)
    nearest_y = min(max(y, top + radius), bottom - radius)
    return (x - nearest_x) ** 2 + (y - nearest_y) ** 2 <= radius**2


def inside_circle(x, y, center_x, center_y, radius):
    return (x - center_x) ** 2 + (y - center_y) ** 2 <= radius**2


def inside_triangle(x, y, a, b, c):
    def cross(p1, p2, p3):
        return (p2[0] - p1[0]) * (p3[1] - p1[1]) - (p2[1] - p1[1]) * (
            p3[0] - p1[0]
        )

    point = (x, y)
    signs = (cross(a, b, point), cross(b, c, point), cross(c, a, point))
    return all(sign >= 0 for sign in signs) or all(sign <= 0 for sign in signs)


def sample(x, y):
    """Retorna a cor do ícone num ponto normalizado entre 0 e 1."""
    color = (0, 0, 0, 0)

    # Fundo arredondado com gradiente azul -> roxo.
    if inside_rounded_rect(x, y, 0.04, 0.04, 0.96, 0.96, 0.22):
        amount = min(1, max(0, (x + y) / 2))
        start = (37, 99, 235)
        end = (124, 58, 237)
        background = tuple(
            round(start[i] + (end[i] - start[i]) * amount) for i in range(3)
        ) + (255,)
        color = blend(color, background)

    # Sombra suave do balão.
    if inside_rounded_rect(x, y, 0.20, 0.245, 0.82, 0.705, 0.13):
        color = blend(color, (15, 23, 42, 52))

    # Rabinho e corpo do balão de conversa.
    if inside_triangle(x, y, (0.34, 0.65), (0.34, 0.85), (0.56, 0.65)):
        color = blend(color, (255, 255, 255, 255))
    if inside_rounded_rect(x, y, 0.19, 0.22, 0.81, 0.68, 0.13):
        color = blend(color, (255, 255, 255, 255))

    # Três pontos da conversa.
    for center_x in (0.36, 0.50, 0.64):
        if inside_circle(x, y, center_x, 0.45, 0.047):
            color = blend(color, (79, 70, 229, 255))

    return color


def render(size):
    rows = []
    for pixel_y in range(size):
        row = bytearray()
        for pixel_x in range(size):
            premultiplied = [0.0, 0.0, 0.0, 0.0]
            for sub_y in range(SUPERSAMPLE):
                for sub_x in range(SUPERSAMPLE):
                    x = (pixel_x + (sub_x + 0.5) / SUPERSAMPLE) / size
                    y = (pixel_y + (sub_y + 0.5) / SUPERSAMPLE) / size
                    red, green, blue, alpha = sample(x, y)
                    weight = alpha / 255
                    premultiplied[0] += red * weight
                    premultiplied[1] += green * weight
                    premultiplied[2] += blue * weight
                    premultiplied[3] += alpha

            samples = SUPERSAMPLE * SUPERSAMPLE
            alpha = premultiplied[3] / samples
            if alpha == 0:
                row.extend((0, 0, 0, 0))
            else:
                # Desfaz a pré-multiplicação usada na média das subamostras.
                row.extend(
                    (
                        min(255, round(premultiplied[0] / samples * 255 / alpha)),
                        min(255, round(premultiplied[1] / samples * 255 / alpha)),
                        min(255, round(premultiplied[2] / samples * 255 / alpha)),
                        round(alpha),
                    )
                )
        rows.append(b"\x00" + bytes(row))
    return b"".join(rows)


def png_chunk(kind, data):
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    )


def write_png(path, size):
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", header)
        + png_chunk(b"IDAT", zlib.compress(render(size), level=9))
        + png_chunk(b"IEND", b"")
    )
    path.write_bytes(png)


def main():
    if len(sys.argv) > 2:
        print(__doc__.strip(), file=sys.stderr)
        return 2

    output_dir = (
        Path(sys.argv[1]).expanduser().resolve()
        if len(sys.argv) == 2
        else Path(__file__).resolve().parent.parent
    )
    output_dir.mkdir(parents=True, exist_ok=True)

    for size in SIZES:
        path = output_dir / f"icon{size}.png"
        write_png(path, size)
        print(path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
