#!/usr/bin/env python3
"""
A point-and-click editor for site.toml. It runs on your own computer only.

    python3 tools/editor.py

Your browser opens the editor (http://localhost:8001). Every setting in site.toml is there
as a form, plus:
  - a photo library: drop photos in to add them to your originals/ folder
  - a live preview of the site next to the form
  - "Save & apply" (or Ctrl+S / Cmd+S): writes site.toml and builds the site, exactly like
    python3 tools/build.py, then shows what happened (and any typo, before anything is saved)
Then commit and push as usual. Ctrl+C in this window stops the editor.

Only this computer can reach it: nothing on your network or the internet can. Saving
rewrites site.toml in its standard layout (notes you added by hand aren't kept); the
version before each save is kept as site.toml.bak.

    --port 8001        the editor's port (the site preview uses 8000, or the next free one)
    --no-open          don't open a browser tab
"""
import argparse
import hashlib
import io
import json
import mimetypes
import re
import secrets
import shutil
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import build        # noqa: E402  (tools/build.py)
import sitetoml     # noqa: E402  (tools/sitetoml.py)

UI = HERE / "editor"
CONFIG = build.CONFIG
BACKUP = build.ROOT / "site.toml.bak"
TOKEN = secrets.token_urlsafe(24)       # only the editor page knows it
LOCK = threading.Lock()
MAX_UPLOAD = 400 * 1024 * 1024
VARIANT = re.compile(r"\.\d+w\.jpg$", re.I)
VIEWABLE = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"}
_thumbs = {}


def load_toml():
    try:
        import tomllib
    except ImportError:
        import tomli as tomllib     # build.py has already explained how to install it if missing
    return tomllib


def sha(data):
    return hashlib.sha256(data).hexdigest()


def originals_dir(cfg=None):
    if cfg is None:
        try:
            cfg = load_toml().loads(CONFIG.read_text(encoding="utf-8"))
        except Exception:
            cfg = {}
    folder = cfg.get("originals", "originals") if isinstance(cfg.get("originals", ""), str) else "originals"
    p = Path(folder or "originals").expanduser()
    return p if p.is_absolute() else build.ROOT / p


# ---------------------------------------------------------------- photos
def image_list():
    out = []
    orig = originals_dir()
    if orig.is_dir():
        for f in sorted(orig.rglob("*"), key=lambda f: f.relative_to(orig).as_posix().lower()):
            ext = f.suffix.lower()
            if f.is_file() and not f.name.startswith(".") and ext in build.PHOTO_TYPES | build.GRAPHIC_TYPES:
                out.append({"ref": f.relative_to(orig).as_posix(), "name": f.name, "where": "originals",
                            "kind": "graphic" if ext in (".png", ".gif", ".svg", ".ico") else "photo",
                            "size": f.stat().st_size, "web": build.web_name(f.name)})
    if build.IMG_DIR.is_dir():
        for f in sorted(build.IMG_DIR.iterdir(), key=lambda f: f.name.lower()):
            if f.is_file() and f.suffix.lower() in build.GRAPHIC_TYPES and not VARIANT.search(f.name):
                out.append({"ref": f.name, "name": f.name, "where": "site",
                            "kind": "photo" if f.suffix.lower() in (".jpg", ".jpeg") else "graphic",
                            "size": f.stat().st_size, "web": f.name})
    return out


def resolve(ref):
    """The file a site.toml photo/logo name points at (originals first, like the build), or None."""
    ref = (ref or "").strip()
    if not ref:
        return None
    if ref.startswith("/"):
        p = (build.ROOT / ref.lstrip("/")).resolve()
        return p if p.is_file() and build.ROOT in p.parents else None
    notes = build.Notes()
    imgs = build.Images(str(originals_dir()), notes, check=True)
    src = imgs.original(ref)
    if src:
        return src
    for name in (build.web_name(Path(ref).name), Path(ref).name, build.safe_name(Path(ref).name)):
        p = build.IMG_DIR / name
        if p.is_file():
            return p
    p = build.ROOT / "assets" / ref
    return p if p.is_file() else None


def thumbnail(path):
    """(bytes, content type) for a small preview of an image file."""
    small = path.with_name(path.stem + ".480w.jpg") if path.parent == build.IMG_DIR else None
    if small and small.is_file():
        path = small
    key = (str(path), path.stat().st_mtime_ns)
    if key in _thumbs:
        return _thumbs[key]
    result = None
    if path.suffix.lower() == ".svg":
        result = (path.read_bytes(), "image/svg+xml")
    else:
        try:
            from PIL import Image, ImageOps
            try:
                from pillow_heif import register_heif_opener
                register_heif_opener()
            except ImportError:
                pass
            with Image.open(path) as im:
                im = ImageOps.exif_transpose(im)
                im.thumbnail((480, 480))
                buf = io.BytesIO()
                if im.mode in ("RGBA", "LA", "P", "PA"):
                    im.convert("RGBA").save(buf, "PNG")
                    result = (buf.getvalue(), "image/png")
                else:
                    im.convert("RGB").save(buf, "JPEG", quality=82)
                    result = (buf.getvalue(), "image/jpeg")
        except Exception:
            if path.suffix.lower() in VIEWABLE and path.stat().st_size < 30 * 1024 * 1024:
                result = (path.read_bytes(), mimetypes.guess_type(path.name)[0] or "application/octet-stream")
    if result:
        if len(_thumbs) > 400:
            _thumbs.clear()
        _thumbs[key] = result
    return result


def save_upload(name, data):
    name = Path(name.replace("\\", "/")).name.strip()
    ext = Path(name).suffix.lower()
    if not name or name.startswith(".") or ext not in build.PHOTO_TYPES | build.GRAPHIC_TYPES:
        raise ValueError("That isn't a photo or image file (jpg, png, heic, webp, gif, svg…).")
    folder = originals_dir()
    folder.mkdir(parents=True, exist_ok=True)
    target, n = folder / name, 2
    while target.exists():
        if target.read_bytes() == data:
            return target.relative_to(folder).as_posix()   # the same file is already there
        target = folder / f"{Path(name).stem} ({n}){ext}"
        n += 1
    target.write_bytes(data)
    return target.relative_to(folder).as_posix()


# ---------------------------------------------------------------- reading + saving site.toml
def state():
    raw = CONFIG.read_bytes() if CONFIG.exists() else b""
    out = {"hash": sha(raw), "schema": sitetoml.schema(), "icons": build.ICONS, "images": image_list(),
           "pageTypes": build.PAGE_TYPES}
    try:
        out["config"] = sitetoml.to_json(load_toml().loads(raw.decode("utf-8")))
        out["outOfDate"] = drift()
    except Exception as e:
        out["config"] = None
        out["parseError"] = str(e)
    return out


def apply_now():
    """Build the site from site.toml as it is (after it was changed outside the editor)."""
    with LOCK:
        try:
            ok, notes = build.build()
        except build.BuildError as e:
            return {"ok": False, "saved": True, "errors": [str(e)], "warnings": [], "waiting": [], "done": [], "changed": [], "removed": []}
    return {"ok": ok and not notes.errors, "saved": True, **notes_json(notes)}


def drift():
    """Files that don't match site.toml (it was changed without being applied). [] = in step."""
    try:
        with LOCK:
            _, notes = build.build(check=True)
    except Exception:
        return []
    return list(notes.changed) + [f"{r} (to remove)" for r in notes.removed]


def notes_json(notes):
    return {"errors": notes.errors, "warnings": notes.warnings, "waiting": notes.waiting,
            "done": notes.done, "changed": getattr(notes, "changed", []), "removed": getattr(notes, "removed", [])}


def clean(v):
    """Drop empty (null) values: TOML has no such thing, and a missing setting means "use the default"."""
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items() if x is not None}
    if isinstance(v, list):
        return [clean(x) for x in v if x is not None]
    return v


def save(config, base, force):
    tomllib = load_toml()
    config = clean(config)
    with LOCK:
        current = CONFIG.read_bytes() if CONFIG.exists() else b""
        if not force and base != sha(current):
            return 409, {"conflict": True, "error": "site.toml was changed outside the editor since it was loaded."}
        text = sitetoml.dump(config)
        try:
            if tomllib.loads(text) != config:
                return 500, {"error": "The editor couldn't write these settings back exactly; nothing was saved."}
        except Exception as e:
            return 500, {"error": f"The editor made an unreadable file ({e}); nothing was saved."}
        # check first: a mistake means nothing is written
        notes = build.Notes()
        build.read_site(config, build.Images(str(originals_dir(config)), notes, check=True), notes)
        if notes.errors:
            return 200, {"ok": False, "saved": False, **notes_json(notes)}
        if current:
            BACKUP.write_bytes(current)
        with open(CONFIG, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        new_hash = sha(CONFIG.read_bytes())
        try:
            ok, notes = build.build()
        except build.BuildError as e:
            return 200, {"ok": False, "saved": True, "hash": new_hash, "errors": [str(e)], "warnings": [], "waiting": [],
                         "done": [], "changed": [], "removed": []}
        return 200, {"ok": ok and not notes.errors, "saved": True, "hash": new_hash, **notes_json(notes)}


# ---------------------------------------------------------------- the web server
class Editor(BaseHTTPRequestHandler):
    server_version = "kev-bot-editor"
    allowed_hosts = set()
    site_url = ""

    def log_message(self, *args):
        pass

    def send(self, code, body, ctype="application/json; charset=utf-8", cache=False):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "private, max-age=300" if cache else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def guard(self, need_token=True):
        """Only this computer's own browser, through the editor page."""
        if self.headers.get("Host", "") not in self.allowed_hosts:
            self.send(403, {"error": "The editor only answers on localhost."})
            return False
        if need_token:
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            given = self.headers.get("X-Editor-Token") or (q.get("t") or [""])[0]
            if not secrets.compare_digest(given, TOKEN):
                self.send(403, {"error": "Reload the editor page."})
                return False
        return True

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        path = url.path
        if path in ("/", "/index.html"):
            if not self.guard(need_token=False):
                return
            page = (UI / "index.html").read_text(encoding="utf-8")
            page = page.replace("__TOKEN__", TOKEN).replace("__SITE__", self.site_url)
            return self.send(200, page, "text/html; charset=utf-8")
        if path.startswith("/editor/"):
            if not self.guard(need_token=False):
                return
            f = (UI / path[len("/editor/"):]).resolve()
            if UI.resolve() not in f.parents or not f.is_file():
                return self.send(404, {"error": "not found"})
            return self.send(200, f.read_bytes(), mimetypes.guess_type(f.name)[0] or "application/octet-stream")
        if not self.guard():
            return
        q = urllib.parse.parse_qs(url.query)
        if path == "/api/state":
            return self.send(200, state())
        if path == "/api/images":
            return self.send(200, image_list())
        if path == "/api/thumb":
            p = resolve((q.get("ref") or [""])[0])
            t = thumbnail(p) if p else None
            return self.send(200, t[0], t[1], cache=True) if t else self.send(404, {"error": "no preview"})
        return self.send(404, {"error": "not found"})

    def do_POST(self):
        if not self.guard():
            return
        url = urllib.parse.urlsplit(self.path)
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_UPLOAD:
            return self.send(413, {"error": "That file is too big."})
        body = self.rfile.read(length) if length else b""
        if url.path == "/api/save":
            try:
                req = json.loads(body.decode("utf-8"))
            except ValueError:
                return self.send(400, {"error": "bad request"})
            try:
                code, out = save(req.get("config") or {}, req.get("base"), bool(req.get("force")))
            except Exception as e:     # never leave the page hanging
                code, out = 500, {"error": f"Saving failed: {e}"}
            return self.send(code, out)
        if url.path == "/api/apply":
            return self.send(200, apply_now())
        if url.path == "/api/upload":
            name = urllib.parse.parse_qs(url.query).get("name", [""])[0]
            try:
                ref = save_upload(name, body)
            except (ValueError, OSError) as e:
                return self.send(400, {"error": str(e)})
            return self.send(200, {"ref": ref, "images": image_list()})
        return self.send(404, {"error": "not found"})


def main():
    ap = argparse.ArgumentParser(description="A point-and-click editor for site.toml (see the top of this file).")
    ap.add_argument("--port", type=int, default=8001)
    ap.add_argument("--no-open", action="store_true", help="don't open a browser tab")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(errors="replace")
        except Exception:
            pass
    try:
        load_toml()
    except ImportError:
        print("The editor needs Python 3.11 or newer, or the tomli library:\n  python3 -m pip install --user tomli")
        sys.exit(1)

    site, site_url = build.site_server(8000 if args.port != 8000 else 8002)
    server = None
    for port in range(args.port, args.port + 20):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), Editor)
            break
        except OSError:
            continue
    if not server:
        print(f"Couldn't start the editor: ports {args.port}-{args.port + 19} are all busy.")
        sys.exit(1)
    port = server.server_address[1]
    Editor.allowed_hosts = {f"localhost:{port}", f"127.0.0.1:{port}"}
    Editor.site_url = site_url or ""
    url = f"http://localhost:{port}/"
    print(f"Editor:       {url}")
    if site_url:
        print(f"Site preview: {site_url}")
    print("Only this computer can open these. Ctrl+C stops the editor.\n")
    if not args.no_open:
        try:
            import webbrowser
            webbrowser.open(url)
        except Exception:
            pass
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEditor stopped.")
    finally:
        server.server_close()
        if site:
            site.shutdown()


if __name__ == "__main__":
    main()
