#!/usr/bin/env python3
"""Tiny local web GUI for tools/publish-gallery.py.

Usage:
  python3 tools/gallery-gui.py          # serves http://127.0.0.1:8787 and opens browser
  python3 tools/gallery-gui.py --no-open --port 8787
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
CLI_PATH = HERE / "publish-gallery.py"

# Reuse helpers from publish-gallery.py (load via importlib because of hyphenated name)
_spec = importlib.util.spec_from_file_location("publish_gallery", CLI_PATH)
_pg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_pg)

_jobs_lock = threading.Lock()
_active_job: dict = {
    "id": 0,
    "running": False,
    "done": False,
    "ok": None,
    "lines": [],
    "private_url": "",
    "drive_url": "",
}


def _api_creds() -> tuple[str, str]:
    cfg = _pg.load_config()
    api = (os.environ.get("KBSP_API_URL") or cfg.get("api") or _pg.DEFAULT_API).rstrip("/")
    key = (os.environ.get("KBSP_TRACKER_KEY") or cfg.get("key") or "").strip()
    return api, key


def _start_publish_job(data: dict) -> dict:
    folder = str(data.get("folder") or "").strip()
    title = str(data.get("title") or "").strip()
    if not folder or not title:
        raise ValueError("Folder and Title are required.")

    cmd = [sys.executable, "-u", str(CLI_PATH), "publish", folder, "--title", title]
    for field, flag in (
        ("date", "--date"),
        ("location", "--location"),
        ("note", "--note"),
        ("slug", "--slug"),
        ("cover", "--cover"),
        ("expires", "--expires"),
        ("theme", "--theme"),
    ):
        val = str(data.get(field) or "").strip()
        if val:
            cmd.extend([flag, val])

    mode = data.get("drive_mode")
    if mode == "upload":
        cmd.append("--upload-drive")
    elif mode == "url":
        url = str(data.get("drive_folder") or "").strip()
        if url:
            cmd.extend(["--drive-folder", url])

    with _jobs_lock:
        if _active_job["running"]:
            raise RuntimeError("A publish job is already running.")
        _active_job["id"] += 1
        job_id = _active_job["id"]
        _active_job.update(
            running=True,
            done=False,
            ok=None,
            lines=[f"$ {' '.join(cmd)}"],
            private_url="",
            drive_url="",
        )

    def runner():
        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
                env=env,
            )
            assert proc.stdout is not None
            for raw in proc.stdout:
                line = raw.rstrip("\r\n")
                with _jobs_lock:
                    if _active_job["id"] != job_id:
                        break
                    _active_job["lines"].append(line)
                    if "Private link:" in line:
                        _active_job["private_url"] = line.split("Private link:", 1)[1].strip()
                    elif "Full-res Drive:" in line:
                        _active_job["drive_url"] = line.split("Full-res Drive:", 1)[1].strip()
            rc = proc.wait()
            with _jobs_lock:
                if _active_job["id"] == job_id:
                    _active_job["running"] = False
                    _active_job["done"] = True
                    _active_job["ok"] = rc == 0
                    if rc != 0:
                        _active_job["lines"].append(f"[exit code {rc}]")
        except Exception as exc:
            with _jobs_lock:
                if _active_job["id"] == job_id:
                    _active_job["running"] = False
                    _active_job["done"] = True
                    _active_job["ok"] = False
                    _active_job["lines"].append(f"Error: {exc}")

    threading.Thread(target=runner, daemon=True).start()
    return {"started": True, "job_id": job_id}


def _pick_folder_macos() -> str:
    if sys.platform != "darwin":
        return ""
    res = subprocess.run(
        ["osascript", "-e", 'POSIX path of (choose folder with prompt "Select photo folder for KBSP Gallery")'],
        capture_output=True,
        text=True,
    )
    return res.stdout.strip() if res.returncode == 0 else ""


HTML = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>KBSP Gallery Manager</title>
<style>
  :root {
    --bg: #f4f2ec;
    --card: #ffffff;
    --input-bg: #ffffff;
    --hover-bg: #f8f7f3;
    --ink: #1a1917;
    --muted: #6b675e;
    --border: #d9d5c9;
    --accent: #1d4ed8;
    --accent-ink: #ffffff;
    --ok: #15803d;
    --ok-bg: #f0fdf4;
    --ok-bd: #bbf7d0;
    --warn: #a16207;
    --warn-bg: #fefce8;
    --warn-bd: #fde68a;
    --bad: #b91c1c;
    --bad-bg: #fef2f2;
    --bad-bd: #fecaca;
    --log-bg: #141413;
    --log-ink: #e7e5e4;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--ink);
    font: 14px/1.45 var(--sans);
    transition: background-color .15s ease, color .15s ease;
  }
  header {
    background: var(--card);
    border-bottom: 1px solid var(--border);
    padding: 14px 20px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  header h1 {
    margin: 0;
    font-size: 16px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  header h1 span { color: var(--muted); font-weight: 400; font-family: var(--mono); font-size: 12px; margin-left: 8px; }
  .header-right { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .theme-picker { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 11px; color: var(--muted); }
  .theme-dot { width: 10px; height: 10px; border-radius: 50%; border: 1px solid var(--border); background: var(--accent); display: inline-block; flex-shrink: 0; }
  .theme-picker select { width: auto; padding: 4px 8px; font-size: 11px; font-family: var(--mono); border-radius: 6px; }
  .pills { display: flex; flex-wrap: wrap; gap: 6px; font-family: var(--mono); font-size: 11px; }
  .pill {
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--muted);
  }
  .pill.ok { color: var(--ok); border-color: var(--ok-bd); background: var(--ok-bg); }
  .pill.warn { color: var(--warn); border-color: var(--warn-bd); background: var(--warn-bg); }
  main {
    max-width: 1080px;
    margin: 20px auto;
    padding: 0 20px 40px;
    display: grid;
    grid-template-columns: 1.05fr 0.95fr;
    gap: 18px;
  }
  @media (max-width: 860px) { main { grid-template-columns: 1fr; } }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 18px;
  }
  .card h2 {
    margin: 0 0 14px;
    font-size: 14px;
    font-weight: 650;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  label { display: block; font-size: 12px; font-weight: 600; margin: 10px 0 4px; color: var(--ink); }
  label .opt { color: var(--muted); font-weight: 400; }
  input[type="text"], textarea, select {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    font: inherit;
    background: var(--input-bg);
    color: var(--ink);
  }
  textarea { resize: vertical; min-height: 60px; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .input-btn { display: flex; gap: 6px; }
  .input-btn input { flex: 1; }
  button, .btn {
    appearance: none;
    border: 1px solid var(--border);
    background: var(--input-bg);
    color: var(--ink);
    padding: 7px 12px;
    border-radius: 6px;
    font: 500 13px/1.2 var(--sans);
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  button:hover, .btn:hover { background: var(--hover-bg); }
  button.primary {
    background: var(--accent);
    color: var(--accent-ink);
    border-color: var(--accent);
  }
  button.primary:hover { filter: brightness(0.92); }
  button.danger { color: var(--bad); border-color: var(--bad-bd); }
  button.danger:hover { background: var(--bad-bg); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .radios { display: flex; gap: 14px; margin: 6px 0 8px; flex-wrap: wrap; }
  .radios label { margin: 0; font-weight: 500; display: flex; align-items: center; gap: 5px; cursor: pointer; }
  .actions { margin-top: 14px; display: flex; align-items: center; gap: 10px; }
  .log {
    margin-top: 14px;
    background: var(--log-bg);
    color: var(--log-ink);
    border: 1px solid var(--border);
    font: 12px/1.45 var(--mono);
    padding: 10px 12px;
    border-radius: 6px;
    max-height: 220px;
    overflow: auto;
    white-space: pre-wrap;
    display: none;
  }
  .log.show { display: block; }
  .result-links { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 8px; }
  .gallery-item {
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 12px;
    margin-bottom: 10px;
  }
  .gallery-item:last-child { margin-bottom: 0; }
  .g-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .g-title { font-weight: 650; }
  .g-meta { color: var(--muted); font: 11px/1.4 var(--mono); margin-top: 2px; }
  .g-btns { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .empty { color: var(--muted); font-size: 13px; padding: 12px 0; }
  .err { color: var(--bad); font-size: 12px; margin-top: 8px; }
  details.adv { margin-top: 10px; }
  details.adv summary { cursor: pointer; color: var(--muted); font-size: 12px; user-select: none; }
  .modal-bg {
    position: fixed; inset: 0; background: rgba(0,0,0,0.45);
    display: none; align-items: center; justify-content: center; padding: 20px; z-index: 50;
  }
  .modal-bg.open { display: flex; }
  .modal {
    background: var(--card); border-radius: 10px; border: 1px solid var(--border);
    max-width: 600px; width: 100%; max-height: 80vh; overflow: auto; padding: 18px;
  }
  .modal h3 { margin: 0 0 12px; display: flex; justify-content: space-between; align-items: center; font-size: 15px; }
  .fav { border-top: 1px solid var(--border); padding: 10px 0; }
  .fav:first-of-type { border-top: none; }
  .fav-head { font-weight: 600; font-size: 13px; }
  .fav-note { color: var(--muted); font-size: 12px; margin: 4px 0; }
  .fav-files { font: 12px/1.45 var(--mono); background: var(--bg); padding: 8px; border-radius: 6px; margin-top: 6px; word-break: break-word; }
</style>
</head>
<body>
<header>
  <h1>KBSP Gallery Manager <span>local</span></h1>
  <div class="header-right">
    <div class="theme-picker" title="Color theme">
      <span class="theme-dot" id="themeDot"></span>
      <select id="themeSelect" aria-label="Color theme"></select>
    </div>
    <div class="pills" id="pills"></div>
  </div>
</header>

<main>
  <section class="card">
    <h2>Publish Gallery</h2>
    <form id="pubForm">
      <label for="folder">Photo folder</label>
      <div class="input-btn">
        <input id="folder" type="text" placeholder="/Users/kevinlee/Pictures/Shoot" required>
        <button type="button" id="browseBtn">Browse…</button>
      </div>

      <label for="title">Title</label>
      <input id="title" type="text" placeholder="Rodrigo & Shoko" required>

      <div class="row">
        <div>
          <label for="date">Date <span class="opt">(optional)</span></label>
          <input id="date" type="text" placeholder="June 14, 2026">
        </div>
        <div>
          <label for="location">Location <span class="opt">(optional)</span></label>
          <input id="location" type="text" placeholder="Laguna Beach, CA">
        </div>
      </div>

      <label for="note">Cover note <span class="opt">(optional)</span></label>
      <textarea id="note" placeholder="Thank you both for letting me capture your day!"></textarea>

      <label>Full-res originals (Google Drive)</label>
      <div class="radios">
        <label><input type="radio" name="drive_mode" value="upload" checked> Auto-upload via Drive API</label>
        <label><input type="radio" name="drive_mode" value="url"> Existing shared Drive URL</label>
        <label><input type="radio" name="drive_mode" value="none"> None</label>
      </div>
      <div id="driveUrlWrap" style="display:none">
        <input id="drive_folder" type="text" placeholder="https://drive.google.com/drive/folders/...">
      </div>

      <label for="gallery_theme">Gallery viewer theme <span class="opt">(only you set this)</span></label>
      <select id="gallery_theme">
        <optgroup label="Dark (10)">
          <option value="darkroom" selected>Warm Darkroom (default)</option>
          <option value="obsidian">Obsidian</option>
          <option value="dracula">Dracula</option>
          <option value="nord">Nord</option>
          <option value="mocha">Mocha</option>
          <option value="gruvbox">Gruvbox</option>
          <option value="tokyo">Tokyo Night</option>
          <option value="forest">Darkroom Green</option>
          <option value="amber">Safelight Amber</option>
          <option value="silver">Silver Gelatin</option>
        </optgroup>
        <optgroup label="Light (10)">
          <option value="paper">Paper</option>
          <option value="porcelain">Porcelain</option>
          <option value="sage">Sage Film</option>
          <option value="kodak_gold">Kodak Gold</option>
          <option value="lavender">Lavender</option>
          <option value="sand">Desert Sand</option>
          <option value="mint">Mint Studio</option>
          <option value="rose">Rosewater</option>
          <option value="cyanotype">Cyanotype</option>
          <option value="newsprint">Newsprint</option>
        </optgroup>
      </select>

      <details class="adv">
        <summary>Advanced options (slug, cover, expiration)</summary>
        <div class="row">
          <div>
            <label for="slug">Custom slug <span class="opt">(optional)</span></label>
            <input id="slug" type="text" placeholder="auto-generated">
          </div>
          <div>
            <label for="cover">Cover filename <span class="opt">(optional)</span></label>
            <input id="cover" type="text" placeholder="DSC_0001.jpg">
          </div>
        </div>
        <label for="expires">Expiration text <span class="opt">(optional)</span></label>
        <input id="expires" type="text" placeholder="Available through March 2027">
      </details>

      <div class="actions">
        <button type="submit" class="primary" id="pubBtn">Publish Gallery</button>
        <span id="pubErr" class="err" style="margin:0"></span>
      </div>
    </form>

    <div class="log" id="log"></div>
    <div class="result-links" id="resultLinks"></div>
  </section>

  <section class="card">
    <h2>
      Published Galleries
      <button type="button" id="refreshBtn">Refresh</button>
    </h2>
    <div id="listErr" class="err"></div>
    <div id="galleryList"><div class="empty">Loading…</div></div>
  </section>
</main>

<div class="modal-bg" id="favModal">
  <div class="modal">
    <h3><span id="favTitle">Favorites</span><button type="button" id="closeFav">Close</button></h3>
    <div id="favBody"></div>
  </div>
</div>

<div class="modal-bg" id="themeModal">
  <div class="modal" style="max-width:420px">
    <h3><span id="themeModalTitle">Change Theme</span><button type="button" id="closeTheme">Close</button></h3>
    <label for="editGalleryTheme">Gallery viewer theme</label>
    <select id="editGalleryTheme"></select>
    <div id="themeErr" class="err"></div>
    <div class="actions">
      <button type="button" class="primary" id="saveThemeBtn">Save Theme</button>
    </div>
  </div>
</div>

<div class="modal-bg" id="visModal">
  <div class="modal" style="max-width:480px">
    <h3><span id="visTitle">Visitors</span><button type="button" id="closeVis">Close</button></h3>
    <div id="visBody"></div>
  </div>
</div>

<script>
const $ = (id) => document.getElementById(id);

const THEMES = {
  paper:      { name: 'Paper',           bg: '#f4f2ec', card: '#ffffff', input: '#ffffff', hover: '#f8f7f3', ink: '#1a1917', muted: '#6b675e', border: '#d9d5c9', accent: '#1d4ed8', accentInk: '#ffffff', dark: false },
  porcelain:  { name: 'Porcelain',       bg: '#f1f5f9', card: '#ffffff', input: '#f8fafc', hover: '#e2e8f0', ink: '#0f172a', muted: '#64748b', border: '#cbd5e1', accent: '#334155', accentInk: '#ffffff', dark: false },
  sage:       { name: 'Sage Film',       bg: '#eef2ec', card: '#fafcf9', input: '#ffffff', hover: '#e6ece3', ink: '#1e2920', muted: '#5a6b5c', border: '#cbd5c8', accent: '#2f6f4e', accentInk: '#ffffff', dark: false },
  peach:      { name: 'Kodak Gold',      bg: '#fdf4e7', card: '#fffdf9', input: '#ffffff', hover: '#f8ebd6', ink: '#2b2118', muted: '#7a634c', border: '#e5d3b8', accent: '#c25e00', accentInk: '#ffffff', dark: false },
  lavender:   { name: 'Lavender',        bg: '#f3f0fa', card: '#fcfbff', input: '#ffffff', hover: '#eae4f7', ink: '#221b38', muted: '#6b6088', border: '#d8cef0', accent: '#6d28d9', accentInk: '#ffffff', dark: false },
  sand:       { name: 'Desert Sand',     bg: '#f4ece1', card: '#fcf8f3', input: '#ffffff', hover: '#ece0d0', ink: '#2d231a', muted: '#786655', border: '#dcccb8', accent: '#b45309', accentInk: '#ffffff', dark: false },
  mint:       { name: 'Mint Studio',     bg: '#eaf6f3', card: '#fbfffe', input: '#ffffff', hover: '#dcf0eb', ink: '#112a27', muted: '#4f736e', border: '#bfe0d9', accent: '#0f766e', accentInk: '#ffffff', dark: false },
  rose:       { name: 'Rosewater',       bg: '#fdf0f3', card: '#fffafc', input: '#ffffff', hover: '#f7e1e7', ink: '#2f1820', muted: '#805766', border: '#eacbd4', accent: '#be185d', accentInk: '#ffffff', dark: false },
  sky:        { name: 'Cyanotype',       bg: '#edf4fc', card: '#fafdff', input: '#ffffff', hover: '#dfecf9', ink: '#13263d', muted: '#526c8a', border: '#c4d7ec', accent: '#0369a1', accentInk: '#ffffff', dark: false },
  newsprint:  { name: 'Newsprint',       bg: '#ececea', card: '#f9f9f7', input: '#ffffff', hover: '#e2e2de', ink: '#111111', muted: '#5e5e5a', border: '#cfcfca', accent: '#111111', accentInk: '#ffffff', dark: false },
  obsidian:   { name: 'Obsidian',        bg: '#111214', card: '#1a1c20', input: '#131518', hover: '#25282e', ink: '#f1f5f9', muted: '#94a3b8', border: '#2e333c', accent: '#3b82f6', accentInk: '#ffffff', dark: true },
  dracula:    { name: 'Dracula',         bg: '#1e1f29', card: '#282a36', input: '#21222c', hover: '#343746', ink: '#f8f8f2', muted: '#9aa5ce', border: '#44475a', accent: '#bd93f9', accentInk: '#1e1f29', dark: true },
  nord:       { name: 'Nord',            bg: '#242933', card: '#2e3440', input: '#272c36', hover: '#3b4252', ink: '#eceff4', muted: '#98a6bd', border: '#434c5e', accent: '#88c0d0', accentInk: '#1d222b', dark: true },
  catppuccin: { name: 'Mocha',           bg: '#181825', card: '#1e1e2e', input: '#11111b', hover: '#313244', ink: '#cdd6f4', muted: '#9399b2', border: '#45475a', accent: '#cba6f7', accentInk: '#11111b', dark: true },
  gruvbox:    { name: 'Gruvbox',         bg: '#1d2021', card: '#282828', input: '#1d2021', hover: '#3c3836', ink: '#ebdbb2', muted: '#a89984', border: '#504945', accent: '#fe8019', accentInk: '#1d2021', dark: true },
  tokyo:      { name: 'Tokyo Night',     bg: '#16161e', card: '#1a1b26', input: '#13141c', hover: '#292e42', ink: '#c0caf5', muted: '#7aa2f7', border: '#3b4261', accent: '#7aa2f7', accentInk: '#15161e', dark: true },
  forest:     { name: 'Darkroom Green',  bg: '#0f1713', card: '#16221c', input: '#101a15', hover: '#1f3027', ink: '#e5f2ea', muted: '#8ab09a', border: '#2a4035', accent: '#34d399', accentInk: '#0b140f', dark: true },
  amber:      { name: 'Safelight Amber', bg: '#140e0c', card: '#1e1512', input: '#150f0d', hover: '#2c1f1a', ink: '#fde6d2', muted: '#b58e70', border: '#3d2a22', accent: '#f97316', accentInk: '#140e0c', dark: true },
  cyber:      { name: 'Neon Vapor',      bg: '#0d0b1a', card: '#16122c', input: '#0f0c20', hover: '#241d45', ink: '#eef2ff', muted: '#9d95c7', border: '#342a63', accent: '#ec4899', accentInk: '#ffffff', dark: true },
  mono_dark:  { name: 'Silver Gelatin',  bg: '#0c0c0c', card: '#161616', input: '#0f0f0f', hover: '#242424', ink: '#f2f2f2', muted: '#9a9a9a', border: '#2f2f2f', accent: '#e5e5e5', accentInk: '#0c0c0c', dark: true },
};

function applyTheme(id) {
  const t = THEMES[id] || THEMES.paper;
  const r = document.documentElement.style;
  r.setProperty('--bg', t.bg);
  r.setProperty('--card', t.card);
  r.setProperty('--input-bg', t.input);
  r.setProperty('--hover-bg', t.hover);
  r.setProperty('--ink', t.ink);
  r.setProperty('--muted', t.muted);
  r.setProperty('--border', t.border);
  r.setProperty('--accent', t.accent);
  r.setProperty('--accent-ink', t.accentInk);
  if (t.dark) {
    r.setProperty('--ok', '#4ade80');      r.setProperty('--ok-bg', 'rgba(74,222,128,.12)');   r.setProperty('--ok-bd', 'rgba(74,222,128,.35)');
    r.setProperty('--warn', '#facc15');    r.setProperty('--warn-bg', 'rgba(250,204,21,.12)'); r.setProperty('--warn-bd', 'rgba(250,204,21,.35)');
    r.setProperty('--bad', '#f87171');     r.setProperty('--bad-bg', 'rgba(248,113,113,.14)'); r.setProperty('--bad-bd', 'rgba(248,113,113,.4)');
    r.setProperty('--log-bg', '#09090b');  r.setProperty('--log-ink', '#e4e4e7');
  } else {
    r.setProperty('--ok', '#15803d');      r.setProperty('--ok-bg', '#f0fdf4');                r.setProperty('--ok-bd', '#bbf7d0');
    r.setProperty('--warn', '#a16207');    r.setProperty('--warn-bg', '#fefce8');              r.setProperty('--warn-bd', '#fde68a');
    r.setProperty('--bad', '#b91c1c');     r.setProperty('--bad-bg', '#fef2f2');               r.setProperty('--bad-bd', '#fecaca');
    r.setProperty('--log-bg', '#141413');  r.setProperty('--log-ink', '#e7e5e4');
  }
  document.documentElement.style.colorScheme = t.dark ? 'dark' : 'light';
  try { localStorage.setItem('kbsp-gui-theme', id); } catch (_) {}
  const sel = $('themeSelect');
  if (sel && sel.value !== id) sel.value = id;
}

(function initThemes() {
  const sel = $('themeSelect');
  const light = Object.entries(THEMES).filter(([, t]) => !t.dark);
  const dark = Object.entries(THEMES).filter(([, t]) => t.dark);
  sel.innerHTML =
    `<optgroup label="Light (${light.length})">${light.map(([k, t]) => `<option value="${k}">${t.name}</option>`).join('')}</optgroup>` +
    `<optgroup label="Dark (${dark.length})">${dark.map(([k, t]) => `<option value="${k}">${t.name}</option>`).join('')}</optgroup>`;
  sel.addEventListener('change', () => applyTheme(sel.value));
  let saved = 'paper';
  try { saved = localStorage.getItem('kbsp-gui-theme') || 'paper'; } catch (_) {}
  applyTheme(THEMES[saved] ? saved : 'paper');
})();

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadStatus() {
  try {
    const s = await api('/api/status');
    $('pills').innerHTML = [
      `<span class="pill ${s.has_key ? 'ok' : 'warn'}">API key: ${s.has_key ? 'ready' : 'missing'}</span>`,
      `<span class="pill ${s.has_drive_creds ? 'ok' : 'warn'}">Drive OAuth: ${s.has_drive_creds ? 'ready' : 'missing'}</span>`,
      `<span class="pill ${s.has_drive_token ? 'ok' : ''}">Drive token: ${s.has_drive_token ? 'cached' : 'first upload'}</span>`,
    ].join('');
  } catch (e) {
    $('pills').innerHTML = `<span class="pill warn">${esc(e.message)}</span>`;
  }
}

async function loadGalleries() {
  $('listErr').textContent = '';
  try {
    const data = await api('/api/galleries');
    const items = data.galleries || [];
    if (!items.length) {
      $('galleryList').innerHTML = '<div class="empty">No galleries published yet.</div>';
      return;
    }
    $('galleryList').innerHTML = items.map((g) => {
      const url = `https://kev-bot.me/shots/${encodeURIComponent(g.slug)}`;
      return `
        <div class="gallery-item">
          <div class="g-top">
            <div>
              <div class="g-title">${esc(g.title || g.slug)}</div>
              <div class="g-meta">${esc(g.slug)} · ${g.photo_count ?? 0} photos · ${g.favorites_count ?? 0} fav list${g.favorites_count === 1 ? '' : 's'} · ${g.visitors_count ?? 0} visit${g.visitors_count === 1 ? '' : 's'}</div>
            </div>
          </div>
          <div class="g-btns">
            <a class="btn" href="${url}" target="_blank" rel="noopener">Open</a>
            <button type="button" onclick="copyText('${url}', this)">Copy Link</button>
            <button type="button" onclick="viewFavorites('${esc(g.slug)}')">Favorites</button>
            <button type="button" onclick="viewVisitors('${esc(g.slug)}', '${esc(g.title || g.slug)}')">Visitors</button>
            <button type="button" onclick="openThemeModal('${esc(g.slug)}', '${esc(g.title || g.slug)}')">Theme</button>
            <button type="button" class="danger" onclick="deleteGallery('${esc(g.slug)}', '${esc(g.title || g.slug)}')">Delete</button>
          </div>
        </div>
      `;
    }).join('');
  } catch (e) {
    $('listErr').textContent = e.message;
    $('galleryList').innerHTML = '';
  }
}

async function copyText(text, btn) {
  await navigator.clipboard.writeText(text);
  const prev = btn.textContent;
  btn.textContent = 'Copied';
  setTimeout(() => btn.textContent = prev, 1200);
}

async function viewFavorites(slug) {
  $('favTitle').textContent = `Favorites — ${slug}`;
  $('favBody').innerHTML = '<div class="empty">Loading…</div>';
  $('favModal').classList.add('open');
  try {
    const data = await api(`/api/galleries/${encodeURIComponent(slug)}/favorites`);
    const subs = data.submissions || [];
    if (!subs.length) {
      $('favBody').innerHTML = '<div class="empty">No favorites submitted yet.</div>';
      return;
    }
    $('favBody').innerHTML = subs.map((s) => {
      const files = (s.names || []).join(', ');
      return `
        <div class="fav">
          <div class="fav-head">${esc(s.name)} &lt;${esc(s.email)}&gt; <span class="g-meta">${esc((s.created || '').slice(0, 10))}</span></div>
          ${s.note ? `<div class="fav-note">${esc(s.note)}</div>` : ''}
          <div class="fav-files">${esc(files)}</div>
          <div style="margin-top:6px"><button type="button" onclick="copyText(${JSON.stringify(files)}, this)">Copy filenames</button></div>
        </div>
      `;
    }).join('');
  } catch (e) {
    $('favBody').innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}

async function deleteGallery(slug, title) {
  if (!confirm(`Delete "${title}" (${slug}) and its R2 web copies? This cannot be undone.`)) return;
  try {
    await api(`/api/galleries/${encodeURIComponent(slug)}`, { method: 'DELETE' });
    loadGalleries();
  } catch (e) {
    $('listErr').textContent = e.message;
  }
}

let editingThemeSlug = '';
async function openThemeModal(slug, title) {
  editingThemeSlug = slug;
  $('themeModalTitle').textContent = `Theme — ${title}`;
  $('themeErr').textContent = '';
  const sel = $('editGalleryTheme');
  if (!sel.innerHTML) sel.innerHTML = $('gallery_theme').innerHTML;
  sel.value = 'darkroom';
  $('themeModal').classList.add('open');
  try {
    const gal = await api(`/api/galleries/${encodeURIComponent(slug)}`);
    sel.value = gal.theme || 'darkroom';
  } catch (e) {
    $('themeErr').textContent = e.message;
  }
}

$('saveThemeBtn').addEventListener('click', async () => {
  if (!editingThemeSlug) return;
  $('themeErr').textContent = '';
  $('saveThemeBtn').disabled = true;
  try {
    await api(`/api/galleries/${encodeURIComponent(editingThemeSlug)}/theme`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: $('editGalleryTheme').value }),
    });
    $('themeModal').classList.remove('open');
    loadGalleries();
  } catch (e) {
    $('themeErr').textContent = e.message;
  } finally {
    $('saveThemeBtn').disabled = false;
  }
});
$('closeTheme').addEventListener('click', () => $('themeModal').classList.remove('open'));
$('themeModal').addEventListener('click', (e) => { if (e.target === $('themeModal')) $('themeModal').classList.remove('open'); });

async function viewVisitors(slug, title) {
  $('visTitle').textContent = `Visitors — ${title}`;
  $('visBody').innerHTML = '<div class="empty">Loading…</div>';
  $('visModal').classList.add('open');
  try {
    const data = await api(`/api/galleries/${encodeURIComponent(slug)}/visitors`);
    const rows = data.visitors || [];
    if (!rows.length) {
      $('visBody').innerHTML = '<div class="empty">No visitors recorded yet.</div>';
      return;
    }
    $('visBody').innerHTML = rows.map((v) => {
      const when = v.created ? new Date(v.created).toLocaleString() : '';
      return `<div class="fav"><div class="fav-head">${esc(v.name)} <span class="g-meta">${esc(when)}</span></div></div>`;
    }).join('');
  } catch (e) {
    $('visBody').innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}
$('closeVis').addEventListener('click', () => $('visModal').classList.remove('open'));
$('visModal').addEventListener('click', (e) => { if (e.target === $('visModal')) $('visModal').classList.remove('open'); });

document.querySelectorAll('input[name="drive_mode"]').forEach((r) => {
  r.addEventListener('change', () => {
    $('driveUrlWrap').style.display = r.value === 'url' && r.checked ? 'block' : 'none';
  });
});

$('browseBtn').addEventListener('click', async () => {
  $('browseBtn').disabled = true;
  try {
    const data = await api('/api/pick-folder', { method: 'POST' });
    if (data.folder) $('folder').value = data.folder;
  } finally {
    $('browseBtn').disabled = false;
  }
});

let pollTimer = null;
async function pollJob() {
  try {
    const j = await api('/api/job');
    if (j.lines && j.lines.length) {
      const log = $('log');
      log.classList.add('show');
      log.textContent = j.lines.join('\n');
      log.scrollTop = log.scrollHeight;
    }
    const links = [];
    if (j.private_url) links.push(`<a class="btn" href="${esc(j.private_url)}" target="_blank" rel="noopener">Open Gallery</a>`);
    if (j.drive_url) links.push(`<a class="btn" href="${esc(j.drive_url)}" target="_blank" rel="noopener">Open Drive Folder</a>`);
    $('resultLinks').innerHTML = links.join('');

    if (j.running) {
      $('pubBtn').disabled = true;
      pollTimer = setTimeout(pollJob, 700);
    } else {
      $('pubBtn').disabled = false;
      if (j.done && j.ok) {
        loadStatus();
        loadGalleries();
      }
    }
  } catch (e) {
    $('pubBtn').disabled = false;
    $('pubErr').textContent = e.message;
  }
}

$('pubForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('pubErr').textContent = '';
  $('resultLinks').innerHTML = '';
  const mode = document.querySelector('input[name="drive_mode"]:checked').value;
  const payload = {
    folder: $('folder').value,
    title: $('title').value,
    date: $('date').value,
    location: $('location').value,
    note: $('note').value,
    slug: $('slug').value,
    cover: $('cover').value,
    expires: $('expires').value,
    theme: $('gallery_theme').value,
    drive_mode: mode,
    drive_folder: $('drive_folder').value,
  };
  try {
    $('pubBtn').disabled = true;
    await api('/api/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (pollTimer) clearTimeout(pollTimer);
    pollJob();
  } catch (err) {
    $('pubBtn').disabled = false;
    $('pubErr').textContent = err.message;
  }
});

$('refreshBtn').addEventListener('click', loadGalleries);
$('closeFav').addEventListener('click', () => $('favModal').classList.remove('open'));
$('favModal').addEventListener('click', (e) => { if (e.target === $('favModal')) $('favModal').classList.remove('open'); });

loadStatus();
loadGalleries();
</script>
</body>
</html>
"""


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, code: int, obj: dict):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict:
        n = int(self.headers.get("Content-Length", "0") or "0")
        if n <= 0:
            return {}
        return json.loads(self.rfile.read(n).decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/":
            body = HTML.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/api/status":
            api, key = _api_creds()
            self._send_json(200, {
                "api": api,
                "has_key": bool(key),
                "has_drive_creds": (_pg.CONFIG_DIR / "credentials.json").exists(),
                "has_drive_token": (_pg.CONFIG_DIR / "drive_token.json").exists(),
            })
            return

        if path == "/api/job":
            with _jobs_lock:
                self._send_json(200, dict(_active_job))
            return

        if path == "/api/galleries":
            try:
                api, key = _api_creds()
                res = _pg.api_request(api, key, "GET", "/gallery")
                self._send_json(200, res)
            except Exception as e:
                self._send_json(500, {"error": str(e)})
            return

        if path.startswith("/api/galleries/") and path.endswith("/favorites"):
            slug = urllib.parse.unquote(path[len("/api/galleries/"):-len("/favorites")]).strip("/")
            try:
                api, key = _api_creds()
                gal = _pg.api_request(api, key, "GET", f"/gallery/{slug}")
                id_to_name = {p["id"]: p["name"] for p in (gal.get("photos") or [])}
                res = _pg.api_request(api, key, "GET", f"/gallery/{slug}/favorites")
                subs = []
                for s in res.get("submissions") or []:
                    s = dict(s)
                    s["names"] = [id_to_name.get(pid, pid) for pid in (s.get("photo_ids") or [])]
                    subs.append(s)
                self._send_json(200, {"title": gal.get("title", slug), "submissions": subs})
            except Exception as e:
                self._send_json(500, {"error": str(e)})
            return

        if path.startswith("/api/galleries/") and path.endswith("/visitors"):
            slug = urllib.parse.unquote(path[len("/api/galleries/"):-len("/visitors")]).strip("/")
            try:
                api, key = _api_creds()
                res = _pg.api_request(api, key, "GET", f"/gallery/{slug}/visitors")
                self._send_json(200, res)
            except Exception as e:
                self._send_json(500, {"error": str(e)})
            return

        if path.startswith("/api/galleries/") and not path.endswith("/favorites"):
            slug = urllib.parse.unquote(path[len("/api/galleries/"):]).strip("/")
            try:
                api, key = _api_creds()
                gal = _pg.api_request(api, key, "GET", f"/gallery/{slug}")
                self._send_json(200, gal)
            except Exception as e:
                self._send_json(500, {"error": str(e)})
            return

        self._send_json(404, {"error": "not found"})

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/galleries/") and parsed.path.endswith("/theme"):
            slug = urllib.parse.unquote(parsed.path[len("/api/galleries/"):-len("/theme")]).strip("/")
            try:
                data = self._read_json()
                theme = str(data.get("theme") or "").strip()
                api, key = _api_creds()
                gal = _pg.api_request(api, key, "GET", f"/gallery/{slug}")
                manifest = {
                    "title": gal.get("title", ""),
                    "date": gal.get("date", ""),
                    "location": gal.get("location", ""),
                    "note": gal.get("note", ""),
                    "cover_id": gal.get("cover_id", ""),
                    "drive_folder_url": gal.get("drive_folder_url", ""),
                    "expires_at": gal.get("expires_at", ""),
                    "theme": theme,
                    "scenes": gal.get("scenes") or [],
                    "photos": gal.get("photos") or [],
                }
                _pg.api_request(
                    api, key, "PUT", f"/gallery/{slug}",
                    json.dumps(manifest).encode("utf-8"),
                    {"Content-Type": "application/json"},
                )
                self._send_json(200, {"ok": True, "slug": slug, "theme": theme})
            except Exception as e:
                self._send_json(500, {"error": str(e)})
            return
        if parsed.path == "/api/pick-folder":
            self._send_json(200, {"folder": _pick_folder_macos()})
            return
        if parsed.path == "/api/publish":
            try:
                data = self._read_json()
                res = _start_publish_job(data)
                self._send_json(200, res)
            except ValueError as e:
                self._send_json(400, {"error": str(e)})
            except RuntimeError as e:
                self._send_json(409, {"error": str(e)})
            except Exception as e:
                self._send_json(500, {"error": str(e)})
            return
        self._send_json(404, {"error": "not found"})

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/galleries/"):
            slug = urllib.parse.unquote(parsed.path[len("/api/galleries/"):]).strip("/")
            try:
                api, key = _api_creds()
                res = _pg.api_request(api, key, "DELETE", f"/gallery/{slug}")
                self._send_json(200, res)
            except Exception as e:
                self._send_json(500, {"error": str(e)})
            return
        self._send_json(404, {"error": "not found"})


def main():
    ap = argparse.ArgumentParser(description="Local web GUI for publish-gallery.py")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--no-open", action="store_true", help="Do not auto-open browser")
    args = ap.parse_args()

    url = f"http://127.0.0.1:{args.port}/"
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"KBSP Gallery Manager running at {url}  (Ctrl+C to stop)")
    if not args.no_open:
        threading.Thread(target=lambda: (time.sleep(0.3), webbrowser.open(url)), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
