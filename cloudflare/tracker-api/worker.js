// The shoot tracker's API, on Cloudflare Workers + D1 (served at https://api.kev-bot.me).
//
//   GET    /track/<code>   public: one client's tracker, as JSON (only someone with the code finds it)
//   PUT    /track/<code>   KBSP Studio: save a tracker (Authorization: Bearer <TRACKER_KEY>)
//   DELETE /track/<code>   KBSP Studio: remove one
//   GET    /track          KBSP Studio: list every tracker (code, name, step, updated)
//   PUT    /track/<code>/files/<name>   KBSP Studio: save a receipt or the signed contract (the
//                                       body is the file; Content-Type pdf/jpeg/png/heic, 20 MB at
//                                       most; X-File-Name: the name it opens under)
//   GET    /track/<code>/files/<name>   public, like the tracker: open that file
//   DELETE /track/<code>/files/<name>   KBSP Studio: remove one (removing a tracker removes its files)
//   GET    /track/<code>/files          KBSP Studio: what is up, { files: { <name>: <sha256> } }
//   <name> is deposit_receipt, final_receipt or signed_contract. Files live in R2 (binding FILES,
//   bucket kbsp-tracker-files) under <code>/<name>; the tracker's "docs" link to them.
//
// The page that shows a tracker is kev-bot.me/track/<code>/ (made by tools/build.py); it reads
// GET /track/<code>. Client details live only in the D1 database, never in the site's repo.
// TRACKER_KEY is a Worker secret; KBSP Studio keeps the same key in its settings.

export const STEPS = ["inquiry", "quote", "contract", "deposit", "planning", "final_payment",
                      "shoot", "editing", "gallery", "review"];
const TEXT = { name: 120, shoot: 60, time: 80, location: 200, package: 120, gallery_by: 60 };
const CODE = /^[a-z0-9]{8,32}$/;
const FILE_NAMES = ["deposit_receipt", "final_receipt", "signed_contract"];
const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic"];
const MAX_FILE = 20 * 1024 * 1024;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name",
  "Access-Control-Max-Age": "86400",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      ...CORS,
    },
  });
}
const fail = (status, error) => json({ error }, status);

async function sameSecret(a, b) {
  // compare hashes, so the time taken says nothing about the key
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}

async function authorized(request, env) {
  const got = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  return Boolean(env.TRACKER_KEY && got) && sameSecret(got, env.TRACKER_KEY);
}

// Check what KBSP Studio sends and keep only the fields the page shows.
export function clean(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "send a JSON object" };
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) {
    const v = raw[k] == null ? "" : String(raw[k]).trim();
    if (v.length > max) return { error: `${k} is longer than ${max} characters` };
    out[k] = v;
  }
  if (!out.name) return { error: "name is missing" };
  out.shoot = out.shoot || "shoot";
  const date = raw.date == null ? "" : String(raw.date).trim();
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "date should look like 2026-06-14" };
  out.date = date;
  const step = raw.step == null ? "inquiry" : String(raw.step);
  if (!STEPS.includes(step) && step !== "complete")
    return { error: `step should be one of ${STEPS.join(", ")}, or complete` };
  out.step = step;
  for (const part of ["links", "notes", "docs"]) {
    const vals = raw[part] == null ? {} : raw[part];
    if (typeof vals !== "object" || Array.isArray(vals)) return { error: `${part} should be an object` };
    out[part] = {};
    for (const [k, v] of Object.entries(vals)) {
      if (!STEPS.includes(k)) return { error: `${part}: unknown step ${k}` };
      const s = v == null ? "" : String(v).trim();
      if (!s) continue;
      if (s.length > (part === "notes" ? 500 : 1000)) return { error: `${part}.${k} is too long` };
      if (part !== "notes" && !/^(https:\/\/|http:\/\/|mailto:|\/)/.test(s))
        return { error: `${part}.${k} should be a web address (https://…)` };
      out[part][k] = s;
    }
  }
  return { data: out };
}

// ---------- files: receipts and the signed contract ----------
async function file(request, env, code, name) {
  if (!CODE.test(code) || !FILE_NAMES.includes(name)) return fail(404, "not found");
  const key = `${code}/${name}`;
  if (request.method === "GET") {
    const obj = await env.FILES.get(key);
    if (!obj) return fail(404, "not found");
    const type = (obj.httpMetadata && obj.httpMetadata.contentType) || "application/octet-stream";
    const shown = String((obj.customMetadata && obj.customMetadata.fileName) || name).replace(/["\\\r\n]/g, "");
    return new Response(obj.body, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `inline; filename="${shown}"`,
        "Cache-Control": "private, max-age=300",
        "X-Robots-Tag": "noindex",
        "X-Content-Type-Options": "nosniff",
        ...CORS,
      },
    });
  }
  if (!(await authorized(request, env))) return fail(401, "missing or wrong key");
  if (request.method === "PUT") {
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!FILE_TYPES.includes(type)) return fail(415, `send ${FILE_TYPES.join(", ")}`);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_FILE) return fail(413, "the file is over 20 MB");
    const fileName = String(request.headers.get("X-File-Name") || "").trim().slice(0, 200);
    const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes));
    await env.FILES.put(key, bytes, { httpMetadata: { contentType: type }, customMetadata: { sha256, ...(fileName ? { fileName } : {}) } });
    return json({ code, name, size: bytes.byteLength });
  }
  if (request.method === "DELETE") {
    const had = !!(await env.FILES.get(key));
    await env.FILES.delete(key);
    return json({ code, name, deleted: had });
  }
  return fail(405, "method not allowed");
}

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

// What is up for a tracker: name -> sha256 of the file, as KBSP Studio last sent it.
async function listFiles(request, env, code) {
  if (!CODE.test(code)) return fail(404, "not found");
  if (request.method !== "GET") return fail(405, "method not allowed");
  if (!(await authorized(request, env))) return fail(401, "missing or wrong key");
  const files = {};
  let cursor;
  do {
    const page = await env.FILES.list({ prefix: `${code}/`, cursor, include: ["customMetadata"] });
    for (const o of page.objects) {
      const name = o.key.slice(code.length + 1);
      if (FILE_NAMES.includes(name)) files[name] = (o.customMetadata && o.customMetadata.sha256) || "";
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return json({ code, files });
}

async function removeFiles(env, code) {
  if (!env.FILES) return;
  let cursor;
  do {
    const page = await env.FILES.list({ prefix: `${code}/`, cursor });
    const keys = page.objects.map((o) => o.key);
    if (keys.length) await env.FILES.delete(keys);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

// ---------- private photo galleries (/gallery/...) ----------
const SLUG = /^[a-z0-9][a-z0-9-]{2,63}$/;
const PHOTO_ID = /^[a-zA-Z0-9._-]{1,80}$/;
const GALLERY_SIZES = ["thumb", "web"];
const GALLERY_TYPES = ["image/jpeg", "image/webp", "image/png"];
const MAX_GALLERY_PHOTO = 15 * 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const galleryBucket = (env) => env.GALLERIES || env.FILES;

export function cleanGallery(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "send a JSON object" };
  const str = (v, max) => (v == null ? "" : String(v).trim()).slice(0, max);
  const title = str(raw.title, 160);
  if (!title) return { error: "title is missing" };
  const driveFolderUrl = str(raw.drive_folder_url, 1000);
  if (driveFolderUrl && !/^https:\/\//.test(driveFolderUrl))
    return { error: "drive_folder_url should start with https://" };
  const scenes = Array.isArray(raw.scenes)
    ? [...new Set(raw.scenes.map((s) => str(s, 60)).filter(Boolean))].slice(0, 40)
    : [];
  if (!Array.isArray(raw.photos)) return { error: "photos should be an array" };
  if (raw.photos.length > 2000) return { error: "too many photos (max 2000)" };
  const seen = new Set();
  const photos = [];
  for (const p of raw.photos) {
    if (!p || typeof p !== "object") return { error: "each photo must be an object" };
    const id = str(p.id, 80);
    if (!PHOTO_ID.test(id)) return { error: `invalid photo id: ${id}` };
    if (seen.has(id)) return { error: `duplicate photo id: ${id}` };
    seen.add(id);
    const w = Math.round(Number(p.w) || 0);
    const h = Math.round(Number(p.h) || 0);
    if (w <= 0 || h <= 0) return { error: `photo ${id} needs positive w and h` };
    photos.push({
      id,
      name: str(p.name || `${id}.jpg`, 160),
      scene: str(p.scene, 60),
      w,
      h,
      exif: str(p.exif, 160),
      drive_id: str(p.drive_id, 120),
    });
  }
  return {
    data: {
      title,
      date: str(raw.date, 40),
      location: str(raw.location, 160),
      note: str(raw.note, 1000),
      cover_id: str(raw.cover_id, 80) || (photos[0] ? photos[0].id : ""),
      drive_folder_url: driveFolderUrl,
      expires_at: str(raw.expires_at, 40),
      theme: str(raw.theme, 32),
      scenes,
      photos,
    },
  };
}

async function galleryPhoto(request, env, slug, id, url) {
  if (!SLUG.test(slug) || !PHOTO_ID.test(id)) return fail(404, "not found");
  const size = url.searchParams.get("size") || "web";
  if (!GALLERY_SIZES.includes(size)) return fail(400, "size must be thumb or web");
  const bucket = galleryBucket(env);
  if (!bucket) return fail(500, "storage not configured");
  const key = `galleries/${slug}/${size}/${id}`;

  if (request.method === "GET") {
    const obj = await bucket.get(key);
    if (!obj) return fail(404, "not found");
    const type = (obj.httpMetadata && obj.httpMetadata.contentType) || "image/jpeg";
    const shown = String((obj.customMetadata && obj.customMetadata.fileName) || `${id}.jpg`).replace(/["\\\r\n]/g, "");
    const disp = url.searchParams.get("dl") === "1" ? "attachment" : "inline";
    return new Response(obj.body, {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `${disp}; filename="${shown}"`,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Robots-Tag": "noindex",
        "X-Content-Type-Options": "nosniff",
        ...CORS,
      },
    });
  }
  if (!(await authorized(request, env))) return fail(401, "missing or wrong key");
  if (request.method === "PUT") {
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!GALLERY_TYPES.includes(type)) return fail(415, `send ${GALLERY_TYPES.join(", ")}`);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_GALLERY_PHOTO) return fail(413, "the photo is over 15 MB");
    const fileName = String(request.headers.get("X-File-Name") || "").trim().slice(0, 200);
    await bucket.put(key, bytes, {
      httpMetadata: { contentType: type },
      customMetadata: fileName ? { fileName } : {},
    });
    return json({ slug, id, size, sizeBytes: bytes.byteLength });
  }
  return fail(405, "method not allowed");
}

async function galleryFavorites(request, env, slug) {
  if (!SLUG.test(slug)) return fail(404, "not found");
  if (request.method === "POST") {
    const row = await env.DB.prepare("SELECT data FROM galleries WHERE slug = ?").bind(slug).first();
    if (!row) return fail(404, "gallery not found");
    let raw;
    try { raw = await request.json(); } catch { return fail(400, "send JSON"); }
    const name = raw && raw.name != null ? String(raw.name).trim() : "";
    const email = raw && raw.email != null ? String(raw.email).trim() : "";
    const note = raw && raw.note != null ? String(raw.note).trim().slice(0, 1000) : "";
    if (!name || name.length > 120) return fail(400, "please enter your name");
    if (!email || email.length > 200 || !EMAIL_RE.test(email)) return fail(400, "please enter a valid email");
    if (!Array.isArray(raw.photo_ids)) return fail(400, "photo_ids must be an array");
    const gallery = JSON.parse(row.data);
    const valid = new Set((gallery.photos || []).map((p) => p.id));
    const picked = [...new Set(raw.photo_ids.map((x) => String(x)).filter((id) => valid.has(id)))];
    if (!picked.length) return fail(400, "pick at least one favorite photo");
    const created = new Date().toISOString();
    const res = await env.DB.prepare(
      "INSERT INTO gallery_favorites (slug, name, email, note, photo_ids, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
    ).bind(slug, name, email, note, JSON.stringify(picked), created).run();
    const id = (res.meta && res.meta.last_row_id) || 0;
    return json({ ok: true, id, count: picked.length, created }, 201);
  }
  if (request.method === "GET") {
    if (!(await authorized(request, env))) return fail(401, "missing or wrong key");
    const { results } = await env.DB.prepare(
      "SELECT id, name, email, note, photo_ids, created FROM gallery_favorites WHERE slug = ? ORDER BY created DESC"
    ).bind(slug).all();
    const submissions = (results || []).map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      note: r.note,
      photo_ids: JSON.parse(r.photo_ids || "[]"),
      created: r.created,
    }));
    return json({ slug, submissions });
  }
  return fail(405, "method not allowed");
}

async function galleryVisitors(request, env, slug) {
  if (!SLUG.test(slug)) return fail(404, "not found");
  if (request.method === "POST") {
    const row = await env.DB.prepare("SELECT slug FROM galleries WHERE slug = ?").bind(slug).first();
    if (!row) return fail(404, "gallery not found");
    let raw;
    try { raw = await request.json(); } catch { return fail(400, "send JSON"); }
    const name = raw && raw.name != null ? String(raw.name).trim() : "";
    if (!name || name.length > 120) return fail(400, "please enter your name");
    const created = new Date().toISOString();
    const res = await env.DB.prepare(
      "INSERT INTO gallery_visitors (slug, name, created) VALUES (?1, ?2, ?3)"
    ).bind(slug, name, created).run();
    const id = (res.meta && res.meta.last_row_id) || 0;
    return json({ ok: true, id, name, created }, 201);
  }
  if (request.method === "GET") {
    if (!(await authorized(request, env))) return fail(401, "missing or wrong key");
    const { results } = await env.DB.prepare(
      "SELECT id, name, created FROM gallery_visitors WHERE slug = ? ORDER BY created DESC"
    ).bind(slug).all();
    return json({ slug, visitors: results || [] });
  }
  return fail(405, "method not allowed");
}

async function removeGalleryFiles(env, slug) {
  const bucket = galleryBucket(env);
  if (!bucket) return;
  let cursor;
  do {
    const page = await bucket.list({ prefix: `galleries/${slug}/`, cursor });
    const keys = page.objects.map((o) => o.key);
    if (keys.length) await bucket.delete(keys);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

async function handleGallery(request, env, url) {
  const gp = url.pathname.match(/^\/gallery\/([^/]+)\/photo\/([^/]+)$/);
  if (gp) return galleryPhoto(request, env, gp[1].toLowerCase(), gp[2], url);

  const gf = url.pathname.match(/^\/gallery\/([^/]+)\/favorites\/?$/);
  if (gf) return galleryFavorites(request, env, gf[1].toLowerCase());

  const gv = url.pathname.match(/^\/gallery\/([^/]+)\/visitors\/?$/);
  if (gv) return galleryVisitors(request, env, gv[1].toLowerCase());

  const gm = url.pathname.match(/^\/gallery(?:\/([^/]+))?\/?$/);
  if (!gm) return fail(404, "not found");
  const slug = gm[1] ? gm[1].toLowerCase() : "";

  if (!slug) {
    if (request.method !== "GET") return fail(405, "method not allowed");
    if (!(await authorized(request, env))) return fail(401, "missing or wrong key");
    const { results } = await env.DB.prepare(
      "SELECT g.slug, json_extract(g.data, '$.title') AS title, json_array_length(g.data, '$.photos') AS photo_count, " +
      "(SELECT COUNT(*) FROM gallery_favorites f WHERE f.slug = g.slug) AS favorites_count, " +
      "(SELECT COUNT(*) FROM gallery_visitors v WHERE v.slug = g.slug) AS visitors_count, g.updated " +
      "FROM galleries g ORDER BY g.updated DESC"
    ).all();
    return json({ galleries: results || [] });
  }
  if (!SLUG.test(slug)) return fail(404, "not found");

  if (request.method === "GET") {
    const row = await env.DB.prepare("SELECT data, updated FROM galleries WHERE slug = ?").bind(slug).first();
    if (!row) return fail(404, "not found");
    return json({ slug, updated: row.updated, ...JSON.parse(row.data) });
  }

  if (!(await authorized(request, env))) return fail(401, "missing or wrong key");

  if (request.method === "PUT") {
    let raw;
    try { raw = await request.json(); } catch { return fail(400, "send JSON"); }
    const { data, error } = cleanGallery(raw);
    if (error) return fail(400, error);
    const updated = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO galleries (slug, data, updated) VALUES (?1, ?2, ?3) " +
      "ON CONFLICT(slug) DO UPDATE SET data = excluded.data, updated = excluded.updated"
    ).bind(slug, JSON.stringify(data), updated).run();
    return json({ slug, updated, ...data });
  }

  if (request.method === "DELETE") {
    const r = await env.DB.prepare("DELETE FROM galleries WHERE slug = ?").bind(slug).run();
    await env.DB.prepare("DELETE FROM gallery_favorites WHERE slug = ?").bind(slug).run();
    await env.DB.prepare("DELETE FROM gallery_visitors WHERE slug = ?").bind(slug).run();
    await removeGalleryFiles(env, slug);
    return json({ slug, deleted: (r.meta && r.meta.changes) > 0 });
  }
  return fail(405, "method not allowed");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/" || url.pathname === "/health") return json({ ok: true });

    if (url.pathname === "/gallery" || url.pathname.startsWith("/gallery/")) {
      return handleGallery(request, env, url);
    }

    const f = url.pathname.match(/^\/track\/([^/]+)\/files\/([^/]+)$/);
    if (f) return file(request, env, f[1].toLowerCase(), f[2]);
    const l = url.pathname.match(/^\/track\/([^/]+)\/files\/?$/);
    if (l) return listFiles(request, env, l[1].toLowerCase());
    const m = url.pathname.match(/^\/track(?:\/([^/]+))?\/?$/);
    if (!m) return fail(404, "not found");
    const code = m[1] ? m[1].toLowerCase() : "";

    if (!code) {
      if (request.method !== "GET") return fail(405, "method not allowed");
      if (!(await authorized(request, env))) return fail(401, "missing or wrong key");
      const { results } = await env.DB.prepare(
        "SELECT code, json_extract(data, '$.name') AS name, json_extract(data, '$.step') AS step, updated FROM trackers ORDER BY updated DESC"
      ).all();
      return json({ trackers: results });
    }
    if (!CODE.test(code)) return fail(404, "not found");

    if (request.method === "GET") {
      const row = await env.DB.prepare("SELECT data, updated FROM trackers WHERE code = ?").bind(code).first();
      if (!row) return fail(404, "not found");
      return json({ code, updated: row.updated, ...JSON.parse(row.data) });
    }

    if (!(await authorized(request, env))) return fail(401, "missing or wrong key");

    if (request.method === "PUT") {
      let raw;
      try { raw = await request.json(); } catch { return fail(400, "send JSON"); }
      const { data, error } = clean(raw);
      if (error) return fail(400, error);
      const updated = new Date().toISOString();
      await env.DB.prepare(
        "INSERT INTO trackers (code, data, updated) VALUES (?1, ?2, ?3) " +
        "ON CONFLICT(code) DO UPDATE SET data = excluded.data, updated = excluded.updated"
      ).bind(code, JSON.stringify(data), updated).run();
      return json({ code, updated, ...data });
    }

    if (request.method === "DELETE") {
      const r = await env.DB.prepare("DELETE FROM trackers WHERE code = ?").bind(code).run();
      await removeFiles(env, code);
      return json({ code, deleted: (r.meta && r.meta.changes) > 0 });
    }
    return fail(405, "method not allowed");
  },
};
