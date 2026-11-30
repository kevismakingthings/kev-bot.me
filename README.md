# kev-bot.me

Website for kev_bot. A static site styled like an early-2000s desktop: no build
step, so publish this folder as-is (Netlify or Cloudflare Pages).

## How it fits together

| File | What it is |
| --- | --- |
| `index.html` | The desktop: BIOS boot screen, background, and the HOME window |
| `about/`, `music/`, `gallery/` (photos), `skate/`, `tinker/` | Each page's content. The homepage loads these into pop-out windows. |
| `404.html` | "Page not found" error dialog |
| `assets/style.css` | All styles: window chrome, BIOS screen, page content |
| `assets/site.js` | Boot screen, animated background, pixel effects, windows |
| `assets/fonts/` | Pixelify Sans + VT323 (SIL Open Font License) |
| `assets/img/` | Put real photos here |

## Editing a page

Open the page's file (for example `about/index.html`) and edit what's inside
`<div class="page …" data-page-content>`. That block is exactly what appears in
the window. Visiting `/about/` directly redirects to `/#about`, which opens the
homepage with that window already open.

To add a page: copy one of the page folders, change its title and the
`location.replace("/#…")` line, then add a matching link to the list in
`index.html` (`<a href="/newpage/" data-page="newpage">`). A title-bar icon
can be added in the `ICONS` list in `assets/site.js`.

## Instagram + email icons

They're at the bottom of the HOME window in `index.html` (look for
`class="tray"`). Each Instagram account is one `<li>` in the menu; change the
link or the name (music / photo / skate) there. The email address appears twice
in the email block (the icon link and its drop-down label).

## Boot screen + splash logo

Loading shows a quick BIOS screen (about 20% of the time), then the splash
logo, drawn pixel by pixel (row by row, left to right) as the site loads.
The logo is `assets/img/splash-logo.png`, currently an 80x80 placeholder that
says "logo coming soon :)". To use a real logo, replace that file with a
square PNG (or change `data-src` on `.splash-logo` in `index.html`). Small
pixel-art sizes (around 48-128px) look best: each pixel is drawn one at a
time and shown scaled up with crisp edges. Timings are `SPLASH_MS` and
`SPLASH_HOLD` in `assets/site.js`.

## Images

Keep full-resolution originals outside the repo and run
`python3 tools/optimize-images.py ~/Pictures/kev-bot-originals`. It writes
web-sized, metadata-free copies to `assets/img/` (plus smaller copies that
phones load automatically). Then swap each placeholder
`<div class="ph" …><span>name.jpg</span></div>` for
`<div class="ph"><img src="/assets/img/name.jpg" alt="Describe the photo"></div>`.
Details in CUSTOMIZING.md, section 5.

## Run it locally

    python3 -m http.server 8000

then open http://localhost:8000. (Opening `index.html` straight from the
file system won't work, because the windows load their content over HTTP.)
