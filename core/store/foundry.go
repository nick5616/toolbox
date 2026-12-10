package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/foundry"
)

// Foundry persistence (SPEC.md §12, migration 0014). Rows keep their full JSON
// in a `json` column plus the columns queries filter on. Settings live in the
// settings table under "foundry".

const foundrySettingsKey = "foundry"

// FoundryStore returns the foundry.Store backed by this database.
func (d *DB) FoundryStore() foundry.Store { return &foundryStore{d: d} }

// FoundrySettings returns the foundry.SettingsStore backed by the settings table.
func (d *DB) FoundrySettings() foundry.SettingsStore { return &foundrySettings{d: d} }

type foundryStore struct{ d *DB }

var _ foundry.Store = (*foundryStore)(nil)

// itemNumber parses "F-12" into 12.
func itemNumber(id string) (int, error) {
	n, err := strconv.Atoi(strings.TrimPrefix(id, "F-"))
	if err != nil || !strings.HasPrefix(id, "F-") || n <= 0 {
		return 0, fmt.Errorf("foundry item id %q is not F-<n>", id)
	}
	return n, nil
}

func (f *foundryStore) NextItemNumber(ctx context.Context) (int, error) {
	tx, err := f.d.sql.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("next foundry item number: %w", err)
	}
	defer tx.Rollback()
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT next FROM foundry_seq WHERE id = 1`).Scan(&n); err != nil {
		return 0, fmt.Errorf("read foundry sequence: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE foundry_seq SET next = next + 1 WHERE id = 1`); err != nil {
		return 0, fmt.Errorf("advance foundry sequence: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("next foundry item number: %w", err)
	}
	return n, nil
}

func normalizeItem(it *foundry.Item) {
	if it.Checks == nil {
		it.Checks = []foundry.ManualTest{}
	}
	if it.Commits == nil {
		it.Commits = []string{}
	}
	if it.Touched == nil {
		it.Touched = []string{}
	}
	if it.Critic == nil {
		it.Critic = []foundry.Finding{}
	}
}

func decodeFoundryItem(js string) (foundry.Item, error) {
	var it foundry.Item
	if err := json.Unmarshal([]byte(js), &it); err != nil {
		return foundry.Item{}, fmt.Errorf("decode foundry item: %w", err)
	}
	normalizeItem(&it)
	return it, nil
}

func (f *foundryStore) SaveItem(ctx context.Context, it foundry.Item) error {
	num, err := itemNumber(it.ID)
	if err != nil {
		return err
	}
	normalizeItem(&it)
	js, err := json.Marshal(it)
	if err != nil {
		return fmt.Errorf("encode foundry item: %w", err)
	}
	_, err = f.d.sql.ExecContext(ctx, `INSERT INTO foundry_items(id, num, project_id, stage, priority, json, created_at, updated_at, done_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, stage = excluded.stage,
		  priority = excluded.priority, json = excluded.json, updated_at = excluded.updated_at, done_at = excluded.done_at`,
		it.ID, num, it.ProjectID, string(it.Stage), it.Priority, string(js), it.CreatedAt, it.UpdatedAt, it.DoneAt)
	if err != nil {
		return fmt.Errorf("save foundry item: %w", err)
	}
	return nil
}

func (f *foundryStore) Item(ctx context.Context, id string) (foundry.Item, bool, error) {
	var js string
	err := f.d.ro.QueryRowContext(ctx, `SELECT json FROM foundry_items WHERE id = ?`, id).Scan(&js)
	if errors.Is(err, sql.ErrNoRows) {
		return foundry.Item{}, false, nil
	}
	if err != nil {
		return foundry.Item{}, false, fmt.Errorf("get foundry item: %w", err)
	}
	it, err := decodeFoundryItem(js)
	if err != nil {
		return foundry.Item{}, false, err
	}
	return it, true, nil
}

const foundryDefaultDoneWindow = 7 * 24 * time.Hour

func (f *foundryStore) Items(ctx context.Context, fl foundry.ItemFilter) ([]foundry.Item, error) {
	var where []string
	var args []any
	if fl.ProjectID != "" {
		where = append(where, `project_id = ?`)
		args = append(args, fl.ProjectID)
	}
	if len(fl.Stages) > 0 {
		ph := make([]string, len(fl.Stages))
		for i, s := range fl.Stages {
			ph[i] = "?"
			args = append(args, string(s))
		}
		where = append(where, `stage IN (`+strings.Join(ph, ",")+`)`)
	}
	since := fl.DoneSince
	if since == 0 && len(fl.Stages) == 0 {
		since = core.NowMillis() - foundryDefaultDoneWindow.Milliseconds()
	}
	if since > 0 {
		where = append(where, `(stage != 'done' OR done_at >= ?)`)
		args = append(args, since)
	}
	q := `SELECT json FROM foundry_items`
	if len(where) > 0 {
		q += ` WHERE ` + strings.Join(where, " AND ")
	}
	q += ` ORDER BY priority, created_at, num`
	rows, err := f.d.ro.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("list foundry items: %w", err)
	}
	defer rows.Close()
	search := strings.ToLower(strings.TrimSpace(fl.Search))
	out := []foundry.Item{}
	for rows.Next() {
		var js string
		if err := rows.Scan(&js); err != nil {
			return nil, fmt.Errorf("scan foundry item: %w", err)
		}
		it, err := decodeFoundryItem(js)
		if err != nil {
			return nil, err
		}
		if search != "" && !strings.Contains(strings.ToLower(it.ID+"\n"+it.Title+"\n"+it.Request), search) {
			continue
		}
		out = append(out, it)
		if fl.Limit > 0 && len(out) >= fl.Limit {
			break
		}
	}
	return out, rows.Err()
}

func (f *foundryStore) DeleteItem(ctx context.Context, id string) error {
	if _, err := f.d.sql.ExecContext(ctx, `DELETE FROM foundry_items WHERE id = ?`, id); err != nil {
		return fmt.Errorf("delete foundry item: %w", err)
	}
	return nil
}

func (f *foundryStore) SaveProject(ctx context.Context, p foundry.Project) error {
	js, err := json.Marshal(p)
	if err != nil {
		return fmt.Errorf("encode foundry project: %w", err)
	}
	_, err = f.d.sql.ExecContext(ctx, `INSERT INTO foundry_projects(id, path, json, updated_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET path = excluded.path, json = excluded.json, updated_at = excluded.updated_at`,
		p.ID, p.Path, string(js), p.UpdatedAt)
	if err != nil {
		return fmt.Errorf("save foundry project: %w", err)
	}
	return nil
}

func (f *foundryStore) Projects(ctx context.Context) ([]foundry.Project, error) {
	rows, err := f.d.ro.QueryContext(ctx, `SELECT json FROM foundry_projects ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("list foundry projects: %w", err)
	}
	defer rows.Close()
	out := []foundry.Project{}
	for rows.Next() {
		var js string
		if err := rows.Scan(&js); err != nil {
			return nil, fmt.Errorf("scan foundry project: %w", err)
		}
		var p foundry.Project
		if err := json.Unmarshal([]byte(js), &p); err != nil {
			return nil, fmt.Errorf("decode foundry project: %w", err)
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (f *foundryStore) SaveRun(ctx context.Context, r foundry.RunRecord) error {
	js, err := json.Marshal(r)
	if err != nil {
		return fmt.Errorf("encode foundry run: %w", err)
	}
	_, err = f.d.sql.ExecContext(ctx, `INSERT INTO foundry_runs(id, item_id, project_id, kind, status, started_at, ended_at, usd, api_usd, json)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET item_id = excluded.item_id, project_id = excluded.project_id, kind = excluded.kind,
		  status = excluded.status, started_at = excluded.started_at, ended_at = excluded.ended_at,
		  usd = excluded.usd, api_usd = excluded.api_usd, json = excluded.json`,
		r.ID, r.ItemID, r.ProjectID, string(r.Kind), r.Status, r.StartedAt, r.EndedAt, r.Cost.USD, r.Cost.APIUSD, string(js))
	if err != nil {
		return fmt.Errorf("save foundry run: %w", err)
	}
	return nil
}

func (f *foundryStore) queryRuns(ctx context.Context, q string, args ...any) ([]foundry.RunRecord, error) {
	rows, err := f.d.ro.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("list foundry runs: %w", err)
	}
	defer rows.Close()
	out := []foundry.RunRecord{}
	for rows.Next() {
		var js string
		if err := rows.Scan(&js); err != nil {
			return nil, fmt.Errorf("scan foundry run: %w", err)
		}
		var r foundry.RunRecord
		if err := json.Unmarshal([]byte(js), &r); err != nil {
			return nil, fmt.Errorf("decode foundry run: %w", err)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (f *foundryStore) Runs(ctx context.Context, itemID string) ([]foundry.RunRecord, error) {
	return f.queryRuns(ctx, `SELECT json FROM foundry_runs WHERE item_id = ? ORDER BY started_at, id`, itemID)
}

func (f *foundryStore) RunsBetween(ctx context.Context, from, to int64) ([]foundry.RunRecord, error) {
	if to <= 0 {
		return f.queryRuns(ctx, `SELECT json FROM foundry_runs WHERE started_at >= ? ORDER BY started_at, id`, from)
	}
	return f.queryRuns(ctx, `SELECT json FROM foundry_runs WHERE started_at >= ? AND started_at < ? ORDER BY started_at, id`, from, to)
}

func (f *foundryStore) OpenRuns(ctx context.Context) ([]foundry.RunRecord, error) {
	return f.queryRuns(ctx, `SELECT json FROM foundry_runs WHERE status = ? ORDER BY started_at, id`, foundry.RunRunning)
}

func (f *foundryStore) AddCounter(ctx context.Context, itemID, name string, n int64, at int64) error {
	if _, err := f.d.sql.ExecContext(ctx, `INSERT INTO foundry_counters(item_id, name, n, at) VALUES (?, ?, ?, ?)`,
		itemID, name, n, at); err != nil {
		return fmt.Errorf("add foundry counter: %w", err)
	}
	return nil
}

func (f *foundryStore) Counters(ctx context.Context, from, to int64) ([]foundry.Counter, error) {
	q := `SELECT item_id, name, n, at FROM foundry_counters WHERE at >= ?`
	args := []any{from}
	if to > 0 {
		q += ` AND at < ?`
		args = append(args, to)
	}
	q += ` ORDER BY at, rowid`
	rows, err := f.d.ro.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("list foundry counters: %w", err)
	}
	defer rows.Close()
	out := []foundry.Counter{}
	for rows.Next() {
		var c foundry.Counter
		if err := rows.Scan(&c.ItemID, &c.Name, &c.N, &c.At); err != nil {
			return nil, fmt.Errorf("scan foundry counter: %w", err)
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

type foundrySettings struct{ d *DB }

var _ foundry.SettingsStore = (*foundrySettings)(nil)

// fillSettingsMaps puts the default value of every kind a stored settings
// document doesn't mention (new run kinds appear in later versions).
func fillSettingsMaps(s *foundry.Settings) {
	def := foundry.DefaultSettings().Defaults
	if s.Defaults.Models == nil {
		s.Defaults.Models = map[string]string{}
	}
	if s.Defaults.Efforts == nil {
		s.Defaults.Efforts = map[string]string{}
	}
	if s.Defaults.Caps == nil {
		s.Defaults.Caps = map[string]float64{}
	}
	for k, v := range def.Models {
		if _, ok := s.Defaults.Models[k]; !ok {
			s.Defaults.Models[k] = v
		}
	}
	for k, v := range def.Efforts {
		if _, ok := s.Defaults.Efforts[k]; !ok {
			s.Defaults.Efforts[k] = v
		}
	}
	for k, v := range def.Caps {
		if _, ok := s.Defaults.Caps[k]; !ok {
			s.Defaults.Caps[k] = v
		}
	}
}

func (s *foundrySettings) Load() (foundry.Settings, error) {
	v, ok, err := s.d.GetSetting(context.Background(), foundrySettingsKey)
	if err != nil {
		return foundry.Settings{}, err
	}
	out := foundry.DefaultSettings()
	if !ok {
		return out, nil
	}
	// Decode over a zeroed copy so a stored map replaces the default map, then
	// fill missing kinds.
	stored := foundry.DefaultSettings()
	stored.Defaults = foundry.StageModels{}
	if err := json.NewDecoder(strings.NewReader(v)).Decode(&stored); err != nil {
		return foundry.Settings{}, fmt.Errorf("decode foundry settings: %w", err)
	}
	fillSettingsMaps(&stored)
	return stored, nil
}

func (s *foundrySettings) Save(v foundry.Settings) error {
	fillSettingsMaps(&v)
	js, err := json.Marshal(v)
	if err != nil {
		return core.Errorf(core.CodeInternal, "Couldn't save Foundry settings").WithCause(err)
	}
	return s.d.SetSetting(context.Background(), foundrySettingsKey, string(js))
}
