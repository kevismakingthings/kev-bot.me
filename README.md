# kev-bot.me

Website for kev_bot. A static site styled like an early-2000s desktop, published as-is
(Netlify or Cloudflare Pages).

## Changing the site

All the text, photos, pages and settings are in **`site.toml`**. The easiest way to change it is the
point-and-click editor, which runs only on your computer:

    python3 tools/editor.py

Or edit `site.toml` in a text editor and run `python3 tools/build.py --preview` to apply it and see the
site at http://localhost:8000 (it re-applies every time you save).
Full photos go in `originals/` (never uploaded). The whole guide is in **CUSTOMIZING.md**.

## How it fits together

| File | What it is |
| --- | --- |
| `site.toml` | **Everything you change:** text, photos, pages, boot screen, timings, colors |
| `tools/editor.py`, `tools/editor/` | The local site editor (forms for every setting, photo library, preview) |
| `tools/build.py` | Applies `site.toml`: writes the pages below and makes web copies of photos |
| `tools/sitetoml.py` | Every setting's name and note; writes `site.toml` back for the editor |
| `index.html` | The desktop: BIOS boot screen, background, HOME window *(made by build.py)* |
| `about/`, `music/`, `shots/` (photos) | Each page's window content *(made by build.py)* |
| `404.html`, `_redirects` | "Page not found" dialog, old addresses *(made by build.py)* |
| `assets/style.css` | All styles: window chrome, BIOS screen, page layouts |
| `assets/site.js` | Boot screen, animated background, pixel effects, windows, photo viewer |
| `assets/img/` | Web copies of photos (made by build.py), logos, `sizes.json` |
| `assets/fonts/` | The site's fonts (SIL Open Font License; see its README.txt) |
| `tools/optimize-images.py` | The photo-copy maker that build.py uses (also runs on its own) |
| `tests/` | Browser tests (Chrome, Safari, Firefox; laptop, narrow window, big screen, phones) |
| `.github/workflows/checks.yml` | Runs fast build, syntax, and tracker API checks on PRs and pushes to `main` |
| `.github/workflows/browsers.yml` | Runs full Chromium/WebKit/Firefox Playwright E2E tests on pushes to `main` and manual runs |

The homepage loads each page folder into a pop-out window. Each page also has its own address:
`/about/` is HOME with the about window open over it (and the address stays `/about/`), so search
engines can find every page. Old `/#about` links still work.
Opening `index.html` straight from the file system won't work; use the preview.

## Tests

Pull requests and pushes to `main` run `.github/workflows/checks.yml` (checks pages match
`site.toml`, scripts parse, and tracker API tests pass). Pushes to `main` (and manual runs) also run
`.github/workflows/browsers.yml`, which drives the site in Chrome, Safari (WebKit) and Firefox at
several screen sizes (`tests/e2e/`: the price badge, paging by keys/dots/drags without jumps, the
about section, the pop-up photos, every page loading without script errors). To run them on your
computer:

    cd tests && npm ci && npx playwright install --with-deps && npm test
