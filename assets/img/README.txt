Photos for the site go here, but don't copy camera files in directly.
Run the optimizer on a folder of originals (kept OUTSIDE this repo):

  python3 tools/optimize-images.py ~/Pictures/kev-bot-originals

It writes web-sized, metadata-free copies here (NAME.jpg plus smaller
NAME.480w.jpg / .960w.jpg / .1440w.jpg copies) and lists them in sizes.json.
Phones automatically get a smaller copy. Don't edit sizes.json by hand.

Then use a photo by swapping a placeholder box for:
  <div class="ph"><img src="/assets/img/NAME.jpg" alt="Describe the photo"></div>

splash-logo.png is the boot screen logo (see CUSTOMIZING.md).
