-- The shoot tracker's D1 database (kbsp-tracker). One row per client tracker.
CREATE TABLE IF NOT EXISTS trackers (
  code    TEXT PRIMARY KEY,   -- the random code in the page address, kev-bot.me/track/<code>/
  data    TEXT NOT NULL,      -- JSON: name, shoot, date, time, location, package, gallery_by, step, links, notes
  updated TEXT NOT NULL       -- ISO time of the last save
);
