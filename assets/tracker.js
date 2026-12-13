/* ==========================================================
   kev_bot.me: the shoot tracker. /track/<code>/ is the one page /track/index.html
   (see _redirects); this reads <code> from the address, loads that client's details
   from the tracker API (cloudflare/tracker-api) and shows them. KBSP Studio keeps
   the details up to date. /track/example/ shows made-up details.
   ========================================================== */
(function () {
  "use strict";
  const config = JSON.parse(document.getElementById("track-config").textContent);
  const STEPS = config.steps;
  const app = document.getElementById("track-app");
  const $ = (id) => document.getElementById(id);

  const esc = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const safeUrl = (u) => /^(https?:\/\/|mailto:|\/)/i.test(u || "") ? u : "";

  // the code: /track/<code>/  (or ?c=<code>, for testing the page on its own)
  function codeFromAddress() {
    const q = new URLSearchParams(location.search).get("c");
    if (q) return q.toLowerCase();
    const m = location.pathname.match(/\/track\/([^/]+)\/?$/);
    return m && m[1] !== "index.html" ? decodeURIComponent(m[1]).toLowerCase() : "";
  }

  function firstName(name) {
    return String(name || "").trim().split(/\s*(?:&|,|\band\b)\s*|\s+/)[0] || "there";
  }

  function parseDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  }
  function longDate(d) {
    return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  }
  function countdown(d) {
    const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((d.getTime() - today) / 864e5);
    return days > 1 ? `(in ${days} days)` : days === 1 ? "(tomorrow!)" : days === 0 ? "(today!)" : "";
  }

  function icsLink(t, d) {
    const ymd = (x) => x.toISOString().slice(0, 10).replace(/-/g, "");
    const next = new Date(d.getTime() + 864e5);
    const x = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
    const desc = [t.time, t.package].filter(Boolean).join(" · ");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//kev-bot.me//tracker//EN", "BEGIN:VEVENT",
      `UID:${t.code}@kev-bot.me`, `DTSTAMP:${ymd(d)}T000000Z`, `DTSTART;VALUE=DATE:${ymd(d)}`, `DTEND;VALUE=DATE:${ymd(next)}`,
      "SUMMARY:" + x(`${t.shoot} with kev_bot's shots!`)];
    if (t.location) lines.push("LOCATION:" + x(t.location));
    if (desc) lines.push("DESCRIPTION:" + x(desc));
    lines.push("END:VEVENT", "END:VCALENDAR");
    return "data:text/calendar;charset=utf-8," + encodeURIComponent(lines.join("\r\n") + "\r\n");
  }

  function footer(shoot) {
    const reach = [];
    if (config.email) {
      const href = `mailto:${config.email}?subject=${encodeURIComponent("About my " + shoot)}`;
      reach.push(`<a href="${esc(href)}">${esc(config.email)}</a>`);
    }
    if (config.phone) reach.push(`<a href="tel:${esc(config.phone.replace(/[^0-9+]/g, ""))}">${esc(config.phone)}</a>`);
    $("track-foot").innerHTML = (reach.length ? `<p>Questions? ${reach.join(" · ")}</p>` : "") + '<p><a href="/">kev-bot.me</a></p>';
  }

  function message(sub, html) {
    $("track-sub").textContent = sub;
    app.innerHTML = `<p class="track-msg">${html}</p>`;
    footer("shoot");
  }

  function render(t) {
    const shoot = t.shoot || "shoot";
    const n = STEPS.length;
    const keys = STEPS.map((s) => s.key);
    const at = t.step === "complete" ? n : Math.max(0, keys.indexOf(t.step));
    const links = t.links || {}, notes = t.notes || {}, docs = t.docs || {};

    document.title = `your ${shoot} · kev_bot's shots!`;
    $("track-title").textContent = `kev_bot's shots! · your ${shoot}`;
    $("track-hello").textContent = `hey ${firstName(t.name)}!`;
    $("track-sub").textContent = `Here's where your ${shoot} is at.`;

    // the shoot's details
    const facts = [];
    const d = parseDate(t.date);
    if (d) facts.push(["date", `${esc(longDate(d))} <span class="track-countdown">${esc(countdown(d))}</span>`]);
    for (const [k, label] of [["time", "time"], ["location", "where"], ["package", "package"]])
      if (t[k]) facts.push([label, esc(t[k])]);
    let details = "";
    if (facts.length) {
      const rows = facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("");
      let cal = "";
      if (d && at < keys.indexOf("editing")) {
        const file = (shoot.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "shoot") + "-kev-bot.ics";
        cal = `<a class="track-cal" href="${esc(icsLink(t, d))}" download="${esc(file)}">add to calendar</a>`;
      }
      details = `<section class="track-card" aria-label="Your ${esc(shoot)}"><dl class="track-facts">${rows}</dl>${cal}</section>`;
    }

    // the steps
    const items = STEPS.map((s, i) => {
      const state = i < at ? "done" : i === at ? "now" : "next";
      let text = state === "done" ? s.done : state === "now" ? s.now : "";
      text = esc(text);
      if (s.key === "editing" && state === "now" && t.gallery_by)
        text += ` Your gallery should be ready by ${esc(t.gallery_by)}.`;
      const link = safeUrl(links[s.key]);
      const doc = state === "done" && s.doc ? safeUrl(docs[s.key]) : "";
      let btn = "";
      if (doc) {
        // its paperwork, once it's done: the signed contract, a receipt
        btn = `<a class="track-link" href="${esc(doc)}" target="_blank" rel="noopener noreferrer">${esc(s.doc)}</a>`;
      } else if (link && s.action && state !== "next") {
        const label = state === "now" ? s.action : s.key === "gallery" ? "open your gallery" : "view";
        const cls = state === "now" || s.key === "gallery" ? "btn track-btn" : "track-link";
        const ext = link.startsWith("/") ? "" : ' target="_blank" rel="noopener noreferrer"';
        btn = `<a class="${cls}" href="${esc(link)}"${ext}>${esc(label)}</a>`;
      }
      const note = notes[s.key] && state !== "next" ? `<p class="track-note">${esc(notes[s.key])}</p>` : "";
      const said = { done: "done", now: "current step", next: "coming up" }[state];
      return `<li class="track-step is-${state}"${state === "now" ? ' aria-current="step"' : ""}>
        <span class="track-mark" aria-hidden="true">${state === "done" ? "✓" : i + 1}</span>
        <div class="track-text"><h3>${esc(s.name)}<span class="sr-only"> (${said})</span></h3>${text ? `<p>${text}</p>` : ""}${btn}${note}</div>
      </li>`;
    }).join("");
    const pct = Math.round((100 * Math.min(at, n)) / n);
    const status = at >= n ? "all done. Thank you!" : `step ${at + 1} of ${n}: ${STEPS[at].name}`;
    let updated = "";
    const u = t.updated ? new Date(t.updated) : null;
    if (u && !isNaN(u)) updated = `<p class="track-updated">updated ${esc(u.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }))}</p>`;

    app.innerHTML = `${details}
      <section class="track-progress" aria-label="Progress">
        <p class="track-status">${esc(status)}</p>
        <div class="track-bar" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${Math.min(at, n)}"><span style="width: ${pct}%"></span></div>
        <ol class="track-steps">${items}</ol>${updated}
      </section>`;
    footer(shoot);
  }

  async function start() {
    const code = codeFromAddress();
    if (code === "example") return render(config.example);
    const email = config.email ? ` or email <a href="mailto:${esc(config.email)}">${esc(config.email)}</a>` : "";
    if (!/^[a-z0-9]{8,32}$/.test(code))
      return message("Hmm, this link isn't quite right.", `Check the link I sent you${email}.`);
    app.innerHTML = '<p class="track-msg">Loading…</p>';
    let res;
    try {
      res = await fetch(`${config.api}/track/${code}`, { cache: "no-store", referrerPolicy: "no-referrer" });
    } catch (e) {
      return message("Couldn't load your tracker.", `Check your connection and reload the page${email}.`);
    }
    if (res.status === 404)
      return message("Hmm, I can't find this tracker.", `Check the link I sent you${email}.`);
    if (!res.ok)
      return message("Couldn't load your tracker.", `Try again in a minute${email}.`);
    render(await res.json());
  }

  start();
})();
