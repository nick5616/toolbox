package store

import (
	"context"
	"reflect"
	"testing"

	"toolbox/core/notes"
)

func noteEntry(path, title string, tags []string, links ...notes.Link) notes.Entry {
	return notes.Entry{Row: notes.Row{Path: path, Title: title, MTime: 1, Size: 10, Tags: tags}, Links: links}
}

func TestNotesIndexRoundTrip(t *testing.T) {
	db := openTest(t)
	ctx := context.Background()
	err := db.ApplyNotes(ctx, []notes.Entry{
		noteEntry("a.md", "Alpha", []string{"x", "y"}, notes.Link{Target: "b", Kind: "link"}, notes.Link{Target: "Music/loop.wav", Kind: "embed"}),
		noteEntry("sub/b.md", "Beta", []string{"x"}, notes.Link{Target: "a", Kind: "link", Heading: "Plan"}),
		noteEntry("c.md", "Gamma_100%", nil),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	all, err := db.Notes(ctx)
	if err != nil || len(all) != 3 || all[0].Title != "Alpha" || !reflect.DeepEqual(all[0].Tags, []string{"x", "y"}) || all[2].Tags == nil {
		t.Fatalf("notes = %+v, %v", all, err)
	}
	if r, ok, _ := db.Note(ctx, "sub/b.md"); !ok || r.Title != "Beta" || !reflect.DeepEqual(r.Tags, []string{"x"}) {
		t.Errorf("note = %+v %v", r, ok)
	}
	if _, ok, _ := db.Note(ctx, "nope.md"); ok {
		t.Error("a missing note was found")
	}
	if src, _ := db.BacklinkSources(ctx, []string{"a"}); !reflect.DeepEqual(src, []string{"sub/b.md"}) {
		t.Errorf("backlinks = %v", src)
	}
	if src, _ := db.BacklinkSources(ctx, []string{"Music/loop.wav"}); len(src) != 0 {
		t.Errorf("an embed is not a backlink: %v", src)
	}
	if src, _ := db.BacklinkSources(ctx, nil); src == nil || len(src) != 0 {
		t.Errorf("no targets = %#v", src)
	}
	tags, _ := db.Tags(ctx)
	if len(tags) != 2 || tags[0].Tag != "x" || tags[0].Count != 2 {
		t.Errorf("tags = %+v", tags)
	}
	if with, _ := db.NotesWithTag(ctx, "X"); len(with) != 2 {
		t.Errorf("with tag = %+v", with)
	}
	// SearchNotes treats % and _ literally.
	if rs, _ := db.SearchNotes(ctx, "100%", 10); len(rs) != 1 || rs[0].Path != "c.md" {
		t.Errorf("search = %+v", rs)
	}
	if rs, _ := db.SearchNotes(ctx, "b", 10); len(rs) == 0 || rs[0].Path != "sub/b.md" {
		t.Errorf("search prefix order = %+v", rs)
	}

	// Re-applying replaces links and tags; removing drops everything.
	if err := db.ApplyNotes(ctx, []notes.Entry{noteEntry("a.md", "Alpha 2", []string{"z"})}, []string{"sub/b.md"}); err != nil {
		t.Fatal(err)
	}
	if l, _ := db.LinksFrom(ctx, "a.md"); len(l) != 0 {
		t.Errorf("links not replaced: %+v", l)
	}
	if src, _ := db.BacklinkSources(ctx, []string{"a"}); len(src) != 0 {
		t.Errorf("a removed note still links: %v", src)
	}
	if tags, _ := db.Tags(ctx); len(tags) != 1 || tags[0].Tag != "z" {
		t.Errorf("tags after = %+v", tags)
	}
}
