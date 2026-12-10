-- Phase 26: Foundry. Rows keep their full JSON in `json` plus the columns
-- queries filter on; specs, transcripts, claims and the playbook are files.
CREATE TABLE IF NOT EXISTS foundry_projects (
  id         TEXT PRIMARY KEY,
  path       TEXT NOT NULL,
  json       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS foundry_items (
  id         TEXT PRIMARY KEY,            -- "F-12"
  num        INTEGER NOT NULL UNIQUE,
  project_id TEXT NOT NULL,
  stage      TEXT NOT NULL,
  priority   REAL NOT NULL,
  json       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  done_at    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS foundry_items_stage_idx ON foundry_items(stage, priority);
CREATE INDEX IF NOT EXISTS foundry_items_project_idx ON foundry_items(project_id, stage);
CREATE INDEX IF NOT EXISTS foundry_items_done_idx ON foundry_items(done_at);

CREATE TABLE IF NOT EXISTS foundry_runs (
  id          TEXT PRIMARY KEY,
  item_id     TEXT NOT NULL,              -- "" for scout
  project_id  TEXT NOT NULL,
  kind        TEXT NOT NULL,
  status      TEXT NOT NULL,
  started_at  INTEGER NOT NULL,
  ended_at    INTEGER NOT NULL DEFAULT 0,
  usd         REAL NOT NULL DEFAULT 0,
  api_usd     REAL NOT NULL DEFAULT 0,
  json        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS foundry_runs_item_idx ON foundry_runs(item_id, started_at);
CREATE INDEX IF NOT EXISTS foundry_runs_started_idx ON foundry_runs(started_at);
CREATE INDEX IF NOT EXISTS foundry_runs_status_idx ON foundry_runs(status);

CREATE TABLE IF NOT EXISTS foundry_counters (
  item_id TEXT NOT NULL,
  name    TEXT NOT NULL,
  n       INTEGER NOT NULL,
  at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS foundry_counters_at_idx ON foundry_counters(at);

CREATE TABLE IF NOT EXISTS foundry_seq (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  next INTEGER NOT NULL
);
INSERT OR IGNORE INTO foundry_seq (id, next) VALUES (1, 1);
