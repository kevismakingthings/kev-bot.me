-- The shoot tracker's D1 database (kbsp-tracker). One row per client tracker.
CREATE TABLE IF NOT EXISTS trackers (
  code    TEXT PRIMARY KEY,   -- the random code in the page address, kev-bot.me/track/<code>/
  data    TEXT NOT NULL,      -- JSON: name, shoot, date, time, location, package, gallery_by, step, links, notes
  updated TEXT NOT NULL       -- ISO time of the last save
);

-- Private photo galleries (kev-bot.me/shots/<slug>).
CREATE TABLE IF NOT EXISTS galleries (
  slug    TEXT PRIMARY KEY,   -- secret URL slug, e.g. rodrigo-shoko-8f2a9c
  data    TEXT NOT NULL,      -- JSON: title, date, location, note, cover_id, drive_folder_url, scenes, photos
  updated TEXT NOT NULL       -- ISO time of the last save
);

-- Friend favorite submissions for private galleries (name, email, note, photo IDs).
CREATE TABLE IF NOT EXISTS gallery_favorites (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  slug      TEXT NOT NULL,
  name      TEXT NOT NULL,
  email     TEXT NOT NULL,
  note      TEXT NOT NULL DEFAULT '',
  photo_ids TEXT NOT NULL,    -- JSON array of photo IDs
  created   TEXT NOT NULL     -- ISO time
);
CREATE INDEX IF NOT EXISTS idx_gallery_favorites_slug ON gallery_favorites (slug);

-- Visitor check-ins for private galleries (name entered before viewing).
CREATE TABLE IF NOT EXISTS gallery_visitors (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  slug    TEXT NOT NULL,
  name    TEXT NOT NULL,
  created TEXT NOT NULL       -- ISO time
);
CREATE INDEX IF NOT EXISTS idx_gallery_visitors_slug ON gallery_visitors (slug, created);
