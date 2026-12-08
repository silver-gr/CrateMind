"""CrateMind app icon: dark and light variants, 1024 px, macOS grid.

Logo shapes come from media-assets/cratemind-symbol.svg (1000-unit viewBox).
The squircle background is painted in float with dither (an 8-bit gradient on a
dark ground bands); resvg draws the logo, glow, rim and shadow layers.

    python3 icon_build.py <out dir> [variant ...]
    python3 icon_build.py --install <out dir>   # also writes the app's icon files

The shipped app icon is SHIP below: «dark-original» again since 2026-12-08
(before it, on 2026-12-07: «dark» and «dark-plain», drawn from the traced SVG,
then «dark-original», then «light-original-open»). From its renders:
  <SHIP>.png          -> native/src-tauri/icons/icon.png, icon.icns, 32x32, 128x128(@2x)
  <SHIP>-web.png      -> icon.ico (16-256), frontend/public/icons/icon-192/512 (also the favicon)
  <SHIP>-bleed.png    -> frontend/public/icons/apple-touch-icon.png (180)
  <SHIP>-maskable.png -> frontend/public/icons/maskable-512.png
Small sizes are Lanczos downscales of the 1024 renders; .icns via iconutil, .ico via ImageMagick.
"""
import math
import os
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.ndimage import gaussian_filter
from PIL import Image

SRC = Path(__file__).resolve().parents[2] / "cratemind-symbol.svg"
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "out")
ONLY = set(sys.argv[2:])

paths = {p.get("id"): p.get("d") for p in ET.parse(SRC).getroot().iter("{http://www.w3.org/2000/svg}path")}
RIM = ["record-outer-rim"]
GROOVES = ["record-groove-1", "record-groove-2", "record-groove-3"]
HUB = ["record-label-ring"]
SPINDLE = ["record-spindle"]
BARS = [f"equalizer-bar-{i}" for i in range(1, 6)]
PINK_LINKS = ["connection-d-f", "connection-f-rim"]
LINKS = [k for k in paths if k.startswith("connection-") and k not in PINK_LINKS]
BRAIN = ["brain-rim"]
PINK_NODES = ["neural-node-f"]
NODES = [k for k in paths if k.startswith("neural-node-") and k not in PINK_NODES]

C, BODY = 1024, 824
OFF = (C - BODY) / 2


def squircle(x0, y0, size, smooth=0.6):
    """Apple-style continuous corner (figma-squircle construction), r = 22.5 %."""
    w = h = size
    R = size * 185.4 / 824
    p = min((1 + smooth) * R, size / 2)
    L = math.sin(math.radians(90 * (1 - smooth)) / 2) * R * math.sqrt(2)
    p34 = R * math.tan(math.radians((90 - 90 * (1 - smooth)) / 2) / 2)
    beta = math.radians(45 * smooth)
    c = p34 * math.cos(beta)
    d = c * math.tan(beta)
    b = (p - L - c - d) / 3
    a = 2 * b
    f = lambda v: f"{v:.3f}"
    return " ".join([
        f"M {f(x0 + w - p)} {f(y0)}",
        f"c {f(a)} 0 {f(a + b)} 0 {f(a + b + c)} {f(d)}",
        f"a {f(R)} {f(R)} 0 0 1 {f(L)} {f(L)}",
        f"c {f(d)} {f(c)} {f(d)} {f(b + c)} {f(d)} {f(a + b + c)}",
        f"L {f(x0 + w)} {f(y0 + h - p)}",
        f"c 0 {f(a)} 0 {f(a + b)} {f(-d)} {f(a + b + c)}",
        f"a {f(R)} {f(R)} 0 0 1 {f(-L)} {f(L)}",
        f"c {f(-c)} {f(d)} {f(-(b + c))} {f(d)} {f(-(a + b + c))} {f(d)}",
        f"L {f(x0 + p)} {f(y0 + h)}",
        f"c {f(-a)} 0 {f(-(a + b))} 0 {f(-(a + b + c))} {f(-d)}",
        f"a {f(R)} {f(R)} 0 0 1 {f(-L)} {f(-L)}",
        f"c {f(-d)} {f(-c)} {f(-d)} {f(-(b + c))} {f(-d)} {f(-(a + b + c))}",
        f"L {f(x0)} {f(y0 + p)}",
        f"c 0 {f(-a)} 0 {f(-(a + b))} {f(d)} {f(-(a + b + c))}",
        f"a {f(R)} {f(R)} 0 0 1 {f(L)} {f(-L)}",
        f"c {f(c)} {f(-d)} {f(b + c)} {f(-d)} {f(a + b + c)} {f(-d)}",
        "Z",
    ])




def frame(kind):
    """Where the body sits on the canvas, and what goes around it.

    mac: Apple's macOS grid (824 body, transparent margin, drop shadow).
    web: the same squircle nearly filling the canvas, no shadow (favicon,
         PWA "any", Windows .ico: neither draws a shadow under icons).
    bleed: the whole square is the body (apple-touch-icon; iOS rounds it).
    maskable: full bleed, logo kept inside the 80 % safe circle.
    """
    if kind == "mac":
        off, body, shape, shadow, rim, logo = 100.0, 824.0, "squircle", True, True, 1.0
    elif kind == "web":
        off, body, shape, shadow, rim, logo = 16.0, 992.0, "squircle", False, True, 1.0
    elif kind == "bleed":
        off, body, shape, shadow, rim, logo = 0.0, 1024.0, "rect", False, False, 1.0
    elif kind == "maskable":
        off, body, shape, shadow, rim, logo = 0.0, 1024.0, "rect", False, False, 0.85
    else:
        raise ValueError(kind)
    if shape == "squircle":
        sq, sq_in = squircle(off, off, body), squircle(off + 1.5, off + 1.5, body - 3)
    else:
        sq = sq_in = f"M 0 0 H {C} V {C} H 0 Z"
    k = body / 824.0
    return dict(off=off, body=body, sq=sq, sq_in=sq_in, shadow=shadow, rim=rim,
                pt=lambda p: off + (p - 100.0) * k, k=k, logo=logo)

BB = (30, 55, 953, 950)  # logo content box, symbol units


def logo_transform(width_px, dy=4):
    s = width_px / (BB[2] - BB[0])
    tx = C / 2 - (BB[0] + BB[2]) / 2 * s
    ty = C / 2 - (BB[1] + BB[3]) / 2 * s + dy
    return f"translate({tx:.2f} {ty:.2f}) scale({s:.5f})", s


def shapes(ids, fill, evenodd=False):
    rule = ' fill-rule="evenodd"' if evenodd else ""
    return "\n".join(f'<path d="{paths[i]}" fill="{fill}"{rule}/>' for i in ids)


def hexrgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float64) / 255


# ------------------------------------------------------------------ paints
NEON_DEFS = """
<linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="150" y1="60" x2="880" y2="960">
  <stop offset="0" stop-color="#7cf4ff"/><stop offset="0.22" stop-color="#1fd2ff"/>
  <stop offset="0.48" stop-color="#3b7bff"/><stop offset="0.72" stop-color="#8a52ff"/>
  <stop offset="1" stop-color="#f048ee"/>
</linearGradient>
<linearGradient id="bars" gradientUnits="userSpaceOnUse" x1="550" y1="0" x2="875" y2="0">
  <stop offset="0" stop-color="#2fdcff"/><stop offset="0.45" stop-color="#4f86ff"/>
  <stop offset="0.75" stop-color="#9a55ff"/><stop offset="1" stop-color="#f24cf0"/>
</linearGradient>
<radialGradient id="node" cx="0.35" cy="0.3" r="0.8">
  <stop offset="0" stop-color="#ffffff"/><stop offset="0.55" stop-color="#e4fbff"/>
  <stop offset="1" stop-color="#9fe9ff"/>
</radialGradient>
<radialGradient id="pinknode" cx="0.35" cy="0.3" r="0.8">
  <stop offset="0" stop-color="#ffe9fd"/><stop offset="0.5" stop-color="#ff7af2"/>
  <stop offset="1" stop-color="#e03be6"/>
</radialGradient>
<linearGradient id="pinklink" gradientUnits="userSpaceOnUse" x1="200" y1="550" x2="300" y2="760">
  <stop offset="0" stop-color="#9a6bff"/><stop offset="1" stop-color="#ff5cf0"/>
</linearGradient>
"""


# The logo's outline as solid areas, so the inside can be filled and a glow
# shows only outside it: the brain's outer contour (first subpath of its rim),
# and the record as a half disc whose straight side tucks under the brain wall.
BRAIN_OUTER = paths["brain-rim"].split(" Z M ")[0] + " Z"
RECORD_DISC = ("M 535 76 C 766 78 953 270 953 510 C 953 750 768 947 523 950 "
               "L 518 848 L 518 174 L 535 112 Z")


def silhouette(fill):
    return f'<path d="{BRAIN_OUTER}" fill="{fill}"/><path d="{RECORD_DISC}" fill="{fill}"/>'


def neon_logo():
    return "\n".join([
        shapes(RIM + GROOVES + HUB, "url(#ink)"),
        shapes(BARS, "url(#bars)"),
        shapes(LINKS, "url(#ink)"),
        shapes(PINK_LINKS, "url(#pinklink)"),
        shapes(BRAIN, "url(#ink)", evenodd=True),
        shapes(SPINDLE + NODES, "url(#node)"),
        shapes(PINK_NODES, "url(#pinknode)"),
    ])


def ink_logo(ink="#16161f"):
    return "\n".join([
        shapes(RIM + GROOVES + HUB + BARS + LINKS + PINK_LINKS, ink),
        shapes(BRAIN, ink, evenodd=True),
        shapes(SPINDLE + NODES + PINK_NODES, ink),
    ])


COLOR_DEFS = """
<linearGradient id="lInk" gradientUnits="userSpaceOnUse" x1="150" y1="60" x2="880" y2="960">
  <stop offset="0" stop-color="#05b4e0"/><stop offset="0.35" stop-color="#1f7cf0"/>
  <stop offset="0.68" stop-color="#6a3df0"/><stop offset="1" stop-color="#d22ec8"/>
</linearGradient>
<linearGradient id="lBars" gradientUnits="userSpaceOnUse" x1="550" y1="0" x2="875" y2="0">
  <stop offset="0" stop-color="#05b4e0"/><stop offset="0.45" stop-color="#2f6cf0"/>
  <stop offset="0.75" stop-color="#7a3ef0"/><stop offset="1" stop-color="#d22ec8"/>
</linearGradient>
"""


def color_logo():
    return "\n".join([
        shapes(RIM + GROOVES + HUB + LINKS + PINK_LINKS, "url(#lInk)"),
        shapes(BARS, "url(#lBars)"),
        shapes(BRAIN, "url(#lInk)", evenodd=True),
        shapes(SPINDLE + NODES + PINK_NODES, "#1a1a26"),
    ])


# The original logo as it was drawn (commit 3781250, 2026-10-28, «the glyph-only
# application icon»): a raster with its own navy inside and vinyl, alone on
# transparency, which the icon of 2026-10-29 placed in a dark rounded square.
GLYPH = Path(__file__).resolve().parent / "original-glyph.png"
GLYPH_BOX = (84, 116, 936, 915)  # its content (alpha > 8), px of its 1024 canvas


GLYPH_NAVY = (3, 26, 53)  # the glyph's inside, sampled in the brain


OPEN_RAMP = (100, 165)  # distance from the navy (largest channel, 0-255): clear below, solid above


def open_glyph(img):
    """The glyph without its navy inside. Colours within OPEN_RAMP[0] of the navy
    go clear (its grain included), the neon lines and nodes stay solid, and the
    ramp between is unmixed from the navy so the edges keep their own colour."""
    g = np.asarray(img, dtype=np.float64)
    rgb, al = g[..., :3], g[..., 3] / 255
    n = np.array(GLYPH_NAVY, dtype=np.float64)
    d = np.abs(rgb - n).max(-1)
    lo, hi = OPEN_RAMP
    a = np.clip((d - lo) / (hi - lo), 0, 1)
    safe = np.where(a > 0, a, 1)[..., None]
    fg = np.clip((rgb - (1 - a[..., None]) * n) / safe, 0, 255)
    out = np.concatenate([fg, (a * np.clip(al * 255 / 253, 0, 1) * 255)[..., None]], axis=-1)
    return Image.fromarray(np.round(out).astype(np.uint8))


def ink_nodes(img, ink):
    """Recolour the glyph's five large pale nodes (near white, so lost on a
    light ground) in ink, keeping a little of their shading. Only blobs of
    500 px or more count, so the lines' pale specks are left alone."""
    g = np.asarray(img, dtype=np.float64)
    rgb, al = g[..., :3], g[..., 3]
    pale = (rgb.min(-1) > 140) & (al > 128)
    lab, n = ndimage.label(pale)
    sizes = ndimage.sum(pale, lab, range(1, n + 1))
    # each node as a disc (its centre and inscribed radius), so a pale bit of a
    # line that touches it is not inked with it
    yy, xx = np.mgrid[0:g.shape[0], 0:g.shape[1]]
    region = np.zeros(pale.shape, bool)
    for i, sz in enumerate(sizes, 1):
        if sz < 500:
            continue
        dist = ndimage.distance_transform_edt(lab == i)
        cy, cx = np.unravel_index(dist.argmax(), dist.shape)
        region |= (yy - cy) ** 2 + (xx - cx) ** 2 <= (dist.max() + 3) ** 2
    w = (np.clip((rgb.min(-1) - 60) / 90, 0, 1) * region)[..., None]
    shade = np.clip(0.8 + 0.8 * (rgb.mean(-1) / 255 - 0.8), 0.65, 1.1)[..., None]
    target = np.clip(hexrgb(ink) * 255 * shade, 0, 255)
    out = np.concatenate([rgb * (1 - w) + target * w, al[..., None]], axis=-1)
    return Image.fromarray(np.round(out).astype(np.uint8))


def glyph_layer(width_px, dy, mode=True, node_ink=None):
    """The original glyph, its content width_px wide and centred, as float RGBA."""
    x0, y0, x1, y1 = GLYPH_BOX
    sc = width_px / (x1 - x0)
    n = round(C * sc)
    src = Image.open(GLYPH).convert("RGBA")
    if mode == "open":
        src = open_glyph(src)
    if node_ink:
        src = ink_nodes(src, node_ink)
    small = src.resize((n, n), Image.LANCZOS)  # premultiplied
    arr = np.asarray(small, dtype=np.float64) / 255
    arr[..., 3] = np.clip(arr[..., 3] * 255 / 253, 0, 1)  # its inside is alpha 253: solid
    ox = round(C / 2 - (x0 + x1) / 2 * sc)
    oy = round(C / 2 - (y0 + y1) / 2 * sc + dy)
    layer = np.zeros((C, C, 4))
    sx0, sy0 = max(0, -ox), max(0, -oy)
    dx0, dy0 = max(0, ox), max(0, oy)
    w, h = min(n - sx0, C - dx0), min(n - sy0, C - dy0)
    layer[dy0:dy0 + h, dx0:dx0 + w] = arr[sy0:sy0 + h, sx0:sx0 + w]
    return layer, (ox, oy, n)


# ------------------------------------------------------------------ variants
LOGO_W = int(os.environ.get("ICON_LOGO_W", "700"))  # 580 until 2026-12-07: too small
SOLID = "#0b1020"  # the dark logo's inside, as the original icon's
# bg: (top colour, bottom colour, gradient direction (dx, dy) in body units)
# corners: list of (cx, cy, radius, colour, opacity) in canvas px
VARIANTS = {
    "dark": dict(
        bg=("#2b2b35", "#141419", (0.0, 1.0)),
        corners=[(100, 100, 440, "#19d4ff", 0.26), (924, 100, 360, "#4f7bff", 0.12),
                 (100, 924, 360, "#8a52ff", 0.13), (924, 924, 460, "#e844f0", 0.22)],
        defs=NEON_DEFS, logo=neon_logo, width=LOGO_W, glow=(0.6, 0.8), solid=SOLID,
        rim=("#ffffff", 0.22, 0.04), hairline=0.0, shadow=0.45,
    ),
    "dark-original": dict(  # the original glyph, no glow anywhere (2026-12-07)
        bg=("#2b2b35", "#141419", (0.0, 1.0)),
        corners=[(100, 100, 470, "#19d4ff", 0.48), (924, 100, 390, "#4f7bff", 0.24),
                 (100, 924, 390, "#8a52ff", 0.26), (924, 924, 490, "#e844f0", 0.42)],
        # band: (top, bottom, width on the 824 body, inner line colour, its opacity):
        # the edge stays free of the corner colour, as Brave's, ChatGPT's and Memoket's
        band=("#3b3b47", "#26262e", 18, "#000000", 0.35),
        defs="", logo=lambda: "", width=LOGO_W, glow=None, glyph=True,
        rim=("#ffffff", 0.22, 0.04), hairline=0.0, shadow=0.45,
    ),
    "dark-plain": dict(
        bg=("#2b2b35", "#141419", (0.0, 1.0)), corners=[],
        defs=NEON_DEFS, logo=neon_logo, width=LOGO_W, glow=(0.6, 0.8), solid=SOLID,
        rim=("#ffffff", 0.22, 0.04), hairline=0.0, shadow=0.45,
    ),
    "light": dict(
        bg=("#ffffff", "#e3e3e9", (0.35, 1.0)), corners=[],
        defs="", logo=ink_logo, width=LOGO_W, glow=None,
        rim=("#ffffff", 1.0, 0.6), hairline=0.10, shadow=0.28,
    ),
    "dark-original-open": None,  # filled below: dark-original without the navy inside
    "light-original-open": None,  # light-original without the navy inside
    "light-original": dict(  # the original glyph on the light corners backdrop (2026-12-07)
        bg=("#fbfbfc", "#e6e6ec", (0.35, 1.0)),
        corners=[(100, 100, 530, "#5fdcff", 0.55), (924, 924, 530, "#c98cff", 0.50)],
        band=("#ffffff", "#f2f2f5", 18, "#000000", 0.07),
        defs="", logo=lambda: "", width=LOGO_W, glow=None, glyph=True,
        rim=("#ffffff", 1.0, 0.6), hairline=0.10, shadow=0.28,
    ),
    "light-corners": dict(
        bg=("#ffffff", "#e8e8ee", (0.35, 1.0)),
        corners=[(100, 100, 500, "#7fe6ff", 0.30), (924, 924, 500, "#d9a6ff", 0.32)],
        defs="", logo=ink_logo, width=LOGO_W, glow=None,
        rim=("#ffffff", 1.0, 0.6), hairline=0.10, shadow=0.28,
    ),
    "light-color": dict(
        bg=("#ffffff", "#e3e3e9", (0.35, 1.0)), corners=[],
        defs=COLOR_DEFS, logo=color_logo, width=LOGO_W, glow=None,
        rim=("#ffffff", 1.0, 0.6), hairline=0.10, shadow=0.28,
    ),
}


VARIANTS["dark-original-open"] = {**VARIANTS["dark-original"], "glyph": "open"}
VARIANTS["light-original-open"] = {**VARIANTS["light-original"], "glyph": "open",
                                   "node_ink": os.environ.get("ICON_NODE_INK", "#1f6fe5")}


def svg_doc(body, defs=""):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{C}" height="{C}" viewBox="0 0 {C} {C}">'
            f"<defs>{defs}</defs>{body}</svg>")


def render(svg, size=C):
    with tempfile.TemporaryDirectory() as td:
        src, dst = Path(td) / "a.svg", Path(td) / "a.png"
        src.write_text(svg)
        subprocess.run(["resvg", "-w", str(size), str(src), str(dst)], check=True)
        im = Image.open(dst).convert("RGBA")
        return np.asarray(im, dtype=np.float64) / 255


def layers_svg(v, fr):
    """The parts resvg draws: shadow, mask, top (logo + glow + rim)."""
    SQ, SQ_IN = fr["sq"], fr["sq_in"]
    t, s = logo_transform(v["width"] * fr["k"] * fr["logo"])
    logo = v["logo"]()
    shadow = svg_doc(
        f'<path d="{SQ}" fill="#000" filter="url(#sh)"/>',
        f'<filter id="sh" x="-20%" y="-20%" width="140%" height="140%">'
        f'<feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="{v["shadow"]}"/></filter>')
    mask = svg_doc(f'<path d="{SQ}" fill="#fff"/>')
    glow = ""
    gdefs = ""
    if v["glow"]:
        far, near = v["glow"]
        # blur radii in symbol units (the filtered group carries the logo scale)
        gdefs = (f'<filter id="gF" filterUnits="userSpaceOnUse" x="-400" y="-400" width="1800" height="1800">'
                 f'<feGaussianBlur stdDeviation="{55 / 0.6:.0f}"/></filter>'
                 f'<filter id="gN" filterUnits="userSpaceOnUse" x="-200" y="-200" width="1400" height="1400">'
                 f'<feGaussianBlur stdDeviation="{16 / 0.6:.0f}"/></filter>')
        glow = (f'<g filter="url(#gF)" opacity="{far}">{logo}</g>'
                f'<g filter="url(#gN)" opacity="{near}">{logo}</g>')
    fill = silhouette(v["solid"]) if v.get("solid") else ""
    inner_line = ""
    if v.get("band") and fr["rim"]:
        bt, bb, bw, lc, lo = v["band"]
        ins = bw * fr["k"]
        inner_line = (f'<path d="{squircle(fr["off"] + ins, fr["off"] + ins, fr["body"] - 2 * ins)}" '
                      f'fill="none" stroke="{lc}" stroke-opacity="{lo}" stroke-width="1.5"/>')
    rc, rt, rb = v["rim"]
    top = svg_doc(
        f'<g clip-path="url(#body)"><g transform="{t}">{glow}{fill}{logo}</g></g>{inner_line}'
        + (f'<path d="{SQ_IN}" fill="none" stroke="url(#rimline)" stroke-width="3"/>' if fr["rim"] else "")
        + (f'<path d="{SQ}" fill="none" stroke="#000" stroke-opacity="{v["hairline"]}" stroke-width="1.5"/>'
           if v["hairline"] and fr["rim"] else ""),
        f'<clipPath id="body"><path d="{SQ}"/></clipPath>'
        f'<linearGradient id="rimline" x1="0" y1="0" x2="0" y2="1">'
        f'<stop offset="0" stop-color="{rc}" stop-opacity="{rt}"/>'
        f'<stop offset="0.35" stop-color="{rc}" stop-opacity="{(rt + rb) / 2:.3f}"/>'
        f'<stop offset="1" stop-color="{rc}" stop-opacity="{rb}"/></linearGradient>'
        + gdefs + v["defs"])
    return shadow, mask, top


def background(v, fr):
    """Squircle fill in float: linear gradient plus soft corner tints."""
    OFF, BODY = fr["off"], fr["body"]
    yy, xx = np.mgrid[0:C, 0:C].astype(np.float64) + 0.5
    top, bottom, (dx, dy) = v["bg"]
    # SVG objectBoundingBox gradient from (0,0) to (dx,dy) of the body box
    ux, uy = (xx - OFF) / BODY, (yy - OFF) / BODY
    tt = np.clip((ux * dx + uy * dy) / (dx * dx + dy * dy), 0, 1)[..., None]
    col = hexrgb(top) * (1 - tt) + hexrgb(bottom) * tt
    for cx, cy, r, hexc, op in v["corners"]:
        cx, cy, r = fr["pt"](cx), fr["pt"](cy), r * fr["k"]
        a = (op * np.clip(1 - np.hypot(xx - cx, yy - cy) / r, 0, 1) ** 1.6)[..., None]
        col = col * (1 - a) + hexrgb(hexc) * a
    return col


def over(dst_rgb, dst_a, src):
    sa = src[..., 3:4]
    out_a = sa + dst_a * (1 - sa)
    safe = np.where(out_a > 0, out_a, 1)
    out_rgb = (src[..., :3] * sa + dst_rgb * dst_a * (1 - sa)) / safe
    return out_rgb, out_a


def build(name, v, kind="mac"):
    fr = frame(kind)
    SQ = fr["sq"]
    shadow_svg, mask_svg, top_svg = layers_svg(v, fr)
    OUT.mkdir(parents=True, exist_ok=True)
    mk, tp = render(mask_svg), render(top_svg)
    body_a = mk[..., 3:4]
    if fr["shadow"]:
        sh = render(shadow_svg)
        rgb, a = sh[..., :3], sh[..., 3:4]
    else:
        rgb, a = np.zeros((C, C, 3)), np.zeros((C, C, 1))
    # body over shadow (the shadow layer's own black fill sits under the body)
    bg = background(v, fr)
    if v.get("band") and fr["rim"]:
        bt, bb, bw, lc, lo = v["band"]
        ins = bw * fr["k"]
        inner = render(svg_doc(f'<path d="{squircle(fr["off"] + ins, fr["off"] + ins, fr["body"] - 2 * ins)}" '
                               'fill="#fff"/>'))[..., 3]
        inner = gaussian_filter(inner, 1.2 * fr["k"])[..., None]
        tt = np.clip((np.arange(C)[:, None, None] + 0.5 - fr["off"]) / fr["body"], 0, 1)
        band = hexrgb(bt) * (1 - tt) + hexrgb(bb) * tt
        bg = band * (1 - inner) + bg * inner
    rgb, a = over(rgb, a, np.concatenate([bg, body_a], axis=-1))
    placed = None
    if v.get("glyph"):
        layer, placed = glyph_layer(v["width"] * fr["k"] * fr["logo"], 4 * fr["k"], v["glyph"],
                                    v.get("node_ink"))
        layer[..., 3:4] *= body_a
        rgb, a = over(rgb, a, layer)
    rgb, a = over(rgb, a, tp)
    rng = np.random.default_rng(7)
    tri = (rng.random(rgb.shape) - rng.random(rgb.shape))  # triangular, +-1 LSB
    rgb8 = np.clip(np.round(rgb * 255 + tri), 0, 255)
    a8 = np.clip(np.round(a * 255), 0, 255)
    img = Image.fromarray(np.concatenate([rgb8, a8], axis=-1).astype(np.uint8))
    img.save(OUT / f"{name}.png")
    if kind != "mac":
        return img
    # a full single-file SVG master too (background as SVG gradients, no dither)
    corners = "".join(
        f'<radialGradient id="c{i}" gradientUnits="userSpaceOnUse" cx="{cx}" cy="{cy}" r="{r}">'
        f'<stop offset="0" stop-color="{h}" stop-opacity="{op}"/><stop offset="1" stop-color="{h}" stop-opacity="0"/>'
        f"</radialGradient>" for i, (cx, cy, r, h, op) in enumerate(v["corners"]))
    top, bottom, (dx, dy) = v["bg"]
    master = top_svg.replace(
        "<defs>",
        f'<defs><linearGradient id="bg" x1="0" y1="0" x2="{dx}" y2="{dy}"><stop offset="0" stop-color="{top}"/>'
        f'<stop offset="1" stop-color="{bottom}"/></linearGradient>{corners}'
        f'<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="12" '
        f'flood-color="#000" flood-opacity="{v["shadow"]}"/></filter>', 1).replace(
        "</defs>",
        f'</defs><path d="{SQ}" fill="url(#bg)" filter="url(#sh)"/><g clip-path="url(#body)">'
        + "".join(f'<rect width="{C}" height="{C}" fill="url(#c{i})"/>' for i in range(len(v["corners"])))
        + "</g>", 1)
    if placed:  # the raster logo, referenced beside this file
        ox, oy, n = placed
        master = master.replace('<g clip-path="url(#body)"><g transform=',
                                f'<image href="original-glyph.png" x="{ox}" y="{oy}" width="{n}" height="{n}"/>'
                                '<g clip-path="url(#body)"><g transform=', 1)
    if v.get("glyph") == "open":  # the keyed glyph has no SVG form: the PNG is the source
        return img
    (OUT / f"{name}.svg").write_text(master)
    return img


SHIP = "dark-original"  # the variant that goes into the app


def install(out):
    """Write the shipped variant's renders into the app (see the table above)."""
    repo = Path(__file__).resolve().parents[3]
    work = Path(tempfile.mkdtemp())
    im = {k: Image.open(out / f"{SHIP}{k}.png").convert("RGBA") for k in ("", "-web", "-bleed", "-maskable")}

    def sz(img, n):
        return img if img.size[0] == n else img.resize((n, n), Image.LANCZOS, reducing_gap=3.0)

    icons = repo / "native/src-tauri/icons"
    for name, n in (("icon.png", 1024), ("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256)):
        sz(im[""], n).save(icons / name, optimize=True)
    iconset = work / "icon.iconset"
    iconset.mkdir()
    for n in (16, 32, 128, 256, 512):
        sz(im[""], n).save(iconset / f"icon_{n}x{n}.png")
        sz(im[""], 2 * n).save(iconset / f"icon_{n}x{n}@2x.png")
    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(icons / "icon.icns")], check=True)
    ico = []
    for n in (256, 128, 64, 48, 32, 16):
        sz(im["-web"], n).save(work / f"{n}.png")
        ico.append(str(work / f"{n}.png"))
    subprocess.run(["magick", *ico, str(icons / "icon.ico")], check=True)
    pub = repo / "frontend/public/icons"
    sz(im["-web"], 192).save(pub / "icon-192.png", optimize=True)
    sz(im["-web"], 512).save(pub / "icon-512.png", optimize=True)
    sz(im["-bleed"], 180).convert("RGB").save(pub / "apple-touch-icon.png", optimize=True)
    sz(im["-maskable"], 512).convert("RGB").save(pub / "maskable-512.png", optimize=True)
    print("installed into", icons, "and", pub)


INSTALL = OUT.name == "--install"
if INSTALL:
    OUT = Path(sys.argv[2])
    ONLY = set()
for name, v in VARIANTS.items():
    if ONLY and name not in ONLY:
        continue
    build(name, v)
    print("built", name)
for kind in ("web", "bleed", "maskable"):
    if not ONLY or SHIP in ONLY:
        build(f"{SHIP}-{kind}", VARIANTS[SHIP], kind)
        print("built", f"{SHIP}-{kind}")
if INSTALL:
    install(OUT)
