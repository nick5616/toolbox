package foundry

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"toolbox/core"
)

// FileSecrets keeps the API key in one 0600 file (SPEC §5.10). The key is
// never logged, put in settings or sent in events.
type FileSecrets struct{ Path string }

var _ Secrets = FileSecrets{}

// APIKey returns the stored key ("" = none).
func (s FileSecrets) APIKey() (string, error) {
	b, err := os.ReadFile(s.Path)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("reading the stored API key: %w", err)
	}
	return strings.TrimSpace(string(b)), nil
}

// SetAPIKey stores key atomically with owner-only permissions.
func (s FileSecrets) SetAPIKey(key string) error {
	if err := os.MkdirAll(filepath.Dir(s.Path), 0o700); err != nil {
		return fmt.Errorf("creating the secrets folder: %w", err)
	}
	tmp := s.Path + ".tmp"
	if err := os.WriteFile(tmp, []byte(key), 0o600); err != nil {
		return fmt.Errorf("storing the API key: %w", err)
	}
	if err := os.Rename(tmp, s.Path); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("storing the API key: %w", err)
	}
	return nil
}

// Clear deletes the stored key.
func (s FileSecrets) Clear() error {
	if err := os.Remove(s.Path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("removing the stored API key: %w", err)
	}
	return nil
}

func (e *Engine) secrets() Secrets {
	if e.o.Secrets != nil {
		return e.o.Secrets
	}
	return FileSecrets{Path: e.o.Paths.APIKeyFile()}
}

// SetAPIKey stores (or, for "", removes) the API key and updates the settings
// that describe it.
func (e *Engine) SetAPIKey(key string) (Settings, error) {
	key = strings.TrimSpace(key)
	if key != "" && len(key) < 8 {
		return Settings{}, core.ValidationError("That doesn't look like an API key", map[string]string{"key": "Paste the whole key"})
	}
	return doVal(e, func() (Settings, error) {
		s := e.set()
		if key == "" {
			if err := e.secrets().Clear(); err != nil {
				return Settings{}, err
			}
			if s.APIKeySource == "stored" {
				s.APIKeySource = ""
			}
			s.APIKeyHint = ""
		} else {
			if err := e.secrets().SetAPIKey(key); err != nil {
				return Settings{}, err
			}
			s.APIKeySource, s.APIKeyHint = "stored", key[len(key)-4:]
		}
		if err := e.putSettings(s); err != nil {
			return Settings{}, err
		}
		return cloneSettings(e.set()), nil
	})
}

// billingState is persisted in Paths.BillingFile().
type billingState struct {
	RestUntil int64 `json:"restUntil"` // unix ms; the plan is resting until then
	NoteAt    int64 `json:"noteAt"`
}

func (e *Engine) loadBilling() {
	b, err := os.ReadFile(e.o.Paths.BillingFile())
	if err != nil {
		return
	}
	var s billingState
	if json.Unmarshal(b, &s) == nil && s.RestUntil > e.nowMs() {
		e.billing = s
	}
}

func (e *Engine) saveBilling() {
	b, _ := json.Marshal(e.billing)
	if err := os.MkdirAll(filepath.Dir(e.o.Paths.BillingFile()), 0o755); err != nil {
		return
	}
	if err := os.WriteFile(e.o.Paths.BillingFile(), b, 0o644); err != nil {
		e.logf("foundry: save billing: %v", err)
	}
}

// currentBilling is what a run started now would bill to.
func (e *Engine) currentBilling() string {
	if e.billing.RestUntil > e.nowMs() {
		return BillingAPI
	}
	return BillingPlan
}

// noteLimit marks the plan resting until resetsAt (unix ms), or for an hour.
func (e *Engine) noteLimit(resetsAt int64) {
	now := e.nowMs()
	if resetsAt <= now {
		resetsAt = now + int64(time.Hour/time.Millisecond)
	}
	e.billing = billingState{RestUntil: resetsAt, NoteAt: now}
	e.saveBilling()
}

func (e *Engine) tickBilling() {
	if e.billing.RestUntil != 0 && e.billing.RestUntil <= e.nowMs() {
		e.billing = billingState{}
		e.saveBilling()
	}
}

// apiKey resolves the key new API-billed runs use ("" = none).
func (e *Engine) apiKey() string {
	switch e.set().APIKeySource {
	case "env":
		return strings.TrimSpace(os.Getenv("ANTHROPIC_API_KEY"))
	case "stored":
		k, err := e.secrets().APIKey()
		if err != nil {
			e.logf("foundry: reading the stored API key failed")
			return ""
		}
		return k
	}
	return ""
}

func (e *Engine) restingText() string {
	until := time.UnixMilli(e.billing.RestUntil).In(e.now().Location())
	return fmt.Sprintf("Your plan is resting until %s. Add an API key to keep going.", until.Format("15:04"))
}

// budgetBlock says why a run for st can't start for money reasons ("" = it
// can). Caps count API spend only (SPEC §5.10), so they matter only when the
// run would bill to the API.
func (e *Engine) budgetBlock(st *itemState) (hit, text string) {
	if e.currentBilling() != BillingAPI {
		return "", ""
	}
	s := e.set()
	if s.DailyUSD > 0 && e.today.API >= s.DailyUSD {
		return "day", fmt.Sprintf("The daily API budget ($%.2f) is reached", s.DailyUSD)
	}
	if st != nil && s.ItemUSD > 0 && st.it.Cost.APIUSD >= s.ItemUSD {
		return "item:" + st.it.ID, fmt.Sprintf("%s reached its API budget ($%.2f)", st.it.ID, s.ItemUSD)
	}
	return "", ""
}

func (e *Engine) dayKey(t time.Time) string { return t.Format("2006-01-02") }

func (e *Engine) dayStart(t time.Time) time.Time {
	y, m, d := t.Date()
	return time.Date(y, m, d, 0, 0, 0, 0, t.Location())
}

// recomputeToday rebuilds today's totals from the stored runs.
func (e *Engine) recomputeToday() {
	now := e.now()
	e.today = dayTotals{Key: e.dayKey(now)}
	runs, err := e.o.Store.RunsBetween(contextBG(), e.dayStart(now).UnixMilli(), 0)
	if err != nil {
		e.logf("foundry: today's runs: %v", err)
		return
	}
	for _, r := range runs {
		e.today.USD += r.Cost.USD
		e.today.API += r.Cost.APIUSD
	}
}

func (e *Engine) tickDay() {
	if e.dayKey(e.now()) != e.today.Key {
		e.recomputeToday()
	}
}

func (e *Engine) addToday(c Cost) {
	e.tickDay()
	e.today.USD += c.USD
	e.today.API += c.APIUSD
}
