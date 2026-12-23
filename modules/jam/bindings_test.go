package jam

import "testing"

func TestDefaultBindingsRoundTrip(t *testing.T) {
	s := NewService(New(Config{StateDir: t.TempDir()}))
	got, err := s.DefaultBindings()
	if err != nil || len(got) != 0 {
		t.Fatalf("fresh: %v %v", got, err)
	}
	want := []Binding{{ID: "b1", Device: "launchkey mini mk4 25", Message: "cc:21:0", Control: "gain", Target: "c1", Mode: "absolute"}}
	if err := s.SaveDefaultBindings(want); err != nil {
		t.Fatal(err)
	}
	got, err = s.DefaultBindings()
	if err != nil || len(got) != 1 || got[0] != want[0] {
		t.Fatalf("saved: %v %v", got, err)
	}
}
