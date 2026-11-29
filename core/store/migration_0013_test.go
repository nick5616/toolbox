package store

import (
	"path/filepath"
	"testing"
)

// A database at migration 0012 (projects without the flipbook kind) upgrades
// to 0013 keeping every row of every existing kind, and then takes flipbooks.
func TestMigration0013KeepsEveryKind(t *testing.T) {
	path := filepath.Join(t.TempDir(), "p12.db")
	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	old := []string{
		`DROP INDEX projects_kind_idx`,
		`DROP TABLE projects`,
		`CREATE TABLE projects (
		  id TEXT PRIMARY KEY,
		  kind TEXT NOT NULL CHECK (kind IN ('post','composition','video','edit','paint','picks')),
		  name TEXT NOT NULL, data TEXT NOT NULL,
		  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
		`CREATE INDEX projects_kind_idx ON projects(kind, updated_at DESC)`,
	}
	for _, q := range old {
		if _, err := db.sql.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	kinds := []string{"post", "composition", "video", "edit", "paint", "picks"}
	for i, k := range kinds {
		if _, err := db.sql.Exec(`INSERT INTO projects(id, kind, name, data, created_at, updated_at) VALUES (?,?,?,?,?,?)`,
			"id-"+k, k, "name "+k, `{"k":"`+k+`"}`, 1000+i, 2000+i); err != nil {
			t.Fatalf("seed %s: %v", k, err)
		}
	}
	if _, err := db.sql.Exec(`INSERT INTO projects(id, kind, name, data, created_at, updated_at) VALUES ('x','flipbook','n','{}',1,1)`); err == nil {
		t.Fatal("the 0012 table should refuse flipbook")
	}
	if _, err := db.sql.Exec(`DELETE FROM schema_migrations WHERE version >= 13`); err != nil {
		t.Fatal(err)
	}
	db.Close()

	db, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for i, k := range kinds {
		var name, data string
		var created, updated int
		err := db.sql.QueryRow(`SELECT name, data, created_at, updated_at FROM projects WHERE id = ? AND kind = ?`, "id-"+k, k).Scan(&name, &data, &created, &updated)
		if err != nil || name != "name "+k || data != `{"k":"`+k+`"}` || created != 1000+i || updated != 2000+i {
			t.Errorf("%s: %q %q %d %d %v", k, name, data, created, updated, err)
		}
	}
	if _, err := db.sql.Exec(`INSERT INTO projects(id, kind, name, data, created_at, updated_at) VALUES ('fb','flipbook','n','{}',1,1)`); err != nil {
		t.Fatalf("flipbook after upgrade: %v", err)
	}
}
