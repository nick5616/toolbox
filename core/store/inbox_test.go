package store

import (
	"context"
	"testing"

	"toolbox/core"
)

func TestInboxRoundTrip(t *testing.T) {
	db := openTemp(t)
	ctx := context.Background()

	if _, err := db.AddInboxItem(ctx, InboxItem{Kind: "bogus"}); err == nil {
		t.Fatal("an unknown kind must be refused")
	}
	a, err := db.AddInboxItem(ctx, InboxItem{Kind: InboxText, Text: "first", CreatedAt: 100})
	if err != nil {
		t.Fatal(err)
	}
	b, err := db.AddInboxItem(ctx, InboxItem{Kind: InboxLink, URL: "https://example.com/a_b", Text: "x", CreatedAt: 200, Source: "popup"})
	if err != nil {
		t.Fatal(err)
	}
	c, err := db.AddInboxItem(ctx, InboxItem{Kind: InboxVoice, Path: "C:/lib/Inbox/memo.webm", CreatedAt: 300})
	if err != nil {
		t.Fatal(err)
	}
	if a.ID == "" || a.ID == b.ID {
		t.Fatalf("ids: %q %q", a.ID, b.ID)
	}

	got, err := db.InboxItems(ctx, true, 0)
	if err != nil || len(got) != 3 || got[0].ID != c.ID || got[2].ID != a.ID {
		t.Fatalf("open list = %+v, %v", got, err)
	}
	if n, _ := db.OpenInboxCount(ctx); n != 3 {
		t.Fatalf("open count %d", n)
	}

	if err := db.UpdateInboxText(ctx, c.ID, "hello memo"); err != nil {
		t.Fatal(err)
	}
	if it, _ := db.GetInboxItem(ctx, c.ID); it.Text != "hello memo" {
		t.Fatalf("text = %q", it.Text)
	}
	if err := db.UpdateInboxText(ctx, "nope", "x"); core.AsAppError(err) == nil || core.AsAppError(err).Code != core.CodeNotFound {
		t.Fatalf("missing id: %v", err)
	}

	n, err := db.RouteInboxItems(ctx, []string{a.ID, b.ID, "ghost"}, "later", "", 1000)
	if err != nil || n != 2 {
		t.Fatalf("route = %d, %v", n, err)
	}
	// Routing again changes nothing: sorted items stay where they went.
	if n, _ := db.RouteInboxItems(ctx, []string{a.ID}, "board", "", 2000); n != 0 {
		t.Fatalf("re-route changed %d", n)
	}
	if n, _ := db.RouteInboxItems(ctx, []string{c.ID}, "project:Amp build", "Amp build", 3000); n != 1 {
		t.Fatalf("project route changed %d", n)
	}
	open, _ := db.InboxItems(ctx, true, 0)
	if len(open) != 0 {
		t.Fatalf("still open: %+v", open)
	}
	all, _ := db.InboxItems(ctx, false, 0)
	if len(all) != 3 {
		t.Fatalf("all = %d", len(all))
	}
	later, err := db.InboxRoutedTo(ctx, "later", 0)
	if err != nil || len(later) != 2 {
		t.Fatalf("later = %+v, %v", later, err)
	}
	if proj, _ := db.InboxRoutedTo(ctx, "project:", 0); len(proj) != 1 || proj[0].Project != "Amp build" {
		t.Fatalf("project = %+v", proj)
	}
	if odd, _ := db.InboxRoutedTo(ctx, "%", 0); len(odd) != 0 {
		t.Fatalf("a wildcard prefix matched %+v", odd)
	}
	by, _ := db.InboxItemsByID(ctx, []string{c.ID, "ghost", a.ID})
	if len(by) != 2 || by[0].ID != c.ID {
		t.Fatalf("by id = %+v", by)
	}
}
