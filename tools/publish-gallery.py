#!/usr/bin/env python3
"""Publish and manage private photo galleries on kev-bot.me/shots/<slug>.

Hybrid storage:
  - Fast web copies (480w thumb + 2048w web) upload to Cloudflare R2 via api.kev-bot.me.
  - Full-res originals live on Google Drive (either pass an existing shared folder with
    --drive-folder, or pass --upload-drive to upload originals directly via Drive API).
  - Subfolders inside the input folder automatically become gallery Scenes.

Examples:
  export KBSP_TRACKER_KEY="your-worker-secret"

  # Publish with an existing shared Google Drive folder for full-res originals:
  python3 tools/publish-gallery.py publish ~/Pictures/RodrigoShoko \\
      --title "Rodrigo & Shoko" \\
      --date "June 14, 2026" \\
      --location "Laguna Beach, CA" \\
      --note "Thank you both for letting me capture your day!" \\
      --drive-folder "https://drive.google.com/drive/folders/..."

  # Publish and automatically upload full-res originals to Google Drive too:
  python3 tools/publish-gallery.py publish ~/Pictures/RodrigoShoko \\
      --title "Rodrigo & Shoko" --upload-drive

  # List published galleries:
  python3 tools/publish-gallery.py list

  # View friends' submitted favorites (name, email, note, photo filenames):
  python3 tools/publish-gallery.py favorites rodrigo-shoko-8f2a9c10

  # Delete a gallery and its R2 web copies:
  python3 tools/publish-gallery.py delete rodrigo-shoko-8f2a9c10
"""

from __future__ import annotations

import argparse
import concurrent.futures
import io
import json
import os
import re
import secrets
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_API = "https://api.kev-bot.me"
SITE_URL = "https://kev-bot.me"
CONFIG_DIR = Path.home() / ".config" / "kbsp-gallery"
CONFIG_FILE = CONFIG_DIR / "config.json"
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
THUMB_LONG = 480
WEB_LONG = 2048


def load_config() -> dict:
    if CONFIG_FILE.exists():
        try:
            return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def get_key(args) -> str:
    key = getattr(args, "key", None) or os.environ.get("KBSP_TRACKER_KEY") or load_config().get("key", "")
    if not key:
        sys.exit(
            "Missing API key. Set KBSP_TRACKER_KEY in your shell, pass --key <TRACKER_KEY>, "
            f'or save {{"key": "..."}} to {CONFIG_FILE}'
        )
    return key.strip()


def get_api(args) -> str:
    return (getattr(args, "api", None) or os.environ.get("KBSP_API_URL") or load_config().get("api") or DEFAULT_API).rstrip("/")


def _ssl_context() -> ssl.SSLContext | None:
    try:
        import certifi
    except ImportError:
        return None
    return ssl.create_default_context(cafile=certifi.where())


def api_request(api: str, key: str, method: str, path: str, body: bytes | None = None, headers: dict | None = None) -> dict:
    url = f"{api}{path}"
    hdrs = {
        "Authorization": f"Bearer {key}",
        "User-Agent": "kbsp-publish-gallery/1.0",
        **(headers or {}),
    }
    req = urllib.request.Request(url, data=body, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60, context=_ssl_context()) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {e.code} {method} {path}: {detail}") from e


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:40] or "gallery"


def make_secret_slug(title: str) -> str:
    return f"{slugify(title)}-{secrets.token_hex(4)}"


def format_exif(img) -> str:
    try:
        exif = img.getexif()
        if not exif:
            return ""
        sub = exif.get_ifd(0x8769) or {}
        parts = []
        fl = sub.get(37386)  # FocalLength
        if fl:
            val = float(fl)
            parts.append(f"{int(round(val))}mm")
        fn = sub.get(33437)  # FNumber
        if fn:
            parts.append(f"f/{float(fn):.1f}".replace(".0", ""))
        et = sub.get(33434)  # ExposureTime
        if et:
            v = float(et)
            if 0 < v < 1:
                parts.append(f"1/{int(round(1 / v))}s")
            elif v >= 1:
                parts.append(f"{v:.1f}s".replace(".0s", "s"))
        iso = sub.get(34855)  # ISOSpeedRatings
        if iso:
            if isinstance(iso, (tuple, list)):
                iso = iso[0]
            parts.append(f"ISO {int(iso)}")
        return " · ".join(parts)
    except Exception:
        return ""


def resize_jpeg(img, long_edge: int, quality: int) -> bytes:
    copy = img.copy()
    copy.thumbnail((long_edge, long_edge))
    if copy.mode not in ("RGB", "L"):
        copy = copy.convert("RGB")
    buf = io.BytesIO()
    copy.save(buf, format="JPEG", quality=quality, optimize=True, progressive=True)
    return buf.getvalue()


def collect_photos(folder: Path) -> tuple[list[str], list[tuple[Path, str]]]:
    """Scan folder for images. Immediate subfolders become Scenes."""
    if not folder.is_dir():
        sys.exit(f"Folder not found: {folder}")
    items: list[tuple[Path, str]] = []
    scenes: list[str] = []

    top_files = sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS and not p.name.startswith("."))
    subdirs = sorted(d for d in folder.iterdir() if d.is_dir() and not d.name.startswith("."))

    if top_files:
        scene = "Highlights" if subdirs else ""
        if scene:
            scenes.append(scene)
        for p in top_files:
            items.append((p, scene))

    for d in subdirs:
        imgs = sorted(p for p in d.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXTS and not p.name.startswith("."))
        if imgs:
            scenes.append(d.name)
            for p in imgs:
                items.append((p, d.name))

    if not items:
        sys.exit(f"No JPG/PNG/WebP photos found in {folder}")
    return scenes, items


def upload_to_google_drive(folder_title: str, items: list[tuple[Path, str]]) -> tuple[str, dict[Path, str]]:
    """Optional Google Drive API uploader for full-res originals."""
    try:
        from google.auth.transport.requests import Request
        from google.oauth2.credentials import Credentials
        from google_auth_oauthlib.flow import InstalledAppFlow
        from googleapiclient.discovery import build
        from googleapiclient.http import MediaFileUpload
    except ImportError:
        sys.exit(
            "To use --upload-drive, install Google Drive libraries once:\n"
            "  pip install google-api-python-client google-auth-oauthlib\n"
            f"and place your OAuth desktop credentials at {CONFIG_DIR / 'credentials.json'}.\n"
            "Or upload the folder to Google Drive manually and pass --drive-folder <shared-url>."
        )

    scopes = ["https://www.googleapis.com/auth/drive.file"]
    creds_path = CONFIG_DIR / "credentials.json"
    token_path = CONFIG_DIR / "drive_token.json"
    if not creds_path.exists():
        sys.exit(f"Missing Google OAuth credentials at {creds_path}")

    creds = Credentials.from_authorized_user_file(str(token_path), scopes) if token_path.exists() else None
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        else:
            flow = InstalledAppFlow.from_client_secrets_file(str(creds_path), scopes)
            creds = flow.run_local_server(port=0)
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        token_path.write_text(creds.to_json(), encoding="utf-8")

    service = build("drive", "v3", credentials=creds)
    folder_meta = {"name": f"KBSP Gallery — {folder_title}", "mimeType": "application/vnd.google-apps.folder"}
    created = service.files().create(body=folder_meta, fields="id, webViewLink").execute()
    folder_id = created["id"]
    folder_url = created.get("webViewLink") or f"https://drive.google.com/drive/folders/{folder_id}"

    # Make folder readable by anyone with the unlisted link
    service.permissions().create(fileId=folder_id, body={"type": "anyone", "role": "reader"}).execute()
    print(f"Google Drive folder created: {folder_url}")

    drive_ids: dict[Path, str] = {}
    for idx, (path, _scene) in enumerate(items, 1):
        print(f"  [Drive {idx}/{len(items)}] Uploading {path.name}…")
        media = MediaFileUpload(str(path), mimetype="image/jpeg", resumable=True)
        f = service.files().create(body={"name": path.name, "parents": [folder_id]}, media_body=media, fields="id").execute()
        drive_ids[path] = f["id"]

    return folder_url, drive_ids


def cmd_publish(args):
    try:
        from PIL import Image, ImageOps
    except ImportError:
        sys.exit("Pillow is required. Install it with: pip install Pillow")

    key = get_key(args)
    api = get_api(args)
    folder = Path(args.folder).expanduser().resolve()
    scenes, items = collect_photos(folder)
    slug = (args.slug or make_secret_slug(args.title)).lower()

    drive_folder_url = (args.drive_folder or "").strip()
    drive_ids: dict[Path, str] = {}
    if args.upload_drive:
        drive_folder_url, drive_ids = upload_to_google_drive(args.title, items)

    print(f"Preparing {len(items)} photos for '{args.title}' (slug: {slug})…")
    prepared = []
    for i, (path, scene) in enumerate(items, 1):
        pid = f"p{i:04d}"
        with Image.open(path) as raw_img:
            exif_str = format_exif(raw_img)
            img = ImageOps.exif_transpose(raw_img)
            w, h = img.size
            thumb_bytes = resize_jpeg(img, THUMB_LONG, quality=82)
            web_bytes = resize_jpeg(img, WEB_LONG, quality=88)
        prepared.append({
            "id": pid,
            "name": path.name,
            "scene": scene,
            "w": w,
            "h": h,
            "exif": exif_str,
            "drive_id": drive_ids.get(path, ""),
            "thumb_bytes": thumb_bytes,
            "web_bytes": web_bytes,
        })

    print(f"Uploading web & thumbnail copies to Cloudflare R2 ({api})…")

    def upload_one(item):
        hdrs = {"Content-Type": "image/jpeg", "X-File-Name": item["name"]}
        api_request(api, key, "PUT", f"/gallery/{slug}/photo/{item['id']}?size=thumb", item["thumb_bytes"], hdrs)
        api_request(api, key, "PUT", f"/gallery/{slug}/photo/{item['id']}?size=web", item["web_bytes"], hdrs)
        return item["name"]

    done = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        for name in pool.map(upload_one, prepared):
            done += 1
            print(f"  [{done}/{len(prepared)}] {name}")

    cover_id = prepared[0]["id"]
    if args.cover:
        match = next((p["id"] for p in prepared if p["name"].lower() == args.cover.lower()), None)
        if match:
            cover_id = match

    manifest = {
        "title": args.title,
        "date": args.date or "",
        "location": args.location or "",
        "note": args.note or "",
        "cover_id": cover_id,
        "drive_folder_url": drive_folder_url,
        "expires_at": args.expires or "",
        "theme": args.theme or "",
        "scenes": scenes,
        "photos": [
            {k: p[k] for k in ("id", "name", "scene", "w", "h", "exif", "drive_id")}
            for p in prepared
        ],
    }

    api_request(
        api,
        key,
        "PUT",
        f"/gallery/{slug}",
        json.dumps(manifest).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    print("\nPublished!")
    print(f"  Private link: {SITE_URL}/shots/{slug}")
    if drive_folder_url:
        print(f"  Full-res Drive: {drive_folder_url}")


def cmd_list(args):
    key = get_key(args)
    api = get_api(args)
    res = api_request(api, key, "GET", "/gallery")
    galleries = res.get("galleries") or []
    if not galleries:
        print("No galleries published yet.")
        return
    for g in galleries:
        print(f"- {g['slug']}  |  {g['title']}  ({g['photo_count']} photos, {g['favorites_count']} fav lists)")
        print(f"  {SITE_URL}/shots/{g['slug']}")


def cmd_favorites(args):
    key = get_key(args)
    api = get_api(args)
    slug = args.slug.lower()
    gal = api_request(api, key, "GET", f"/gallery/{slug}")
    id_to_name = {p["id"]: p["name"] for p in (gal.get("photos") or [])}
    res = api_request(api, key, "GET", f"/gallery/{slug}/favorites")
    subs = res.get("submissions") or []
    if not subs:
        print(f"No favorites submitted yet for {slug}.")
        return
    print(f"Favorites for {gal.get('title', slug)} ({len(subs)} submissions):\n")
    for s in subs:
        names = [id_to_name.get(pid, pid) for pid in (s.get("photo_ids") or [])]
        print(f"From: {s['name']} <{s['email']}>  ({s['created'][:10]})")
        if s.get("note"):
            print(f"Note: {s['note']}")
        print(f"Photos ({len(names)}): {', '.join(names)}\n")


def cmd_delete(args):
    key = get_key(args)
    api = get_api(args)
    slug = args.slug.lower()
    res = api_request(api, key, "DELETE", f"/gallery/{slug}")
    print(f"Deleted {slug}: {res.get('deleted')}")


def main():
    ap = argparse.ArgumentParser(description="Publish private photo galleries to kev-bot.me/shots/<slug>")
    ap.add_argument("--api", help=f"API base URL (default: {DEFAULT_API})")
    ap.add_argument("--key", help="TRACKER_KEY secret (or set KBSP_TRACKER_KEY env var)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("publish", help="Resize & publish a folder of photos as a private gallery")
    p.add_argument("folder", help="Folder of exported photos (subfolders become Scenes)")
    p.add_argument("--title", required=True, help="Gallery title shown on the cover hero")
    p.add_argument("--date", default="", help="Shoot date text (e.g. 'June 14, 2026')")
    p.add_argument("--location", default="", help="Location text (e.g. 'Laguna Beach, CA')")
    p.add_argument("--note", default="", help="Short personal note shown on the cover")
    p.add_argument("--slug", default="", help="Optional custom slug (default: auto-generated secret link)")
    p.add_argument("--cover", default="", help="Optional filename to use as the cover hero photo")
    p.add_argument("--expires", default="", help="Optional expiration text shown in footer")
    p.add_argument("--theme", default="", help="Optional default viewer color theme (e.g. darkroom, paper, nord, kodak_gold)")
    p.add_argument("--drive-folder", default="", help="Shared Google Drive folder URL for full-res originals")
    p.add_argument("--upload-drive", action="store_true", help="Upload full-res originals to Google Drive via API")
    p.set_defaults(func=cmd_publish)

    l = sub.add_parser("list", help="List all published galleries")
    l.set_defaults(func=cmd_list)

    f = sub.add_parser("favorites", help="View friends' submitted favorites (name, email, photo filenames)")
    f.add_argument("slug", help="Gallery slug")
    f.set_defaults(func=cmd_favorites)

    d = sub.add_parser("delete", help="Delete a published gallery and its R2 web copies")
    d.add_argument("slug", help="Gallery slug")
    d.set_defaults(func=cmd_delete)

    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
