import type { Config, Context } from "@netlify/edge-functions";

const API_BASE = "https://api.kev-bot.me";
const SITE_URL = "https://kev-bot.me";
const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;

function escAttr(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function replaceMeta(html: string, attr: "property" | "name", key: string, value: string): string {
  const re = new RegExp(`<meta\\s+${attr}="${key}"\\s+content="[^"]*"\\s*/?>`, "i");
  const tag = `<meta ${attr}="${key}" content="${escAttr(value)}">`;
  return re.test(html) ? html.replace(re, tag) : html.replace("</head>", `  ${tag}\n</head>`);
}

export default async (request: Request, context: Context) => {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/shots\/([^/]+)\/?$/);
  if (!match) return;

  const slug = match[1].toLowerCase();
  if (slug !== "example" && !SLUG_RE.test(slug)) return;

  const response = await context.next();
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("text/html")) return response;

  let title = "";
  let description = "";
  let image = "";
  let width = 0;
  let height = 0;

  if (slug === "example") {
    title = "Rodrigo & Shoko";
    description = "June 14, 2026 · Laguna Beach, CA · 12 photos";
    image = `${SITE_URL}/assets/img/r-s-final-full-res-252.jpg`;
    width = 1800;
    height = 1013;
  } else {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 2500);
      const res = await fetch(`${API_BASE}/gallery/${encodeURIComponent(slug)}`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return response;
      const g = await res.json();
      title = String(g.title || slug);
      const photos = Array.isArray(g.photos) ? g.photos : [];
      const cover = photos.find((p: { id?: string }) => p.id === g.cover_id) || photos[0];
      const parts = [g.date, g.location, photos.length ? `${photos.length} ${photos.length === 1 ? "photo" : "photos"}` : ""].filter(Boolean);
      description = parts.join(" · ") || "Private photo gallery by kev_bot's shots!";
      if (cover && cover.id) {
        image = `${API_BASE}/gallery/${encodeURIComponent(slug)}/photo/${encodeURIComponent(cover.id)}?size=web`;
        width = Number(cover.w) || 0;
        height = Number(cover.h) || 0;
      }
    } catch {
      return response;
    }
  }

  const pageTitle = `${title} · kev_bot's shots!`;
  const pageUrl = `${SITE_URL}/shots/${slug}`;

  let html = await response.text();
  html = html.replace(/<title>[^<]*<\/title>/i, `<title>${escAttr(pageTitle)}</title>`);
  html = replaceMeta(html, "name", "description", description);
  html = replaceMeta(html, "property", "og:site_name", "kev_bot's shots!");
  html = replaceMeta(html, "property", "og:title", pageTitle);
  html = replaceMeta(html, "property", "og:description", description);
  html = replaceMeta(html, "property", "og:url", pageUrl);
  html = replaceMeta(html, "name", "robots", "noindex, nofollow");
  if (image) {
    html = replaceMeta(html, "property", "og:image", image);
    html = replaceMeta(html, "property", "og:image:alt", title);
    html = replaceMeta(html, "name", "twitter:image", image);
  }
  if (width && height) {
    html = replaceMeta(html, "property", "og:image:width", String(width));
    html = replaceMeta(html, "property", "og:image:height", String(height));
  } else {
    html = html.replace(/<meta\s+property="og:image:(?:width|height)"[^>]*>\s*/gi, "");
  }

  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(html, { status: response.status, headers });
};

export const config: Config = {
  path: "/shots/*",
  onError: "bypass",
};
