// The shoot tracker's API, on Cloudflare Workers + D1 (served at https://api.kev-bot.me).
//
//   GET    /track/<code>   public: one client's tracker, as JSON (only someone with the code finds it)
//   PUT    /track/<code>   KBSP Studio: save a tracker (Authorization: Bearer <TRACKER_KEY>)
//   DELETE /track/<code>   KBSP Studio: remove one
//   GET    /track          KBSP Studio: list every tracker (code, name, step, updated)
//
// The page that shows a tracker is kev-bot.me/track/<code>/ (made by tools/build.py); it reads
// GET /track/<code>. Client details live only in the D1 database, never in the site's repo.
// TRACKER_KEY is a Worker secret; KBSP Studio keeps the same key in its settings.

export const STEPS = ["inquiry", "quote", "contract", "deposit", "planning", "final_payment",
                      "shoot", "editing", "gallery", "review"];
const TEXT = { name: 120, shoot: 60, time: 80, location: 200, package: 120, gallery_by: 60 };
const CODE = /^[a-z0-9]{8,32}$/;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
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
  for (const part of ["links", "notes"]) {
    const vals = raw[part] == null ? {} : raw[part];
    if (typeof vals !== "object" || Array.isArray(vals)) return { error: `${part} should be an object` };
    out[part] = {};
    for (const [k, v] of Object.entries(vals)) {
      if (!STEPS.includes(k)) return { error: `${part}: unknown step ${k}` };
      const s = v == null ? "" : String(v).trim();
      if (!s) continue;
      if (s.length > (part === "links" ? 1000 : 500)) return { error: `${part}.${k} is too long` };
      if (part === "links" && !/^(https:\/\/|http:\/\/|mailto:|\/)/.test(s))
        return { error: `links.${k} should be a web address (https://…)` };
      out[part][k] = s;
    }
  }
  return { data: out };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/" || url.pathname === "/health") return json({ ok: true });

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
      return json({ code, deleted: (r.meta && r.meta.changes) > 0 });
    }
    return fail(405, "method not allowed");
  },
};
