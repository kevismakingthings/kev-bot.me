# Customizing kev-bot.me

Where everything lives, and what to change. Three files do most of the work:

- `index.html`: the boot screen and the HOME window
- `assets/style.css`: looks, colors and window animation timings
- `assets/site.js`: the **SETTINGS** block at the very top (BIOS text, boot and typing timings, background colors)

**Seeing your changes:** run `python3 -m http.server 8000` in the site folder and open http://localhost:8000.
Repeat visits in the same tab boot about 3x faster. To watch the full first-visit boot again, open a new private window.

---

## 1. Splash screen logo

- **File:** `assets/img/splash-logo.png`. Replace it with your logo and keep the same file name.
  To use a different file name, change `data-src` on `<canvas class="splash-logo">` near the bottom of
  `index.html`, and the matching `<link rel="preload" … as="image">` line in its `<head>`.
- **Shape:** square works best. Transparent areas show the black screen behind it.
- **Size:** small pixel art (about 48–128 px wide) gives the pixel-by-pixel drawing effect, because each
  pixel is drawn one at a time and then scaled up with crisp edges. A large, detailed image also works.
  It's scaled down smoothly, and the drawing looks more like a top-to-bottom wipe.
- **How big it shows on screen:** 62% of the smaller screen side, at most 400px (`createSplash` in `assets/site.js`).

## 2. BIOS screen text

In `assets/site.js`, at the top: `SETTINGS.biosText`.

| Setting | What it is |
| --- | --- |
| `title` | First line (white) |
| `copyright` | Second line; `{year}` becomes the current year |
| `board` | Yellow line |
| `cpu` | "Main Processor" line |
| `memoryLabel`, `memoryKB` | The memory count-up line and the number it counts to |
| `drives` | The "Detecting…" lines: `["label", "what it finds"]`. Add or remove as many as you like |
| `starting` | Last line before the splash |
| `setupLocked` | Shown if someone presses DEL |
| `biosId` | Bottom line; `{date}` becomes today's date |

In `index.html`, inside `<div id="bios">`:
- **"Press DEL to run SETUP, ESC to skip"** is the `<p>` in `.bios-foot`.
- **The ASCII logo** (top right on desktop) is the `<pre class="bios-logo">` block. Keep it plain text;
  wrap words in `<b>` to make them yellow.

Keep lines under about 45 characters so they don't wrap on phones.

## 3. HOME window title and contents

All in `index.html`, inside `<main id="home">`:

- **Title bar:** `<span class="title">HOME</span>`
- **Big heading:** "hi, i’m kev_bot" appears **twice**: in the `sr-only` span (what screen readers read)
  and in the visible span. Change both.
- **The typed ending** (`.` `?` `...` `!`): `data-typing='[".", "?", "...", "!"]'`. Use any list of short
  strings, with double quotes inside. Typing speed: `SETTINGS.typing` in `assets/site.js`.
- **Page list:** one `<li>` per page:
  ```html
  <li><span class="bullet" aria-hidden="true"></span><a href="/about/" data-page="about">about</a></li>
  ```
  The link text is the label in the list. The window's own title bar shows the title from that page's
  file (`<span class="title">` near its top), and the browser tab uses the file's `<title>`. `href` is the
  page's folder. `data-page` is the window's id, which shows in the address bar as `/#about`.
  - **To add a page:** copy a page folder (for example `music/`), change its `<title>`, its title bar text and the
    `location.replace("/#music")` line to the new id, then add a matching `<li>`. It can have a title-bar
    icon too (see section 4).
- **Instagram menu:** `<ul class="tray-menu" id="ig-menu">`. Each `<li>` holds the account link and the name
  shown (music / photo / skate) after its little icon.
- **Email:** in the email `.tray-item`, the address appears four times: the icon's `href` and `aria-label`,
  plus the drop-down label's `href` and text. The photos page also has email buttons
  (`mailto:` links in `kbsp/index.html`).
- **Browser tab title:** `<title>` in the `<head>`.
- **HOME window width:** `.home-window` in `assets/style.css`.

## 4. HOME title-bar icon

- It's the small `<svg class="title-icon">` just before `HOME` in `index.html`.
  To use an image instead, replace that whole `<svg>…</svg>` with:
  ```html
  <img class="title-icon" src="/assets/img/home-icon.png" alt="">
  ```
  Use a square PNG, 16–32px, shown at 19px. The site waits for it to load, so the HOME window's pixel
  effects include it.
- **Subpage window icons:** `ICONS` in `assets/site.js`, one per page id. Each can be an image too:
  `about: '<img class="title-icon" src="/assets/img/about-icon.png" alt="">',`
- **Browser tab icon:** `assets/favicon.svg`

## 5. Replacing the placeholder images

Every gray striped box is a placeholder, like this:

```html
<div class="ph tall" role="img" aria-label="Placeholder for family2-1.jpg"><span>family2-1.jpg</span></div>
```

**Step 1: make web copies of your photos.** Keep your full-resolution originals in a folder outside the
site, for example `~/Pictures/kev-bot-originals/`. Don't put camera files straight into the repo; they're
huge and would make the site slow. Then, from the site folder, run:

```bash
python3 tools/optimize-images.py ~/Pictures/kev-bot-originals
```

For each photo, this writes into `assets/img/` a main copy (`NAME.jpg`, longest side 1800px) and
smaller copies (`NAME.480w.jpg`, `NAME.960w.jpg`, `NAME.1440w.jpg`). It lists them in
`assets/img/sizes.json`; don't edit that file by hand. The copies:

- are turned the right way up and converted to standard web colors
- have hidden metadata removed: camera info, dates and **GPS location**
- are usually 50–300 KB instead of several MB

File names are simplified: `IMG 2041 (1).JPG` becomes `img-2041-1.jpg`. Run it again any time you add
photos; it skips ones that haven't changed. Your originals are never modified.

- **A photo shown large** (like the about cover): give it a bigger main copy with
  `python3 tools/optimize-images.py --long 2400 ~/Pictures/kev-bot-originals/cover.jpg`.
  It remembers that size on later runs.
- **Needs:** Pillow. On Ubuntu: `sudo apt install python3-pil`. iPhone `.heic` photos also need
  `python3 -m pip install --user pillow-heif`. Camera RAW files: export them as JPEG first.

**Step 2: put the photo in the page.** Swap the box's inside for an `<img>`. Keep the box's classes and
drop `role` and `aria-label`:

```html
<div class="ph tall"><img src="/assets/img/family2-1.jpg" alt="Describe the photo"></div>
```

The box keeps its size and shape, and the photo fills it, cropped to fit. **Phones get a smaller copy
automatically:** when a window opens, the site measures each photo's box and loads the smallest copy
that's still sharp on that screen. A phone never downloads the full-size file for a small tile.

Where the placeholders are:

| Page | Placeholder |
| --- | --- |
| `about/index.html` | The cover photo behind "GOING WITHOUT KNOWING" (use `--long 2400` for this one) |
| `kbsp/index.html` | 12 photos in the scrolling reel (one row): `tall` is portrait (3:4), `wide` is landscape (3:2). Add each photo once; the loop copies them itself. Add or remove slots freely |
| `kbsp/index.html` | Your photo next to the intro (`intro-photo`) |
| `tinker/index.html` | `lightsbrain.jpg` |

**Photos page logo:** the heading at the top of the photos page is the image `assets/img/kbsp_logo.png`
(the `<h1 class="shots-logo">` line in `kbsp/index.html`; its `alt` text is what screen readers say). To
change it, replace that file. If the new logo has different proportions, set the `width` and `height` on
that `<img>` to its pixel size, which keeps the layout steady while it loads. Crop away any empty
transparent margin first, so the logo doesn't push the reel down. Its on-screen size is `.shots-logo img`
in `assets/style.css`.

**Photo viewer:** clicking (or tapping) a reel photo opens it on its own in a viewer window on top of the
photos page. The window takes the photo's exact shape, so the photo fills it with no bars around it, as big
as fits on the screen. It shows the full-size copy (`NAME.jpg`) and uses the photo's `alt` text as its title.
There's nothing to set up: every photo in the reel works automatically. The photos page lives in the `kbsp/` folder and opens at `/#kbsp`. Old `/gallery/`,
`/photos` and `/#photos` links still lead there.

**Intro text (photos page):** replace the bracketed text inside `<div class="intro-box">`, then remove the
`intro-box` class to drop the dashed outline.

**Client deliveries:** full-resolution files for clients belong in a gallery service (Pixieset, SmugMug,
a shared Drive folder), not on the website.

## 6. Animation timings

| What | Where | Now |
| --- | --- | --- |
| Subpage window: opening (scales up from 0% at the center) | `--win-open` in `assets/style.css` (`:root`) | `.64s` |
| Subpage window: closing (scales back down to 0%) | `--win-close` | `.44s` |
| The dimmed, pixelated scene behind the window + its shadow and grain | follow the two above automatically | — |
| BIOS screen | `SETTINGS.biosMs` in `assets/site.js` | `1800` ms |
| Splash logo (drawing + hold + fade to black) | `SETTINGS.splashMs` / `splashHoldMs` | `1800` / `300` ms (same as `biosMs` = an even split) |
| Later visits in the same session | `SETTINGS.repeatVisitSpeed` (fraction of the time) | `0.3` |
| After the splash: screen fades up from black while HOME pixel-fades, fades and scales in | `SETTINGS.homeEnterMs` | `500` ms |
| Typing in the HOME heading | `SETTINGS.typing` | type 170, erase 100, hold 1300 ms |
| Background ring pulse / color drift | `SETTINGS.background.ringSpeed` / `spin` | `0.3`/s / `0.6`°/s |
| Grain flicker | `.backdrop-grain` animation in `assets/style.css` | `.64s` per cycle |
| Photo viewer opening / closing | follows `--win-open` / `--win-close` | — |
| Photo reel speed | `.reel-track` animation in `assets/style.css` (bigger = slower) | `240s` per loop |
| Instagram / email drop-downs | `.tray-menu` transitions in `assets/style.css` | `.28s` open, `.16s` close |

Times in CSS are in seconds (`.4s`); in `SETTINGS` they're in milliseconds (`400`).
Visitors whose device asks for reduced motion automatically get simpler, calmer versions.

## 7. Bonus: colors and fonts

- **Window theme (olive):** the variables at the top of `assets/style.css`: `--frame`, `--frame-edge`,
  `--titlebar`, `--select`, and so on.
- **Background colors:** `SETTINGS.background.centerHue` and `edgeHue`, positions on the color wheel
  from 0 to 360. Roughly: 0 red, 30 orange, 60 yellow, 120 green, 150 mint, 200 sky blue, 240 blue,
  280 purple, 330 pink.
- **Shadow behind open windows:** `.backdrop-fade::before`, and `--fade` on `#backdrop`, in `assets/style.css`.
  `--fade` controls where the shadow and grain start and how they build up toward the bottom.
- **Fonts:** `--font-ui`, `--font-title`, `--font-pixel` and `--font-bios` in `assets/style.css`.
  The font files are in `assets/fonts/`.
