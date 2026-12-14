-- Phase 28 Part B §B2: the second brain. Inbox items, the Notebook index
-- (the notes themselves are Markdown files in <library>/Notes/), Later.
CREATE TABLE IF NOT EXISTS inbox_items (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('text','link','file','clip','voice')),
  text       TEXT NOT NULL DEFAULT '',
  path       TEXT NOT NULL DEFAULT '',
  url        TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL DEFAULT '',
  project    TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  done_at    INTEGER NOT NULL DEFAULT 0,
  routed_to  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS inbox_items_open_idx ON inbox_items(done_at, created_at DESC);

CREATE TABLE IF NOT EXISTS notes (
  path  TEXT PRIMARY KEY,          -- relative to <library>/Notes, forward slashes
  title TEXT NOT NULL,
  mtime INTEGER NOT NULL,
  size  INTEGER NOT NULL,
  daily TEXT NOT NULL DEFAULT ''   -- YYYY-MM-DD for daily notes
);
CREATE INDEX IF NOT EXISTS notes_title_idx ON notes(title COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS note_links (
  src     TEXT NOT NULL,           -- note path
  target  TEXT NOT NULL,           -- link target as written ([[target]]), or a library path for embeds
  kind    TEXT NOT NULL CHECK (kind IN ('link','embed')),
  heading TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (src, target, kind, heading)
);
CREATE INDEX IF NOT EXISTS note_links_target_idx ON note_links(target);

CREATE TABLE IF NOT EXISTS note_tags (
  note TEXT NOT NULL,
  tag  TEXT NOT NULL,
  PRIMARY KEY (note, tag)
);
CREATE INDEX IF NOT EXISTS note_tags_tag_idx ON note_tags(tag);

CREATE TABLE IF NOT EXISTS later_items (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('link','video','pdf','file','note')),
  title        TEXT NOT NULL,
  url          TEXT NOT NULL DEFAULT '',
  path         TEXT NOT NULL DEFAULT '',
  state        TEXT NOT NULL DEFAULT 'todo' CHECK (state IN ('todo','doing','done')),
  note         TEXT NOT NULL DEFAULT '',
  position_ms  INTEGER NOT NULL DEFAULT 0,
  project      TEXT NOT NULL DEFAULT '',
  snooze_until INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS later_items_state_idx ON later_items(state, updated_at DESC);
