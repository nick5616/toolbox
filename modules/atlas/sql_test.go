package atlas

import (
	"database/sql"

	_ "modernc.org/sqlite"
)

// execSQL writes raw rows (the Notebook tables, jobs) through a side
// connection; store.DB has no API for them (Notebook owns those writes).
func execSQL(path, q string, args ...any) error {
	c, err := sql.Open("sqlite", path)
	if err != nil {
		return err
	}
	defer c.Close()
	_, err = c.Exec(q, args...)
	return err
}
