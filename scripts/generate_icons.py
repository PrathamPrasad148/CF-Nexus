"""Generate crisp anti-aliased CF NEXUS extension icons."""

from pathlib import Path
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent.parent / "extension" / "icons"
SIZES = [16, 32, 48, 128]


def draw_icon(size: int) -> Image.Image:
    scale = 4
    w = size * scale
    img = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = int(w * 0.04)
    radius = int(w * 0.22)

    # Rounded dark emerald base
    draw.rounded_rectangle(
        [pad, pad, w - pad - 1, w - pad - 1],
        radius=radius,
        fill=(7, 15, 11, 255),
        outline=(28, 72, 50, 255),
        width=max(2, scale),
    )

    # Subtle inner highlight ring
    inner_pad = pad + max(2, scale)
    draw.rounded_rectangle(
        [inner_pad, inner_pad, w - inner_pad - 1, w - inner_pad - 1],
        radius=max(2, radius - scale),
        fill=(10, 21, 15, 255),
    )

    # Three ascending analytical bars (inspired by competitive rating pillars)
    bar_w = int(w * 0.145)
    gap = int(w * 0.065)
    total_bars_w = bar_w * 3 + gap * 2
    start_x = (w - total_bars_w) // 2
    bottom_y = int(w * 0.77)

    bars = [
        (0, int(w * 0.27), (16, 185, 129, 215)),   # Left bar
        (1, int(w * 0.44), (52, 211, 153, 255)),   # Center tallest bar
        (2, int(w * 0.34), (5, 150, 105, 225)),    # Right bar
    ]

    bar_radius = max(2, int(bar_w * 0.28))
    nodes = []
    for idx, height, color in bars:
        x0 = start_x + idx * (bar_w + gap)
        x1 = x0 + bar_w
        y0 = bottom_y - height
        draw.rounded_rectangle([x0, y0, x1, bottom_y], radius=bar_radius, fill=color)
        nodes.append((x0 + bar_w // 2, y0 - int(w * 0.09)))

    # Connected nexus trajectory line above the pillars
    line_w = max(2, int(w * 0.032))
    # Raise the trajectory slightly to show analytical progression
    pts = [
        (nodes[0][0], int(w * 0.40)),
        (nodes[1][0], int(w * 0.23)),
        (nodes[2][0], int(w * 0.30)),
    ]
    draw.line(pts, fill=(167, 243, 208, 235), width=line_w, joint="curve")

    node_r = max(2, int(w * 0.045))
    for px, py in pts:
        draw.ellipse(
            [px - node_r, py - node_r, px + node_r, py + node_r],
            fill=(236, 253, 245, 255),
            outline=(16, 185, 129, 255),
            width=max(1, int(w * 0.015)),
        )

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        out_path = OUT_DIR / f"icon-{size}.png"
        draw_icon(size).save(out_path, format="PNG")
        print(f"Generated {out_path}")


if __name__ == "__main__":
    main()
