package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"toolbox/core"
	"toolbox/core/store"
	"toolbox/modules/boards"
	"toolbox/modules/inbox"
)

// Routing from the Inbox reaches Later and Boards (SPEC §B2.1): items become
// Later items and board tiles, and routing twice never duplicates a Later item.
func TestInboxRoutesIntoLaterAndBoards(t *testing.T) {
	reg := core.NewRegistry()
	registerMindForTest(t, reg)
	ctx := context.Background()

	pic := filepath.Join(t.TempDir(), "memo.txt")
	if err := os.WriteFile(pic, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	items := []inbox.Item{
		{ID: "a", Kind: store.InboxLink, URL: "https://example.com/post", Text: "read on the train"},
		{ID: "b", Kind: store.InboxText, Text: "Try a new fuzz circuit\nwith a germanium diode"},
		{ID: "c", Kind: store.InboxFile, Path: pic},
	}

	if err := inboxToLater(ctx, items); err != nil {
		t.Fatal(err)
	}
	if err := inboxToLater(ctx, items); err != nil { // again: nothing is doubled
		t.Fatal(err)
	}
	got, err := mindLater.Items(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 {
		t.Fatalf("Later has %d items, want 3: %+v", len(got), got)
	}
	var sawNote, sawLink bool
	for _, it := range got {
		if it.Title == "Try a new fuzz circuit" && it.Note == "with a germanium diode" {
			sawNote = true
		}
		if it.URL == "https://example.com/post" && it.Note == "read on the train" {
			sawLink = true
		}
	}
	if !sawNote || !sawLink {
		t.Errorf("note %v link %v in %+v", sawNote, sawLink, got)
	}

	name, err := inboxToBoard(ctx, "", items, "")
	if err != nil {
		t.Fatal(err)
	}
	if name != "Inbox" {
		t.Errorf("board = %q, want Inbox", name)
	}
	if _, err := inboxToBoard(ctx, "", items[:1], ""); err != nil {
		t.Fatal(err)
	}
	list, err := mindBoards.Docs().List(ctx)
	if err != nil || len(list) != 1 {
		t.Fatalf("boards: %v %v", list, err)
	}
	b, err := mindBoards.Get(ctx, list[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	kinds := []string{}
	for _, tl := range b.Tiles {
		kinds = append(kinds, tl.Kind)
	}
	if len(b.Tiles) != 4 || !strings.Contains(strings.Join(kinds, ","), boards.KindLink) || !strings.Contains(strings.Join(kinds, ","), boards.KindText) {
		t.Errorf("tiles = %v", kinds)
	}

	if _, err := inboxToBoard(ctx, "Ideas", []inbox.Item{{Kind: store.InboxText}}, ""); err == nil {
		t.Error("an empty item must not make a tile")
	}
}
