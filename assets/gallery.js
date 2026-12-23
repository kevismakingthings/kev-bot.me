/* ==========================================================
   kev_bot.me — Private Photo Gallery Viewer (/shots/<slug>)
   Loaded lazily by assets/site.js only when visiting /shots/<slug>.
   - Pops out as a nested KevOS window over kev_bot's shots!
   - Pic-Time-style cover hero, scene tabs, justified & editorial grids
   - Fluid lightbox with filmstrip, keyboard/swipe nav, zoom & EXIF
   - Hybrid downloads: Web Size (2048px) from Cloudflare R2 (single or
     browser-streamed ZIP) + Full-Res Originals from Google Drive
   - Share Favorites dialog (Name + Email + Note -> api.kev-bot.me)
   ========================================================== */
(() => {
  "use strict";

  const API_BASE = "https://api.kev-bot.me";
  // the site's own settings (tools/build.py writes them in the page): the review and booking links
  const SITE = (() => {
    try { return JSON.parse(document.getElementById("kb-settings").textContent) || {}; } catch { return {}; }
  })();
  const CLOSE_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="#fff" stroke-width="2.2" stroke-linecap="square"/></svg>';
  const CAM_SVG = '<svg class="title-icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="4.5" width="13" height="9" rx="1.5" fill="#dfe3ea" stroke="#22314f"/><rect x="5" y="2.5" width="5" height="2.5" fill="#22314f"/><circle cx="8" cy="9" r="2.7" fill="#4a90e2" stroke="#22314f"/><circle cx="12.3" cy="6.6" r=".8" fill="#e24a4a"/></svg>';

  // 20 selectable gallery viewer themes (10 dark + 10 light)
  const GALLERY_THEMES = {
    darkroom:   { name: "Warm Darkroom",   dark: true,  defaultBg: true, bg: "", bar: "rgba(26,22,21,.9)", ink: "#f4efe8", muted: "rgba(244,239,232,.68)", border: "rgba(255,255,255,.1)", toolBg: "rgba(255,255,255,.06)", toolBd: "rgba(255,255,255,.16)", toolHover: "rgba(255,255,255,.15)", accent: "#809951", accentSoft: "rgba(138,158,91,.28)", accentInk: "#fff", tile: "#241f1e", track: "#141212", thumb: "#3f3833", thumbHover: "#5a5049" },
    obsidian:   { name: "Obsidian",        dark: true,  bg: "#111214", bar: "rgba(20,22,26,.92)", ink: "#f1f5f9", muted: "#94a3b8", border: "rgba(255,255,255,.09)", toolBg: "rgba(255,255,255,.07)", toolBd: "rgba(255,255,255,.16)", toolHover: "rgba(255,255,255,.14)", accent: "#3b82f6", accentSoft: "rgba(59,130,246,.22)", accentInk: "#fff", tile: "#1d2025", track: "#0c0d0f", thumb: "#353a42", thumbHover: "#4c5460" },
    dracula:    { name: "Dracula",         dark: true,  bg: "#1e1f29", bar: "rgba(40,42,54,.92)", ink: "#f8f8f2", muted: "#9aa5ce", border: "rgba(189,147,249,.18)", toolBg: "rgba(255,255,255,.06)", toolBd: "rgba(255,255,255,.16)", toolHover: "rgba(189,147,249,.18)", accent: "#bd93f9", accentSoft: "rgba(189,147,249,.24)", accentInk: "#1e1f29", tile: "#282a36", track: "#191a21", thumb: "#44475a", thumbHover: "#6272a4" },
    nord:       { name: "Nord",            dark: true,  bg: "#242933", bar: "rgba(46,52,64,.92)", ink: "#eceff4", muted: "#98a6bd", border: "rgba(136,192,208,.18)", toolBg: "rgba(255,255,255,.06)", toolBd: "rgba(255,255,255,.16)", toolHover: "rgba(136,192,208,.18)", accent: "#88c0d0", accentSoft: "rgba(136,192,208,.22)", accentInk: "#1d222b", tile: "#2e3440", track: "#1e222a", thumb: "#4c566a", thumbHover: "#5e6a82" },
    mocha:      { name: "Mocha",           dark: true,  bg: "#181825", bar: "rgba(30,30,46,.92)", ink: "#cdd6f4", muted: "#9399b2", border: "rgba(203,166,247,.18)", toolBg: "rgba(255,255,255,.06)", toolBd: "rgba(255,255,255,.16)", toolHover: "rgba(203,166,247,.16)", accent: "#cba6f7", accentSoft: "rgba(203,166,247,.22)", accentInk: "#11111b", tile: "#232334", track: "#11111b", thumb: "#45475a", thumbHover: "#585b70" },
    gruvbox:    { name: "Gruvbox",         dark: true,  bg: "#1d2021", bar: "rgba(40,40,40,.92)", ink: "#ebdbb2", muted: "#a89984", border: "rgba(254,128,25,.18)", toolBg: "rgba(255,255,255,.06)", toolBd: "rgba(255,255,255,.16)", toolHover: "rgba(254,128,25,.18)", accent: "#fe8019", accentSoft: "rgba(254,128,25,.22)", accentInk: "#1d2021", tile: "#282828", track: "#141617", thumb: "#504945", thumbHover: "#665c54" },
    tokyo:      { name: "Tokyo Night",     dark: true,  bg: "#16161e", bar: "rgba(26,27,38,.92)", ink: "#c0caf5", muted: "#7aa2f7", border: "rgba(122,162,247,.18)", toolBg: "rgba(255,255,255,.06)", toolBd: "rgba(255,255,255,.16)", toolHover: "rgba(122,162,247,.16)", accent: "#7aa2f7", accentSoft: "rgba(122,162,247,.22)", accentInk: "#15161e", tile: "#1f2335", track: "#101016", thumb: "#3b4261", thumbHover: "#545c7e" },
    forest:     { name: "Darkroom Green",  dark: true,  bg: "#0f1713", bar: "rgba(22,34,28,.92)", ink: "#e5f2ea", muted: "#8ab09a", border: "rgba(52,211,153,.16)", toolBg: "rgba(255,255,255,.06)", toolBd: "rgba(255,255,255,.16)", toolHover: "rgba(52,211,153,.16)", accent: "#34d399", accentSoft: "rgba(52,211,153,.2)", accentInk: "#0b140f", tile: "#16221c", track: "#0b110e", thumb: "#2a4035", thumbHover: "#3b594a" },
    amber:      { name: "Safelight Amber", dark: true,  bg: "#140e0c", bar: "rgba(30,21,18,.92)", ink: "#fde6d2", muted: "#b58e70", border: "rgba(249,115,22,.18)", toolBg: "rgba(255,255,255,.06)", toolBd: "rgba(255,255,255,.16)", toolHover: "rgba(249,115,22,.18)", accent: "#f97316", accentSoft: "rgba(249,115,22,.22)", accentInk: "#140e0c", tile: "#1e1512", track: "#0e0908", thumb: "#3d2a22", thumbHover: "#573c31" },
    silver:     { name: "Silver Gelatin",  dark: true,  bg: "#0c0c0c", bar: "rgba(22,22,22,.92)", ink: "#f2f2f2", muted: "#9a9a9a", border: "rgba(255,255,255,.12)", toolBg: "rgba(255,255,255,.06)", toolBd: "rgba(255,255,255,.18)", toolHover: "rgba(255,255,255,.14)", accent: "#e5e5e5", accentSoft: "rgba(255,255,255,.16)", accentInk: "#0c0c0c", tile: "#181818", track: "#080808", thumb: "#333", thumbHover: "#4d4d4d" },
    paper:      { name: "Paper",           dark: false, bg: "#f4f2ec", bar: "rgba(255,255,255,.92)", ink: "#1a1917", muted: "#6b675e", border: "rgba(26,25,23,.12)", toolBg: "rgba(26,25,23,.05)", toolBd: "rgba(26,25,23,.18)", toolHover: "rgba(26,25,23,.1)", accent: "#1d4ed8", accentSoft: "rgba(29,78,216,.12)", accentInk: "#fff", tile: "#e8e4da", track: "#eae6dc", thumb: "#c6c0b2", thumbHover: "#aba394" },
    porcelain:  { name: "Porcelain",       dark: false, bg: "#f1f5f9", bar: "rgba(255,255,255,.92)", ink: "#0f172a", muted: "#64748b", border: "rgba(15,23,42,.12)", toolBg: "rgba(15,23,42,.05)", toolBd: "rgba(15,23,42,.16)", toolHover: "rgba(15,23,42,.1)", accent: "#334155", accentSoft: "rgba(51,65,85,.12)", accentInk: "#fff", tile: "#e2e8f0", track: "#e2e8f0", thumb: "#94a3b8", thumbHover: "#64748b" },
    sage:       { name: "Sage Film",       dark: false, bg: "#eef2ec", bar: "rgba(250,252,249,.92)", ink: "#1e2920", muted: "#5a6b5c", border: "rgba(30,41,32,.12)", toolBg: "rgba(30,41,32,.05)", toolBd: "rgba(30,41,32,.16)", toolHover: "rgba(47,111,78,.12)", accent: "#2f6f4e", accentSoft: "rgba(47,111,78,.14)", accentInk: "#fff", tile: "#dfe6dc", track: "#e2e8df", thumb: "#a7b8a8", thumbHover: "#869a87" },
    kodak_gold: { name: "Kodak Gold",      dark: false, bg: "#fdf4e7", bar: "rgba(255,253,249,.92)", ink: "#2b2118", muted: "#7a634c", border: "rgba(43,33,24,.12)", toolBg: "rgba(43,33,24,.05)", toolBd: "rgba(43,33,24,.16)", toolHover: "rgba(194,94,0,.12)", accent: "#c25e00", accentSoft: "rgba(194,94,0,.14)", accentInk: "#fff", tile: "#efe2ce", track: "#f2e7d5", thumb: "#cdb899", thumbHover: "#b59b78" },
    lavender:   { name: "Lavender",        dark: false, bg: "#f3f0fa", bar: "rgba(252,251,255,.92)", ink: "#221b38", muted: "#6b6088", border: "rgba(34,27,56,.12)", toolBg: "rgba(34,27,56,.05)", toolBd: "rgba(34,27,56,.16)", toolHover: "rgba(109,40,217,.12)", accent: "#6d28d9", accentSoft: "rgba(109,40,217,.14)", accentInk: "#fff", tile: "#e5def5", track: "#e8e2f6", thumb: "#b9add8", thumbHover: "#9a8bc2" },
    sand:       { name: "Desert Sand",     dark: false, bg: "#f4ece1", bar: "rgba(252,248,243,.92)", ink: "#2d231a", muted: "#786655", border: "rgba(45,35,26,.12)", toolBg: "rgba(45,35,26,.05)", toolBd: "rgba(45,35,26,.16)", toolHover: "rgba(180,83,9,.12)", accent: "#b45309", accentSoft: "rgba(180,83,9,.14)", accentInk: "#fff", tile: "#e7dac8", track: "#eae0d2", thumb: "#c6b29a", thumbHover: "#aa947a" },
    mint:       { name: "Mint Studio",     dark: false, bg: "#eaf6f3", bar: "rgba(251,255,254,.92)", ink: "#112a27", muted: "#4f736e", border: "rgba(17,42,39,.12)", toolBg: "rgba(17,42,39,.05)", toolBd: "rgba(17,42,39,.16)", toolHover: "rgba(15,118,110,.12)", accent: "#0f766e", accentSoft: "rgba(15,118,110,.14)", accentInk: "#fff", tile: "#d5ece6", track: "#dcf0eb", thumb: "#9ac6bc", thumbHover: "#76a89d" },
    rose:       { name: "Rosewater",       dark: false, bg: "#fdf0f3", bar: "rgba(255,250,252,.92)", ink: "#2f1820", muted: "#805766", border: "rgba(47,24,32,.12)", toolBg: "rgba(47,24,32,.05)", toolBd: "rgba(47,24,32,.16)", toolHover: "rgba(190,24,93,.12)", accent: "#be185d", accentSoft: "rgba(190,24,93,.14)", accentInk: "#fff", tile: "#f2dce3", track: "#f5e3e8", thumb: "#cfa6b4", thumbHover: "#b58495" },
    cyanotype:  { name: "Cyanotype",       dark: false, bg: "#edf4fc", bar: "rgba(250,253,255,.92)", ink: "#13263d", muted: "#526c8a", border: "rgba(19,38,61,.12)", toolBg: "rgba(19,38,61,.05)", toolBd: "rgba(19,38,61,.16)", toolHover: "rgba(3,105,161,.12)", accent: "#0369a1", accentSoft: "rgba(3,105,161,.14)", accentInk: "#fff", tile: "#d9e7f6", track: "#dfebf8", thumb: "#9ebad8", thumbHover: "#7c9ec2" },
    newsprint:  { name: "Newsprint",       dark: false, bg: "#ececea", bar: "rgba(249,249,247,.94)", ink: "#111111", muted: "#5e5e5a", border: "rgba(17,17,17,.14)", toolBg: "rgba(17,17,17,.05)", toolBd: "rgba(17,17,17,.2)", toolHover: "rgba(17,17,17,.1)", accent: "#111111", accentSoft: "rgba(17,17,17,.1)", accentInk: "#fff", tile: "#deded9", track: "#e2e2de", thumb: "#b5b5ae", thumbHover: "#91918a" },
  };

  function applyTheme(body, id) {
    const key = GALLERY_THEMES[id] ? id : "darkroom";
    const t = GALLERY_THEMES[key];
    const s = body.style;
    if (t.defaultBg) {
      s.removeProperty("--gal-bg");
      s.removeProperty("--gal-bg-blend");
    } else {
      s.setProperty("--gal-bg", t.bg);
      s.setProperty("--gal-bg-blend", "normal");
    }
    s.setProperty("--gal-bar-bg", t.bar);
    s.setProperty("--gal-ink", t.ink);
    s.setProperty("--gal-muted", t.muted);
    s.setProperty("--gal-border", t.border);
    s.setProperty("--gal-tool-bg", t.toolBg);
    s.setProperty("--gal-tool-bd", t.toolBd);
    s.setProperty("--gal-tool-hover", t.toolHover);
    s.setProperty("--gal-accent", t.accent);
    s.setProperty("--gal-accent-soft", t.accentSoft);
    s.setProperty("--gal-accent-ink", t.accentInk);
    s.setProperty("--gal-dl-bd", t.accent);
    s.setProperty("--gal-share-ink", t.dark ? "#ffe8e5" : "#7f1d1d");
    s.setProperty("--gal-tile-bg", t.tile);
    s.setProperty("--gal-track", t.track);
    s.setProperty("--gal-thumb", t.thumb);
    s.setProperty("--gal-thumb-hover", t.thumbHover);

    // Match the outer Windows XP Luna frame & titlebar to the active theme
    const w = win ? win.style : null;
    if (w) {
      if (t.defaultBg) {
        w.removeProperty("--frame");
        w.removeProperty("--frame-edge");
        w.removeProperty("--frame-inner");
        w.removeProperty("--titlebar");
        w.removeProperty("--title-shadow");
        w.removeProperty("--gal-meta-bg");
      } else {
        const base = t.dark ? t.bar.replace(/rgba?\(([^)]+)\)/, (_, v) => `rgb(${v.split(",").slice(0, 3).join(",")})`) : t.accent;
        const frame = t.dark ? `color-mix(in srgb, ${base} 78%, ${t.accent} 22%)` : `color-mix(in srgb, ${t.accent} 78%, #ffffff 22%)`;
        const hi = `color-mix(in srgb, ${frame} 70%, #ffffff 30%)`;
        const lo = `color-mix(in srgb, ${frame} 72%, #000000 28%)`;
        const edge = `color-mix(in srgb, ${frame} 55%, #000000 45%)`;
        const inner = `color-mix(in srgb, ${frame} 65%, #000000 35%)`;
        w.setProperty("--frame", frame);
        w.setProperty("--frame-edge", edge);
        w.setProperty("--frame-inner", inner);
        w.setProperty("--title-shadow", edge);
        w.setProperty("--titlebar", `linear-gradient(180deg, ${hi} 0%, ${frame} 12%, ${frame} 84%, ${lo} 94%, ${edge} 100%)`);
        w.setProperty("--gal-meta-bg", "rgba(0, 0, 0, .28)");
      }
    }
  }

  // At the end of the gallery, while the photos are fresh: leave a Google review, book a shoot
  // (both in a new tab, so the gallery stays open)
  function thanksHtml() {
    const links = [[SITE.reviewsUrl, "★ Leave a Google review"], [SITE.bookUrl, "Book a shoot"]].filter(([url]) => url);
    if (!links.length) return "";
    return `<div class="gal-thanks">
            <p>Thanks for letting me capture these!</p>
            <div class="gal-thanks-links">${links.map(([url, label]) =>
              `<a class="gal-tool" href="${esc(url)}" target="_blank" rel="noopener">${label}</a>`).join("")}</div>
          </div>`;
  }

  // Built-in example gallery (/shots/example) using photos already on kev-bot.me
  const EXAMPLE_GALLERY = {
    slug: "example",
    isExample: true,
    title: "Rodrigo & Shoko",
    date: "June 14, 2026",
    location: "Laguna Beach, CA",
    note: "Example private gallery! Tap any shot to view full-screen, heart your favorites to send them back to Kevin, or download Web Size or Full-Res Originals.",
    cover_id: "p01",
    drive_folder_url: "https://drive.google.com/",
    expires_at: "",
    scenes: ["Ceremony", "Golden Hour", "Portraits"],
    photos: [
      { id: "p01", name: "RS-0252.jpg", scene: "Ceremony",    w: 1800, h: 1013, exif: "35mm · f/2.0 · 1/1000s · ISO 100", thumb: "/assets/img/r-s-final-full-res-252.480w.jpg",      web: "/assets/img/r-s-final-full-res-252.jpg" },
      { id: "p02", name: "RS-0029.jpg", scene: "Ceremony",    w: 1202, h: 1800, exif: "50mm · f/1.8 · 1/800s · ISO 160",  thumb: "/assets/img/r-s-final-full-res-29.480w.jpg",       web: "/assets/img/r-s-final-full-res-29.jpg" },
      { id: "p03", name: "RS-0110.jpg", scene: "Ceremony",    w: 1800, h: 1350, exif: "35mm · f/2.2 · 1/640s · ISO 200",  thumb: "/assets/img/rodrigo-shoko-sneak-peek-10.480w.jpg", web: "/assets/img/rodrigo-shoko-sneak-peek-10.jpg" },
      { id: "p04", name: "RS-0369.jpg", scene: "Golden Hour", w: 1800, h: 1350, exif: "50mm · f/1.4 · 1/500s · ISO 400",  thumb: "/assets/img/r-s-final-full-res-369.480w.jpg",      web: "/assets/img/r-s-final-full-res-369.jpg" },
      { id: "p05", name: "RS-0416.jpg", scene: "Golden Hour", w: 1350, h: 1800, exif: "85mm · f/1.8 · 1/1250s · ISO 100", thumb: "/assets/img/nathan-c-proposal-deliver-16.480w.jpg",web: "/assets/img/nathan-c-proposal-deliver-16.jpg" },
      { id: "p06", name: "RS-0406.jpg", scene: "Golden Hour", w: 1800, h: 1350, exif: "35mm · f/2.0 · 1/640s · ISO 250",  thumb: "/assets/img/rodrigo-shoko-sneak-peek-6.480w.jpg",  web: "/assets/img/rodrigo-shoko-sneak-peek-6.jpg" },
      { id: "p07", name: "RS-0411.jpg", scene: "Golden Hour", w: 1800, h: 1200, exif: "50mm · f/1.8 · 1/800s · ISO 200",  thumb: "/assets/img/rodrigo-shoko-sneak-peek-11.480w.jpg", web: "/assets/img/rodrigo-shoko-sneak-peek-11.jpg" },
      { id: "p08", name: "RS-0506.jpg", scene: "Portraits",   w: 1800, h: 1202, exif: "35mm · f/1.8 · 1/320s · ISO 800",  thumb: "/assets/img/chrisbea-0006.480w.jpg",               web: "/assets/img/chrisbea-0006.jpg" },
      { id: "p09", name: "RS-0518.jpg", scene: "Portraits",   w: 1203, h: 1800, exif: "85mm · f/2.0 · 1/500s · ISO 400",  thumb: "/assets/img/chrisbea-0018.480w.jpg",               web: "/assets/img/chrisbea-0018.jpg" },
      { id: "p10", name: "RS-0525.jpg", scene: "Portraits",   w: 1800, h: 1800, exif: "50mm · f/2.0 · 1/1000s · ISO 100", thumb: "/assets/img/nathan-c-proposal-deliver-5.480w.jpg", web: "/assets/img/nathan-c-proposal-deliver-5.jpg" },
      { id: "p11", name: "RS-0531.jpg", scene: "Portraits",   w: 1800, h: 1012, exif: "35mm · f/2.0 · 1/640s · ISO 200",  thumb: "/assets/img/rodrigo-shoko-sneak-peek-1.480w.jpg",  web: "/assets/img/rodrigo-shoko-sneak-peek-1.jpg" },
      { id: "p12", name: "RS-0544.jpg", scene: "Portraits",   w: 1202, h: 1800, exif: "50mm · f/1.8 · 1/1600s · ISO 100", thumb: "/assets/img/dsc-1291-edited.480w.jpg",             web: "/assets/img/dsc-1291-edited.jpg" },
    ],
  };

  /* ---------- Minimal zero-dependency STORE ZIP builder ----------
     JPEGs are already compressed, so STORE (method 0) is instant and tiny. */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildStoreZip(entries) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);

    for (const { name, data } of entries) {
      const nameBytes = enc.encode(name);
      const crc = crc32(data);
      const len = data.length;

      const lh = new ArrayBuffer(30 + nameBytes.length);
      const lv = new DataView(lh);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8
      lv.setUint16(8, 0, true);      // STORE
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, len, true);
      lv.setUint32(22, len, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      new Uint8Array(lh, 30).set(nameBytes);
      parts.push(new Uint8Array(lh), data);

      const ch = new ArrayBuffer(46 + nameBytes.length);
      const cv = new DataView(ch);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, len, true);
      cv.setUint32(24, len, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      new Uint8Array(ch, 46).set(nameBytes);
      central.push(new Uint8Array(ch));

      offset += 30 + nameBytes.length + len;
    }

    const centralSize = central.reduce((s, a) => s + a.length, 0);
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob([...parts, ...central, new Uint8Array(eocd)], { type: "application/zip" });
  }

  const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- Gallery Controller ---------- */
  let shade, win, toastEl, toastTimer;
  let state = null;
  let onCloseCb = null;
  let resizeTimer = 0;

  function showToast(msg) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "gal-toast";
      toastEl.setAttribute("role", "status");
      toastEl.setAttribute("aria-live", "polite");
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("is-on"), 2600);
  }

  function storageKey(slug) { return `kbsp-gal:${slug}`; }
  function loadSaved(slug) {
    try { return JSON.parse(localStorage.getItem(storageKey(slug)) || "{}") || {}; } catch { return {}; }
  }
  function saveSaved(slug, patch) {
    try {
      const cur = loadSaved(slug);
      localStorage.setItem(storageKey(slug), JSON.stringify({ ...cur, ...patch }));
    } catch { /* private mode / quota */ }
  }

  const VISITOR_KEY = "kbsp-gal-visitor-name";
  function loadVisitorName() {
    try { return (localStorage.getItem(VISITOR_KEY) || "").trim(); } catch { return ""; }
  }
  function saveVisitorName(name) {
    try { localStorage.setItem(VISITOR_KEY, String(name || "").trim()); } catch { /* private mode */ }
  }
  function logVisit(gallery, name) {
    if (!gallery || gallery.isExample || !name) return;
    fetch(`${API_BASE}/gallery/${encodeURIComponent(gallery.slug)}/visitors`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }).catch(() => { /* best effort */ });
  }

  function renderVisitorGate() {
    const g = state.gallery;
    const body = win.querySelector("[data-gal-body]");
    win.classList.add("is-gate");
    applyTheme(body, g.theme || "darkroom");
    win.querySelector("[data-gal-title]").textContent = `kev_bot's shots! · ${g.title}`;
    const metaBadge = win.querySelector("[data-gal-meta]");
    metaBadge.hidden = true;
    document.title = `${g.title} · kev_bot's shots!`;

    body.innerHTML = `
      <div class="gal-state">
        <div class="gal-state-card gal-gate-card">
          <img src="/assets/img/kbsp_logo.png" alt="kev_bot's shots!">
          <h2>${esc(g.title)}</h2>
          <p>Enter your name to view this private gallery. Your device will remember it next time.</p>
          <form class="gal-gate-form" data-gate-form>
            <input type="text" data-gate-name maxlength="120" required autocomplete="name" placeholder="your name">
            <button class="gal-pill primary" type="submit">Enter Gallery →</button>
          </form>
          <p class="gal-gate-err" data-gate-err hidden></p>
        </div>
      </div>`;

    const form = body.querySelector("[data-gate-form]");
    const input = body.querySelector("[data-gate-name]");
    const err = body.querySelector("[data-gate-err]");
    setTimeout(() => { try { input.focus(); } catch {} }, 120);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) {
        err.textContent = "Please enter your name.";
        err.hidden = false;
        return;
      }
      saveVisitorName(name);
      logVisit(g, name);
      win.classList.remove("is-gate");
      renderGallery();
    });
  }

  function photoUrl(gallery, photo, size = "web", dl = false) {
    if (gallery.isExample) return size === "thumb" ? photo.thumb : photo.web;
    const base = `${API_BASE}/gallery/${encodeURIComponent(gallery.slug)}/photo/${encodeURIComponent(photo.id)}?size=${size}`;
    return dl ? `${base}&dl=1` : base;
  }

  function driveDirectUrl(photo) {
    return photo && photo.drive_id
      ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(photo.drive_id)}`
      : "";
  }

  function makeDraggable(el, bar) {
    let dx = 0, dy = 0, sx = 0, sy = 0, dragging = false;
    bar.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, a")) return;
      dragging = true;
      sx = e.clientX - dx; sy = e.clientY - dy;
      el.classList.add("is-dragged");
      el.style.transition = "none";
      bar.setPointerCapture(e.pointerId);
    });
    bar.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      dx = e.clientX - sx; dy = e.clientY - sy;
      el.style.transform = `translate(${dx}px, ${dy}px)`;
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove("is-dragged");
      el.style.transition = "transform 480ms cubic-bezier(.16, 1, .3, 1)";
      el.style.transform = "";
      dx = 0; dy = 0;
      setTimeout(() => { el.style.transition = ""; }, 500);
    };
    bar.addEventListener("pointerup", end);
    bar.addEventListener("pointercancel", end);
  }

  function ensureShell() {
    if (win) return;
    shade = document.createElement("div");
    shade.className = "gallery-shade";
    shade.addEventListener("click", () => close());

    win = document.createElement("div");
    win.className = "window gallery-window";
    win.setAttribute("role", "dialog");
    win.setAttribute("aria-modal", "true");
    win.setAttribute("aria-label", "Private photo gallery");
    win.innerHTML = `
      <div class="titlebar" data-drag>
        ${CAM_SVG}
        <span class="title" data-gal-title>kev_bot's shots! · loading gallery…</span>
        <span class="gal-title-meta" data-gal-meta hidden></span>
        <button class="close" type="button" data-gal-close aria-label="Close gallery">${CLOSE_SVG}</button>
      </div>
      <div class="gallery-body" data-gal-body></div>
    `;
    document.body.appendChild(shade);
    document.body.appendChild(win);

    win.querySelector("[data-gal-close]").addEventListener("click", () => close());
    makeDraggable(win, win.querySelector(".titlebar"));

    addEventListener("resize", () => {
      if (!state || !win.classList.contains("is-open")) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => renderGrid(), 120);
    });
    addEventListener("keydown", onKeyDown);
  }

  function onKeyDown(e) {
    if (!state || !win || !win.classList.contains("is-open")) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      if (e.key === "Escape") { closeModals(); e.stopPropagation(); }
      return;
    }
    const dlOpen = win.querySelector("[data-dl-modal]")?.classList.contains("is-open");
    const favOpen = win.querySelector("[data-fav-modal]")?.classList.contains("is-open");
    if (dlOpen || favOpen) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeModals(); }
      return;
    }
    const lb = win.querySelector("[data-lightbox]");
    if (lb && lb.classList.contains("is-open")) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLightbox(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); stepLightbox(-1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); stepLightbox(1); }
      else if (e.key.toLowerCase() === "f") {
        const p = visiblePhotos()[state.lbIndex];
        if (p) toggleFav(p.id);
      } else if (e.key.toLowerCase() === "z") {
        state.lbZoom = !state.lbZoom;
        updateLightbox();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  function renderLoading(slug) {
    const body = win.querySelector("[data-gal-body]");
    win.querySelector("[data-gal-title]").textContent = "kev_bot's shots! · opening gallery…";
    const meta = win.querySelector("[data-gal-meta]");
    meta.hidden = true;
    body.innerHTML = `
      <div class="gal-state">
        <div class="gal-state-card">
          <img src="/assets/img/kbsp_logo.png" alt="kev_bot's shots!">
          <h2>loading gallery…</h2>
          <p>Fetching ${esc(slug)}…</p>
        </div>
      </div>`;
  }

  function renderError(message) {
    const body = win.querySelector("[data-gal-body]");
    win.querySelector("[data-gal-title]").textContent = "kev_bot's shots! · gallery not found";
    win.querySelector("[data-gal-meta]").hidden = true;
    body.innerHTML = `
      <div class="gal-state">
        <div class="gal-state-card">
          <img src="/assets/img/kbsp_logo.png" alt="kev_bot's shots!">
          <h2>gallery not found</h2>
          <p>${esc(message)}</p>
          <button class="btn is-default" type="button" data-err-close>Back to kev_bot's shots!</button>
        </div>
      </div>`;
    body.querySelector("[data-err-close]").addEventListener("click", () => close());
  }

  function visiblePhotos() {
    if (!state || !state.gallery) return [];
    return state.gallery.photos.filter((p) => {
      if (state.scene !== "All" && p.scene !== state.scene) return false;
      if (state.favOnly && !state.favs.has(p.id)) return false;
      return true;
    });
  }

  function renderGallery() {
    win.classList.remove("is-gate");
    const g = state.gallery;
    const cover = g.photos.find((p) => p.id === g.cover_id) || g.photos[0];
    const metaParts = [g.date, g.location, `${g.photos.length} ${g.photos.length === 1 ? "photo" : "photos"}`].filter(Boolean);
    const hasScenes = g.scenes && g.scenes.length > 1;

    win.querySelector("[data-gal-title]").textContent = `kev_bot's shots! · ${g.title}`;
    const metaBadge = win.querySelector("[data-gal-meta]");
    metaBadge.textContent = `PRIVATE GALLERY · ${g.photos.length} PHOTOS`;
    metaBadge.hidden = false;
    document.title = `${g.title} · kev_bot's shots!`;

    const body = win.querySelector("[data-gal-body]");
    body.innerHTML = `
      <div class="gal-scroll" data-gal-scroll>
        <header class="gal-hero">
          ${cover ? `<img class="gal-hero-bg" src="${esc(photoUrl(g, cover, "web"))}" alt="${esc(g.title)}">` : ""}
          <div class="gal-hero-content">
            <span class="gal-hero-badge">
              <img src="/assets/img/kbsp_logo.png" alt="">
              private gallery
            </span>
            <h1>${esc(g.title)}</h1>
            <p class="gal-hero-meta">${esc(metaParts.join(" · "))}</p>
            ${g.note ? `<p class="gal-hero-note">${esc(g.note)}</p>` : ""}
            <div class="gal-hero-actions">
              <button class="gal-pill primary" type="button" data-scroll-grid>View Gallery ↓</button>
              <button class="gal-pill ghost" type="button" data-hero-dl>↓ Download All</button>
            </div>
          </div>
        </header>

        <div class="gal-toolbar" data-gal-toolbar>
          <nav class="gal-scenes" aria-label="Gallery scenes" data-scene-tabs ${hasScenes ? "" : "hidden"}></nav>
          <div class="gal-controls">
            <button class="gal-tool is-heart" type="button" data-fav-filter>♥ Favorites (<span data-fav-count>0</span>)</button>
            <button class="gal-tool is-share" type="button" data-share-favs>✉ Send Favorites</button>
            <button class="gal-tool" type="button" data-layout-toggle>⊞ Editorial</button>
            <button class="gal-tool" type="button" data-select-toggle>✓ Select</button>
            <button class="gal-tool is-dl" type="button" data-open-dl>↓ Download</button>
          </div>
        </div>

        <section class="gal-grid-wrap">
          <div class="gal-section-head">
            <h2 data-grid-heading>all photos</h2>
            <span data-grid-count></span>
          </div>
          <div data-photo-grid></div>
        </section>

        <footer class="gal-footer">
          ${thanksHtml()}
          <img src="/assets/img/kbsp_logo.png" alt="kev_bot's shots!">
          <div>shot by kev_bot · shots@kev-bot.me${g.expires_at ? ` · available through ${esc(g.expires_at)}` : ""}</div>
        </footer>
      </div>

      <!-- Fluid Lightbox -->
      <div class="gal-lightbox" data-lightbox role="dialog" aria-modal="true" aria-label="Photo lightbox">
        <div class="gal-lb-top">
          <span class="gal-lb-counter" data-lb-counter></span>
          <div class="gal-lb-actions">
            <button class="gal-tool is-heart" type="button" data-lb-fav>♥ Favorite</button>
            <button class="gal-tool" type="button" data-lb-zoom>🔍 Zoom</button>
            <button class="gal-tool is-dl" type="button" data-lb-dl>↓ Download</button>
            <button class="gal-tool" type="button" data-lb-close>✕ Close</button>
          </div>
        </div>
        <div class="gal-lb-stage" data-lb-stage>
          <button class="gal-lb-nav gal-lb-prev" type="button" data-lb-prev aria-label="Previous photo">‹</button>
          <img data-lb-img src="" alt="">
          <button class="gal-lb-nav gal-lb-next" type="button" data-lb-next aria-label="Next photo">›</button>
        </div>
        <div class="gal-lb-exif" data-lb-exif></div>
        <div class="gal-lb-strip" data-lb-strip></div>
      </div>

      <!-- Windows XP Download Dialog -->
      <div class="gal-modal-bg" data-dl-modal role="dialog" aria-modal="true" aria-label="Download photos">
        <div class="window gal-xp-dialog">
          <div class="titlebar">
            <span class="title" data-dl-title>Download Photos</span>
            <button class="close" type="button" data-modal-close aria-label="Close">${CLOSE_SVG}</button>
          </div>
          <div class="gal-xp-body">
            <div class="gal-xp-banner">
              <div>
                <h3 data-dl-scope></h3>
                <p data-dl-sub></p>
              </div>
              <img src="/assets/img/kbsp_logo.png" alt="">
            </div>
            <fieldset class="xp-group">
              <legend>Image resolution</legend>
              <label class="gal-dl-opt">
                <input type="radio" name="gal-dl-res" value="web" checked>
                <span><strong>Web Size (2048px)</strong><small>Fast download · crisp for phones, sharing &amp; Instagram</small></span>
              </label>
              <label class="gal-dl-opt" data-orig-opt>
                <input type="radio" name="gal-dl-res" value="orig">
                <span><strong>Full-Res Original (Google Drive)</strong><small data-orig-hint>Print quality · full camera resolution</small></span>
              </label>
            </fieldset>
            <div class="gal-xp-progress" data-dl-progress>
              <p class="gal-xp-progress-label"><span data-dl-prog-text>Packing ZIP…</span><span data-dl-prog-pct>0%</span></p>
              <div class="gal-xp-bar"><span data-dl-prog-fill></span></div>
            </div>
            <div class="xp-buttons">
              <button class="btn" type="button" data-modal-close>Cancel</button>
              <button class="btn is-default" type="button" data-dl-go>Download</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Windows XP Share Favorites Dialog -->
      <div class="gal-modal-bg" data-fav-modal role="dialog" aria-modal="true" aria-label="Send favorites to Kevin">
        <div class="window gal-xp-dialog">
          <div class="titlebar">
            <span class="title">Send Favorites to Kevin</span>
            <button class="close" type="button" data-modal-close aria-label="Close">${CLOSE_SVG}</button>
          </div>
          <div class="gal-xp-body">
            <div class="gal-xp-banner">
              <div>
                <h3 data-fav-title>Share your favorite shots</h3>
                <p>Save your ♥ picks so Kevin knows which photos you loved most.</p>
              </div>
              <img src="/assets/img/kbsp_logo.png" alt="">
            </div>
            <div class="gal-fav-preview" data-fav-preview></div>
            <form data-fav-form>
              <fieldset class="xp-group">
                <legend>Your info</legend>
                <label class="xp-row" for="gal-fav-name"><span class="xp-label"><u>N</u>ame: <b aria-hidden="true">*</b></span><input id="gal-fav-name" name="name" required maxlength="120" autocomplete="name" placeholder="your name"></label>
                <label class="xp-row" for="gal-fav-email"><span class="xp-label"><u>E</u>mail: <b aria-hidden="true">*</b></span><input id="gal-fav-email" name="email" type="email" required maxlength="200" autocomplete="email" placeholder="you@example.com"></label>
                <label class="xp-row xp-row-tall" for="gal-fav-note"><span class="xp-label"><u>N</u>ote:</span><textarea id="gal-fav-note" name="note" rows="3" maxlength="1000" placeholder="optional — prints, album picks, or just say hi!"></textarea></label>
              </fieldset>
              <p class="gal-form-msg" data-fav-msg hidden></p>
              <div class="xp-buttons">
                <button class="btn" type="button" data-modal-close>Cancel</button>
                <button class="btn is-default" type="submit" data-fav-submit>Send Favorites</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    `;

    // Wire toolbar & hero buttons
    body.querySelector("[data-scroll-grid]").addEventListener("click", () => {
      body.querySelector("[data-gal-toolbar]").scrollIntoView({ behavior: "smooth" });
    });
    body.querySelector("[data-hero-dl]").addEventListener("click", () => openDownloadModal(null));
    body.querySelector("[data-open-dl]").addEventListener("click", () => openDownloadModal(null));
    body.querySelector("[data-fav-filter]").addEventListener("click", () => {
      state.favOnly = !state.favOnly;
      renderControls();
      renderGrid();
    });
    body.querySelector("[data-share-favs]").addEventListener("click", () => openFavModal());
    body.querySelector("[data-layout-toggle]").addEventListener("click", () => {
      state.layout = state.layout === "justified" ? "editorial" : "justified";
      renderControls();
      renderGrid();
    });
    body.querySelector("[data-select-toggle]").addEventListener("click", () => {
      state.selectMode = !state.selectMode;
      if (!state.selectMode) state.selected.clear();
      renderControls();
      renderGrid();
    });
    applyTheme(body, g.theme || "darkroom");
    const savedVisitor = loadVisitorName();
    const favNameInput = body.querySelector("#gal-fav-name");
    if (favNameInput && !favNameInput.value && savedVisitor) favNameInput.value = savedVisitor;

    // Wire lightbox
    body.querySelector("[data-lb-prev]").addEventListener("click", () => stepLightbox(-1));
    body.querySelector("[data-lb-next]").addEventListener("click", () => stepLightbox(1));
    body.querySelector("[data-lb-close]").addEventListener("click", closeLightbox);
    body.querySelector("[data-lb-zoom]").addEventListener("click", () => { state.lbZoom = !state.lbZoom; updateLightbox(); });
    body.querySelector("[data-lb-img]").addEventListener("click", () => { state.lbZoom = !state.lbZoom; updateLightbox(); });
    body.querySelector("[data-lb-fav]").addEventListener("click", () => {
      const p = visiblePhotos()[state.lbIndex];
      if (p) toggleFav(p.id);
    });
    body.querySelector("[data-lb-dl]").addEventListener("click", () => {
      const p = visiblePhotos()[state.lbIndex];
      if (p) openDownloadModal(p);
    });

    // Touch swipe on lightbox stage
    let touchX = 0;
    const stage = body.querySelector("[data-lb-stage]");
    stage.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; }, { passive: true });
    stage.addEventListener("touchend", (e) => {
      const dx = e.changedTouches[0].clientX - touchX;
      if (Math.abs(dx) > 45 && !state.lbZoom) stepLightbox(dx > 0 ? -1 : 1);
    }, { passive: true });

    // Wire modal close buttons
    body.querySelectorAll("[data-modal-close]").forEach((btn) => btn.addEventListener("click", closeModals));
    body.querySelector("[data-dl-go]").addEventListener("click", runDownload);
    body.querySelector("[data-fav-form]").addEventListener("submit", submitFavorites);

    renderControls();
    renderGrid();
  }

  function renderControls() {
    const g = state.gallery;
    const tabsEl = win.querySelector("[data-scene-tabs]");
    if (tabsEl && g.scenes && g.scenes.length > 1) {
      const scenes = ["All", ...g.scenes];
      tabsEl.innerHTML = scenes.map((s) => {
        const count = s === "All" ? g.photos.length : g.photos.filter((p) => p.scene === s).length;
        return `<button type="button" class="gal-scene-tab ${state.scene === s ? "is-active" : ""}" data-scene="${esc(s)}">${esc(s)} (${count})</button>`;
      }).join("");
      tabsEl.querySelectorAll(".gal-scene-tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.scene = btn.dataset.scene;
          renderControls();
          renderGrid();
        });
      });
    }

    win.querySelector("[data-fav-count]").textContent = state.favs.size;
    win.querySelector("[data-fav-filter]").classList.toggle("is-active", state.favOnly);
    win.querySelector("[data-layout-toggle]").textContent = state.layout === "justified" ? "⊞ Editorial" : "▤ Justified";

    const selBtn = win.querySelector("[data-select-toggle]");
    selBtn.classList.toggle("is-active", state.selectMode);
    selBtn.textContent = state.selectMode ? `✓ Selecting (${state.selected.size})` : "✓ Select";

    const dlBtn = win.querySelector("[data-open-dl]");
    if (state.selected.size > 0) dlBtn.textContent = `↓ Download (${state.selected.size})`;
    else if (state.favOnly) dlBtn.textContent = `↓ Download Favorites (${state.favs.size})`;
    else dlBtn.textContent = "↓ Download";
  }

  function tileHTML(p, idx, extraClass = "", style = "") {
    const isFav = state.favs.has(p.id);
    const isSel = state.selected.has(p.id);
    const thumbSrc = photoUrl(state.gallery, p, "thumb");
    return `
      <div class="gal-tile ${extraClass} ${isFav ? "is-fav" : ""} ${isSel ? "is-selected" : ""}"
           data-id="${esc(p.id)}" style="--i:${idx}; ${style}" tabindex="0" role="button" aria-label="View ${esc(p.name)}">
        <img src="${esc(thumbSrc)}" alt="${esc(p.name)}" loading="lazy" decoding="async">
        <div class="gal-tile-overlay">
          <div class="gal-tile-bar">
            <button type="button" class="gal-act ${isSel ? "is-sel" : ""}" data-act="select" title="Select for download" aria-label="Select ${esc(p.name)}">✓</button>
            <button type="button" class="gal-act ${isFav ? "is-fav" : ""}" data-act="fav" title="Favorite" aria-label="Favorite ${esc(p.name)}">♥</button>
          </div>
          <div class="gal-tile-bar">
            <span class="gal-tile-name">${esc(p.name)}</span>
            <button type="button" class="gal-act" data-act="dl" title="Download photo" aria-label="Download ${esc(p.name)}">↓</button>
          </div>
        </div>
      </div>`;
  }

  function renderGrid() {
    const gridEl = win.querySelector("[data-photo-grid]");
    if (!gridEl) return;
    const list = visiblePhotos();
    const label = state.favOnly ? "favorites" : (state.scene === "All" ? "all photos" : state.scene.toLowerCase());
    win.querySelector("[data-grid-heading]").textContent = label;
    win.querySelector("[data-grid-count]").textContent = `${list.length} ${list.length === 1 ? "shot" : "shots"}`;

    if (!list.length) {
      gridEl.innerHTML = `<div class="gal-empty">No photos here yet — tap ♥ on any photo to add it to your favorites.</div>`;
      return;
    }

    if (state.layout === "editorial") {
      gridEl.innerHTML = `<div class="gal-editorial">${list.map((p, i) => {
        const wide = (p.w / p.h) > 1.45 && i % 3 === 0 ? "is-wide" : "";
        return tileHTML(p, i, wide, `aspect-ratio:${p.w}/${p.h};`);
      }).join("")}</div>`;
    } else {
      const containerW = Math.max(280, gridEl.clientWidth || 920);
      const targetH = containerW < 540 ? 185 : 275;
      const gap = 8;
      const rows = [];
      let row = [], arSum = 0;

      list.forEach((p, idx) => {
        const ar = p.w / p.h;
        row.push({ p, idx, ar });
        arSum += ar;
        if (arSum * targetH + gap * (row.length - 1) >= containerW) {
          const exactH = Math.max(145, Math.min(370, (containerW - gap * (row.length - 1)) / arSum));
          rows.push({ items: row, h: exactH });
          row = []; arSum = 0;
        }
      });
      if (row.length) {
        const h = Math.min(targetH * 1.08, (containerW - gap * (row.length - 1)) / Math.max(arSum, 1.8));
        rows.push({ items: row, h: Math.max(155, h) });
      }

      gridEl.innerHTML = `<div class="gal-justified">${rows.map((r) => `
        <div class="gal-row" style="height:${Math.round(r.h)}px">
          ${r.items.map((it) => tileHTML(it.p, it.idx, "", `flex:${it.ar} 1 0%;`)).join("")}
        </div>`).join("")}</div>`;
    }

    gridEl.querySelectorAll(".gal-tile").forEach((tile) => {
      const id = tile.dataset.id;
      const photo = state.gallery.photos.find((x) => x.id === id);
      const activate = (e) => {
        const actBtn = e.target.closest && e.target.closest("[data-act]");
        if (actBtn) {
          e.stopPropagation();
          const act = actBtn.dataset.act;
          if (act === "fav") toggleFav(id);
          else if (act === "select") toggleSelect(id);
          else if (act === "dl") openDownloadModal(photo);
          return;
        }
        if (state.selectMode) toggleSelect(id);
        else openLightbox(visiblePhotos().findIndex((x) => x.id === id));
      };
      tile.addEventListener("click", activate);
      tile.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(e); }
      });
    });
  }

  function toggleFav(id) {
    if (state.favs.has(id)) state.favs.delete(id);
    else state.favs.add(id);
    saveSaved(state.gallery.slug, { favs: [...state.favs] });
    renderControls();
    renderGrid();
    if (state.lbIndex >= 0) updateLightbox();
  }

  function toggleSelect(id) {
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    renderControls();
    renderGrid();
  }

  /* ---------- Lightbox ---------- */
  function openLightbox(index) {
    const list = visiblePhotos();
    if (!list.length || index < 0) return;
    state.lbIndex = index;
    state.lbZoom = false;
    updateLightbox();
    win.querySelector("[data-lightbox]").classList.add("is-open");
  }
  function closeLightbox() {
    win.querySelector("[data-lightbox]")?.classList.remove("is-open");
    state.lbIndex = -1;
    state.lbZoom = false;
  }
  function stepLightbox(delta) {
    state.lbIndex += delta;
    state.lbZoom = false;
    updateLightbox();
  }
  function updateLightbox() {
    const list = visiblePhotos();
    if (!list.length) { closeLightbox(); return; }
    state.lbIndex = (state.lbIndex + list.length) % list.length;
    const p = list[state.lbIndex];
    const img = win.querySelector("[data-lb-img]");
    img.src = photoUrl(state.gallery, p, "web");
    img.alt = p.name;
    img.classList.toggle("is-zoomed", state.lbZoom);
    win.querySelector("[data-lb-counter]").textContent = `${String(state.lbIndex + 1).padStart(2, "0")} / ${String(list.length).padStart(2, "0")} · ${p.name}`;
    win.querySelector("[data-lb-exif]").textContent = [p.scene, p.exif].filter(Boolean).join(" · ");

    const favBtn = win.querySelector("[data-lb-fav]");
    const isFav = state.favs.has(p.id);
    favBtn.classList.toggle("is-active", isFav);
    favBtn.textContent = isFav ? "♥ Favorited" : "♥ Favorite";

    const strip = win.querySelector("[data-lb-strip]");
    strip.innerHTML = list.map((item, idx) => `
      <button type="button" class="gal-lb-thumb ${idx === state.lbIndex ? "is-active" : ""}" data-idx="${idx}" aria-label="View ${esc(item.name)}">
        <img src="${esc(photoUrl(state.gallery, item, "thumb"))}" alt="" loading="lazy">
      </button>`).join("");
    strip.querySelectorAll(".gal-lb-thumb").forEach((b) => {
      b.addEventListener("click", () => {
        state.lbIndex = Number(b.dataset.idx);
        state.lbZoom = false;
        updateLightbox();
      });
    });
    const activeThumb = strip.querySelector(".is-active");
    if (activeThumb) activeThumb.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }

  /* ---------- Downloads (Web Size via R2 / Full-Res via Google Drive) ---------- */
  function closeModals() {
    win.querySelector("[data-dl-modal]")?.classList.remove("is-open");
    win.querySelector("[data-fav-modal]")?.classList.remove("is-open");
  }

  function currentDownloadList() {
    if (state.dlSingle) return [state.dlSingle];
    if (state.selected.size > 0) return state.gallery.photos.filter((p) => state.selected.has(p.id));
    if (state.favOnly && state.favs.size > 0) return state.gallery.photos.filter((p) => state.favs.has(p.id));
    return state.gallery.photos;
  }

  function openDownloadModal(singlePhoto) {
    state.dlSingle = singlePhoto || null;
    const g = state.gallery;
    const list = currentDownloadList();
    const modal = win.querySelector("[data-dl-modal]");
    const prog = win.querySelector("[data-dl-progress]");
    const goBtn = win.querySelector("[data-dl-go]");
    prog.classList.remove("is-on");
    win.querySelector("[data-dl-prog-fill]").style.width = "0%";
    goBtn.disabled = false;

    const hasDrive = singlePhoto ? Boolean(singlePhoto.drive_id || g.drive_folder_url) : Boolean(g.drive_folder_url);
    const origOpt = win.querySelector("[data-orig-opt]");
    origOpt.hidden = !hasDrive;
    const origRadio = origOpt.querySelector("input");
    if (!hasDrive) win.querySelector('input[name="gal-dl-res"][value="web"]').checked = true;

    const origHint = win.querySelector("[data-orig-hint]");
    if (singlePhoto) {
      win.querySelector("[data-dl-title]").textContent = `Download ${singlePhoto.name}`;
      win.querySelector("[data-dl-scope]").textContent = `Download ${singlePhoto.name}`;
      win.querySelector("[data-dl-sub]").textContent = "Choose Web Size (instant) or Full-Res Original from Google Drive.";
      origHint.textContent = singlePhoto.drive_id
        ? "Direct full-resolution download from Google Drive"
        : "Opens the gallery's Google Drive folder for full-res originals";
      goBtn.textContent = "Download Photo";
    } else {
      const label = state.selected.size > 0
        ? `${list.length} Selected Photos`
        : (state.favOnly && state.favs.size > 0 ? `${list.length} Favorited Photos` : `Full Gallery (${list.length} photos)`);
      win.querySelector("[data-dl-title]").textContent = "Download Photos";
      win.querySelector("[data-dl-scope]").textContent = `Download ${label}`;
      win.querySelector("[data-dl-sub]").textContent = "Web Size packs a ZIP right here; Full-Res opens the Google Drive folder.";
      origHint.textContent = "Opens the shared Google Drive folder so Drive can zip full-res print files";
      goBtn.textContent = "Download";
    }
    if (origRadio) origRadio.disabled = !hasDrive;
    modal.classList.add("is-open");
  }

  function triggerLinkDownload(href, filename) {
    const a = document.createElement("a");
    a.href = href;
    if (filename) a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function runDownload() {
    const g = state.gallery;
    const res = win.querySelector('input[name="gal-dl-res"]:checked')?.value || "web";
    const list = currentDownloadList();
    if (!list.length) { closeModals(); return; }

    // Full-Res Original -> Google Drive
    if (res === "orig") {
      if (state.dlSingle && state.dlSingle.drive_id) {
        triggerLinkDownload(driveDirectUrl(state.dlSingle), state.dlSingle.name);
        closeModals();
        showToast(`Starting Google Drive download: ${state.dlSingle.name}`);
      } else if (g.drive_folder_url) {
        window.open(g.drive_folder_url, "_blank", "noopener,noreferrer");
        closeModals();
        showToast("Opened Google Drive folder for full-res originals");
      } else {
        showToast("No Google Drive link attached to this gallery yet");
      }
      return;
    }

    // Single Web Size photo -> direct download
    if (list.length === 1) {
      const p = list[0];
      triggerLinkDownload(photoUrl(g, p, "web", true), p.name);
      closeModals();
      showToast(`Downloading ${p.name}`);
      return;
    }

    // Multi-photo Web Size -> fetch from R2 & pack STORE ZIP in browser with XP progress bar
    const goBtn = win.querySelector("[data-dl-go]");
    const prog = win.querySelector("[data-dl-progress]");
    const fill = win.querySelector("[data-dl-prog-fill]");
    const pctEl = win.querySelector("[data-dl-prog-pct]");
    const txtEl = win.querySelector("[data-dl-prog-text]");
    goBtn.disabled = true;
    prog.classList.add("is-on");

    try {
      const entries = [];
      const usedNames = new Set();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        txtEl.textContent = `Fetching ${i + 1} / ${list.length}…`;
        const resp = await fetch(photoUrl(g, p, "web"));
        if (!resp.ok) throw new Error(`Could not download ${p.name}`);
        const buf = new Uint8Array(await resp.arrayBuffer());
        let fname = (p.scene ? `${p.scene}/` : "") + p.name;
        if (usedNames.has(fname)) fname = `${i + 1}-${fname}`;
        usedNames.add(fname);
        entries.push({ name: fname, data: buf });
        const pct = Math.round(((i + 1) / list.length) * 95);
        fill.style.width = `${pct}%`;
        pctEl.textContent = `${pct}%`;
      }
      txtEl.textContent = "Building ZIP…";
      const blob = buildStoreZip(entries);
      fill.style.width = "100%";
      pctEl.textContent = "100%";

      const zipName = `${g.slug}-web.zip`;
      const blobUrl = URL.createObjectURL(blob);
      triggerLinkDownload(blobUrl, zipName);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      closeModals();
      showToast(`Saved ${zipName} (${list.length} photos)`);
    } catch (err) {
      console.error(err);
      goBtn.disabled = false;
      txtEl.textContent = "Download failed — try again.";
      showToast("Download failed — please try again");
    }
  }

  /* ---------- Share Favorites Dialog (Name + Email + Note -> D1) ---------- */
  function openFavModal() {
    const g = state.gallery;
    const picked = g.photos.filter((p) => state.favs.has(p.id));
    if (!picked.length) {
      showToast("Tap ♥ on a few photos first to build your favorites list!");
      return;
    }
    const modal = win.querySelector("[data-fav-modal]");
    const msg = win.querySelector("[data-fav-msg]");
    msg.hidden = true;
    msg.classList.remove("is-ok");

    win.querySelector("[data-fav-title]").textContent = `Send ${picked.length} ${picked.length === 1 ? "favorite" : "favorites"} to Kevin`;
    win.querySelector("[data-fav-preview]").innerHTML = picked
      .map((p) => `<img src="${esc(photoUrl(g, p, "thumb"))}" alt="${esc(p.name)}" title="${esc(p.name)}">`)
      .join("");

    const saved = loadSaved(g.slug);
    const form = win.querySelector("[data-fav-form]");
    if (saved.name && !form.name.value) form.name.value = saved.name;
    if (saved.email && !form.email.value) form.email.value = saved.email;
    win.querySelector("[data-fav-submit]").disabled = false;

    modal.classList.add("is-open");
    form.name.focus();
  }

  async function submitFavorites(e) {
    e.preventDefault();
    const g = state.gallery;
    const form = e.target;
    const name = form.name.value.trim();
    const email = form.email.value.trim();
    const note = form.note.value.trim();
    const photo_ids = [...state.favs];
    const msg = win.querySelector("[data-fav-msg]");
    const submitBtn = win.querySelector("[data-fav-submit]");

    if (!name || !email) {
      msg.textContent = "Please enter both your name and email.";
      msg.hidden = false;
      return;
    }
    saveSaved(g.slug, { name, email, favs: photo_ids });

    if (g.isExample) {
      msg.textContent = `Demo saved! (${photo_ids.length} favorites for ${name})`;
      msg.classList.add("is-ok");
      msg.hidden = false;
      setTimeout(() => { closeModals(); showToast(`Sent ${photo_ids.length} favorites (demo)`); }, 900);
      return;
    }

    submitBtn.disabled = true;
    msg.hidden = true;
    try {
      const resp = await fetch(`${API_BASE}/gallery/${encodeURIComponent(g.slug)}/favorites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, note, photo_ids }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || "Could not send favorites");
      msg.textContent = `Sent! Kevin got your ${data.count || photo_ids.length} favorites.`;
      msg.classList.add("is-ok");
      msg.hidden = false;
      form.note.value = "";
      setTimeout(() => { closeModals(); showToast("Favorites sent to Kevin ♥"); }, 1100);
    } catch (err) {
      submitBtn.disabled = false;
      msg.textContent = err.message || "Something went wrong — please try again.";
      msg.classList.remove("is-ok");
      msg.hidden = false;
    }
  }

  /* ---------- Public API ---------- */
  async function open(slug, opts = {}) {
    ensureShell();
    onCloseCb = opts.onClose || null;
    const cleanSlug = String(slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "");

    // Ensure search engines don't index private gallery links
    if (!document.querySelector('meta[name="robots"][content*="noindex"]')) {
      const m = document.createElement("meta");
      m.name = "robots";
      m.content = "noindex, nofollow";
      document.head.appendChild(m);
    }

    state = {
      slug: cleanSlug,
      gallery: null,
      scene: "All",
      favOnly: false,
      layout: "justified",
      selectMode: false,
      favs: new Set(loadSaved(cleanSlug).favs || []),
      selected: new Set(),
      lbIndex: -1,
      lbZoom: false,
      dlSingle: null,
    };

    renderLoading(cleanSlug);
    requestAnimationFrame(() => {
      shade.classList.add("is-on");
      win.classList.add("is-open");
    });

    try {
      let gallery;
      if (cleanSlug === "example") {
        gallery = EXAMPLE_GALLERY;
      } else {
        const resp = await fetch(`${API_BASE}/gallery/${encodeURIComponent(cleanSlug)}`);
        if (resp.status === 404) throw new Error("This gallery link wasn't found or may have expired. Double-check the URL with Kevin!");
        if (!resp.ok) throw new Error("Couldn't load the gallery right now. Please try refreshing.");
        gallery = await resp.json();
      }
      if (!state || state.slug !== cleanSlug) return;
      state.gallery = gallery;
      // Keep only valid photo IDs in saved favorites
      const validIds = new Set((gallery.photos || []).map((p) => p.id));
      state.favs = new Set([...state.favs].filter((id) => validIds.has(id)));
      const savedName = loadVisitorName();
      if (savedName || gallery.isExample) {
        if (savedName) logVisit(gallery, savedName);
        renderGallery();
      } else {
        renderVisitorGate();
      }
    } catch (err) {
      if (!state || state.slug !== cleanSlug) return;
      renderError(err.message || "Couldn't load this gallery.");
    }
  }

  function close(silent = false) {
    if (!win || !win.classList.contains("is-open")) return;
    closeModals();
    closeLightbox();
    win.classList.remove("is-open", "is-gate");
    shade.classList.remove("is-on");
    state = null;
    if (!silent && typeof onCloseCb === "function") {
      const cb = onCloseCb;
      onCloseCb = null;
      cb();
    }
  }

  window.KBSPGallery = {
    open,
    close,
    get isOpen() { return Boolean(win && win.classList.contains("is-open")); },
  };
})();
