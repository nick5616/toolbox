-- Phase 28 Part B §B2: Workbench projects (kind 'workbench') and Boards
-- (kind 'board'). SQLite can't change a CHECK constraint in place, so projects
-- is rebuilt with the same rows.
CREATE TABLE projects_new (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('post','composition','video','edit','paint','picks','flipbook','workbench','board')),
  name       TEXT NOT NULL,
  data       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT INTO projects_new (id, kind, name, data, created_at, updated_at)
  SELECT id, kind, name, data, created_at, updated_at FROM projects;
DROP TABLE projects;
ALTER TABLE projects_new RENAME TO projects;
CREATE INDEX projects_kind_idx ON projects(kind, updated_at DESC);
