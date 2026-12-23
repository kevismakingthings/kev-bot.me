#!/usr/bin/env python3
"""
Build kev-bot.me from site.toml: the one file with all of the site's text,
photos and settings.

    python3 tools/build.py              apply site.toml to the site
    python3 tools/build.py --preview    apply it, show the site at http://localhost:8000,
                                        and apply it again every time you save site.toml
                                        or add a photo (Ctrl+C to stop)
    python3 tools/build.py --check      only check whether the site matches site.toml

What it writes:
  - index.html, 404.html, _redirects, robots.txt, sitemap.xml, and one folder per page (about/, shots/, ...)
  - shots/gallery.html: what kev-bot.me/shots/<gallery> shows (the photos page, kept out of search)
  - web copies of the photos you use, made from your originals folder: resized,
    turned upright, converted to web colors, camera and location data removed
    (the same as tools/optimize-images.py). Phones automatically get smaller copies.

A photo that isn't in your originals folder (or assets/img) yet shows as a gray
placeholder box labeled with its file name, so you can lay a page out first.

The files it writes say so at the top. Don't edit them by hand: change site.toml
and run this again. If one was edited by hand anyway, it's left alone (with a
warning) until you run with --force.

Needs Python 3.8+. Python 3.11+ reads site.toml out of the box; older versions need:
    python3 -m pip install --user tomli
Making photo copies needs Pillow (see the top of tools/optimize-images.py).
"""
import argparse
import hashlib
import html
import importlib.util
import json
import re
import shutil
import sys
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "site.toml"
IMG_DIR = ROOT / "assets" / "img"
IMG_URL = "/assets/img/"
MANIFEST = IMG_DIR / "sizes.json"
OPTIMIZER = ROOT / "tools" / "optimize-images.py"

PHOTO_TYPES = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp", ".heic", ".heif"}
GRAPHIC_TYPES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico"}
DEFAULT_LONG, COVER_LONG = 1800, 2400       # longest side of a photo's main web copy
# Private photo galleries live at kev-bot.me/shots/<slug> (assets/gallery.js, the tracker API and
# netlify/edge-functions/gallery-og.ts all use this address). Each one shows GALLERY_FILE: the photos
# page with the gallery popped out on top, kept out of search results.
GALLERY_DIR = "shots"
GALLERY_FILE = f"/{GALLERY_DIR}/gallery.html"
RESERVED = {"assets", "tools", "originals", "node_modules", "track", "cloudflare"}   # can't be page ids

# Each file this writes carries this stamp; its code is a fingerprint of the
# file, so a later run can tell whether someone edited the file by hand.
STAMP = "[kb-build {}]"
BLANK = STAMP.format("-" * 12)
STAMP_RE = re.compile(r"\[kb-build ([0-9a-f]{12}|-{12})\]")
NOTICE = "This file is made by tools/build.py from site.toml. Edit site.toml instead: changes made here get replaced. " + BLANK


class BuildError(Exception):
    pass


# ---------------------------------------------------------------- messages
class Notes:
    def __init__(self):
        self.errors, self.warnings, self.waiting, self.done = [], [], [], []

    def error(self, msg):
        self.errors.append(msg)

    def warn(self, msg):
        if msg not in self.warnings:
            self.warnings.append(msg)


KINDS = {
    "text": ("text in quotes", '"hello"'),
    "int": ("a whole number", "1800"),
    "number": ("a number", "0.3"),
    "bool": ("true or false", "true"),
    "texts": ("a list of texts", '[".", "?"]'),
    "list": ("a list", "[ ... ]"),
    "table": ("a group of settings", "{ ... }"),
}


class Section:
    """One [section] of site.toml: typed reads with defaults, and a warning for unknown (misspelled) keys."""

    def __init__(self, data, where, notes):
        self.d = data if isinstance(data, dict) else {}
        self.where, self.notes, self.used = where, notes, set()

    def get(self, key, default=None, kind="text", required=False):
        self.used.add(key)
        if key not in self.d:
            if required:
                self.notes.error(f'{self.where}: "{key}" is missing.')
            return default
        v = self.d[key]
        ok = {
            "text": isinstance(v, str),
            "int": isinstance(v, int) and not isinstance(v, bool),
            "number": isinstance(v, (int, float)) and not isinstance(v, bool),
            "bool": isinstance(v, bool),
            "texts": isinstance(v, list) and all(isinstance(x, str) for x in v),
            "list": isinstance(v, list),
            "table": isinstance(v, dict),
        }[kind]
        if ok and kind in ("int", "number") and v < 0:
            self.notes.error(f'{self.where}: "{key}" can\'t be negative.')
            return default
        if not ok:
            words, example = KINDS[kind]
            self.notes.error(f'{self.where}: "{key}" should be {words}, like  {key} = {example}')
            return default
        return v

    def finish(self):
        for k in self.d:
            if k not in self.used:
                self.notes.warn(f'{self.where}: "{k}" isn\'t a setting the site knows (a typo?), so it was ignored.')


# ---------------------------------------------------------------- text -> HTML
def esc(s):
    """Escape for HTML text and double-quoted attributes (apostrophes stay as they are)."""
    return html.escape(str(s), quote=False).replace('"', "&quot;")


LINK_RE = re.compile(r"\[([^\]\n]+)\]\(([^)\s]+)\)")
BOLD_RE = re.compile(r"\*\*(?=\S)(.+?)(?<=\S)\*\*", re.S)
ITALIC_RE = re.compile(r"(?<![*\w])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![*\w])", re.S)


# a right arrow drawn in pixels (matches the pixel font); screen readers hear "to"
PIXEL_ARROW_ONLY = ('<svg class="px-arrow" viewBox="0 0 9 7" aria-hidden="true" focusable="false">'
                    '<path d="M5 0h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1v-3h-5v-1h5z"/></svg>')
PIXEL_ARROW = PIXEL_ARROW_ONLY + '<span class="sr-only">to</span>'


def pixel_arrows(s):
    """Turn "->" (already escaped as -&gt;) into drawn arrows."""
    return re.sub(r"\s*-&gt;\s*", " " + PIXEL_ARROW + " ", s)


def inline(text):
    """Escape text for HTML; **bold**, *italic*, [text](link) and line breaks work."""
    def link(m):
        label, url = m.group(1), html.unescape(m.group(2))
        if not re.match(r"(https?:|mailto:|/|#)", url):
            return m.group(0)              # not a link we trust; leave the text as typed
        ext = ' target="_blank" rel="noopener"' if url.startswith("http") else ""
        return f'<a href="{esc(url)}"{ext}>{label}</a>'

    s = esc(text.strip())
    s = LINK_RE.sub(link, s)
    s = BOLD_RE.sub(r"<strong>\1</strong>", s)
    s = ITALIC_RE.sub(r"<em>\1</em>", s)
    return re.sub(r"[ \t]*\n[ \t]*", "<br>", s)


def paragraphs(text, pad):
    """A blank line starts a new paragraph."""
    parts = [p for p in re.split(r"\n[ \t]*\n", text.replace("\r\n", "\n")) if p.strip()]
    return "\n".join(f"{pad}<p>{inline(p)}</p>" for p in parts)


def highlighted(text):
    """Escape text, but keep <b>...</b> (used to highlight BIOS words)."""
    s = esc(text)
    return s.replace("&lt;b&gt;", "<b>").replace("&lt;/b&gt;", "</b>")


def mailto(email, subject=""):
    q = "?subject=" + urllib.parse.quote(subject) if subject else ""
    return esc(f"mailto:{email}{q}")


# ---------------------------------------------------------------- icons
# Built-in 16x16 icons, by name. An image file name works too (see site.toml).
ICONS = {
    "computer": '<rect x="1.5" y="1.5" width="13" height="10" rx="1.5" fill="#e6edf8" stroke="#0a246a"/><rect x="3.5" y="3.5" width="9" height="6" fill="#2f7be6"/><rect x="5.5" y="5.5" width="1.5" height="1.5" fill="#fff"/><rect x="9" y="5.5" width="1.5" height="1.5" fill="#fff"/><rect x="5" y="12" width="6" height="2.5" fill="#8aa1c4" stroke="#0a246a" stroke-width=".8"/>',
    "document": '<path d="M3 1.5h7l3 3v10H3z" fill="#fff" stroke="#4a5f86"/><path d="M10 1.5v3h3" fill="#dfe6f2" stroke="#4a5f86"/><path d="M5 7.5h6M5 9.5h6M5 11.5h4" stroke="#3a6fd8"/>',
    "music": '<path d="M5.6 12.2V3.6L13 2v8.4" fill="none" stroke="#14306f" stroke-width="1.6"/><ellipse cx="3.9" cy="12.3" rx="2.3" ry="1.8" fill="#ffd23f" stroke="#14306f"/><ellipse cx="11.3" cy="10.6" rx="2.3" ry="1.8" fill="#ffd23f" stroke="#14306f"/>',
    "camera": '<rect x="1.5" y="4.5" width="13" height="9" rx="1.5" fill="#dfe3ea" stroke="#22314f"/><rect x="5" y="2.5" width="5" height="2.5" fill="#22314f"/><circle cx="8" cy="9" r="2.7" fill="#4a90e2" stroke="#22314f"/><circle cx="12.3" cy="6.6" r=".8" fill="#e24a4a"/>',
    "wheel": '<circle cx="8" cy="8" r="6.5" fill="#ffd23f" stroke="#6b4e00"/><circle cx="8" cy="8" r="2.5" fill="#fff" stroke="#6b4e00"/><circle cx="8" cy="8" r=".9" fill="#6b4e00"/>',
    "bulb": '<path d="M8 1.5a4.5 4.5 0 0 0-2.6 8.2c.5.4.8 1 .8 1.6v.7h3.6v-.7c0-.6.3-1.2.8-1.6A4.5 4.5 0 0 0 8 1.5z" fill="#fff36b" stroke="#6b5800"/><path d="M6.2 13.4h3.6M6.7 14.9h2.6" stroke="#4d5873" stroke-width="1.2"/>',
    "folder": '<path d="M1.5 3.5h4.3l1.4 1.5h7.3v8.5h-13z" fill="#e9be4c" stroke="#8a6410"/><path d="M1.5 6.5h13v7h-13z" fill="#ffd96b" stroke="#8a6410"/>',
    "star": '<path d="M8 1.3l2 4.2 4.6.6-3.4 3.2.9 4.6L8 11.7l-4.1 2.2.9-4.6L1.4 6.1 6 5.5z" fill="#ffd23f" stroke="#7a5a00" stroke-linejoin="round"/>',
    "heart": '<path d="M8 14S1.5 9.8 1.5 5.6A3.3 3.3 0 0 1 8 4.3a3.3 3.3 0 0 1 6.5 1.3C14.5 9.8 8 14 8 14z" fill="#ff6b8b" stroke="#8a1030" stroke-linejoin="round"/>',
}


# ---------------------------------------------------------------- images
def web_name(name):
    """'IMG 2041 (1).JPG' -> 'img-2041-1.jpg' (same rule as tools/optimize-images.py)"""
    stem = re.sub(r"[^a-z0-9]+", "-", Path(name).stem.lower()).strip("-") or "photo"
    return stem + ".jpg"


def safe_name(name):
    """Graphics keep their name when it's already safe in a web address."""
    if re.fullmatch(r"[A-Za-z0-9._-]+", name):
        return name
    p = Path(name)
    return (re.sub(r"[^a-z0-9]+", "-", p.stem.lower()).strip("-") or "image") + p.suffix.lower()


def image_size(path):
    """(width, height) read from the file's header, or None. PNG, GIF, JPEG, WebP and SVG."""
    try:
        with open(path, "rb") as f:
            head = f.read(64)
            if str(path).lower().endswith(".svg"):   # its width and height, or its viewBox
                text = (head + f.read(4000)).decode("utf-8", "replace")
                tag = re.search(r"<svg\b[^>]*>", text, re.S)
                if not tag:
                    return None
                num = lambda k: re.search(rf'\b{k}\s*=\s*"\s*([\d.]+)(?:px)?\s*"', tag.group(0))
                w, h = num("width"), num("height")
                if w and h:
                    return round(float(w.group(1))), round(float(h.group(1)))
                vb = re.search(r'viewBox\s*=\s*"\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)', tag.group(0))
                return (round(float(vb.group(1))), round(float(vb.group(2)))) if vb else None
            if head[:8] == b"\x89PNG\r\n\x1a\n":
                return int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")
            if head[:6] in (b"GIF87a", b"GIF89a"):
                return int.from_bytes(head[6:8], "little"), int.from_bytes(head[8:10], "little")
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                kind = head[12:16]
                if kind == b"VP8X":
                    return 1 + int.from_bytes(head[24:27], "little"), 1 + int.from_bytes(head[27:30], "little")
                if kind == b"VP8 ":
                    return int.from_bytes(head[26:28], "little") & 0x3FFF, int.from_bytes(head[28:30], "little") & 0x3FFF
                if kind == b"VP8L":
                    b = int.from_bytes(head[21:25], "little")
                    return (b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1
            if head[:2] == b"\xff\xd8":
                f.seek(2)
                while True:
                    m = f.read(2)
                    if len(m) < 2 or m[0] != 0xFF:
                        return None
                    if m[1] in (0xD8, 0x01) or 0xD0 <= m[1] <= 0xD7:
                        continue
                    seg = int.from_bytes(f.read(2), "big")
                    if m[1] in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                        d = f.read(5)
                        return int.from_bytes(d[3:5], "big"), int.from_bytes(d[1:3], "big")
                    f.seek(seg - 2, 1)
    except OSError:
        pass
    return None


class Image:
    def __init__(self, url, w=None, h=None):
        self.url, self.w, self.h = url, w, h


class Images:
    """Finds the photos and graphics site.toml names, and makes web copies of originals."""

    def __init__(self, folder, notes, check):
        self.notes, self.check = notes, check
        self.folder = None
        self.by_name, self.by_web = {}, {}
        if folder:
            p = Path(folder).expanduser()
            self.folder = p if p.is_absolute() else ROOT / p
            if self.folder.is_dir():
                for f in sorted(self.folder.rglob("*")):
                    if f.is_file() and not f.name.startswith(".") and f.suffix.lower() in PHOTO_TYPES | GRAPHIC_TYPES:
                        self.by_name.setdefault(f.name.lower(), f)
                        self.by_web.setdefault(web_name(f.name), f)
        try:
            self.manifest = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}
        except ValueError:
            self.manifest = {}
        self.manifest_changed = False
        self.stale = []          # --check: copies that would be (re)made
        self._optimizer = None

    def original(self, ref):
        if self.folder and self.folder.is_dir():
            exact = self.folder / ref
            if exact.is_file():
                return exact
        name = Path(ref).name
        return self.by_name.get(name.lower()) or self.by_web.get(web_name(name))

    def optimizer(self):
        if self._optimizer is None:
            spec = importlib.util.spec_from_file_location("kb_optimize_images", OPTIMIZER)
            mod = importlib.util.module_from_spec(spec)
            try:
                spec.loader.exec_module(mod)
            except SystemExit as e:       # it exits with instructions when Pillow is missing
                raise BuildError(f"Making web copies of photos needs the Pillow library.\n{e}")
            self._optimizer = mod
        return self._optimizer

    quiet = False                         # True while reading a hidden page: no photo work, no notes

    def photo(self, ref, where, long_edge=DEFAULT_LONG):
        """A photo for a box on the page: an Image, or None (shown as a placeholder)."""
        ref = (ref or "").strip()
        if not ref or self.quiet:
            return None
        src = self.original(ref)
        if src:
            name = web_name(src.name)
            out, entry = IMG_DIR / name, self.manifest.get(name)
            fresh = entry and out.exists() and out.stat().st_mtime >= src.stat().st_mtime
            if not fresh:
                if self.check:
                    self.stale.append(f"web copy of {src.name}")
                else:
                    long_edge = (entry or {}).get("long", long_edge)
                    try:
                        mod = self.optimizer()
                    except BuildError as e:          # no Pillow: build the rest, this photo waits
                        self.notes.warn(f"{e}\n    Until it's installed, new photos show as placeholder boxes.")
                        self.notes.waiting.append(f"{ref}  ({where}; needs Pillow)")
                        return None
                    if src.suffix.lower() in (".heic", ".heif") and not mod.HEIC:
                        self.notes.warn(f"{where}: {src.name} is an iPhone HEIC photo, which needs:  python3 -m pip install --user pillow-heif")
                        return None
                    try:
                        IMG_DIR.mkdir(parents=True, exist_ok=True)
                        mod.process(src, long_edge, 80, self.manifest)
                    except Exception as e:  # a damaged or unreadable file
                        self.notes.warn(f"{where}: couldn't make a web copy of {src.name} ({e}).")
                        return None
                    self.manifest_changed = True
                    self.notes.done.append(f"made web copies of {src.name}")
            info = self.manifest.get(name) or {}
            return Image(IMG_URL + name, info.get("w"), info.get("h"))
        # already a web copy in assets/img (made earlier, or put there directly)
        for name in (web_name(Path(ref).name), Path(ref).name):
            if (IMG_DIR / name).is_file():
                info = self.manifest.get(name) or {}
                size = (info.get("w"), info.get("h")) if info else (image_size(IMG_DIR / name) or (None, None))
                return Image(IMG_URL + name, *size)
        self.notes.waiting.append(f"{ref}  ({where})")
        return None

    def graphic(self, ref, where, trim=False):
        """A logo, icon or splash image, used as-is (no resizing). An Image, or None."""
        ref = (ref or "").strip()
        if not ref or self.quiet:
            return None
        if ref.startswith("/"):
            path = ROOT / ref.lstrip("/")
            if path.is_file():
                return Image(ref, *(image_size(path) or (None, None)))
        src = self.original(ref)
        if src and src.suffix.lower() in GRAPHIC_TYPES:
            name = safe_name(src.name)
            out = IMG_DIR / name
            if not out.exists() or out.stat().st_mtime < src.stat().st_mtime:
                if self.check:
                    self.stale.append(f"copy of {src.name}")
                else:
                    IMG_DIR.mkdir(parents=True, exist_ok=True)
                    if not (trim and self.trim_copy(src, out)):
                        shutil.copyfile(src, out)
                    self.notes.done.append(f"copied {src.name}")
            return Image(IMG_URL + name, *(image_size(out) or (None, None)))
        for path in (IMG_DIR / ref, IMG_DIR / safe_name(Path(ref).name), ROOT / "assets" / ref):
            if path.is_file():
                return Image("/" + path.relative_to(ROOT).as_posix(), *(image_size(path) or (None, None)))
        self.notes.warn(f'{where}: couldn\'t find the image "{ref}" (looked in your originals folder and assets/img).')
        return None

    @staticmethod
    def trim_copy(src, out):
        """Copy a logo without its empty see-through border (so it isn't oddly spaced). Needs Pillow."""
        try:
            from PIL import Image as PILImage
        except ImportError:
            return False
        try:
            with PILImage.open(src) as im:
                if im.mode not in ("RGBA", "LA", "P", "PA"):
                    return False
                rgba = im.convert("RGBA")
                box = rgba.getchannel("A").getbbox()
                if not box or box == (0, 0) + rgba.size:
                    return False
                rgba.crop(box).save(out, optimize=True)
                return True
        except Exception:
            return False

    def save_manifest(self):
        if self.manifest_changed:
            MANIFEST.write_text(json.dumps(dict(sorted(self.manifest.items())), indent=1) + "\n", encoding="utf-8")


def icon_html(name, cls, images, where):
    if not name:
        return ""
    if name in ICONS:
        return f'<svg class="{cls}" viewBox="0 0 16 16" aria-hidden="true">{ICONS[name]}</svg>'
    if Path(name).suffix.lower() in GRAPHIC_TYPES:
        g = images.graphic(name, where)
        return f'<img class="{cls}" src="{esc(g.url)}" alt="">' if g else ""
    images.notes.warn(f'{where}: there\'s no built-in icon called "{name}". Use one of: {", ".join(ICONS)}, or an image file name.')
    return ""


def photo_box(img, ref, cls, alt, pad="", lazy=True):
    """A photo slot: the photo, or a gray placeholder box labeled with its file name."""
    c = f"ph {cls}".strip()
    if img:
        load = ' loading="lazy"' if lazy else ""
        return f'{pad}<div class="{c}"><img src="{esc(img.url)}" alt="{esc(alt)}"{load}></div>'
    label = (ref or "photo").strip()
    return f'{pad}<div class="{c}" role="img" aria-label="Placeholder for {esc(label)}"><span>{esc(label)}</span></div>'


# ---------------------------------------------------------------- reading site.toml
def load_config():
    if not CONFIG.exists():
        raise BuildError(f"Can't find {CONFIG.name} (it should be in {ROOT}).")
    try:
        import tomllib
    except ImportError:
        try:
            import tomli as tomllib
        except ImportError:
            raise BuildError("Reading site.toml needs Python 3.11 or newer, or the tomli library:\n"
                             "  python3 -m pip install --user tomli")
    try:
        with open(CONFIG, "rb") as f:
            return tomllib.load(f)
    except tomllib.TOMLDecodeError as e:
        raise BuildError(f"site.toml couldn't be read: {e}\n"
                         "  Common causes: text without \"quotes\" around it, a missing comma between\n"
                         "  list items, or a long text that's missing its closing \"\"\".")
    except UnicodeDecodeError:
        raise BuildError("site.toml isn't saved as UTF-8 text. Save it as UTF-8 in your editor.")


ID_RE = re.compile(r"[a-z0-9][a-z0-9-]*")
CSS_UNSAFE = re.compile(r"[<>{};]")
THEME_KEYS = ["frame", "frame_edge", "frame_inner", "titlebar", "title_shadow", "select", "face", "ink",
              "link", "font_ui", "font_title", "font_pixel", "font_dial", "font_bios", "font_intro"]
PAGE_TYPES = ("essay", "article", "photos", "message")
OTHER_LAYOUT_KEYS = {"cover", "cover_alt", "heading", "text", "sections", "logo", "logo_alt", "reel", "reel_speed",
                     "intro_photo", "intro_photo_alt", "intro_heading", "intro_text", "intro_outline", "services_heading",
                     "services", "ask", "ask_subject", "cta_heading", "cta_phone", "cta_email", "cta_button", "cta_subject", "message",
                     "about_tab", "hero_title", "hero_ticker", "hero_info", "portfolio_label", "portfolio_url", "instagram_label", "instagram_url", "book_label", "more_photos_label", "pricing_heading", "pricing_intro", "pricing", "pricing_notes",
                     "reviews_heading", "reviews_intro", "reviews", "reviews_link", "reviews_link_label",
                     "inquiry_heading", "inquiry_intro", "inquiry_button", "inquiry_send", "inquiry_thanks",
                     "popup_photos", "popup_count", "popup_size", "popup_size_vary", "popup_spread", "popup_orbit_s",
                     "popup_breathe", "popup_hover_tilt", "bg_style", "bg_gray", "bg_orange", "bg_glow", "bg_grain", "popup_hover_zoom", "popup_glitch_s", "popup_flip_s", "popup_feature_size"}   # (inquiry_button, popup_orbit_s, popup_breathe,
                     # cta_heading, cta_button, hero_info: no longer used)


def read_site(data, images, notes):
    """Everything in site.toml, checked and filled in with defaults."""
    top = Section(data, "site.toml", notes)
    s = {}
    s["site_name"] = top.get("site_name", "kev_bot")
    s["email"] = top.get("email", "", required=True).strip()
    if s["email"] and not re.fullmatch(r"[^@\s\"'<>]+@[^@\s\"'<>]+\.[^@\s\"'<>]+", s["email"]):
        notes.error(f'site.toml: "email" doesn\'t look like an email address: {s["email"]}')
    top.get("originals")      # read earlier, to find the photos

    h = Section(top.get("home", {}, "table"), "[home]", notes)
    s["home"] = {
        "tab_title": h.get("tab_title", "hi, i’m kev_bot"),
        "description": h.get("description", ""),
        "favicon": h.get("favicon", ""),
        "window_title": h.get("window_title", "HOME"),
        "icon": h.get("icon", "computer"),
        "heading": h.get("heading", "hi, i’m kev_bot"),
        "typed_endings": h.get("typed_endings", [".", "?", "...", "!"], "texts") or [""],
        "instagram": [],
    }
    for i, item in enumerate(h.get("instagram", [], "list")):
        where = f"[home] instagram item {i + 1}"
        if not isinstance(item, dict):
            notes.error(f'{where} should look like  {{ label = "music", url = "https://www.instagram.com/...", icon = "music" }}')
            continue
        it = Section(item, where, notes)
        s["home"]["instagram"].append({"label": it.get("label", "", required=True), "url": it.get("url", "", required=True),
                                       "icon": it.get("icon", "")})
        it.finish()
    h.finish()

    se = Section(top.get("seo", {}, "table"), "[seo]", notes)
    url = se.get("url", "").strip().rstrip("/")
    if url and not re.fullmatch(r"https?://[^\s/\"'<>]+", url):
        notes.error(f'[seo]: "url" should be the site\'s address with nothing after it, like "https://kev-bot.me" (it\'s {url}).')
        url = ""
    ref = se.get("share_image", "")
    s["seo"] = {"url": url, "share_image": images.photo(ref, "[seo] share_image") if ref else None,
                "name": se.get("name", "").strip(), "area": se.get("area", "").strip(),
                "analytics": se.get("cloudflare_analytics", "").strip()}
    if s["seo"]["analytics"] and not re.fullmatch(r"[0-9a-fA-F]{32}", s["seo"]["analytics"]):
        notes.error('[seo]: "cloudflare_analytics" should be just the token in the Cloudflare snippet (32 letters and numbers).')
        s["seo"]["analytics"] = ""
    se.finish()

    sp = Section(top.get("splash", {}, "table"), "[splash]", notes)
    s["splash_logo"] = sp.get("logo", "splash-logo.png")
    sp.finish()

    b = Section(top.get("bios", {}, "table"), "[bios]", notes)
    drives = b.get("drives", [["Detecting IDE Primary Master  ...", "KB-HDD 40GB"]], "list")
    if not all(isinstance(d, list) and len(d) == 2 and all(isinstance(x, str) for x in d) for d in drives):
        notes.error('[bios]: each "drives" line should look like  ["Detecting IDE Primary Master  ...", "KB-HDD 40GB"],')
        drives = []
    s["bios"] = {
        "title": b.get("title", "KevBIOS"), "copyright": b.get("copyright", ""), "board": b.get("board", ""),
        "cpu": b.get("cpu", ""), "memoryLabel": b.get("memory_label", "Memory Testing :"),
        "memoryKB": b.get("memory_kb", 524288, "int"), "drives": drives,
        "starting": b.get("starting", ""), "setupLocked": b.get("setup_locked", ""), "biosId": b.get("bios_id", ""),
    }
    s["bios_footer"] = b.get("footer", "Press <b>DEL</b> to run SETUP, <b>ESC</b> to skip")
    s["bios_logo"] = b.get("logo", "").strip("\n")
    b.finish()

    t = Section(top.get("timing", {}, "table"), "[timing]", notes)
    ms = lambda k, d: t.get(k, d, "number")
    s["timing"] = {
        "biosMs": ms("bios_ms", 600), "splashMs": ms("splash_ms", 600), "splashHoldMs": ms("splash_hold_ms", 300),
        "homeEnterMs": ms("home_enter_ms", 500),
        "typing": {"typeMs": ms("typing_type_ms", 170), "eraseMs": ms("typing_erase_ms", 100),
                   "holdMs": ms("typing_hold_ms", 1300), "gapMs": ms("typing_gap_ms", 320)},
    }
    s["win_open"], s["win_close"] = ms("window_open_ms", 640), ms("window_close_ms", 440)
    # every other animation's timing: the script's ones (JS) and the stylesheet's ones (CSS)
    s["timing"].update({
        "springMs": ms("window_spring_ms", 500), "reelEnterMs": ms("reel_enter_ms", 1500),
        "reelBurstMs": ms("reel_burst_ms", 2200), "sectionMs": ms("section_ms", 1100),
        "sectionBlur": ms("section_blur_px", 1.4), "aboutTypeMs": ms("about_type_ms", 2000), "textDecodeMs": ms("text_decode_ms", 650),
        "dialRestMs": ms("dial_rest_ms", 2800), "dialStepMs": ms("dial_step_ms", 340),
        "popup": {"delayMs": ms("popup_delay_ms", 300), "inMs": ms("popup_in_ms", 720),
                  "staggerMs": ms("popup_stagger_ms", 110), "sharpenMs": ms("popup_sharpen_ms", 430),
                  "outMs": ms("popup_out_ms", 340), "glitchMs": ms("popup_glitch_ms", 200),
                  "flipMs": ms("popup_flip_ms", 380)},
    })
    s["anim_css"] = {
        "--tile-in": ms("reel_tile_ms", 600), "--tile-stagger": ms("reel_tile_stagger_ms", 150),
        "--photo-wipe": ms("photo_wipe_ms", 900), "--photo-fade": ms("photo_fade_ms", 900),
        "--section-rise": ms("section_rise_ms", 950),
        "--menu-open": ms("menu_open_ms", 280), "--menu-close": ms("menu_close_ms", 160),
        "--grain-cycle": ms("grain_ms", 640),
        "--viewer-photo": ms("viewer_photo_ms", 300), "--hover": ms("hover_ms", 200),
        "--sticker-in": ms("sticker_in_ms", 750), "--sticker-out": ms("sticker_out_ms", 260),
        "--popup-zoom": ms("popup_zoom_ms", 550),
    }
    t.finish()

    bg = Section(top.get("background", {}, "table"), "[background]", notes)
    s["background"] = {"centerHue": bg.get("center_hue", 24, "number"), "edgeHue": bg.get("edge_hue", 150, "number"),
                       "spin": bg.get("spin", 0.6, "number"), "ringSpeed": bg.get("ring_speed", 0.3, "number"),
                       "rings": bg.get("rings", 2.4, "number")}
    bg.finish()

    th = Section(top.get("theme", {}, "table"), "[theme]", notes)
    s["theme"] = {}
    for k in THEME_KEYS:
        v = th.get(k)
        if v is None:
            continue
        if CSS_UNSAFE.search(v) or not v.strip():
            notes.error(f'[theme]: "{k}" can\'t contain < > {{ }} or ; (it\'s a CSS color, gradient or font list).')
            continue
        s["theme"][k] = v.strip()
    th.finish()

    nf = Section(top.get("not_found", {}, "table"), "[not_found]", notes)
    s["not_found"] = {"tab_title": nf.get("tab_title", f"Page not found – {s['site_name']}"),
                      "window_title": nf.get("window_title", "kev_bot.me"),
                      "message": nf.get("message", "Nothing here… 🙃\nThis page couldn’t be found."),
                      "button": nf.get("button", "OK")}
    nf.finish()

    s["pages"], seen = [], {}
    for i, raw in enumerate(top.get("pages", [], "list")):
        if not isinstance(raw, dict):
            notes.error(f"[[pages]] number {i + 1} should be a [[pages]] block.")
            continue
        pid = raw.get("id") if isinstance(raw.get("id"), str) else f"#{i + 1}"
        sec = Section(raw, f'page "{pid}"', notes)
        hidden = sec.get("hidden", False, "bool")
        images.quiet = hidden                  # still checked for typos, but not built
        try:
            p = read_page(sec, images, notes, s)
        finally:
            images.quiet = False
        if not p:
            continue
        if hidden:
            for name in [p["id"]] + p["old_names"]:
                seen.setdefault(name, p["id"])
            continue
        for name in [p["id"]] + p["old_names"]:
            if name in seen:
                notes.error(f'page "{p["id"]}": the address "{name}" is already used by page "{seen[name]}".')
            seen[name] = p["id"]
        s["pages"].append(p)
    top.finish()
    return s


def read_page(sec, images, notes, site):
    where = sec.where
    pid = sec.get("id", "", required=True)
    if not pid:
        if "id" in sec.d:
            notes.error(f'{where}: "id" (its address) can\'t be empty.')
        return None
    if not ID_RE.fullmatch(pid) or pid in RESERVED:
        notes.error(f'{where}: "id" can only use lowercase letters, numbers and dashes (and can\'t be {", ".join(sorted(RESERVED))}).')
        return None
    label = sec.get("label", pid)
    title = sec.get("title", label)
    p = {"id": pid, "label": label, "title": title,
         "tab_title": sec.get("tab_title", f"{label} – {site['site_name']}"),
         "icon": icon_html(sec.get("icon", "folder"), "title-icon", images, where),
         "old_names": sec.get("old_names", [], "texts"), "type": sec.get("type", "", required=True),
         "description": sec.get("description", "").strip()}
    ref = sec.get("share_image", "")
    p["share_image"] = images.photo(ref, f"{where} share_image") if ref else None
    for old in p["old_names"]:
        if not ID_RE.fullmatch(old) or old in RESERVED:
            notes.error(f'{where}: old name "{old}" can only use lowercase letters, numbers and dashes.')
    sticker = sec.get("sticker", "")              # any page: a GIF or PNG that pops out beside its window
    p["sticker"] = images.graphic(sticker, where) if sticker else None   # used as-is (an animated GIF stays animated)
    p["sticker_alt"] = sec.get("sticker_alt", "")
    p["sticker_size"] = sec.get("sticker_size", 192, "number")
    p["border_text"] = sec.get("border_text", "").strip()   # any page: scrolls around the outside of its window
    kind = p["type"]
    if kind == "essay":
        ref = sec.get("cover", "")
        cover = images.photo(ref, where, COVER_LONG)
        p["cover"] = photo_box(cover, ref or "cover photo", "", sec.get("cover_alt", ""), lazy=False)
        p["first_photo"] = cover
        p["heading"] = sec.get("heading", "")
        p["text"] = sec.get("text", "")
    elif kind == "article":
        p["sections"] = []
        for j, raw in enumerate(sec.get("sections", [], "list")):
            if not isinstance(raw, dict):
                notes.error(f"{where}: section {j + 1} should be a [[pages.sections]] block.")
                continue
            ss = Section(raw, f"{where}, section {j + 1}", notes)
            ref = ss.get("photo", "")
            p["sections"].append({"heading": ss.get("heading", ""), "text": ss.get("text", ""),
                                  "photo": photo_box(images.photo(ref, ss.where), ref, "", ss.get("photo_alt", ""), lazy=True) if ref else ""})
            ss.finish()
    elif kind == "photos":
        logo = sec.get("logo", "")
        p["logo"] = images.graphic(logo, where, trim=True) if logo else None
        p["logo_alt"] = sec.get("logo_alt", title)
        p["reel"] = []
        for j, raw in enumerate(sec.get("reel", [], "list")):
            item = {"photo": raw} if isinstance(raw, str) else raw
            if not isinstance(item, dict):
                notes.error(f'{where}: reel item {j + 1} should look like  {{ photo = "name.jpg", alt = "What\'s in it" }}')
                continue
            it = Section(item, f"{where}, reel photo {j + 1}", notes)
            ref = it.get("photo", "", required=True)
            alt = it.get("alt", "")
            shape = it.get("shape", "auto")
            img = images.photo(ref, it.where)
            if shape not in ("tall", "wide", "auto"):
                notes.error(f'{it.where}: "shape" should be "tall", "wide" or "auto".')
                shape = "auto"
            if shape == "auto":
                shape = "wide" if img and img.w and img.h and img.w > img.h * 1.05 else "tall"
            p["reel"].append(photo_box(img, ref, shape, alt or Path(ref).stem))
            p.setdefault("first_photo", img)
            it.finish()
        p["reel_speed"] = sec.get("reel_speed", 17, "number")
        p["bg"] = read_photos_bg(sec, where, notes)
        # about me: photos that pop up all around the window and slowly circle it. (An older
        # site.toml's intro_photo, if there's no list yet, becomes the first one, always shown.)
        raws = sec.get("popup_photos", None, "list")
        intro_ref, intro_alt = sec.get("intro_photo", ""), sec.get("intro_photo_alt", "")
        if raws is None:
            raws = [{"photo": intro_ref, "alt": intro_alt, "always": True}] if intro_ref else []
        p["popups"] = []
        for j, raw in enumerate(raws):
            item = {"photo": raw} if isinstance(raw, str) else raw
            if not isinstance(item, dict):
                notes.error(f'{where}: pop-up photo {j + 1} should look like  {{ photo = "name.jpg", alt = "What\'s in it" }}')
                continue
            it = Section(item, f"{where}, pop-up photo {j + 1}", notes)
            ref = it.get("photo", "", required=True)
            alt = it.get("alt", "")
            shape = it.get("shape", "auto")
            always = it.get("always", False, "bool")
            feature = it.get("feature", False, "bool")
            img = images.photo(ref, it.where)
            if shape not in ("tall", "wide", "auto"):
                notes.error(f'{it.where}: "shape" should be "tall", "wide" or "auto".')
                shape = "auto"
            if shape == "auto":
                shape = "wide" if img and img.w and img.h and img.w > img.h * 1.05 else "tall"
            box = photo_box(img, ref, shape + (" is-always" if always else "") + (" is-feature" if feature else ""), alt or Path(ref).stem)
            if img and img.w and img.h:              # its own shape: the photo's width to height
                box = box.replace('<div class="ph ', f'<div data-ar="{img.w / img.h:.4f}" class="ph ', 1)
            p["popups"].append(box)
            it.finish()

        def num(k, d, lo, hi):
            return min(hi, max(lo, sec.get(k, d, "number")))
        p["popup_cfg"] = {"count": int(num("popup_count", 0, 0, 999)), "size": num("popup_size", 220, 40, 600),
                          "vary": num("popup_size_vary", 0.3, 0, 0.9), "spread": num("popup_spread", 1, 0, 1),
                          "tilt": num("popup_hover_tilt", 14, 0, 45), "zoom": num("popup_hover_zoom", 1.3, 1, 2),
                          "glitchS": num("popup_glitch_s", 15, 0, 3600), "flipS": num("popup_flip_s", 4, 1, 120),
                          "feature": num("popup_feature_size", 1.3, 0.5, 3)}
        p["intro_heading"] = sec.get("intro_heading", "")
        p["intro_text"] = sec.get("intro_text", "")
        p["intro_outline"] = sec.get("intro_outline", True, "bool")
        p["services_heading"] = sec.get("services_heading", "what I shoot")
        # what you shoot: names on the dial, each with its own big photo behind it
        p["services"] = []
        for j, raw in enumerate(sec.get("services", [], "list")):
            item = {"name": raw} if isinstance(raw, str) else raw
            if not isinstance(item, dict):
                notes.error(f'{where}: service {j + 1} should look like  {{ name = "weddings", photo = "IMG_2041.JPG" }}')
                continue
            sv = Section(item, f"{where}, service {j + 1}", notes)
            name = sv.get("name", "", required=True)
            ref = sv.get("photo", "")
            img = images.photo(ref, sv.where) if ref else None
            mref = sv.get("photo_mobile", "")     # optional: a different photo on phones (and tablets held upright)
            mimg = images.photo(mref, sv.where) if mref else None
            p["services"].append({"name": name, "photo": img, "ref": ref, "mobile": mimg,
                                  "pricing": sv.get("pricing", "").strip()})   # the price card it goes with
            sv.finish()
        p["about_tab"] = sec.get("about_tab", "about me")
        p["hero_title"] = sec.get("hero_title", "shots")
        p["hero_ticker"] = sec.get("hero_ticker", "").strip()
        p["portfolio_label"] = sec.get("portfolio_label", "portfolio").strip()
        p["portfolio_url"] = sec.get("portfolio_url", "").strip()
        p["more_photos_label"] = sec.get("more_photos_label", "More photos here!").strip()
        p["instagram_label"] = sec.get("instagram_label", "instagram").strip()
        p["book_label"] = sec.get("book_label", "Book a shoot").strip()
        p["instagram_url"] = sec.get("instagram_url", "").strip()
        p["reviews_heading"] = sec.get("reviews_heading", "kind words")
        p["reviews_intro"] = sec.get("reviews_intro", "")
        p["reviews_link"] = sec.get("reviews_link", "").strip()
        p["reviews_link_label"] = sec.get("reviews_link_label", "read more on Google").strip()
        if p["reviews_link"] and not re.match(r"https?://", p["reviews_link"]):
            notes.error(f'{where}: reviews_link should be a web address (https://…).')
        # testimonials: reviews from your Google Business Profile; only 5-star ones are shown
        p["reviews"] = []
        for j, raw in enumerate(sec.get("reviews", [], "list")):
            if not isinstance(raw, dict):
                notes.error(f'{where}: review {j + 1} should look like  {{ name = "Sam", text = "…", stars = 5 }}')
                continue
            rv = Section(raw, f"{where}, review {j + 1}", notes)
            r = {"name": rv.get("name", "", required=True).strip(), "text": rv.get("text", "", required=True).strip(),
                 "stars": rv.get("stars", 5, "int"), "shoot": rv.get("shoot", "").strip(), "date": rv.get("date", "").strip()}
            rv.finish()
            if r["stars"] == 5 and r["name"] and r["text"]:
                p["reviews"].append(r)
        p["pricing_heading"] = sec.get("pricing_heading", "pricing")
        p["pricing_intro"] = sec.get("pricing_intro", "")
        p["pricing"] = []
        for j, raw in enumerate(sec.get("pricing", [], "list")):
            if not isinstance(raw, dict):
                notes.error(f"{where}: price group {j + 1} should be a [[pages.pricing]] block.")
                continue
            ps = Section(raw, f"{where}, price group {j + 1}", notes)
            rows = ps.get("items", [], "list")
            if not all(isinstance(r, list) and len(r) == 2 and all(isinstance(x, str) for x in r) for r in rows):
                notes.error(f'{ps.where}: each "items" row should look like  ["6 hours", "from $1,800"],')
                rows = []
            p["pricing"].append({"name": ps.get("name", "", required=True), "note": ps.get("note", ""), "items": rows})
            ps.finish()
        cards = {g["name"].strip().lower() for g in p["pricing"]}
        for s in p["services"]:
            if s["pricing"] and s["pricing"].lower() not in cards:
                notes.warn(f'{where}: "{s["name"]}" uses the price card "{s["pricing"]}", but there\'s no card with that name, so it shows no prices.')
        p["pricing_notes"] = sec.get("pricing_notes", [], "texts")
        p["ask"] = sec.get("ask", "")
        p["ask_subject"] = sec.get("ask_subject", "")
        p["cta_phone"] = sec.get("cta_phone", "").strip()
        p["cta_email"] = sec.get("cta_email", site["email"]).strip()
        p["cta_subject"] = sec.get("cta_subject", "")
        # the inquiry form (its own section, last); a heading of "" means no form
        p["inquiry_heading"] = sec.get("inquiry_heading", "book a shoot").strip()
        p["inquiry_intro"] = sec.get("inquiry_intro", "")
        p["inquiry_send"] = sec.get("inquiry_send", "send").strip() or "send"
        p["inquiry_thanks"] = sec.get("inquiry_thanks", "Thanks! I'll get back to you within a day or two.")
    elif kind == "message":
        p["message"] = sec.get("message", "Under Construction… 🙂")
    elif kind:
        notes.error(f'{where}: "type" should be one of: {", ".join(PAGE_TYPES)}.')
        return None
    sec.used |= OTHER_LAYOUT_KEYS          # kept from another layout (switching back keeps them): no warning
    sec.finish()
    return p


# ---------------------------------------------------------------- writing the pages
CLOSE_X = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="#fff" stroke-width="2.2" stroke-linecap="square"/></svg>'
IG_ICON = '<svg viewBox="0 0 32 32" aria-hidden="true"><defs><radialGradient id="ig-a" cx="30%" cy="107%" r="150%"><stop offset="0" stop-color="#fdf497"/><stop offset=".05" stop-color="#fdf497"/><stop offset=".45" stop-color="#fd5949"/><stop offset=".6" stop-color="#d6249f"/><stop offset=".9" stop-color="#285aeb"/></radialGradient></defs><rect x="1" y="1" width="30" height="30" rx="8" fill="url(#ig-a)"/><path d="M1 10a9 9 0 0 1 9-9h12a9 9 0 0 1 9 9v2.5C22 16 10 16 1 12.5z" fill="#fff" opacity=".2"/><rect x="8" y="8" width="16" height="16" rx="5" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="16" cy="16" r="3.8" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="21.2" cy="10.8" r="1.3" fill="#fff"/></svg>'
MAIL_ICON = '<svg viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="mail-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dde5c8"/></linearGradient></defs><rect x="2" y="6" width="28" height="20" rx="2.5" fill="url(#mail-g)" stroke="#4f6328" stroke-width="1.4"/><path d="M3.5 24.5l9.5-8.2M28.5 24.5L19 16.3" fill="none" stroke="#a2b47c" stroke-width="1.3"/><path d="M3 8.2l13 10 13-10" fill="none" stroke="#4f6328" stroke-width="1.7" stroke-linejoin="round"/></svg>'


def favicon_tag(site, images):
    g = images.graphic(site["home"]["favicon"], "[home] favicon") if site["home"]["favicon"] else None
    url = g.url if g else "/assets/favicon.svg"
    kind = {".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".gif": "image/gif",
            ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}.get(Path(url).suffix.lower(), "image/png")
    return f'<link rel="icon" href="{esc(url)}" type="{kind}">'


HEX_RE = re.compile(r"#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})")
PHOTOS_BG_STYLES = ("ember", "dusk", "spot", "flat")


def read_photos_bg(sec, where, notes):
    """The photos window's background: a style, its two colors, the glow's size and the grain."""
    style = sec.get("bg_style", "ember")
    if style not in PHOTOS_BG_STYLES:
        notes.error(f'{where}: "bg_style" should be one of {", ".join(PHOTOS_BG_STYLES)}.')
        style = "ember"
    colors = {}
    for k, d in (("bg_gray", "#1e1d1e"), ("bg_orange", "#7a3412")):
        v = sec.get(k, d).strip()
        if not HEX_RE.fullmatch(v):
            notes.error(f'{where}: "{k}" should be a color like "{d}".')
            v = d
        colors[k] = v
    glow = min(2.0, max(0.3, sec.get("bg_glow", 1, "number")))
    grain = min(1.0, max(0.0, sec.get("bg_grain", 0.5, "number")))
    return {"style": style, "gray": colors["bg_gray"], "orange": colors["bg_orange"], "glow": glow, "grain": grain}


def _rgb(h):
    h = h.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return [int(h[i:i + 2], 16) for i in (0, 2, 4)]


def _mix(a, b, t):
    """Color a, moved t of the way (0-1) toward color b, as #rrggbb."""
    return "#" + "".join(f"{round(x + (y - x) * t):02x}" for x, y in zip(_rgb(a), _rgb(b)))


def _rgba(h, alpha):
    r, g, b = _rgb(h)
    return f"rgba({r}, {g}, {b}, {alpha:g})"


def photos_bg_css(bg):
    """The CSS background layers (and their blend modes) for a photos window."""
    o, g, k = bg["orange"], bg["gray"], bg["glow"]
    deep = _mix(g, "#000000", .4)                        # the gray, darker: the far edges
    hot = _mix(o, "#ff9a50", .3)                         # the orange, brighter: the hottest spot
    pc = lambda v: f"{v * k:.0f}%"
    if bg["style"] == "ember":       # an orange glow in the center, fading to charcoal at the edges
        layers = [f"radial-gradient(ellipse {pc(75)} {pc(80)} at 50% 48%, {o} 0%, {_mix(o, g, .35)} 22%, "
                  f"{_mix(o, g, .75)} 48%, {g} 74%, {deep} 100%)"]
    elif bg["style"] == "dusk":      # a glow rising from the bottom left, a fainter one top right
        layers = [f"radial-gradient(ellipse {pc(55)} {pc(45)} at 88% 8%, {_rgba(o, .45)}, transparent 70%)",
                  f"radial-gradient(ellipse {pc(95)} {pc(85)} at 12% 100%, {_mix(o, hot, .3)} 0%, {_mix(o, g, .3)} 20%, "
                  f"{_mix(o, g, .75)} 45%, {g} 70%, {deep} 100%)"]
    elif bg["style"] == "spot":      # a spotlight from above, with an ember-colored floor
        layers = [f"radial-gradient(ellipse {pc(60)} {pc(75)} at 50% -12%, {_rgba(hot, .7)} 0%, {_rgba(o, .42)} 35%, transparent 70%)",
                  f"radial-gradient(ellipse {pc(110)} {pc(40)} at 50% 115%, {_rgba(o, .6)}, transparent 70%)",
                  f"linear-gradient(180deg, {_mix(g, o, .12)} 0%, {g} 55%, {deep} 100%)"]
    else:                            # flat: just the gray
        layers = [f"linear-gradient({g}, {g})"]
    blend = ["normal"] * len(layers)
    if bg["grain"] > 0:              # film grain on top, blended in with soft-light
        svg = ('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><filter id="g" x="0" y="0" width="100%" height="100%">'
               '<feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="3" seed="7" stitchTiles="stitch"/>'
               '<feColorMatrix type="saturate" values="0"/><feComponentTransfer>'
               '<feFuncR type="linear" slope="1.8" intercept="-.4"/><feFuncG type="linear" slope="1.8" intercept="-.4"/>'
               f'<feFuncB type="linear" slope="1.8" intercept="-.4"/><feFuncA type="linear" slope="0" intercept="{bg["grain"]:g}"/>'
               '</feComponentTransfer></filter><rect width="256" height="256" filter="url(#g)"/></svg>')
        layers.insert(0, f'url("data:image/svg+xml,{urllib.parse.quote(svg, safe=" =:/-.,")}") 0 0 / 256px repeat')
        blend.insert(0, "soft-light")
    return ", ".join(layers), ", ".join(blend)


def theme_tag(site):
    """The colors, fonts and window timings, as CSS variables (they override assets/style.css)."""
    css = [f"--{k.replace('_', '-')}: {v}" for k, v in site["theme"].items()]
    css += [f"--win-open: {site['win_open']:g}ms", f"--win-close: {site['win_close']:g}ms"]
    css += [f"{k}: {v:g}ms" for k, v in site.get("anim_css", {}).items()]
    rules = [f':root {{ {"; ".join(css)}; }}']
    for p in site["pages"]:           # each photos window's background (see "the photos window's background" in style.css)
        if p.get("bg"):
            layers, blend = photos_bg_css(p["bg"])
            rules.append(f'.sub-window[data-window="{p["id"]}"] {{ --shots-bg: {layers}; --shots-blend: {blend}; }}')
    return f'<style id="kb-theme">{" ".join(rules)}</style>'


def settings_tag(site):
    """The settings assets/site.js reads (BIOS text, timings, background, window icons, old addresses),
    and the links at the end of a client's gallery (assets/gallery.js)."""
    t = site["timing"]
    photos = next((p for p in site["pages"] if p["type"] == "photos"), None)
    data = {"biosMs": t["biosMs"], "splashMs": t["splashMs"], "splashHoldMs": t["splashHoldMs"],
            "homeEnterMs": t["homeEnterMs"], "typing": t["typing"],
            "springMs": t["springMs"], "reelEnterMs": t["reelEnterMs"], "reelBurstMs": t["reelBurstMs"],
            "sectionMs": t["sectionMs"], "sectionBlur": t["sectionBlur"], "aboutTypeMs": t["aboutTypeMs"], "textDecodeMs": t["textDecodeMs"], "dialRestMs": t["dialRestMs"], "dialStepMs": t["dialStepMs"],
            "popup": t["popup"], "biosText": site["bios"], "background": site["background"],
            "icons": {p["id"]: p["icon"] for p in site["pages"]},
            "aliases": {old: p["id"] for p in site["pages"] for old in p["old_names"]},
            "homeTitle": site["home"]["tab_title"],
            "galleryPage": photos["id"] if photos else "",
            "reviewsUrl": photos["reviews_link"] if photos else "",
            "bookUrl": f'/{photos["id"]}/#inquire' if photos and photos["inquiry_heading"] else ""}
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    return f'<script type="application/json" id="kb-settings">{text}</script>'


def analytics_tag(site):
    """Cloudflare Web Analytics' snippet. It has to be in the page: the site is served by Netlify, not
    through Cloudflare, so Cloudflare can't add it by itself ("automatic setup"). Only for the public
    pages: the private galleries and the shoot tracker have a client's name or code in their address. "spa": false = one view per visit: opening a page's
    window also rewrites the address (HOME, then the page), which would count as extra views."""
    token = site["seo"]["analytics"]
    return ("\n  <script type=\"module\" src=\"https://static.cloudflareinsights.com/beacon.min.js\" "
            f"data-cf-beacon='{{\"token\": \"{token}\", \"spa\": false}}'></script>") if token else ""


# ---------------------------------------------------------------- search engines and link previews
# What Google reads about each page (its description, its one true address, structured data
# about who you are and what you offer) and what a shared link shows (the Open Graph tags:
# Instagram, iMessage, Discord, Facebook, X and others draw their link previews from these).
def seo_tags(site, title, desc, path, image=None, image_alt="", canonical=True):
    """<meta>/<link> tags for a page at path ("/" or "/shots/")."""
    base = site["seo"]["url"]
    image = image or site["seo"]["share_image"]
    tags = []
    if desc:
        tags.append(f'<meta name="description" content="{esc(desc)}">')
    if base and canonical:
        tags.append(f'<link rel="canonical" href="{esc(base + path)}">')
    tags += ['<meta property="og:type" content="website">',
             f'<meta property="og:site_name" content="{esc(site["site_name"])}">',
             f'<meta property="og:title" content="{esc(title)}">']
    if desc:
        tags.append(f'<meta property="og:description" content="{esc(desc)}">')
    if base:
        tags.append(f'<meta property="og:url" content="{esc(base + path)}">')
    if image and base:
        tags.append(f'<meta property="og:image" content="{esc(base + image.url)}">')
        if image.w and image.h:
            tags += [f'<meta property="og:image:width" content="{image.w}">',
                     f'<meta property="og:image:height" content="{image.h}">']
        if image_alt:
            tags.append(f'<meta property="og:image:alt" content="{esc(image_alt)}">')
        tags.append('<meta name="twitter:card" content="summary_large_image">')
    else:
        tags.append('<meta name="twitter:card" content="summary">')
    return "\n  ".join(tags)


def jsonld_tag(graph):
    data = {"@context": "https://schema.org", "@graph": graph}
    text = json.dumps(data, ensure_ascii=False, indent=1).replace("</", "<\\/")
    return f'<script type="application/ld+json">\n{text}\n  </script>'


def person_ld(site):
    seo, base = site["seo"], site["seo"]["url"]
    me = {"@type": "Person", "@id": base + "/#me", "name": seo["name"] or "kev_bot", "url": base + "/"}
    if seo["name"]:
        me["alternateName"] = "kev_bot"
    same = [it["url"] for it in site["home"]["instagram"] if it["url"].startswith("http")]
    if same:
        me["sameAs"] = same
    return me


def home_ld(site):
    """Structured data for the homepage: the website, and you."""
    base = site["seo"]["url"]
    if not base:
        return ""
    site_ld = {"@type": "WebSite", "@id": base + "/#website", "url": base + "/", "name": site["site_name"],
               "publisher": {"@id": base + "/#me"}}
    if site["home"]["description"]:
        site_ld["description"] = site["home"]["description"]
    return jsonld_tag([site_ld, person_ld(site)])


def photos_ld(p, site):
    """Structured data for the photos page: a photography business, what it offers and from what price."""
    seo, base = site["seo"], site["seo"]["url"]
    if not base:
        return ""
    page_url = f"{base}/{p['id']}/"
    biz = {"@type": "ProfessionalService", "@id": page_url + "#business", "name": p["title"], "url": page_url,
           "founder": {"@id": base + "/#me"}}
    desc = p["description"] or site["home"]["description"]
    if desc:
        biz["description"] = desc
    img = p["share_image"] or p.get("first_photo") or seo["share_image"]
    if img:
        biz["image"] = base + img.url
    if p.get("logo"):
        biz["logo"] = base + p["logo"].url
    email = p.get("cta_email") or site["email"]
    if email:
        biz["email"] = email
    if p.get("cta_phone"):
        biz["telephone"] = p["cta_phone"]
    if seo["area"]:
        biz["areaServed"] = seo["area"]
    same = [u for u in (p.get("instagram_url"), p.get("portfolio_url")) if u and u.startswith("http")]
    if same:
        biz["sameAs"] = same
    amounts, offers = [], []
    for card in p.get("pricing", []):
        low = lowest_price(card["items"])
        found = [float(m.group(1).replace(",", "")) for _, b in card["items"] for m in AMOUNT_RE.finditer(b)]
        amounts += found
        offer = {"@type": "Offer", "name": card["name"],
                 "itemOffered": {"@type": "Service", "name": f'{card["name"]} photography'}}
        if card["note"]:
            offer["description"] = card["note"]
        if low:
            offer["priceSpecification"] = {"@type": "PriceSpecification", "minPrice": int(low[0]) if low[0].is_integer() else low[0],
                                          "priceCurrency": "USD"}
        offers.append(offer)
    if amounts:
        biz["priceRange"] = f"${min(amounts):,.0f}–${max(amounts):,.0f}"
    if offers:
        biz["makesOffer"] = offers
    return jsonld_tag([biz, person_ld(site)])


def page_url(p):
    return f"/{p['id']}/"


def page_seo(p, site, gallery=False):
    """A page's search and link-preview tags, plus structured data on the photos page. With gallery:
    a private gallery's page, which search engines must leave out (netlify/edge-functions/gallery-og.ts
    puts the gallery's own title and cover photo in its link-preview tags)."""
    img = p["share_image"] or p.get("first_photo")
    alt = p["title"] if img else ""
    if gallery:
        return "\n  ".join(['<meta name="robots" content="noindex, nofollow">',
                            '<meta name="referrer" content="no-referrer">',
                            seo_tags(site, p["tab_title"], p["description"], page_url(p), img, alt, canonical=False)])
    tags = seo_tags(site, p["tab_title"], p["description"], page_url(p), img, alt)
    if p["type"] == "photos":
        ld = photos_ld(p, site)
        if ld:
            tags += "\n  " + ld
    return tags


def render_robots(site):
    lines = [f"# {NOTICE}",
             "# Every page may be read by search engines. (The shoot tracker's pages say noindex themselves,",
             "# so they stay out of search results; robots.txt must let crawlers see that.)",
             "User-agent: *",
             "Disallow: /tools/",
             "Disallow: /cloudflare/"]
    if site["seo"]["url"]:
        lines += ["", f"Sitemap: {site['seo']['url']}/sitemap.xml"]
    return "\n".join(lines) + "\n"


def render_sitemap(site):
    """The list of pages handed to search engines (Google Search Console: Sitemaps)."""
    base = site["seo"]["url"]
    urls = [base + "/"] + [base + page_url(p) for p in site["pages"]]
    items = "\n".join(f"  <url><loc>{esc(u)}</loc></url>" for u in urls)
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<!-- {NOTICE} -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
{items}
</urlset>
'''


LAZY_RE = re.compile(r"<img\b(?![^>]*\bloading=)")


def page_file_window(p):
    """A page's window, in its own page file. site.js moves its content into the real window;
    search engines read it here, and without JavaScript it's shown on its own."""
    body = LAZY_RE.sub('<img loading="lazy"', page_body(p))   # (hidden until then: no photo loads early)
    return f'''
  <div class="window sub-window page-file" data-window="{p["id"]}" data-page-file="{p["id"]}" data-doc-title="{esc(p["tab_title"])}">
    <div class="titlebar"><span class="title">{esc(p["title"])}</span><a class="close" href="/" aria-label="Back home">{CLOSE_X}</a></div>
    <div class="win-body">
{body}
    </div>
  </div>
'''


def render_index(site, images, page=None, gallery=False):
    """HOME: the homepage, or (with page) a page's own file: HOME with that page's window opening
    over it, at the page's own address (kev-bot.me/shots/), so search engines see each page."""
    h = site["home"]
    pages = "\n".join(
        f'              <li><span class="bullet" aria-hidden="true"></span><a href="/{p["id"]}/" data-page="{p["id"]}">{esc(p["label"])}</a></li>'
        for p in site["pages"])
    tray = []
    if h["instagram"]:
        items = "\n".join(
            f'                <li style="--i: {i}"><a href="{esc(it["url"])}" target="_blank" rel="noopener">'
            f'{icon_html(it["icon"], "menu-icon", images, f"[home] instagram item {i + 1}")}{esc(it["label"])}</a></li>'
            for i, it in enumerate(h["instagram"]))
        tray.append(f'''            <!-- Instagram: drops down on hover (tap on phones) -->
            <div class="tray-item" data-drop>
              <button class="tray-btn" type="button" aria-expanded="false" aria-controls="ig-menu">
                {IG_ICON}
                <span class="caption">instagram</span>
              </button>
              <ul class="tray-menu" id="ig-menu" role="list" aria-label="Instagram accounts" data-no-snap>
{items}
              </ul>
            </div>''')
    if site["email"]:
        e = esc(site["email"])
        tray.append(f'''            <!-- Email: label drops down on hover (tap on phones) -->
            <div class="tray-item" data-drop>
              <a class="tray-btn" href="{mailto(site["email"])}" aria-label="Email {e}">
                {MAIL_ICON}
                <span class="caption">email</span>
              </a>
              <div class="tray-menu tray-label" data-no-snap><a href="{mailto(site["email"])}" tabindex="-1">{e}</a></div>
            </div>''')
    tray_html = ('\n          <div class="tray">\n' + "\n".join(tray) + "\n          </div>") if tray else ""
    splash = images.graphic(site["splash_logo"], "[splash] logo") or Image(IMG_URL + "splash-logo.png")
    typed = json.dumps(h["typed_endings"], ensure_ascii=False, separators=(", ", ": "))
    typed = (f"'{html.escape(typed, quote=False)}'" if "'" not in typed else f'"{esc(typed)}"')
    heading = esc(h["heading"])
    if page:
        tab_title, seo = page["tab_title"], page_seo(page, site, gallery)
        page_window = page_file_window(dict(page, email=site["email"]))
    else:
        shots = next((p for p in site["pages"] if p.get("first_photo")), None)   # no picture of its own: the first page photo
        seo = seo_tags(site, h["tab_title"], h["description"], "/", None if site["seo"]["share_image"] else shots and shots["first_photo"])
        ld = home_ld(site)
        seo += ("\n  " + ld) if ld else ""
        tab_title, page_window = h["tab_title"], ""
    return f'''<!doctype html>
<!-- {NOTICE} -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>{esc(tab_title)}</title>
  {seo}
  <meta name="theme-color" content="#000000">
  {favicon_tag(site, images)}
  <link rel="preload" href="/assets/fonts/vt323-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/jersey-10-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="{esc(splash.url)}" as="image">
  <link rel="stylesheet" href="/assets/style.css">
  {theme_tag(site)}
  <script>document.documentElement.classList.add("js");</script>
</head>
<body>
  <canvas id="bg" aria-hidden="true"></canvas>

  <div id="desktop">
    <div class="home-wrap">
      <main id="home" class="window home-window" aria-labelledby="hello">
        <div class="titlebar">
          {icon_html(h["icon"], "title-icon", images, "[home] icon")}
          <span class="title">{esc(h["window_title"])}</span>
        </div>
        <div class="win-body home-body">
          <h1 class="hello" id="hello"><span class="sr-only" data-no-snap>{heading}</span><span aria-hidden="true">{heading}</span><span class="typed-wrap" aria-hidden="true"><span class="typed" data-typing={typed}>{esc(h["typed_endings"][0])}</span><span class="cursor"></span></span></h1>

          <nav aria-label="Pages">
            <ul class="page-list" role="list">
{pages}
            </ul>
          </nav>
{tray_html}
        </div>
      </main>
    </div>
  </div>

  <div id="backdrop"><div class="backdrop-fade"><div class="backdrop-grain"></div></div></div>
  <div id="windows"></div>
{page_window}
  <div id="bios" role="status">
    <span class="sr-only">Loading {esc(site["site_name"])}…</span>
    <div class="bios-screen" aria-hidden="true">
      <div class="bios-top">
        <pre class="bios-out"></pre>
<pre class="bios-logo">{highlighted(site["bios_logo"])}</pre>
      </div>
      <div class="bios-foot">
        <p>{highlighted(site["bios_footer"]).replace("<b>", '<span class="b-w">').replace("</b>", "</span>")}</p>
        <p class="bios-id"></p>
      </div>
    </div>
    <div class="splash" aria-hidden="true">
      <canvas class="splash-logo" data-src="{esc(splash.url)}" width="80" height="80"></canvas>
    </div>
  </div>

  {settings_tag(site)}
  <script src="/assets/site.js" defer></script>{"" if gallery else analytics_tag(site)}
</body>
</html>
'''


def page_body(p):
    """The inside of a page's window: its content, then its sticker (site.js lifts that out
    of the window, beside it)."""
    extra = ""
    if p.get("border_text"):                     # site.js runs it around the outside of the window
        arrow = ' data-arrows' if "->" in p["border_text"] else ""
        extra += f'  <p class="ring-text"{arrow}><span class="ring-unit">{pixel_arrows(inline(p["border_text"]))}</span></p>\n      '
    st = p.get("sticker")
    if st:
        size = f' width="{st.w}" height="{st.h}"' if st.w else ""
        extra += (f'  <img class="page-sticker" src="{esc(st.url)}" alt="{esc(p["sticker_alt"])}"{size}'
                  f' style="--sticker-size: {p["sticker_size"]:g}px">\n      ')
    if not extra:
        return page_content(p)
    head, tail = page_content(p).rsplit("</div>", 1)   # inside the content (that's what the window loads)
    return head + extra + "</div>" + tail


def page_content(p):
    """The inside of a page's window, by page type."""
    t = p["type"]
    if t == "essay":
        return f'''      <div class="page about" data-page-content>
        <div class="about-cover">
          {p["cover"]}
          <h1>{inline(p["heading"])}</h1>
        </div>
        <div class="essay">
{paragraphs(p["text"], "          ")}
        </div>
      </div>'''
    if t == "article":
        out = []
        for sec in p["sections"]:
            pad = "            " if sec["photo"] else "          "
            inner = [pad + f'<h2>{inline(sec["heading"])}</h2>'] if sec["heading"] else []
            if sec["text"].strip():
                inner.append(paragraphs(sec["text"], pad))
            inner = "\n".join(inner)
            if sec["photo"]:
                out.append(f'        <section class="split">\n          <div>\n{inner}\n          </div>\n          {sec["photo"]}\n        </section>')
            else:
                out.append(f'        <section>\n{inner}\n        </section>')
        return '      <div class="page article" data-page-content>\n' + "\n".join(out) + "\n      </div>"
    if t == "message":
        return f'''      <div class="page under-construction" data-page-content>
        <div class="construction">
{paragraphs(p["message"], "          ")}
        </div>
      </div>'''
    # photos page
    if p["logo"]:
        size = f' width="{p["logo"].w}" height="{p["logo"].h}"' if p["logo"].w else ""
        hero = f'<h1 class="shots-logo"><img src="{esc(p["logo"].url)}" alt="{esc(p["logo_alt"])}"{size}></h1>'
    else:
        hero = f"<h1>{esc(p['logo_alt'])}</h1>"
    reel = "\n".join("              " + box for box in p["reel"])
    seconds = max(10, round(p["reel_speed"] * max(1, len(p["reel"]))))
    box = ' class="intro-text intro-box"' if p["intro_outline"] else ' class="intro-text"'
    # icons on the logo's right (in the first section: they slide away with it): instagram,
    # portfolio, email, and a text button that goes to the inquiry form
    form_on = bool(p["inquiry_heading"])
    reach_email = p["cta_email"] or p["email"]
    icons = []
    for kind, label, url in (("instagram", p["instagram_label"], p["instagram_url"]),
                             ("portfolio", p["portfolio_label"], p["portfolio_url"]),
                             ("email", "email", mailto(reach_email, p["cta_subject"]) if reach_email else "")):
        if label and url:
            new_tab = "" if kind == "email" else ' target="_blank" rel="noopener"'
            icons.append(f'<a class="hero-icon icon-{kind}" href="{esc(url)}"{new_tab} aria-label="{esc(label)}" title="{esc(label)}">{HERO_ICONS[kind]}</a>')
    if form_on and p["book_label"]:
        label = p["book_label"]
        icons.append(f'<a class="hero-icon icon-book" href="#inquiry" data-open-inquiry>{esc(label)}</a>')
    # the same button again under the reviews and the about me text, for whoever scrolled that far
    book = (f'<a class="book-btn" href="#inquiry" data-open-inquiry>{esc(p["book_label"])}</a>'
            if form_on and p["book_label"] else "")
    hero_icons = ("\n            <nav class=\"hero-icons\" aria-label=\"Find me\">" + "".join(icons) + "</nav>") if icons else ""
    # on the logo's left: your business email and phone (tap to email / call)
    lines = []
    if p["cta_email"]:
        lines.append(f'<a href="{mailto(p["cta_email"], p["cta_subject"])}">{esc(p["cta_email"])}</a>')
    if p["cta_phone"]:
        tel = re.sub(r"[^\d+]", "", p["cta_phone"])     # (outside the f-string: Python before 3.12 can't have \ in one)
        lines.append(f'<a href="tel:{esc(tel)}">{esc(p["cta_phone"])}</a>')
    hero_contact = ("\n            <address class=\"hero-contact\">" + "".join(lines) + "</address>") if lines else ""
    # a line of text gliding across between the logo and the reel: one copy at a time, in from
    # one side and all the way out the other before it comes round again
    # (with the inquiry form on, it's a link to the form)
    hero_ticker = ""
    if p["hero_ticker"]:
        track = (f'<a class="ticker-track" href="#inquiry" data-open-inquiry>{esc(p["hero_ticker"])}</a>' if form_on
                 else f'<span class="ticker-track">{esc(p["hero_ticker"])}</span>')
        hero_ticker = f'\n            <p class="hero-ticker">{track}</p>'

    # four full-window sections, one after another: the reel, what I shoot (with the prices), reviews, about me.
    # site.js turns them into a pager (one section at a time, dots at the top right);
    # without JavaScript they simply follow each other.
    sections = []
    sections.append(("shots", p["hero_title"], f'''<div class="hero-inner">
            <div class="shots-hero">
              {hero}
            </div>{hero_contact}{hero_icons}{hero_ticker}
            <div class="reel-slot">
              <section class="reel" aria-label="Sample shots" style="--reel-time: {seconds}s">
                <div class="reel-row">
                  <div class="reel-track">
{reel}
                  </div>
                </div>
              </section>
            </div>
          </div>'''))
    if p["services"]:
        items = "\n".join(f'                <li>{inline(s["name"])}</li>' for s in p["services"])
        photos = []
        for i, s in enumerate(p["services"]):
            shown = " is-shown" if i == 0 else ""
            load = "eager" if i == 0 else "lazy"
            if s["photo"] and s["mobile"]:            # one for computers, one for phones (CSS shows the right one)
                photos.append(f'                <div class="ph shoot-photo has-mobile{shown}"><img class="for-desktop" src="{esc(s["photo"].url)}" alt="" loading="{load}">'
                              f'<img class="for-mobile" src="{esc(s["mobile"].url)}" alt="" loading="{load}"></div>')
            elif s["photo"] or s["mobile"]:
                photos.append(f'                <div class="ph shoot-photo{shown}"><img src="{esc((s["photo"] or s["mobile"]).url)}" alt="" loading="{load}"></div>')
            else:
                photos.append(f'                <div class="ph shoot-photo{shown}"><span>{esc(s["ref"] or s["name"])}</span></div>')
        sections.append(("shoot", p["services_heading"], f'''<div class="shoot-stage">
            <h2 class="dial-heading">{inline(p["services_heading"])}</h2>
            <div class="shoot-photos" aria-hidden="true">
{chr(10).join(photos)}
            </div>
            <div class="dial" aria-label="{esc(p["services_heading"])}">
              <ul class="dial-list">
{items}
              </ul>
            </div>{more_photos(p)}{price_drawer(p, form_on)}
          </div>'''))
    if p["reviews"]:
        stars = '<span class="review-stars" aria-label="5 out of 5 stars">' + "★" * 5 + "</span>"
        quotes = []
        for r in p["reviews"]:
            who = f'<span class="review-shoot">{esc(r["shoot"])}</span>' if r["shoot"] else ""
            quotes.append(f'''              <figure class="review-card">
                {stars}
                <blockquote class="review-text">{paragraphs(r["text"], "                  ").strip()}</blockquote>
                <button class="review-more" type="button" hidden>read more...</button>
                <figcaption class="review-by"><span class="review-name">{esc(r["name"])}</span>{who}</figcaption>
              </figure>''')
        intro = f'\n            <p class="reviews-intro">{inline(p["reviews_intro"])}</p>' if p["reviews_intro"].strip() else ""
        google = (f'<a href="{esc(p["reviews_link"])}" target="_blank" rel="noopener">{esc(p["reviews_link_label"])}</a>'
                  if p["reviews_link"] else "")
        more = f'\n            <p class="reviews-more">{book}{google}</p>' if book or google else ""
        sections.append(("reviews", p["reviews_heading"], f'''<div class="section-inner reviews-inner">
            <h2>{inline(p["reviews_heading"])}</h2>{intro}
            <div class="review-grid" style="--cards: {len(quotes)}" tabindex="0" aria-label="{esc(p["reviews_heading"])}">
{chr(10).join(quotes)}
            </div>{more}
          </div>'''))
    popups = ""
    if p["popups"]:                            # site.js lifts them out of the window, all around it
        cfg = esc(json.dumps(p["popup_cfg"], separators=(",", ":")))
        boxes = "\n".join("              " + box for box in p["popups"])
        popups = f'\n            <div class="pop-photos" hidden data-popups="{cfg}">\n{boxes}\n            </div>'
    about_book = f'\n                <p class="about-book">{book}</p>' if book else ""
    sections.append(("about", p["about_tab"], f'''<div class="section-inner about-inner">
            <div class="about-me">
              <div>
                <h2 id="intro-heading">{inline(p["intro_heading"])}</h2>
                <div{box}>
{paragraphs(p["intro_text"], "                  ")}
                </div>{about_book}
              </div>
            </div>{popups}
          </div>'''))
    # the inquiry form is no longer a section: an XP-style dialog that pops up over the page
    # (the ? icon, the "book a shoot" button with the prices, or a /shots/#inquire link opens it)
    dialog = ("\n" + inquiry_form(p)) if form_on else ""
    if p["reviews"]:
        dialog += "\n" + review_dialog(p)
    body = "\n".join(
        f'        <section class="snap-section {key}-section" id="section-{key}" data-title="{esc(title)}" aria-label="{esc(title)}">\n'
        f'          {inner}\n        </section>' for key, title, inner in sections)
    dots = "\n".join(
        f'          <button type="button" class="pager-dot" data-go="{i}" aria-label="{esc(title)}"><span class="dot-label">{esc(title)}</span></button>'
        for i, (key, title, inner) in enumerate(sections))
    return f'''      <div class="page shots" data-page-content>
        <div class="pager" data-pager>
{body}
        </div>
        <nav class="pager-dots" aria-label="Sections">
{dots}
        </nav>{dialog}
      </div>'''


HERO_ICONS = {   # the photos page's icons beside the logo: simple line icons (24×24), drawn in the text color
    "instagram": '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="3" width="18" height="18" rx="5"/>'
                 '<circle cx="12" cy="12" r="4.2"/><circle class="dot" cx="17.3" cy="6.7" r="1.15"/></svg>',
    "portfolio": '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2"/>'
                 '<circle cx="8.8" cy="10" r="1.7"/><path d="M3.5 17.5l5.2-5 3.8 3.6 3-2.8 5 4.6"/></svg>',
    "email": '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2"/>'
             '<path d="M3.8 6.6l8.2 6.6 8.2-6.6"/></svg>',
}


AMOUNT_RE = re.compile(r"\$\s*(\d[\d,]*(?:\.\d+)?)")


def lowest_price(rows):
    """The lowest $ amount in some price rows: (the number, "$150" as written, the whole price), or None."""
    found = [(float(m.group(1).replace(",", "")), "$" + m.group(1), b.strip()) for a, b in rows for m in AMOUNT_RE.finditer(b)]
    return min(found, key=lambda f: f[0]) if found else None


def more_photos(p):
    """What I shoot: a small badge at the top left linking to the portfolio (portfolio_url, in a new
    tab): Pic-Time's camera icon, and pointing at it slides out more_photos_label."""
    if not (p["portfolio_url"] and p["more_photos_label"]):
        return ""
    return ('\n            <a class="more-photos" href="' + esc(p["portfolio_url"]) + '" target="_blank" rel="noopener">'
            '<img src="/assets/img/pic-time.png" alt="" width="48" height="48">'
            '<span class="more-text"><span>' + esc(p["more_photos_label"]) + '</span></span></a>')


def price_drawer(p, form_on):
    """The prices, on the what-I-shoot photo: a badge under the dial with the lowest price of the kind
    of shoot in the middle of the dial ("from $1200"), that slides up a card with the details for the kind of shoot in the middle of the dial. Every kind's
    details are in the page, in the dial's order; site.js (initPrices) shows one at a time."""
    if not p["pricing"]:
        return ""
    cards = {g["name"].strip().lower(): g for g in p["pricing"]}
    labels = []
    kinds = []
    for s in p["services"]:
        g = cards.get(s["pricing"].lower()) if s["pricing"] else None
        rows = [(a, b) for a, b in g["items"] if a.strip() or b.strip()] if g else []
        mine = lowest_price(rows)
        shown = "" if labels else " is-shown"
        labels.append(f'<span class="price-label{shown}">{esc(mine[2] if mine else "ask me")}</span>')
        note = f'\n                  <p class="price-note">{inline(g["note"])}</p>' if g and g["note"].strip() else ""
        dl = ('\n                  <dl class="price-rows">' + "".join(f"<div><dt>{inline(a)}</dt><dd>{inline(b)}</dd></div>" for a, b in rows)
              + "</dl>") if rows else ""
        kinds.append(f'''                <div class="price-kind">
                  <h3>{inline(s["name"])}</h3>{note}{dl}
                </div>''')
    intro = f'\n              <p class="price-intro">{inline(p["pricing_intro"])}</p>' if p["pricing_intro"].strip() else ""
    book = (f'\n              <p class="price-book"><a href="#inquiry" data-open-inquiry>{esc(p["inquiry_heading"])}…</a></p>'
            if form_on else "")
    panel = f'prices-{p["id"]}'
    caret = ('<svg class="px-caret" viewBox="0 0 9 5" aria-hidden="true" focusable="false">'
             '<path d="M4 0h1v1h1v1h1v1h1v1h1v1h-2v-1h-1v-1h-1v-1h-1v1h-1v1h-1v1h-2v-1h1v-1h1v-1h1v-1h1z"/></svg>')
    return f'''
            <div class="price-drawer">
              <button class="price-badge" type="button" aria-expanded="false" aria-controls="{panel}">{"".join(labels)}{caret}</button>
              <div class="price-panel" id="{panel}" role="region" aria-label="{esc(p["pricing_heading"])}">
                <div class="price-kinds">
{chr(10).join(kinds)}
                </div>{intro}{book}
              </div>
            </div>'''


def inquiry_form(p):
    """The inquiry form: a Windows XP-style dialog that pops up over the photos page (site.js opens
    it as a modal <dialog>; without JavaScript it simply shows at the end of the page). Netlify finds
    the form in the built page (data-netlify) and keeps what's sent (Forms, in Netlify's dashboard,
    with an email to you for each one); site.js sends it without leaving the page."""
    kinds = [re.sub(r"\s+", " ", s["name"]).strip() for s in p["services"]] + ["something else"]
    opts = "".join(f'<option>{esc(k)}</option>' for k in kinds)
    heard = "".join(f"<option>{x}</option>" for x in ("Instagram", "Google", "a friend or past client", "saw you at an event", "somewhere else"))
    intro = f'\n                <p>{inline(p["inquiry_intro"])}</p>' if p["inquiry_intro"].strip() else ""
    reach = p["cta_email"] or p["email"]
    # the pricing terms (pricing_notes): at the bottom of the form, under "good to know"
    notes = ("""
              <fieldset class="xp-group inq-terms">
                <legend>Good to know</legend>
                <ul class="inq-notes">""" + "".join(f"<li>{inline(x)}</li>" for x in p["pricing_notes"]) + """</ul>
              </fieldset>""") if p.get("pricing_notes") else ""
    # your logo on the banner's right (the photos page's logo; a camera if there's none)
    if p["logo"]:
        size = f' width="{p["logo"].w}" height="{p["logo"].h}"' if p["logo"].w else ""
        art = f'<img class="inq-logo" src="{esc(p["logo"].url)}" alt=""{size}>'
    else:
        art = INQUIRY_ART

    def row(label, key, control, req=False):
        star = ' <b aria-hidden="true">*</b>' if req else ""
        return (f'<label class="xp-row" for="inq-{key}"><span class="xp-label"><u>{esc(label[0].upper())}</u>{esc(label[1:])}:{star}</span>'
                f'{control}</label>')
    return f'''        <dialog class="window inquiry-dialog" id="inquiry" aria-labelledby="inquiry-title">
          <div class="titlebar">
            {INQUIRY_ICON}
            <span class="title" id="inquiry-title">{esc(p["inquiry_heading"])}</span>
            <button class="close" type="button" data-close-inquiry aria-label="Close">{CLOSE_X}</button>
          </div>
          <div class="inq-body">
            <div class="inq-banner">
              <div>
                <h2>{inline(p["inquiry_heading"])}</h2>{intro}
              </div>
              {art}
            </div>
            <form class="inquiry-form" name="inquiry" method="POST" action="/" data-netlify="true" netlify-honeypot="company">
              <input type="hidden" name="form-name" value="inquiry">
              <p class="inquiry-trap" aria-hidden="true"><label>Leave this empty <input name="company" tabindex="-1" autocomplete="off"></label></p>
              <fieldset class="xp-group">
                <legend>About you</legend>
                {row("name", "name", '<input id="inq-name" name="name" required autocomplete="name">', True)}
                {row("email", "email", '<input id="inq-email" name="email" type="email" required autocomplete="email">', True)}
                {row("phone", "phone", '<input id="inq-phone" name="phone" type="tel" autocomplete="tel">')}
              </fieldset>
              <fieldset class="xp-group">
                <legend>The shoot</legend>
                {row("kind of shoot", "shoot", f'<select id="inq-shoot" name="shoot">{opts}</select>')}
                {row("date", "date", '<input id="inq-date" name="date" type="date">')}
                {row("where", "location", '<input id="inq-location" name="location" placeholder="city or venue">')}
                <label class="xp-row xp-row-tall" for="inq-message"><span class="xp-label"><u>T</u>ell me about it: <b aria-hidden="true">*</b></span><textarea id="inq-message" name="message" rows="4" required placeholder="who, what you have in mind, how many hours…"></textarea></label>
                <label class="xp-row xp-row-wide" for="inq-heard"><span class="xp-label"><u>H</u>ow did you hear about me?</span><select id="inq-heard" name="heard_from"><option value=""></option>{heard}</select></label>
              </fieldset>{notes}
              <p class="inquiry-error" hidden>That didn't go through. Try again, or email me at <a href="{mailto(reach, p["cta_subject"])}">{esc(reach)}</a>.</p>
              <div class="xp-buttons">
                <p class="inquiry-status" role="status" aria-live="polite"></p>
                <button class="btn is-default" type="submit">{esc(p["inquiry_send"])}</button>
                <button class="btn" type="button" data-close-inquiry>Cancel</button>
              </div>
            </form>
            <div class="inquiry-thanks" hidden tabindex="-1">
              {INFO_ICON}
              <p>{inline(p["inquiry_thanks"])}</p>
              <div class="xp-buttons"><button class="btn is-default" type="button" data-close-inquiry>OK</button></div>
            </div>
          </div>
        </dialog>'''


# the dialog's little title-bar icon (an envelope), the camera in its banner, and the XP "information" balloon
# a long review, whole, in its own XP window (site.js fills it in from the review's card)
REVIEW_ICON = ('<svg class="title-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.8l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7'
               '-5.1 2.7 1-5.7-4.1-4 5.7-.8z" fill="#ffd34d" stroke="#8a5a00" stroke-linejoin="round"/></svg>')


def review_dialog(p):
    return f'''        <dialog class="window review-dialog" id="review-full" aria-labelledby="review-full-title">
          <div class="titlebar">
            {REVIEW_ICON}
            <span class="title" id="review-full-title">{esc(p["reviews_heading"])}</span>
            <button class="close" type="button" data-close-review aria-label="Close">{CLOSE_X}</button>
          </div>
          <div class="review-full-body">
            <div class="review-full"></div>
            <div class="xp-buttons"><button class="btn is-default" type="button" data-close-review>OK</button></div>
          </div>
        </dialog>'''


INQUIRY_ICON = ('<svg class="title-icon" viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="4" width="17" height="12" rx="1.5" fill="#fffbe9" stroke="#6b5a26"/>'
                '<path d="M2.2 4.8l7.8 6 7.8-6" fill="none" stroke="#6b5a26" stroke-width="1.2"/></svg>')
INQUIRY_ART = ('<svg class="inq-art" viewBox="0 0 48 48" aria-hidden="true"><rect x="4" y="13" width="40" height="27" rx="4" fill="#4a5a2b"/>'
               '<rect x="4" y="13" width="40" height="6" rx="3" fill="#6b7f3c"/><path d="M16 13l3-5h10l3 5z" fill="#3b4722"/>'
               '<circle cx="24" cy="27" r="9.5" fill="#20261a" stroke="#c9d5a1" stroke-width="2"/><circle cx="24" cy="27" r="5" fill="#33516e"/>'
               '<circle cx="21.8" cy="24.8" r="1.6" fill="#fff" opacity=".8"/><rect x="35" y="17" width="5" height="3" rx="1" fill="#f6c35d"/></svg>')
INFO_ICON = ('<svg class="inq-info" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#2c6ed5" stroke="#163f8f"/>'
             '<path d="M5 13a12 12 0 0 1 22 0c-6-2.5-16-2.5-22 0z" fill="#fff" opacity=".3"/>'
             '<circle cx="16" cy="9.5" r="2.1" fill="#fff"/><path d="M13 14h4.2v9H19v2h-6v-2h1.6v-7H13z" fill="#fff"/></svg>')


def render_page(p, site, images, gallery=False):
    return render_index(site, images, page=p, gallery=gallery)


def render_404(site, images):
    nf = site["not_found"]
    return f'''<!doctype html>
<!-- {NOTICE} -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{esc(nf["tab_title"])}</title>
  <meta name="robots" content="noindex">
  {favicon_tag(site, images)}
  <link rel="stylesheet" href="/assets/style.css">
  {theme_tag(site)}
  <script>document.documentElement.classList.add("js");</script>
</head>
<body>
  <canvas id="bg" aria-hidden="true"></canvas>
  <div id="desktop">
    <div class="home-wrap">
      <div class="window dialog-window" role="alertdialog" aria-labelledby="err-title" aria-describedby="err-text">
        <div class="titlebar">
          <span class="title" id="err-title">{esc(nf["window_title"])}</span>
          <a class="close" href="/" aria-label="Back home">{CLOSE_X}</a>
        </div>
        <div class="win-body dialog-body">
          <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#e3311d" stroke="#8f1300"/><path d="M5 13a12 12 0 0 1 22 0c-6-2.5-16-2.5-22 0z" fill="#fff" opacity=".25"/><path d="M11 11l10 10m0-10L11 21" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/></svg>
          <p id="err-text">{inline(nf["message"])}</p>
          <div class="dialog-actions"><a class="btn" href="/">{esc(nf["button"])}</a></div>
        </div>
      </div>
    </div>
  </div>

  {settings_tag(site)}
  <script src="/assets/site.js" defer></script>
</body>
</html>
'''


def render_redirects(site):
    lines = [f"# {NOTICE}",
             "# Old addresses that still lead to a page (old_names in site.toml). Netlify + Cloudflare Pages read this."]
    for p in site["pages"]:
        for old in p["old_names"]:
            lines += [f"/{old}        /{p['id']}/   301", f"/{old}/       /{p['id']}/   301"]
    lines += ["# The local tools (build script, site editor) aren't part of the published site.",
              "/tools/*      /404.html   404!",
              "# The tracker API's code: it runs on Cloudflare, not on this site.",
              "/cloudflare/*   /404.html   404!",
              "# The shoot tracker: every kev-bot.me/track/<code>/ shows the one tracker page, which loads",
              "# that client's details from the tracker API.",
              "/track/*      /track/index.html   200",
              "# Private photo galleries: kev-bot.me/shots/<slug> opens the photos page with the gallery",
              "# subwindow popped out on top (kept out of search results).",
              f"/{GALLERY_DIR}/*      {GALLERY_FILE}   200"]
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------- the shoot tracker
# One page, /track/index.html, shows any client's tracker: kev-bot.me/track/<code>/ is sent to it
# (see _redirects), and assets/tracker.js loads that client's details from the tracker API
# (cloudflare/tracker-api, on Cloudflare), which KBSP Studio keeps up to date. So no client
# details are ever in this repo. The code is random: only someone with the link finds a tracker.
# kev-bot.me/track/example/ shows made-up details, to see how the page looks.
TRACK_API = "https://api.kev-bot.me"
TRACK_STEPS = [
    # (key, name, now: while it's the current step, done: once it's past, action: its button,
    #  doc: the link to its paperwork once it's done: the signed contract, a receipt)
    ("inquiry", "inquiry", "Got your message! I'll get back to you soon.", "Got your message. Thanks for reaching out!", "", ""),
    ("quote", "quote", "I'm putting together your quote.", "Quote sent.", "see your quote", ""),
    ("contract", "contract", "Your contract is ready to sign.", "Contract signed.", "sign the contract", "view signed contract"),
    ("deposit", "deposit", "A deposit holds your date (for weddings, a retainer).", "Deposit paid. Your date is booked!", "pay the deposit", "view receipt"),
    ("planning", "planning", "", "Plans made.", "fill out the questionnaire", ""),
    ("final_payment", "final payment", "The rest is due before your shoot.", "Paid in full. Thank you!", "pay the balance", "view receipt"),
    ("shoot", "shoot day", "Almost time! Check the details above, and text me if anything changes.", "Shot!", "", ""),
    ("editing", "editing", "I'm going through and editing your photos.", "Edited.", "", ""),
    ("gallery", "gallery", "Your photos are ready!", "Delivered.", "open your gallery", ""),
    ("review", "review", "If you have a minute, a review helps me a lot.", "Thank you so much for the review!", "leave a review", ""),
]
TRACK_EXAMPLE = {
    "code": "example", "name": "Sam & Alex", "shoot": "wedding", "date": "2027-06-12",
    "time": "3:30 – 10:00 pm", "location": "The Ranch at Laguna Beach", "package": "Wedding, 6 hours",
    "gallery_by": "mid July", "step": "planning",
    "links": {"quote": "https://example.com/quote", "contract": "https://example.com/contract",
              "planning": "https://example.com/questionnaire"},
    "notes": {"planning": "No rush: anytime in the next few weeks is great."},
    "docs": {"contract": "https://example.com/signed-contract.pdf", "deposit": "https://example.com/deposit-receipt.pdf"},
}


def render_track(site, images):
    shots = next((p for p in site["pages"] if p["type"] == "photos"), None)
    logo = ""
    if shots and shots.get("logo"):
        L = shots["logo"]
        size = f' width="{L.w}" height="{L.h}"' if L.w else ""
        logo = f'<img class="track-logo" src="{esc(L.url)}" alt="{esc(shots["logo_alt"])}"{size}>'
    config = {
        "api": TRACK_API,
        "email": (shots and shots.get("cta_email")) or site["email"],
        "phone": (shots.get("cta_phone", "") if shots else ""),
        "steps": [{"key": k, "name": n, "now": now, "done": done, "action": a, "doc": doc} for k, n, now, done, a, doc in TRACK_STEPS],
        "example": TRACK_EXAMPLE,
    }
    # "</" can't appear inside the script block
    config_json = json.dumps(config, ensure_ascii=False).replace("</", "<\\/")
    return f'''<!doctype html>
<!-- {NOTICE} -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="referrer" content="no-referrer">
  <title>your shoot · kev_bot's shots!</title>
  {favicon_tag(site, images)}
  <link rel="stylesheet" href="/assets/style.css">
  <link rel="stylesheet" href="/assets/tracker.css">
  {theme_tag(site)}
</head>
<body class="tracker">
  <main class="window track-window">
    <div class="titlebar"><span class="title" id="track-title">kev_bot's shots! · your shoot</span><a class="close" href="/" aria-label="Go to kev-bot.me">{CLOSE_X}</a></div>
    <div class="track-body">
      <header class="track-head">
        {logo}
        <div>
          <h1 id="track-hello">hey there!</h1>
          <p id="track-sub">Loading your tracker…</p>
        </div>
      </header>
      <div id="track-app" aria-live="polite">
        <noscript><p class="track-msg">This page needs JavaScript to show your tracker.</p></noscript>
      </div>
      <footer class="track-foot" id="track-foot"></footer>
    </div>
  </main>
  <script type="application/json" id="track-config">{config_json}</script>
  <script src="/assets/tracker.js" defer></script>
</body>
</html>
'''


# ---------------------------------------------------------------- stamps: was a file edited by hand?
def stamp(text):
    code = hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]
    return text.replace(BLANK, STAMP.format(code), 1)


def file_state(path):
    """'missing', 'ours' (made by this script, untouched), 'edited' (by hand since), or 'other' (not ours)."""
    if not path.exists():
        return "missing", None
    text = path.read_text(encoding="utf-8", errors="replace")    # also turns Windows line endings into \n
    m = STAMP_RE.search(text)
    if not m:
        return "other", text
    blank = text[:m.start()] + BLANK + text[m.end():]
    same = hashlib.sha256(blank.encode("utf-8")).hexdigest()[:12] == m.group(1)
    return ("ours" if same else "edited"), text


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def old_page_folders(keep):
    """Page folders an earlier build made for pages that are no longer in site.toml."""
    for d in sorted(ROOT.iterdir()):
        if d.is_dir() and not d.name.startswith(".") and d.name not in RESERVED and d.name not in keep:
            f = d / "index.html"
            if f.is_file() and file_state(f)[0] in ("ours", "edited"):
                yield d.name, f


# ---------------------------------------------------------------- the build
def build(check=False, force=False, quiet=False):
    """Apply site.toml. Returns (ok, notes)."""
    notes = Notes()
    data = load_config()
    originals = data.get("originals", "originals") if isinstance(data.get("originals", ""), str) else "originals"
    images = Images(originals, notes, check)
    site = read_site(data, images, notes)
    if notes.errors:
        return False, notes

    files = {ROOT / "index.html": render_index(site, images), ROOT / "404.html": render_404(site, images),
             ROOT / "_redirects": render_redirects(site), ROOT / "robots.txt": render_robots(site)}
    if site["seo"]["url"]:
        files[ROOT / "sitemap.xml"] = render_sitemap(site)
    for p in site["pages"]:
        files[ROOT / p["id"] / "index.html"] = render_page(p, site, images)
    shots = next((p for p in site["pages"] if p["type"] == "photos"), None)
    if shots:
        files[ROOT / GALLERY_FILE.lstrip("/")] = render_page(shots, site, images, gallery=True)
    files[ROOT / "track" / "index.html"] = render_track(site, images)

    changed, blocked = [], []
    for path, text in files.items():
        text = stamp(text)
        state, current = file_state(path)
        rel = path.relative_to(ROOT).as_posix()
        if current == text:
            continue
        if state in ("edited", "other") and not force:
            blocked.append((rel, state))
            continue
        changed.append(rel)
        if not check:
            write(path, text)
    removed = []
    track = ROOT / "track"
    if track.is_dir():                   # old per-client tracker pages (the tracker is one page now)
        for d in sorted(track.iterdir()):
            f = d / "index.html"
            if d.is_dir() and f.is_file() and file_state(f)[0] == "ours":
                removed.append(f"track/{d.name}/")
                if not check:
                    f.unlink()
                    try:
                        d.rmdir()
                    except OSError:
                        pass
    for name, f in old_page_folders({p["id"] for p in site["pages"]}):
        state = file_state(f)[0]
        if state == "edited" and not force:
            blocked.append((f.relative_to(ROOT).as_posix(), "unused"))
            continue
        removed.append(name + "/")
        if not check:
            f.unlink()
            try:
                f.parent.rmdir()          # only if nothing else is in the folder
            except OSError:
                pass
    if not check:
        images.save_manifest()

    edited = [r for r, why in blocked if why == "edited"]
    other = [r for r, why in blocked if why == "other"]
    unused = [r for r, why in blocked if why == "unused"]
    if edited:
        notes.warn(f"Edited by hand since the last build, so left as they are: {', '.join(edited)}.\n"
                   "    Put the change in site.toml instead, then run  python3 tools/build.py --force  to replace them.")
    if other:
        notes.warn(f"Not made by tools/build.py, so left as they are: {', '.join(other)}.\n"
                   "    Once their content is in site.toml, run  python3 tools/build.py --force  to replace them.")
    if unused:
        notes.warn(f"For pages no longer in site.toml, but edited by hand, so kept: {', '.join(unused)}.\n"
                   "    Delete them yourself, or run  python3 tools/build.py --force.")
    notes.changed, notes.removed, notes.stale, notes.blocked = changed, removed, images.stale, blocked
    ok = not blocked and not (check and (changed or removed or images.stale))
    return ok, notes


def report(ok, notes, check=False, show_waiting=True):
    for e in notes.errors:
        print(f"  ✗ {e}")
    if notes.errors:
        print("\nNothing was changed. Fix the line(s) above in site.toml and run this again.")
        return
    for d in notes.done:
        print(f"  • {d}")
    if check:
        out = notes.changed + [f"{r} (to remove)" for r in notes.removed] + notes.stale
        print("The site matches site.toml." if not out else "Out of date: " + ", ".join(out))
    elif notes.changed or notes.removed:
        print("Updated: " + ", ".join(notes.changed + [f"removed {r}" for r in notes.removed]))
    elif not notes.blocked:
        print("Already up to date.")
    if notes.waiting and show_waiting:
        print("\nPhotos not added yet (shown as gray placeholder boxes):")
        for w in notes.waiting:
            print(f"  - {w}")
    for w in notes.warnings:
        print(f"\n  ! {w}")


_last_waiting = [None]


def run(check=False, force=False, repeat=False):
    """Build and print what happened. repeat=True (the preview's rebuilds) skips an unchanged photo list."""
    try:
        ok, notes = build(check=check, force=force)
    except BuildError as e:
        print(f"  ✗ {e}")
        return False
    report(ok, notes, check, show_waiting=not repeat or notes.waiting != _last_waiting[0])
    if not notes.errors:
        _last_waiting[0] = notes.waiting
    return ok and not notes.errors


# ---------------------------------------------------------------- preview
def watched():
    """A fingerprint of everything a rebuild depends on."""
    items = []
    for f in [CONFIG, Path(__file__), OPTIMIZER]:
        try:
            st = f.stat()
            items.append((str(f), st.st_mtime_ns, st.st_size))
        except OSError:
            items.append((str(f), 0, 0))
    try:
        data = load_config()
        folder = data.get("originals", "originals") if isinstance(data.get("originals", ""), str) else "originals"
        p = Path(folder).expanduser()
        p = p if p.is_absolute() else ROOT / p
        if p.is_dir():
            for f in sorted(p.rglob("*")):
                if f.is_file():
                    st = f.stat()
                    items.append((str(f), st.st_mtime_ns, st.st_size))
    except (BuildError, OSError):
        pass
    return items


def site_server(port):
    """Serve the site (with its 404 page, never cached) in the background. Returns (server, url) or (None, None)."""
    import functools
    import threading
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

    class Handler(SimpleHTTPRequestHandler):
        def do_GET(self):
            raw_path = self.path.split("?", 1)[0]
            if re.match(r"^/shots/[a-zA-Z0-9][a-zA-Z0-9-]{2,63}/?$", raw_path):
                self.path = GALLERY_FILE
            elif re.match(r"^/track/[^/]+/?$", raw_path):
                self.path = "/track/index.html"
            super().do_GET()

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")     # a refresh always shows the latest build
            super().end_headers()

        def send_error(self, code, message=None, explain=None):
            page = ROOT / "404.html"
            if code == 404 and page.exists():
                body = page.read_bytes()
                self.send_response(404)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)
            else:
                super().send_error(code, message, explain)

        def log_message(self, *args):
            pass

    for p in range(port, port + 20):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", p), functools.partial(Handler, directory=str(ROOT)))
        except OSError:
            continue
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server, f"http://localhost:{server.server_address[1]}/"
    return None, None


def preview(port, open_browser):
    import webbrowser
    print("Applying site.toml…")
    run()
    server, url = site_server(port)
    if not server:
        print(f"Couldn't start the preview: ports {port}-{port + 19} are all busy.")
        return
    print(f"\nPreview: {url}")
    print("Save site.toml (or add photos to your originals folder) and refresh the page to see changes.")
    print("New visit in a private window = the full-length boot screen. Ctrl+C stops the preview.\n")
    if open_browser:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    last = watched()
    try:
        while True:
            time.sleep(1)
            now = watched()
            if now != last:
                time.sleep(0.3)              # let the editor finish saving
                last = watched()
                print(time.strftime("[%H:%M:%S] ") + "Change found, applying site.toml…")
                run(repeat=True)
                print()
    except KeyboardInterrupt:
        print("\nPreview stopped.")
    finally:
        server.shutdown()


def main():
    ap = argparse.ArgumentParser(description="Build kev-bot.me from site.toml (see the top of this file).")
    ap.add_argument("--preview", action="store_true", help="show the site at http://localhost:8000 and rebuild on every save")
    ap.add_argument("--port", type=int, default=8000, help="port for --preview (default 8000)")
    ap.add_argument("--no-open", action="store_true", help="with --preview: don't open a browser tab")
    ap.add_argument("--check", action="store_true", help="only check that the site matches site.toml (changes nothing)")
    ap.add_argument("--force", action="store_true", help="also replace files that were edited by hand")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(errors="replace")   # old Windows consoles can't print every character
        except Exception:
            pass
    if args.preview:
        preview(args.port, not args.no_open)
        return
    sys.exit(0 if run(check=args.check, force=args.force) else 1)


if __name__ == "__main__":
    main()
