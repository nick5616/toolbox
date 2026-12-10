package desktop

import (
	"fmt"
	"strings"

	"toolbox/core"
)

// Tray item IDs.
const (
	itemOpen      = "open"
	itemClipboard = "clipboard"
	itemPause     = "pause"
	itemRunning   = "running"
	itemRecent    = "recent"
	itemRecentFmt = "recent:%d"
	itemSettings  = "settings"
	itemQuit      = "quit"
	// --- vault (VA1) ---
	itemLockVault = "lock-vault"
	// --- end vault ---
	itemLanStatus  = "lan-status"
	itemLanStop    = "lan-stop"
	itemLanStart   = "lan-start"
	itemPipelines  = "pipelines"
	itemFocus      = "focus"
	itemFoundry    = "foundry"
	itemFocusStart = "focus-start"
	itemSep        = "-"
	itemWorkspace  = "ws:" // + workspace ID
)

const maxRecent = 5

// trayState is everything the tray menu depends on.
type trayState struct {
	Mac              bool
	ClipboardHotkey  string // accelerator when registered, else ""
	ClipboardEnabled bool   // Settings.Clipboard.Enabled
	Paused           bool
	Running          int // running + queued jobs
	Recent           []core.Output
	// --- vault (VA1) ---
	VaultUnlocked bool
	// --- end vault ---
	NeedYou int // pipeline steps waiting for the user
	// --- focus lock (Phase 18) ---
	FocusActive    bool   // a session is on
	FocusLeft      string // "42 min left"
	FocusStartName string // last profile name when idle ("" = no item)
	NeedYouName    string // the first such run's name
	// --- foundry (Phase 26) ---
	FoundryRunning int
	FoundryNeedYou int
	// --- local file transfer (Phase 13) ---
	LanListening bool   // receiving is on
	LanAlias     string // this computer's alias
	LanCanStart  bool   // off, but the mode was "always" (or the tray stopped it)
	LanPrompt    string // alias of a device waiting for an answer ("" = none)
	// --- workspaces (Phase 21) ---
	WorkspaceName string          // "" = Personal (no tooltip suffix)
	Workspaces    []trayWorkspace // every workspace; the submenu shows with two or more
}

// trayWorkspace is one row of the Workspace submenu.
type trayWorkspace struct {
	ID      string
	Name    string
	Current bool
	Missing bool
}

// trayItem is one row of the tray menu.
type trayItem struct {
	ID        string
	Label     string
	Enabled   bool
	Checkbox  bool
	Checked   bool
	Separator bool
	Children  []trayItem // non-nil = submenu
	Submenu   bool
}

func item(id, label string) trayItem { return trayItem{ID: id, Label: label, Enabled: true} }

// trayModel builds the menu from state. Hidden items are simply absent.
func trayModel(s trayState) []trayItem {
	clip := "Clipboard history"
	if hint := displayAccelerator(s.ClipboardHotkey, s.Mac); hint != "" {
		clip += "  " + hint
	}
	m := []trayItem{}
	if s.NeedYou > 0 {
		label := fmt.Sprintf("%d pipeline steps need you", s.NeedYou)
		if s.NeedYou == 1 && s.NeedYouName != "" {
			label = s.NeedYouName + " needs you"
		}
		m = append(m, item(itemPipelines, label), trayItem{ID: itemSep, Separator: true})
	}
	if l := foundryLabel(s.FoundryRunning, s.FoundryNeedYou); l != "" {
		m = append(m, item(itemFoundry, l), trayItem{ID: itemSep, Separator: true})
	}
	m = append(m, item(itemOpen, "Open Toolbox"))
	switch {
	case s.FocusActive:
		m = append(m, item(itemFocus, "Focus · "+s.FocusLeft))
	case s.FocusStartName != "":
		m = append(m, item(itemFocusStart, "Start focus ("+s.FocusStartName+")"))
	}
	m = append(m, item(itemClipboard, clip))
	if s.ClipboardEnabled {
		p := item(itemPause, "Pause clipboard history")
		p.Checkbox = true
		if s.Paused {
			p.Label = "Resume clipboard history"
			p.Checked = true
		}
		m = append(m, p)
	}
	// --- vault (VA1) ---
	if s.VaultUnlocked {
		m = append(m, item(itemLockVault, "Lock vault"))
	}
	// --- end vault ---
	m = append(m, lanTrayItems(s)...)
	m = append(m, trayItem{ID: itemSep, Separator: true})
	if s.Running > 0 {
		label := fmt.Sprintf("Running: %d jobs", s.Running)
		if s.Running == 1 {
			label = "Running: 1 job"
		}
		m = append(m, trayItem{ID: itemRunning, Label: label})
	}
	recent := trayItem{ID: itemRecent, Label: "Recent outputs", Enabled: true, Submenu: true}
	for i, o := range s.Recent {
		if i >= maxRecent {
			break
		}
		name := o.Name
		if name == "" {
			name = o.Path
		}
		recent.Children = append(recent.Children, item(fmt.Sprintf(itemRecentFmt, i), name))
	}
	if len(recent.Children) == 0 {
		recent.Children = []trayItem{{ID: "recent:none", Label: "No outputs yet"}}
	}
	m = append(m, recent)
	if len(s.Workspaces) > 1 {
		ws := trayItem{ID: "workspaces", Label: "Workspace", Enabled: true, Submenu: true}
		for _, w := range s.Workspaces {
			it := item(itemWorkspace+w.ID, w.Name)
			it.Checkbox, it.Checked = true, w.Current
			it.Enabled = !w.Missing
			if w.Missing {
				it.Label = w.Name + " (not found)"
			}
			ws.Children = append(ws.Children, it)
		}
		m = append(m, ws)
	}
	m = append(m,
		trayItem{ID: itemSep, Separator: true},
		item(itemSettings, "Settings…"),
		item(itemQuit, "Quit Toolbox"))
	return m
}

// displayAccelerator renders a Wails accelerator for humans.
func displayAccelerator(accel string, mac bool) string {
	if accel == "" {
		return ""
	}
	cmd := "Ctrl"
	if mac {
		cmd = "Cmd"
	}
	parts := strings.Split(accel, "+")
	for i, p := range parts {
		if strings.EqualFold(p, "CmdOrCtrl") {
			parts[i] = cmd
		}
	}
	return strings.Join(parts, "+")
}

// foundryLabel is the tray line for Foundry ("" when it is idle).
func foundryLabel(running, needYou int) string {
	parts := []string{}
	if running > 0 {
		parts = append(parts, fmt.Sprintf("%d running", running))
	}
	switch {
	case needYou == 1:
		parts = append(parts, "1 needs you")
	case needYou > 1:
		parts = append(parts, fmt.Sprintf("%d need you", needYou))
	}
	if len(parts) == 0 {
		return ""
	}
	return "Foundry: " + strings.Join(parts, " · ")
}
