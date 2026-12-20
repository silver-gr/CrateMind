#!/usr/bin/env python3
"""Turn the owner's 1.2 icon tiles (2048 px, transparent outside the tile) into the app's icon files.

    python3 install_icons.py <out dir>             # renders only, for a look
    python3 install_icons.py --install <out dir>   # also writes the app's icon files

The same files and framings as media-assets/new-icon-Dec-v1.0/icons/icon_build.py:
  mac       824 px tile on Apple's 1024 grid, drop shadow  -> icon.icns, icon.png, 32x32, 128x128(@2x)
  web       992 px tile, no shadow                         -> icon.ico (16-256), icon-192, icon-512 (the favicon)
  bleed     the tile enlarged until its corners are gone   -> apple-touch-icon.png (iOS rounds it)
  maskable  bleed at 85 %, edges carried outwards          -> maskable-512.png
  tile      the tile alone, no margin                      -> alert-icon.icns (the quit question)
After --install, bump the icons' ?v= in frontend/index.html and frontend/public/manifest.webmanifest.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
TILES = {"dark": "Gemini_Generated_Image_990980617e9eb1bf.png", "light": "Gemini_Generated_Image_9dc62ecae2e244a1.png"}
SHIP = "dark"  # the tile that goes into the app
SHADOW = {"dark": 0.45, "light": 0.28}  # icon_build.py's values
EMBLEM = "Gemini_Generated_Image_d89a69361aff4c95.png"  # the drawing alone, transparent round it
C = 1024


def cut(path):
    """A picture cut to its own edge."""
    im = Image.open(path).convert("RGBA")
    return im.crop(im.getchannel("A").point(lambda a: 255 if a > 127 else 0).getbbox())


def tone(im, colour=1.0, contrast=1.0, brightness=1.0):
    rgb = im.convert("RGB")
    for kind, k in ((ImageEnhance.Brightness, brightness), (ImageEnhance.Color, colour), (ImageEnhance.Contrast, contrast)):
        rgb = kind(rgb).enhance(k)
    return Image.merge("RGBA", (*rgb.split(), im.getchannel("A")))


def tile(name):
    """The tile cut to its own edge, as a square.

    The dark tile is made stronger for the Dock (the owner, 2026-12-20: "icon not looking good at 64x64"): as drawn, the
    emblem covers 80 % of a mid-grey navy tile and its thin neon lines fade when the icon is small. Here the tile is
    darkened to half, and the emblem is laid over it again at 90 % of the tile with more colour and contrast (it covers
    the drawn one). The light tile is as drawn.
    """
    im = cut(HERE / TILES[name])
    side = max(im.size)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.paste(im, ((side - im.size[0]) // 2, (side - im.size[1]) // 2))
    if name == "dark":
        sq = tone(sq, brightness=0.5)
        emblem = cut(HERE / EMBLEM)
        w = round(side * 0.9)
        emblem = tone(emblem.resize((w, round(w * emblem.size[1] / emblem.size[0])), Image.LANCZOS), colour=1.6, contrast=1.25)
        sq.alpha_composite(emblem, ((side - emblem.size[0]) // 2, (side - emblem.size[1]) // 2 + round(side * 0.002)))
    return sq


def fit(im, n):
    return im if im.size[0] == n else im.resize((n, n), Image.LANCZOS, reducing_gap=3.0)


def renders(name):
    t = tile(name)
    mac = Image.new("RGBA", (C, C), (0, 0, 0, 0))
    body = fit(t, 824)
    shadow = Image.new("RGBA", (C, C), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, round(255 * SHADOW[name])), (100, 110), body.getchannel("A"))
    mac = Image.alpha_composite(mac, shadow.filter(ImageFilter.GaussianBlur(12)))
    mac.alpha_composite(body, (100, 100))
    web = Image.new("RGBA", (C, C), (0, 0, 0, 0))
    web.alpha_composite(fit(t, 992), (16, 16))
    # The corner of a 22.5 % squircle reaches 6.6 % in from the square's corner; 7.5 % a side leaves the rim out too.
    inset = round(t.size[0] * 0.075)
    bleed = fit(t.crop((inset, inset, t.size[0] - inset, t.size[0] - inset)), C).convert("RGB")
    return {"": mac, "-web": web, "-bleed": bleed, "-tile": fit(t, C)}


def maskable(bleed_png, out_png):
    subprocess.run(["magick", str(bleed_png), "-virtual-pixel", "edge", "-distort", "SRT", "0.85", str(out_png)], check=True)


def icns(im, path, sizes):
    work = Path(tempfile.mkdtemp()) / "icon.iconset"
    work.mkdir()
    for n in sizes:
        fit(im, n).save(work / f"icon_{n}x{n}.png")
        fit(im, 2 * n).save(work / f"icon_{n}x{n}@2x.png")
    subprocess.run(["iconutil", "-c", "icns", str(work), "-o", str(path)], check=True)


def install(im):
    icons = REPO / "native/src-tauri/icons"
    for name, n in (("icon.png", 1024), ("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256)):
        fit(im[""], n).save(icons / name, optimize=True)
    icns(im[""], icons / "icon.icns", (16, 32, 128, 256, 512))
    icns(im["-tile"], icons / "alert-icon.icns", (16, 32, 128, 256))
    work = Path(tempfile.mkdtemp())
    ico = []
    for n in (256, 128, 64, 48, 32, 16):
        fit(im["-web"], n).save(work / f"{n}.png")
        ico.append(str(work / f"{n}.png"))
    subprocess.run(["magick", *ico, str(icons / "icon.ico")], check=True)
    pub = REPO / "frontend/public/icons"
    fit(im["-web"], 192).save(pub / "icon-192.png", optimize=True)
    fit(im["-web"], 512).save(pub / "icon-512.png", optimize=True)
    fit(im["-bleed"], 180).convert("RGB").save(pub / "apple-touch-icon.png", optimize=True)
    fit(im["-maskable"], 512).convert("RGB").save(pub / "maskable-512.png", optimize=True)
    print("installed into", icons, "and", pub)


args = sys.argv[1:]
do_install = args[:1] == ["--install"]
out = Path(args[-1])
out.mkdir(parents=True, exist_ok=True)
shipped = None
for name in TILES:
    im = renders(name)
    for kind, img in im.items():
        img.save(out / f"{name}{kind}.png")
    maskable(out / f"{name}-bleed.png", out / f"{name}-maskable.png")
    im["-maskable"] = Image.open(out / f"{name}-maskable.png")
    if name == SHIP:
        shipped = im
    print("built", name)
if do_install:
    install(shipped)
