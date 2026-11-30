// Typing effect on the home page: cycles the punctuation after "Hi, I'm Kev_Bot"
(() => {
  const el = document.querySelector("[data-typing]");
  if (!el) return;
  const words = JSON.parse(el.dataset.typing);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) { el.textContent = words[0]; return; }

  const TYPE = 180, ERASE = 110, HOLD = 1300, GAP = 350;
  let w = 0, i = 0, erasing = false;

  function tick() {
    const word = words[w];
    if (!erasing) {
      el.textContent = word.slice(0, ++i);
      if (i === word.length) { erasing = true; return setTimeout(tick, HOLD); }
      return setTimeout(tick, TYPE);
    }
    el.textContent = word.slice(0, --i);
    if (i === 0) { erasing = false; w = (w + 1) % words.length; return setTimeout(tick, GAP); }
    setTimeout(tick, ERASE);
  }
  tick();
})();

// Photo reel: duplicate each row's photos so the CSS scroll loops seamlessly
(() => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelectorAll(".reel-track").forEach(track => {
    [...track.children].forEach(el => {
      const copy = el.cloneNode(true);
      copy.setAttribute("aria-hidden", "true");
      track.append(copy);
    });
  });
})();
