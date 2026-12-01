The site's images. Photos here are web copies made by tools/build.py; don't copy
camera files in directly.

To add photos: put the full-size files in the originals/ folder (next to
site.toml), use them in site.toml by file name, then run

  python3 tools/build.py

It writes NAME.jpg plus smaller NAME.480w/.960w/.1440w.jpg copies here (phones
load the smaller ones) and lists them in sizes.json. Don't edit sizes.json by hand.

Logos (kbsp_logo.png, splash-logo.png) are used as they are. See CUSTOMIZING.md.
