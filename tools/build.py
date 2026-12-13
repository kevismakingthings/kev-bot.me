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
  - index.html, 404.html, _redirects, and one folder per page (about/, kbsp/, ...)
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
import datetime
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
CLIENTS = ROOT / "private" / "clients.toml"   # the shoot tracker's clients (never published: see _redirects)
IMG_DIR = ROOT / "assets" / "img"
IMG_URL = "/assets/img/"
MANIFEST = IMG_DIR / "sizes.json"
OPTIMIZER = ROOT / "tools" / "optimize-images.py"

PHOTO_TYPES = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp", ".heic", ".heif"}
GRAPHIC_TYPES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico"}
DEFAULT_LONG, COVER_LONG = 1800, 2400       # longest side of a photo's main web copy
RESERVED = {"assets", "tools", "originals", "node_modules", "track", "private"}   # can't be page ids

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
PIXEL_ARROW = ('<svg class="px-arrow" viewBox="0 0 9 7" aria-hidden="true" focusable="false">'
               '<path d="M5 0h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1v-3h-5v-1h5z"/></svg><span class="sr-only">to</span>')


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
    """(width, height) read from the file's header, or None. PNG, GIF, JPEG and WebP."""
    try:
        with open(path, "rb") as f:
            head = f.read(64)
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
              "link", "font_ui", "font_title", "font_pixel", "font_dial", "font_bios"]
PAGE_TYPES = ("essay", "article", "photos", "message")
OTHER_LAYOUT_KEYS = {"cover", "cover_alt", "heading", "text", "sections", "logo", "logo_alt", "reel", "reel_speed",
                     "intro_photo", "intro_photo_alt", "intro_heading", "intro_text", "intro_outline", "services_heading",
                     "services", "ask", "ask_subject", "cta_heading", "cta_phone", "cta_email", "cta_button", "cta_subject", "message",
                     "about_tab", "hero_title", "hero_info", "portfolio_label", "portfolio_url", "instagram_label", "instagram_url", "pricing_heading", "pricing_intro", "pricing", "pricing_notes",
                     "inquiry_heading", "inquiry_intro", "inquiry_button", "inquiry_send", "inquiry_thanks"}   # (inquiry_button: no longer used)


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
        "reelBurstMs": ms("reel_burst_ms", 2200), "sectionMs": ms("section_ms", 800),
        "dialRestMs": ms("dial_rest_ms", 2800), "dialStepMs": ms("dial_step_ms", 340),
    })
    s["anim_css"] = {
        "--tile-in": ms("reel_tile_ms", 600), "--tile-stagger": ms("reel_tile_stagger_ms", 150),
        "--photo-wipe": ms("photo_wipe_ms", 900), "--photo-fade": ms("photo_fade_ms", 900),
        "--section-rise": ms("section_rise_ms", 700),
        "--menu-open": ms("menu_open_ms", 280), "--menu-close": ms("menu_close_ms", 160),
        "--grain-cycle": ms("grain_ms", 640),
        "--viewer-photo": ms("viewer_photo_ms", 300), "--hover": ms("hover_ms", 200),
        "--sticker-in": ms("sticker_in_ms", 750), "--sticker-out": ms("sticker_out_ms", 260),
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
         "old_names": sec.get("old_names", [], "texts"), "type": sec.get("type", "", required=True)}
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
        p["cover"] = photo_box(images.photo(ref, where, COVER_LONG), ref or "cover photo", "", sec.get("cover_alt", ""), lazy=False)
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
            it.finish()
        p["reel_speed"] = sec.get("reel_speed", 17, "number")
        ref = sec.get("intro_photo", "")
        p["intro_photo"] = photo_box(images.photo(ref, where), ref or "your photo", "intro-photo", sec.get("intro_photo_alt", ""))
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
            p["services"].append({"name": name, "photo": img, "ref": ref, "mobile": mimg})
            sv.finish()
        p["about_tab"] = sec.get("about_tab", "about me")
        p["hero_title"] = sec.get("hero_title", "shots")
        p["hero_info"] = [x for x in sec.get("hero_info", [], "texts") if x.strip()]
        p["portfolio_label"] = sec.get("portfolio_label", "portfolio").strip()
        p["portfolio_url"] = sec.get("portfolio_url", "").strip()
        p["instagram_label"] = sec.get("instagram_label", "instagram").strip()
        p["instagram_url"] = sec.get("instagram_url", "").strip()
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
        p["pricing_notes"] = sec.get("pricing_notes", [], "texts")
        p["ask"] = sec.get("ask", "")
        p["ask_subject"] = sec.get("ask_subject", "")
        p["cta_heading"] = sec.get("cta_heading", "")
        p["cta_phone"] = sec.get("cta_phone", "").strip()
        p["cta_email"] = sec.get("cta_email", site["email"]).strip()
        p["cta_button"] = sec.get("cta_button", "get in touch")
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


def theme_tag(site):
    """The colors, fonts and window timings, as CSS variables (they override assets/style.css)."""
    css = [f"--{k.replace('_', '-')}: {v}" for k, v in site["theme"].items()]
    css += [f"--win-open: {site['win_open']:g}ms", f"--win-close: {site['win_close']:g}ms"]
    css += [f"{k}: {v:g}ms" for k, v in site.get("anim_css", {}).items()]
    return f'<style id="kb-theme">:root {{ {"; ".join(css)}; }}</style>'


def settings_tag(site):
    """The settings assets/site.js reads (BIOS text, timings, background, window icons, old addresses)."""
    t = site["timing"]
    data = {"biosMs": t["biosMs"], "splashMs": t["splashMs"], "splashHoldMs": t["splashHoldMs"],
            "homeEnterMs": t["homeEnterMs"], "typing": t["typing"],
            "springMs": t["springMs"], "reelEnterMs": t["reelEnterMs"], "reelBurstMs": t["reelBurstMs"],
            "sectionMs": t["sectionMs"], "dialRestMs": t["dialRestMs"], "dialStepMs": t["dialStepMs"],
            "biosText": site["bios"], "background": site["background"],
            "icons": {p["id"]: p["icon"] for p in site["pages"]},
            "aliases": {old: p["id"] for p in site["pages"] for old in p["old_names"]}}
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    return f'<script type="application/json" id="kb-settings">{text}</script>'


def render_index(site, images):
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
    desc = f'\n  <meta name="description" content="{esc(h["description"])}">' if h["description"] else ""
    return f'''<!doctype html>
<!-- {NOTICE} -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>{esc(h["tab_title"])}</title>{desc}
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
  <script src="/assets/site.js" defer></script>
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
    box = ' class="intro-box"' if p["intro_outline"] else ""
    reach = []
    if p["cta_phone"]:
        tel = re.sub(r"[^\d+]", "", p["cta_phone"])
        reach.append(f'<a href="tel:{esc(tel)}"><span class="cta-label">phone</span>{esc(p["cta_phone"])}</a>')
    if p["cta_email"]:
        reach.append(f'<a href="{mailto(p["cta_email"], p["cta_subject"])}"><span class="cta-label">email</span>{esc(p["cta_email"])}</a>')

    # beside the logo: a few lines on its left (an email / phone number is a link), a button on its right
    def info_line(x):
        x = x.strip()
        if re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", x, re.I):
            return f'<a href="{mailto(x)}">{esc(x)}</a>'
        if re.fullmatch(r"[\d\s()+.-]{7,}", x) and len(re.sub(r"\D", "", x)) >= 7:
            return f'<a href="tel:{esc(re.sub(r"[^\d+]", "", x))}">{esc(x)}</a>'
        return inline(x)
    # icons on the logo's left (in the first section: they slide away with it): instagram,
    # portfolio, email
    form_on = bool(p["inquiry_heading"])
    reach_email = p["cta_email"] or p["email"]
    icons = []
    for kind, label, url in (("instagram", p["instagram_label"], p["instagram_url"]),
                             ("portfolio", p["portfolio_label"], p["portfolio_url"]),
                             ("email", "email", mailto(reach_email, p["cta_subject"]) if reach_email else "")):
        if label and url:
            new_tab = "" if kind == "email" else ' target="_blank" rel="noopener"'
            icons.append(f'<a class="hero-icon icon-{kind}" href="{esc(url)}"{new_tab} aria-label="{esc(label)}" title="{esc(label)}">{HERO_ICONS[kind]}</a>')
    hero_icons = ("\n            <nav class=\"hero-icons\" aria-label=\"Find me\">" + "".join(icons) + "</nav>") if icons else ""

    # four full-window sections, one after another: the reel, what I shoot, pricing, about me.
    # site.js turns them into a pager (one section at a time, dots at the top right);
    # without JavaScript they simply follow each other.
    sections = []
    sections.append(("shots", p["hero_title"], f'''<div class="hero-inner">
            <div class="shots-hero">
              {hero}
            </div>{hero_icons}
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
            </div>
          </div>'''))
    if p["pricing"]:
        cards = []
        for g in p["pricing"]:
            rows = "".join(f'<div><dt>{inline(a)}</dt><dd>{inline(b)}</dd></div>' for a, b in g["items"] if a.strip() or b.strip())
            note = f'\n                <p class="price-note">{inline(g["note"])}</p>' if g["note"] else ""
            cards.append(f'''              <article class="price-card">
                <h3>{inline(g["name"])}</h3>{note}
                <dl class="price-rows">{rows}</dl>
              </article>''')
        intro = f'\n            <p class="price-intro">{inline(p["pricing_intro"])}</p>' if p["pricing_intro"].strip() else ""
        fine = ("\n            <ul class=\"price-notes\">" + "".join(f"<li>{inline(x)}</li>" for x in p["pricing_notes"]) + "</ul>") if p["pricing_notes"] else ""
        sections.append(("pricing", p["pricing_heading"], f'''<div class="section-inner pricing-inner">
            <h2>{inline(p["pricing_heading"])}</h2>{intro}
            <div class="price-grid" style="--cards: {len(cards)}">
{chr(10).join(cards)}
            </div>{fine}
          </div>'''))
    # the contact block: the info lines (an email / phone number is a link), then the phone and
    # email, unless the lines already have them
    said = " ".join(p["hero_info"]).lower()
    digits = re.sub(r"\D", "", said)
    if p["cta_phone"] and re.sub(r"\D", "", p["cta_phone"]) in digits:
        reach = [r for r in reach if not r.startswith('<a href="tel:')]
    if p["cta_email"] and p["cta_email"].lower() in said:
        reach = [r for r in reach if not r.startswith('<a href="mailto:')]
    contact = ""
    if p["hero_info"]:
        contact += "\n              <p class=\"cta-info\">" + "<br>".join(info_line(x) for x in p["hero_info"]) + "</p>"
    if reach:
        contact += "\n              <p class=\"cta-contact\">" + "".join(reach) + "</p>"
    if form_on:                                # "get in touch" goes to the form; without one, it writes an email
        cta_btn = f'<a class="btn" href="#section-inquire" data-go-section="inquire">{esc(p["cta_button"])}</a>'
    else:
        cta_btn = f'<a class="btn" href="{mailto(p["email"], p["cta_subject"])}">{esc(p["cta_button"])}</a>'
    sections.append(("about", p["about_tab"], f'''<div class="section-inner about-inner">
            <div class="about-me">
              {p["intro_photo"]}
              <div>
                <h2 id="intro-heading">{inline(p["intro_heading"])}</h2>
                <div{box}>
{paragraphs(p["intro_text"], "                  ")}
                </div>
              </div>
            </div>
            <div class="shots-cta">
              <h2>{inline(p["cta_heading"])}</h2>{contact}
              {cta_btn}
            </div>
          </div>'''))
    if form_on:
        sections.append(("inquire", p["inquiry_heading"], inquiry_form(p)))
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
        </nav>
      </div>'''


HERO_ICONS = {   # the photos page's icons beside the logo: simple line icons (24×24), drawn in the text color
    "instagram": '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="3" width="18" height="18" rx="5"/>'
                 '<circle cx="12" cy="12" r="4.2"/><circle class="dot" cx="17.3" cy="6.7" r="1.15"/></svg>',
    "portfolio": '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2"/>'
                 '<circle cx="8.8" cy="10" r="1.7"/><path d="M3.5 17.5l5.2-5 3.8 3.6 3-2.8 5 4.6"/></svg>',
    "email": '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="5" width="18" height="14" rx="2"/>'
             '<path d="M3.8 6.6l8.2 6.6 8.2-6.6"/></svg>',
}


def inquiry_form(p):
    """The inquiry form. Netlify finds it in the built page (data-netlify) and keeps what's sent
    (Forms, in Netlify's dashboard, with an email to you for each one); site.js sends it without
    leaving the page and shows the thank-you message."""
    kinds = [re.sub(r"\s+", " ", s["name"]).strip() for s in p["services"]] + ["something else"]
    opts = "".join(f'<option>{esc(k)}</option>' for k in kinds)
    intro = f'\n            <p class="inquiry-intro">{inline(p["inquiry_intro"])}</p>' if p["inquiry_intro"].strip() else ""
    reach = p["cta_email"] or p["email"]
    return f'''<div class="section-inner inquiry-inner">
            <h2>{inline(p["inquiry_heading"])}</h2>{intro}
            <form class="inquiry-form" name="inquiry" method="POST" action="/" data-netlify="true" netlify-honeypot="company">
              <input type="hidden" name="form-name" value="inquiry">
              <p class="inquiry-trap" aria-hidden="true"><label>Leave this empty <input name="company" tabindex="-1" autocomplete="off"></label></p>
              <div class="inquiry-grid">
                <label class="field"><span>name <b aria-hidden="true">*</b></span><input name="name" required autocomplete="name"></label>
                <label class="field"><span>email <b aria-hidden="true">*</b></span><input name="email" type="email" required autocomplete="email"></label>
                <label class="field"><span>phone</span><input name="phone" type="tel" autocomplete="tel"></label>
                <label class="field"><span>kind of shoot</span><select name="shoot">{opts}</select></label>
                <label class="field"><span>date (if you have one)</span><input name="date" type="date"></label>
                <label class="field"><span>where</span><input name="location" placeholder="city or venue"></label>
                <label class="field field-wide"><span>tell me about it <b aria-hidden="true">*</b></span><textarea name="message" rows="4" required placeholder="who, what you have in mind, how many hours…"></textarea></label>
              </div>
              <div class="inquiry-send">
                <button class="btn" type="submit">{esc(p["inquiry_send"])}</button>
                <p class="inquiry-status" role="status" aria-live="polite"></p>
              </div>
            </form>
            <div class="inquiry-thanks" hidden tabindex="-1">
              <p>{inline(p["inquiry_thanks"])}</p>
            </div>
            <p class="inquiry-error" hidden>That didn't go through. Try again, or email me at <a href="{mailto(reach, p["cta_subject"])}">{esc(reach)}</a>.</p>
          </div>'''


def render_page(p, site, images):
    p = dict(p, email=site["email"])
    return f'''<!doctype html>
<!-- {NOTICE} -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{esc(p["tab_title"])}</title>
  <!-- This page opens as a window on the homepage. Without JavaScript it shows on its own. -->
  <script>location.replace("/#{p["id"]}");</script>
  {favicon_tag(site, images)}
  <link rel="stylesheet" href="/assets/style.css">
  {theme_tag(site)}
</head>
<body class="standalone">
  <div class="window sub-window">
    <div class="titlebar"><span class="title">{esc(p["title"])}</span><a class="close" href="/" aria-label="Back home">{CLOSE_X}</a></div>
    <div class="win-body">
{page_body(p)}
    </div>
  </div>
</body>
</html>
'''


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
              "# Client records for the shoot tracker: only the built pages in /track/ are published.",
              "/private/*    /404.html   404!"]
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------- the shoot tracker
# One private page per client, at /track/<code>/, from private/clients.toml: where their shoot
# is at, from the inquiry to the review. The code is random, so only someone with the link
# finds the page; search engines are told to leave it out.
TRACK_STEPS = [
    # (key, name, now: while it's the current step, done: once it's past, action: its button)
    ("inquiry", "inquiry", "Got your message! I'll get back to you soon.", "Got your message. Thanks for reaching out!", ""),
    ("quote", "quote", "I'm putting together your quote.", "Quote sent.", "see your quote"),
    ("contract", "contract", "Your contract is ready to sign.", "Contract signed.", "sign the contract"),
    ("deposit", "deposit", "A deposit holds your date (for weddings, a retainer).", "Deposit paid. Your date is booked!", "pay the deposit"),
    ("planning", "planning", "Tell me about the day: the timeline, the people, and the shots you can't miss.", "Plans made.", "fill out the questionnaire"),
    ("shoot", "shoot day", "Almost time! Check the details above, and text me if anything changes.", "Shot!", ""),
    ("editing", "editing", "I'm going through and editing your photos.", "Edited.", ""),
    ("final_payment", "final payment", "The rest is due before your gallery is delivered.", "Paid in full. Thank you!", "pay the balance"),
    ("gallery", "gallery", "Your photos are ready!", "Delivered.", "open your gallery"),
    ("review", "review", "If you have a minute, a review helps me a lot.", "Thank you so much for the review!", "leave a review"),
]
TRACK_KEYS = [s[0] for s in TRACK_STEPS]
CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"     # no 0/o, 1/l/i: easy to read out

CLIENTS_HEADER = """# The shoot tracker: one [[client]] block per client. Each gets a private page at
#   https://kev-bot.me/track/<code>/
# Make a new one with   python3 tools/build.py --new-client "Their Name"   (it picks a random code),
# fill it in, and build the site. Change `step` as things move along; send them the link once.
# This file is never published (kev-bot.me/private/ is blocked), but the built pages are, to
# anyone with the link: keep out of it anything you wouldn't email them.
#
# The steps, in order:
#   inquiry, quote, contract, deposit, planning, shoot, editing, final_payment, gallery, review
# step = "contract" means everything before the contract is done and the contract is up now;
# step = "complete" means all of it is done.
"""


def load_clients(notes):
    if not CLIENTS.exists():
        return []
    import tomllib
    try:
        with open(CLIENTS, "rb") as fh:
            data = tomllib.load(fh)
    except tomllib.TOMLDecodeError as e:
        notes.error(f"private/clients.toml couldn't be read: {e}")
        return []
    out, seen = [], set()
    for i, raw in enumerate(data.get("client", [])):
        sec = Section(raw, f"private/clients.toml, client {i + 1}", notes)
        c = {"code": sec.get("code", "", required=True).strip()}
        if c["code"] and not re.fullmatch(r"[a-z0-9]{8,32}", c["code"]):
            notes.error(f"{sec.where}: code should be 8 or more lowercase letters and numbers "
                        f'(make a new client with  python3 tools/build.py --new-client "Name").')
        if c["code"] in seen:
            notes.error(f"{sec.where}: the code {c['code']} is used twice.")
        seen.add(c["code"])
        c["name"] = sec.get("name", "", required=True)
        c["shoot"] = sec.get("shoot", "shoot").strip() or "shoot"
        when = raw.get("date", "")
        sec.used.add("date")
        if isinstance(when, datetime.datetime):
            when = when.date()
        if isinstance(when, str) and when.strip():
            try:
                when = datetime.date.fromisoformat(when.strip())
            except ValueError:
                notes.error(f"{sec.where}: date should look like  date = 2026-06-14")
                when = None
        c["date"] = when if isinstance(when, datetime.date) else None
        c["time"] = sec.get("time", "")
        c["location"] = sec.get("location", "")
        c["package"] = sec.get("package", "")
        c["gallery_by"] = sec.get("gallery_by", "")
        step = sec.get("step", "inquiry").strip()
        if step not in TRACK_KEYS + ["complete"]:
            notes.error(f'{sec.where}: step should be one of: {", ".join(TRACK_KEYS)}, or "complete".')
            step = "inquiry"
        c["step"] = len(TRACK_KEYS) if step == "complete" else TRACK_KEYS.index(step)
        for part in ("links", "notes"):
            vals = raw.get(part, {})
            sec.used.add(part)
            if not isinstance(vals, dict):
                notes.error(f"{sec.where}: {part} should be a [client.{part}] block.")
                vals = {}
            bad = [k for k in vals if k not in TRACK_KEYS]
            if bad:
                notes.error(f'{sec.where}, {part}: unknown step {", ".join(bad)} (the steps: {", ".join(TRACK_KEYS)}).')
            c[part] = {k: str(v).strip() for k, v in vals.items() if k in TRACK_KEYS and str(v).strip()}
        for k, url in c["links"].items():
            if not re.match(r"(https?://|mailto:|/)", url):
                notes.error(f"{sec.where}, links: {k} should be a web address (https://…).")
        sec.finish()
        out.append(c)
    return out


def new_client(name):
    """Add a client to private/clients.toml with a fresh random code; returns the code."""
    import secrets
    code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(10))
    CLIENTS.parent.mkdir(exist_ok=True)
    head = "" if CLIENTS.exists() else CLIENTS_HEADER
    block = (f'\n[[client]]\ncode = "{code}"\nname = {json.dumps(name)}\n'
             f'shoot = "shoot"             # wedding, engagement, portraits…\n'
             f'# date = 2026-06-14\n# time = "4:00 – 10:00 pm"\n# location = ""\n# package = ""\n'
             f'step = "inquiry"            # where they are now (see the list at the top), or "complete"\n'
             f'# gallery_by = "mid July"     # when the gallery should be ready (shown while editing)\n'
             f'[client.links]              # a button per step: quote, contract, deposit, planning, final_payment, gallery, review\n'
             f'[client.notes]              # a short note under a step, by step (optional)\n')
    with open(CLIENTS, "a", encoding="utf-8", newline="\n") as fh:
        fh.write(head + block)
    return code


def ics_link(c):
    """An "add to calendar" file for the shoot day (all day; the time goes in the notes)."""
    d = c["date"]
    day, end = d.strftime("%Y%m%d"), (d + datetime.timedelta(days=1)).strftime("%Y%m%d")

    def x(s):
        return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")
    desc = " · ".join(t for t in (c["time"], c["package"]) if t)
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//kev-bot.me//tracker//EN", "BEGIN:VEVENT",
             f"UID:{c['code']}@kev-bot.me", f"DTSTAMP:{day}T000000Z", f"DTSTART;VALUE=DATE:{day}", f"DTEND;VALUE=DATE:{end}",
             "SUMMARY:" + x(f"{c['shoot']} with kev_bot's shots!")]
    if c["location"]:
        lines.append("LOCATION:" + x(c["location"]))
    if desc:
        lines.append("DESCRIPTION:" + x(desc))
    lines += ["END:VEVENT", "END:VCALENDAR"]
    return "data:text/calendar;charset=utf-8," + urllib.parse.quote("\r\n".join(lines) + "\r\n")


def render_track(c, site, images):
    shots = next((p for p in site["pages"] if p["type"] == "photos"), None)
    logo = ""
    if shots and shots.get("logo"):
        L = shots["logo"]
        size = f' width="{L.w}" height="{L.h}"' if L.w else ""
        logo = f'<img class="track-logo" src="{esc(L.url)}" alt="{esc(shots["logo_alt"])}"{size}>'
    email = (shots and shots.get("cta_email")) or site["email"]
    phone = shots.get("cta_phone", "") if shots else ""
    first = re.split(r"\s*(?:&|,|\band\b)\s*|\s+", c["name"].strip())[0] or "there"
    n, at = len(TRACK_STEPS), c["step"]

    # the shoot's details
    facts = []
    if c["date"]:
        d = c["date"]
        facts.append(("date", f'{d.strftime("%A")}, {d.strftime("%B")} {d.day}, {d.year}'
                              f' <span class="track-countdown" data-date="{d.isoformat()}"></span>'))
    for key, label in (("time", "time"), ("location", "where"), ("package", "package")):
        if c[key]:
            facts.append((label, inline(c[key])))
    details = ""
    if facts:
        rows = "".join(f"<div><dt>{esc(k)}</dt><dd>{v}</dd></div>" for k, v in facts)
        cal = ""
        if c["date"] and at < TRACK_KEYS.index("editing"):
            cal = (f'\n          <a class="track-cal" href="{ics_link(c)}" '
                   f'download="{re.sub(r'[^a-z0-9]+', '-', c['shoot'].lower()).strip('-') or 'shoot'}-kev-bot.ics">add to calendar</a>')
        details = (f'\n      <section class="track-card" aria-label="Your {esc(c["shoot"])}">'
                   f'\n          <dl class="track-facts">{rows}</dl>{cal}\n      </section>')

    # the steps
    items = []
    for i, (key, name, now, done, action) in enumerate(TRACK_STEPS):
        state = "done" if i < at else "now" if i == at else "next"
        text = done if state == "done" else now if state == "now" else ""
        if key == "editing" and state == "now" and c["gallery_by"]:
            text += f" Your gallery should be ready by {esc(c['gallery_by'])}."
        link = c["links"].get(key, "")
        btn = ""
        if link and action and state != "next":
            label = action if state == "now" else ("open your gallery" if key == "gallery" else "view")
            cls = "btn track-btn" if (state == "now" or key == "gallery") else "track-link"
            ext = "" if link.startswith("/") else ' target="_blank" rel="noopener noreferrer"'
            btn = f'\n              <a class="{cls}" href="{esc(link)}"{ext}>{esc(label)}</a>'
        note = c["notes"].get(key, "")
        note_html = f'\n              <p class="track-note">{inline(note)}</p>' if note and state != "next" else ""
        mark = "✓" if state == "done" else str(i + 1)
        cur = ' aria-current="step"' if state == "now" else ""
        said = {"done": "done", "now": "current step", "next": "coming up"}[state]
        body = f"\n              <p>{text}</p>" if text else ""
        items.append(f'''          <li class="track-step is-{state}"{cur}>
            <span class="track-mark" aria-hidden="true">{mark}</span>
            <div class="track-text">
              <h3>{esc(name)}<span class="sr-only"> ({said})</span></h3>{body}{btn}{note_html}
            </div>
          </li>''')
    pct = round(100 * min(at, n) / n)
    status = "all done. Thank you!" if at >= n else f"step {at + 1} of {n}: {TRACK_STEPS[at][1]}"
    reach = []
    if email:
        reach.append(f'<a href="{mailto(email, "About my " + c["shoot"])}">{esc(email)}</a>')
    if phone:
        reach.append(f'<a href="tel:{esc(re.sub(r"[^0-9+]", "", phone))}">{esc(phone)}</a>')
    steps = "\n".join(items)
    return f'''<!doctype html>
<!-- {NOTICE} -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="referrer" content="no-referrer">
  <title>your {esc(c["shoot"])} · kev_bot's shots!</title>
  {favicon_tag(site, images)}
  <link rel="stylesheet" href="/assets/style.css">
  <link rel="stylesheet" href="/assets/tracker.css">
  {theme_tag(site)}
</head>
<body class="tracker">
  <main class="window track-window">
    <div class="titlebar"><span class="title">kev_bot's shots! · your {esc(c["shoot"])}</span><a class="close" href="/" aria-label="Go to kev-bot.me">{CLOSE_X}</a></div>
    <div class="track-body">
      <header class="track-head">
        {logo}
        <div>
          <h1>hey {esc(first)}!</h1>
          <p>Here's where your {esc(c["shoot"])} is at.</p>
        </div>
      </header>{details}
      <section class="track-progress" aria-label="Progress">
        <p class="track-status">{esc(status)}</p>
        <div class="track-bar" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="{n}" aria-valuenow="{min(at, n)}"><span style="width: {pct}%"></span></div>
        <ol class="track-steps">
{steps}
        </ol>
      </section>
      <footer class="track-foot">
        <p>Questions? {" · ".join(reach)}</p>
        <p><a href="/">kev-bot.me</a></p>
      </footer>
    </div>
  </main>
  <script>
    // "(in 12 days)" after the date, worked out on the day the page is opened
    for (const el of document.querySelectorAll(".track-countdown")) {{
      const [y, m, d] = el.dataset.date.split("-").map(Number);
      const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      const days = Math.round((Date.UTC(y, m - 1, d) - today) / 864e5);
      el.textContent = days > 1 ? `(in ${{days}} days)` : days === 1 ? "(tomorrow!)" : days === 0 ? "(today!)" : "";
    }}
  </script>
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
             ROOT / "_redirects": render_redirects(site)}
    for p in site["pages"]:
        files[ROOT / p["id"] / "index.html"] = render_page(p, site, images)
    clients = load_clients(notes)
    if notes.errors:
        return False, notes
    for c in clients:
        files[ROOT / "track" / c["code"] / "index.html"] = render_track(c, site, images)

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
    keep_codes = {c["code"] for c in clients}
    track = ROOT / "track"
    if track.is_dir():                   # tracker pages of clients no longer in private/clients.toml
        for d in sorted(track.iterdir()):
            f = d / "index.html"
            if d.is_dir() and d.name not in keep_codes and f.is_file() and file_state(f)[0] == "ours":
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
    for f in [CONFIG, CLIENTS, Path(__file__), OPTIMIZER]:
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
    ap.add_argument("--new-client", metavar="NAME", help="add a client to the shoot tracker (private/clients.toml) and print their link")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(errors="replace")   # old Windows consoles can't print every character
        except Exception:
            pass
    if args.new_client:
        code = new_client(args.new_client)
        print(f"Added {args.new_client} to private/clients.toml. Fill it in and build the site; their page:\n"
              f"  https://kev-bot.me/track/{code}/")
        return
    if args.preview:
        preview(args.port, not args.no_open)
        return
    sys.exit(0 if run(check=args.check, force=args.force) else 1)


if __name__ == "__main__":
    main()
