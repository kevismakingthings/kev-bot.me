"""
site.toml's layout: every setting with its label and note, and a writer that saves
settings back as a tidy, commented site.toml. Used by tools/editor.py.

The editor works on site.toml's values; dump() writes them in this standard layout,
with the notes from SCHEMA as comments. Settings this file doesn't know about are kept.
"""
import json
import math
import re


def F(key, kind, label, note="", default=None, help="", **extra):
    d = {"key": key, "kind": kind, "label": label, "note": note, "default": default, "help": help}
    d.update(extra)
    return d


TEXT_HELP = "A blank line starts a new paragraph. **bold**, *italic*, and [link text](https://…) work."

TOP = [
    F("site_name", "text", "Site name", 'the end of browser-tab titles: "about – kev_bot"', "kev_bot"),
    F("email", "text", "Email address", "the email icon on HOME and the photos page buttons"),
    F("originals", "text", "Originals folder",
      'folder with your full-size photos (another path works too, like "~/Pictures/kev-bot-originals")', "originals",
      help="Your full-size photos go here. It's never uploaded."),
]

SECTIONS = [
    {"id": "home", "view": "home", "title": "HOME window", "banner": "HOME window", "fields": [
        F("tab_title", "text", "Browser tab title", "", "hi, i’m kev_bot"),
        F("description", "text", "Description", "what search engines show"),
        F("window_title", "text", "Window title", "", "HOME"),
        F("icon", "icon", "Title-bar icon", "title-bar icon (see ICONS at the bottom)", "computer"),
        F("favicon", "graphic", "Browser-tab icon", '"" = assets/favicon.svg', ""),
        F("heading", "text", "Heading", "", "hi, i’m kev_bot"),
        F("typed_endings", "chips", "Typed endings", "typed after the heading, one after another", [".", "?", "...", "!"]),
        F("instagram", "instagram", "Instagram menu",
          "The Instagram drop-down menu, top to bottom. Delete all lines to hide the icon.", [], above=True,
          help="Top to bottom. Remove them all to hide the Instagram icon."),
    ]},
    {"id": "seo", "view": "seo", "title": "Search & sharing",
     "banner": "Search engines and link previews (what Google and shared links show)", "fields": [
        F("url", "text", "Site address", "the site's main address, nothing after it: search engines and link previews use it", "",
          help="Like https://kev-bot.me. Without it there's no sitemap.xml, no canonical addresses and no picture in link previews."),
        F("share_image", "photo", "Link preview picture",
          'shown when a link to HOME is shared (wide, about 1200 × 630, works best); each page can have its own', "",
          help="Instagram, iMessage, Discord and others show it in the link preview. A page without its own uses its first photo."),
        F("name", "text", "Your name", 'your name for search engines ("" = kev_bot)', "",
          help="Search engines connect it with kev_bot, your Instagram accounts and the photos page."),
        F("area", "text", "Where you shoot", 'the area you take bookings in, like "Orange County, CA" ("" = not said)', "",
          help="Helps people searching for a photographer near them find the photos page."),
        F("cloudflare_analytics", "text", "Visitor counts (Cloudflare)", 'counts visits: the token in your Cloudflare Web Analytics snippet, not a secret ("" = off)', "",
          help="See the numbers in Cloudflare, under Web Analytics. Private galleries and order-tracking pages aren't counted."),
    ]},
    {"id": "splash", "view": "boot", "title": "Splash logo", "banner": "Boot screen: BIOS text, then the splash logo", "fields": [
        F("logo", "graphic", "Splash logo", "square works best; small pixel art (48-128px) draws pixel by pixel", "splash-logo.png"),
    ]},
    {"id": "bios", "view": "boot", "title": "BIOS text", "fields": [
        F("title", "text", "First line", "", "KevBIOS v6.09XP, An Energy Saving Ally"),
        F("copyright", "text", "Copyright line", "{year} = this year"),
        F("board", "text", "Yellow line"),
        F("cpu", "text", "Processor line"),
        F("memory_label", "text", "Memory label", "", "Memory Testing :"),
        F("memory_kb", "int", "Memory count", "the number the memory test counts up to", 524288),
        F("drives", "drives", "Detected drives", '[label, what it "finds"]: add or remove lines freely', []),
        F("starting", "text", "Last line"),
        F("setup_locked", "text", "If someone presses DEL", "shown if someone presses DEL"),
        F("bios_id", "text", "Bottom line", "bottom line; {date} = today"),
        F("footer", "text", "Footer", "<b> = white", "Press <b>DEL</b> to run SETUP, <b>ESC</b> to skip"),
        F("logo", "longtext", "ASCII logo", "Top right on big screens. Keep it plain text; <b>...</b> makes it yellow.",
          above=True, mono=True, rows=6),
    ], "after": "# Keep BIOS lines under about 45 characters so they don't wrap on phones."},
    {"id": "timing", "view": "timing", "title": "Timing", "banner": "Timing (milliseconds: 1000 = 1 second)", "fields": [
        F("bios_ms", "ms", "BIOS screen", "BIOS text (on a slow connection it also holds until about half has loaded)", 600),
        F("splash_ms", "ms", "Splash logo", "splash logo: drawing + hold + fade to black (same as bios_ms = a 50/50 split)", 600),
        F("splash_hold_ms", "ms", "Logo hold", "the finished logo stays up this long (part of splash_ms)", 300),
        F("home_enter_ms", "ms", "HOME appearing", "after the splash: HOME pixel-fades, fades and scales in", 500),
        F("window_open_ms", "ms", "Window opening", "a page window scaling up (the dimmed background follows it)", 640),
        F("window_close_ms", "ms", "Window closing", "a page window scaling back down", 440),
        F("window_spring_ms", "ms", "Window snap-back", "a dragged window springing back to the center", 500),
        F("menu_open_ms", "ms", "Menus opening", "the Instagram / email drop-downs rolling open", 280),
        F("menu_close_ms", "ms", "Menus closing", "  ...and rolling closed", 160),
        F("grain_ms", "ms", "Grain flicker", "one cycle of the grain behind an open window", 640),
        F("hover_ms", "ms", "Hover effects", "buttons, dots and photos reacting to the mouse", 200),
        F("viewer_photo_ms", "ms", "Photo viewer fade", "a full-size photo fading in when it's opened or changed", 300),
        F("reel_enter_ms", "ms", "Reel entrance", "photos page: the reel sliding in from the right edge of the window", 1500),
        F("reel_burst_ms", "ms", "Reel burst", "  its fast start easing into the normal glide", 2200),
        F("reel_tile_ms", "ms", "Reel photo pop-in", "  each photo scaling + sliding in", 600),
        F("reel_tile_stagger_ms", "ms", "Reel pop-in stagger", "  delay between one photo and the next", 150),
        F("section_ms", "ms", "Section scroll", "photos page: sliding from one section to the next", 1100),
        F("section_rise_ms", "ms", "Section content rising", "  the new section's content rising into place", 950),
        F("section_blur_px", "number", "Section motion blur", "  the most blur while sliding to the next section (more when skipping several; 0 = none)", 1.4),
        F("about_type_ms", "ms", "About me typing", "  the about me text typing itself out", 2000),
        F("text_decode_ms", "ms", "Reviews / prices text", "  reviews and prices: their text decoding, every line at once", 650),
        F("dial_rest_ms", "ms", "Dial rest", "what-I-shoot dial: how long it rests on each item", 2800),
        F("dial_step_ms", "ms", "Dial click", "  clicking to the next item", 340),
        F("photo_wipe_ms", "ms", "Photo wipe", "  the new photo wiping in from the top-left", 900),
        F("photo_fade_ms", "ms", "Photo fade-out", "  the old photo fading and losing its color", 900),
        F("popup_delay_ms", "ms", "Pop-up photos: wait", "about me's pop-up photos: wait after reaching the section", 300),
        F("popup_in_ms", "ms", "Pop-up photos: pop in", "  each photo growing in, with its little stretch and settle", 720),
        F("popup_stagger_ms", "ms", "Pop-up photos: stagger", "  delay between one photo and the next", 110),
        F("popup_sharpen_ms", "ms", "Pop-up photos: sharpen", "  each photo sharpening out of big pixels as it grows", 430),
        F("popup_zoom_ms", "ms", "Pop-up photos: hover zoom", "  a photo zooming in when you point at it", 550),
        F("popup_out_ms", "ms", "Pop-up photos: leave", "  pixelating and fading away when you move to another section", 340),
        F("popup_glitch_ms", "ms", "Pop-up photos: glitch", "  one glitch (static and a little jitter)", 200),
        F("popup_flip_ms", "ms", "Pop-up photos: phone switch", "  phones: the glitch that swaps the big photo with a small one", 380),
        F("sticker_in_ms", "ms", "Sticker pop-out", "a page's sticker popping out beside its window", 750),
        F("sticker_out_ms", "ms", "Sticker exit", "  ...and zipping back as the window closes", 260),
        F("typing_type_ms", "ms", "Typing: per letter", "the typed ending after the HOME heading: per letter typed", 170),
        F("typing_erase_ms", "ms", "Typing: per erased letter", "  per letter erased", 100),
        F("typing_hold_ms", "ms", "Typing: hold", "  how long a finished ending stays", 1300),
        F("typing_gap_ms", "ms", "Typing: pause", "  pause before the next one", 320),
    ]},
    {"id": "background", "view": "background", "title": "Animated background", "banner": "Animated background", "fields": [
        F("center_hue", "hue", "Center color", "0-360 around the color wheel. Roughly: 0 red, 30 orange, 60 yellow,", 24),
        F("edge_hue", "hue", "Edge color", "  120 green, 150 mint, 200 sky blue, 240 blue, 280 purple, 330 pink", 150),
        F("spin", "number", "Color drift", "degrees per second both colors slowly drift around the wheel", 0.6, step=0.1),
        F("ring_speed", "number", "Ring pulses", "ring pulses per second", 0.3, step=0.05),
        F("rings", "number", "Rings", "rings from the center to the corners", 2.4, step=0.1),
    ]},
    {"id": "theme", "view": "theme", "title": "Window colors and fonts", "banner": 'Window colors and fonts (any CSS color, like "#8a9e5b")', "fields": [
        F("frame", "css", "Window border", "window border", "#8a9e5b"),
        F("frame_edge", "css", "Border outer edge", "its dark outer edge", "#44541c"),
        F("frame_inner", "css", "Border inner edge", "its inner edge", "#56692a"),
        F("titlebar", "css", "Title bar", "", "linear-gradient(…)", help="A color, or a CSS gradient."),
        F("title_shadow", "css", "Title text shadow", "shadow under title-bar text", "#2f3d0e"),
        F("select", "css", "Highlights", "highlights: hovered list items, focus outlines", "#5e7a2c"),
        F("face", "css", "Window background", "window background", "#ece9d8"),
        F("ink", "css", "Text", "text", "#161616"),
        F("link", "css", "Links", "links", "#0b3ea8"),
        F("font_ui", "font", "Body font", "", ""),
        F("font_title", "font", "Title font", "", ""),
        F("font_pixel", "font", "Heading font", "", ""),
        F("font_dial", "font", "Dial font", "the photos page's turning list", ""),
        F("font_bios", "font", "BIOS font", "", ""),
        F("font_intro", "font", "About-me text font", "the photos page's \"about kev\" blurb (typed out in code style)", ""),
    ]},
    {"id": "not_found", "view": "notfound", "title": '"Page not found" window',
     "banner": '"Page not found" window (someone opens an address that doesn\'t exist)', "fields": [
        F("tab_title", "text", "Browser tab title", "", "Page not found – kev_bot"),
        F("window_title", "text", "Window title", "", "kev_bot.me"),
        F("message", "longtext", "Message", "", "Nothing here… 🙃\nThis page couldn’t be found.", rows=3),
        F("button", "text", "Button", "", "OK"),
    ]},
]

PAGE_TYPES = {
    "essay": "a big cover photo with a heading over it, then text",
    "article": "sections, each with a heading, text and an optional photo",
    "photos": "logo, scrolling photo reel, intro, services, contact",
    "message": 'one short message (like "Under Construction")',
}

PAGE_COMMON = [
    F("id", "id", "Address", "", help="kev-bot.me/this/, and the folder name. Lowercase letters, numbers and dashes. "
                                    "Changing it changes the page's address: put the old one in Old addresses."),
    F("label", "text", "Name on HOME"),
    F("title", "text", "Window title"),
    F("tab_title", "text", "Browser tab title"),
    F("description", "text", "Description", "what search engines and link previews show for this page", "",
      help="One or two sentences, under about 155 characters: what's on the page, in the words people search with."),
    F("share_image", "photo", "Link preview picture", 'shown when a link to this page is shared ("" = its first photo)', ""),
    F("icon", "icon", "Title-bar icon", "", "folder"),
    F("hidden", "bool", "Hidden", "hidden: not on HOME, no page (false = shown)", False,
      help="Hidden pages keep their content here but aren't on the site."),
    F("old_names", "chips", "Old addresses", "", [], help="Old addresses that should still lead here."),
    F("type", "select", "Layout", "", "message", options=list(PAGE_TYPES)),
]

# any page can have a sticker: a GIF or PNG that pops out beside its window when it opens
STICKER_FIELDS = [
    F("sticker", "graphic", "Sticker", 'a GIF or PNG that pops out beside the window when it opens ("" = none)', "",
      blank_before=True,
      help="Pops out beside the window (with a little squash and stretch) as the window opens, and zips back in "
           "when it closes. Used as-is, so an animated GIF stays animated; pixel art stays crisp. On phones it "
           "stands on top of the window."),
    F("sticker_alt", "text", "Sticker description", 'what screen readers say for it ("" = just decoration)', ""),
    F("sticker_size", "number", "Sticker size", "in pixels on a computer (phones show it smaller)", 192, step=8),
]

# any page can have text scrolling around the outside of its window
RING_FIELDS = [
    F("border_text", "text", "Text around the window", 'scrolls around the outside of the window on a loop; -> is an arrow ("" = none)', "",
      blank_before=True,
      help="Repeated all the way around the window, in the space between it and the edge of the screen, letters "
           "facing the window, gliding clockwise. The window gets a little smaller to make room. With -> in it "
           "(\"frame -> feeling\"), an arrow also goes between the repeats; without, a space."),
]

PAGE_FIELDS = {
    "essay": [
        F("cover", "photo", "Cover photo", "the photo behind the heading (gets a bigger web copy)"),
        F("cover_alt", "text", "Cover description", 'describe the photo for screen readers ("" = decoration)'),
        F("heading", "longtext", "Heading", "", rows=3, help="Each line is a line of the big heading."),
        F("text", "longtext", "Text", "", rows=14, help=TEXT_HELP),
    ],
    "article": [
        F("sections", "sections", "Sections", "", []),
    ],
    "photos": [
        F("logo", "graphic", "Logo", "", help="Small, at the top left of the window, and always there while the page is open "
                                               "(click it to go back to the top). Its empty see-through border is cut off "
                                               "automatically. No logo: the description below shows as a text heading.",
          above_note="Your logo: small, at the top left of the window while the page is open (click it: back to\n"
                     "the top). Its empty see-through border is cut off automatically. Without a logo\n"
                     "(logo = \"\"), logo_alt shows as a text heading."),
        F("logo_alt", "text", "Logo description", "what screen readers say for the logo"),
        F("portfolio_label", "text", "Portfolio icon's name", 'shown when you point at its icon, left of the logo ("" hides it)', "portfolio"),
        F("portfolio_url", "text", "Portfolio address", "where the portfolio icon goes (opens in a new tab)", ""),
        F("instagram_label", "text", "Instagram icon's name", 'shown when you point at its icon, left of the logo ("" hides it)', "instagram"),
        F("instagram_url", "text", "Instagram address", "where the instagram icon goes (opens in a new tab)", ""),
        F("book_label", "text", "Book button's text", 'button that opens the inquiry form: beside the icons, under the reviews and under about me ("" hides it)',
          "Book a shoot"),
        F("hero_title", "text", "First section's name", "shown by its dot (top right) when you point at it", "shots"),
        F("hero_ticker", "text", "Ticker text", 'a line of text gliding across between the logo and the reel ("" hides it)', ""),
        F("reel", "reel", "Photo reel", "", [], above_note="The scrolling reel. Click a photo to see it full size.\n"
                                                         "  photo  file name in originals/ (or a web copy already in assets/img)\n"
                                                         "  alt    what's in the photo; also the photo viewer's title\n"
                                                         "  shape  \"tall\" (3:4), \"wide\" (3:2), or leave it out to follow the photo"),
        F("reel_speed", "number", "Reel speed", "seconds per photo (bigger = slower); with border_text set, it matches that text instead", 17, step=1),
        F("bg_style", "select", "Background style", "ember (glow in the center), dusk (glow from the bottom left), spot (light from above) or flat",
          "ember", options=["ember", "dusk", "spot", "flat"],
          optionLabels={"ember": "ember: an orange glow in the center", "dusk": "dusk: a glow rising from the bottom left",
                        "spot": "spot: a spotlight from above", "flat": "flat: just the gray"},
          blank_before=True,
          above_note="The window's background: dark gray and dark orange gradients, with film grain on top.",
          help="The page's text is light, so keep both colors dark."),
        F("bg_gray", "css", "Background gray", "the dark gray (a #hex color)", "#1e1d1e"),
        F("bg_orange", "css", "Background orange", "the dark orange glow (a #hex color)", "#7a3412"),
        F("bg_glow", "number", "Glow size", "how far the orange spreads: 0.3 (tight) … 1 … 2 (wide)", 1, step=0.1),
        F("bg_grain", "number", "Grain", "film grain: 0 = none … 0.5 … 1 = heavy", 0.5, step=0.05),
        F("intro_heading", "text", "Intro heading", "", blank_before=True),
        F("intro_text", "longtext", "Intro text", "", rows=6, help=TEXT_HELP),
        F("intro_outline", "bool", "Card behind the intro", "a soft card behind the intro text (true / false)", True),
        F("about_tab", "text", "About section's name", 'the section with your intro and contact; shown by its dot', "about me"),
        F("popup_photos", "popups", "Pop-up photos", "", [],
          above_note="About me: photos that pop up all around the window (they can go outside it), sharpening out of\n"
                     "pixels. Point at one: it zooms and tilts toward the pointer; click it to see it full size. Now and then\n"
                     "one glitches for a moment. On phones: the first \"always\" one big and centered under the text, the rest small around it; a glitch swaps the big one's photo with a small one's.\n"
                     "  photo    file name in originals/ (or a web copy already in assets/img)\n"
                     "  alt      what's in the photo; also the photo viewer's title\n"
                     "  shape    a placeholder's shape: \"tall\" (3:4) or \"wide\" (3:2) (a photo keeps its own)\n"
                     "  always   true = always one of them, even when popup_count picks a few at random\n"
                     "  feature  true = it pops up first, on the right of the heading (phones too), 3D with a rounded edge and a metallic sheen",
          help="They pop up one after another when you reach the about-me section, keep clear of its text, and "
               "pixelate away when you move on. Each visit they land somewhere new."),
        F("popup_count", "int", "How many at once", "0 = all; fewer = a random few each visit (always ones included)", 0),
        F("popup_size", "number", "Size", "in pixels, the long side on a 1440 x 900 screen (bigger screens: bigger)", 220, step=10),
        F("popup_size_vary", "number", "Size variety", "0 = all the same size; 0.3 = up to 30% smaller or 15% bigger", 0.3, step=0.05),
        F("popup_spread", "number", "How evenly spread", "0 = fully random (clumps allowed) … 1 = evenly spread", 1, step=0.1),
        F("popup_hover_tilt", "number", "Hover tilt", "degrees a photo leans toward the pointer (0 = none)", 14, step=1),
        F("popup_hover_zoom", "number", "Hover zoom", "how big a pointed-at photo gets (1.3 = 30% bigger; 1 = none)", 1.3, step=0.01),
        F("popup_glitch_s", "number", "Glitches", "on average, seconds between one photo's glitches (0 = never)", 15, step=1),
        F("popup_flip_s", "number", "Phones: swap", "phones: seconds between glitches that swap the big photo with a small one", 4, step=0.5),
        F("popup_feature_size", "number", "Featured photo's size", "the featured one (feature = true): its height beside the heading, in heading letters", 1.3, step=0.05),
        F("more_photos_label", "text", "More photos badge", 'what I shoot: a badge at the top left with the Pic-Time icon, linking to portfolio_url; pointing at it shows this ("" hides it)',
          "More photos here!", blank_before=True),
        F("services_heading", "text", "What-I-shoot section's name", "the section with the dial; shown by its dot", "what I shoot",
          blank_before=True, above_note="The page is full-window sections you scroll (or swipe) between, each snapping into place: the\n"
                                        "reel, what I shoot (with the prices), reviews and about me. A dot for each, at the top right. (The inquiry form pops up as a window.)"),
        F("services", "services", "What you shoot (the dial)", "", [],
          above_note="The dial: each kind of shoot, with the big photo shown behind it when it's in the middle.\n"
                     "photo_mobile (optional) is shown instead on phones, and on tablets held upright.\n"
                     "pricing = the name of the price card ([[pages.pricing]], below) the badge under the dial shows for it.",
          help="The dial in the what-I-shoot section, in order. Each one's photo fills the section while it's in the middle. "
               "Each kind can have a second photo for phones (and tablets held upright), which have a tall screen: "
               "a tall photo usually fits better there. Its prices: the card (below) that the badge slides out for it."),
        F("reviews_heading", "text", "Reviews section's name", "testimonials, after what I shoot; shown by its dot", "kind words",
          blank_before=True),
        F("reviews_intro", "longtext", "Reviews intro", "", rows=2, help=TEXT_HELP),
        F("reviews", "reviews", "Reviews", "", [],
          above_note="Reviews from your Google Business Profile, shown as quotes. Only 5-star ones are shown (stars = 5).\n"
                     "  name   who wrote it, as on Google     text   what they wrote (a blank line starts a paragraph)\n"
                     "  shoot  what you shot (optional)       date   when, e.g. \"2026-12\" (optional, not shown)",
          help="Copy them from your Google Business Profile (Reviews). Only the ones with 5 stars are shown. No reviews: no section."),
        F("reviews_link", "text", "All reviews link", 'a link under the quotes, e.g. your Google reviews ("" = none)'),
        F("reviews_link_label", "text", "Its text", "", "read more on Google"),
        F("pricing_heading", "text", "Prices' name", "what screen readers call the prices", "pricing", blank_before=True),
        F("pricing_intro", "longtext", "Pricing intro", "optional small print under every kind of shoot's prices", rows=3, help=TEXT_HELP),
        F("pricing", "pricing", "Price list", "", [],
          help="Each group is one card: a name, a short note, and rows of what it is and what it costs. Each kind of shoot "
               "above picks the card it shows. The badge under the dial shows the lowest price on the card of the kind of shoot in the middle."),
        F("pricing_notes", "lines", "Fine print", "", [], help="Short notes (deposits, travel…), shown at the bottom of the inquiry form, under \"Good to know\"."),
        F("cta_phone", "text", "Business phone", 'left of the logo, and on order tracking ("" hides it)', blank_before=True,
          help="Shown left of the logo in the first section (tap to call) and on the order-tracking page. "
               "Leave it empty to hide it."),
        F("cta_email", "text", "Business email", "left of the logo, the email icon, the form, order tracking (leave out = the site email)",
          help="Shown left of the logo in the first section (tap to email); also where the email icon writes to, "
               "and the address shown if the form fails and on the order-tracking page. Leave it out to use your "
               "site email; empty hides it."),
        F("cta_subject", "text", "Email subject", "the subject those emails start with"),
        F("inquiry_heading", "text", "Inquiry form's title", 'a pop-up window with a form to book a shoot; also its title and the button with the prices ("" = no form)', "book a shoot",
          blank_before=True,
          help="The last section: a form for booking a shoot (name, email, phone, kind of shoot, date, where, and a "
               "message). What people send lands in Netlify (Forms, in the site's dashboard), which can email each one "
               "to you. With a form, the contact button above goes to it. Leave this empty for no form."),
        F("inquiry_intro", "longtext", "Inquiry intro", "a line or two above the form", rows=2, help=TEXT_HELP),
        F("inquiry_send", "text", "Send button", "", "send"),
        F("inquiry_thanks", "longtext", "Thank-you message", "shown once the form is sent", "Thanks! I'll get back to you within a day or two.", rows=2),
    ],
    "message": [
        F("message", "longtext", "Message", "", "Under Construction… 🙂", rows=3),
    ],
}

PRICE_FIELDS = [
    F("name", "text", "Name"),
    F("note", "text", "Note", "", help="One line under the name."),
    F("items", "pairs", "Rows", "", [], help="Each row: what it is, and its price."),
]

SECTION_FIELDS = [
    F("heading", "text", "Heading"),
    F("photo", "photo", "Photo", "optional: shown next to the text"),
    F("photo_alt", "text", "Photo description"),
    F("text", "longtext", "Text", "", rows=8, help=TEXT_HELP),
]

ICON_NAMES = ["computer", "document", "music", "camera", "wheel", "bulb", "folder", "star", "heart"]

HEADER = '''# =============================================================================
#  kev-bot.me: ALL of the site's text, photos and settings, in this one file.
#
#  Edit it here, or with the point-and-click editor:  python3 tools/editor.py
#
#  1. Change anything below and save.
#  2. Apply it, from the site folder:
#         python3 tools/build.py
#     Or preview while you edit (re-applies every time you save; refresh the browser):
#         python3 tools/build.py --preview
#  3. Commit and push as usual. Netlify publishes it.
#
#  HOW TO WRITE THINGS
#    - Text goes in "quotes".
#    - Long text goes between """ and """. A blank line starts a new paragraph.
#      Inside text: **bold**, *italic*, and links like [my music](https://...).
#    - Lists go in [ ], with a comma after each item.
#    - Lines that start with # are notes for you. The site ignores them.
#    - Numbers ending in _ms are milliseconds (1000 = 1 second).
#
#  PHOTOS
#    Put your full-size photos in the  originals/  folder next to this file
#    (it never gets uploaded), then use them below by file name, like
#         photo = "IMG_2041.JPG"
#    The build makes small, fast web copies for the site: rotated upright,
#    location and camera data removed, smaller copies for phones.
#    A photo that isn't there yet shows as a gray placeholder box with its name.
#
#  Logos and icons (logo, icon, favicon) also go in originals/ and are used as-is.
# ============================================================================='''

PAGES_BANNER = '''# -----------------------------------------------------------------------------
#  PAGES: each [[pages]] block is one window, listed on HOME in this order.
#
#    id         its address (kev-bot.me/about/) and folder name. lowercase, no spaces
#    label      its name in the HOME list
#    title      its window's title bar
#    tab_title  the browser tab while it's open
#    icon       title-bar icon (see ICONS at the bottom)
#    hidden     true = not on HOME and no page (its content stays here for later)
#    old_names  old addresses that should still lead here (optional)
#    type       the layout:
#                 "essay"    a big cover photo with a heading over it, then text
#                 "article"  sections, each with a heading, text and an optional photo
#                 "photos"   logo, scrolling photo reel, intro, services, contact
#                 "message"  one short message (like "Under Construction")
#
#  To add a page: copy a whole block, change its id, label and the rest.
#  To remove one: delete its block (or set hidden = true). The build removes its old folder.
# -----------------------------------------------------------------------------'''

ICONS_FOOTER = '''# -----------------------------------------------------------------------------
#  ICONS: built-in ones are
#     computer  document  music  camera  wheel  bulb  folder  star  heart
#  or use an image file from originals/ (a small square PNG), like  icon = "my-icon.png"
# -----------------------------------------------------------------------------'''


# ---------------------------------------------------------------- writing values
BARE = re.compile(r"[A-Za-z0-9_-]+")
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def tkey(k):
    return k if BARE.fullmatch(k) else basic(k)


def basic(s):
    out = s.replace("\\", "\\\\").replace('"', '\\"').replace("\t", "\\t").replace("\n", "\\n").replace("\r", "\\r")
    return '"' + CONTROL.sub(lambda m: "\\u%04x" % ord(m.group()), out) + '"'


def string(s):
    if "\n" in s or "\r" in s:
        return multiline(s)
    if '"' in s and "'" not in s and not CONTROL.search(s) and "\t" not in s:
        return "'" + s + "'"            # readable, no escapes (fonts, HTML bits)
    return basic(s)


def multiline(s):
    if "\\" in s and "'''" not in s and not s.endswith("'") and not CONTROL.search(s) and "\r" not in s:
        return "'''\n" + s + "'''"      # literal: backslashes stay as typed (ASCII art)
    body = s.replace("\\", "\\\\").replace("\r", "\\r")
    body = CONTROL.sub(lambda m: "\\u%04x" % ord(m.group()), body)
    if '"""' in body or body.endswith('"'):
        body = body.replace('"', '\\"')   # rare: quotes that would end the text early
    return '"""\n' + body + '"""'


def number(v):
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    if math.isnan(v):
        return "nan"
    if math.isinf(v):
        return "inf" if v > 0 else "-inf"
    r = repr(float(v))
    return r


def value(v, indent=""):
    if isinstance(v, (bool, int, float)):
        return number(v)
    if isinstance(v, str):
        return string(v)
    if isinstance(v, dict):
        return inline_table(v)
    if isinstance(v, list):
        return array(v, indent)
    return string(str(v))               # dates etc.: kept as text


def inline_table(d):
    if not d:
        return "{}"
    return "{ " + ", ".join(f"{tkey(k)} = {value(x)}" for k, x in d.items()) + " }"


def array(v, indent=""):
    if not v:
        return "[]"
    items = [value(x, indent + "  ") for x in v]
    flat = all(not isinstance(x, (list, dict)) for x in v) and not any("\n" in i for i in items)
    one = "[" + ", ".join(items) + "]"
    if flat and len(one) <= 110:
        return one
    return "[\n" + "".join(f"{indent}  {i},\n" for i in items) + indent + "]"


def line(k, v, note="", indent="", col=42):
    text = f"{indent}{tkey(k)} = {value(v, indent)}"
    if not note:
        return text
    if "\n" in text:
        return f"{indent}# {note.strip()}\n{text}"
    return (text.ljust(col) if len(text) < col else text + "  ") + "# " + note


def emit_fields(out, data, fields, indent="", col=42):
    """Known fields in order (with notes), then anything else, as it was."""
    known = {f["key"] for f in fields}
    for f in fields:
        if f["key"] not in data or f["kind"] in ("sections", "pricing"):   # their own [[pages.…]] blocks
            continue
        if f.get("blank_before"):
            out.append("")
        if f.get("above_note"):
            out.extend(f"{indent}# {x}".rstrip() for x in f["above_note"].split("\n"))
        if f.get("above") and f["note"]:
            out.append(f"{indent}# {f['note']}")
            out.append(line(f["key"], data[f["key"]], "", indent, col))
        else:
            out.append(line(f["key"], data[f["key"]], f["note"], indent, col))
    for k, v in data.items():
        if k not in known and not isinstance(v, dict) and not (isinstance(v, list) and v and all(isinstance(x, dict) for x in v) and k in ("sections", "pricing")):
            out.append(line(k, v, "", indent, col))
    return known


def banner(title):
    return ["# -----------------------------------------------------------------------------",
            f"#  {title}",
            "# -----------------------------------------------------------------------------"]


def dump(data):
    """The whole site.toml, in the standard layout."""
    data = dict(data)
    out = [HEADER, ""]
    top_known = {f["key"] for f in TOP} | {s["id"] for s in SECTIONS} | {"pages"}
    emit_fields(out, {k: v for k, v in data.items() if k in {f["key"] for f in TOP}}, TOP)
    for k, v in data.items():          # unknown top-level plain values
        if k not in top_known and not isinstance(v, dict) and not (isinstance(v, list) and v and isinstance(v[0], dict)):
            out.append(line(k, v))
    out.append("")
    sections = {s["id"]: s for s in SECTIONS}

    def section(sid):
        s = sections[sid]
        d = data.get(sid)
        if not isinstance(d, dict):
            return
        out.append("")
        if s.get("banner"):
            out.extend(banner(s["banner"]))
        out.append(f"[{sid}]")
        emit_fields(out, d, s["fields"], col=42 if sid not in ("timing", "background", "theme") else 28)
        for k, v in d.items():         # unknown sub-tables
            if isinstance(v, dict):
                out.append(f"{tkey(k)} = {inline_table(v)}")
        if s.get("after"):
            out.append(s["after"])
        out.append("")

    section("home")
    section("seo")
    pages = data.get("pages")
    if isinstance(pages, list):
        out.extend(["", PAGES_BANNER])
        for p in pages:
            if not isinstance(p, dict):
                continue
            out.extend(["", "[[pages]]"])
            fields = PAGE_COMMON + PAGE_FIELDS.get(p.get("type"), []) + RING_FIELDS + STICKER_FIELDS
            emit_fields(out, p, fields)
            for k, v in p.items():
                if isinstance(v, dict):
                    out.append(f"{tkey(k)} = {inline_table(v)}")
            secs = p.get("sections")    # article sections: [[pages.sections]] blocks
            if isinstance(secs, list) and secs and all(isinstance(x, dict) for x in secs):
                for sec in secs:
                    out.extend(["", "  [[pages.sections]]"])
                    emit_fields(out, sec, SECTION_FIELDS, indent="  ")
            prices = p.get("pricing")   # photos page price cards: [[pages.pricing]] blocks
            if isinstance(prices, list) and prices and all(isinstance(x, dict) for x in prices):
                out.extend(["", "  # Price list: each [[pages.pricing]] block is one card (services, above, pick theirs by name);",
                            '  # items = rows of ["what it is", "price"].'])
                for g in prices:
                    out.extend(["", "  [[pages.pricing]]"])
                    emit_fields(out, g, PRICE_FIELDS, indent="  ")
        out.append("")
    for sid in ("splash", "bios", "timing", "background", "theme", "not_found"):
        section(sid)
    for k, v in data.items():          # unknown top-level tables
        if k not in top_known and isinstance(v, dict):
            out.extend(["", f"[{tkey(k)}]"])
            emit_fields(out, v, [])
    out.extend(["", ICONS_FOOTER, ""])
    tidy, blanks = [], 0               # at most two blank lines between blocks (text inside values untouched)
    for item in out:
        blanks = blanks + 1 if item == "" else 0
        if blanks <= 2:
            tidy.append(item)
    return "\n".join(tidy)


def schema():
    """Everything the editor needs to draw its forms."""
    return {"top": TOP, "sections": SECTIONS, "pageTypes": PAGE_TYPES, "pageCommon": PAGE_COMMON,
            "pageFields": PAGE_FIELDS, "stickerFields": STICKER_FIELDS, "ringFields": RING_FIELDS, "sectionFields": SECTION_FIELDS, "priceFields": PRICE_FIELDS, "icons": ICON_NAMES, "textHelp": TEXT_HELP}


def to_json(data):
    """site.toml values as JSON-safe data (dates become text)."""
    return json.loads(json.dumps(data, default=str))
