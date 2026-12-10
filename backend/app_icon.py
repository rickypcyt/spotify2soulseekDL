"""Ícono de la app, dibujado con Pillow (bandeja del sistema y packaging/icon.ico).

Cuadrado redondeado turquesa con una corchea doble oscura: los mismos colores
que la interfaz web (#7FD8CC / #0B0D13).
"""

from __future__ import annotations

from PIL import Image, ImageDraw

ACCENT = (127, 216, 204, 255)
INK = (11, 13, 19, 255)


def draw_icon(size: int = 256) -> Image.Image:
    scale = 4  # se dibuja grande y se reduce: bordes suaves
    s = size * scale
    image = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, s - 1, s - 1), radius=int(s * 0.22), fill=ACCENT)

    def p(value: float) -> int:
        return int(s * value)

    stem_w = p(0.065)
    # cabezas de nota (elipses inclinadas aproximadas con elipses)
    draw.ellipse((p(0.20), p(0.62), p(0.42), p(0.80)), fill=INK)
    draw.ellipse((p(0.56), p(0.54), p(0.78), p(0.72)), fill=INK)
    # plicas
    draw.rectangle((p(0.42) - stem_w, p(0.27), p(0.42), p(0.71)), fill=INK)
    draw.rectangle((p(0.78) - stem_w, p(0.19), p(0.78), p(0.63)), fill=INK)
    # barra superior inclinada
    draw.polygon(
        [(p(0.42) - stem_w, p(0.27)), (p(0.78), p(0.19)), (p(0.78), p(0.31)), (p(0.42) - stem_w, p(0.39))],
        fill=INK,
    )
    return image.resize((size, size), Image.LANCZOS)


def write_ico(path: str) -> None:
    draw_icon(256).save(path, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])


if __name__ == "__main__":
    import sys

    write_ico(sys.argv[1] if len(sys.argv) > 1 else "packaging/icon.ico")
