package store

import (
	"context"
	"testing"

	"toolbox/core"
)

func TestLaterStore(t *testing.T) {
	ctx := context.Background()
	s := openTemp(t).LaterStore()
	if items, err := s.List(ctx); err != nil || len(items) != 0 || items == nil {
		t.Fatalf("empty list = %v %v", items, err)
	}
	a := LaterItem{ID: "a", Kind: "link", Title: "A", URL: "https://a.example", State: "todo", CreatedAt: 1, UpdatedAt: 1}
	b := LaterItem{ID: "b", Kind: "video", Title: "B", Path: `C:\v.mp4`, State: "doing", PositionMs: 4000, CreatedAt: 2, UpdatedAt: 5}
	for _, it := range []LaterItem{a, b} {
		if err := s.Put(ctx, it); err != nil {
			t.Fatal(err)
		}
	}
	items, _ := s.List(ctx)
	if len(items) != 2 || items[0].ID != "b" {
		t.Fatalf("order = %+v", items)
	}
	a.State, a.Note, a.SnoozeUntil, a.UpdatedAt = "doing", "later", 99, 9
	if err := s.Put(ctx, a); err != nil {
		t.Fatal(err)
	}
	got, err := s.Get(ctx, "a")
	if err != nil || got.State != "doing" || got.Note != "later" || got.SnoozeUntil != 99 || got.CreatedAt != 1 {
		t.Fatalf("update = %+v %v", got, err)
	}
	if _, err := s.Get(ctx, "zzz"); !core.IsCode(err, core.CodeNotFound) {
		t.Errorf("missing item error = %v", err)
	}
	if it, ok, _ := s.FindOpen(ctx, "https://a.example", ""); !ok || it.ID != "a" {
		t.Errorf("FindOpen url = %+v %v", it, ok)
	}
	if _, ok, _ := s.FindOpen(ctx, "", `C:\v.mp4`); !ok {
		t.Error("FindOpen path")
	}
	if _, ok, _ := s.FindOpen(ctx, "", ""); ok {
		t.Error("an empty find matched")
	}
	b.State, b.UpdatedAt = "done", 10
	_ = s.Put(ctx, b)
	if _, ok, _ := s.FindOpen(ctx, "", `C:\v.mp4`); ok {
		t.Error("a done item counts as open")
	}
	if err := s.Delete(ctx, []string{"a", "b", "ghost"}); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, nil); err != nil {
		t.Fatal(err)
	}
	if items, _ = s.List(ctx); len(items) != 0 {
		t.Errorf("after delete = %+v", items)
	}
}

func TestLaterCheckConstraints(t *testing.T) {
	s := openTemp(t).LaterStore()
	bad := LaterItem{ID: "x", Kind: "bogus", Title: "x", State: "todo", CreatedAt: 1, UpdatedAt: 1}
	if err := s.Put(context.Background(), bad); err == nil {
		t.Error("an unknown kind was stored")
	}
}
