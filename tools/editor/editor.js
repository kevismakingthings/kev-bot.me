/* kev-bot.me site editor (served by python3 tools/editor.py).
   Shows site.toml as forms; "Save & apply" sends it back to be written and built. */
(() => {
  "use strict";

  const TOKEN = window.EDITOR.token, SITE = window.EDITOR.site;
  const $ = (s, r = document) => r.querySelector(s);
  const S = {
    cfg: null, base: null, schema: null, icons: {}, images: [], pageTypes: [],
    dirty: false, view: "site", thumbVer: Date.now(), saving: false,
  };
  let uid = 0;

  /* ---------------- little helpers ---------------- */
  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k === "html") e.innerHTML = v;
      else if (k === "value") e.value = v;
      else if (k === "checked") e.checked = !!v;
      else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : String(kid));
    return e;
  }
  const btn = (text, onclick, cls = "", title = "") => el("button", { type: "button", class: `btn ${cls}`.trim(), onclick, title: title || null, "aria-label": title || null }, text);

  async function api(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: { "X-Editor-Token": TOKEN, ...(opts.headers || {}) } });
    let data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) { const err = new Error(data.error || res.statusText); err.status = res.status; err.data = data; throw err; }
    return data;
  }

  function getAt(path) {
    let o = S.cfg;
    for (const k of path) { if (o == null) return undefined; o = o[k]; }
    return o;
  }
  function setAt(path, v) {
    let o = S.cfg;
    for (let i = 0; i < path.length - 1; i++) {
      const k = path[i];
      if (o[k] == null || typeof o[k] !== "object") o[k] = typeof path[i + 1] === "number" ? [] : {};
      o = o[k];
    }
    const last = path[path.length - 1];
    if (v === undefined) { if (Array.isArray(o)) o.splice(last, 1); else delete o[last]; }
    else o[last] = v;
    setDirty(true);
  }
  const listAt = path => { const v = getAt(path); return Array.isArray(v) ? v : []; };

  function setDirty(d) {
    S.dirty = d;
    const st = $("#status");
    st.textContent = d ? "Unsaved changes" : "All changes saved";
    st.classList.toggle("dirty", d);
    $("#btn-save").disabled = !d || S.saving;
  }

  const webName = name => {
    const base = name.split("/").pop();
    const stem = base.replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "photo";
    return stem + ".jpg";
  };
  function findImage(ref) {
    if (!ref) return null;
    const r = ref.trim().toLowerCase(), base = r.split("/").pop(), web = webName(r);
    return S.images.find(i => i.ref.toLowerCase() === r) || S.images.find(i => i.name.toLowerCase() === base)
      || S.images.find(i => i.web === web) || null;
  }
  const thumbUrl = ref => `/api/thumb?ref=${encodeURIComponent(ref)}&t=${encodeURIComponent(TOKEN)}&v=${S.thumbVer}`;
  function thumb(ref, cls = "thumb") {
    const img = el("img", { class: cls, alt: "", loading: "lazy" });
    if (ref && (findImage(ref) || ref.startsWith("/"))) img.src = thumbUrl(ref);
    img.addEventListener("error", () => img.removeAttribute("src"));
    return img;
  }
  const iconSvg = name => S.icons[name] ? `<svg viewBox="0 0 16 16" aria-hidden="true">${S.icons[name]}</svg>` : "";

  function rerender() {
    const main = $("#main"), y = main.scrollTop;
    renderView();
    main.scrollTop = y;
  }

  /* ---------------- fields ---------------- */
  function field(f, base, opt = {}) {
    const path = [...base, f.key];
    const id = `f${++uid}`;
    const value = getAt(path);
    const wide = ["longtext", "reel", "popups", "sections", "instagram", "drives", "lines"].includes(f.kind) && !opt.narrow;
    const wrap = el("div", { class: `field${wide ? " wide" : ""}` });
    const labelTag = ["text", "id", "longtext", "int", "number", "ms", "select", "css", "font"].includes(f.kind) ? "label" : "div";
    wrap.append(el(labelTag, { class: labelTag === "div" ? "label" : null, for: labelTag === "label" ? id : null, text: f.label }));
    const ctl = el("div", { class: "ctl" });
    wrap.append(ctl);
    const help = (f.help || (f.note || "").trim()).replace(/^\s+/, "");
    const set = v => setAt(path, v);

    switch (f.kind) {
      case "text": case "id": {
        const input = el("input", { type: "text", id, value: value ?? "", placeholder: f.default ?? "", spellcheck: f.kind !== "id" });
        input.addEventListener("input", () => {
          set(input.value);
          if (f.kind === "id") { wrap.classList.toggle("invalid", !/^[a-z0-9][a-z0-9-]*$/.test(input.value)); renderNav(); }
          if (opt.onInput) opt.onInput(input.value);
        });
        if (f.kind === "id") wrap.classList.toggle("invalid", !/^[a-z0-9][a-z0-9-]*$/.test(input.value));
        ctl.append(input);
        break;
      }
      case "longtext": {
        const ta = el("textarea", { id, rows: f.rows || 5, class: f.mono ? "mono" : null, value: value ?? "", placeholder: f.default ?? "", spellcheck: !f.mono });
        ta.addEventListener("input", () => set(ta.value));
        ctl.append(ta);
        break;
      }
      case "int": case "number": case "ms": {
        const input = el("input", { type: "number", id, step: f.kind === "number" ? (f.step || "any") : 1, min: 0, value: value ?? "", placeholder: f.default ?? "" });
        const note = el("span", {});
        const show = () => { note.textContent = f.kind === "ms" ? `ms${input.value !== "" ? ` = ${(+input.value / 1000).toFixed(2)} s` : ""}` : ""; };
        input.addEventListener("input", () => {
          const n = input.value === "" ? undefined : (f.kind === "number" ? parseFloat(input.value) : Math.round(+input.value));
          set(Number.isFinite(n) ? n : undefined);
          show();
        });
        show();
        ctl.append(el("span", { class: "unit" }, input, note));
        break;
      }
      case "hue": {
        const v = value ?? f.default ?? 0;
        const range = el("input", { type: "range", min: 0, max: 360, step: 1, value: v, "aria-label": f.label });
        const num = el("input", { type: "number", min: 0, max: 360, step: 1, value: v, "aria-label": f.label + " (number)" });
        const sw = el("span", { class: "swatch" });
        const paint = h => { sw.style.background = `hsl(${h} 85% 80%)`; };
        const upd = src => { const h = Math.max(0, Math.min(360, +src.value || 0)); range.value = num.value = h; paint(h); set(h); };
        range.addEventListener("input", () => upd(range));
        num.addEventListener("input", () => upd(num));
        paint(v);
        ctl.append(el("div", { class: "hue" }, sw, el("div", { style: "flex:1;min-width:160px" }, range, el("div", { class: "hue-bar" })), num));
        break;
      }
      case "bool": {
        const cb = el("input", { type: "checkbox", checked: value ?? f.default ?? false });
        // "hidden" is left out when off (that's its default); other switches keep true/false
        cb.addEventListener("change", () => { set(f.key === "hidden" && !cb.checked ? undefined : cb.checked); if (opt.onInput) opt.onInput(cb.checked); });
        ctl.append(el("label", { class: "switch" }, cb, el("span", { text: f.key === "hidden" ? "Hide this page" : "On" })));
        break;
      }
      case "select": {
        const sel = el("select", { id });
        for (const o of f.options) sel.append(el("option", { value: o, text: f.optionLabels ? f.optionLabels[o] : o }));
        sel.value = value ?? f.default ?? f.options[0];
        sel.addEventListener("change", () => { set(sel.value); if (opt.onInput) opt.onInput(sel.value); });
        ctl.append(sel);
        break;
      }
      case "css": {
        const input = el("input", { type: "text", id, class: "mono", value: value ?? "", placeholder: f.default ?? "" });
        const color = el("input", { type: "color", "aria-label": f.label + " color picker", title: "Pick a color" });
        const sw = el("span", { class: "swatch" });
        const sync = () => {
          const v = input.value.trim();
          sw.style.background = v || "transparent";
          const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.test(v) ? v : null;
          color.value = hex ? (hex.length === 4 ? "#" + [...hex.slice(1)].map(c => c + c).join("") : hex) : "#000000";
          color.style.opacity = hex ? "" : ".35";        // a gradient or named color: the picker would replace it
          color.title = hex ? "Pick a color" : "Pick a color (replaces what's there)";
        };
        input.addEventListener("input", () => { set(input.value === "" ? undefined : input.value); sync(); });
        color.addEventListener("input", () => { input.value = color.value; set(color.value); sync(); });
        sync();
        ctl.append(el("div", { class: "row css-row" }, sw, color, input));
        break;
      }
      case "font": {
        const input = el("input", { type: "text", id, class: "mono", value: value ?? "" });
        const sample = el("div", { class: "font-sample", text: "hi, i’m kev_bot — The quick brown fox 0123" });
        const sync = () => { sample.style.fontFamily = input.value; };
        input.addEventListener("input", () => { set(input.value === "" ? undefined : input.value); sync(); });
        sync();
        ctl.append(input, sample);
        break;
      }
      case "icon": ctl.append(iconPicker(path, value ?? f.default ?? "")); break;
      case "graphic": case "photo": ctl.append(imageChip(path, f.kind)); break;
      case "chips": ctl.append(chipsControl(path)); break;
      case "lines": ctl.append(linesControl(path, "Add one", "service")); break;
      case "drives": ctl.append(drivesControl(path)); break;
      case "instagram": ctl.append(instagramControl(path)); break;
      case "reel": ctl.append(reelControl(path)); break;
      case "popups": ctl.append(reelControl(path, { popups: true })); break;
      case "sections": ctl.append(sectionsControl(path)); break;
      case "pricing": ctl.append(pricingControl(path)); break;
      case "services": ctl.append(servicesControl(path)); break;
      case "reviews": ctl.append(reviewsControl(path)); break;
      case "pairs": ctl.append(pairsControl(path, "what it is", "price", "Add a row")); break;
      default: ctl.append(el("em", { text: "(edit this one in site.toml)" }));
    }
    if (help) wrap.append(el("p", { class: "help", text: help }));
    return wrap;
  }

  function iconPicker(path, current) {
    const box = el("div", { class: "icon-grid", role: "group" });
    const draw = cur => {
      box.replaceChildren();
      for (const name of S.schema.icons) {
        box.append(el("button", { type: "button", class: "icon-pick", title: name, "aria-label": name, "aria-pressed": String(cur === name), html: iconSvg(name),
          onclick: () => { setAt(path, name); draw(name); renderNav(); } }));
      }
      const custom = cur && !S.icons[cur];
      const pick = el("button", { type: "button", class: "icon-pick text", "aria-pressed": String(!!custom), title: "Use an image file",
        onclick: async () => { const r = await openLibrary({ title: "Choose an icon image (a small square PNG)" }); if (r && r[0]) { setAt(path, r[0]); draw(r[0]); renderNav(); } } },
        custom ? thumb(cur, "") : null, custom ? cur.split("/").pop() : "Image…");
      if (custom) $("img", pick).style.cssText = "width:20px;height:20px;object-fit:contain";
      box.append(pick);
    };
    draw(current);
    return box;
  }

  function imageChip(path, kind) {
    const box = el("div", { class: "chip-img" });
    const draw = () => {
      const ref = getAt(path) || "";
      const found = ref && (findImage(ref) || ref.startsWith("/"));
      box.replaceChildren(
        thumb(ref, kind === "graphic" ? "thumb contain" : "thumb"),
        el("div", {},
          el("div", { class: "name", text: ref || "(none)" }),
          ref && !found ? el("div", { class: "missing", text: "Not added yet: shows as a placeholder box." }) : null),
        btn(ref ? "Change…" : "Choose…", async () => {
          const r = await openLibrary({ title: kind === "graphic" ? "Choose an image" : "Choose a photo" });
          if (r && r[0]) { setAt(path, r[0]); draw(); }
        }, "small"),
        ...(ref ? [btn("Remove", () => { setAt(path, ""); draw(); }, "small")] : []),
      );
    };
    draw();
    return box;
  }

  // generic: rows of a list with ↑ ↓ ✕ and an add button
  function listControl(path, renderRow, makeNew, addText) {
    const box = el("div", { class: "list" });
    const draw = () => {
      box.replaceChildren();
      const items = listAt(path);
      items.forEach((item, i) => {
        const row = el("div", { class: "list-row" }, renderRow(item, i));
        row.append(
          btn("↑", () => { move(path, i, -1); draw(); }, "small icon-btn", "Move up"),
          btn("↓", () => { move(path, i, 1); draw(); }, "small icon-btn", "Move down"),
          btn("✕", () => { const a = listAt(path).slice(); a.splice(i, 1); setAt(path, a); draw(); }, "small icon-btn danger", "Remove"));
        box.append(row);
      });
      box.append(el("div", {}, btn(`+ ${addText}`, () => { setAt(path, [...listAt(path), makeNew()]); draw(); const last = box.querySelectorAll("input"); if (last.length) last[last.length - (path.at(-1) === "drives" ? 2 : 1)].focus(); }, "small")));
    };
    draw();
    return box;
  }
  function move(path, i, d) {
    const a = listAt(path).slice(), j = i + d;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    setAt(path, a);
  }

  function chipsControl(path) {
    const box = el("div", { class: "chips" });
    const draw = () => {
      box.replaceChildren();
      listAt(path).forEach((v, i) => {
        const input = el("input", { type: "text", value: v, "aria-label": `Item ${i + 1}`, size: Math.max(3, v.length + 1) });
        input.addEventListener("input", () => { setAt([...path, i], input.value); input.size = Math.max(3, input.value.length + 1); });
        box.append(el("span", { class: "chip" }, input,
          el("button", { type: "button", "aria-label": "Remove", title: "Remove", text: "✕", onclick: () => { const a = listAt(path).slice(); a.splice(i, 1); setAt(path, a); draw(); } })));
      });
      box.append(btn("+ Add", () => { setAt(path, [...listAt(path), ""]); draw(); const ins = box.querySelectorAll("input"); ins[ins.length - 1].focus(); }, "small"));
    };
    draw();
    return box;
  }

  function linesControl(path, addText, what) {
    return listControl(path, (v, i) => {
      const input = el("input", { type: "text", value: v, "aria-label": `${what} ${i + 1}` });
      input.addEventListener("input", () => setAt([...path, i], input.value));
      return input;
    }, () => "", addText);
  }

  function drivesControl(path) {
    return listControl(path, (v, i) => {
      const a = Array.isArray(v) ? v : ["", ""];
      const l = el("input", { type: "text", class: "mono", value: a[0] ?? "", "aria-label": `Line ${i + 1} label` });
      const r = el("input", { type: "text", class: "mono", value: a[1] ?? "", "aria-label": `Line ${i + 1} finds` });
      const upd = () => setAt([...path, i], [l.value, r.value]);
      l.addEventListener("input", upd);
      r.addEventListener("input", upd);
      return [l, r];
    }, () => ["Detecting …", ""], "Add a line");
  }

  function instagramControl(path) {
    return listControl(path, (v, i) => {
      const item = v && typeof v === "object" ? v : {};
      const label = el("input", { type: "text", value: item.label ?? "", placeholder: "name in the menu", "aria-label": `Account ${i + 1} name` });
      const url = el("input", { type: "url", value: item.url ?? "", placeholder: "https://www.instagram.com/…", "aria-label": `Account ${i + 1} link` });
      const icon = el("select", { "aria-label": `Account ${i + 1} icon` }, el("option", { value: "", text: "(no icon)" }), S.schema.icons.map(n => el("option", { value: n, text: n })));
      icon.value = item.icon ?? "";
      label.style.flex = "0 1 9rem";
      icon.style.flex = "0 0 8rem";
      label.addEventListener("input", () => setAt([...path, i, "label"], label.value));
      url.addEventListener("input", () => setAt([...path, i, "url"], url.value));
      icon.addEventListener("change", () => setAt([...path, i, "icon"], icon.value));
      return [label, url, icon];
    }, () => ({ label: "", url: "https://www.instagram.com/", icon: "" }), "Add an account");
  }

  // the photos page reel, and the about-me pop-up photos (popups: each can be "always shown")
  function reelControl(path, opt = {}) {
    const where = opt.popups ? "the pop-up photos" : "the reel";
    const box = el("div");
    const grid = el("div", { class: "cards" });
    let dragFrom = null;
    const draw = () => {
      grid.replaceChildren();
      const items = listAt(path);
      if (!items.length) grid.append(el("p", { class: "empty", text: "No photos yet." }));
      items.forEach((raw, i) => {
        const item = typeof raw === "string" ? { photo: raw } : (raw || {});
        const ip = [...path, i];
        const fix = () => { if (typeof listAt(path)[i] === "string") setAt(ip, { photo: listAt(path)[i] }); };
        const found = findImage(item.photo);
        const t = thumb(item.photo);
        if (item.shape === "tall") t.classList.add("tall");
        const alt = el("input", { type: "text", value: item.alt ?? "", placeholder: "describe the photo", "aria-label": `Photo ${i + 1} description` });
        alt.addEventListener("input", () => { fix(); setAt([...ip, "alt"], alt.value === "" ? undefined : alt.value); });
        const shape = el("select", { "aria-label": `Photo ${i + 1} shape` },
          el("option", { value: "", text: "shape: follow the photo" }), el("option", { value: "tall", text: "tall (3:4)" }), el("option", { value: "wide", text: "wide (3:2)" }));
        shape.value = item.shape === "tall" || item.shape === "wide" ? item.shape : "";
        shape.addEventListener("change", () => { fix(); setAt([...ip, "shape"], shape.value || undefined); t.classList.toggle("tall", shape.value === "tall"); });
        let always = null;
        if (opt.popups) {
          const cb = el("input", { type: "checkbox", checked: !!item.always, "aria-label": `Photo ${i + 1}: always shown` });
          cb.addEventListener("change", () => { fix(); setAt([...ip, "always"], cb.checked ? true : undefined); });
          always = el("label", { class: "switch", title: "Always one of the photos, even when only a few are picked" }, cb, el("span", { text: "always shown" }));
          const fb = el("input", { type: "checkbox", checked: !!item.feature, "aria-label": `Photo ${i + 1}: featured` });
          fb.addEventListener("change", () => { fix(); setAt([...ip, "feature"], fb.checked ? true : undefined); });
          always = el("div", {}, always, el("label", { class: "switch", title: "Bigger, 3D with a rounded edge, and a metallic sheen as it tilts" }, fb, el("span", { text: "featured" })));
        }
        const card = el("div", { class: "card", draggable: "true" },
          t,
          el("div", { class: "num", text: `#${i + 1}${found ? "" : "  · not added yet"}` }),
          el("div", { class: "name", text: item.photo || "(no file)" }),
          alt, shape, always,
          el("div", { class: "tools" },
            el("span", {}, btn("◀", () => { move(path, i, -1); draw(); }, "small icon-btn", "Move earlier"), btn("▶", () => { move(path, i, 1); draw(); }, "small icon-btn", "Move later")),
            el("span", {},
              btn("Replace…", async () => { const r = await openLibrary({ title: "Replace this photo" }); if (r && r[0]) { fix(); setAt([...ip, "photo"], r[0]); draw(); } }, "small"),
              btn("✕", () => { const a = listAt(path).slice(); a.splice(i, 1); setAt(path, a); draw(); }, "small icon-btn danger", `Remove from ${where}`))));
        card.addEventListener("dragstart", e => { dragFrom = i; card.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; });
        card.addEventListener("dragend", () => { card.classList.remove("dragging"); dragFrom = null; grid.querySelectorAll(".drop-before").forEach(c => c.classList.remove("drop-before")); });
        card.addEventListener("dragover", e => { if (dragFrom === null) return; e.preventDefault(); card.classList.add("drop-before"); });
        card.addEventListener("dragleave", () => card.classList.remove("drop-before"));
        card.addEventListener("drop", e => {
          e.preventDefault();
          if (dragFrom === null || dragFrom === i) return;
          const a = listAt(path).slice(), [it] = a.splice(dragFrom, 1);
          a.splice(dragFrom < i ? i - 1 : i, 0, it);
          setAt(path, a);
          draw();
        });
        grid.append(card);
      });
    };
    draw();
    box.append(grid, el("div", { class: "add-row" },
      btn("+ Add photos…", async () => {
        const r = await openLibrary({ multi: true, title: `Add photos to ${where}` });
        if (r && r.length) { setAt(path, [...listAt(path), ...r.map(ref => ({ photo: ref }))]); draw(); }
      }, "primary"),
      btn("+ Placeholder", () => {
        const name = prompt("File name for the placeholder box (you can add the photo later):", "new-photo.jpg");
        if (name && name.trim()) { setAt(path, [...listAt(path), { photo: name.trim(), shape: "tall" }]); draw(); }
      }),
      el("span", { class: "help", text: "Drag cards (or use ◀ ▶) to change the order." })));
    return box;
  }

  // the dial's list: each kind of shoot, with the photo shown behind it (and, if chosen,
  // another one for phones and tablets held upright)
  // Reviews (testimonials): who, what they shot, their words, and the stars (only 5-star ones are shown)
  function reviewsControl(path) {
    return listControl(path, (v, i) => {
      const item = v && typeof v === "object" ? v : {};
      const fix = () => { if (typeof listAt(path)[i] !== "object") setAt([...path, i], {}); };
      const input = (key, attrs) => {
        const box = el(attrs.rows ? "textarea" : "input", { ...attrs, ...(attrs.rows ? {} : { type: "text", value: item[key] ?? "" }) });
        if (attrs.rows) box.value = item[key] ?? "";
        box.addEventListener("input", () => { fix(); setAt([...path, i, key], box.value); });
        return box;
      };
      const stars = el("select", { "aria-label": `Review ${i + 1} stars` },
        ...[5, 4, 3, 2, 1].map(n => el("option", { value: String(n), text: "★".repeat(n) + (n < 5 ? " (not shown)" : "") })));
      stars.value = String(item.stars ?? 5);
      stars.addEventListener("change", () => { fix(); setAt([...path, i, "stars"], Number(stars.value)); });
      return el("div", { style: "flex:1;min-width:0;display:grid;gap:6px;padding:6px 0;border-bottom:1px dashed #d8d3c4" },
        el("div", { style: "display:flex;flex-wrap:wrap;gap:6px" },
          input("name", { placeholder: "Their name", "aria-label": `Review ${i + 1} name`, style: "flex:1 1 10rem" }),
          input("shoot", { placeholder: "What you shot (optional)", "aria-label": `Review ${i + 1} shoot`, style: "flex:1 1 10rem" }),
          stars),
        input("text", { rows: 4, placeholder: "What they wrote", "aria-label": `Review ${i + 1} text` }));
    }, () => ({ name: "", text: "", stars: 5 }), "Add a review");
  }

  function servicesControl(path) {
    return listControl(path, (v, i) => {
      const item = v && typeof v === "object" ? v : { name: String(v || "") };
      const fix = () => { if (typeof listAt(path)[i] !== "object") setAt([...path, i], { name: item.name }); };
      const name = el("input", { type: "text", value: item.name ?? "", placeholder: "e.g. weddings", "aria-label": `Shoot ${i + 1} name` });
      name.addEventListener("input", () => { fix(); setAt([...path, i, "name"], name.value); });
      const picker = (key, label, empty, title) => {
        const t = thumb(item[key] || "", "thumb");
        t.style.cssText = "width:56px;height:40px";
        const pick = btn(item[key] ? item[key].split("/").pop() : empty, async () => {
          const r = await openLibrary({ title: `${label} for "${name.value || "this shoot"}"` });
          if (!r || !r[0]) return;
          fix();
          setAt([...path, i, key], r[0]);
          pick.textContent = r[0].split("/").pop();
          t.src = thumbUrl(r[0]);
          t.hidden = false;
          if (clear) clear.hidden = false;
        }, "small", title);
        pick.style.cssText = "flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis";
        let clear = null;
        if (key === "photo_mobile") {          // the phone photo is optional: ✕ goes back to the computer one
          clear = btn("✕", () => {
            setAt([...path, i, key], undefined);
            pick.textContent = empty;
            t.hidden = true;
            clear.hidden = true;
          }, "small icon-btn", "Use the computer photo on phones too");
          clear.hidden = !item[key];
          t.hidden = !item[key];
        }
        return el("div", { class: "pick-pair", style: "display:flex;align-items:center;gap:6px;flex:1 1 14rem;min-width:0" },
          el("span", { class: "help", text: label.toLowerCase().replace(" photo", ""), style: "flex:none;width:4.4rem;margin:0" }), t, pick, ...(clear ? [clear] : []));
      };
      // which price card shows when it's in the middle of the dial (the list follows the cards below)
      const price = el("select", { "aria-label": `Shoot ${i + 1} price card` });
      const fillPrices = () => {
        const cur = (listAt(path)[i] || {}).pricing || "";
        const names = listAt([...path.slice(0, -1), "pricing"]).map(g => (g && g.name) || "").filter(Boolean);
        if (cur && !names.includes(cur)) names.push(cur);
        price.replaceChildren(el("option", { value: "", text: "no prices" }), ...names.map(x => el("option", { value: x, text: x })));
        price.value = cur;
      };
      fillPrices();
      price.addEventListener("pointerdown", fillPrices);
      price.addEventListener("focus", fillPrices);
      price.addEventListener("change", () => { fix(); setAt([...path, i, "pricing"], price.value || undefined); });
      // the name on top, the computer and phone photos under it, then its prices
      return el("div", { style: "flex:1;min-width:0;display:grid;gap:6px;padding:6px 0;border-bottom:1px dashed #d8d3c4" },
        name,
        el("div", { style: "display:flex;flex-wrap:wrap;gap:6px 14px" },
          picker("photo", "Computer photo", "Photo…", "Choose the photo shown behind the dial"),
          picker("photo_mobile", "Phone photo", "same as computer", "Choose a different photo for phones (and tablets held upright)")),
        el("div", { style: "display:flex;align-items:center;gap:6px" },
          el("span", { class: "help", text: "prices", style: "flex:none;width:4.4rem;margin:0" }), price));
    }, () => ({ name: "", photo: "" }), "Add a kind of shoot");
  }

  // rows of two short texts, like ["6 hours of coverage", "from $1,800"]
  function pairsControl(path, left, right, addText) {
    return listControl(path, (v, i) => {
      const a = Array.isArray(v) ? v : ["", ""];
      const l = el("input", { type: "text", value: a[0] ?? "", placeholder: left, "aria-label": `Row ${i + 1}: ${left}` });
      const r = el("input", { type: "text", value: a[1] ?? "", placeholder: right, "aria-label": `Row ${i + 1}: ${right}` });
      r.style.flex = "0 1 10rem";
      const upd = () => setAt([...path, i], [l.value, r.value]);
      l.addEventListener("input", upd);
      r.addEventListener("input", upd);
      return [l, r];
    }, () => ["", ""], addText);
  }

  // the photos page price list: one card per group
  function pricingControl(path) {
    const box = el("div");
    const draw = () => {
      box.replaceChildren();
      listAt(path).forEach((g, i) => {
        const card = el("div", { class: "section-card" },
          el("div", { class: "view-head" },
            el("div", {}, el("b", { text: `Card ${i + 1}${g && g.name ? `: ${g.name}` : ""}` })),
            el("div", { class: "actions" },
              btn("↑", () => { move(path, i, -1); draw(); }, "small icon-btn", "Move up"),
              btn("↓", () => { move(path, i, 1); draw(); }, "small icon-btn", "Move down"),
              btn("Remove", () => { if (confirm("Remove this price card?")) { const a = listAt(path).slice(); a.splice(i, 1); setAt(path, a); draw(); } }, "small danger"))));
        for (const f of S.schema.priceFields) card.append(field(f, [...path, i], { narrow: true }));
        box.append(card);
      });
      box.append(el("div", { class: "add-row" }, btn("+ Add a price card", () => {
        setAt(path, [...listAt(path), { name: "", note: "", items: [["", ""]] }]);
        draw();
      }, "small")));
    };
    draw();
    return box;
  }

  function sectionsControl(path) {
    const box = el("div");
    const draw = () => {
      box.replaceChildren();
      listAt(path).forEach((sec, i) => {
        const card = el("div", { class: "section-card" },
          el("div", { class: "view-head" },
            el("div", {}, el("b", { text: `Section ${i + 1}` })),
            el("div", { class: "actions" },
              btn("↑", () => { move(path, i, -1); draw(); }, "small icon-btn", "Move up"),
              btn("↓", () => { move(path, i, 1); draw(); }, "small icon-btn", "Move down"),
              btn("Remove", () => { if (confirm("Remove this section?")) { const a = listAt(path).slice(); a.splice(i, 1); setAt(path, a); draw(); } }, "small danger"))));
        for (const f of S.schema.sectionFields) card.append(field(f, [...path, i], { narrow: f.kind !== "longtext" }));
        box.append(card);
      });
      box.append(el("div", { class: "add-row" }, btn("+ Add a section", () => { setAt(path, [...listAt(path), { heading: "", text: "" }]); draw(); }, "small")));
    };
    draw();
    return box;
  }

  /* ---------------- photo library ---------------- */
  function openLibrary({ multi = false, title = "Choose a photo" } = {}) {
    const dlg = $("#library"), grid = $("#lib-grid"), search = $("#lib-search"), ok = $("#lib-ok");
    $("#lib-title").textContent = title;
    ok.textContent = multi ? "Add selected" : "Use selected";
    const chosen = [];
    search.value = "";
    const draw = () => {
      grid.replaceChildren();
      const q = search.value.trim().toLowerCase();
      const groups = [["originals", "Your originals (originals/ folder)"], ["site", "Already on the site (assets/img)"]];
      let any = false;
      for (const [where, label] of groups) {
        const list = S.images.filter(i => i.where === where && (!q || i.name.toLowerCase().includes(q)));
        if (!list.length) continue;
        any = true;
        grid.append(el("h4", { text: label }));
        for (const img of list) {
          const item = el("button", { type: "button", class: "lib-item", "aria-pressed": String(chosen.includes(img.ref)), title: img.ref },
            el("img", { src: thumbUrl(img.ref), alt: "", loading: "lazy", onerror: e => e.target.replaceWith(el("div", { class: "noimg", text: "no preview" })) }),
            el("span", { text: img.ref }));
          item.addEventListener("click", () => {
            const k = chosen.indexOf(img.ref);
            if (k >= 0) chosen.splice(k, 1);
            else { if (!multi) chosen.length = 0; chosen.push(img.ref); }
            if (!multi) grid.querySelectorAll(".lib-item").forEach(b => b.setAttribute("aria-pressed", "false"));
            item.setAttribute("aria-pressed", String(chosen.includes(img.ref)));
            count();
          });
          item.addEventListener("dblclick", () => { if (!multi) finish(); });
          grid.append(item);
        }
      }
      if (!any) grid.append(el("p", { class: "empty", text: q ? "No photos match." : "No photos yet. Add some above." }));
    };
    const count = () => {
      ok.disabled = !chosen.length;
      $("#lib-count").textContent = chosen.length ? `${chosen.length} selected` : (multi ? "Click photos to select them" : "Click a photo to select it");
    };
    let done;
    const finish = () => { dlg.close("ok"); };
    const result = new Promise(r => { done = r; });
    const onClose = () => {
      dlg.removeEventListener("close", onClose);
      search.oninput = ok.onclick = $("#lib-cancel").onclick = null;
      libUpload = null;
      done(dlg.returnValue === "ok" && chosen.length ? chosen.slice() : null);
    };
    dlg.addEventListener("close", onClose);
    search.oninput = draw;
    ok.onclick = finish;
    $("#lib-cancel").onclick = () => dlg.close("cancel");
    libUpload = refs => { for (const r of refs) if (!chosen.includes(r)) { if (!multi) chosen.length = 0; chosen.push(r); } draw(); count(); };
    dlg.returnValue = "";
    draw();
    count();
    dlg.showModal();
    return result;
  }
  let libUpload = null;

  async function uploadFiles(files) {
    const drop = $("#lib-drop"), span = $("span", drop), was = span.innerHTML, refs = [];
    drop.classList.add("busy");
    try {
      let n = 0;
      for (const file of files) {
        span.textContent = `Adding ${file.name} (${++n} of ${files.length})…`;
        const res = await api(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
        S.images = res.images;
        refs.push(res.ref);
      }
    } catch (e) {
      alert(`Couldn't add that file: ${e.message}`);
    } finally {
      drop.classList.remove("busy");
      span.innerHTML = was;
    }
    S.thumbVer = Date.now();
    if (libUpload) libUpload(refs);
    if (S.view === "photos") rerender();
    return refs;
  }
  function wireDrop(zone, input) {
    input.addEventListener("change", () => { if (input.files.length) uploadFiles([...input.files]); input.value = ""; });
    zone.addEventListener("dragover", e => { e.preventDefault(); zone.classList.add("over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("over"));
    zone.addEventListener("drop", e => { e.preventDefault(); zone.classList.remove("over"); if (e.dataTransfer.files.length) uploadFiles([...e.dataTransfer.files]); });
  }

  /* ---------------- views ---------------- */
  const VIEWS = {
    site: { title: "Site & email", lede: "The basics. Your email shows on HOME and on the photos page's buttons." },
    seo: { title: "Search & sharing", lede: "What Google shows for the site, and the picture and text in a shared link's preview. Each page also has its own description and preview picture." },
    home: { title: "HOME window", lede: "The first window visitors see: its list of pages, its heading, the typed ending, and the Instagram menu." },
    boot: { title: "Boot screen", lede: "The BIOS text and splash logo shown while the site loads." },
    timing: { title: "Timing", lede: "How long things take, in milliseconds (1000 = 1 second)." },
    background: { title: "Background", lede: "The animated, dithered background behind the windows." },
    theme: { title: "Colors & fonts", lede: "Window colors and fonts. Any CSS color works (like #8a9e5b)." },
    notfound: { title: "Page not found", lede: "Shown when someone opens an address that doesn't exist." },
    photos: { title: "Photo library", lede: "Your originals folder and the web copies already on the site. Photos you add here go into originals/ (never uploaded); the build makes web copies of the ones you use." },
  };

  function renderNav() {
    const nav = $("#nav");
    const item = (view, label, icon, extra) => el("button", {
      type: "button", class: `item${extra && extra.hidden ? " is-hidden" : ""}`, "aria-current": S.view === view ? "page" : null,
      onclick: () => show(view),
    }, icon ? el("span", { html: icon, style: "display:flex" }) : null, el("span", { class: "label", text: label }), extra && extra.tag ? el("span", { class: "tag", text: extra.tag }) : null);
    const pages = listAt(["pages"]);
    nav.replaceChildren(...[
      el("h3", { text: "Site" }),
      item("site", "Site & email", iconSvg("document")),
      item("home", "HOME window", iconSvg(getAt(["home", "icon"]) || "computer")),
      item("seo", "Search & sharing", null),
      el("h3", { text: "Pages" }),
      pages.map((p, i) => item(`page:${i}`, (p && (p.label || p.id)) || `page ${i + 1}`, iconSvg((p && p.icon) || "folder"), { hidden: p && p.hidden, tag: p && p.hidden ? "hidden" : null })),
      el("div", { class: "add" }, btn("+ New page", newPage, "small")),
      el("h3", { text: "Look & feel" }),
      item("boot", "Boot screen", null),
      item("timing", "Timing", null),
      item("background", "Background", null),
      item("theme", "Colors & fonts", null),
      item("notfound", "Page not found", null),
      el("h3", { text: "Photos" }),
      item("photos", "Photo library", iconSvg("camera")),
    ].flat());
  }

  function show(view) {
    S.view = view;
    renderNav();
    renderView();
    $("#main").scrollTop = 0;
    $("#main").focus({ preventScroll: true });
  }

  function group(title, fields, base) {
    return el("fieldset", { class: "group" }, el("legend", { text: title }), fields.map(f => field(f, base)));
  }
  const section = id => S.schema.sections.find(s => s.id === id);

  function renderView() {
    const main = $("#main");
    main.replaceChildren();
    const v = S.view;
    if (v.startsWith("page:")) return renderPage(main, +v.slice(5));
    const meta = VIEWS[v] || VIEWS.site;
    main.append(el("h1", { text: meta.title }), el("p", { class: "lede", text: meta.lede }));
    if (v === "site") main.append(group("Site", S.schema.top, []));
    else if (v === "home") main.append(
      el("fieldset", { class: "group" }, el("legend", { text: "Page list (top to bottom)" }),
        el("p", { class: "help", style: "margin:0 0 8px", text: "The bulleted list on HOME. Drag a row (or use ↑ ↓) to change the order. Untick a page to hide it: it keeps its content, it's just not on the site." }),
        pageOrderControl()),
      group("HOME window", section("home").fields, ["home"]));
    else if (v === "boot") main.append(group("Splash logo", section("splash").fields, ["splash"]), group("BIOS text", section("bios").fields, ["bios"]),
      el("p", { class: "lede", text: "Keep BIOS lines under about 45 characters so they don't wrap on phones." }));
    else if (v === "timing") {
      const tf = section("timing").fields, pick = keys => tf.filter(f => keys.some(k => f.key.startsWith(k)));
      main.append(
        group("Boot", pick(["bios_", "splash_", "home_enter"]), ["timing"]),
        group("Windows & menus", pick(["window_", "menu_", "grain", "hover", "viewer_", "sticker_"]), ["timing"]),
        group("Photos page: reel, sections, dial", pick(["reel_", "section_", "dial_", "photo_"]), ["timing"]),
        group("Photos page: about-me pop-up photos", pick(["popup_"]), ["timing"]),
        group("Typing on HOME", pick(["typing_"]), ["timing"]),
        el("p", { class: "lede", text: "The reel's loop speed is on the photos page (Reel speed). The photo viewer opens and closes like a window. Background speeds are under Background." }));
    }
    else if (v === "seo") main.append(group("Search & sharing", section("seo").fields, ["seo"]));
    else if (v === "background") main.append(group("Background", section("background").fields, ["background"]));
    else if (v === "theme") main.append(group("Colors", section("theme").fields.filter(f => f.kind === "css"), ["theme"]), group("Fonts", section("theme").fields.filter(f => f.kind === "font"), ["theme"]));
    else if (v === "notfound") main.append(group("Page not found", section("not_found").fields, ["not_found"]));
    else if (v === "photos") renderPhotos(main);
  }

  function renderPage(main, i) {
    const pages = listAt(["pages"]);
    const p = pages[i];
    if (!p) { S.view = "site"; return renderView(); }
    const base = ["pages", i];
    const title = el("h1", { text: p.label || p.id || "New page" });
    const typeLabel = t => `${t}: ${S.schema.pageTypes[t] || ""}`;
    const common = S.schema.pageCommon.map(f => f.key === "type" ? { ...f, optionLabels: Object.fromEntries(Object.keys(S.schema.pageTypes).map(t => [t, typeLabel(t)])) } : f);
    main.append(
      el("div", { class: "view-head" },
        el("div", {}, title, el("p", { class: "lede", text: p.hidden ? "Hidden: not on HOME and not on the site. Its content stays here for later." : `Opens at ${SITE.replace(/\/$/, "")}/#${p.id || ""} · ${S.schema.pageTypes[p.type] || ""}` })),
        el("div", { class: "actions" },
          btn("↑ Move up", () => { move(["pages"], i, -1); show(`page:${Math.max(0, i - 1)}`); }, "small"),
          btn("↓ Move down", () => { move(["pages"], i, 1); show(`page:${Math.min(pages.length - 1, i + 1)}`); }, "small"),
          btn("Delete page", () => {
            if (!confirm(`Delete the "${p.label || p.id}" page and everything in it?\n(Tip: "Hide this page" keeps its content instead.)`)) return;
            const a = pages.slice(); a.splice(i, 1); setAt(["pages"], a); show(a.length ? `page:${Math.min(i, a.length - 1)}` : "site");
          }, "small danger"))));
    const onType = () => rerender();
    const pageGroup = el("fieldset", { class: "group" }, el("legend", { text: "Page" }),
      common.map(f => field(f, base, {
        onInput: f.key === "type" ? onType : f.key === "label" ? val => { title.textContent = val || p.id; renderNav(); } : f.key === "hidden" ? () => { renderNav(); } : null,
      })));
    const extras = [];
    if (S.schema.ringFields) extras.push(group("Text around the window", S.schema.ringFields, base));
    if (S.schema.stickerFields) extras.push(group("Sticker: pops out beside the window", S.schema.stickerFields, base));
    const fields = S.schema.pageFields[p.type] || [];
    if (p.type === "photos") {
      // the photos page has a lot: one tab per part of it, so there's less to scroll through
      const by = k => fields.filter(f => k.includes(f.key));
      main.append(tabbed(`page:${p.id || i}`, [
        ["Page", [pageGroup, ...extras]],
        ["Background", [group("Background", by(["bg_style", "bg_gray", "bg_orange", "bg_glow", "bg_grain"]), base)]],
        ["1 · Reel", [group("Section 1: logo, icons and photo reel", by(["hero_title", "hero_ticker", "logo", "logo_alt", "portfolio_label", "portfolio_url", "instagram_label", "instagram_url", "book_label", "reel", "reel_speed"]), base)]],
        ["2 · What I shoot", [group("Section 2: what I shoot (the dial)", by(["more_photos_label", "services_heading", "services", "ask", "ask_subject"]), base),
                               group("Section 2: prices (the badge on the photo)", by(["pricing_heading", "pricing_intro", "pricing", "pricing_notes"]), base)]],
        ["3 · Reviews", [group("Section 3: reviews", by(["reviews_heading", "reviews_intro", "reviews", "reviews_link", "reviews_link_label"]), base)]],
        ["4 · About me", [group("Section 4: about me", by(["about_tab", "intro_heading", "intro_text", "intro_outline"]), base),
                          group("Section 4: pop-up photos all around the window", by(["popup_photos", "popup_count", "popup_size", "popup_size_vary", "popup_spread", "popup_hover_tilt", "popup_hover_zoom", "popup_glitch_s", "popup_flip_s", "popup_feature_size"]), base)]],
        ["Contact & form", [group("Contact details", by(["cta_phone", "cta_email", "cta_subject"]), base),
                            group("Inquiry form (pop-up window)", by(["inquiry_heading", "inquiry_intro", "inquiry_send", "inquiry_thanks"]), base)]],
      ]));
      return;
    }
    main.append(pageGroup);
    if (fields.length) main.append(group("Content", fields, base));
    main.append(...extras);
  }

  // tabs over a view's groups: all of them are built (so nothing is lost switching), one shown.
  // The open tab is remembered per view.
  S.tabs = S.tabs || {};
  function tabbed(key, tabs) {
    const bar = el("div", { class: "tabs", role: "tablist", "aria-label": "Parts of this page" });
    const panels = [], buttons = [];
    let cur = Math.min(S.tabs[key] || 0, tabs.length - 1);
    const select = (k, focus) => {
      cur = S.tabs[key] = k;
      buttons.forEach((b, j) => { b.setAttribute("aria-selected", String(j === k)); b.tabIndex = j === k ? 0 : -1; });
      panels.forEach((pn, j) => { pn.hidden = j !== k; });
      if (focus) buttons[k].focus();
    };
    tabs.forEach(([label, nodes], j) => {
      const id = `tab-${++uid}`;
      const b = el("button", { type: "button", role: "tab", class: "tab", id, "aria-controls": `${id}-panel`, onclick: () => select(j) }, label);
      b.addEventListener("keydown", e => {
        const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (d) { e.preventDefault(); select((cur + d + tabs.length) % tabs.length, true); }
        else if (e.key === "Home" || e.key === "End") { e.preventDefault(); select(e.key === "Home" ? 0 : tabs.length - 1, true); }
      });
      buttons.push(b);
      bar.append(b);
      panels.push(el("div", { role: "tabpanel", class: "tab-panel", id: `${id}-panel`, "aria-labelledby": id }, nodes));
    });
    select(cur);
    return el("div", { class: "tabbed" }, bar, panels);
  }

  // HOME's bulleted list = the pages, in order. Reorder, show or hide them here.
  function pageOrderControl() {
    const box = el("div", { class: "list page-order" });
    let dragFrom = null;
    const moved = () => { renderNav(); draw(); };
    const draw = () => {
      box.replaceChildren();
      const pages = listAt(["pages"]);
      if (!pages.length) box.append(el("p", { class: "empty", text: "No pages yet. Use + New page." }));
      pages.forEach((p, i) => {
        if (!p) return;
        const name = p.label || p.id || `page ${i + 1}`;
        const cb = el("input", { type: "checkbox", checked: !p.hidden, "aria-label": `Show ${name} on HOME` });
        cb.addEventListener("change", () => { setAt(["pages", i, "hidden"], cb.checked ? undefined : true); moved(); });
        const row = el("div", { class: `list-row order-row${p.hidden ? " off" : ""}`, draggable: "true", title: "Drag to reorder" },
          el("span", { class: "grip", "aria-hidden": "true", text: "⠿" }),
          el("span", { class: "order-icon", html: iconSvg(p.icon || "folder") }),
          el("span", { class: "order-label" }, el("b", { text: name }), p.hidden ? el("span", { class: "tag", text: "hidden" }) : null),
          el("label", { class: "switch" }, cb, el("span", { text: "on HOME" })),
          btn("↑", () => { move(["pages"], i, -1); moved(); }, "small icon-btn", `Move ${name} up`),
          btn("↓", () => { move(["pages"], i, 1); moved(); }, "small icon-btn", `Move ${name} down`),
          btn("Edit…", () => show(`page:${i}`), "small"));
        row.addEventListener("dragstart", e => { dragFrom = i; row.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", name); });
        row.addEventListener("dragend", () => { dragFrom = null; row.classList.remove("dragging"); box.querySelectorAll(".drop-before").forEach(r => r.classList.remove("drop-before")); });
        row.addEventListener("dragover", e => { if (dragFrom === null) return; e.preventDefault(); row.classList.add("drop-before"); });
        row.addEventListener("dragleave", () => row.classList.remove("drop-before"));
        row.addEventListener("drop", e => {
          e.preventDefault();
          if (dragFrom === null || dragFrom === i) return;
          const a = listAt(["pages"]).slice(), [it] = a.splice(dragFrom, 1);
          a.splice(dragFrom < i ? i - 1 : i, 0, it);
          setAt(["pages"], a);
          moved();
        });
        box.append(row);
      });
    };
    draw();
    return box;
  }

  function renderPhotos(main) {
    const zone = el("label", { class: "drop" }, el("input", { type: "file", multiple: true, accept: "image/*,.heic,.heif,.tif,.tiff" }),
      el("span", { html: "<b>Add photos</b>: drop them here, or click to choose. They go into your originals folder." }));
    wireDrop(zone, $("input", zone));
    const used = new Map();
    const note = (ref, where) => { if (!ref) return; const i = findImage(ref); if (i) { const k = i.ref + "|" + i.where; used.set(k, [...(used.get(k) || []), where]); } };
    note(getAt(["splash", "logo"]), "splash logo");
    listAt(["pages"]).forEach(p => {
      if (!p) return;
      const n = p.label || p.id;
      note(p.cover, `${n} cover`); note(p.logo, `${n} logo`); note(p.intro_photo, `${n} intro`);
      (p.reel || []).forEach(r => note(typeof r === "string" ? r : r && r.photo, `${n} reel`));
      (p.popup_photos || []).forEach(r => note(typeof r === "string" ? r : r && r.photo, `${n} pop-up`));
      (p.sections || []).forEach(s => note(s && s.photo, n));
      if (p.icon && !S.icons[p.icon]) note(p.icon, `${n} icon`);
    });
    const grid = el("div", { class: "lib-grid", style: "padding:0" });
    for (const [where, label] of [["originals", "Your originals (originals/ folder)"], ["site", "Already on the site (assets/img)"]]) {
      const list = S.images.filter(i => i.where === where);
      grid.append(el("h4", { text: `${label}: ${list.length}` }));
      if (!list.length) grid.append(el("p", { class: "empty", text: where === "originals" ? "Nothing here yet. Add photos above." : "None." }));
      for (const img of list) {
        const u = used.get(img.ref + "|" + img.where);
        grid.append(el("div", { class: "lib-item", title: img.ref },
          el("img", { src: thumbUrl(img.ref), alt: "", loading: "lazy", onerror: e => e.target.replaceWith(el("div", { class: "noimg", text: "no preview" })) }),
          el("span", { text: img.ref }),
          el("small", { style: "color:var(--muted)", text: u ? `used: ${u.join(", ")}` : "not used" })));
      }
    }
    main.append(zone, grid);
  }

  function newPage() {
    let id = prompt("Address for the new page (lowercase letters, numbers and dashes), e.g. videos:", "");
    if (id == null) return;
    id = id.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!id) return;
    const pages = listAt(["pages"]);
    if (pages.some(p => p && (p.id === id || (p.old_names || []).includes(id)))) { alert(`There's already a page at "${id}".`); return; }
    setAt(["pages"], [...pages, { id, label: id, title: id, icon: "folder", type: "message", message: "Under Construction… 🙂" }]);
    show(`page:${pages.length}`);
  }

  /* ---------------- save, report, preview ---------------- */
  async function save(force = false) {
    if (S.saving) return;
    let retry = false;
    S.saving = true;
    $("#btn-save").disabled = true;
    $("#status").textContent = "Saving and applying…";
    try {
      const r = await api("/api/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: S.cfg, base: S.base, force }) });
      if (r.saved) {
        $("#banner").hidden = true;
        S.base = r.hash;
        S.saving = false;
        setDirty(false);
        refreshPreview();
        try { S.images = await api("/api/images"); } catch (e) { /* keep the old list */ }
      }
      report(r);
    } catch (e) {
      if (e.status === 409) {
        retry = confirm("site.toml was changed outside the editor since you opened it.\n\nOK = save your version over it\nCancel = keep the file as it is (then click Reload to see it)");
      } else report({ saved: false, errors: [e.message] });
    } finally {
      S.saving = false;
      setDirty(S.dirty);
    }
    if (retry) await save(true);
  }

  function report(r) {
    const box = $("#report");
    const list = (items, cls) => el("ul", { class: cls }, items.map(t => el("li", {}, el("pre", { text: t }))));
    const errors = r.errors || [], warnings = r.warnings || [], waiting = r.waiting || [];
    const head = !r.saved ? "Not saved" : errors.length ? "Saved, but the build stopped" : warnings.length ? "Saved, with notes" : "Saved and applied";
    const body = el("div", { class: "rbody" });
    if (!r.saved && errors.length) body.append(el("p", { class: "bad", text: "Nothing was changed. Fix these first:" }), list(errors, "bad"));
    else if (errors.length) body.append(list(errors, "bad"));
    if (r.saved) {
      const changed = [...(r.changed || []), ...(r.removed || []).map(x => `removed ${x}`)];
      body.append(el("p", { class: "good", text: changed.length ? `Updated: ${changed.join(", ")}` : "The site already matched; nothing to update." }));
      if ((r.done || []).length) body.append(list(r.done, "good"));
      body.append(el("p", { class: "muted", text: "Commit and push when you're ready to publish." }));
    }
    if (warnings.length) body.append(el("p", { class: "warn", text: "Notes:" }), list(warnings, "warn"));
    if (waiting.length) body.append(el("details", {}, el("summary", { class: "muted", text: `${waiting.length} photo(s) not added yet (gray placeholder boxes)` }), list(waiting, "muted")));
    box.replaceChildren(el("div", { class: "rhead" }, el("span", { text: head }), el("button", { type: "button", class: "btn small", text: "✕", "aria-label": "Close", onclick: () => { box.hidden = true; } })), body);
    box.hidden = false;
    clearTimeout(report.t);
    if (r.saved && !errors.length && !warnings.length) report.t = setTimeout(() => { box.hidden = true; }, 7000);
  }

  function refreshPreview() {
    const frame = $("#frame");
    if (!SITE) return;
    let hash = "";
    if (S.view.startsWith("page:")) { const p = listAt(["pages"])[+S.view.slice(5)]; if (p && !p.hidden && p.id) hash = "#" + p.id; }
    frame.src = `${SITE}?r=${Date.now()}${hash}`;
  }

  // The site doesn't match site.toml (it was changed outside the editor, without applying)
  function showDrift(files) {
    const bar = $("#banner");
    if (!files.length) { bar.hidden = true; return; }
    bar.replaceChildren(
      el("span", {}, el("b", { text: "The site doesn't match site.toml. " }),
        `It was changed without being applied, so the site still shows an older version (${files.join(", ")}).`),
      btn("Apply now", async e => {
        e.target.disabled = true;
        try { const r = await api("/api/apply", { method: "POST" }); report(r); if (!r.errors.length) { bar.hidden = true; refreshPreview(); } }
        catch (err) { report({ saved: false, errors: [err.message] }); }
        finally { e.target.disabled = false; }
      }, "primary small"));
    bar.hidden = false;
  }

  async function load() {
    const main = $("#main");
    try {
      const st = await api("/api/state");
      S.schema = st.schema;
      S.icons = st.icons;
      S.images = st.images;
      S.base = st.hash;
      if (st.parseError) {
        S.cfg = null;
        $("#nav").replaceChildren();
        main.replaceChildren(el("h1", { text: "site.toml has a typo" }),
          el("p", { class: "lede", text: "The editor can't read it until it's fixed. Open site.toml in a text editor, fix the line below, save, then click Reload." }),
          el("pre", { class: "report", style: "position:static;padding:12px;white-space:pre-wrap", text: st.parseError }));
        return;
      }
      S.cfg = st.config || {};
      setDirty(false);
      renderNav();
      renderView();
      showDrift(st.outOfDate || []);
    } catch (e) {
      main.replaceChildren(el("h1", { text: "Couldn't reach the editor" }), el("p", { class: "lede", text: `${e.message}. Is python3 tools/editor.py still running?` }));
    }
  }

  /* ---------------- wiring ---------------- */
  $("#btn-save").addEventListener("click", () => save());
  $("#btn-reload").addEventListener("click", () => { if (!S.dirty || confirm("Throw away your unsaved changes and load site.toml again?")) load(); });
  $("#btn-refresh").addEventListener("click", refreshPreview);
  const site = $("#btn-site");
  if (SITE) site.href = SITE; else site.hidden = true;
  const layout = $(".layout"), pbtn = $("#btn-preview");
  const setPreview = on => {
    layout.classList.toggle("no-preview", !on);
    pbtn.setAttribute("aria-pressed", String(on));
    try { localStorage.setItem("kb-editor-preview", on ? "1" : "0"); } catch (e) { /* private mode */ }
    if (on && !$("#frame").src) refreshPreview();
  };
  pbtn.addEventListener("click", () => setPreview(layout.classList.contains("no-preview")));
  let pref = null;
  try { pref = localStorage.getItem("kb-editor-preview"); } catch (e) { /* private mode */ }
  setPreview(pref === null ? innerWidth > 1100 : pref === "1");
  document.querySelectorAll("[data-size]").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll("[data-size]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    $("#preview").classList.toggle("phone", b.dataset.size === "phone");
  }));
  wireDrop($("#lib-drop"), $("#lib-file"));
  // the preview panel slides in under the top bar on narrow screens, whatever its height
  const top = $(".topbar");
  const setTop = () => document.documentElement.style.setProperty("--topbar-h", top.offsetHeight + "px");
  setTop();
  if (window.ResizeObserver) new ResizeObserver(setTop).observe(top); else addEventListener("resize", setTop);
  addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); if (S.dirty) save(); }
  });
  addEventListener("beforeunload", e => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });
  load();
})();
