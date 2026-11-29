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

// Photo carousel: dot navigation synced to scroll position
(() => {
  const track = document.querySelector(".carousel");
  const dots = document.querySelector(".dots");
  if (!track || !dots) return;
  const slides = [...track.children];

  const buttons = slides.map((s, n) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", `Go to photo ${n + 1}`);
    b.addEventListener("click", () =>
      s.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }));
    li.append(b);
    dots.append(li);
    return b;
  });

  // Highlight the slide closest to the center of the track
  const update = () => {
    const mid = track.getBoundingClientRect().left + track.clientWidth / 2;
    let best = 0, dist = Infinity;
    slides.forEach((s, k) => {
      const r = s.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - mid);
      if (d < dist) { dist = d; best = k; }
    });
    buttons.forEach((b, k) => b.setAttribute("aria-current", k === best ? "true" : "false"));
  };
  track.addEventListener("scroll", () => requestAnimationFrame(update), { passive: true });
  addEventListener("resize", update);
  update();
})();
