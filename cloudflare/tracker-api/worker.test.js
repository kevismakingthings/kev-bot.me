// Tests for the tracker API: node --test cloudflare/tracker-api/worker.test.js
// D1 and R2 are small in-memory stand-ins with just what the routes use.
import test from "node:test";
import assert from "node:assert/strict";
import worker, { clean } from "./worker.js";

const KEY = "test-key";

function fakeD1() {
  const rows = new Map();
  const galleries = new Map();
  const favs = [];
  const visitors = [];
  let favId = 1;
  let visId = 1;
  return {
    rows,
    galleries,
    favs,
    visitors,
    prepare(sql) {
      let args = [];
      const q = {
        bind: (...a) => { args = a; return q; },
        async first() {
          if (/^SELECT data, updated FROM trackers WHERE code/.test(sql)) return rows.get(args[0]) || null;
          if (/^SELECT data, updated FROM galleries WHERE slug/.test(sql)) return galleries.get(args[0]) || null;
          if (/^SELECT slug FROM galleries WHERE slug/.test(sql)) return galleries.has(args[0]) ? { slug: args[0] } : null;
          if (/^SELECT data FROM galleries WHERE slug/.test(sql)) {
            const g = galleries.get(args[0]);
            return g ? { data: g.data } : null;
          }
          throw new Error("fake D1: " + sql);
        },
        async run() {
          if (/^INSERT INTO trackers/.test(sql)) { rows.set(args[0], { data: args[1], updated: args[2] }); return { meta: { changes: 1 } }; }
          if (/^DELETE FROM trackers WHERE code/.test(sql)) { const had = rows.delete(args[0]); return { meta: { changes: had ? 1 : 0 } }; }
          if (/^INSERT INTO galleries/.test(sql)) { galleries.set(args[0], { data: args[1], updated: args[2] }); return { meta: { changes: 1 } }; }
          if (/^DELETE FROM galleries WHERE slug/.test(sql)) { const had = galleries.delete(args[0]); return { meta: { changes: had ? 1 : 0 } }; }
          if (/^DELETE FROM gallery_favorites WHERE slug/.test(sql)) {
            let removed = 0;
            for (let i = favs.length - 1; i >= 0; i--) {
              if (favs[i].slug === args[0]) { favs.splice(i, 1); removed++; }
            }
            return { meta: { changes: removed } };
          }
          if (/^DELETE FROM gallery_visitors WHERE slug/.test(sql)) {
            let removed = 0;
            for (let i = visitors.length - 1; i >= 0; i--) {
              if (visitors[i].slug === args[0]) { visitors.splice(i, 1); removed++; }
            }
            return { meta: { changes: removed } };
          }
          if (/^INSERT INTO gallery_favorites/.test(sql)) {
            const id = favId++;
            favs.push({ id, slug: args[0], name: args[1], email: args[2], note: args[3], photo_ids: args[4], created: args[5] });
            return { meta: { changes: 1, last_row_id: id } };
          }
          if (/^INSERT INTO gallery_visitors/.test(sql)) {
            const id = visId++;
            visitors.push({ id, slug: args[0], name: args[1], created: args[2] });
            return { meta: { changes: 1, last_row_id: id } };
          }
          throw new Error("fake D1: " + sql);
        },
        async all() {
          if (/FROM galleries g/.test(sql)) {
            return {
              results: [...galleries.entries()].map(([slug, r]) => {
                const d = JSON.parse(r.data);
                return {
                  slug,
                  title: d.title,
                  photo_count: (d.photos || []).length,
                  favorites_count: favs.filter((f) => f.slug === slug).length,
                  visitors_count: visitors.filter((v) => v.slug === slug).length,
                  updated: r.updated,
                };
              }),
            };
          }
          if (/FROM gallery_visitors WHERE slug/.test(sql)) {
            return { results: visitors.filter((v) => v.slug === args[0]).reverse() };
          }
          if (/FROM gallery_favorites WHERE slug/.test(sql)) {
            return { results: favs.filter((f) => f.slug === args[0]).slice().reverse() };
          }
          return { results: [...rows.entries()].map(([code, r]) => ({ code, name: JSON.parse(r.data).name, step: JSON.parse(r.data).step, updated: r.updated })) };
        },
      };
      return q;
    },
  };
}

function fakeR2() {
  const objects = new Map();
  return {
    objects,
    async put(key, body, opts = {}) {
      const bytes = new Uint8Array(body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer());
      objects.set(key, { bytes, httpMetadata: opts.httpMetadata || {}, customMetadata: opts.customMetadata || {} });
      return { key, size: bytes.length };
    },
    async get(key) {
      const o = objects.get(key);
      return o ? { body: o.bytes, size: o.bytes.length, httpMetadata: o.httpMetadata, customMetadata: o.customMetadata } : null;
    },
    async delete(keys) { for (const k of [].concat(keys)) objects.delete(k); },
    async list({ prefix = "", include = [] } = {}) {
      return {
        objects: [...objects.entries()].filter(([k]) => k.startsWith(prefix))
          .map(([key, o]) => ({ key, ...(include.includes("customMetadata") ? { customMetadata: o.customMetadata } : {}) })),
        truncated: false,
      };
    },
  };
}

const env = () => ({ TRACKER_KEY: KEY, DB: fakeD1(), FILES: fakeR2(), GALLERIES: fakeR2() });
const call = (e, method, path, { body, key = KEY, headers = {} } = {}) =>
  worker.fetch(new Request("https://api.kev-bot.me" + path, {
    method,
    body,
    headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers },
  }), e);
const CODE = "abcdefgh23";
const PDF = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 10, 1, 2, 3]);

test("files: put, get and delete with the key", async () => {
  const e = env();
  const put = await call(e, "PUT", `/track/${CODE}/files/deposit_receipt`, {
    body: PDF, headers: { "Content-Type": "application/pdf", "X-File-Name": "KBSP_RECEIPT_NATHAN.pdf" },
  });
  assert.equal(put.status, 200);
  assert.deepEqual(await put.json(), { code: CODE, name: "deposit_receipt", size: PDF.length });
  assert.ok(e.FILES.objects.has(`${CODE}/deposit_receipt`));

  const got = await call(e, "GET", `/track/${CODE}/files/deposit_receipt`, { key: null });
  assert.equal(got.status, 200);
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), PDF);
  assert.equal(got.headers.get("Content-Type"), "application/pdf");
  assert.equal(got.headers.get("X-Robots-Tag"), "noindex");
  assert.equal(got.headers.get("Cache-Control"), "private, max-age=300");
  assert.equal(got.headers.get("Content-Disposition"), 'inline; filename="KBSP_RECEIPT_NATHAN.pdf"');

  const del = await call(e, "DELETE", `/track/${CODE}/files/deposit_receipt`);
  assert.deepEqual(await del.json(), { code: CODE, name: "deposit_receipt", deleted: true });
  assert.equal((await call(e, "GET", `/track/${CODE}/files/deposit_receipt`, { key: null })).status, 404);
});

test("files: a write without the key is refused", async () => {
  const e = env();
  const opts = { body: PDF, headers: { "Content-Type": "application/pdf" } };
  assert.equal((await call(e, "PUT", `/track/${CODE}/files/deposit_receipt`, { ...opts, key: null })).status, 401);
  assert.equal((await call(e, "PUT", `/track/${CODE}/files/deposit_receipt`, { ...opts, key: "wrong" })).status, 401);
  assert.equal((await call(e, "DELETE", `/track/${CODE}/files/deposit_receipt`, { key: null })).status, 401);
  assert.equal(e.FILES.objects.size, 0);
});

test("files: unknown name, bad type and too large are refused", async () => {
  const e = env();
  const pdf = { "Content-Type": "application/pdf" };
  assert.equal((await call(e, "PUT", `/track/${CODE}/files/quote`, { body: PDF, headers: pdf })).status, 404);
  assert.equal((await call(e, "GET", `/track/${CODE}/files/quote`, { key: null })).status, 404);
  assert.equal((await call(e, "PUT", `/track/BAD!/files/deposit_receipt`, { body: PDF, headers: pdf })).status, 404);
  assert.equal((await call(e, "PUT", `/track/${CODE}/files/deposit_receipt`, { body: PDF, headers: { "Content-Type": "text/html" } })).status, 415);
  const big = new Uint8Array(20 * 1024 * 1024 + 1);
  assert.equal((await call(e, "PUT", `/track/${CODE}/files/signed_contract`, { body: big, headers: pdf })).status, 413);
  for (const type of ["image/jpeg", "image/png", "image/heic"])
    assert.equal((await call(e, "PUT", `/track/${CODE}/files/signed_contract`, { body: PDF, headers: { "Content-Type": type } })).status, 200, type);
});

test("clean keeps docs like links", () => {
  const base = { name: "Sam", step: "planning" };
  const ok = clean({ ...base, docs: { deposit: "https://api.kev-bot.me/track/x/files/deposit_receipt?v=12345678", contract: " " } });
  assert.deepEqual(ok.data.docs, { deposit: "https://api.kev-bot.me/track/x/files/deposit_receipt?v=12345678" });
  assert.deepEqual(clean(base).data.docs, {});
  assert.match(clean({ ...base, docs: { deposit: "javascript:alert(1)" } }).error, /docs\.deposit should be a web address/);
  assert.match(clean({ ...base, docs: { nope: "https://x" } }).error, /docs: unknown step nope/);
});

test("DELETE a tracker deletes its files", async () => {
  const e = env();
  const other = "zzzzzzzz22";
  const pdf = { body: PDF, headers: { "Content-Type": "application/pdf" } };
  await call(e, "PUT", `/track/${CODE}`, { body: JSON.stringify({ name: "Sam", step: "deposit" }), headers: { "Content-Type": "application/json" } });
  await call(e, "PUT", `/track/${CODE}/files/deposit_receipt`, pdf);
  await call(e, "PUT", `/track/${CODE}/files/signed_contract`, pdf);
  await call(e, "PUT", `/track/${other}/files/deposit_receipt`, pdf);
  const r = await call(e, "DELETE", `/track/${CODE}`);
  assert.equal((await r.json()).deleted, true);
  assert.deepEqual([...e.FILES.objects.keys()], [`${other}/deposit_receipt`]);
});

test("the page still saves and loads as before", async () => {
  const e = env();
  const put = await call(e, "PUT", `/track/${CODE}`, { body: JSON.stringify({ name: "Sam", step: "deposit", links: { quote: "https://q" } }), headers: { "Content-Type": "application/json" } });
  assert.equal(put.status, 200);
  const got = await (await call(e, "GET", `/track/${CODE}`, { key: null })).json();
  assert.equal(got.name, "Sam");
  assert.deepEqual(got.links, { quote: "https://q" });
});

test("files: the list says what is up, with each file's sha256 (key needed)", async () => {
  const e = env();
  const pdf = { body: PDF, headers: { "Content-Type": "application/pdf", "X-File-Name": "r.pdf" } };
  await call(e, "PUT", `/track/${CODE}/files/deposit_receipt`, pdf);
  await call(e, "PUT", `/track/zzzzzzzz22/files/final_receipt`, pdf);
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", PDF)), (b) => b.toString(16).padStart(2, "0")).join("");
  const r = await call(e, "GET", `/track/${CODE}/files`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { code: CODE, files: { deposit_receipt: sha } });
  assert.equal((await call(e, "GET", `/track/${CODE}/files`, { key: null })).status, 401);
  assert.deepEqual((await (await call(e, "GET", `/track/yyyyyyyy22/files`)).json()).files, {}, "none yet");
  assert.equal((await call(e, "GET", `/track/BAD!/files`)).status, 404);
});

test("gallery: publish, read, upload/serve photos, submit favorites, and delete", async () => {
  const e = env();
  const slug = "rodrigo-shoko-8f2a";
  const manifest = {
    title: "Rodrigo & Shoko",
    date: "2026-06-14",
    location: "Laguna Beach, CA",
    note: "Thank you!",
    drive_folder_url: "https://drive.google.com/drive/folders/abc123",
    scenes: ["Ceremony", "Golden Hour"],
    photos: [
      { id: "p001", name: "RS-001.jpg", scene: "Ceremony", w: 1800, h: 1200, drive_id: "drv1" },
      { id: "p002", name: "RS-002.jpg", scene: "Golden Hour", w: 1200, h: 1800, drive_id: "drv2" },
    ],
  };

  // Unauthenticated PUT rejected
  assert.equal((await call(e, "PUT", `/gallery/${slug}`, {
    body: JSON.stringify(manifest), headers: { "Content-Type": "application/json" }, key: null,
  })).status, 401);

  // Publish gallery
  const put = await call(e, "PUT", `/gallery/${slug}`, {
    body: JSON.stringify(manifest), headers: { "Content-Type": "application/json" },
  });
  assert.equal(put.status, 200);
  const saved = await put.json();
  assert.equal(saved.slug, slug);
  assert.equal(saved.cover_id, "p001");

  // Public GET returns gallery
  const got = await call(e, "GET", `/gallery/${slug}`, { key: null });
  assert.equal(got.status, 200);
  assert.equal((await got.json()).photos.length, 2);

  // Upload thumb & web photo to R2
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const up = await call(e, "PUT", `/gallery/${slug}/photo/p001?size=web`, {
    body: jpg, headers: { "Content-Type": "image/jpeg", "X-File-Name": "RS-001.jpg" },
  });
  assert.equal(up.status, 200);
  assert.ok(e.GALLERIES.objects.has(`galleries/${slug}/web/p001`));

  // Public GET photo with dl=1 sets attachment
  const dl = await call(e, "GET", `/gallery/${slug}/photo/p001?size=web&dl=1`, { key: null });
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get("Content-Disposition"), 'attachment; filename="RS-001.jpg"');
  assert.equal(dl.headers.get("X-Robots-Tag"), "noindex");

  // Friend submits favorites (name + email + photo_ids)
  const badFav = await call(e, "POST", `/gallery/${slug}/favorites`, {
    key: null,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Sam", email: "not-an-email", photo_ids: ["p001"] }),
  });
  assert.equal(badFav.status, 400);

  const okFav = await call(e, "POST", `/gallery/${slug}/favorites`, {
    key: null,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Sam & Alex", email: "sam@example.com", note: "Love these!", photo_ids: ["p001", "bogus"] }),
  });
  assert.equal(okFav.status, 201);
  assert.equal((await okFav.json()).count, 1);

  // Admin reads favorites (unauthenticated blocked)
  assert.equal((await call(e, "GET", `/gallery/${slug}/favorites`, { key: null })).status, 401);
  const favRes = await (await call(e, "GET", `/gallery/${slug}/favorites`)).json();
  assert.equal(favRes.submissions.length, 1);
  assert.equal(favRes.submissions[0].name, "Sam & Alex");
  assert.equal(favRes.submissions[0].email, "sam@example.com");
  assert.deepEqual(favRes.submissions[0].photo_ids, ["p001"]);

  // Admin lists galleries
  const listRes = await (await call(e, "GET", "/gallery")).json();
  assert.equal(listRes.galleries.length, 1);
  assert.equal(listRes.galleries[0].favorites_count, 1);

  // Delete cleans up gallery, favorites, and R2 files
  const del = await (await call(e, "DELETE", `/gallery/${slug}`)).json();
  assert.equal(del.deleted, true);
  assert.equal(e.GALLERIES.objects.size, 0);
  assert.equal((await call(e, "GET", `/gallery/${slug}`, { key: null })).status, 404);
});
