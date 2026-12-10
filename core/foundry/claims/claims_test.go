package claims

import (
	"reflect"
	"testing"

	"toolbox/core/foundry/claims/claimfs"
)

func TestAdapter(t *testing.T) {
	dir := t.TempDir()
	c := New(dir)
	if busy, err := c.Claim("p", "F-1", []string{"a.go"}); err != nil || len(busy) != 0 {
		t.Fatal(busy, err)
	}
	busy, _ := c.Claim("p", "F-2", []string{"a.go"})
	if !reflect.DeepEqual(busy, map[string]string{"a.go": "F-1"}) {
		t.Fatalf("busy = %v", busy)
	}
	if err := c.SetQuiet("p", "verify"); err != nil {
		t.Fatal(err)
	}
	if !claimfs.New(dir).Quiet("p") {
		t.Fatal("quiet not visible to the hook's store")
	}
	c.ClearQuiet("p")
	claimfs.New(dir).AppendDenial("p", claimfs.Denial{Item: "F-2", Path: "a.go", Holder: "F-1"})
	ds, err := c.Denials("p")
	if err != nil || len(ds) != 1 || ds[0].Holder != "F-1" || ds[0].Item != "F-2" {
		t.Fatal(ds, err)
	}
	if ds, _ := c.Denials("p"); ds == nil || len(ds) != 0 {
		t.Fatalf("second read = %#v", ds)
	}
	c.ReleaseItem("p", "F-1")
	if h, _ := c.Holders("p"); len(h) != 0 {
		t.Fatal(h)
	}
}
