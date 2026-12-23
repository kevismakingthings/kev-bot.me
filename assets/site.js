/* ==========================================================
   kev_bot.me — desktop edition
   - BIOS boot screen that waits for fonts + page content
   - dithered, pulsing background (canvas)
   - HOME window that "pixel-blurs" in
   - subpage windows that pop out of the HOME list
   ========================================================== */
(() => {
  "use strict";

  /* ==========================================================
     SETTINGS — defaults only. The real values come from site.toml:
     tools/build.py puts them in each page as <script id="kb-settings">,
     and they replace these. Change site.toml, not this.
     ========================================================== */
  const SETTINGS = withSiteSettings({
    // ---- Boot: BIOS screen, then the splash logo — an even 50/50 split ----
    biosMs: 600,             // BIOS text
    splashMs: 600,           // splash logo: drawing + hold + fade to black
                             // (waits longer if loading is slow). Equal numbers = a 50/50 split.
    splashHoldMs: 300,       // the finished logo stays up this long (part of splashMs)
    biosText: {
      title: "KevBIOS v6.09XP, An Energy Saving Ally",
      copyright: "Copyright (C) 2001-{year}, Kev_Bot Megatrends, Inc.",   // {year} = this year
      board: "KEV_BOT.ME HOMEPAGE BIOS REV 1.0",
      cpu: "Main Processor : Kev_Bot Brain(tm) 2600MHz",
      memoryLabel: "Memory Testing :",
      memoryKB: 524288,
      drives: [              // [label, what it "finds"] — add or remove lines freely
        ["Detecting IDE Primary Master  ...", "KB-HDD 40GB"],
        ["Detecting IDE Primary Slave   ...", "Camera"],
        ["Detecting IDE Secondary Master ..", "Guitar"],
        ["Detecting IDE Secondary Slave ...", "Skateboard"],
      ],
      starting: "Starting kev_bot.me",
      setupLocked: "SETUP is locked by Kev_Bot. Nice try :)",   // shown if someone presses DEL
      biosId: "{date}-KB-XP-6A69KB0T-00",                        // bottom line; {date} = today
    },

    // ---- HOME window ----
    homeEnterMs: 500,        // HOME pixel-blur + fade + scale in, while the screen fades up from black
    springMs: 500,           // a dragged window springing back to the center
    reelEnterMs: 1500,       // photos page: the reel sliding in from the right edge of the screen
    reelBurstMs: 2200,       //   its fast start easing into the normal glide
    sectionMs: 1100,         // photos page: sliding from one section to the next
    sectionBlur: 1.4,        //   the most motion blur while sliding one section (more when skipping several)
    aboutTypeMs: 2000,       //   the about me text typing itself out
    textDecodeMs: 650,       //   reviews and prices: their text decoding, every line at once
    dialRestMs: 2800,        // what-I-shoot dial: rest on each item
    dialStepMs: 340,         //   click to the next one
    typing: { typeMs: 170, eraseMs: 100, holdMs: 1300, gapMs: 320 },   // the . ? ... ! after the title

    // ---- Background ----
    background: {
      centerHue: 24,         // pastel orange (0-360 around the color wheel)
      edgeHue: 150,          // mint green
      spin: 0.6,             // degrees per second both colors drift around the wheel
      ringSpeed: 0.3,        // ring pulses per second
      rings: 2.4,            // rings from the center to the corners
    },
    icons: {},               // title-bar icon per page id (site.toml: icon)
    aliases: { photos: "shots", gallery: "shots", kbsp: "shots" },   // old addresses -> page id (site.toml: old_names)
  });

  // Defaults + the settings from site.toml. Groups (biosText, typing, background) merge
  // key by key; everything else, lists included, is replaced whole.
  function withSiteSettings(defaults) {
    let site = {};
    try {
      const el = document.getElementById("kb-settings");
      if (el) site = JSON.parse(el.textContent) || {};
    } catch (err) { /* broken settings: keep the defaults */ }
    const out = Object.assign({}, defaults);
    for (const k of Object.keys(site)) {
      const a = defaults[k], b = site[k];
      const group = a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b);
      out[k] = group && k !== "icons" && k !== "aliases" ? Object.assign({}, a, b) : b;
    }
    return out;
  }

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const html = document.documentElement;

  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let reduceMotion = motion.matches;
  const onMotion = e => { reduceMotion = e.matches; };
  if (motion.addEventListener) motion.addEventListener("change", onMotion);
  else if (motion.addListener) motion.addListener(onMotion);

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = {
    outCubic: t => 1 - Math.pow(1 - t, 3),
    inOutCubic: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    inCubic: t => t * t * t,
  };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const nextFrame = () => new Promise(r => requestAnimationFrame(r));
  const dpr = () => clamp(window.devicePixelRatio || 1, 1, 3);

  /* A value that eases toward a target and can be retargeted mid-flight. */
  function tween(value) {
    let from = value, to = value, t0 = 0, dur = 0, fn = ease.outCubic;
    return {
      get target() { return to; },
      at(now) {
        if (dur <= 0) return to;
        return lerp(from, to, fn(clamp((now - t0) / dur, 0, 1)));
      },
      to(target, ms, easing = ease.outCubic) {
        const now = performance.now();
        from = this.at(now);
        to = target;
        t0 = now;
        dur = ms;
        fn = easing;
      },
    };
  }

  /* ========================================================
     BACKGROUND — ordered-dither radial gradient with rings
     pulsing outward. Starts pastel orange (center) to mint
     green (edges); both hues then turn very slowly.
     ======================================================== */
  function createBackground(canvas) {
    const ctx = canvas.getContext("2d", { alpha: false });
    const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const LEVELS = 5;         // color steps the dither blends between
    const RINGS = SETTINGS.background.rings;
    const SPEED = SETTINGS.background.ringSpeed;
    const CENTER_HUE = SETTINGS.background.centerHue;
    const EDGE_HUE = SETTINGS.background.edgeHue;
    const SPIN = SETTINGS.background.spin;
    const WOBBLE = 12, WOBBLE_PERIOD = 53;  // the two hues also lean apart / together a little
    const dim = tween(0);     // 0 = normal, 1 = pixelated + blurred (subpage open)
    let px = 0, cw = 0, ch = 0, image, pixels, dist, thresh, tmp;
    let lastDraw = -1e9, dirty = true, lastDim = 0, t0 = null;

    const basePx = () => (innerWidth < 700 ? 3 : 4);

    function setup(p) {
      px = p;
      cw = Math.max(1, Math.ceil(innerWidth / p));
      ch = Math.max(1, Math.ceil(innerHeight / p));
      canvas.width = cw;
      canvas.height = ch;
      canvas.style.width = cw * p + "px";
      canvas.style.height = ch * p + "px";
      image = ctx.createImageData(cw, ch);
      pixels = new Uint32Array(image.data.buffer);
      tmp = new Uint8ClampedArray(image.data.length);
      dist = new Float32Array(cw * ch);
      thresh = new Float32Array(cw * ch);
      for (let y = 0, i = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++, i++) thresh[i] = (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
      }
      computeDist();
    }

    // Distance from the gradient's center (the middle of the visible screen)
    function computeDist() {
      const half = innerHeight / 2 / px;
      const cx = cw / 2, cy = half, max = Math.hypot(cx, half) || 1;
      for (let y = 0, i = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++, i++) dist[i] = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / max;
      }
      dirty = true;
    }

    // Pastel palette from the edge color (index 0) to the center color (last)
    function palette(t) {
      const spin = t * SPIN;
      const lean = WOBBLE * Math.sin((t * TAU) / WOBBLE_PERIOD);
      const center = CENTER_HUE + spin + lean;
      const edge = EDGE_HUE + spin - lean;
      const d = ((center - edge) % 360 + 540) % 360 - 180;   // shortest way around the wheel
      const out = [];
      for (let k = 0; k < LEVELS; k++) {
        const f = k / (LEVELS - 1);
        const fh = f * f * (3 - 2 * f);   // keep the in-between shades close to orange / mint
        const h = (((edge + d * fh) % 360) + 360) % 360;
        out.push(hsl(h, 62 + 32 * f, 76 + 3 * f));
      }
      return out;
    }

    // HSL -> packed little-endian RGBA for Uint32Array writes
    function hsl(h, s, l) {
      s /= 100; l /= 100;
      const a = s * Math.min(l, 1 - l);
      const f = n => {
        const k = (n + h / 30) % 12;
        return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
      };
      return ((255 << 24) | (f(4) << 16) | (f(8) << 8) | f(0)) >>> 0;
    }

    // Soft 3x3 box blur mixed in by `amount` — done at the canvas's low
    // resolution, so it's far cheaper than a CSS blur on a full-screen layer.
    function blur(amount) {
      const src = image.data, row = cw * 4;
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          const i = y * row + x * 4;
          const l = x > 0 ? i - 4 : i, r = x < cw - 1 ? i + 4 : i;
          tmp[i] = (src[l] + src[i] + src[r]) / 3;
          tmp[i + 1] = (src[l + 1] + src[i + 1] + src[r + 1]) / 3;
          tmp[i + 2] = (src[l + 2] + src[i + 2] + src[r + 2]) / 3;
        }
      }
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          const i = y * row + x * 4;
          const u = y > 0 ? i - row : i, d = y < ch - 1 ? i + row : i;
          for (let c = 0; c < 3; c++) {
            const v = (tmp[u + c] + tmp[i + c] + tmp[d + c]) / 3;
            src[i + c] = src[i + c] + (v - src[i + c]) * amount;
          }
        }
      }
    }

    function draw(t, blurAmount) {
      const pal = palette(t);
      const top = pal.length - 1;
      const phase = t * SPEED;
      const amp = 0.3 + 0.05 * Math.sin(t * 1.4);   // the ripple itself "breathes"
      for (let i = 0, n = dist.length; i < n; i++) {
        const d = dist[i];
        const ring = 0.5 + 0.5 * Math.sin(TAU * (d * RINGS - phase));
        const v = (1 - d) * 0.98 + ring * amp - 0.04;
        const idx = Math.floor(v * top + thresh[i]);
        pixels[i] = pal[idx < 0 ? 0 : idx > top ? top : idx];
      }
      if (blurAmount > 0.01) blur(blurAmount);
      ctx.putImageData(image, 0, 0);
    }

    function frame(now) {
      const dv = dim.at(now);
      const want = Math.round(basePx() * (1 + dv * 1.5));
      if (want !== px) setup(want);
      if (dv !== lastDim) { dirty = true; lastDim = dv; }
      if (dirty || (!reduceMotion && now - lastDraw >= 33)) {
        if (t0 == null) t0 = now;
        draw(reduceMotion ? 0 : (now - t0) / 1000, dv * 0.85);
        lastDraw = now;
        dirty = false;
      }
    }

    setup(basePx());
    addEventListener("resize", () => setup(Math.round(basePx() * (1 + dim.at(performance.now()) * 1.5))));
    return { frame, dim };
  }

  /* ========================================================
     RASTERIZER — paints a (simple) DOM subtree onto a canvas
     so the HOME window can be genuinely pixelated. Supports
     what the HOME window uses: backgrounds, vertical linear
     gradients, borders, radii, box/text shadows, text,
     underlines and inline SVG icons.
     ======================================================== */
  const svgImages = new WeakMap();

  // Wait for <img>s and pre-render inline SVGs so the HOME pixel copy includes them
  function prepareImages(root) {
    const imgs = $$("img", root).map(img => img.complete ? null : new Promise(res => {
      img.addEventListener("load", res, { once: true });
      img.addEventListener("error", res, { once: true });
    }));
    return Promise.all([prepareSvgs(root), ...imgs]);
  }

  function prepareSvgs(root) {
    return Promise.all($$("svg", root).map(svg => {
      if (svgImages.has(svg)) return svgImages.get(svg).ready;
      const clone = svg.cloneNode(true);
      clone.setAttribute("width", "96");
      clone.setAttribute("height", "96");
      clone.style.color = getComputedStyle(svg).color;
      const img = new Image();
      const ready = new Promise(res => {
        img.onload = () => res(img);
        img.onerror = () => res(null);
      });
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone));
      svgImages.set(svg, { img, ready });
      return ready;
    }));
  }

  function splitTop(str) {
    const out = [];
    let depth = 0, cur = "";
    for (const ch of str) {
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  const COLOR_RE = /rgba?\([^)]*\)/;

  function parseShadows(str) {
    if (!str || str === "none") return [];
    return splitTop(str).map(s => {
      const color = (s.match(COLOR_RE) || ["rgba(0, 0, 0, 0.5)"])[0];
      const nums = (s.replace(color, "").match(/-?[\d.]+px/g) || []).map(parseFloat);
      return { color, x: nums[0] || 0, y: nums[1] || 0, blur: nums[2] || 0, inset: /\binset\b/.test(s) };
    });
  }

  function parseGradient(ctx, str, top, height) {
    const m = /^linear-gradient\((.*)\)$/.exec((str || "").trim());
    if (!m) return null;
    let parts = splitTop(m[1]);
    if (!COLOR_RE.test(parts[0])) {
      if (!/^(to bottom|180deg)$/.test(parts[0])) return null;   // vertical only
      parts = parts.slice(1);
    }
    const stops = parts.map(p => {
      const c = (p.match(COLOR_RE) || [])[0];
      const pos = c ? p.replace(c, "").match(/-?[\d.]+%/) : null;
      return { c, pos: pos ? parseFloat(pos[0]) / 100 : null };
    }).filter(s => s.c);
    if (stops.length < 2) return null;
    if (stops[0].pos == null) stops[0].pos = 0;
    if (stops[stops.length - 1].pos == null) stops[stops.length - 1].pos = 1;
    for (let i = 1; i < stops.length; i++) {
      if (stops[i].pos == null) {
        let j = i;
        while (stops[j].pos == null) j++;
        const a = stops[i - 1].pos, b = stops[j].pos;
        for (let k = i; k < j; k++) stops[k].pos = a + (b - a) * (k - i + 1) / (j - i + 1);
      }
      stops[i].pos = Math.max(stops[i].pos, stops[i - 1].pos);
    }
    const g = ctx.createLinearGradient(0, top, 0, top + height);
    stops.forEach(s => g.addColorStop(clamp(s.pos, 0, 1), s.c));
    return g;
  }

  function roundRect(ctx, x, y, w, h, r) {
    const m = Math.min(w, h) / 2;
    const [tl, tr, br, bl] = r.map(v => clamp(v, 0, m));
    ctx.beginPath();
    ctx.moveTo(x + tl, y);
    ctx.lineTo(x + w - tr, y);
    ctx.arcTo(x + w, y, x + w, y + tr, tr);
    ctx.lineTo(x + w, y + h - br);
    ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
    ctx.lineTo(x + bl, y + h);
    ctx.arcTo(x, y + h, x, y + h - bl, bl);
    ctx.lineTo(x, y + tl);
    ctx.arcTo(x, y, x + tl, y, tl);
    ctx.closePath();
  }

  const alphaOf = c => {
    const m = /rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/.exec(c);
    return m ? parseFloat(m[1]) : c === "transparent" ? 0 : 1;
  };

  function paintBox(ctx, cs, r, scale) {
    if (r.width === 0 || r.height === 0) return;
    const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(v => parseFloat(v) || 0);
    const bg = cs.backgroundColor;
    const hasBg = alphaOf(bg) > 0;
    const grad = parseGradient(ctx, cs.backgroundImage, r.top, r.height);

    if (hasBg || grad) {
      for (const s of parseShadows(cs.boxShadow).filter(s => !s.inset).reverse()) {
        ctx.save();
        ctx.shadowColor = s.color;
        ctx.shadowBlur = s.blur * scale;        // shadow params ignore the transform
        ctx.shadowOffsetX = s.x * scale;
        ctx.shadowOffsetY = s.y * scale;
        ctx.fillStyle = hasBg ? bg : "#000";
        roundRect(ctx, r.left, r.top, r.width, r.height, radii);
        ctx.fill();
        ctx.restore();
      }
    }
    if (hasBg) { ctx.fillStyle = bg; roundRect(ctx, r.left, r.top, r.width, r.height, radii); ctx.fill(); }
    if (grad) { ctx.fillStyle = grad; roundRect(ctx, r.left, r.top, r.width, r.height, radii); ctx.fill(); }

    const sides = ["Top", "Right", "Bottom", "Left"].map(s => ({
      w: parseFloat(cs[`border${s}Width`]) || 0,
      c: cs[`border${s}Color`],
      on: !/none|hidden/.test(cs[`border${s}Style`]),
    }));
    const live = sides.filter(s => s.on && s.w > 0 && alphaOf(s.c) > 0);
    if (!live.length) return;
    if (live.length === 4 && sides.every(s => s.w === sides[0].w && s.c === sides[0].c)) {
      const w = sides[0].w;
      ctx.strokeStyle = sides[0].c;
      ctx.lineWidth = w;
      roundRect(ctx, r.left + w / 2, r.top + w / 2, r.width - w, r.height - w, radii.map(v => Math.max(0, v - w / 2)));
      ctx.stroke();
      return;
    }
    const [t, rt, b, l] = sides;
    const fill = (s, x, y, w, h) => { if (s.on && s.w > 0) { ctx.fillStyle = s.c; ctx.fillRect(x, y, w, h); } };
    fill(t, r.left, r.top, r.width, t.w);
    fill(b, r.left, r.bottom - b.w, r.width, b.w);
    fill(l, r.left, r.top, l.w, r.height);
    fill(rt, r.right - rt.w, r.top, rt.w, r.height);
  }

  function paintText(ctx, node, cs, underline, scale) {
    const text = node.data;
    if (!text.trim()) return;
    ctx.save();
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    ctx.fillStyle = cs.color;
    ctx.textBaseline = "alphabetic";
    const shadow = parseShadows(cs.textShadow)[0];
    if (shadow) {
      ctx.shadowColor = shadow.color;
      ctx.shadowBlur = shadow.blur * scale;
      ctx.shadowOffsetX = shadow.x * scale;
      ctx.shadowOffsetY = shadow.y * scale;
    }
    const m = ctx.measureText("Hg");
    const size = parseFloat(cs.fontSize);
    const ascent = m.fontBoundingBoxAscent != null ? m.fontBoundingBoxAscent : size * 0.8;
    const range = document.createRange();
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      const j = code >= 0xd800 && code <= 0xdbff ? i + 2 : i + 1;
      const ch = text.slice(i, j);
      if (!/\s/.test(ch)) {
        range.setStart(node, i);
        range.setEnd(node, Math.min(j, text.length));
        const rc = range.getClientRects()[0];
        if (rc) ctx.fillText(ch, rc.left, rc.top + ascent);
      }
      i = j - 1;
    }
    if (underline) {
      ctx.shadowColor = "transparent";
      const offset = parseFloat(cs.textUnderlineOffset) || 1;
      range.selectNodeContents(node);
      for (const rc of range.getClientRects()) ctx.fillRect(rc.left, rc.top + ascent + offset, rc.width, 1);
    }
    ctx.restore();
  }

  function paintNode(ctx, el, isRoot, scale, underline) {
    if (el.hasAttribute("data-no-snap")) return;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return;
    const op = isRoot ? 1 : parseFloat(cs.opacity);
    if (op <= 0) return;
    ctx.save();
    if (op < 1) ctx.globalAlpha *= op;
    const r = el.getBoundingClientRect();
    if (el instanceof SVGSVGElement) {
      const entry = svgImages.get(el);
      if (entry && entry.img.complete && entry.img.naturalWidth) ctx.drawImage(entry.img, r.left, r.top, r.width, r.height);
      ctx.restore();
      return;
    }
    paintBox(ctx, cs, r, scale);
    if (el instanceof HTMLImageElement && el.complete && el.naturalWidth) ctx.drawImage(el, r.left, r.top, r.width, r.height);
    const under = underline || /underline/.test(cs.textDecorationLine || cs.textDecoration || "");
    for (const n of el.childNodes) {
      if (n.nodeType === 1) paintNode(ctx, n, false, scale, under);
      else if (n.nodeType === 3) paintText(ctx, n, cs, under, scale);
    }
    ctx.restore();
  }

  function rasterize(el, pad) {
    const rect = el.getBoundingClientRect();
    const scale = dpr();
    const w = Math.ceil(rect.width + pad * 2), h = Math.ceil(rect.height + pad * 2);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.translate(pad - rect.left, pad - rect.top);
    paintNode(ctx, el, true, scale, false);
    return { canvas, w, h, scale };
  }

  /* Draws a snapshot onto `out` as a mosaic of `block`-px cells. */
  function createMosaic(snap, out) {
    const mips = [snap.canvas];
    for (let c = snap.canvas; c.width > 8 && c.height > 8;) {
      const n = document.createElement("canvas");
      n.width = Math.max(1, c.width >> 1);
      n.height = Math.max(1, c.height >> 1);
      const x = n.getContext("2d");
      x.imageSmoothingEnabled = true;
      x.drawImage(c, 0, 0, n.width, n.height);
      mips.push(n);
      c = n;
    }
    out.width = snap.canvas.width;
    out.height = snap.canvas.height;
    out.style.width = snap.w + "px";
    out.style.height = snap.h + "px";
    const octx = out.getContext("2d");
    const small = document.createElement("canvas");
    const sctx = small.getContext("2d");

    return block => {
      octx.clearRect(0, 0, out.width, out.height);
      if (block <= 1) {
        octx.imageSmoothingEnabled = true;
        octx.drawImage(snap.canvas, 0, 0);
        return;
      }
      const tw = Math.ceil(snap.w / block), th = Math.ceil(snap.h / block);
      let src = mips[0];
      for (const m of mips) { if (m.width >= tw) src = m; else break; }
      small.width = tw;
      small.height = th;
      sctx.imageSmoothingEnabled = true;
      sctx.drawImage(src, 0, 0, src.width, src.height, 0, 0, snap.w / block, snap.h / block);
      octx.imageSmoothingEnabled = false;
      octx.drawImage(small, 0, 0, tw, th, 0, 0, tw * block * snap.scale, th * block * snap.scale);
    };
  }

  /* ========================================================
     HOME — the snapshot overlay that stands in for the real
     HOME window while it's pixelated.
     ======================================================== */
  function createHome(win) {
    const PAD = 56;   // room for the drop shadow
    const overlay = document.createElement("canvas");
    overlay.className = "home-snap";
    overlay.setAttribute("aria-hidden", "true");
    overlay.hidden = true;
    win.parentElement.append(overlay);
    let mosaic = null, lastBlock = -1, ghosted = false, lastFilter = null, lastOpacity = null, lastShift = null;

    return {
      win,
      get ghosted() { return ghosted; },
      snapshot() {
        mosaic = createMosaic(rasterize(win, PAD), overlay);
        overlay.style.left = win.offsetLeft - PAD + "px";
        overlay.style.top = win.offsetTop - PAD + "px";
        lastBlock = -1;
      },
      render(block, blur, opacity, zoom = 1) {
        if (!mosaic) return;
        // zoom scales the HOME stand-in from its center (used by the entrance)
        const tr = !reduceMotion && Math.abs(zoom - 1) > 0.0005 ? `scale(${zoom.toFixed(4)})` : "";
        if (tr !== lastShift) { overlay.style.transform = tr; lastShift = tr; }
        const b = Math.max(1, Math.round(block));
        if (b !== lastBlock) { mosaic(b); lastBlock = b; }
        const f = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : "";
        if (f !== lastFilter) { overlay.style.filter = f; lastFilter = f; }
        const o = opacity == null ? "" : String(opacity);
        if (o !== lastOpacity) { overlay.style.opacity = o; lastOpacity = o; }
      },
      ghost(on) {
        ghosted = on;
        win.classList.toggle("is-ghost", on);
        overlay.hidden = !on;
      },
    };
  }

  function enterHome(home, D) {
    return new Promise(resolve => {
      const STEPS = [28, 20, 14, 10, 7, 5, 3, 2, 1];
      const ZOOM_FROM = 0.9;   // starts at 90% size and scales up from its center
      home.snapshot();
      home.render(STEPS[0], 5, 0, reduceMotion ? 1 : ZOOM_FROM);
      home.ghost(true);
      home.win.classList.add("is-shown");
      const t0 = performance.now();
      const step = now => {
        const p = clamp((now - t0) / D, 0, 1);
        if (reduceMotion) home.render(1, 0, ease.outCubic(p));
        else {
          const e = ease.outCubic(p);
          // eased throughout: the pixel steps linger a moment at both ends, the blur clears,
          // the window fades up and scales in from its center
          const block = STEPS[Math.min(STEPS.length - 1, Math.floor(ease.inOutCubic(p) * STEPS.length))];
          home.render(block, Math.pow(1 - e, 2) * 5, ease.outCubic(Math.min(1, p / 0.6)), ZOOM_FROM + (1 - ZOOM_FROM) * e);
        }
        if (p < 1) requestAnimationFrame(step);
        else {
          home.render(1, 0, null);
          home.ghost(false);
          resolve();
        }
      };
      requestAnimationFrame(step);
    });
  }

  /* ========================================================
     TYPING — cycles the punctuation after "hi, i'm kev_bot"
     ======================================================== */
  function createTyping(el) {
    if (!el) return { start() {}, pause() {} };
    const words = JSON.parse(el.dataset.typing);
    const { typeMs: TYPE, eraseMs: ERASE, holdMs: HOLD, gapMs: GAP } = SETTINGS.typing;
    let w = 0, i = words[0].length, erasing = true, timer = null, paused = true;
    el.textContent = words[0];
    const schedule = ms => { timer = setTimeout(tick, ms); };
    function tick() {
      timer = null;
      if (paused) return;
      const word = words[w];
      if (!erasing) {
        el.textContent = word.slice(0, ++i);
        if (i >= word.length) { erasing = true; return schedule(HOLD); }
        return schedule(TYPE);
      }
      el.textContent = word.slice(0, --i);
      if (i <= 0) { erasing = false; w = (w + 1) % words.length; return schedule(GAP); }
      schedule(ERASE);
    }
    return {
      start() {
        if (reduceMotion || !paused) return;
        paused = false;
        if (!timer) schedule(HOLD);
      },
      pause() {
        paused = true;
        clearTimeout(timer);
        timer = null;
      },
    };
  }

  /* ========================================================
     TRAY DROP-DOWNS — hover on desktop, tap on touch screens
     ======================================================== */
  function createDrops(root) {
    const drops = $$("[data-drop]", root);
    let pointer = "mouse";
    const set = (d, on) => {
      d.classList.toggle("is-open", on);
      const btn = $(".tray-btn", d);
      if (btn.tagName === "BUTTON") btn.setAttribute("aria-expanded", String(on));
    };
    const api = {
      close(except) { drops.forEach(d => { if (d !== except && d.classList.contains("is-open")) set(d, false); }); },
      open() { return drops.find(d => d.classList.contains("is-open")) || null; },
    };
    addEventListener("pointerdown", e => {
      pointer = e.pointerType || "mouse";
      if (!e.target.closest("[data-drop]")) api.close();
    }, true);
    for (const d of drops) {
      const btn = $(".tray-btn", d);
      btn.addEventListener("click", e => {
        // A mouse (or keyboard) click on the email icon just opens the mail app;
        // on touch screens the first tap shows the address instead.
        const touch = e.detail !== 0 && pointer !== "mouse";
        if (btn.tagName === "A" && !touch) return;
        e.preventDefault();
        const on = !d.classList.contains("is-open");
        api.close(d);
        set(d, on);
      });
      // picking an account (or the email) closes the menu behind it
      for (const a of $$(".tray-menu a", d)) a.addEventListener("click", () => setTimeout(() => api.close(), 0));
    }
    return api;
  }

  /* ========================================================
     SUBPAGES — fetched from their own folders (about/, …) so
     each page's content lives in one file.
     ======================================================== */
  const ICONS = Object.keys(SETTINGS.icons).length ? SETTINGS.icons : {
    about: '<svg class="title-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5h7l3 3v10H3z" fill="#fff" stroke="#4a5f86"/><path d="M10 1.5v3h3" fill="#dfe6f2" stroke="#4a5f86"/><path d="M5 7.5h6M5 9.5h6M5 11.5h4" stroke="#3a6fd8"/></svg>',
    music: '<svg class="title-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.6 12.2V3.6L13 2v8.4" fill="none" stroke="#14306f" stroke-width="1.6"/><ellipse cx="3.9" cy="12.3" rx="2.3" ry="1.8" fill="#ffd23f" stroke="#14306f"/><ellipse cx="11.3" cy="10.6" rx="2.3" ry="1.8" fill="#ffd23f" stroke="#14306f"/></svg>',
    shots: '<svg class="title-icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="4.5" width="13" height="9" rx="1.5" fill="#dfe3ea" stroke="#22314f"/><rect x="5" y="2.5" width="5" height="2.5" fill="#22314f"/><circle cx="8" cy="9" r="2.7" fill="#4a90e2" stroke="#22314f"/><circle cx="12.3" cy="6.6" r=".8" fill="#e24a4a"/></svg>',
    skate: '<svg class="title-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="#ffd23f" stroke="#6b4e00"/><circle cx="8" cy="8" r="2.5" fill="#fff" stroke="#6b4e00"/><circle cx="8" cy="8" r=".9" fill="#6b4e00"/></svg>',
    tinker: '<svg class="title-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5a4.5 4.5 0 0 0-2.6 8.2c.5.4.8 1 .8 1.6v.7h3.6v-.7c0-.6.3-1.2.8-1.6A4.5 4.5 0 0 0 8 1.5z" fill="#fff36b" stroke="#6b5800"/><path d="M6.2 13.4h3.6M6.7 14.9h2.6" stroke="#4d5873" stroke-width="1.2"/></svg>',
  };
  const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';
  const CLOSE_X = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="#fff" stroke-width="2.2" stroke-linecap="square"/></svg>';

  function fetchPage(page) {
    // This page's own file (kev-bot.me/shots/): its content is already here, so take it out of the
    // hidden copy (no element is in the document twice) instead of loading it again
    const here = !page.request && $(`[data-page-file="${page.id}"]`);
    if (here) {
      const content = $("[data-page-content]", here), t = $(".titlebar .title", here);
      here.remove();
      if (content) {
        page.winTitle = (t && t.textContent.trim()) || page.title;
        page.docTitle = here.dataset.docTitle || document.title;   // (a gallery's tab shows the gallery's name)
        page.request = Promise.resolve(content);
      }
    }
    if (!page.request) {
      // Give up after 12s so a stalled connection shows "Retry" instead of loading forever
      const ctrl = window.AbortController ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : 0;
      page.request = fetch(page.href, { credentials: "same-origin", signal: ctrl ? ctrl.signal : undefined })
        .then(res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.text();
        })
        .then(text => {
          clearTimeout(timer);
          const doc = new DOMParser().parseFromString(text, "text/html");
          const content = doc.querySelector("[data-page-content]");
          if (!content) throw new Error("No [data-page-content] in " + page.href);
          // the page file's own title bar text and <title> name its window and the browser tab
          const t = doc.querySelector("[data-page-file] .titlebar .title");
          page.winTitle = (t && t.textContent.trim()) || page.title;
          const file = doc.querySelector("[data-page-file]");
          page.docTitle = ((file && file.dataset.docTitle) || doc.title || "").trim();
          return content;
        })
        .catch(err => {
          clearTimeout(timer);
          page.request = null;   // allow a retry
          throw err;
        });
    }
    return page.request;
  }

  /* ========================================================
     BIOS BOOT SCREEN
     ======================================================== */
  function startLoading(tasks, timeout) {
    let done = 0, forced = false;
    const total = tasks.length || 1;
    const all = Promise.all(tasks.map(t => Promise.resolve(t).then(() => { done++; }, () => { done++; })));
    const finished = Promise.race([all, wait(timeout).then(() => { forced = true; })]);
    return { progress: () => (forced ? 1 : done / total), finished };
  }

  /* ========================================================
     BOOT — part 1: BIOS text (half the time)
            part 2: splash logo, drawn row by row of pixels as
                    things load (the other half)
     ======================================================== */
  // Durations come from SETTINGS (biosMs, splashMs, splashHoldMs). On a slow connection the
  // wait is shared: the BIOS holds until about half has loaded, the splash draws the rest.
  const LOGO_FADE_MS = 180;   // the finished logo fading to black (counted inside splashMs)

  function loadImage(src) {
    return new Promise(res => {
      if (!src) return res(null);
      const img = new Image();
      img.onload = () => res(img.naturalWidth ? img : null);
      img.onerror = () => res(null);
      img.src = src;
    });
  }

  // Returns draw(progress 0..1): reveals the logo pixel by pixel, top to bottom,
  // left to right, with a bright "beam" pixel where it's currently drawing.
  function createSplash(canvas, img) {
    if (!img) { canvas.hidden = true; return () => {}; }
    const ctx = canvas.getContext("2d");
    const w = img.naturalWidth, h = img.naturalHeight, total = w * h;
    canvas.width = w;
    canvas.height = h;
    const fit = Math.min(Math.min(innerWidth, innerHeight) * 0.62, 400);
    const big = Math.max(w, h);
    // whole-number scale for small pixel-art logos so every pixel is the same size
    const scale = big <= fit ? Math.max(1, Math.floor(fit / big)) : fit / big;
    canvas.style.width = w * scale + "px";
    canvas.style.height = h * scale + "px";
    canvas.classList.toggle("is-smooth", scale < 1);
    let last = -1;
    return progress => {
      const n = Math.floor(clamp(progress, 0, 1) * total);
      if (n === last) return;
      last = n;
      const rows = Math.floor(n / w), rest = n % w;
      ctx.clearRect(0, 0, w, h);
      if (rows) ctx.drawImage(img, 0, 0, w, rows, 0, 0, w, rows);
      if (rest) ctx.drawImage(img, 0, rows, rest, 1, 0, rows, rest, 1);
      if (n < total) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(rest, rows, 1, 1);
      }
    };
  }

  async function runBoot(bios, loading, logoReady) {
    const out = $(".bios-out", bios);
    const T = SETTINGS.biosText;
    // the BIOS pauses below are relative; scale them so they add up to SETTINGS.biosMs
    const biosScale = SETTINGS.biosMs / (90 + 60 + 200 + 40 + 40 + 80 + 55 * T.drives.length);
    let skip = reduceMotion, inBios = true, setupTried = false;
    const pause = ms => (skip ? Promise.resolve() : wait(ms * (inBios ? biosScale : 1)));
    const line = (text = "", cls) => {
      const s = document.createElement("span");
      if (cls) s.className = cls;
      s.textContent = text;
      out.append(s, "\n");
      return s;
    };
    const tag = (text, cls) => {
      const s = document.createElement("span");
      s.className = cls;
      s.textContent = text;
      return s;
    };
    const onKey = e => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") { skip = true; e.preventDefault(); }
      else if ((e.key === "Delete" || e.key === "Del") && inBios && !setupTried) {
        setupTried = true;
        line(T.setupLocked, "b-y");
      }
    };
    const onPointer = () => { skip = true; };
    addEventListener("keydown", onKey);
    bios.addEventListener("pointerdown", onPointer);

    try {
      /* ---- part 1: BIOS (~50%) ---- */
      if (document.fonts && document.fonts.load) {
        await Promise.race([document.fonts.load('21px "VT323"').catch(() => {}), wait(700)]);
      }
      const now = new Date();
      const stamp = [now.getMonth() + 1, now.getDate(), now.getFullYear()].map(n => String(n).padStart(2, "0")).join("/");
      $(".bios-id", bios).textContent = T.biosId.replace("{date}", stamp);
      bios.classList.add("is-on");

      line(T.title, "b-w");
      line(T.copyright.replace("{year}", now.getFullYear()));
      line();
      await pause(90);
      line(T.board, "b-y");
      line();
      await pause(60);
      line(T.cpu);
      const mem = line(`${T.memoryLabel}      0K`);
      const TOTAL = T.memoryKB, t0 = performance.now(), dur = 200 * biosScale;
      while (!skip) {
        const p = clamp((performance.now() - t0) / dur, 0, 1);
        mem.textContent = `${T.memoryLabel} ${String(Math.round((TOTAL * ease.outCubic(p)) / 1024) * 1024).padStart(6)}K`;
        if (p >= 1) break;
        await nextFrame();
      }
      mem.textContent = `${T.memoryLabel} ${TOTAL}K `;
      mem.append(tag("OK", "b-w"));
      line();
      await pause(40);
      for (const [label, device] of T.drives) {
        const s = line(label + " ");
        await pause(55);
        s.append(tag(device, "b-c"));
      }
      line();
      await pause(40);
      const boot = line(T.starting + " ");
      boot.append(tag("", "b-caret"));
      await pause(80);
      // slow connection: hold here (caret blinking) until about half has loaded, so the
      // waiting is split evenly between the BIOS and the splash
      while (!skip && !reduceMotion && loading.progress() < 0.5) await wait(40);

      /* ---- part 2: splash logo (~50%), drawn as loading progresses ---- */
      inBios = false;
      const draw = createSplash($(".splash-logo", bios), await logoReady);
      draw(0);
      bios.classList.add("is-splash");
      // drawing time = what's left of splashMs after the hold and the fade to black
      const reveal = Math.max(150, SETTINGS.splashMs - SETTINGS.splashHoldMs - LOGO_FADE_MS);
      const QUICK = 260;   // skipping fast-forwards the drawing instead of cutting it
      // the logo draws the part of the loading that's left (the BIOS covered the rest)
      const p0 = Math.min(loading.progress(), 0.999);
      let shown = 0, last = performance.now();
      for (;;) {
        const tNow = performance.now();
        const target = clamp((loading.progress() - p0) / (1 - p0), 0, 1);
        // never ahead of the real loading, and never faster than the splash timing
        if (reduceMotion) shown = target;
        else shown = Math.min(target, shown + (tNow - last) / (skip ? QUICK : reveal));
        last = tNow;
        draw(shown);
        if (shown >= 1) break;
        await nextFrame();
      }
      // let the finished logo be seen for a moment
      await wait(reduceMotion ? 450 : skip ? 140 : SETTINGS.splashHoldMs);
    } finally {
      removeEventListener("keydown", onKey);
      bios.removeEventListener("pointerdown", onPointer);
    }
  }

  /* ========================================================
     404 / other pages: just the background
     ======================================================== */
  const bgCanvas = $("#bg");
  const bg = bgCanvas && bgCanvas.getContext ? createBackground(bgCanvas) : null;
  const homeWin = $("#home");

  if (!homeWin) {
    html.classList.add("is-booted");
    if (bg) {
      const loop = now => { requestAnimationFrame(loop); bg.frame(now); };
      requestAnimationFrame(loop);
    }
    return;
  }

  /* ========================================================
     DESKTOP
     ======================================================== */
  const desktop = $("#desktop");
  const backdrop = $("#backdrop");
  const windowsRoot = $("#windows");
  const bios = $("#bios");
  const home = createHome(homeWin);
  const typing = createTyping($("[data-typing]"));
  const drops = createDrops(homeWin);
  // HOME can be dragged too; the desktop stops scrolling while it's away from the center
  const homeDrag = makeDraggable(homeWin, {
    start: () => { drops.close(); $("#desktop").classList.add("is-dragging"); },
    settled: () => $("#desktop").classList.remove("is-dragging"),
  });
  const DEFAULT_TITLE = SETTINGS.homeTitle || document.title;

  // Film grain for the backdrop behind open windows (a small noise tile)
  try {
    const g = document.createElement("canvas");
    g.width = g.height = 128;
    const gctx = g.getContext("2d");
    const img = gctx.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const light = Math.random() < 0.5;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = light ? 255 : 0;
      img.data[i + 3] = Math.random() * (light ? 46 : 64);
    }
    gctx.putImageData(img, 0, 0);
    html.style.setProperty("--grain", `url(${g.toDataURL("image/png")})`);
  } catch (err) { /* no grain, no problem */ }
  const PAGES = {};
  let ready = false, entering = true, current = null, backPending = false, pendingFocus = null;

  for (const a of $$("[data-page]", homeWin)) {
    PAGES[a.dataset.page] = { id: a.dataset.page, href: a.getAttribute("href"), title: a.textContent.trim(), link: a, win: null, body: null, request: null };
  }
  desktop.inert = true;

  /* ---------- windows ---------- */
  function buildWindow(page) {
    const win = document.createElement("section");
    win.className = "window sub-window";
    win.setAttribute("role", "dialog");
    win.setAttribute("aria-modal", "true");
    win.setAttribute("aria-labelledby", `win-${page.id}-title`);
    win.dataset.window = page.id;
    win.innerHTML =
      `<div class="titlebar">${ICONS[page.id] || ""}<span class="title" id="win-${page.id}-title"></span>` +
      `<button class="close" type="button">${CLOSE_X}</button></div>` +
      `<div class="win-body" tabindex="-1"></div>`;
    $(".title", win).textContent = page.title;
    const close = $(".close", win);
    close.setAttribute("aria-label", `Close ${page.title}`);
    close.addEventListener("click", requestClose);
    windowsRoot.append(win);
    page.win = win;
    page.body = $(".win-body", win);
    trapTab(win, page.body);
    page.drag = makeDraggable(win);
    fillWindow(page);
  }

  /* ---------- drag a window by its title bar; let go and it springs back to the center ----------
     The drag moves the window with the CSS `translate` property, which is separate from the
     `transform` its open/close scale animation uses, so the two never fight. */
  function makeDraggable(win, hooks = {}) {
    const bar = $(".titlebar", win);
    const none = { letGo() {}, reset() {} };
    const canDrag = !!(window.CSS && CSS.supports && CSS.supports("translate", "1px 1px"));
    if (!bar || !canDrag) return none;
    bar.dataset.drag = "";
    let drag = null, x = 0, y = 0, vx = 0, vy = 0, raf = 0, last = 0;
    const put = () => { win.style.translate = x || y ? `${x.toFixed(2)}px ${y.toFixed(2)}px` : ""; };
    const done = () => { if (hooks.settled) hooks.settled(); };

    // a damped spring pulling back to the center: a quick pull with a little bounce past it
    function spring(now) {
      raf = 0;
      const dt = last ? Math.min(0.034, (now - last) / 1000) : 1 / 60;
      last = now;
      // pull strength and damping from the snap-back time (500ms = a quick pull with a little bounce)
      const w = 11.4 / Math.max(0.1, SETTINGS.springMs / 1000);
      const k = reduceMotion ? 900 : w * w;
      const c = reduceMotion ? 60 : 0.92 * w; // (60 = no bounce)
      for (let i = 0; i < 4; i++) {           // small steps keep the spring steady
        const h = dt / 4;
        vx += (-k * x - c * vx) * h;
        vy += (-k * y - c * vy) * h;
        x += vx * h;
        y += vy * h;
      }
      if (Math.hypot(x, y) < 0.3 && Math.hypot(vx, vy) < 6) {
        x = y = vx = vy = 0;
        put();
        done();
        return;
      }
      put();
      raf = requestAnimationFrame(spring);
    }

    bar.addEventListener("pointerdown", e => {
      if (drag || (e.pointerType === "mouse" && e.button !== 0) || e.target.closest(".close, button, a")) return;
      cancelAnimationFrame(raf);
      raf = 0;
      vx = vy = 0;
      drag = { id: e.pointerId, ox: e.clientX - x, oy: e.clientY - y, trail: [[e.timeStamp, e.clientX, e.clientY]] };
      try { bar.setPointerCapture(e.pointerId); } catch (err) { /* fine without */ }
      win.classList.add("is-dragged");
      if (hooks.start) hooks.start();
      e.preventDefault();                       // no text selection while dragging
    });
    bar.addEventListener("pointermove", e => {
      if (!drag || e.pointerId !== drag.id) return;
      x = e.clientX - drag.ox;
      y = e.clientY - drag.oy;
      drag.trail.push([e.timeStamp, e.clientX, e.clientY]);
      if (drag.trail.length > 8) drag.trail.shift();
      put();
    });
    const release = e => {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      // let go while moving: the window springs back carrying that speed
      const t = drag.trail, end = t[t.length - 1], start = t.find(p => end[0] - p[0] <= 90) || end;
      const secs = (end[0] - start[0]) / 1000;
      if (e && e.type === "pointerup" && secs > 0 && e.timeStamp - end[0] < 80) {
        vx = clamp((end[1] - start[1]) / secs, -3000, 3000);
        vy = clamp((end[2] - start[2]) / secs, -3000, 3000);
      }
      drag = null;
      win.classList.remove("is-dragged");
      last = 0;
      if (!raf) raf = requestAnimationFrame(spring);
    };
    bar.addEventListener("pointerup", release);
    bar.addEventListener("pointercancel", release);
    bar.addEventListener("lostpointercapture", e => { if (e.target === bar) release(e); });
    return {
      letGo: () => release(null),             // e.g. the window closes mid-drag
      reset() {                               // straight back to the center, no animation
        cancelAnimationFrame(raf);
        raf = 0;
        drag = null;
        win.classList.remove("is-dragged");
        x = y = vx = vy = 0;
        put();
        done();
      },
    };
  }

  // Keep Tab cycling inside a window (close button <-> links in the page)
  function trapTab(win, body) {
    const onTab = e => {
      if (e.key !== "Tab") return;
      const extra = (win._extraFocus || []).flatMap(l => $$(FOCUSABLE, l));   // e.g. the photos page reel
      const items = [...$$(FOCUSABLE, win), ...extra].filter(el => el.getClientRects().length && !el.closest("[inert]"));
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1], active = document.activeElement;
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || (active === body && !items.some(el => body.contains(el))))) {
        e.preventDefault();
        first.focus();
      }
    };
    win.addEventListener("keydown", onTab);
    win._onTab = onTab;
  }

  /* ---------- photos: each screen gets a copy that's just big enough ----------
     tools/optimize-images.py writes NAME.jpg plus smaller NAME.480w.jpg, NAME.960w.jpg…
     and lists them in assets/img/sizes.json. Photos found there are held back until
     their window is laid out, then given the smallest copy that's still sharp for
     their box on this screen (so phones never download the full-size file). */
  const IMG_DIR = "/assets/img/";
  let photoSizes = {};

  function loadPhotoSizes() {
    return fetch(IMG_DIR + "sizes.json", { credentials: "same-origin" })
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (j && typeof j === "object") photoSizes = j; })
      .catch(() => {});
  }

  function photoKey(src) {       // "/assets/img/beach.jpg" -> "beach.jpg"
    try {
      const u = new URL(src, location.href);
      return u.origin === location.origin && u.pathname.startsWith(IMG_DIR) ? decodeURIComponent(u.pathname.slice(IMG_DIR.length)) : null;
    } catch (e) { return null; }
  }

  // Before content enters the page: stop the browser starting the full-size download
  function holdPhotos(root) {
    for (const img of root.querySelectorAll("img[src]")) {
      const key = photoKey(img.getAttribute("src"));
      if (key && photoSizes[key]) {
        img.setAttribute("data-full", img.getAttribute("src"));
        img.removeAttribute("src");
      }
    }
  }

  // After layout: pick the smallest copy that's still sharp (only ever upgrades)
  function pickPhotos(root) {
    const dpr = clamp(window.devicePixelRatio || 1, 1, 3);
    for (const img of root.querySelectorAll("img[data-full]")) {
      if (img.classList.contains("for-mobile") || img.classList.contains("for-desktop")) {
        if (getComputedStyle(img).display === "none") continue;   // the computer / phone copy this screen doesn't show
      }
      const full = img.getAttribute("data-full"), info = photoSizes[photoKey(full)];
      let src = full, w = info ? info.w : Infinity;
      const box = img.offsetWidth || img.offsetHeight ? img : img.parentElement;
      let bw = box ? box.offsetWidth : 0, bh = box ? box.offsetHeight : 0;
      if (!bw && !bh) {
        // about me's pop-up photos are hidden until they pop up, so they have no size yet. Lifted
        // out around the window, each has a starting size: picked from that (with room for their
        // sizes varying and the zoom when pointed at), they load and decode ahead, at a size
        // that's sharp. Still tucked away in the page, they wait: given the full-size file now,
        // they would keep it, and decoding a dozen of those as they pop up stalls the page.
        if (img.closest(".pop-photos")) continue;
        const pop = img.closest(".pop");
        if (pop && pop.style.width) { bw = parseFloat(pop.style.width) * 1.7; bh = parseFloat(pop.style.height) * 1.7; }
      }
      if (info && (bw || bh)) {
        // object-fit: cover can crop, so the photo may need to be wider than its box
        const need = Math.max(bw, bh * (info.w / info.h)) * dpr;
        for (const s of (info.sizes || []).slice().sort((a, b) => a - b)) {
          if (s >= need) { w = s; src = full.replace(/\.[a-z0-9]+$/i, `.${s}w.jpg`); break; }
        }
      }
      if (!img.getAttribute("src") || w > (+img.dataset.w || 0)) {
        img.decoding = "async";
        img.src = src;
        img.dataset.w = w === Infinity ? 1e9 : w;
        // a pop-up photo is hidden until it pops up, so the browser would decode it right then, in
        // the middle of the animation: decode it now, away from the page's own work
        if (img.closest(".pop-layer") && img.decode) img.decode().catch(() => {});
      }
    }
  }

  function fillWindow(page) {
    const body = page.body;
    if (!page.request) {
      body.innerHTML = '<div class="win-status"><p>Loading…</p></div>';
    }
    fetchPage(page).then(content => {
      $(".title", page.win).textContent = page.winTitle || page.title;
      $(".close", page.win).setAttribute("aria-label", `Close ${page.winTitle || page.title}`);
      if (current === page.id && page.docTitle) document.title = page.docTitle;
      holdPhotos(content);
      body.replaceChildren(document.importNode(content, true));
      updateBodySize(page);
      pickPhotos(body);
      initContent(body);
    }, () => {
      body.innerHTML = '<div class="win-status"><div><p>Couldn’t load this page. Check your connection and try again.</p><button class="btn" type="button">Retry</button></div></div>';
      $("button", body).addEventListener("click", () => fillWindow(page));
    });
  }

  // The reviews grow with a big window: they're laid out at their normal size, then scaled up
  // (style.css: --fit, up to twice) as far as the room around them allows, so on a large screen
  // they fill the window instead of sitting small in the middle of it.
  function initFit(body) {
    const blocks = $$(".reviews-inner", body);
    if (!blocks.length) return;
    const fit = () => {
      for (const el of blocks) {
        el.style.setProperty("--fit", "1");
        const sec = el.closest(".snap-section") || body, cs = getComputedStyle(el);
        const availH = sec.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        const padW = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        const availW = sec.clientWidth - padW, natW = el.clientWidth - padW;
        let natH = 0;
        for (const k of el.children) {
          const ks = getComputedStyle(k);
          natH += k.offsetHeight + parseFloat(ks.marginTop) + parseFloat(ks.marginBottom);
        }
        if (availH <= 0 || natW <= 0 || natH <= 0) continue;
        const k = clamp(Math.min(availW / natW, (availH * 0.94) / natH), 1, 2);
        el.style.setProperty("--fit", k.toFixed(3));
      }
    };
    fit();
    if (typeof ResizeObserver === "function") new ResizeObserver(fit).observe(body);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  }

  // Pressing a button, the same with a mouse, the keyboard and a finger. A finger presses as it lifts
  // (if it barely moved), not on the click the phone makes from the tap: that click can go missing
  // (a wobble the page's swipe takes for a drag, or a browser that holds it back), and then the tap
  // would do nothing. The click that does follow a tap is ignored.
  function onPress(btn, fn) {
    let down = null, tapped = -Infinity;
    btn.addEventListener("pointerdown", e => {
      down = e.pointerType === "mouse" ? null : { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    addEventListener("pointerup", e => {
      if (!down || e.pointerId !== down.id) return;
      const near = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 16;
      down = null;
      if (near) { tapped = performance.now(); fn(); }
    }, true);
    addEventListener("pointercancel", e => { if (down && e.pointerId === down.id) down = null; }, true);
    btn.addEventListener("click", () => { if (performance.now() - tapped > 800) fn(); });
  }

  // The prices (what I shoot): a badge under the dial with the lowest price of the kind of shoot
  // in the middle of the dial ("from $1200"), decoding in as the dial turns. Pressing it slides up
  // a card with that kind's details (the photo dims behind it). Turning the dial while it's open
  // keeps it open, and the new details decode in too (startDial calls show). While it's open the dial doesn't move
  // on by itself, so what you're reading stays put.
  function initPrices(stage) {
    const drawer = $(".price-drawer", stage);
    if (!drawer || stage._prices) return;
    const badge = $(".price-badge", drawer);
    const labels = $$(".price-label", badge), kinds = $$(".price-kind", drawer);   // (one of each per kind, in the dial's order)
    const ms = SETTINGS.textDecodeMs || 650;
    const decoders = new Map([...labels, ...kinds].map(el => [el, createDecoder(el, ms, 300, { roots: [el], perLine: true })]));
    let open = false, kind = 0;
    const swap = (els, el) => {                 // show one of them, decoding
      for (const x of els) x.classList.toggle("is-shown", x === el);
      if (el) decoders.get(el).in();
    };
    const setOpen = on => {
      if (on === open) return;
      open = on;
      drawer.classList.toggle("is-open", on);
      stage.classList.toggle("has-prices-open", on);
      badge.setAttribute("aria-expanded", String(on));
      if (on) swap(kinds, kinds[kind]);
    };
    onPress(badge, () => setOpen(!open));
    // a card taller than its room (a phone held sideways) scrolls itself: a finger or the wheel on
    // it scrolls the card instead of turning the page
    const panel = $(".price-panel", drawer);
    const tall = () => panel.scrollHeight > panel.clientHeight + 1;
    const fits = () => panel.classList.toggle("is-scroll", tall());
    if (typeof ResizeObserver === "function") new ResizeObserver(fits).observe(panel);
    panel.addEventListener("wheel", e => { if (tall()) e.stopPropagation(); }, { passive: true });
    panel.addEventListener("pointerdown", e => { if (tall() && e.pointerType !== "mouse") e.stopPropagation(); });
    drawer.addEventListener("keydown", e => {   // Esc closes the prices, not the window
      if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); badge.focus({ preventScroll: true }); }
    });
    // a click or tap anywhere else closes it: on the photo, the page around it, anywhere. Not the
    // dial's arrows or names (turning it keeps the prices open; the dial's drag area is the whole
    // photo, and a drag isn't a tap), and not a window over the page (book a shoot…).
    // (a press that barely moved: a swipe or a drag isn't a tap)
    let down = null;
    const keep = t => !t.closest || t.closest(".price-panel, .price-badge, .dial-list > li, .dial-turn, dialog");
    addEventListener("pointerdown", e => { down = open && !keep(e.target) ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null; }, true);
    addEventListener("pointerup", e => {
      if (!down || e.pointerId !== down.id) return;
      const near = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 16;
      down = null;
      if (near && open) setOpen(false);
    }, true);
    addEventListener("pointercancel", () => { down = null; }, true);
    drawer.classList.add("is-live");
    if (kinds[0]) kinds[0].classList.add("is-shown");
    stage._prices = {
      get isOpen() { return open; },
      // the kind of shoot in the middle of the dial, by its name on the dial (the inquiry form's
      // "kind of shoot" has the same names)
      get kindName() {
        const li = $$(".dial-list > li:not([aria-hidden])", stage)[kind];
        return li ? li.textContent.replace(/\s+/g, " ").trim() : "";
      },
      open: () => setOpen(true),
      close: () => setOpen(false),
      show(i) {                                 // the dial is turning to this kind of shoot
        if (i === kind || !kinds[i]) return;
        kind = i;
        swap(labels, labels[i]);
        if (open) swap(kinds, kinds[i]);
      },
    };
  }

  // Reviews: a long one is cut short in its card, with "read more..." under it, which opens the
  // whole review in an XP window over the page (a modal <dialog>, moved to the document's end like
  // the inquiry form's, so its clicks and keys never reach the pager behind it)
  function initReviews(body) {
    const cards = $$(".review-card", body), dlg = $("dialog.review-dialog", body);
    if (!cards.length || !dlg || dlg._review || typeof dlg.showModal !== "function") return;
    dlg._review = true;
    document.body.appendChild(dlg);
    const full = $(".review-full", dlg), title = $(".title", dlg), heading = title.textContent;
    const cut = () => {
      for (const card of cards) {
        const text = $(".review-text", card), more = $(".review-more", card);
        const long = text.scrollHeight > text.clientHeight + 2;
        card.classList.toggle("is-cut", long);
        if (more) more.hidden = !long;
      }
    };
    cut();
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(cut);
      for (const card of cards) ro.observe(card);
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(cut);
    let back = null;
    const close = () => {
      if (!dlg.open) return;
      dlg.close();
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
    const show = card => {
      // a copy of the card, its letters as written (the decoding may be halfway through)
      const copy = card.cloneNode(true), letters = $$(".dc", card);
      $$(".dc", copy).forEach((sp, i) => sp.replaceWith(letters[i] && letters[i]._c != null ? letters[i]._c : sp.textContent));
      copy.normalize();
      for (const x of $$(".review-more", copy)) x.remove();
      copy.classList.remove("is-cut");
      copy.removeAttribute("style");
      full.replaceChildren(copy);
      const name = $(".review-name", card);
      title.textContent = name ? `review from ${name.textContent.trim()}` : heading;
      back = document.activeElement;
      dlg.showModal();
      $(".review-full-body", dlg).scrollTop = 0;
    };
    for (const card of cards) {
      const more = $(".review-more", card);
      if (more) onPress(more, () => show(card));
    }
    for (const type of ["pointerdown", "wheel", "touchstart"])
      dlg.addEventListener(type, e => e.stopPropagation(), { passive: true });
    dlg.addEventListener("keydown", e => {
      e.stopPropagation();                      // Esc closes the review, not the page behind it
      if (e.key === "Escape") { e.preventDefault(); close(); }
    });
    dlg.addEventListener("cancel", e => { e.preventDefault(); close(); });
    dlg.addEventListener("click", e => {
      if (e.target.closest("[data-close-review]")) { e.preventDefault(); close(); }
      else if (e.target === dlg) {              // a click on the dimmed page around it
        const r = dlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
      }
    });
  }

  function initContent(body) {
    for (const form of $$(".inquiry-form", body)) initInquiry(form);
    initReviews(body);
    for (const dlg of $$("dialog.inquiry-dialog", body)) initInquiryDialog(dlg);
    for (const stage of $$(".shoot-stage", body)) initPrices(stage);
    initFit(body);
    // Photo reel: every photo opens the viewer (click, tap, or Enter/Space)
    const tracks = $$(".reel-track", body);
    for (const track of tracks) {
      for (const tile of [...track.children].filter(t => !t.hasAttribute("aria-hidden"))) {
        const img = $("img", tile), label = img && img.alt ? img.alt : photoName(tile);
        tile.setAttribute("role", "button");
        tile.setAttribute("tabindex", "0");
        tile.setAttribute("aria-label", `View photo: ${label}`);
      }
    }
    if (tracks.length) bindReelViewer(body);
    // ...duplicate the row once so the loop is seamless, and set it gliding
    for (const track of $$(".reel-track", body)) {
      if (!track.dataset.looped) {
        track.dataset.looped = "1";
        for (const el of [...track.children]) {
          const copy = el.cloneNode(true);
          copy.setAttribute("aria-hidden", "true");
          copy.removeAttribute("role");
          copy.removeAttribute("aria-label");
          copy.setAttribute("tabindex", "-1");
          track.append(copy);
        }
      }
    }
    const win = body.closest(".sub-window"), page = win && PAGES[win.dataset.window];
    if (page) {
      popOutReel(page);                         // the photos page reel runs the full width of the screen
      popOutSticker(page);                      // a page's sticker pops out beside its window
      popOutPopups(page);                       // the photos page: about me's photos, all around the window
    }
    if (page && page.win.classList.contains("has-full-reel")) initSectionTitles(body);
    for (const track of [...$$(".reel-track", body), ...(page && page.reelLayer ? $$(".reel-track", page.reelLayer) : [])]) startReel(track);
    for (const pager of $$(".pager[data-pager]", body)) initPager(pager, body, page);
    if (page) startRing(page);                  // a page's border_text: around the outside of its window
    for (const dial of $$(".dial", body)) startDial(dial);
    if (page) {
      popOutOverlay(page);                      // the photos page logo + dots, above the reel
      updateBodySize(page);                     // (a phone window makes room for a sticker standing on it)
      if (page.win.classList.contains("is-open")) followLayers(page);
      if (page.win.classList.contains("has-full-reel")) initShotsReactivity(page, body);
    }
  }

  // Wrap section titles on the photos page into per-character spans for arrival flair
  // and mouse-proximity wave animations. Runs before startDial so .dial-heading's new
  // height is already accounted for when measuring --card-bottom.
  function initSectionTitles(body) {
    const headings = $$(".dial-heading, .reviews-inner h2, #intro-heading", body);
    for (const h of headings) {
      if (h.dataset.kbTitle) continue;
      h.dataset.kbTitle = "1";
      const text = h.textContent;
      h.classList.add("kb-title");
      h.textContent = "";
      let idx = 0;
      for (const ch of text) {
        if (ch === " ") {
          h.append(document.createTextNode(" "));
          continue;
        }
        const span = document.createElement("span");
        span.className = "kb-ch";
        span.style.setProperty("--ci", idx++);
        span.textContent = ch;
        h.append(span);
      }
    }
  }

  // Mouse-reactive atmosphere and interactive micro-animations inside the shots subwindow:
  // ember spotlight glow, pixel viewfinder reticle, expanding click focus-ring, dynamic 3D
  // title shadows + per-letter magnetic wave, reel photo 3D tilt/brackets/sheen, shoot-stage
  // inverse photo parallax + shutter flash, review card 3D tilt + star ripple, magnetic hero
  // icons, and subtle overlay logo tilt.
  function initShotsReactivity(page, body) {
    if (body.dataset.reactiveBound || reduceMotion) return;
    body.dataset.reactiveBound = "1";
    const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;

    // 1. Subwindow ember spotlight glow + viewfinder reticle
    const glow = document.createElement("div");
    glow.className = "shots-glow";
    glow.setAttribute("aria-hidden", "true");
    body.prepend(glow);

    let reticle = null;
    if (finePointer) {
      reticle = document.createElement("div");
      reticle.className = "shots-reticle";
      reticle.setAttribute("aria-hidden", "true");
      body.append(reticle);
    }

    let targetX = 0, targetY = 0, curX = 0, curY = 0, inside = false, raf = 0;
    const INTERACTIVE = "a, button, .ph, .review-card, .kb-title, .dial-turn, .price-badge, .overlay-logo .shots-logo";

    const tick = () => {
      raf = 0;
      curX += (targetX - curX) * 0.14;
      curY += (targetY - curY) * 0.14;
      glow.style.setProperty("--gx-px", curX.toFixed(1) + "px");
      glow.style.setProperty("--gy-px", curY.toFixed(1) + "px");
      if (reticle) {
        reticle.style.transform = `translate3d(${curX.toFixed(1)}px, ${curY.toFixed(1)}px, 0) scale(${reticle.classList.contains("is-hot") ? 1 : 0.9})`;
      }
      if (Math.hypot(targetX - curX, targetY - curY) > 0.4) {
        raf = requestAnimationFrame(tick);
      }
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };

    const titles = $$(".kb-title", body);
    const shootImgs = $$(".shoot-photo > img", body);
    const shootStage = $(".shoot-stage", body);

    // 2. Viewfinder HUD & shutter flash overlay on the shoot stage
    if (shootStage && !$(".shoot-hud", shootStage)) {
      const hud = document.createElement("div");
      hud.className = "shoot-hud";
      hud.setAttribute("aria-hidden", "true");
      const flash = document.createElement("div");
      flash.className = "shoot-flash";
      flash.setAttribute("aria-hidden", "true");
      shootStage.append(hud, flash);

      let flashTimer = 0;
      const triggerFlash = () => {
        shootStage.classList.remove("is-flashing");
        void shootStage.offsetWidth;
        shootStage.classList.add("is-flashing");
        clearTimeout(flashTimer);
        flashTimer = setTimeout(() => shootStage.classList.remove("is-flashing"), 420);
      };
      shootStage.addEventListener("click", e => {
        if (e.target.closest(".dial-turn, .dial-list li")) triggerFlash();
      });
    }

    // 3. Window-wide mouse tracking (glow, reticle, kinetic titles, shoot photo parallax)
    const updateFromPointer = e => {
      if (e.pointerType !== "mouse" && !finePointer) return;
      const br = body.getBoundingClientRect();
      if (!br.width || !br.height) return;
      const x = e.clientX - br.left;
      const y = e.clientY - br.top;
      const nx = clamp(x / br.width - 0.5, -0.5, 0.5);   // -0.5 … 0.5
      const ny = clamp(y / br.height - 0.5, -0.5, 0.5);
      targetX = x;
      targetY = y;
      if (!inside) {
        inside = true;
        curX = x; curY = y;
        glow.style.setProperty("--glow-on", "1");
        if (reticle) reticle.classList.add("is-on");
      }
      if (reticle) {
        reticle.classList.toggle("is-hot", Boolean(e.target && e.target.closest && e.target.closest(INTERACTIVE)));
      }
      wake();

      // Dynamic 3D shadow angle on all section titles
      for (const h of titles) {
        h.style.setProperty("--tx", (nx * 10).toFixed(2) + "px");
        h.style.setProperty("--ty", (ny * 8).toFixed(2) + "px");
        const hr = h.getBoundingClientRect();
        if (hr.width) {
          const rxp = clamp(((e.clientX - hr.left) / hr.width) * 100, 0, 100);
          h.style.setProperty("--rule-x", rxp.toFixed(1) + "%");
        }
      }

      // Subtle inverse parallax on active shoot-stage photo
      if (shootStage) {
        const px = (-nx * 24).toFixed(2) + "px";
        const py = (-ny * 16).toFixed(2) + "px";
        for (const img of shootImgs) {
          img.style.setProperty("--ppx", px);
          img.style.setProperty("--ppy", py);
        }
      }

      // Subtle 3D tilt on floating overlay logo (section 1)
      if (page.overlay) {
        const logoImg = $(".shots-logo img", page.overlay);
        if (logoImg && !page.overlay.classList.contains("is-hidden")) {
          logoImg.style.setProperty("--lry", (nx * 14).toFixed(2) + "deg");
          logoImg.style.setProperty("--lrx", (-ny * 10).toFixed(2) + "deg");
        }
      }
    };

    const resetPointer = () => {
      inside = false;
      glow.style.setProperty("--glow-on", "0");
      if (reticle) reticle.classList.remove("is-on", "is-hot");
      for (const h of titles) {
        h.style.removeProperty("--tx");
        h.style.removeProperty("--ty");
        h.style.removeProperty("--rule-x");
      }
      for (const img of shootImgs) {
        img.style.removeProperty("--ppx");
        img.style.removeProperty("--ppy");
      }
      if (page.overlay) {
        const logoImg = $(".shots-logo img", page.overlay);
        if (logoImg) { logoImg.style.removeProperty("--lrx"); logoImg.style.removeProperty("--lry"); }
      }
    };

    if (finePointer) {
      body.addEventListener("pointermove", updateFromPointer);
      body.addEventListener("pointerleave", resetPointer);
      if (page.reelLayer) {
        page.reelLayer.addEventListener("pointermove", updateFromPointer);
      }

      // 4. Per-letter magnetic wave on section titles
      for (const h of titles) {
        const chars = $$(".kb-ch", h);
        h.addEventListener("pointermove", e => {
          for (const ch of chars) {
            const cr = ch.getBoundingClientRect();
            const d = Math.hypot(e.clientX - (cr.left + cr.width / 2), e.clientY - (cr.top + cr.height / 2));
            if (d < 105) {
              const k = 1 - d / 105;
              const lift = -Math.pow(k, 1.4) * 14;
              const tilt = ((e.clientX - (cr.left + cr.width / 2)) / 105) * -10 * k;
              ch.style.setProperty("--cy", lift.toFixed(1) + "px");
              ch.style.setProperty("--cr", tilt.toFixed(1) + "deg");
              ch.style.setProperty("--cs", (1 + k * 0.14).toFixed(3));
              ch.classList.toggle("is-lit", k > 0.35);
            } else {
              ch.style.removeProperty("--cy");
              ch.style.removeProperty("--cr");
              ch.style.removeProperty("--cs");
              ch.classList.remove("is-lit");
            }
          }
        });
        h.addEventListener("pointerleave", () => {
          for (const ch of chars) {
            ch.style.removeProperty("--cy");
            ch.style.removeProperty("--cr");
            ch.style.removeProperty("--cs");
            ch.classList.remove("is-lit");
          }
        });
      }

      // 5. Expanding camera focus-ring ripple on click inside the subwindow
      body.addEventListener("pointerdown", e => {
        if (e.pointerType !== "mouse" || e.button !== 0) return;
        if (e.target.closest("input, textarea, select, dialog")) return;
        const br = body.getBoundingClientRect();
        const r = document.createElement("span");
        r.className = "shots-ripple";
        r.setAttribute("aria-hidden", "true");
        r.style.left = (e.clientX - br.left).toFixed(1) + "px";
        r.style.top = (e.clientY - br.top).toFixed(1) + "px";
        body.append(r);
        r.addEventListener("animationend", () => r.remove(), { once: true });
        setTimeout(() => r.remove(), 650);
      });

      // 6. Interactive 3D tilt, sheen & corner brackets on reel photos
      const reelRoots = [body, page.reelLayer].filter(Boolean);
      for (const root of reelRoots) {
        for (const tile of $$(".reel-track > .ph", root)) {
          if (tile.dataset.tiltBound) continue;
          tile.dataset.tiltBound = "1";
          if (!$(".reel-glare", tile)) {
            const gl = document.createElement("span");
            gl.className = "reel-glare";
            gl.setAttribute("aria-hidden", "true");
            tile.append(gl);
          }
          tile.addEventListener("pointermove", e => {
            if (e.pointerType !== "mouse") return;
            const tr = tile.getBoundingClientRect();
            const px = clamp((e.clientX - tr.left) / tr.width - 0.5, -0.5, 0.5);
            const py = clamp((e.clientY - tr.top) / tr.height - 0.5, -0.5, 0.5);
            tile.classList.add("is-tilted");
            tile.style.setProperty("--rry", (px * 14).toFixed(2) + "deg");
            tile.style.setProperty("--rrx", (-py * 12).toFixed(2) + "deg");
            tile.style.setProperty("--rs", "1.055");
            tile.style.setProperty("--rgx", ((px + 0.5) * 100).toFixed(1) + "%");
            tile.style.setProperty("--rgy", ((py + 0.5) * 100).toFixed(1) + "%");
          });
          tile.addEventListener("pointerleave", () => {
            tile.classList.remove("is-tilted");
            for (const v of ["--rrx", "--rry", "--rs", "--rgx", "--rgy"]) tile.style.removeProperty(v);
          });
        }
      }

      // 7. Interactive 3D tilt + glass glare + star ripple on review cards
      for (const card of $$(".review-card", body)) {
        if (card.dataset.tiltBound) continue;
        card.dataset.tiltBound = "1";
        if (!$(".review-glare", card)) {
          const gl = document.createElement("span");
          gl.className = "review-glare";
          gl.setAttribute("aria-hidden", "true");
          card.prepend(gl);
        }
        const stars = $(".review-stars", card);
        if (stars && !stars.dataset.split) {
          stars.dataset.split = "1";
          const stxt = stars.textContent;
          stars.textContent = "";
          let si = 0;
          for (const s of stxt) {
            const sp = document.createElement("span");
            sp.className = "rs";
            sp.style.setProperty("--si", si++);
            sp.textContent = s;
            stars.append(sp);
          }
        }
        card.addEventListener("pointermove", e => {
          if (e.pointerType !== "mouse") return;
          const cr = card.getBoundingClientRect();
          const px = clamp((e.clientX - cr.left) / cr.width - 0.5, -0.5, 0.5);
          const py = clamp((e.clientY - cr.top) / cr.height - 0.5, -0.5, 0.5);
          card.classList.add("is-tilted");
          card.style.setProperty("--cry", (px * 11).toFixed(2) + "deg");
          card.style.setProperty("--crx", (-py * 9).toFixed(2) + "deg");
          card.style.setProperty("--cgx", ((px + 0.5) * 100).toFixed(1) + "%");
          card.style.setProperty("--cgy", ((py + 0.5) * 100).toFixed(1) + "%");
        });
        card.addEventListener("pointerleave", () => {
          card.classList.remove("is-tilted");
          for (const v of ["--crx", "--cry", "--cgx", "--cgy"]) card.style.removeProperty(v);
        });
      }

      // 8. Subtle magnetic pull on hero icons & book button
      for (const btn of $$(".hero-icon", body)) {
        btn.addEventListener("pointermove", e => {
          if (e.pointerType !== "mouse") return;
          const r = btn.getBoundingClientRect();
          const dx = clamp((e.clientX - (r.left + r.width / 2)) * 0.28, -7, 7);
          const dy = clamp((e.clientY - (r.top + r.height / 2)) * 0.28, -6, 6);
          btn.style.setProperty("--ix", dx.toFixed(1) + "px");
          btn.style.setProperty("--iy", dy.toFixed(1) + "px");
        });
        btn.addEventListener("pointerleave", () => {
          btn.style.removeProperty("--ix");
          btn.style.removeProperty("--iy");
        });
      }
    }
  }

  // Reel photos open the viewer (click, tap, or Enter/Space). root: the window body or the reel layer
  function bindReelViewer(root) {
    if (root.dataset.viewerBound) return;
    root.dataset.viewerBound = "1";
    const openFrom = tile => {
      const originals = [...tile.parentElement.children].filter(t => !t.hasAttribute("aria-hidden"));
      const i = [...tile.parentElement.children].indexOf(tile) % originals.length;   // clones map back to their original
      viewer.open(i, true);
    };
    root.addEventListener("click", e => {
      const tile = e.target.closest(".reel-track > .ph");
      if (tile && !viewer.isOpen) openFrom(tile);
    });
    root.addEventListener("keydown", e => {
      const tile = e.target.closest(".reel-track > .ph");
      if (tile && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openFrom(tile); }
    });
  }

  /* ---------- the photos page reel, popped out of its window ----------
     The reel is moved into a layer above the window that spans the whole screen, so it
     slides in from the screen's right edge and leaves past the left one, as if it came out
     of the window. Its slot in the first section keeps the room; every frame the reel is
     lined up with the slot and clipped to the window's height (so it moves with the
     sections). */
  function popOutReel(page) {
    const slot = $(".reel-slot", page.body), reel = slot && $(".reel", slot);
    if (!reel || page.reelLayer) return;
    const layer = document.createElement("div");
    layer.className = "reel-layer is-hidden";
    layer.ownerWin = page.win;
    windowsRoot.append(layer);
    layer.append(reel);
    page.reelLayer = layer;
    page.reelSlot = slot;
    page.win.classList.add("has-full-reel");
    (page.win._extraFocus = page.win._extraFocus || []).push(layer);
    if (page.win._onTab) layer.addEventListener("keydown", page.win._onTab);
    layer.addEventListener("focusin", () => { if (page.pager) page.pager.goTo(0); });
    bindReelViewer(layer);
    fitReel(page);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitReel(page));   // (the text under it, in its font)
  }

  // Photos page: the logo (top left) and the section dots (top right) sit in a layer over the
  // window's inside, so they stay above the reel (which floats over the window). The layer
  // follows the window: dragged, sliding sections, scaling open. Clicking the logo goes back
  // to the first section.
  function popOutOverlay(page) {
    const hero = $(".shots-hero", page.body), logo = hero && $("h1", hero);
    const dots = $(".pager-dots", page.body);
    if ((!logo && !dots) || page.overlay) return;
    const layer = document.createElement("div");
    layer.className = "win-overlay is-hidden";
    windowsRoot.append(layer);
    if (logo) {
      const box = document.createElement("div");
      box.className = "overlay-logo";
      box.append(logo);
      layer.append(box);
      hero.hidden = true;
      logo.title = "Back to the top";
      logo.addEventListener("click", () => { if (page.pager) page.pager.goTo(0); });
    }
    if (dots) layer.append(dots);
    page.overlay = layer;
    (page.win._extraFocus = page.win._extraFocus || []).push(layer);
    if (page.win._onTab) layer.addEventListener("keydown", page.win._onTab);
  }

  // A page's sticker (an animated GIF): pops out beside the window as it opens, and zips back
  // in as it closes
  function popOutSticker(page) {
    const img = $(".page-sticker", page.body);
    if (!img || page.stickerLayer) return;
    const layer = document.createElement("div");
    layer.className = "sticker-layer";
    layer.setAttribute("aria-hidden", img.alt ? "false" : "true");
    windowsRoot.append(layer);
    layer.append(img);
    page.stickerLayer = layer;
    page.stickerOn = false;
    page.win.classList.add("has-sticker");     // (on phones the window makes room above it)
    img.addEventListener("animationend", () => { if (!page.stickerOn) layer.classList.remove("is-out"); });   // gone: hidden again
  }
  function setSticker(page, on) {
    const layer = page.stickerLayer;
    if (!layer || page.stickerOn === on) return;
    page.stickerOn = on;
    layer.classList.remove("is-in", "is-out");
    void layer.offsetWidth;                   // restart the animation
    layer.classList.add(on ? "is-in" : "is-out");
  }

  /* ---------- about me: photos popping up all around the window ----------
     Lifted out of the window into their own layer over the whole screen. Reaching the about-me
     section, they pop up one after another at random spots scattered evenly over the screen (in
     and around the window, clear of its text, the logo, the dots and the close button, and of each
     other), each growing in place with a little stretch and settle while it sharpens out of big
     pixels. Each keeps its own shape. Pointed at, one zooms in and tilts toward the pointer;
     clicked, it opens in the photo viewer. Now and then (each on its own, at random) one glitches
     for a moment: static, scanlines, a little jitter and color split. The featured one (the logo)
     is bigger, 3D with a rounded edge, swaying gently, with a metallic sheen; it doesn't open.
     Leaving the section (or closing the window), they pixelate and fade away. Every visit they land
     somewhere new. Phones: one photo (the first "always" one) sits big and centered under the
     blurb, hanging out past the window's bottom edge; the rest, smaller, are scattered around the
     text like on a computer. Every few seconds a glitch swaps the big one's photo with a random
     small one's, instantly. Settings: site.toml's popup_* (the page) and popup_*_ms ([timing]). */
  const POP_SHADOW = "5px 11px 18px rgba(0, 0, 0, .34)";
  const POP_NONE = matchMedia("(max-width: 640px), (max-height: 500px)");   // phones: none
  function popOutPopups(page) {
    const src = $(".pop-photos", page.body);
    if (!src || page.pops) return;
    let cfg = {};
    try { cfg = JSON.parse(src.dataset.popups || "{}"); } catch (err) { /* defaults */ }
    cfg = Object.assign({ count: 0, size: 220, vary: 0.3, spread: 1, tilt: 14, zoom: 1.3, glitchS: 15, flipS: 4, feature: 1.3 }, cfg);
    const T = Object.assign({ delayMs: 300, inMs: 720, staggerMs: 110, sharpenMs: 430, outMs: 340, glitchMs: 200, flipMs: 380 }, SETTINGS.popup || {});
    popNoise();
    const layer = document.createElement("div");
    layer.className = "pop-layer";
    windowsRoot.append(layer);
    // the logo's place: on the right of "hey, I'm kev" (the heading and it, side by side)
    let slot;
    function logoSlot() {
      if (slot !== undefined) return slot;
      const h = $(".about-me h2", page.body);
      slot = null;
      if (!h) return slot;
      const row = document.createElement("div");
      row.className = "intro-head";
      h.replaceWith(row);
      slot = document.createElement("div");
      slot.className = "intro-logo";
      row.append(h, slot);
      return slot;
    }
    const items = [...src.children].filter(t => t.classList.contains("ph")).map((tile, i) => {
      const el = document.createElement("div");
      el.className = "pop";
      el.hidden = true;
      const img = $("img", tile);
      if (img) img.loading = "eager";           // (hidden until it pops up: load it ahead)
      const label = img && img.alt ? img.alt : photoName(tile);
      const feature = tile.classList.contains("is-feature");
      const card = '<div class="pop-card"><canvas class="pop-pix" aria-hidden="true"></canvas><div class="pop-glare"></div>' +
                   (feature ? '<div class="pop-sheen"></div>' : "") + '<div class="pop-static"></div></div>';
      if (feature) {                            // the logo: not a photo to open, just there to look at
        el.classList.add("is-feature");
        el.setAttribute("role", "img");
        el.setAttribute("aria-label", label);
        // its body: thin copies stacked behind it, shaded like a rounded edge (darker toward the
        // back and front, lighter across the middle, the middle ones a touch wider)
        const N = 9;
        let edges = "";
        for (let j = 1; j <= N; j++) {
          const t = j / (N + 1), round = Math.sin(Math.PI * t);
          edges += `<div class="pop-edge" style="--z:${(-j * 0.9).toFixed(1)}px;--b:${(0.34 + 0.4 * round).toFixed(2)};--s:${(0.965 + 0.035 * round).toFixed(3)}"></div>`;
        }
        el.innerHTML = `<div class="pop-grow"><div class="pop-zoom"><div class="pop-slab">${edges}${card}</div></div></div>`;
        if (img) el.style.setProperty("--src", `url("${img.getAttribute("src")}")`);
      } else {
        el.setAttribute("role", "button");
        el.setAttribute("tabindex", "0");
        el.setAttribute("aria-label", `View photo: ${label}`);
        el.innerHTML = `<div class="pop-grow"><div class="pop-zoom">${card}</div></div>`;
      }
      $(".pop-card", el).prepend(tile);
      if (feature && logoSlot()) logoSlot().append(el);   // (beside the heading, in the page)
      else layer.append(el);
      const wide = tile.classList.contains("wide");
      const it = { el, tile, i, feature, always: tile.classList.contains("is-always"),
                   ar: parseFloat(tile.dataset.ar) || (wide ? 1.5 : 0.75),   // its own width to height
                   grow: $(".pop-grow", el), zoom: $(".pop-zoom", el), card: $(".pop-card", el), cv: $(".pop-pix", el) };
      it.inline = !!(feature && el.parentNode !== layer);
      if (it.inline) {                          // its size: from the heading's (style.css), its own shape
        el.parentNode.style.setProperty("--fs", cfg.feature);
        el.parentNode.style.setProperty("--ar", it.ar.toFixed(4));
      } else {                                  // its starting size (for picking the right web copy ahead of time)
        const [w0, h0] = popDims(it, cfg.size * (feature ? cfg.feature : 1));
        el.style.width = w0 + "px";
        el.style.height = h0 + "px";
      }
      bindPopHover(it, cfg);
      return it;
    });
    src.remove();
    if (!items.length) { layer.remove(); return; }
    // phones: the photo that starts big in the middle (the first "always" one, or the first photo)
    const loose = items.filter(it => !it.inline && !it.feature);
    const leadTile = ((loose.find(it => it.always) || loose[0]) || {}).tile || null;
    let shown = [], gen = 0, timers = [], at = null, big = null;
    const clickable = () => shown.filter(it => !it.feature);   // (what the viewer steps through)

    // a photo, or a placeholder box drawn like the page's gray ones, for the pixel effect
    function source(it) {
      const img = $("img", it.tile);
      if (img) return img.complete && img.naturalWidth ? img : null;
      const W = it.el.offsetWidth || 1, H = it.el.offsetHeight || 1;
      if (!it.phCanvas || it.phCanvas.cssW !== W || it.phCanvas.cssH !== H) {
        // drawn like the placeholder box itself (its stripes and its small name), so handing over
        // to the box at the end of the sharpening changes nothing
        const k = 2, c = document.createElement("canvas");
        c.width = Math.round(W * k); c.height = Math.round(H * k); c.cssW = W; c.cssH = H;
        const g = c.getContext("2d");
        g.scale(k, k);
        g.fillStyle = "#d4d0c8"; g.fillRect(0, 0, W, H);
        g.save();
        g.beginPath(); g.rect(0, 0, W, H); g.clip();
        g.translate(0, H); g.rotate(-Math.PI / 4);        // 45deg stripes: 12px clear, 12px a touch darker
        g.fillStyle = "rgba(0, 0, 0, .05)";
        const L = W + H;
        for (let x = -L; x < L; x += 24) g.fillRect(x, -L, 12, 2 * L);
        g.restore();
        g.fillStyle = "#6b675e"; g.font = "11px Tahoma, Verdana, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(photoName(it.tile), W / 2, H / 2, W - 16);
        it.phCanvas = c;
      }
      return it.phCanvas;
    }
    // the photo as blocks of `block` px (a tiny copy blown back up with hard pixel edges)
    function pixelate(it, block) {
      const s = source(it);
      if (!s) return false;
      const W = it.el.offsetWidth, H = it.el.offsetHeight;
      const cw = Math.max(1, Math.round(W / block)), ch = Math.max(1, Math.round(H / block));
      if (it.cv.width !== cw || it.cv.height !== ch) {
        it.cv.width = cw; it.cv.height = ch;
        const nw = s.naturalWidth || s.width, nh = s.naturalHeight || s.height, k = Math.max(W / nw, H / nh), sw = W / k, sh = H / k;
        const g = it.cv.getContext("2d");
        g.imageSmoothingEnabled = true;
        g.drawImage(s, (nw - sw) / 2, (nh - sh) / 2, sw, sh, 0, 0, cw, ch);
      }
      return true;
    }
    function sharpen(it, my) {                  // big blocks -> sharp, as it grows in
      if (reduceMotion || !T.sharpenMs) return;
      const t0 = performance.now();
      const step = now => {
        if (my !== gen) return;
        const t = clamp((now - t0) / T.sharpenMs, 0, 1), block = Math.round(1 + (1 - ease.outCubic(t)) * 18);
        // its photo may still be loading (the right-sized copy is picked as it pops up): keep the
        // pixel copy up until the photo is loaded and decoded, so the empty box never flashes
        const img = $("img", it.tile), ready = !img || (img.complete && img.naturalWidth > 0);
        if (block <= 1 && ready) {
          const done = () => { if (my === gen) it.el.classList.remove("is-pix"); };
          if (img && img.decode) img.decode().then(done, done); else done();
          return;
        }
        if (ready) pixelate(it, Math.max(block, 2));
        it.el.classList.add("is-pix");
        requestAnimationFrame(step);
      };
      step(t0);
    }

    // what they keep clear of: the about section's text and heading (where they'll be once the
    // section has slid in to the top of the window), the dots, and the window's close button
    function keepOut(sec) {
      const body = page.body, br = body.getBoundingClientRect();
      const k = br.height / (body.offsetHeight || 1);   // (the window's scale)
      // (from the boxes on screen, not offsetTop: browsers measure that from different places)
      const dy = page.pager ? br.top + body.clientTop * k - sec.getBoundingClientRect().top : 0;
      const pad = 12, out = [];
      const add = (el, shift) => {
        if (!el || !el.offsetWidth) return;
        // (where it'll rest: an entrance animation still running is read at its end, then put back)
        const anims = el.getAnimations ? el.getAnimations() : [];
        const was = anims.map(a => a.currentTime);
        for (const a of anims) { const end = a.effect && a.effect.getComputedTiming().endTime; if (isFinite(end)) a.currentTime = end; }
        const q = el.getBoundingClientRect();
        anims.forEach((a, i) => { a.currentTime = was[i]; });
        out.push({ l: q.left - pad, t: q.top + shift - pad, r: q.right + pad, b: q.bottom + shift + pad });
      };
      for (const el of $$(".about-me > div > *, .intro-logo", sec)) add(el, dy);
      const ov = page.overlay;
      if (ov) for (const el of $$(".pager-dots", ov)) add(el, 0);   // (the photos-page logo is only on the first section)
      add($(".titlebar .close", page.win), 0);
      return out;
    }
    const hit = (a, b, gap = 0) => a.l < b.r + gap && a.r > b.l - gap && a.t < b.b + gap && a.b > b.t - gap;

    function pick() {                           // which ones this visit: the always ones, then a random few
      const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
      const n = cfg.count > 0 ? Math.max(cfg.count, items.filter(x => x.always).length) : items.length;
      const rest = shuffle(items.filter(x => !x.always));
      return shuffle([...items.filter(x => x.always), ...rest].slice(0, n));
    }

    function show(sec) {
      hide(true);
      const my = ++gen;
      at = sec;
      const phone = POP_NONE.matches, logo = items.filter(it => it.inline);
      // the photos all around, sized for the screen (220 on a 1440 x 900 one; on a phone, small)
      const vp = phone ? clamp(innerWidth / 412, 0.8, 1.3) * 0.48 : clamp(Math.min(innerWidth / 1440, innerHeight / 900), 0.8, 1.8);
      const avoid = keepOut(sec), M = phone ? 6 : 10, GAP = phone ? 8 : 14, placed = [];
      big = null;
      if (phone) {                              // the big one first: under the blurb, centered
        big = items.find(it => it.tile === leadTile) || null;
        if (big) { placeBig(sec, avoid); avoid.push(big.rect); placed.push({ it: big, rect: big.rect, w: big.w, h: big.h, x: big.rect.l + big.w / 2, y: big.rect.t + big.h / 2 }); }
      }
      for (const it of pick().filter(it => !it.inline && it !== big)) {
        const k = (1 - cfg.vary + Math.random() * cfg.vary * 1.5) * (it.feature ? cfg.feature : 1);
        let best = null, w = 0, h = 0;
        // best of many random spots: the one farthest from the others and from the screen's edges
        // (spread 1), or just any that's clear (spread 0). No room: a little smaller, then left out.
        for (let f = 1; f >= (phone ? 0.35 : 0.6) && !best; f -= 0.1) {
          [w, h] = popDims(it, cfg.size * vp * k * f);
          let bestScore = -Infinity;
          for (let n = 0; n < (phone ? 240 : 120); n++) {
            const l = M + Math.random() * (innerWidth - w - 2 * M), t = M + Math.random() * (innerHeight - h - 2 * M);
            const r = { l, t, r: l + w, b: t + h }, x = l + w / 2, y = t + h / 2;
            if (avoid.some(a => hit(r, a)) || placed.some(o => hit(r, o.rect, GAP))) continue;
            let near = Math.min(x, innerWidth - x, y, innerHeight - y) * 2;
            for (const o of placed) near = Math.min(near, Math.hypot(x - o.x, y - o.y));
            const score = cfg.spread * near + (1 - cfg.spread) * Math.random() * 1000;
            if (score > bestScore) { bestScore = score; best = { rect: r, x, y }; }
          }
        }
        if (!best) continue;
        placed.push(Object.assign(best, { it, w, h }));
      }
      shown = [...logo, ...placed.map(p => p.it)];
      // the logo pops up first, on its own; the photos follow once it's mostly in
      const lead = logo.length ? Math.round(T.inMs * 0.55) : 0;
      [...logo.map(it => ({ it, logo: true })), ...placed].forEach((p, i) => {
        const { it } = p;
        if (p.rect) {
          it.el.style.transform = `translate(${p.rect.l.toFixed(1)}px, ${p.rect.t.toFixed(1)}px)`;
          it.el.style.width = p.w + "px";
          it.el.style.height = p.h + "px";
        }
        // (anything left from leaving last time: a fade still holding it hidden, or the look it was
        // frozen at, in its own style, if it left while still growing in: see-through and small,
        // which it would fall back to once this arrival ends)
        for (const a of it.el.getAnimations({ subtree: true })) if (!a.animationName) a.cancel();
        it.grow.style.opacity = it.grow.style.transform = "";
        it.el.hidden = false;
        it.el.classList.remove("is-in", "is-leaving", "is-pix", "is-hover");
        it.el.classList.toggle("is-big", it === big);
        it.el.style.opacity = "";
        it.el.style.pointerEvents = "";
        it.card.style.boxShadow = POP_SHADOW;   // (its resting shadow from the start: nothing changes when the animation ends)
        it.cv.width = it.cv.height = 0;
        const delay = T.delayMs + (p.logo ? 0 : lead + (i - logo.length) * T.staggerMs);
        if (reduceMotion) {
          const a = it.grow.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay, fill: "both" });
          it.card.style.boxShadow = POP_SHADOW;
          a.finished.then(() => { if (my === gen) it.el.classList.add("is-in"); }, () => {});
          return;                                 // (no glitches either)
        }
        // grows in place with one ease-out, never past full size: its height leads its width a
        // little (a hint of stretch), both arriving at 100% together
        // (fill "backwards": held at the start during the delay, then simply over: its last frame is
        // the resting style already set, so nothing is cancelled or swapped when it ends)
        const opts = { duration: T.inMs, delay, fill: "backwards" };
        const grow = it.grow.animate([
          { offset: 0,   opacity: 0, transform: "scale(.15, .22)", easing: "cubic-bezier(.2, .7, .3, 1)" },
          { offset: .15, opacity: 1 },
          { offset: .45, opacity: 1, transform: "scale(.88, .97)", easing: "cubic-bezier(.2, .6, .35, 1)" },
          { offset: 1,   opacity: 1, transform: "scale(1)" },
        ], opts);
        const lift = it.card.animate([      // its shadow: only grows, easing into place
          { offset: 0,   boxShadow: "0 0 0 rgba(0, 0, 0, 0)", easing: "cubic-bezier(.2, .8, .3, 1)" },
          { offset: 1,   boxShadow: POP_SHADOW },
        ], opts);
        grow.finished.then(() => {
          if (my !== gen) return;
          it.el.classList.add("is-in");
          if (!phone) glitchLater(it, my);
          else if (it === big) swapLater(my);
        }, () => {});
        if (pixelate(it, 19)) it.el.classList.add("is-pix");   // blocks from the start, until it sharpens
        timers.push(setTimeout(() => sharpen(it, my), delay));
      });
      pickPhotos(layer);
    }

    // a quick pixelate + fade out (instant: gone at once)
    function hide(instant) {
      gen++;
      timers.forEach(clearTimeout); timers = [];
      clearTimeout(swapT);
      const going = shown;
      shown = [];
      for (const it of going) {
        clearTimeout(it.glitchT);
        it.card.classList.remove("is-glitch");
        it.el.getAnimations({ subtree: true }).forEach(a => {
          if (a.animationName) return;            // (its CSS ones: the sway, a glitch)
          try { a.commitStyles(); } catch (err) { /* (not rendered) */ } a.cancel();
        });
        it.el.classList.add("is-leaving");
        it.el.classList.remove("is-hover", "is-in");
        it.el.style.pointerEvents = "none";
        if (instant || reduceMotion || !T.outMs) {
          if (!instant) { it.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "forwards" }).finished.then(() => { if (!shown.includes(it)) it.el.hidden = true; }, () => {}); }
          else it.el.hidden = true;
          continue;
        }
        const t0 = performance.now(), wait = Math.random() * 60, my = gen;
        const step = now => {
          if (shown.includes(it) || my !== gen) return;   // (popped up again meanwhile)
          const t = clamp((now - t0 - wait) / T.outMs, 0, 1);
          if (pixelate(it, Math.max(1, Math.round(1 + Math.pow(t, 1.2) * 30)))) it.el.classList.add("is-pix");
          it.el.style.opacity = String(1 - Math.pow(Math.max(0, (t - 0.25) / 0.75), 1.4));
          if (t < 1) requestAnimationFrame(step);
          else { it.el.hidden = true; it.el.style.opacity = ""; }
        };
        requestAnimationFrame(step);
      }
    }

    // click (or Enter / Space): it opens in the photo viewer
    const openFrom = el => {
      const i = clickable().findIndex(it => it.el === el);
      if (i >= 0 && !viewer.isOpen) viewer.open(i, true, "pops");
    };

    // a glitch now and then, each photo on its own: at random, on average every glitchS seconds
    function glitchLater(it, my) {
      if (!cfg.glitchS || reduceMotion) return;
      const wait = Math.max(1200, -Math.log(1 - Math.random()) * cfg.glitchS * 1000);
      clearTimeout(it.glitchT);
      it.glitchT = setTimeout(() => {
        if (my !== gen) return;
        glitch(it.card, T.glitchMs);
        glitchLater(it, my);
      }, wait);
    }

    // phones: the big photo, centered under the blurb (and the heading and its logo), as big as
    // the room down to the bottom of the screen allows (at most two fifths of the screen tall), so
    // it hangs out past the window's bottom edge without covering the text. A long blurb that leaves
    // too little room: the section gets room at its bottom, so the text can scroll clear of it.
    function placeBig(sec, avoid) {
      const M = 12, GAP = 10, about = $(".about-me", sec);
      let textBottom = 0;
      const body = page.body.getBoundingClientRect();
      for (const r of avoid) if (r.l < body.right && r.r > body.left && r.t > body.top + 20) textBottom = Math.max(textBottom, r.b);
      const room = innerHeight - M - textBottom - GAP, MIN = 150;
      let h = clamp(room, MIN, clamp(innerHeight * 0.4, 220, 440)), w = h * big.ar;
      if (w > innerWidth - 2 * M) { w = innerWidth - 2 * M; h = w / big.ar; }
      if (about) about.style.setProperty("--pop-room", room < MIN ? `${Math.ceil(MIN - room + 24)}px` : "0px");
      fitBig(w, h);
    }
    function fitBig(w, h) {                     // its size, centered along the bottom of the screen
      const M = 12, l = (innerWidth - w) / 2, t = innerHeight - h - M;
      big.w = w; big.h = h;
      big.rect = { l, t, r: l + w, b: t + h };
      big.el.style.width = w.toFixed(1) + "px";
      big.el.style.height = h.toFixed(1) + "px";
      big.el.style.transform = `translate(${l.toFixed(1)}px, ${t.toFixed(1)}px)`;
    }
    // phones: every few seconds (popup_flip_s) the big one and a random small one glitch, and in
    // the thick of it they swap photos, instantly. The big one takes its new photo's shape (same
    // height, centered); a small one keeps its box and crops the photo to it.
    let swapT = 0;
    function swapLater(my) {
      clearTimeout(swapT);
      swapT = setTimeout(() => {
        if (my !== gen || !big || !shown.includes(big)) return;
        const small = shown.filter(it => it !== big && !it.feature && !it.inline);
        if (!small.length) return;
        const other = small[Math.floor(Math.random() * small.length)];
        const swap = () => { if (my === gen) swapPhotos(big, other); };
        if (reduceMotion || !T.flipMs) swap();
        else {
          glitch(big.card, T.flipMs);
          glitch(other.card, T.flipMs);
          timers.push(setTimeout(swap, T.flipMs * 0.45));
        }
        swapLater(my);
      }, cfg.flipS * 1000);
    }
    const tileLabel = tile => { const img = $("img", tile); return img && img.alt ? img.alt : photoName(tile); };
    const tileAr = tile => parseFloat(tile.dataset.ar) || (tile.classList.contains("wide") ? 1.5 : 0.75);
    function swapPhotos(a, b) {
      const ta = a.tile, tb = b.tile;
      a.card.prepend(tb);
      b.card.prepend(ta);
      a.tile = tb; b.tile = ta;
      for (const it of [a, b]) {
        it.ar = tileAr(it.tile);
        it.el.setAttribute("aria-label", `View photo: ${tileLabel(it.tile)}`);
        it.cv.width = it.cv.height = 0;         // (its pixel copy: of the new photo, next time)
        it.phCanvas = null;
        it.el.classList.remove("is-pix");
      }
      if (a === big) {
        let h = big.h, w = h * big.ar;
        if (w > innerWidth - 24) { w = innerWidth - 24; h = w / big.ar; }
        fitBig(w, h);
      }
      pickPhotos(layer);
    }
    layer.addEventListener("click", e => {
      const el = e.target.closest(".pop");
      if (el && !(el._dragged && performance.now() - el._dragged < 600)) openFrom(el);
    });
    layer.addEventListener("keydown", e => {
      const el = e.target.closest(".pop");
      if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openFrom(el); }
    });
    (page.win._extraFocus = page.win._extraFocus || []).push(layer);
    if (page.win._onTab) layer.addEventListener("keydown", page.win._onTab);

    // (while the window is still opening, growing or moving, wait for it to settle: they're placed
    // around the text where it will rest, which can only be measured once the window does)
    let settleRaf = 0;
    function whenSettled(sec) {
      cancelAnimationFrame(settleRaf);
      let last = "", same = 0, tries = 0;
      const check = () => {
        settleRaf = 0;
        if (here !== sec || shown.length) return;
        if (document.fonts && document.fonts.status !== "loaded" && tries < 120) {   // (the heading's size, and the logo's with it, depend on its font)
          tries += 10;
          document.fonts.ready.then(() => { if (!settleRaf) settleRaf = requestAnimationFrame(check); });
          return;
        }
        const r = page.body.getBoundingClientRect();
        const k = r.height / (page.body.offsetHeight || 1);
        const now = [r.left, r.top, r.width, r.height].map(v => v.toFixed(1)).join();
        same = now === last && Math.abs(k - 1) < 0.002 ? same + 1 : 0;
        last = now;
        if (same >= 2 || ++tries > 120) show(sec);
        else settleRaf = requestAnimationFrame(check);
      };
      check();
    }

    let here = null;                            // the section the page is on
    page.pops = {
      layer,
      section(sec) {
        here = sec;
        const about = sec && sec.id === "section-about";
        if (about) {
          if (!shown.length) whenSettled(sec);
        } else if (shown.length) hide();
      },
      hide: () => { hide(); here = null; },
      tiles: () => clickable().map(x => x.tile),
      resize() {                                // (they land anew; or the phone's one photo takes over)
        if (!here || here.id !== "section-about") return;
        hide(true);
        page.pops.section(here);
      },
    };
    pickPhotos(layer);                          // (their photos load and decode ahead, at their starting size)
  }
  // a pop-up photo's size: its long side L, in its own shape
  function popDims(it, L) {
    return it.ar >= 1 ? [L, L / it.ar] : [L * it.ar, L];
  }
  // one glitch on a photo's card (its CSS: static, scanlines, a little jitter and color split)
  function glitch(card, ms) {
    card.classList.remove("is-glitch");
    void card.offsetWidth;                      // (restart it)
    card.style.setProperty("--glitch-ms", ms + "ms");
    card.classList.add("is-glitch");
    clearTimeout(card._glitchEnd);
    card._glitchEnd = setTimeout(() => card.classList.remove("is-glitch"), ms + 30);
  }
  // the static's grain: a small tile of random grays, made once
  function popNoise() {
    if (document.documentElement.style.getPropertyValue("--pop-noise")) return;
    const c = document.createElement("canvas");
    c.width = c.height = 96;
    const g = c.getContext("2d"), d = g.createImageData(96, 96);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = Math.random() * 255;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
    document.documentElement.style.setProperty("--pop-noise", `url(${c.toDataURL()})`);
  }
  // pointed at (a mouse): it zooms in and tilts toward the pointer, with a soft light where the
  // pointer is and its shadow falling away from it (the featured one: no zoom, it's big already;
  // its sheen slides across). On a touch screen, press and drag on it: it tilts toward your finger
  // the same way (no zoom), and settles back when you let go. A drag doesn't open it.
  function bindPopHover(it, cfg) {
    const { el, zoom, card } = it;
    const tilt = (e, zoomed) => {
      const r = card.getBoundingClientRect();
      const x = clamp((e.clientX - r.left) / r.width - 0.5, -0.5, 0.5), y = clamp((e.clientY - r.top) / r.height - 0.5, -0.5, 0.5);
      el.classList.add("is-hover");
      if (zoomed && !it.feature) zoom.style.setProperty("--hz", cfg.zoom);
      el.style.setProperty("--ry", (x * 2 * cfg.tilt).toFixed(2) + "deg");
      el.style.setProperty("--rx", (-y * 2 * cfg.tilt).toFixed(2) + "deg");
      el.style.setProperty("--gx", ((x + 0.5) * 100).toFixed(1) + "%");
      el.style.setProperty("--gy", ((y + 0.5) * 100).toFixed(1) + "%");
      el.style.setProperty("--sx", (50 - x * 90).toFixed(1) + "%");
      el.style.setProperty("--sy", (50 - y * 90).toFixed(1) + "%");
      if (!it.feature) card.style.boxShadow = `${(-x * 16 + 6).toFixed(1)}px ${(-y * 16 + 18).toFixed(1)}px 30px rgba(0, 0, 0, .32)`;
    };
    const settle = () => {
      el.classList.remove("is-hover");
      zoom.style.removeProperty("--hz");
      for (const v of ["--rx", "--ry", "--sx", "--sy"]) el.style.removeProperty(v);
      if (el.classList.contains("is-in") && !it.feature) card.style.boxShadow = POP_SHADOW;
    };
    const live = () => el.classList.contains("is-in") && !reduceMotion;
    let touch = null;                           // a finger (or pen) pressing on it
    el.addEventListener("pointerdown", e => {
      if (e.pointerType === "mouse" || !live()) return;
      touch = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      tilt(e, false);
    });
    el.addEventListener("pointermove", e => {
      if (e.pointerType === "mouse") { if (live()) tilt(e, true); return; }
      if (!touch || e.pointerId !== touch.id) return;
      if (Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 10) touch.moved = true;
      tilt(e, false);
    });
    const lift = e => {
      if (!touch || e.pointerId !== touch.id) return;
      if (touch.moved) el._dragged = performance.now();   // (the click that follows doesn't open it)
      touch = null;
      settle();
    };
    el.addEventListener("pointerup", lift);
    el.addEventListener("pointercancel", lift);
    el.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") settle(); });
  }

  // the reviews' plain text, in the about blurb's code font (style.css), decodes as it arrives
  const DECODE_TEXT = ".review-text, .review-shoot";

  // A slight vertical motion blur for things sliding up and down (the photos page's sections):
  // blur(px) sets it, blur(0) takes it away. One SVG filter, blurring only up and down.
  let blurFilter = null;
  function motionBlur(els) {
    els = els.filter(Boolean);
    let on = false;
    return px => {
      if (reduceMotion) px = 0;
      if (px > 0.15) {
        if (!blurFilter) {
          const NS = "http://www.w3.org/2000/svg";
          const svg = document.createElementNS(NS, "svg");
          svg.setAttribute("aria-hidden", "true");
          svg.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden");
          svg.innerHTML = '<filter id="kb-motion-blur" x="0" y="-5%" width="100%" height="110%" color-interpolation-filters="sRGB">' +
            '<feGaussianBlur stdDeviation="0 0" edgeMode="duplicate"/></filter>';
          document.body.appendChild(svg);
          blurFilter = svg.querySelector("feGaussianBlur");
        }
        blurFilter.setAttribute("stdDeviation", "0 " + px.toFixed(2));
        if (!on) { on = true; for (const el of els) el.style.filter = "url(#kb-motion-blur)"; }
      } else if (on) {
        on = false;
        for (const el of els) el.style.filter = "";
      }
    };
  }

  // The "about kev" blurb in a code font: arriving, it types itself out from start to finish
  // (about two seconds), each letter decoding through a few random glyphs before it settles;
  // leaving, every line un-types back to its start at once (~0.3s). Each letter is its own
  // span (the font is monospaced: nothing shifts while it scrambles); a screen reader gets a
  // plain copy.
  // perLine (prices): only the text inside `roots`, and every line decodes at once, start to
  // finish together; the letters stay readable to screen readers where they are.
  // lineByLine (reviews): only the text inside `roots` too, typed from start to finish, one line
  // after another; roots that lineByLine(root) puts together (a review's text and its by-line)
  // type as one, and each group at the same time as the others. Letters cut off out of sight
  // (a long review's, under "read more...") are skipped.
  function createDecoder(box, IN = SETTINGS.aboutTypeMs || 2000, OUT = 300, { roots = null, perLine = false, lineByLine = null } = {}) {
    const GLYPHS = "!<>-_/[]{}=+*^?#%&$@01";
    const W = 6;                                // letters scrambling ahead of the typed ones
    const chars = [];
    const plain = document.createElement("div");
    plain.className = "sr-only";
    plain.innerHTML = box.innerHTML;
    let root = null;
    const walk = node => {
      for (const n of [...node.childNodes]) {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          for (const ch of n.data) {
            const sp = document.createElement("span");
            sp.className = "dc";
            sp.textContent = ch;
            sp._c = ch;
            sp._r = root;
            sp._s = 2;
            chars.push(sp);
            frag.append(sp);
          }
          n.replaceWith(frag);
        } else if (n.nodeType === 1) walk(n);
      }
    };
    if (roots) for (const r of roots) { root = r; walk(r); }
    else {
      walk(box);
      box.setAttribute("aria-hidden", "true");
      box.after(plain);
    }
    const N = chars.length;
    let raf = 0, shown = true;
    const set = (sp, st) => {                   // 0 not yet typed, 1 scrambling, 2 typed
      if (st === 1) {
        if (sp._c.trim()) sp.textContent = GLYPHS[(Math.random() * GLYPHS.length) | 0];
      } else if (sp._s === 1) sp.textContent = sp._c;
      if (st !== sp._s) { sp.classList.toggle("is-off", st === 0); sp.classList.toggle("is-scr", st === 1); sp._s = st; }
    };
    const all = st => { for (const sp of chars) set(sp, st); };
    const run = (ms, frame, done) => {
      cancelAnimationFrame(raf);
      // (a frame or two held up by other work, like the photos being placed as you arrive, count
      // as ordinary frames: the typing pauses for them instead of skipping text. Past that it
      // follows the clock, so a machine that's just slow still finishes on time)
      let prev = 0, spent = 0, stalls = 0;
      const tick = () => {
        const now = performance.now();
        if (prev) { const dt = now - prev; spent += dt > 250 && stalls++ < 2 ? 16 : dt; }
        else spent = 16;
        prev = now;
        const t = Math.min(1, spent / ms);
        frame(t);
        if (t < 1) raf = requestAnimationFrame(tick);
        else { raf = 0; if (done) done(); }
      };
      raf = requestAnimationFrame(tick);
    };
    // a line's letters, left to right (worked out when it un-types: the lines depend on the width)
    const lines = () => {
      const out = [];
      let top = null, cur = null;
      for (const sp of chars) {
        const y = sp.offsetTop;
        if (cur === null || Math.abs(y - top) > 2 || sp.offsetParent !== cur.parent) { cur = { parent: sp.offsetParent, list: [] }; out.push(cur); top = y; }
        cur.list.push(sp);
      }
      return out.map(l => l.list);
    };
    let wait = 0;
    return {
      in(delay = 0) {                           // (delay: start once the section has nearly slid into place)
        shown = true;
        clearTimeout(wait);
        if (reduceMotion || !N) { cancelAnimationFrame(raf); raf = 0; all(2); return; }
        cancelAnimationFrame(raf); raf = 0;
        all(0);
        if (delay > 0) { wait = setTimeout(() => this.in(0), delay); return; }
        if (lineByLine) {
          // (every position read first, then the letters out of sight put straight to typed: reading
          // and changing them in turn would lay the page out again for every letter)
          const bottoms = new Map();
          for (const r of new Set(chars.map(sp => sp._r))) bottoms.set(r, r.getBoundingClientRect().bottom);
          const hidden = chars.map(sp => sp.getBoundingClientRect().top >= bottoms.get(sp._r) - 1);
          const groups = new Map();
          chars.forEach((sp, i) => {
            if (hidden[i]) { set(sp, 2); return; }
            const k = lineByLine(sp._r);
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(sp);
          });
          const gs = [...groups.values()];
          run(IN, t => {
            for (const g of gs) {
              const r = t * (g.length + W);
              for (let j = 0; j < g.length; j++) set(g[j], j < r - W ? 2 : j < r ? 1 : 0);
            }
          }, () => all(2));
          return;
        }
        if (perLine) {
          const ls = lines();
          run(IN, t => {
            for (const l of ls) {
              const r = t * (l.length + W);
              for (let j = 0; j < l.length; j++) set(l[j], j < r - W ? 2 : j < r ? 1 : 0);
            }
          }, () => all(2));
          return;
        }
        run(IN, t => {
          const r = t * (N + W);
          for (let i = 0; i < N; i++) set(chars[i], i < r - W ? 2 : i < r ? 1 : 0);
        }, () => all(2));
      },
      out() {
        clearTimeout(wait);
        if (!shown) return;
        shown = false;
        if (reduceMotion || !N) { cancelAnimationFrame(raf); raf = 0; all(0); return; }
        const ls = lines();
        run(OUT, t => {
          for (const l of ls) {
            const r = (1 - t) * (l.length + W);
            for (let j = 0; j < l.length; j++) set(l[j], j < r - W ? 2 : j < r ? 1 : 0);
          }
        }, () => all(0));
      },
      hide() { clearTimeout(wait); cancelAnimationFrame(raf); raf = 0; shown = false; all(0); },
    };
  }

  // The layers lifted out of a window (the reel, the logo + dots, the sticker) follow it
  // every frame: the sections sliding, the window being dragged around, and it scaling open
  function followLayers(page) {
    const { reelLayer, overlay, stickerLayer } = page;
    if (!reelLayer && !overlay && !stickerLayer) return;
    for (const l of [reelLayer, overlay]) if (l) l.classList.remove("is-hidden");
    if (stickerLayer) { placeSticker(page); setSticker(page, true); }
    if (page.reelRaf) return;
    const step = () => {
      page.reelRaf = 0;
      if (!page.win.classList.contains("is-open")) {
        for (const l of [reelLayer, overlay]) if (l) l.classList.add("is-hidden");
        setSticker(page, false);
        return;
      }
      const body = page.body, br = body.getBoundingClientRect(), k = body.offsetHeight ? br.height / body.offsetHeight : 1;
      const bodyTop = br.top + body.clientTop * k, bodyLeft = br.left + body.clientLeft * k;
      if (reelLayer) {
        const top = page.reelSlot.getBoundingClientRect().top, bodyBottom = bodyTop + body.clientHeight * k;
        reelLayer.style.setProperty("--strip-top", top.toFixed(2) + "px");
        reelLayer.style.setProperty("--clip-top", Math.max(0, bodyTop) + "px");
        reelLayer.style.setProperty("--clip-bottom", Math.max(0, innerHeight - bodyBottom) + "px");
        reelLayer.style.setProperty("--clip-left", Math.max(0, bodyLeft) + "px");
        reelLayer.style.setProperty("--clip-right", Math.max(0, innerWidth - (bodyLeft + body.clientWidth * k)) + "px");
      }
      if (overlay) {                            // exactly over the window's inside (scaled with it while it opens)
        overlay.style.width = body.clientWidth + "px";
        overlay.style.height = body.clientHeight + "px";
        overlay.style.transform = `translate(${bodyLeft.toFixed(1)}px, ${bodyTop.toFixed(1)}px) scale(${k.toFixed(4)})`;
        if (page.pager) {                       // the logo: only on the first section, fading away as it slides off
          const t = clamp(page.pager.offset() / (body.clientHeight * 0.45 || 1), 0, 1);
          const p = (t * t * (3 - 2 * t)).toFixed(4);
          if (overlay._p !== p) {
            overlay._p = p; overlay.style.setProperty("--p", p);
            const logo = overlay.querySelector(".overlay-logo");
            if (logo) logo.classList.toggle("is-away", p > 0.98);
          }
        }
      }
      if (stickerLayer && page.stickerOn) placeSticker(page);
      page.reelRaf = requestAnimationFrame(step);
    };
    step();
  }
  // beside the window's right edge, feet near its bottom; with no room there (phones), it
  // stands on top of the window instead, left of the close button. Uses the window's resting
  // size (not its scaled size while it opens), plus any drag.
  function placeSticker(page) {
    const layer = page.stickerLayer, img = layer.firstElementChild, win = page.win;
    const want = parseFloat(getComputedStyle(img).getPropertyValue("--sticker-size")) || 192;
    const r0 = win.getBoundingClientRect();
    const cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    const r = { left: cx - win.offsetWidth / 2, right: cx + win.offsetWidth / 2, top: cy - win.offsetHeight / 2, bottom: cy + win.offsetHeight / 2 };
    let S, x, y, above = false;
    S = Math.round(Math.min(want, Math.max(96, innerWidth * 0.3)));
    if (innerWidth - r.right >= S * 0.45) {
      x = Math.min(r.right - S * 0.2, innerWidth - S - 6);
      y = r.bottom - S * 0.94 - 14;
    } else {
      above = true;
      S = Math.round(Math.min(want, 104));
      x = r.right - 56 - S * 0.78;
      y = r.top - S * 0.94 + Math.min(30, S * 0.3);
    }
    layer.style.setProperty("--sx", Math.round(x) + "px");
    layer.style.setProperty("--sy", Math.round(y) + "px");
    layer.style.setProperty("--s", S + "px");
    layer.classList.toggle("is-above", above);
  }

  /* ---------- the photos behind the "what I shoot" dial ----------
     One photo per kind of shoot. When one comes into the middle of the dial, its photo is
     revealed by a rectangle growing from the top-left corner; the photo it covers fades a
     little and turns more saturated on its way out. */
  function createShootPhotos(panel) {
    const layers = $$(".shoot-photo", panel);
    let base = layers.findIndex(l => l.classList.contains("is-shown")), entering = -1, timer = 0;
    const settle = () => {                      // the new photo is fully in: it becomes the base
      clearTimeout(timer);
      if (entering < 0) return;
      layers.forEach((l, k) => { if (k !== entering) l.classList.remove("is-shown", "is-leaving"); });
      layers[entering].classList.remove("is-entering");
      layers[entering].classList.add("is-shown");
      base = entering;
      entering = -1;
    };
    layers.forEach(l => l.addEventListener("animationend", e => { if (e.animationName === "photo-reveal" && layers.indexOf(l) === entering) settle(); }));
    // load every photo (the one this screen shows: phone or desktop) up front, so a wipe never
    // reveals one that's still loading
    let warm = false;
    const preload = () => {
      if (warm) return;
      warm = true;
      for (const img of $$("img", panel)) if (getComputedStyle(img).display !== "none") img.loading = "eager";
    };
    return {
      preload,
      show(i) {
        if (!layers[i] || i === (entering >= 0 ? entering : base)) return;
        if (entering >= 0) layers[entering].classList.remove("is-entering");   // cut short: drop the half-revealed one
        entering = i;
        layers.forEach((l, k) => {
          if (k === base && k !== i) { l.classList.add("is-shown", "is-leaving"); }
          else if (k !== i) l.classList.remove("is-shown", "is-leaving", "is-entering");
        });
        const el = layers[i];
        el.classList.remove("is-leaving", "is-shown", "is-entering");
        void el.offsetWidth;                      // restart the reveal
        el.classList.add("is-entering");
        clearTimeout(timer);
        timer = setTimeout(settle, reduceMotion ? 0 : 1100);   // in case the animation event never comes
      },
    };
  }

  /* ---------- the "what I shoot" dial ----------
     The list runs along the edge of a big circle, like a dial, and moves in steps: it rests
     on an item, then clicks to the next, looping forever. Drag it (mouse or finger) and it
     moves with some resistance, catching on each item; let go and it clicks onto one.
     Hovering (or keyboard focus) keeps it on its item; clicking an item turns it to the
     middle; arrow keys step through. The middle item is the biggest, and its photo
     fills the space behind the dial. */
  function startDial(dial) {
    if (dial._dial) { dial._dial.wake(); return; }
    const list = $(".dial-list", dial);
    const originals = list ? [...list.children] : [];
    const n0 = originals.length;
    if (!n0) return;
    // a short list is repeated so the loop never shows its seam
    while (list.children.length < 6) {
      for (const li of originals) {
        const copy = li.cloneNode(true);
        copy.setAttribute("aria-hidden", "true");
        list.append(copy);
      }
    }
    const items = [...list.children], n = items.length;
    const panel = dial.closest(".snap-section") || dial.parentElement;
    const stage = dial.closest(".shoot-stage");
    const photos = createShootPhotos(panel);
    const win = dial.closest(".sub-window");
    const DWELL = SETTINGS.dialRestMs;         // ms it rests on an item before clicking to the next
    const RESIST = 0.55;                       // the dial moves this much of the way you drag it
    const DETENT = 0.75;                       // how strongly it catches on each item while dragged
    const BIG = 1.22, SMALL = 0.72;            // text size in the middle vs. away from it
    let pos = 0, last = 0, raf = 0, hover = false, focus = false, drag = null, swallow = false, current = -1, geo = null;
    let tween = null, settledAt = performance.now();
    const TAU = 2 * Math.PI;
    const notch = x => x - DETENT * Math.sin(TAU * x) / TAU;    // slow near each item, quick between
    const unnotch = y => {                     // the drag position that shows up as y
      let x = y;
      for (let k = 0; k < 4; k++) x -= (notch(x) - y) / (1 - DETENT * Math.cos(TAU * x));
      return x;
    };
    const click = t => { const c = 1.25; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };   // ease out, a hair past
    // a kind of shoot is coming up: its photo wipes in, and its prices decode in if they're open
    function show(i) {
      photos.show(i);
      if (stage && stage._prices) stage._prices.show(i);
    }
    function stepTo(k, now = performance.now()) {
      show((((k % n) + n) % n) % n0);          // its photo wipes in as the dial heads there, with its name
      const dist = Math.abs(k - pos);
      tween = { from: pos, to: k, start: now, dur: reduceMotion ? 0 : SETTINGS.dialStepMs * (1 + 0.32 * Math.min(3, dist)) };
      wake();
    }
    // fully on an item and stopped (its photo is already wiping in: stepTo; after a drag, now)
    function settle(now) {
      pos = ((Math.round(pos) % n) + n) % n;
      settledAt = now;
      place();
      show(current % n0);
    }
    dial.classList.add("is-live");
    if (stage) stage.classList.add("has-live-dial");
    dial.tabIndex = 0;
    dial.setAttribute("aria-roledescription", "dial");

    // a big wheel centered below the bottom of the section: its top shows as a gentle arc
    // near the bottom, with the names standing on it. Neighbours are far enough apart that
    // the middle name (at its biggest) and the next one (smaller) never touch.
    const NEXT = SMALL + (BIG - SMALL) * Math.exp(-1 / 0.45);   // the size one step away
    function measure() {
      const w = dial.clientWidth, h = dial.clientHeight;
      const fit = Math.min(1, (w * 0.72) / (Math.max(...items.map(li => li.offsetWidth)) * BIG));   // the longest name fits (clear of the faded sides), at its biggest
      const widest = Math.max(...items.map(li => li.offsetWidth)) * fit;
      const tall = Math.max(...items.map(li => li.offsetHeight)) * fit;
      const spacing = widest * (BIG + NEXT) / 2 + 28;
      const r = Math.max(w * 1.15, spacing * 3.2, 520);
      const top = h - clamp(h * 0.12, 40, 96);  // where the middle name stands
      geo = { w, h, r, step: spacing / r, cx: w / 2, cy: top + r, spacing, fit };
      dial.style.setProperty("--rim-x", (w / 2 - r).toFixed(1) + "px");
      dial.style.setProperty("--rim-y", top.toFixed(1) + "px");
      dial.style.setProperty("--rim-d", (2 * r).toFixed(1) + "px");
      if (stage) {
        stage.style.setProperty("--dial-top", Math.round(top - tall * BIG - 18) + "px");   // the heading above it
        stage.style.setProperty("--dial-mid", Math.round(top + 10) + "px");    // the arrows: at the rim's height, below the names
        stage.style.setProperty("--under-rim", Math.round(h - top) + "px");     // the price badge: under the rim
        const head = $(".dial-heading", stage);    // the prices' card: above the heading
        stage.style.setProperty("--card-bottom", Math.round(h - (top - tall * BIG - 18) + (head ? head.offsetHeight : 20) + 14) + "px");
      }
    }
    function setCurrent(i) {
      current = i;
      items.forEach((li, k) => li.classList.toggle("is-current", k === i));
      // (its photo waits until the dial stops on it: see settle)
    }
    function place() {
      const { r, step, cx, cy, fit } = geo;
      let best = 0, bestD = Infinity;
      items.forEach((li, i) => {
        let d = i - pos;
        d -= n * Math.round(d / n);             // -n/2 … n/2: the way round that's closer
        if (Math.abs(d) < bestD) { bestD = Math.abs(d); best = i; }
        const th = d * step;
        if (Math.abs(th) > 1.25) { li.style.visibility = "hidden"; return; }
        li.style.visibility = "";
        const x = cx + r * Math.sin(th), y = cy - r * Math.cos(th);
        // standing on the rim, leaning with it; biggest in the middle and smaller further away
        const s = (SMALL + (BIG - SMALL) * Math.exp(-(d * d) / 0.45)) * fit;
        li.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${th.toFixed(4)}rad) scale(${s.toFixed(3)}) translate(-50%, -100%)`;
        const edge = Math.abs(d) / (n / 2);    // fades out before the loop's seam
        li.style.opacity = Math.max(0, Math.min(1, 1.25 - Math.pow(edge, 1.5) * 1.4) * (0.55 + 0.45 * Math.exp(-(d * d) / 0.45))).toFixed(3);
      });
      if (best !== current) setCurrent(best);
    }
    function frame(now) {
      raf = 0;
      const shown = dial.isConnected && (!win || win.classList.contains("is-open")) && !dial.closest(".snap-section:not(.is-current)");
      if (!shown) { last = 0; return; }        // sleeps while its window or tab is closed
      photos.preload();
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      if (!last && !tween) settledAt = now;      // just woke up (window opened, section arrived): a full rest first
      last = now;
      if (!geo || geo.h !== dial.clientHeight || geo.w !== dial.clientWidth) measure();
      if (!drag && geo.h) {
        if (tween) {                            // clicking to an item
          const t = tween.dur ? Math.min(1, (now - tween.start) / tween.dur) : 1;
          pos = tween.from + (tween.to - tween.from) * click(t);
          if (t >= 1) { pos = tween.to; tween = null; place(); settle(now); }
        } else {
          const held = hover || focus || reduceMotion || (win && win.classList.contains("is-viewing"));
          if (stage && stage._prices && stage._prices.isOpen) settledAt = now;   // reading the prices: it rests (a full rest again once they close)
          const k = Math.round(pos);
          if (Math.abs(pos - k) > 1e-4) stepTo(k, now);                   // between items: click into the nearest
          else if (!held && now - settledAt > DWELL) stepTo(k + 1, now);  // left alone: on to the next one
        }
      }
      if (geo.h) place();
      raf = requestAnimationFrame(frame);
    }
    function wake() {
      if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
    }
    const turnTo = d => stepTo(Math.round(tween ? tween.to : pos) + d);
    // arrows at the sides: a hint that it turns (on phones the neighbours are off the edges), and
    // a click turns it one step. The keyboard uses the arrow keys on the dial instead.
    if (stage) for (const [d, label] of [[-1, "Previous"], [1, "Next"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `dial-turn ${d < 0 ? "is-prev" : "is-next"}`;
      b.innerHTML = ARROW_SVG;
      b.tabIndex = -1;
      b.setAttribute("aria-hidden", "true");
      b.title = label;
      b.addEventListener("click", () => turnTo(d));
      stage.append(b);
    }

    dial.addEventListener("pointerdown", e => {
      if (drag || (e.pointerType === "mouse" && e.button !== 0)) return;
      swallow = false;
      tween = null;                             // grabbing the dial stops it where it is
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, from: unnotch(pos), raw: unnotch(pos), moved: false, trail: [[e.timeStamp, e.clientX]] };
      wake();
    });
    dial.addEventListener("pointermove", e => {
      if (!drag || e.pointerId !== drag.id || !geo) return;
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.moved) {
        if (Math.abs(dy) >= 8 && Math.abs(dy) > Math.abs(dx)) { drag = null; stepTo(Math.round(pos)); return; }   // up/down: that's the pager's
        if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(dy)) return;
        if (document.querySelector(".pager.is-dragging")) { drag = null; return; }   // it's turning the page
        drag.moved = true;
        try { dial.setPointerCapture(e.pointerId); } catch (err) { /* fine without */ }
        dial.classList.add("is-dragging");
      }
      drag.raw = drag.from - dx / perItem() * RESIST;     // drag left: the wheel turns left (with some resistance)
      pos = notch(drag.raw);                    // ...catching on each item as it passes
      drag.trail.push([e.timeStamp, e.clientX]);
      if (drag.trail.length > 8) drag.trail.shift();
      wake();
    });
    // how far a drag goes for one item: the gap between items, but on a narrow window (where the
    // next item sits off-screen) no more than ~40% of its width, so a thumb-sized swipe turns it
    function perItem() { return Math.min(geo.spacing, geo.w * 0.4); }
    const release = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const was = drag;
      drag = null;
      if (was.moved) {
        // a flick carries it on a little (at most a couple of items), then it clicks onto one
        const t = was.trail, end = t[t.length - 1], start = t.find(p => end[0] - p[0] <= 100) || end;
        const secs = (end[0] - start[0]) / 1000;
        const v = e.type === "pointerup" && secs > 0 && e.timeStamp - end[0] < 80 ? -(end[1] - start[1]) / secs / perItem() * RESIST : 0;
        stepTo(Math.round(was.raw + clamp(v * 0.2, -2.4, 2.4)));
        swallow = true;                         // the click after a drag doesn't pick an item
        dial.classList.remove("is-dragging");
      } else stepTo(Math.round(pos));
      wake();
    };
    addEventListener("pointerup", release, true);
    addEventListener("pointercancel", release, true);
    dial.addEventListener("lostpointercapture", e => { if (e.target === dial) release(e); });
    dial.addEventListener("click", e => {
      if (swallow) { swallow = false; e.stopPropagation(); return; }
      const li = e.target.closest(".dial-list > li");
      if (!li) return;
      let d = items.indexOf(li) - Math.round(pos);
      d -= n * Math.round(d / n);
      stepTo(Math.round(pos) + d);
    });
    dial.addEventListener("keydown", e => {
      const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];   // (up/down are the pager's)
      if (!d) return;
      e.preventDefault();
      turnTo(d);
    });
    // a sideways trackpad swipe (or shift + wheel) turns it one item per gesture
    let wheelSum = 0, wheelLock = 0, wheelReset = 0;
    dial.addEventListener("wheel", e => {
      const dx = e.deltaX || (e.shiftKey ? e.deltaY : 0);
      if (!dx || Math.abs(dx) < Math.abs(e.shiftKey ? 0 : e.deltaY)) return;   // up/down: the pager's
      e.preventDefault();
      const now = performance.now();
      if (now < wheelLock) { wheelLock = Math.max(wheelLock, now + 120); return; }
      wheelSum += dx;
      clearTimeout(wheelReset);
      wheelReset = setTimeout(() => { wheelSum = 0; }, 200);
      if (Math.abs(wheelSum) > 30) { turnTo(Math.sign(wheelSum)); wheelSum = 0; wheelLock = now + SETTINGS.dialStepMs; }
    }, { passive: false });
    dial.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") hover = true; });
    dial.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") { hover = false; } });
    // only keyboard focus holds it still (not the focus a click or drag leaves behind)
    dial.addEventListener("focus", () => {
      try { focus = dial.matches(":focus-visible"); } catch (err) { focus = true; }
      wake();
    });
    dial.addEventListener("blur", () => { focus = false; });
    addEventListener("pointermove", e => { if (focus && e.pointerType === "mouse" && !dial.contains(e.target)) focus = false; }, { passive: true });
    dial._dial = { wake };
    wake();
  }

  /* ---------- photo reel: glides on its own; drag it (mouse) or swipe it (finger) ----------
     It holds still while hovered, while a photo in it has keyboard focus, and while a photo
     is open in the viewer. Let go mid-swipe and it coasts, then eases back into its glide.
     A click or tap that doesn't move opens the photo as before. */
  function startReel(track) {
    if (track._reel) { track._reel.wake(); return; }
    const row = track.parentElement, reel = track.closest(".reel") || row;
    const win = track.closest(".sub-window") || (track.closest(".reel-layer") || {}).ownerWin || null;
    let offset = 0, v = 0, last = 0, raf = 0, hover = false, focus = false, drag = null, swallowClick = false;
    // opening burst: a push that rises fast, then fades into the normal glide
    const RISE = Math.max(0.05, SETTINGS.reelBurstMs / 7000);   // seconds to the burst's top speed
    let introAt = -1, introPeak = 0, enterTimer = 0;
    const DIR = 1;                      // which way it glides: 1 = to the left (the photos come in from the right), -1 = to the right
    let enterAt = -1, enterFrom = 0;    // the entrance: sliding in from the screen's right edge

    // At the window's sides (the popped-out reel only), photos get smaller, blockier and
    // greyer as they leave: from half of one being past the side until it's gone (and the
    // other way round as they come in).
    const edgeFx = !!track.closest(".reel-layer");
    const winBody = win && $(".win-body", win);
    let tiles = null, tilesKey = "", rowLeft = 0;
    function measureTiles(p) {
      tiles = [...track.children].map(el => { el._block = 0; return { el, x: el.offsetLeft, w: el.offsetWidth, h: el.offsetHeight, e: -1 }; });
      rowLeft = row.getBoundingClientRect().left;
      tilesKey = `${p}|${track.children.length}|${innerWidth}`;
    }
    function edges(shift, p, wl, wr) {
      if (!tiles || tilesKey !== `${p}|${track.children.length}|${innerWidth}`) measureTiles(p);
      const mid = (wl + wr) / 2;
      for (const t of tiles) {
        const cx = rowLeft + t.x + shift + t.w / 2;
        // from its middle crossing the window's side to its far edge reaching it
        const out = cx < mid ? (wl - cx) / (t.w / 2) : (cx - wr) / (t.w / 2);
        let e = clamp(out, 0, 1);
        e = e * e * (3 - 2 * e);                // smooth in and out
        if (Math.abs(e - t.e) < 0.004 && (e > 0 || t.e === 0) && !t.waiting) continue;
        t.e = e;
        if (e <= 0) {
          t.el.classList.remove("at-edge");
          t.el.style.removeProperty("--edge");
        } else {
          t.el.classList.add("at-edge");
          t.el.style.setProperty("--edge", e.toFixed(3));
        }
        t.waiting = !pixelate(t, e);           // its photo hadn't loaded yet: try again next frame
      }
    }
    // the blocks: a tiny copy of the photo, blown back up with hard pixel edges
    function pixelate(t, e) {
      let block = e < 0.06 ? 0 : Math.round(2 + Math.pow(e, 1.3) * 28);
      if (block) block -= block % 2;
      const cv = t.el._pix;
      if (!block) { if (cv) cv.classList.remove("is-on"); t.el._block = 0; return true; }
      if (block === t.el._block) return true;
      const img = $(":scope > img", t.el);
      if (!img) return true;                     // a placeholder box: nothing to pixelate
      if (!img.complete || !img.naturalWidth) return false;
      const c = cv || Object.assign(document.createElement("canvas"), { className: "ph-pix" });
      if (!cv) { c.setAttribute("aria-hidden", "true"); t.el.append(c); t.el._pix = c; }
      const cw = Math.max(2, Math.round(t.w / block)), ch = Math.max(2, Math.round(t.h / block));
      const nw = img.naturalWidth, nh = img.naturalHeight, k = Math.max(t.w / nw, t.h / nh);
      const sw = t.w / k, sh = t.h / k;          // the part of the photo its box shows (object-fit: cover)
      c.width = cw; c.height = ch;
      const g = c.getContext("2d");
      g.imageSmoothingEnabled = true;
      g.drawImage(img, (nw - sw) / 2, (nh - sh) / 2, sw, sh, 0, 0, cw, ch);
      c.classList.add("is-on");
      t.el._block = block;
      return true;
    }

    // one loop = the distance from the first photo to its copy (the row is doubled)
    const period = () => {
      const kids = track.children, half = kids.length / 2;
      return half >= 1 && kids[half] ? kids[half].offsetLeft - kids[0].offsetLeft : 0;
    };
    const loopSeconds = () => {
      const s = parseFloat(getComputedStyle(reel).getPropertyValue("--reel-time"));
      return s > 0 ? s : 240;
    };
    const awake = () => !win || win.classList.contains("is-open");

    function frame(now) {
      raf = 0;
      if (!track.isConnected || !awake()) { last = 0; return; }   // sleeps while its window is closed
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      const p = period();
      if (!drag && p > 0) {
        const still = focus || reduceMotion || (win && win.classList.contains("is-viewing"));
        const g = edgeFx && win && win._glide;   // photos page: the same speed as the scrolling text
        const glide = g && g.speed > 0 ? g.speed : p / loopSeconds();
        const target = still ? 0 : DIR * glide * (hover ? HOVER_SLOW : 1);   // pointing at it slows it right down
        v = target + (v - target) * Math.exp(-dt / (reduceMotion ? 0.12 : 0.35));   // coast, then ease into the glide
        if (Math.abs(v - target) < 2) v = target;                                      // ...and settle exactly
        let burst = 0;
        if (introAt >= 0 && now >= introAt) {
          const t = (now - introAt) / 1000;
          const speed = introPeak * (t / RISE) * Math.exp(1 - t / RISE);   // 0 -> peak at RISE -> fades out
          if (still) { v += speed; introAt = -1; }       // hovered/opened a photo: the push becomes a coast that eases off
          else if (t > RISE * 9) introAt = -1;
          else burst = speed;
        }
        offset += (v + burst) * dt;
      }
      if (p > 0) offset = ((offset % p) + p) % p;
      let enter = 0;
      if (enterAt >= 0) {
        const t = clamp((now - enterAt) / Math.max(1, SETTINGS.reelEnterMs), 0, 1);
        enter = enterFrom * (1 - ease.outCubic(t));
        if (t >= 1) enterAt = -1;
      }
      let wl = 0, wr = 0;
      if (edgeFx && p > 0 && winBody) { const r = winBody.getBoundingClientRect(); wl = r.left; wr = r.right; }
      track.style.transform = `translate3d(${(enter - offset).toFixed(2)}px, 0, 0)`;
      if (wr > wl) edges(enter - offset, p, wl, wr);
      raf = requestAnimationFrame(frame);
    }
    function wake() {
      if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
    }

    row.addEventListener("pointerdown", e => {
      if (drag || (e.pointerType === "mouse" && e.button !== 0)) return;
      swallowClick = false;
      v = 0;                                   // grabbing the reel stops it
      introAt = -1;
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, from: offset, moved: false, trail: [[e.timeStamp, e.clientX]] };
    });
    row.addEventListener("pointermove", e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.moved) {
        if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(dy)) return;   // not a sideways drag (yet)
        if (document.querySelector(".pager.is-dragging")) { drag = null; return; }   // it's turning the page
        drag.moved = true;
        try { row.setPointerCapture(e.pointerId); } catch (err) { /* fine without */ }
        row.classList.add("is-dragging");
      }
      offset = drag.from - dx;
      drag.trail.push([e.timeStamp, e.clientX]);
      if (drag.trail.length > 8) drag.trail.shift();
      wake();
    });
    const release = e => {
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.moved) {
        // the speed it was thrown at, over the last ~100ms (none if it was held still first)
        const t = drag.trail, end = t[t.length - 1];
        const start = t.find(pt => end[0] - pt[0] <= 100) || end;
        const secs = (end[0] - start[0]) / 1000;
        v = e.type === "pointerup" && secs > 0 && e.timeStamp - end[0] < 80 ? clamp(-(end[1] - start[1]) / secs, -5000, 5000) : 0;
        swallowClick = true;                   // the click that follows a drag doesn't open a photo
        row.classList.remove("is-dragging");
      }
      drag = null;
      wake();
    };
    addEventListener("pointerup", release, true);       // anywhere: a press that drifted off the reel still ends
    addEventListener("pointercancel", release, true);
    row.addEventListener("lostpointercapture", e => { if (e.target === row) release(e); });   // not a photo's own (touch)
    row.addEventListener("click", e => {
      if (swallowClick) { swallowClick = false; e.stopPropagation(); e.preventDefault(); }
    }, true);
    row.addEventListener("dragstart", e => e.preventDefault());   // no ghost-image drag of a photo
    const setHover = on => { hover = on; if (edgeFx && win) (win._glide = win._glide || {}).slow = on; };   // (the text slows with it)
    reel.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") setHover(true); });
    reel.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") setHover(false); });
    reel.addEventListener("focusin", e => {
      row.scrollLeft = 0;                      // focus may scroll the row itself; the reel moves instead
      // only keyboard focus holds the reel and brings a photo into view (not a click or a closed viewer)
      let keyboard = true;
      try { keyboard = e.target.matches(":focus-visible"); } catch (err) { /* older browser */ }
      focus = keyboard;
      const tile = keyboard && e.target.closest(".reel-track > .ph");
      if (!tile) return;
      const x = tile.offsetLeft - track.children[0].offsetLeft - offset, w = tile.offsetWidth, room = row.clientWidth;
      if (x < 0 || x + w > room) { offset += x - Math.max(0, (room - w) / 2); v = 0; wake(); }   // bring it into view
    });
    reel.addEventListener("focusout", e => { if (!reel.contains(e.relatedTarget)) focus = false; });
    // ...and a mouse moving around elsewhere lets it glide again (e.g. after closing a photo with Esc)
    addEventListener("pointermove", e => { if (focus && e.pointerType === "mouse" && !reel.contains(e.target)) focus = false; }, { passive: true });

    // each time its window opens: the photos pop in one by one while the reel launches,
    // then slows into its normal glide
    function intro() {
      if (reduceMotion) { wake(); return; }
      const distance = Math.max(260, row.clientWidth * 0.6);   // how far the burst carries it
      introPeak = DIR * distance / (RISE * Math.E);
      introAt = performance.now() + 140;
      v = 0;
      if (track.closest(".reel-layer")) { enterAt = performance.now(); enterFrom = DIR * row.clientWidth; }   // from past the edge it glides away from
      staggerTiles(offset, distance);          // (where they'll be once it's in, and where the launch carries it)
      reel.classList.remove("is-entering");
      void reel.offsetWidth;                   // restart the entrance animation
      reel.classList.add("is-entering");
      clearTimeout(enterTimer);
      enterTimer = setTimeout(() => reel.classList.remove("is-entering"), 140 + 14 * 65 + 800);
      wake();
    }

    // back on the first section: the photos in view pop in again (no launch)
    // the pop-in order: the photos in view, leading edge first (the side it glides toward)
    // Photos out of view (and out of the launch's reach) pop in straight away, off screen, so
    // one gliding in from the side is never held back as an empty gap.
    function staggerTiles(shift, ahead = 0) {
      const w = row.clientWidth, base = track.children[0] ? track.children[0].offsetLeft : 0;
      const lo = DIR < 0 ? -ahead : 0, hi = DIR > 0 ? w + ahead : w;
      let n = 0;
      [...track.children].map(el => [el, el.offsetLeft - base - shift, el.offsetWidth])
        .sort((a, b) => DIR < 0 ? b[1] - a[1] : a[1] - b[1])
        .forEach(([el, x, tw]) => el.style.setProperty("--i", x + tw > lo && x < hi ? Math.min(n++, 14) : 0));
    }
    function pop() {
      if (reduceMotion) return;
      staggerTiles(offset);
      reel.classList.remove("is-entering");
      void reel.offsetWidth;
      reel.classList.add("is-entering");
      clearTimeout(enterTimer);
      enterTimer = setTimeout(() => reel.classList.remove("is-entering"), 140 + 14 * 65 + 800);
    }

    track._reel = { wake, intro, pop };
    if (awake()) intro(); else wake();
  }

  function photoName(tile) {
    const img = $("img", tile);
    const src = img ? img.dataset.full || img.getAttribute("src") || "" : "";
    if (src) return decodeURIComponent(src.split("/").pop());
    const span = $("span", tile);
    return span ? span.textContent.trim() : "photo";
  }

  /* ---------- photo viewer: one photo, in a window shaped exactly like it ---------- */
  const viewer = (() => {
    let win = null, shade = null, body = null, title = null, winDrag = null;
    let item = null, open = false, owner = null, returnFocus = null, token = 0;

    function build() {
      shade = document.createElement("div");
      shade.className = "viewer-shade";
      document.body.append(shade);
      shade.addEventListener("click", requestCloseViewer);
      win = document.createElement("section");
      win.className = "window viewer-window";
      win.setAttribute("role", "dialog");
      win.setAttribute("aria-modal", "true");
      win.setAttribute("aria-labelledby", "viewer-title");
      win.innerHTML =
        `<div class="titlebar"><span class="title" id="viewer-title"></span>` +
        `<button class="close" type="button" aria-label="Close photo">${CLOSE_X}</button></div>` +
        `<div class="win-body viewer-body" tabindex="-1"></div>`;
      windowsRoot.append(win);
      body = $(".viewer-body", win);
      title = $(".title", win);
      $(".close", win).addEventListener("click", requestCloseViewer);
      trapTab(win, body);
      winDrag = makeDraggable(win);
    }

    function reelTiles() {
      const page = PAGES[current];
      const track = page && $(".reel-track", page.reelLayer || page.body);
      return track ? [...track.children].filter(t => !t.hasAttribute("aria-hidden")) : [];
    }

    // What to show, and its shape (width / height)
    function describe(tile) {
      const img = $("img", tile);
      const src = img ? img.dataset.full || img.getAttribute("src") : null;   // the full-size copy
      const info = src ? photoSizes[photoKey(src)] : null;
      const shape = tile.classList.contains("wide") ? "wide" : "tall";
      let ratio = shape === "wide" ? 3 / 2 : 3 / 4, natural = null;
      if (info) { ratio = info.w / info.h; natural = { w: info.w, h: info.h }; }
      else if (img && img.complete && img.naturalWidth) ratio = img.naturalWidth / img.naturalHeight;
      return { src, alt: img ? img.alt : "", name: photoName(tile), shape, ratio, natural, tile };
    }

    // Size the window so its inside is exactly the photo's shape, as big as fits on screen
    function fit() {
      if (!win || !item) return;
      win.style.width = "400px";
      win.style.height = "300px";
      const chromeW = win.offsetWidth - body.clientWidth;     // frame + borders
      const chromeH = win.offsetHeight - body.clientHeight;   // + title bar
      const phone = innerWidth < 640, short = innerHeight < 500;
      const maxW = (phone ? innerWidth - 24 : innerWidth * 0.86) - chromeW;
      const maxH = (short ? innerHeight - 20 : phone ? innerHeight - 90 : innerHeight * 0.86) - chromeH;
      let w = Math.min(maxW, maxH * item.ratio);
      if (item.natural) w = Math.min(w, item.natural.w);     // never blow a photo up past its real size
      w = Math.max(80, Math.floor(w));
      const h = Math.max(60, Math.round(w / item.ratio));
      win.style.width = w + chromeW + "px";
      win.style.height = h + chromeH + "px";
    }

    function show() {
      const it = item, my = ++token;
      title.textContent = `${it.alt || it.name} – Photo Viewer`;
      body.classList.remove("is-loading");
      if (it.src) {
        const img = new Image();
        img.className = "viewer-img";
        img.alt = it.alt || it.name;
        img.decoding = "async";
        body.classList.add("is-loading");
        img.onload = () => {
          if (my !== token) return;
          body.classList.remove("is-loading");
          img.classList.add("is-loaded");
          // shape wasn't known up front (photo not made with the optimizer): re-fit to the real one
          const r = img.naturalWidth / img.naturalHeight;
          if (!it.natural && Math.abs(r - it.ratio) / it.ratio > 0.01) { it.ratio = r; it.natural = { w: img.naturalWidth, h: img.naturalHeight }; fit(); }
        };
        img.onerror = () => { if (my === token) { body.classList.remove("is-loading"); body.textContent = "Couldn’t load this photo."; } };
        img.src = it.src;
        body.replaceChildren(img);
      } else {
        const ph = document.createElement("div");
        ph.className = "ph viewer-ph";
        ph.setAttribute("role", "img");
        ph.setAttribute("aria-label", `Placeholder for ${it.name}`);
        const span = document.createElement("span");
        span.textContent = it.name;
        ph.append(span);
        body.replaceChildren(ph);
      }
      fit();
    }

    // set: "reel" (the photos page reel) or "pops" (about me's pop-up photos that are up)
    function openViewer(i, push, set = "reel") {
      if (open || !current) return;
      const page = PAGES[current];
      const tiles = set === "pops" ? (page.pops ? page.pops.tiles() : []) : reelTiles();
      if (!tiles.length) return;
      if (!win) build();
      // the viewer wears the photos page's title-bar icon
      const oldIcon = $(".title-icon", win);
      if (oldIcon) oldIcon.remove();
      if (ICONS[current]) title.insertAdjacentHTML("beforebegin", ICONS[current]);
      const index = clamp(i | 0, 0, tiles.length - 1);
      item = describe(tiles[index]);
      owner = PAGES[current].win;
      returnFocus = document.activeElement;
      show();
      owner.inert = true;
      owner.classList.add("is-viewing");
      win.classList.add("is-open");
      shade.classList.add("is-on");
      open = true;
      if (push) history.pushState({ page: current, viewer: index, set }, "", location.href);
      requestAnimationFrame(() => { if (open) body.focus({ preventScroll: true }); });
    }

    function closeViewer() {
      if (!open) return;
      open = false;
      if (winDrag) winDrag.letGo();
      win.classList.remove("is-open");
      shade.classList.remove("is-on");
      if (owner) { owner.inert = false; owner.classList.remove("is-viewing"); }
      const target = item && item.tile && item.tile.isConnected ? item.tile.closest(".pop") || item.tile : returnFocus;
      if (target && target.focus) target.focus({ preventScroll: true });
    }

    return { open: openViewer, close: closeViewer, fit: () => { if (open) fit(); }, get isOpen() { return open; } };
  })();

  function requestCloseViewer() {
    if (!viewer.isOpen || backPending) return;
    if (history.state && history.state.viewer != null) {
      backPending = true;
      history.back();
      setTimeout(() => {           // safety net if popstate never arrives
        if (backPending) { backPending = false; viewer.close(); }
      }, 700);
    } else {
      viewer.close();
    }
  }

  function updateBodySize(page) {
    if (!page.body) return;
    page.win.style.setProperty("--body-h", page.body.clientHeight + "px");
    fitReel(page);
  }

  // Photos page, first section: the logo big and centered at the top, the reel's photos below it
  // filling the rest of the window, down to a small margin at the bottom. The reel's slot keeps its
  // room while the reel floats above the window.
  function fitReel(page) {
    const body = page.body;
    const reel = page.reelLayer ? $(".reel", page.reelLayer) : $(".reel", body);
    if (!reel) return;
    const logoRoom = fitLogo(page);
    const holders = [page.win, page.reelLayer].filter(Boolean);
    holders.forEach(h => h.style.removeProperty("--reel-h"));
    const tile = $(".reel-track > .ph", reel);
    if (!tile || !tile.offsetHeight) return;
    const extra = reel.offsetHeight - tile.offsetHeight;   // the reel's own padding
    // the reel fills what's left under the logo, less a margin at the bottom like the one above the
    // logo (on a tall, narrow screen, no taller than about the width: so photos aren't cropped thin)
    const bottom = Math.round(clamp(body.clientHeight * 0.028, 8, 22));
    const tallest = Math.max(body.clientWidth * 1.45, 260);
    // (the ticker line, if any, sits between the logo and the reel: its room comes out of the reel's)
    const ticker = $(".hero-ticker", body);
    if (ticker) {
      ticker.style.setProperty("--ticker-size", Math.round(clamp(body.clientHeight * 0.035, 16, 28)) + "px");
      const text = ticker.firstElementChild;   // the same speed on any screen: about 70px a second, all the way across
      if (text) ticker.style.setProperty("--ticker-time", ((ticker.clientWidth + text.offsetWidth) / 70).toFixed(2) + "s");
    }
    const tickerRoom = ticker ? ticker.offsetHeight + (parseFloat(getComputedStyle(ticker).marginBottom) || 0) : 0;
    const h = Math.max(100, Math.floor(Math.min(body.clientHeight - logoRoom - bottom - tickerRoom, tallest) - extra));
    holders.forEach(el => el.style.setProperty("--reel-h", h + "px"));
    if (page.reelLayer) page.reelLayer.style.setProperty("--reel-max-w", Math.max(160, body.clientWidth - 40) + "px");   // no photo wider than the window
    if (page.reelSlot) page.reelSlot.style.setProperty("--slot-h", h + extra + "px");
  }
  // Photos page, first section: the logo big and centered at the top (it fades away as you
  // slide to the other sections: followLayers), with your email and phone on its left and the icons on its right.
  // The email and phone, then the icons, go in rows under the logo if they don't fit beside it (phones). Returns the room taken at the top of the first section.
  function fitLogo(page) {
    const ov = page.overlay, inner = $(".hero-inner", page.body);
    if (!ov || !page.reelSlot || !inner) return 0;
    const H = page.body.clientHeight, W = page.body.clientWidth;
    const big = Math.round(clamp(Math.min(H * 0.17, W * 0.3), 44, 140));
    const small = Math.round(clamp(innerHeight * 0.06, 30, 48));
    const pad = Math.round(clamp(H * 0.028, 8, 22));
    const img = $(".overlay-logo img", ov);
    const ratio = img && (img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : (+img.getAttribute("width") || 0) / (+img.getAttribute("height") || 1));
    const logoW = Math.round(ratio ? big * ratio : big * 2);
    for (const el of [ov, inner]) {
      el.style.setProperty("--logo-h", big + "px");
      el.style.setProperty("--logo-w", logoW + "px");
      el.style.setProperty("--logo-top", pad + "px");
    }
    ov.style.setProperty("--logo-small", (small / big).toFixed(4));
    ov.classList.add("has-home-logo");
    page.win.style.setProperty("--head-h", (12 + small) + "px");   // (the other sections start below the small logo)
    const side = (W - logoW) / 2 - clamp(W * 0.03, 12, 40) - 10;   // the room on each side of the logo
    const contact = $(".hero-contact", inner);
    let below = 0;
    if (contact) {
      contact.classList.remove("is-below");
      let fs = Math.round(clamp(big * 0.24, 16, 30));
      contact.style.setProperty("--contact-size", fs + "px");
      while (fs > 15 && contact.offsetWidth > side) contact.style.setProperty("--contact-size", --fs + "px");
      if (contact.offsetWidth > side) {
        contact.classList.add("is-below");
        contact.style.setProperty("--contact-size", "16px");
        below = contact.offsetHeight + 8;
      }
    }
    const icons = $(".hero-icons", inner);
    if (icons) {
      let size = Math.round(clamp(big * 0.3, 26, 42));
      icons.style.setProperty("--icon", size + "px");
      icons.classList.remove("is-below");
      icons.style.removeProperty("--below-top");
      const dotsW = page.overlay && $(".pager-dots", page.overlay) ? 36 : 0;   // (the dots are on that side too)
      while (size > 22 && icons.offsetWidth > side - dotsW) icons.style.setProperty("--icon", --size + "px");
      if (icons.offsetWidth > side - dotsW) {   // no room beside the logo (phones): a row under it
        icons.classList.add("is-below");
        icons.style.setProperty("--icon", "24px");
        icons.style.setProperty("--below-top", pad + big + 8 + below + "px");
        below += icons.offsetHeight + 8;
      }
    }
    const room = big + pad * 2 + below;
    inner.style.setProperty("--logo-room", room + "px");
    return room;
  }
  /* ---------- text around a window (a page's border_text) ----------
     Repeated all the way around the outside of the window, in the space between it and the edge of
     the screen, letters facing the window, gliding clockwise: one continuous line of SVG text on a
     rounded rectangle, bending smoothly round the corners. The gap between repeats is stretched a
     touch so a whole number of them goes around exactly (no seam), and the path goes round twice so
     the text crossing the start carries on. Arrows (-> in the text) are drawn shapes riding the
     same path. Per frame: one startOffset, and a transform per arrow. */
  const HOVER_SLOW = 0.15;                     // photos page: the reel and its text slow to this while the reel is pointed at
  const ARROW_SVG = '<svg class="px-arrow" viewBox="0 0 9 7" aria-hidden="true" focusable="false"><path d="M5 0h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1v-3h-5v-1h5z"/></svg>';
  const ARROW_PATH = "M5 0h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1v-3h-5v-1h5z";
  const SVGNS = "http://www.w3.org/2000/svg";
  let ringIds = 0;
  function startRing(page) {
    const src = $(".ring-text", page.body), win = page.win;
    if (!src || page.ring) return;
    const unit = $(".ring-unit", src);
    for (const sr of $$(".sr-only", unit)) sr.remove();
    const arrows = src.hasAttribute("data-arrows");
    // the text between its arrows: "frame -> feeling" = ["frame ", " feeling"]
    const segs = [""];
    for (const n of unit.childNodes) {
      if (n.nodeType === 3) segs[segs.length - 1] += n.textContent;
      else if (n.matches && n.matches("svg")) segs.push("");
      else segs[segs.length - 1] += n.textContent;
    }
    src.remove();
    const id = "ring-path-" + (++ringIds);
    // its own layer beside the window (not in it: it doesn't scale open with the window, it
    // fades in round it instead)
    const ring = document.createElement("div");
    ring.className = "win-ring is-hidden";
    ring.setAttribute("aria-hidden", "true");
    ring.dataset.ringFor = win.dataset.window || "";
    if (win.classList.contains("has-full-reel")) ring.classList.add("is-shots");
    ring.innerHTML = `<div class="ring-m"></div><svg class="ring-svg"><path id="${id}" fill="none"/>` +
      `<text class="ring-line" xml:space="preserve"></text><g class="ring-arrows"></g></svg>`;
    windowsRoot.append(ring);
    win.classList.add("has-ring");
    const svg = $("svg", ring), path = $("path", ring), text = $("text", ring), arrowBox = $(".ring-arrows", ring);
    const mEl = $(".ring-m", ring);
    let P = 0, L = 0, offset = 0, v = 0, last = 0, raf = 0, startAt = 0, key = "", pos = "";
    let arrowAt = [], arrowEls = [], textAt = [], textEls = [], aw = 0, band = 0, geo = null, lift = 0;
    function measure(str) {                     // a run of text's length, in the ring's font
      const t = document.createElementNS(SVGNS, "text");
      t.setAttribute("class", "ring-line");
      t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
      t.textContent = str;
      svg.append(t);
      const w = t.getComputedTextLength();
      t.remove();
      return w;
    }
    function layout() {
      const M = mEl.offsetHeight, W = win.offsetWidth + 2 * M, H = win.offsetHeight + 2 * M;
      if (!M || !win.offsetWidth || !win.offsetHeight) return;
      const font = parseFloat(getComputedStyle(text).fontSize) || 32;
      const k = `${M}|${W}|${H}|${font}`;
      if (k === key) return;
      key = k;
      svg.setAttribute("width", W);
      svg.setAttribute("height", H);
      // the letters' baseline: just inside the middle of the band, so the letters sit centered in it
      // (every browser puts text on its baseline; not all can center it), with round corners
      // (round enough that the letters don't crowd)
      lift = font * 0.3;
      const x0 = M / 2 + lift, y0 = M / 2 + lift, x1 = W - M / 2 - lift, y1 = H - M / 2 - lift;
      const R = Math.min(Math.max(M * 0.9, font), (x1 - x0) / 2, (y1 - y0) / 2);
      const lap = `H${x1 - R}A${R} ${R} 0 0 1 ${x1} ${y0 + R}V${y1 - R}A${R} ${R} 0 0 1 ${x1 - R} ${y1}` +
        `H${x0 + R}A${R} ${R} 0 0 1 ${x0} ${y1 - R}V${y0 + R}A${R} ${R} 0 0 1 ${x0 + R} ${y0}`;
      path.setAttribute("d", `M${x0 + R} ${y0}` + lap + lap);   // (twice round)
      L = 2 * (x1 - x0 - 2 * R) + 2 * (y1 - y0 - 2 * R) + 2 * Math.PI * R;
      geo = { x0, y0, x1, y1, R, a: x1 - x0 - 2 * R, b: y1 - y0 - 2 * R, q: Math.PI * R / 2 };
      band = M;
      // one repeat: the pieces of text, an arrow between each, then the gap (with an arrow)
      aw = font * 0.5 * 9 / 7;
      const segW = segs.map(measure);
      const u = segW.reduce((x, y) => x + y, 0) + aw * (segs.length - 1);
      const s0 = arrows ? aw + font * 0.6 : font * 0.45;
      let n = Math.max(1, Math.round(L / (u + s0)));
      if (L / n - u < s0 * 0.45) n = Math.max(1, Math.floor(L / (u + s0)));   // (never squeeze the gap much)
      P = L / n;
      const gap = P - u;
      // all the repeats, end to end: where along the line each piece of text and each arrow goes
      // (each piece is placed on its own: browsers differ on spacing text out along a path)
      text.replaceChildren();
      arrowAt = []; textAt = []; textEls = [];
      let at = 0;
      for (let r = 0; r < n; r++) {
        segs.forEach((sg, j) => {
          if (j > 0) { arrowAt.push(at + aw / 2); at += aw; }
          const tpEl = document.createElementNS(SVGNS, "textPath");
          tpEl.setAttribute("href", "#" + id);
          tpEl.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", "#" + id);   // (older Safari)
          tpEl.textContent = sg;
          text.append(tpEl);
          textEls.push(tpEl);
          textAt.push(at);
          at += segW[j];
        });
        if (arrows) arrowAt.push(at + gap / 2);
        at += gap;
      }
      arrowBox.replaceChildren();
      arrowEls = arrowAt.map(() => {
        const a = document.createElementNS(SVGNS, "path");
        a.setAttribute("d", ARROW_PATH);
        a.setAttribute("class", "ring-arrow");
        arrowBox.append(a);
        return a;
      });
      offset %= P;
      draw();
    }
    // a point on the path, d along it, and which way it's heading there (degrees). The same
    // shape as the path, worked out directly (the browser's getPointAtLength is slow)
    function pointAt(d) {
      const { x0, y0, x1, y1, R, a, b, q } = geo;
      d = ((d % L) + L) % L;
      const arc = (cx, cy, from, t) => {        // a quarter turn, clockwise, from the angle `from`
        const ang = from + (t / q) * 90, rad = ang * Math.PI / 180;
        return [cx + R * Math.cos(rad), cy + R * Math.sin(rad), ang + 90];
      };
      if (d < a) return [x0 + R + d, y0, 0];
      if ((d -= a) < q) return arc(x1 - R, y0 + R, -90, d);
      if ((d -= q) < b) return [x1, y0 + R + d, 90];
      if ((d -= b) < q) return arc(x1 - R, y1 - R, 0, d);
      if ((d -= q) < a) return [x1 - R - d, y1, 180];
      if ((d -= a) < q) return arc(x0 + R, y1 - R, 90, d);
      if ((d -= q) < b) return [x0, y1 - R - d, 270];
      return arc(x0 + R, y0 + R, 180, d - b);
    }
    function draw() {
      if (!P || !geo) return;
      for (let i = 0; i < textEls.length; i++) textEls[i].setAttribute("startOffset", (textAt[i] + offset).toFixed(2));
      const sc = (aw / 9).toFixed(4);
      for (let i = 0; i < arrowEls.length; i++) {
        const [x, y, ang] = pointAt(arrowAt[i] + offset);
        arrowEls[i].setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${ang.toFixed(2)}) translate(0 ${(-lift).toFixed(2)}) scale(${sc}) translate(-4.5 -3.5)`);
      }
    }
    const speed = () => Math.max(18, band * 0.75);   // px per second; the photos reel glides at this speed too
    // round the window where it rests (its center, plus any drag), whatever its scale as it opens
    function place() {
      const r = win.getBoundingClientRect(), M = band || mEl.offsetHeight;
      const x = Math.round(r.left + r.width / 2 - win.offsetWidth / 2 - M), y = Math.round(r.top + r.height / 2 - win.offsetHeight / 2 - M);
      const k = x + "," + y;
      if (k !== pos) { pos = k; ring.style.left = x + "px"; ring.style.top = y + "px"; }
    }
    function frame(now) {
      raf = 0;
      if (!win.isConnected || !win.classList.contains("is-open")) {
        last = 0;
        ring.classList.add("is-hidden");
        ring.classList.remove("is-entering");
        return;
      }
      place();
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      const g = win._glide = win._glide || {};
      g.speed = speed();
      const cruise = reduceMotion ? 0 : g.speed;
      const target = now < startAt ? 0 : cruise * (g.slow ? HOVER_SLOW : 1);
      v = target + (v - target) * Math.exp(-dt / 0.35);   // eases into its glide (and slows with the reel)
      const was = offset;
      offset = P ? (offset + v * dt) % P : 0;
      if (offset !== was) draw();
      raf = requestAnimationFrame(frame);
    }
    const wake = () => { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } };
    function intro() {                          // the window opening: it fades in all at once, starting still, and eases into its glide
      layout();
      place();
      v = 0;
      startAt = performance.now() + 140;
      ring.classList.remove("is-hidden", "is-entering");
      if (!reduceMotion) {
        void ring.offsetWidth;                  // (restart the fade-in)
        ring.classList.add("is-entering");
      }
      wake();
    }
    page.ring = { intro, wake, layout };
    layout();
    if (window.ResizeObserver) new ResizeObserver(() => layout()).observe(win);
    else addEventListener("resize", layout);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { key = ""; layout(); });
    if (win.classList.contains("is-open")) intro();
  }

  /* ---------- the inquiry form (photos page) ----------
     An XP-style dialog over the page: the ? icon by the logo, "book a shoot…" with the prices, or
     a /shots/#inquire link opens it (a modal <dialog>: the page behind can't be used meanwhile).
     It's moved to the document's end so its clicks, drags and keys never reach the page's pager. */
  let inquiryDialog = null;
  function initInquiryDialog(dlg) {
    if (dlg._inquiry || typeof dlg.showModal !== "function") return;
    dlg._inquiry = true;
    if (inquiryDialog && inquiryDialog !== dlg) inquiryDialog.remove();
    inquiryDialog = dlg;
    document.body.appendChild(dlg);
    for (const type of ["pointerdown", "wheel", "touchstart"])
      dlg.addEventListener(type, e => e.stopPropagation(), { passive: true });
    dlg.addEventListener("keydown", e => {
      e.stopPropagation();                      // Esc closes the dialog, not the page behind it
      if (e.key === "Escape") { e.preventDefault(); closeInquiry(); }
    });
    dlg.addEventListener("cancel", e => { e.preventDefault(); closeInquiry(); });
    dlg.addEventListener("click", e => {
      if (e.target.closest("[data-close-inquiry]")) { e.preventDefault(); closeInquiry(); }
      else if (e.target === dlg) {              // a click on the dimmed page around it
        const r = dlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeInquiry();
      }
    });
  }
  // shoot: a kind of shoot to pick in the form ("book a shoot…" in the prices: the one on the dial)
  function openInquiry(shoot = "") {
    const dlg = inquiryDialog;
    if (!dlg || dlg.open) return !!dlg;
    const form = $(".inquiry-form", dlg), thanks = $(".inquiry-thanks", dlg), oops = $(".inquiry-error", dlg);
    if (form && thanks && !thanks.hidden) { thanks.hidden = true; form.hidden = false; }   // sent before: a fresh form
    if (oops) oops.hidden = true;
    const pick = form && form.elements.shoot;
    if (pick && shoot && [...pick.options].some(o => o.value === shoot)) pick.value = shoot;
    dlg._back = document.activeElement;
    dlg.showModal();
    const first = $("input:not([type=hidden]):not([tabindex='-1'])", dlg);
    if (first && matchMedia("(hover: hover)").matches) first.focus({ preventScroll: true });   // (no keyboard popping up on phones)
    else $(".inq-body", dlg).scrollTop = 0;
    return true;
  }
  function closeInquiry() {
    const dlg = inquiryDialog;
    if (!dlg || !dlg.open) return;
    dlg.close();
    const back = dlg._back;
    if (back && back.isConnected) back.focus({ preventScroll: true });
  }
  function initInquiry(form) {
    if (form._inquiry) return;
    form._inquiry = true;
    const box = form.parentElement, thanks = $(".inquiry-thanks", box), oops = $(".inquiry-error", box);
    const send = $('button[type="submit"]', form), status = $(".inquiry-status", form);
    form.addEventListener("submit", async e => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      send.disabled = true;
      status.textContent = "sending…";
      if (oops) oops.hidden = true;
      try {
        const res = await fetch(form.getAttribute("action") || "/", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(new FormData(form)).toString(),
        });
        if (!res.ok) throw new Error(res.status);
        form.hidden = true;
        thanks.hidden = false;
        ($("button", thanks) || thanks).focus({ preventScroll: true });
        form.reset();
      } catch (err) {
        status.textContent = "";
        if (oops) oops.hidden = false;
      } finally {
        send.disabled = false;
        if (!form.hidden) status.textContent = "";
      }
    });
  }
  // the ? icon by the logo, the bookings ticker and "book a shoot…" open the inquiry dialog;
  // "book a shoot…" in the prices fills in the kind of shoot on the dial
  document.addEventListener("click", e => {
    const a = e.target.closest && e.target.closest("[data-open-inquiry]");
    if (!a) return;
    const stage = a.closest(".shoot-stage");
    if (openInquiry(stage && stage._prices ? stage._prices.kindName : "")) e.preventDefault();
  });

  /* ---------- photos page: one full-window section at a time ----------
     The sections slide past like pages: the wheel, a drag (mouse or finger, with some
     following it), the keyboard or the dots move one section; let go between two and it snaps
     to the nearer one. A section taller than the window scrolls inside itself first. */
  function initPager(pager, body, page) {
    if (pager._pager) return;
    const sections = $$(":scope > .snap-section", pager);
    const dots = $$(".pager-dot", body);
    if (!sections.length) return;
    pager.classList.add("is-paged");
    body.classList.add("has-pager");
    for (const sec of sections) {
      const box = $(".intro-text", sec);
      if (box) { sec._decode = createDecoder(box); sec._decode.hide(); continue; }
      // reviews: their plain text (not headings or names) decodes too
      const roots = $$(DECODE_TEXT, sec);
      // (each review types out line by line, the cards side by side, in about 1.6s)
      if (roots.length) { sec._decode = createDecoder(sec, 1600, 300, { roots, lineByLine: r => r.closest(".review-card") || r }); sec._decode.hide(); }
    }
    let index = 0, y = 0, anim = null, raf = 0, drag = null, wheelSum = 0, wheelLock = 0, wheelReset = 0, fling = null;
    const H = () => body.clientHeight || 1;
    const RESIST = 1;                          // a drag moves the sections this much of the way (1 = with the finger)
    const apply = () => { pager.style.transform = `translate3d(0, ${(-y).toFixed(2)}px, 0)`; };
    // a slight vertical motion blur while the sections slide (more when skipping several)
    const blur = motionBlur([pager, page && page.reelLayer]);
    let typeDelay = 0;
    function setIndex(i) {
      const changed = i !== index;
      index = i;
      sections.forEach((sec, k) => sec.classList.toggle("is-current", k === i));
      dots.forEach((d, k) => d.setAttribute("aria-current", String(k === i)));
      for (const d of $$(".dial", sections[i])) if (d._dial) d._dial.wake();
      if (page && page.pops) page.pops.section(sections[i]);   // about me: its photos pop up (elsewhere: away)
      sections.forEach((sec, k) => {              // the about blurb types itself out (elsewhere: un-types)
        if (!sec._decode) return;
        if (k === i) { if (changed || !sec._typed) sec._decode.in(typeDelay); sec._typed = true; }
        else if (sec._typed) { sec._decode.out(); sec._typed = false; }
      });
      return changed;
    }
    function arrive(sec) {                     // the new section's content comes in (style.css: is-arriving)
      if (page && page.reelLayer && page.reelSlot && sec.contains(page.reelSlot))
        for (const t of $$(".reel-track", page.reelLayer)) if (t._reel) t._reel.pop();
      sec.classList.remove("is-arriving");
      void sec.offsetWidth;
      sec.classList.add("is-arriving");
      clearTimeout(sec._arriveTimer);
      sec._arriveTimer = setTimeout(() => sec.classList.remove("is-arriving"), cssMs("--section-rise", 700) + 400);
    }
    function goTo(i, opts = {}) {
      i = clamp(i, 0, sections.length - 1);
      // a section a drag has already pulled into view just slides the rest of the way: its
      // content is on screen, so restarting its entrance would make it jump and blink
      const inView = Math.abs(y - i * H()) < H() * 0.97;
      const dur = reduceMotion || opts.instant ? 0 : SETTINGS.sectionMs * (opts.snapBack ? 0.55 : 1);
      typeDelay = dur * 0.55;                   // about me starts typing as it settles into place
      if (setIndex(i) && !opts.instant && !inView) arrive(sections[i]);
      typeDelay = 0;
      const n = Math.abs(i * H() - y) / H();    // how many sections it moves (a fraction after a drag)
      anim = { from: y, to: i * H(), start: performance.now(), dur, ease: opts.snapBack ? ease.outCubic : ease.inOutCubic,
               blur: opts.snapBack ? 0 : Math.min(SETTINGS.sectionBlur * 2.6, SETTINGS.sectionBlur * Math.pow(n, 0.75)) };
      if (!raf) raf = requestAnimationFrame(tick);
    }
    function tick(now) {
      raf = 0;
      if (anim) {
        const t = anim.dur ? clamp((now - anim.start) / anim.dur, 0, 1) : 1;
        y = anim.from + (anim.to - anim.from) * anim.ease(t);
        // blur follows the speed: none at the start and end, the most halfway (the curve's slope there is 3)
        const speed = anim.ease === ease.inOutCubic ? (t < 0.5 ? 12 * t * t : 3 * Math.pow(2 - 2 * t, 2)) / 3 : 0;
        blur(anim.blur * speed);
        if (t >= 1) { y = anim.to; anim = null; blur(0); }
      }
      if (fling) {                              // a tall section coasting after a flick
        const sec = sections[index], dt = Math.min(0.05, (now - fling.last) / 1000);
        fling.last = now;
        sec.scrollTop += fling.v * dt;
        fling.v *= Math.exp(-dt / 0.32);
        if (Math.abs(fling.v) < 20) fling = null;
      }
      apply();
      if (anim || fling) raf = requestAnimationFrame(tick);
    }
    const scrollable = (sec, dir) => sec.scrollHeight > sec.clientHeight + 1 &&
      (dir > 0 ? sec.scrollTop + sec.clientHeight < sec.scrollHeight - 1 : sec.scrollTop > 0);

    // wheel / trackpad: one section per gesture (a tall section scrolls itself first)
    function onWheel(e) {
      if (viewer.isOpen) return;
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? H() : 1);
      if (!dy || Math.abs(e.deltaX) > Math.abs(dy)) return;
      const sec = sections[index];
      if (!e.target.closest(".reel-layer") && sec.contains(e.target) && scrollable(sec, dy)) return;   // native scroll
      e.preventDefault();
      const now = performance.now();
      if (now < wheelLock) { wheelLock = Math.max(wheelLock, now + 160); return; }   // let a gesture's tail die down
      wheelSum += dy;
      clearTimeout(wheelReset);
      wheelReset = setTimeout(() => { wheelSum = 0; }, 220);
      if (Math.abs(wheelSum) > 8) {        // (a light nudge is enough)
        const to = clamp(index + Math.sign(wheelSum), 0, sections.length - 1);
        wheelSum = 0;
        if (to !== index) { goTo(to); wheelLock = now + SETTINGS.sectionMs * 0.6; }
      }
    }
    body.addEventListener("wheel", onWheel, { passive: false });
    for (const l of [page && page.reelLayer, page && page.pops && page.pops.layer]) if (l) l.addEventListener("wheel", onWheel, { passive: false });

    // drag (mouse or finger): follows with resistance, snaps on release. A press on the
    // popped-out reel or the dial counts too: sideways it drags the reel or turns the dial,
    // up/down it turns the page.
    let swallowClick = false;
    const onDown = e => {
      if (drag || (e.pointerType === "mouse" && e.button !== 0)) return;
      swallowClick = false;
      if (e.target.closest("input, textarea, select, label, .pager-dots")) return;
      if (e.pointerType === "mouse" && e.target.closest("a, button") && !e.target.closest(".reel")) return;   // mouse: links stay links
      fling = null;
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, last: e.clientY, moved: false, from: y, trail: [[e.timeStamp, e.clientY]] };
    };
    const onMove = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = e.clientY - drag.y0, dx = e.clientX - drag.x0;
      if (!drag.moved) {
        // the first pixels of an up/down drag: no text selection starts (a sideways drag still selects)
        if (!drag.vertical && Math.abs(dy) >= 2 && Math.abs(dy) >= Math.abs(dx)) {
          drag.vertical = true;
          html.classList.add("is-paging");
          const s0 = window.getSelection && getSelection();
          if (s0 && !s0.isCollapsed) s0.removeAllRanges();
        }
        // a finger wobbles a little on a tap: it only turns the page past that (a mouse sooner)
        if (Math.abs(dy) < (e.pointerType === "mouse" ? 8 : 12) || Math.abs(dy) < Math.abs(dx)) return;
        const notMine = () => { drag = null; html.classList.remove("is-paging"); };
        if (page && page.reelLayer && page.reelLayer.querySelector(".reel-row.is-dragging")) { notMine(); return; }   // it's dragging the reel
        if (pager.querySelector(".dial.is-dragging")) { notMine(); return; }   // ...or turning the dial
        drag.moved = true;
        anim = null;
        blur(0);
        drag.from = y;
        try { pager.setPointerCapture(e.pointerId); } catch (err) { /* fine without */ }
        pager.classList.add("is-dragging");
        html.classList.add("is-paging");       // a drag that turns the page doesn't select text (style.css)
      }
      // some browsers (Firefox) carry on a text selection the press started: drop it while paging
      const s = window.getSelection && getSelection();
      if (s && !s.isCollapsed) s.removeAllRanges();
      let step = e.clientY - drag.last;        // this move, in screen pixels (down = positive)
      drag.last = e.clientY;
      const sec = sections[index];
      // a tall section scrolls itself first, then the pager takes over
      if (Math.abs(y - index * H()) < 0.5 && scrollable(sec, -step)) {
        const before = sec.scrollTop;
        sec.scrollTop -= step;
        step += sec.scrollTop - before;        // whatever the section couldn't take
        drag.from = y + step * RESIST;         // keep the pager where it is
        drag.inner = true;
      }
      const edge = (index === 0 && step > 0 && y <= 0) || (index === sections.length - 1 && step < 0 && y >= index * H());
      y -= step * (edge ? RESIST * 0.4 : RESIST);
      drag.trail.push([e.timeStamp, e.clientY]);
      if (drag.trail.length > 8) drag.trail.shift();
      apply();
    };
    for (const el of [pager, page && page.reelLayer, page && page.pops && page.pops.layer].filter(Boolean)) {
      el.addEventListener("pointerdown", onDown);
      el.addEventListener("pointermove", onMove);
      // the click that ends a drag doesn't follow a link or open a photo
      el.addEventListener("click", e => { if (swallowClick) { swallowClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
    }
    const release = e => {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      const was = drag;
      drag = null;
      pager.classList.remove("is-dragging");
      html.classList.remove("is-paging");
      if (!was.moved) return;
      swallowClick = true;
      const t = was.trail, end = t[t.length - 1], start = t.find(p => end[0] - p[0] <= 100) || end;
      const secs = (end[0] - start[0]) / 1000;
      const v = e && e.type === "pointerup" && secs > 0 && e.timeStamp - end[0] < 80 ? (end[1] - start[1]) / secs : 0;   // px/s, down = positive
      const off = y - index * H();
      if (Math.abs(off) < 1 && was.inner && Math.abs(v) > 200) { fling = { v: -v, last: performance.now() }; if (!raf) raf = requestAnimationFrame(tick); return; }
      let to = index;
      if (off > H() * 0.07 || v < -280) to = index + 1;          // a short drag or a light flick is enough
      else if (off < -H() * 0.07 || v > 280) to = index - 1;
      to = clamp(to, 0, sections.length - 1);
      goTo(to, { snapBack: to === index });
    };
    addEventListener("pointerup", release, true);
    addEventListener("pointercancel", release, true);
    // while a drag turns the page, a browser that tries to start a text selection is told no
    document.addEventListener("selectstart", e => { if (drag && (drag.moved || drag.vertical)) e.preventDefault(); });
    pager.addEventListener("lostpointercapture", e => { if (e.target === pager) release(e); });

    // keyboard: up/down (and Page Up/Down, Space, Home/End) turn the page, wherever the focus is
    // while the window is open: inside it, or nowhere in particular (after clicking the page)
    const onKey = e => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || viewer.isOpen) return;
      if (e.target.closest("input, textarea, select, form, .dial")) return;
      const sec = sections[index];
      const dir = { PageDown: 1, ArrowDown: 1, " ": e.shiftKey ? -1 : 1, PageUp: -1, ArrowUp: -1 }[e.key];
      if (dir) {
        if (scrollable(sec, dir)) { sec.scrollBy({ top: dir * sec.clientHeight * 0.8, behavior: reduceMotion ? "auto" : "smooth" }); e.preventDefault(); return; }
        e.preventDefault();
        goTo(index + dir);
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        goTo(e.key === "Home" ? 0 : sections.length - 1);
      }
    };
    body.addEventListener("keydown", onKey);
    document.addEventListener("keydown", e => {
      if (body.contains(e.target) || !page || !page.win.classList.contains("is-open")) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t && (t.closest("input, textarea, select, [contenteditable]") || t.isContentEditable)) return;   // typing
      if (t && e.key === " " && t.closest("button, a")) return;   // Space presses the button (e.g. a dot)
      onKey(e);
    });
    // Tab into another section: go to it; the window body itself never scrolls
    body.addEventListener("focusin", e => {
      const k = sections.findIndex(sec => sec.contains(e.target));
      if (k >= 0 && k !== index) goTo(k);
    });
    body.addEventListener("scroll", () => { if (body.scrollTop) body.scrollTop = 0; });
    dots.forEach((d, k) => d.addEventListener("click", () => goTo(k)));

    const api = {
      goTo,
      offset: () => y,
      reset() { anim = null; blur(0); fling = null; sections.forEach(sec => { sec.scrollTop = 0; }); for (const s of $$(".shoot-stage", pager)) if (s._prices) s._prices.close(); setIndex(0); y = 0; apply(); },
      resize() { anim = null; blur(0); y = index * H(); apply(); },
    };
    pager._pager = api;
    if (page) page.pager = api;
    // keep the current section lined up while the window's inside settles on its size (as it opens,
    // or a phone's address bar comes and goes): a section other than the first stays in place
    if (typeof ResizeObserver === "function")
      new ResizeObserver(() => { if (!anim && !drag && index) { y = index * H(); apply(); } }).observe(body);
    setIndex(0);
    apply();
    if (page && page.wantSection) {             // a deep link (/shots/#inquire) asked for a section
      const sec = page.wantSection;
      page.wantSection = null;
      goSection(page, sec);
    }
  }

  // Show one of a page's sections at once (e.g. "inquire" for /shots/#inquire). Before the page's
  // content has loaded, it is remembered and done once the pager is ready.
  function goSection(page, sec) {
    if (!page || !sec) return;
    if (!page.pager) { page.wantSection = sec; return; }
    if (sec === "inquire") { openInquiry(); return; }     // the inquiry form is a dialog now
    if (sec === "pricing") {                    // the prices are on "what I shoot" now: open them there
      const stage = $(".shoot-stage", page.body);
      if (stage && stage._prices) stage._prices.open();
      sec = "shoot";
    }
    const secs = $$(".pager > .snap-section", page.body);
    const k = secs.findIndex(s => s.id === "section-" + sec);
    if (k > 0) page.pager.goTo(k, { instant: true });
  }

  function openPage(id) {
    const page = PAGES[id];
    if (!page || current === id) return;
    if (current) closeWindow();
    if (!page.win) buildWindow(page);
    const win = page.win;
    homeDrag.reset();                       // HOME back in place before it's captured for the pixel effect
    if (page.drag) page.drag.reset();
    if (!home.ghosted) {
      home.snapshot();
      home.render(1, 0, null);
      home.ghost(true);
    }
    typing.pause();
    drops.close();
    pendingFocus = null;
    win.classList.add("is-open");
    if (page.pager) page.pager.reset();      // always opens on the first section
    followLayers(page);
    for (const t of $$(".reel-track", page.reelLayer || win)) if (t._reel) t._reel.intro();
    if (page.ring) page.ring.intro();
    for (const d of $$(".dial", win)) if (d._dial) d._dial.wake();
    backdrop.classList.toggle("is-shots", id === "shots" || page.win.classList.contains("has-full-reel"));
    backdrop.classList.add("is-on");
    desktop.inert = true;
    bg && bg.dim.to(1, cssMs("--win-open", 640), ease.outCubic);
    current = id;
    document.title = page.docTitle || `${page.title} – kev_bot`;
    updateBodySize(page);
    pickPhotos(page.body);
    if (page.reelLayer) pickPhotos(page.reelLayer);
    if (page.pops) pickPhotos(page.pops.layer);   // (loaded ahead, for when they pop up)
    requestAnimationFrame(() => { if (current === id) page.body.focus({ preventScroll: true }); });
  }

  function closeWindow() {
    closeInquiry();
    if (window.KBSPGallery && window.KBSPGallery.isOpen) window.KBSPGallery.close(true);
    const page = PAGES[current];
    if (!page) return;
    if (viewer.isOpen) viewer.close();
    if (page.drag) page.drag.letGo();
    page.win.classList.remove("is-open");
    for (const l of [page.reelLayer, page.overlay]) if (l) l.classList.add("is-hidden");
    setSticker(page, false);                 // a snappy exit as the window closes
    if (page.pops) page.pops.hide();
    for (const sec of $$(".snap-section", page.body)) if (sec._decode) { sec._decode.hide(); sec._typed = false; }   // (it types out again next time)
    backdrop.classList.remove("is-on");
    bg && bg.dim.to(0, cssMs("--win-close", 440) * 1.2, ease.outCubic);
    current = null;
    pendingFocus = page.link;
    document.title = DEFAULT_TITLE;
  }

  // Read a CSS time variable (e.g. --win-open: .32s) in milliseconds
  function cssMs(name, fallback) {
    const v = getComputedStyle(html).getPropertyValue(name).trim();
    const n = parseFloat(v);
    return isFinite(n) ? (/ms$/.test(v) ? n : n * 1000) : fallback;
  }

  /* ---------- history: each page has its own address (/shots/). Back button closes the window ---------- */
  // Old links still work, e.g. /kbsp/, /#photos and /#kbsp open the photos page (/shots/).
  // A section: /shots/#inquire (the inquiry form), or the older /#kbsp/inquire.
  // Private galleries: /shots/<slug> opens the photos page with the gallery subwindow popped out on top.
  const ALIASES = SETTINGS.aliases || {};
  const alias = id => Object.prototype.hasOwnProperty.call(ALIASES, id) ? ALIASES[id] : id;
  const GALLERY_PAGE = SETTINGS.galleryPage || "shots";     // the photos page: galleries open over it
  const gallerySlug = () => {
    const m = location.pathname.match(/^\/shots\/([a-z0-9][a-z0-9-]{2,63})\/?$/i);
    return m ? m[1].toLowerCase() : "";
  };
  const galleryUrl = slug => "/shots/" + encodeURIComponent(slug) + location.search;
  const pathPage = () => {
    if (gallerySlug() && PAGES[GALLERY_PAGE]) return GALLERY_PAGE;
    const m = location.pathname.match(/^\/([a-z0-9-]+)\/?$/);
    const id = m ? alias(m[1]) : "";
    return PAGES[id] ? id : "";
  };
  const pageUrl = id => "/" + id + "/" + location.search;
  const cleanUrl = () => (pathPage() ? "/" : location.pathname) + location.search;   // HOME, with no page open

  let galleryLoadPromise = null;
  function loadGalleryAssets() {
    if (window.KBSPGallery) return Promise.resolve(window.KBSPGallery);
    if (galleryLoadPromise) return galleryLoadPromise;
    galleryLoadPromise = new Promise((resolve, reject) => {
      if (!document.querySelector('link[href="/assets/gallery.css"]')) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = "/assets/gallery.css";
        document.head.appendChild(link);
      }
      const script = document.createElement("script");
      script.src = "/assets/gallery.js";
      script.onload = () => resolve(window.KBSPGallery);
      script.onerror = () => reject(new Error("Could not load gallery viewer"));
      document.head.appendChild(script);
    });
    return galleryLoadPromise;
  }

  function openGalleryPopup(slug) {
    loadGalleryAssets().then(gal => {
      if (!gal || gallerySlug() !== slug) return;
      gal.open(slug, {
        onClose() {
          const photos = PAGES[GALLERY_PAGE];
          if (current === GALLERY_PAGE && photos) {
            document.title = photos.docTitle || `${photos.title} – kev_bot`;
            history.replaceState({ page: GALLERY_PAGE }, "", pageUrl(GALLERY_PAGE));
          }
        },
      });
    }).catch(err => console.error(err));
  }

  function requestClose() {
    if (!current || backPending) return;
    if (history.state && history.state.page === current) {
      backPending = true;
      history.back();
      setTimeout(() => {           // safety net if popstate never arrives
        if (backPending) { backPending = false; history.replaceState(null, "", cleanUrl()); closeWindow(); }
      }, 700);
    } else {
      history.replaceState(null, "", cleanUrl());
      closeWindow();
    }
  }

  const urlParts = () => {
    let raw = "";
    try { raw = decodeURIComponent(location.hash.slice(1)); } catch (err) { /* malformed address */ }
    const id = pathPage();
    if (id) return [id, raw.split("/").pop()];
    const [old, sec = ""] = raw.split("/");
    return [alias(old), sec];
  };

  function syncFromUrl() {
    backPending = false;
    if (!ready) return;
    const st = history.state;
    const wantsViewer = st && st.viewer != null;
    if (viewer.isOpen && !wantsViewer) viewer.close();
    const gSlug = gallerySlug();
    if (!gSlug && window.KBSPGallery && window.KBSPGallery.isOpen) window.KBSPGallery.close(true);
    const [id, sec] = urlParts();
    if (PAGES[id]) {
      if (!gSlug && (location.pathname !== "/" + id + "/" || location.hash)) history.replaceState(st, "", pageUrl(id));   // old #photos -> /shots/
      openPage(id);
      goSection(PAGES[id], sec);
      if (gSlug) openGalleryPopup(gSlug);
      else if (wantsViewer && !viewer.isOpen) viewer.open(st.viewer, false, st.set);
    } else if (current) closeWindow();
  }
  addEventListener("popstate", syncFromUrl);
  addEventListener("hashchange", syncFromUrl);

  for (const page of Object.values(PAGES)) {
    page.link.addEventListener("click", e => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;  // new tab etc.
      e.preventDefault();
      if (!ready || current) return;
      history.pushState({ page: page.id }, "", pageUrl(page.id));
      openPage(page.id);
    });
  }
  backdrop.addEventListener("click", requestClose);
  addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (window.KBSPGallery && window.KBSPGallery.isOpen) return;  // gallery.js handles Escape when open
    if (viewer.isOpen) {
      e.preventDefault();
      requestCloseViewer();
    } else if (current) {
      e.preventDefault();
      requestClose();
    } else if (drops.open()) {
      const d = drops.open();
      drops.close();
      $(".tray-btn", d).focus({ preventScroll: true });
    }
  });

  let resizeTimer = 0;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (current) {
        const page = PAGES[current];
        updateBodySize(page);
        if (page.pager) page.pager.resize();
        pickPhotos(page.body);
        if (page.reelLayer) pickPhotos(page.reelLayer);
        if (page.pops) page.pops.resize();
      }
      viewer.fit();
      if (home.ghosted && !entering) home.snapshot();
    }, 120);
  });

  /* ---------- main loop: background + pixelated HOME behind windows ---------- */
  function loop(now) {
    requestAnimationFrame(loop);
    if (bg) bg.frame(now);
    if (entering || !bg) return;
    const dv = bg.dim.at(now);
    if (bg.dim.target > 0 || dv > 0.002) {
      if (home.ghosted) home.render(1 + dv * 4, dv * 1.8, null);
    } else if (home.ghosted) {
      home.render(1, 0, null);
      home.ghost(false);
      desktop.inert = false;
      typing.start();
      if (pendingFocus) { pendingFocus.focus({ preventScroll: true }); pendingFocus = null; }
    }
  }
  requestAnimationFrame(loop);

  // Without a canvas there is no dim tween; keep windows usable anyway
  if (!bg) {
    const unghost = () => { if (!current) { home.ghost(false); desktop.inert = false; } };
    backdrop.addEventListener("transitionend", unghost);
  }

  /* ---------- boot ---------- */
  async function boot() {
    // wait for the heading and dial fonts named by the theme (site.toml [theme]): HOME's pixel
    // effect captures its heading, so the right font must be there first
    const family = name => (getComputedStyle(html).getPropertyValue(name).split(",")[0] || "").trim();
    const fonts = document.fonts && document.fonts.load
      ? ["--font-pixel", "--font-dial"].map(family).filter(Boolean).map(f => document.fonts.load(`400 32px ${f}`))
      : [];
    const loading = startLoading([...fonts, loadPhotoSizes(), ...Object.values(PAGES).map(fetchPage), prepareImages(homeWin)], 7000);

    // A link straight to a page (kev-bot.me/shots/, or /#kbsp): no BIOS or splash, and no HOME
    // entrance either; once it's loaded, that page's window opens (HOME waits behind it)
    const [deepId, deepSection] = urlParts();
    const deep = PAGES[deepId] ? deepId : "";
    const logoEl = bios && $(".splash-logo", bios);
    const logoReady = deep ? null : loadImage(logoEl && logoEl.dataset.src);
    try {
      if (bios && !deep) await runBoot(bios, loading, logoReady);
      else await loading.finished;
    } catch (err) {
      console.error(err);
    }

    // Hand-off: the logo fades to black, then the screen fades up from black
    // while the HOME window pixel-fades in (both over the same time).
    const D = reduceMotion ? 220 : SETTINGS.homeEnterMs;
    if (bios && !deep) {
      bios.classList.add("is-leaving");
      await wait(reduceMotion ? 0 : LOGO_FADE_MS);
    }
    if (bgCanvas) bgCanvas.style.transition = "none";   // on at once, hidden under the black screen
    html.classList.add("is-booted");
    if (bios) {
      // Drop the 20s "failsafe" animation first: it also animates opacity, and
      // Firefox lets it override this fade, snapping the black screen back on
      // for a moment after the fade ends (a black flash).
      bios.style.animation = "none";
      bios.style.setProperty("--reveal", D + "ms");
      void bios.offsetWidth;
      bios.classList.add("is-done");
      setTimeout(() => bios.remove(), D + 120);
    }
    if (deep) {
      const gSlug = gallerySlug();
      homeWin.classList.add("is-shown");      // (there behind the window: it comes forward when it closes)
      entering = false;
      ready = true;
      history.replaceState(null, "", cleanUrl());
      history.pushState({ page: deep, ...(gSlug ? { gallery: gSlug } : {}) }, "", gSlug ? galleryUrl(gSlug) : pageUrl(deep));
      openPage(deep);
      goSection(PAGES[deep], deepSection);
      if (gSlug) openGalleryPopup(gSlug);
      return;
    }
    try {
      await enterHome(home, D);
    } catch (err) {
      console.error(err);
      home.ghost(false);
      homeWin.classList.add("is-shown");
    }
    entering = false;
    ready = true;
    desktop.inert = false;
    typing.start();

    // Deep link (e.g. /about/ or an old /#about)
    const [id, sec] = urlParts();
    if (PAGES[id]) {
      history.replaceState(null, "", cleanUrl());
      history.pushState({ page: id }, "", pageUrl(id));
      openPage(id);
      goSection(PAGES[id], sec);
    } else if (location.hash) {
      history.replaceState(null, "", cleanUrl());
    }
  }
  boot();
})();
