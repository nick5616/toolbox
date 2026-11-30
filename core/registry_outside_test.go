package core

import (
	"slices"
	"testing"
)

func TestRegistryOutsideToolsComeAndGo(t *testing.T) {
	r := NewRegistry()
	var seen [][]string
	r.OnChange(func(ids []string) { seen = append(seen, ids) })
	if err := r.Register(stubModule{Descriptor{ID: "picks"}}); err != nil {
		t.Fatal(err)
	}
	if len(seen) != 0 {
		t.Fatalf("start-up registration announced: %v", seen)
	}
	r.Live()
	ext := Descriptor{ID: "ext-thing", Name: "Thing", Outside: &OutsideInfo{Tool: "thing", Status: OutsideUnchecked}}
	if err := r.Register(stubModule{ext}); err != nil {
		t.Fatal(err)
	}
	ext.Outside = &OutsideInfo{Tool: "thing", Status: OutsideReady}
	if err := r.Replace(stubModule{ext}); err != nil {
		t.Fatal(err)
	}
	if d, _ := r.Descriptor("ext-thing"); d.Outside.Status != OutsideReady {
		t.Fatalf("not replaced: %+v", d.Outside)
	}
	if err := r.Unregister("picks"); err == nil {
		t.Fatal("a built-in module was unregistered")
	}
	if err := r.Replace(stubModule{Descriptor{ID: "picks"}}); err == nil {
		t.Fatal("a built-in module was replaced")
	}
	if err := r.Unregister("ext-thing"); err != nil {
		t.Fatal(err)
	}
	if _, ok := r.Get("ext-thing"); ok {
		t.Fatal("still registered")
	}
	if len(seen) != 3 || !slices.Equal(seen[2], []string{"ext-thing"}) {
		t.Fatalf("changes: %v", seen)
	}
}
