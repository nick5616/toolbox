package main

// Inbox routing into Later and Boards (SPEC §B2.1). The Inbox module doesn't
// import either tool: these functions, built from the two modules wireMind
// wires first (mindLater, mindBoards), are the hooks it calls. They run before
// the Inbox marks its items sorted, so a failure leaves them open; Later skips
// what is already waiting, and a board is saved in one write, so trying again
// is safe.

import (
	"context"
	"os"
	"path/filepath"
	"strings"

	"toolbox/core"
	"toolbox/core/imaging"
	"toolbox/core/store"
	"toolbox/modules/boards"
	"toolbox/modules/inbox"
	"toolbox/modules/later"
)

// inboxBoardName is the board "To board" fills when none is chosen.
const inboxBoardName = "Inbox"

func firstLineOf(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexAny(s, "\r\n"); i >= 0 {
		return strings.TrimSpace(s[:i])
	}
	return s
}

// inboxToLater queues the items in Later: a link or file as itself (with the
// item's words as the note), a thought as a note item.
func inboxToLater(ctx context.Context, items []inbox.Item) error {
	if mindLater == nil {
		return core.Errorf(core.CodeInternal, "Later isn't available")
	}
	existing, err := mindLater.Items(ctx)
	if err != nil {
		return err
	}
	waiting := map[string]bool{} // thoughts already in Later (links and files dedupe themselves)
	for _, e := range existing {
		if e.URL == "" && e.Path == "" && e.State != later.StateDone {
			waiting[e.Title+"\x00"+e.Note] = true
		}
	}
	var fresh []later.NewItem
	for _, it := range items {
		n := later.NewItem{Project: it.Project, Note: strings.TrimSpace(it.Text)}
		switch {
		case strings.TrimSpace(it.URL) != "":
			n.URL = it.URL
		case it.Path != "" && fileExists(it.Path):
			n.Path = it.Path
		case strings.TrimSpace(it.Text) != "":
			n.Title, n.Note = firstLineOf(it.Text), ""
			if rest := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(it.Text), firstLineOf(it.Text))); rest != "" {
				n.Note = rest
			}
		default:
			continue
		}
		if n.URL == "" && n.Path == "" {
			if key := n.Title + "\x00" + n.Note; waiting[key] {
				continue // already there from an earlier try
			} else {
				waiting[key] = true
			}
		}
		fresh = append(fresh, n)
	}
	if len(fresh) == 0 {
		return nil // everything was already waiting (or had nothing to keep)
	}
	_, err = mindLater.Add(ctx, fresh)
	return err
}

func fileExists(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && !fi.IsDir()
}

// inboxToBoard adds a tile for each item to the named board (made when there
// is none; "" = the board called "Inbox") and returns the board's name.
func inboxToBoard(ctx context.Context, board string, items []inbox.Item, _ string) (string, error) {
	if mindBoards == nil {
		return "", core.Errorf(core.CodeInternal, "Boards isn't available")
	}
	if board == "" {
		board = inboxBoardName
	}
	var tiles []boards.Tile
	for _, it := range items {
		switch {
		case strings.TrimSpace(it.URL) != "" && boards.ValidURL(it.URL):
			tiles = append(tiles, boards.LinkTile(it.URL))
		case it.Path != "" && fileExists(it.Path):
			var size core.Size
			if boards.KindOfFile(it.Path) == boards.KindImage {
				size, _ = imaging.Size(it.Path)
			}
			if t, ok := boards.FileTile(it.Path, size); ok {
				tiles = append(tiles, t)
				if it.Kind == store.InboxVoice && strings.TrimSpace(it.Text) != "" {
					tiles = append(tiles, boards.TextTile(it.Text)) // the transcript beside the sound
				}
				continue
			}
			tiles = append(tiles, boards.TextTile(filepath.Base(it.Path)))
		case strings.TrimSpace(it.Text) != "":
			tiles = append(tiles, boards.TextTile(strings.TrimSpace(it.Text)))
		}
	}
	if len(tiles) == 0 {
		return "", core.ValidationError("There is nothing here to put on a board", nil)
	}
	res, err := mindBoards.Append(ctx, boards.Options{BoardName: board}, tiles)
	if err != nil {
		return "", err
	}
	return res.Board, nil
}
