// Tests for the tracker API: node --test cloudflare/tracker-api/worker.test.js
// D1 and R2 are small in-memory stand-ins with just what the routes use.
import test from "node:test";
import assert from "node:assert/strict";
import worker, { clean } from "./worker.js";

const KEY = "test-key";

function fakeD1() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      let args = [];
      const q = {
        bind: (...a) => { args = a; return q; },
        async first() {
          if (/^SELECT data, updated FROM trackers WHERE code/.test(sql)) return rows.get(args[0]) || null;
          throw new Error("fake D1: " + sql);
        },
        async run() {
          if (/^INSERT INTO trackers/.test(sql)) { rows.set(args[0], { data: args[1], updated: args[2] }); return { meta: { changes: 1 } }; }
          if (/^DELETE FROM trackers WHERE code/.test(sql)) { const had = rows.delete(args[0]); return { meta: { changes: had ? 1 : 0 } }; }
          throw new Error("fake D1: " + sql);
        },
        async all() {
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

const env = () => ({ TRACKER_KEY: KEY, DB: fakeD1(), FILES: fakeR2() });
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
