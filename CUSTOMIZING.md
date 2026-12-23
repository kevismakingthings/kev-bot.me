# Customizing kev-bot.me

Everything you'd want to change is in **one file: `site.toml`**. That covers all the text, every photo,
the pages and their order, the boot screen, the Instagram and email links, timings, colors and fonts.
Change it with the point-and-click **site editor**, or in any text editor. Either way, one command
applies it to the site.

## The site editor (easiest)

From the site folder, run:

```bash
python3 tools/editor.py
```

Your browser opens the editor at http://localhost:8001. It runs only on your computer: nothing on your
network or the internet can reach it, and it isn't part of the published site.

- **Every setting** has its own form: HOME, each page, the boot screen, timing, background, colors and
  fonts. Text boxes, color pickers, hue sliders, icon pickers and lists you can reorder.
- **Pages:** add one (**+ New page**), change a page's layout, hide one ("Hide this page" keeps its
  content for later), or delete it. The **HOME window** view lists every page in HOME's order: drag the
  rows (or use ↑ ↓) to reorder the bulleted list, and tick or untick **on HOME** to show or hide a page.
- **Photos:** **Choose…** or **+ Add photos…** opens your photo library. Drop new photos in to add them to
  `originals/`. In the photos page's reel, drag the cards to change the order.
- **Save & apply** (or Ctrl+S / ⌘S) writes `site.toml` and builds the site, then shows what happened. A
  mistake (like a bad email address) is caught *before* anything is saved. The preview on the right shows
  the site as last saved.
- Then commit and push as usual.

The editor saves `site.toml` in its standard layout, so notes you typed into it yourself aren't kept (the
explanations of every setting are). The version from before each save is kept as `site.toml.bak`. If
`site.toml` was changed in a text editor while the editor was open, it asks before saving over it.
Ctrl+C in the terminal stops the editor.

If `site.toml` was changed without being applied (in a text editor, or by git), the site still shows the
older version: a hidden page can still be on HOME, for example. The editor checks this when it opens,
and a yellow bar offers **Apply now**. (`python3 tools/build.py --check` tells you the same.)

## The routine (with a text editor)

1. **Photos:** put your full-size photos in the **`originals/`** folder, next to `site.toml` (make the
   folder the first time). That folder is never uploaded, so camera files are fine there.
2. **Edit `site.toml`** in any text editor (VS Code, TextEdit in plain-text mode, Notepad…).
3. **Preview** from the site folder:
   ```bash
   python3 tools/build.py --preview
   ```
   Your browser opens the site at http://localhost:8000. Every time you save `site.toml` (or add a photo
   to `originals/`) it's applied again, so just refresh the browser. Press Ctrl+C when you're done.
   To apply it once without the preview: `python3 tools/build.py`.
4. **Publish:** commit and push everything that changed (`site.toml`, the page files and `assets/img/`)
   as usual. Netlify publishes it.

**What you need:** Python 3. Python 3.11 or newer works as-is; older versions also need
`python3 -m pip install --user tomli`. Making photo copies needs Pillow:
`python3 -m pip install --user pillow` (on Ubuntu: `sudo apt install python3-pil`).
The script tells you if something's missing.

## Writing in site.toml

| You want | Write |
| --- | --- |
| Text | `title = "about"` (always in quotes) |
| Long text, several paragraphs | between `"""` and `"""`; a blank line starts a new paragraph |
| Bold, italic, a link (in text) | `**bold**`, `*italic*`, `[my music](https://…)` |
| A list | `["engagements", "weddings"]`, a comma after each item |
| A note to yourself | start the line with `#` |
| A time | numbers ending in `_ms` are milliseconds: 1000 = 1 second |

Every setting has a note next to it in the file explaining what it does.

## Photos

Use a photo anywhere in `site.toml` by its file name in `originals/`, for example
`{ photo = "IMG_2041.JPG", alt = "Sam and Alex at the lake" }` in the photos page's reel. When you build:

- It makes web copies in `assets/img/`: a main copy (longest side 1800px) plus smaller copies that phones
  load automatically. They're turned the right way up, converted to standard web colors, and stripped
  of camera info, dates and **GPS location**. Names are simplified (`IMG 2041 (1).JPG` becomes
  `img-2041-1.jpg`), but you always refer to the photo by its original name.
- It only does this once per photo. Replace the original with a new version (same name) and it's redone.
- **A photo that isn't there yet** shows as a gray placeholder box with its file name, and the build lists
  it under "Photos not added yet". So you can set up a page first and add the photos later.
- **Reel shape:** a reel photo is `"tall"` (3:4) or `"wide"` (3:2). Leave `shape` out and it follows the
  photo. Set it to crop a photo to the other shape.
- **The photos page is four full-window sections**, one under the other: the reel, what I shoot (with the
  prices), reviews and about me. (The inquiry form is a window that pops up.) Scrolling, swiping or dragging slides to the next one and snaps it into place (a short drag
  springs back). Each section animates as it arrives: the reel's photos pop in again; the shoot photo
  settles from a slight zoom as the heading drops in and the price badge slides in; the about
  photo comes in from the left and its text from the right. A dot for each at the top right jumps to it; pointing at a dot shows the section's name.
  The names are `hero_title`, `services_heading`, `reviews_heading` and `about_tab`. In the
  editor: the photos page's **1–4** tabs.
  - **The window has a dark background**: dark gray and dark orange gradients with film grain on top.
    Set it with the photos page's `bg_*` settings (in the editor: the photos page's **Background** group):
    `bg_style` is `"ember"` (an orange glow in the center fading to charcoal), `"dusk"` (a glow rising from
    the bottom left, a fainter one top right), `"spot"` (a warm spotlight from above with an ember-colored
    floor) or `"flat"` (just the gray); `bg_gray` and `bg_orange` are its two colors (#hex); `bg_glow` is how
    far the orange spreads (0.3 tight … 1 … 2 wide); `bg_grain` is the film grain (0 none … 1 heavy). The
    page's text is light, so keep both colors dark. The inquiry window and the review cards stay light.
  - **The pop-ups:** the bookings ticker (`hero_ticker`) is a link to the inquiry form. The prices card
    under the dial closes with a click or tap anywhere but the card, its badge and the dial's arrows and
    names. A review longer than about 7 lines (6 on a phone) is cut short with a fade and "read more...",
    which opens the whole review in its own XP window. Each review types itself out line by line as the
    section arrives (in about 1.6 seconds).
  - **your logo** sits big and centered at the top of the first section, above the reel. Sliding to
    the next section, it fades away, drifting up a little; the other sections have no logo. Back at the
    top it fades back in. It's above everything (so are the dots).
  - **your email and phone on the logo's left** (`cta_email`, `cta_phone`; first section only, tap to
    email / call; under the logo on a phone, where there's no room beside it).
  - **icons on the logo's right** (first section only; they slide away with it): instagram (opening
    `instagram_url`), portfolio (`portfolio_url`), both in a new tab, and email (writing to `cta_email`, with
    `cta_subject` as the subject), then a **Book a shoot** text button that opens the inquiry form (only with a form;
    `book_label`, "Book a shoot", is its label; the same button is under the reviews and the about me text). `instagram_label` / `portfolio_label`
    are the icon names, shown when you point at them and read out by screen readers; leave a name
    or link empty to hide that item. In a row beside
    the logo, or under it on a phone.
  - **the reel:** its photos fill the window under the logo, down to near its bottom. They glide to the
    left; when the page opens, the reel slides in from the window's right side and eases into its glide,
    the photos popping in one after another. As a photo leaves the window (from half of it past the side),
    it goes blocky and loses its color; coming in, the other way round. With `border_text` set (below),
    the photos move at the same speed as that text, and pointing at the reel slows both right down.
    (`reel_speed`, seconds per photo, only sets the speed when the page has no `border_text`.)
  - **what I shoot:** a full-width photo with a dial along the bottom: a big wheel whose top edge shows,
    the current name level in the middle and the others leaning away around the rim, with
    `services_heading` ("what I shoot") just above it. Each entry in `services` is
    `{ name = "weddings", photo = "IMG_2041.JPG" }`: the name sits on the dial, and its photo fills the section
    once the dial stops on it (it wipes in from the top-left corner). The dial moves in steps: it rests on
    each item, then clicks to the next, looping forever. Visitors turn it by dragging or swiping left and
    right (with some resistance), a sideways trackpad swipe, the left/right arrow keys, or the arrow buttons
    at either end; dragging up or down still slides to the next section. Order in the list = order on the
    dial, with a photo picker for each in the editor. Long names shrink to fit narrow windows.
    **Phone photos:** add `photo_mobile = "IMG_2042.JPG"` to an entry (in the editor: the **phone** picker
    under its name) and phones, and tablets held upright, show that photo instead. Their screens are tall,
    so a tall photo usually fits better. Each screen only downloads the photo it shows.
  - **more photos:** a small round badge at the top left of the what-I-shoot photo with Pic-Time's camera
    icon (`assets/img/pic-time.png`, in white). It links to `portfolio_url` in a new tab; pointing at it
    slides out `more_photos_label` ("More photos here!"). On a phone it's just the icon (a tap opens the
    portfolio). `""` (or no `portfolio_url`) hides it.
  - **prices:** a badge under the dial and a caret (^): the lowest price of the kind of shoot in
    the middle of the dial, as you wrote it (`from $1200`), decoding in as the dial turns (`text_decode_ms`).
    Pressing it slides up a dark card above the dial with that kind's details (the photo dims behind it).
    Turning the dial while it's open keeps it open, and the new details decode in (`text_decode_ms`); the dial doesn't
    move on by itself until it's closed. The badge again, or Esc, closes it.
    Each `[[pages.pricing]]` block is a price card (`name`, `note`, and `items` rows of
    `["what it is", "price"]`; an empty row is left out), and each entry in `services` says which one it shows:
    `pricing = "sessions"`. Several can share a card; without one, it shows no prices ("ask me" on the badge).
    If you rename a card, pick it again for its kinds of shoot (the build warns you). `pricing_intro` is
    optional small print under all of them, above the "book a shoot…" button (it opens the inquiry form with that kind of shoot already picked); `pricing_notes` (deposit, travel…) shows
    at the bottom of the inquiry form, under "Good to know". `kev-bot.me/shots/#pricing` opens the page with
    the prices out.
  - **about me:** your intro (`intro_heading`, big, and `intro_text` under it, on a soft card when
    `intro_outline` is on), filling the window. The text is in a code-style font (`font_intro` in
    `[theme]`: six are built in, listed there) and types itself out, each letter decoding through a few
    random symbols, over about a second when you arrive; moving on, every line un-types at once. Your business phone and email (`cta_phone`,
    `cta_email`, `cta_subject`, the editor's **Contact details**) are used by the email icon by the
    logo, the inquiry form and the order-tracking page.
  - **about me's pop-up photos** (`popup_photos`, the editor's **pop-up photos** group): arriving at
    about me, they pop up one after another at random spots scattered evenly over the screen (in and
    around the window), each growing in place with a little stretch and settle while it sharpens out of
    big pixels, and with a shadow, as if lifted off the screen. They keep clear of the text, the logo,
    the dots and each other. Point at one and it zooms in a little and tilts toward the pointer (on a touch screen: press and
    drag on it to tilt it); click it to see it full
    size in the photo viewer. Moving to another section (or
    closing the window) pixelates them away. Every visit they land somewhere new.
    Each is `{ photo = "…", alt = "…" }` like the reel. Each keeps its own shape (its width to height);
    `shape` ("tall" / "wide") only shapes a placeholder. `always = true` keeps one in even when
    `popup_count` (how many at once; 0 = all) picks a few at random. `feature = true` (the logo) puts
    one on the right of the heading instead, popping up before the rest (phones too, smaller there):
    `popup_feature_size` is its height in heading letters. It's 3D with a slightly rounded edge, gently
    swaying, with a metallic sheen that moves as it tilts; it tilts but doesn't zoom, and doesn't open. The rest: `popup_size` (the
    biggest they get, in pixels, on a 1440 x 900 screen; bigger screens get bigger ones; where there
    isn't room they come out a little smaller, or are left out), `popup_size_vary`, `popup_spread`
    (0 = fully random, 1 = evenly scattered over the screen), `popup_hover_tilt` and `popup_hover_zoom`.
    They stay put once they're in; now and then (on average every `popup_glitch_s` seconds, each on its
    own) one glitches for a moment, with a little static and jitter (`popup_glitch_ms`). On computers the
    photos window is a bit smaller than the others to leave room for them. On phones the text sits at
    the top, and one photo (the first `always = true` one) pops up big and centered under the blurb, hanging out
    past the window's bottom edge (as big as the room under the text allows; on a screen too short for the blurb
    the text can scroll clear of it). All the others pop up too, smaller, scattered around the text like on a
    computer. Every `popup_flip_s` seconds the big one and a random small one glitch (`popup_flip_ms`) and
    swap photos, instantly. Tap any of them to see it full size.
  - **inquiry form** (`inquiry_heading`, "book a shoot"; `""` = no form and no inquire button): name,
    email, phone, kind of shoot (the dial's list, plus "something else"), date, where, a message, and how
    they heard about you (optional: it tells you where bookings come from). Name, email and message are required. `inquiry_intro` is an optional line above it, `inquiry_send` the
    send button, `inquiry_thanks` what replaces the form once it's sent. It's sent without leaving the page;
    if sending fails, it says so (with your email) and keeps what was typed.
    **Where inquiries go: Netlify Forms.** Netlify picks the form up when it deploys (the form is called
    "inquiry"). Each one sent shows in the Netlify dashboard under the site's **Forms** page. To be emailed
    each one: Forms → Form notifications → Add notification → Email notification. If no "inquiry" form
    shows up there after a deploy, turn on form detection on that page and deploy again. A hidden trap
    field catches most spam bots.
- **Visitor counts:** `cloudflare_analytics` in `[seo]` is the token from your Cloudflare Web Analytics
  snippet; see the numbers in the Cloudflare dashboard under Web Analytics. The site is served by Netlify, so
  Cloudflare's "automatic setup" can't count it: the build puts the snippet in the pages instead. Private
  galleries and order-tracking pages are left out. Each visit counts once, for the page it started on (opening
  another window from there isn't counted). `""` turns it off.
- **Phone and email on the photos page:** `cta_phone` and `cta_email` (in the photos page's block, or the
  editor's **Contact details** group) show on the logo's left in the first section, tappable on phones.
  Leave either empty to hide it.
- **`alt`** describes the photo for people using screen readers. In the reel it's also the photo
  viewer's title. Clicking a reel photo opens it full size in a window shaped exactly like the photo.
  Visitors can also drag the reel with the mouse or swipe it with a finger; it glides on its own otherwise.
- The about page's **cover** photo gets a bigger copy (2400px), because it's shown large.
- Photos already in `assets/img/` (made earlier) work by name too, even if their originals aren't in
  `originals/`.
- iPhone `.heic` photos also need `python3 -m pip install --user pillow-heif`. Camera RAW files: export
  them as JPEG first.
- Keep your originals somewhere else? Point `originals = "~/Pictures/kev-bot-originals"` at that folder.
- Client deliveries (full-resolution sets) belong in a gallery service like Pixieset, SmugMug or a shared
  Drive folder, not on the website.

**Splash logo, pixel by pixel:** the splash draws its logo one pixel at a time, so it shows as big pixel-art
blocks when the image is *small*, one image pixel per block (`logo-pixel-blocks.png` is 45×45). A large image
(like a 900×900 SVG) draws as a smooth wipe instead.

**Logos and icons** (the photos page `logo`, the splash `logo`, `favicon`, and any `icon` that's an image)
also go in `originals/` and are used as they are, not resized. The photos page logo gets its empty
see-through border trimmed off automatically, so it sits neatly in the window's top left corner.

## Pages

Each `[[pages]]` block in `site.toml` is one window, listed on HOME in the order they appear.

- **Add a page:** copy a whole block (from `[[pages]]` down to the next one) and change its `id`, `label`
  and content. The `id` is its address (`kev-bot.me/videos/`) and folder name: lowercase letters,
  numbers and dashes.
- **Remove a page:** delete its block, or add `hidden = true` to hide it for now and keep its content
  (that's how skate and tinker are kept). The build deletes its old folder.
- **Rename a page's address:** change `id`, and put the old one in `old_names` so old links still work.
- **Link straight to one of the photos page's sections:** add `#<section>` after the page, e.g. `kev-bot.me/shots/#inquire` opens it on the "book a shoot" form (`book.kev-bot.me` leads there: a redirect rule on Cloudflare).
- **Text around the window:** any page can have one: `border_text = "frame -> feeling"` is repeated
  all the way round the page's window, in big black pixel letters facing the window, as one line that
  bends round the corners and glides clockwise on a loop. It doesn't scale open with the window: as the
  window opens, the text fades in all at once, swelling a touch and bouncing to rest, and it
  fades out quickly as the window closes. Type `->` for an arrow (drawn in pixels to match the
  letters); with arrows, one also goes between repeats, otherwise a space. The window gets smaller to
  leave a band for the text on every side, on computers and phones alike, and the spacing between repeats
  is stretched a touch so they fit exactly with no seam. `border_text = ""` (or none) means no text and a
  full-size window. The photos page has "frame -> feeling" and the music page "I want to...". In the
  editor: each page's **Text around the window** group.
- **Sticker:** any page can have one: `sticker = "kevbotskate.gif"` (a GIF or PNG from `originals/`,
  used as-is so an animated GIF stays animated). It pops out beside the page's window with a little
  stretch and squash as the window opens, and zips back in when it closes. On phones it stands on top of
  the window instead (the window moves down a little to make room). `sticker_size` is its size in pixels
  on a computer, `sticker_alt` describes it for screen readers ("" = just decoration), and `sticker = ""`
  (or no `sticker`) means none. In the editor: each page's **Sticker** group. The about page has one.
- **Layouts** (`type`):
  - `"essay"`: a big cover photo with a heading over it, then text (the about page)
  - `"article"`: sections, each with a heading, text and an optional photo beside it (tinker, hidden for now)
  - `"photos"`: logo and photo reel, what I shoot (with the prices), reviews and about me, as four sections, and the inquiry form (the photos page)
  - `"message"`: one short message, like "Under Construction… 🙂" (music)

## Icons

Built-in title-bar icons: `computer`, `document`, `music`, `camera`, `wheel`, `bulb`, `folder`, `star`,
`heart`. Or use a small square PNG from `originals/`: `icon = "my-icon.png"`.

## Don't edit the generated files

The build writes `index.html`, `404.html`, `_redirects` and each page's `index.html` (`about/`,
`shots/`, …). Each says so at the top. Change `site.toml` instead: edits made directly in those files
get replaced.

If one is edited by hand anyway, the build notices and leaves that file alone, with a warning.
Move the change into `site.toml`, then run `python3 tools/build.py --force` to replace the file.

## Commands

| Command | What it does |
| --- | --- |
| `python3 tools/editor.py` | The point-and-click site editor (opens http://localhost:8001) |
| `python3 tools/build.py` | Apply `site.toml` to the site once |
| `python3 tools/build.py --preview` | Apply it, open the site at http://localhost:8000, re-apply on every save |
| `python3 tools/build.py --preview --port 8080` | The same, on another port |
| `python3 tools/build.py --check` | Only check whether the site matches `site.toml` (changes nothing) |
| `python3 tools/build.py --force` | Also replace files that were edited by hand |

The boot screen is short: the BIOS text, then the splash logo, about 0.6 seconds each (`bios_ms`,
`splash_ms`). On a slow connection the wait is shared evenly: the BIOS holds until about half the site
has loaded, and the splash logo draws the rest. A link straight to a page (kev-bot.me/shots/, or an old kev-bot.me/#about link) skips the boot screen: that page's
window opens as soon as the site has loaded, with HOME waiting behind it.

**Every animation's timing** is in `[timing]` (the editor's **Timing** page): the boot screen, windows
opening, closing and springing back, menus, the grain, hover effects, the photo viewer, the reel's slide-in
and burst, each reel photo popping in (`reel_tile_stagger_ms` is the gap between one photo and the next),
sliding between sections, the dial's rest and click, the photo wipe, about me's pop-up photos (`popup_…_ms`:
the wait, each one popping in, the gap between them, sharpening, the hover zoom, and leaving), and a page's
sticker popping out and zipping back. All in milliseconds; a bigger number is slower. Visitors who ask their device for reduced motion
get the calm versions regardless.

## If something goes wrong

- **"site.toml couldn't be read … (at line 42, column 16)"**: a typo on that line. Usually text without
  quotes around it, a missing comma in a list, or a `"""` text that's missing its closing `"""`.
  Nothing on the site changes until it's fixed.
- **"… isn't a setting the site knows (a typo?)"**: a misspelled setting name. It's ignored; fix the
  spelling.
- **"Edited by hand since the last build"**: see "Don't edit the generated files" above.
- **"needs the Pillow library"** / **"needs … tomli"**: install it as the message says, then run again.
- **My change doesn't show:** check the build ran without a ✗, then refresh the browser. After pushing,
  give Netlify a minute to publish.

## Beyond site.toml

Layout and look (window sizes, spacing, page layouts) are in `assets/style.css`. Behavior (the boot
sequence, background animation, windows, photo viewer) is in `assets/site.js`. You won't need either for
text, photos, pages, timings or colors.

## The shoot tracker (private client pages)

Each client gets their own page at `kev-bot.me/track/<code>/` showing where their shoot is at: the date,
time, place and package (with a countdown and "add to calendar"), a progress bar, and ten steps from
inquiry to review. Done steps get a green check; the current one is highlighted, with its button (sign
the contract, pay the deposit, open your gallery…) and an optional note.

**How it works.** KBSP Studio keeps each job's tracker up to date. It sends the details to the tracker
API, a small Cloudflare Worker at `https://api.kev-bot.me` with its own database (D1, "kbsp-tracker").
The page itself is one file, `track/index.html` (made by the build), plus `assets/tracker.js`, which
reads the code from the address and loads that client's details from the API. So client details are
never in this repo, and a change shows up as soon as KBSP Studio saves it, with no deploy.

- **See how it looks:** `kev-bot.me/track/example/` shows made-up details.
- **The steps:** `inquiry`, `quote`, `contract`, `deposit`, `planning`, `final_payment`, `shoot`,
  `editing`, `gallery`, `review`, or `complete`. Everything before the current step shows as done.
  Their wording is `TRACK_STEPS` in `tools/build.py`.
- **The API's code** is in `cloudflare/tracker-api/` (blocked from the published site). Saving a tracker
  needs the write key (`TRACKER_KEY`, a Worker secret that KBSP Studio also holds). Reading one needs only
  its code, which is random, so only someone with the link finds it.

**Receipts and the signed contract.** Once you make a receipt for the deposit or the final payment in
KBSP Studio, that step's done line gets a "view receipt" link; once the contract is signed (online, or a
scan or photo you attach), the contract step gets "view signed contract". KBSP Studio uploads the files
to the tracker API, which keeps them in an R2 bucket (`kbsp-tracker-files`) under the page's code, and
removes them when they're no longer wanted or the page comes down. The wording is the last field of
`TRACK_STEPS` in `tools/build.py`.

One-time setup on Cloudflare (until then KBSP Studio keeps the pages up to date without the files, and
says the tracker service needs updating), from `cloudflare/tracker-api/`:

1. `npx wrangler r2 bucket create kbsp-tracker-files`
2. `npx wrangler deploy` (the bucket's binding, `FILES`, is already in `wrangler.toml`)

The API's tests: `node --test cloudflare/tracker-api/worker.test.js`.

Privacy: anyone with a client's link can see their page, and open their receipts and signed contract, so keep out of it anything you wouldn't email
the client. Search engines are told not to index the pages, and links out of them don't pass the page's
address on. Deleting the job's tracker in KBSP Studio takes the page down.
