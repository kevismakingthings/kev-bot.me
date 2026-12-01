#!/usr/bin/env python3
"""
Make web-ready copies of your photos for kev-bot.me.

You usually don't need to run this yourself: tools/build.py runs it for every
photo you use in site.toml. Run it directly to make copies of a whole folder:

    python3 tools/optimize-images.py ~/Pictures/kev-bot-originals

For every photo in that folder it writes, into assets/img/:
  - NAME.jpg           the main copy (longest side 1800px by default)
  - NAME.480w.jpg ...  smaller copies, so phones can load a lighter file
and records them in assets/img/sizes.json (the site reads this to pick a size).

Your originals are never changed. The copies are:
  - resized, saved as JPEG at quality 80
  - turned the right way up (camera rotation applied)
  - converted to standard web colors (sRGB)
  - stripped of hidden metadata: camera info, dates and GPS location

Options:
  --long 2400     longest side of the main copy, in pixels (default 1800).
                  Use a bigger number for photos shown large, like the about cover.
                  The photo remembers this: later runs on the whole folder keep it.
  --quality 85    JPEG quality 1-95 (default 80)
  --force         redo photos even if their copies are already up to date
  You can pass single files instead of a folder, e.g. to give one photo --long 2400.

Needs the Pillow library:
  Ubuntu:  sudo apt install python3-pil     (or: python3 -m pip install --user pillow)
  Mac:     python3 -m pip install --user pillow
iPhone HEIC photos also need:  python3 -m pip install --user pillow-heif
"""
import argparse
import io
import json
import re
import sys
from pathlib import Path

try:
    from PIL import Image, ImageCms, ImageOps
except ImportError:
    sys.exit("This script needs the Pillow library.\n"
             "  Ubuntu: sudo apt install python3-pil   (or: python3 -m pip install --user pillow)\n"
             "  Mac:    python3 -m pip install --user pillow")

try:  # iPhone .heic support, if installed
    from pillow_heif import register_heif_opener
    register_heif_opener()
    HEIC = True
except ImportError:
    HEIC = False

PHOTO_TYPES = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp", ".heic", ".heif"}
DEFAULT_LONG = 1800                         # longest side of the main copy, unless --long says otherwise
VARIANT_WIDTHS = [480, 960, 1440]          # smaller copies (only those smaller than the main copy)
OUT_DIR = Path(__file__).resolve().parent.parent / "assets" / "img"
MANIFEST = OUT_DIR / "sizes.json"


def web_name(path):
    """'IMG 2041 (1).JPG' -> 'img-2041-1.jpg'"""
    stem = re.sub(r"[^a-z0-9]+", "-", path.stem.lower()).strip("-") or "photo"
    return stem + ".jpg"


def to_srgb(im):
    """Convert to standard web colors using the photo's embedded color profile, if any."""
    icc = im.info.get("icc_profile")
    if icc:
        try:
            src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            im = ImageCms.profileToProfile(im, src, ImageCms.createProfile("sRGB"), outputMode="RGB")
        except Exception:
            pass
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        bg = Image.new("RGB", im.size, (255, 255, 255))   # transparent areas become white
        bg.paste(im, mask=im.getchannel("A"))
        im = bg
    elif im.mode != "RGB":
        im = im.convert("RGB")
    return im


def save_jpeg(im, path, quality):
    # no exif / icc arguments: nothing from the original file is carried over
    im.save(path, "JPEG", quality=quality, optimize=True, progressive=True)


def process(src, long_edge, quality, manifest):
    name = web_name(src)
    stem = name[:-4]
    with Image.open(src) as opened:
        im = ImageOps.exif_transpose(opened)      # apply the camera's rotation
        im = to_srgb(im)
    scale = min(1.0, long_edge / max(im.size))
    main = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS) if scale < 1 else im
    mw, mh = main.size

    # remove copies from an earlier run of this photo (only the ones we made)
    old = manifest.get(name, {})
    for w in old.get("sizes", []):
        (OUT_DIR / f"{stem}.{w}w.jpg").unlink(missing_ok=True)

    save_jpeg(main, OUT_DIR / name, quality)
    sizes = []
    for w in VARIANT_WIDTHS:
        if w < mw * 0.9:
            h = round(mh * w / mw)
            save_jpeg(main.resize((w, h), Image.LANCZOS), OUT_DIR / f"{stem}.{w}w.jpg", quality)
            sizes.append(w)
    manifest[name] = {"w": mw, "h": mh, "sizes": sizes, "long": long_edge}
    total = sum((OUT_DIR / f).stat().st_size for f in [name] + [f"{stem}.{w}w.jpg" for w in sizes])
    print(f"  {src.name:<36} -> {name}  ({mw}x{mh}, +{len(sizes)} smaller copies, {total / 1024:.0f} KB total)")
    return name


def main():
    ap = argparse.ArgumentParser(description="Make web-ready copies of photos for kev-bot.me (see the top of this file).")
    ap.add_argument("sources", nargs="+", type=Path, help="a folder of originals, or individual photo files")
    ap.add_argument("--long", type=int, default=None,
                    help="longest side of the main copy in px (default 1800; once set, a photo keeps its size on later runs)")
    ap.add_argument("--quality", type=int, default=80, help="JPEG quality 1-95 (default 80)")
    ap.add_argument("--force", action="store_true", help="redo photos even if their copies are up to date")
    args = ap.parse_args()

    files = []
    for s in args.sources:
        s = s.expanduser()
        if s.is_dir():
            if s.resolve() == OUT_DIR.resolve():
                sys.exit("Point this at the folder with your ORIGINALS, not at assets/img.")
            files += sorted(p for p in s.iterdir() if p.suffix.lower() in PHOTO_TYPES)
        elif s.is_file():
            files.append(s)
        else:
            sys.exit(f"Not found: {s}")
    if not files:
        sys.exit("No photos found (looking for .jpg .jpeg .png .webp .tif .heic).")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    done, skipped, failed = [], 0, []
    print(f"Writing web copies to {OUT_DIR}")
    for f in files:
        out = OUT_DIR / web_name(f)
        if f.suffix.lower() in (".heic", ".heif") and not HEIC:
            failed.append((f.name, "HEIC needs: python3 -m pip install --user pillow-heif"))
            continue
        entry = manifest.get(web_name(f), {})
        # each photo keeps the size it was last made at, unless --long is given
        long_edge = args.long or entry.get("long", DEFAULT_LONG)
        same_size = entry.get("long", DEFAULT_LONG) == long_edge
        if not args.force and same_size and out.exists() and entry and out.stat().st_mtime >= f.stat().st_mtime:
            skipped += 1
            continue
        try:
            done.append(process(f, long_edge, max(1, min(95, args.quality)), manifest))
        except Exception as e:
            failed.append((f.name, str(e)))
    MANIFEST.write_text(json.dumps(dict(sorted(manifest.items())), indent=1) + "\n")

    print(f"\nDone: {len(done)} photo(s) written, {skipped} already up to date.")
    for name, why in failed:
        print(f"  Skipped {name}: {why}")
    if done:
        print("\nUse them in site.toml by name, then run  python3 tools/build.py, for example:")
        for name in done[:5]:
            print(f'  {{ photo = "{name}", alt = "Describe the photo" }},')
        if len(done) > 5:
            print("  ...")


if __name__ == "__main__":
    main()
