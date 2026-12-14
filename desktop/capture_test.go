package desktop

import (
	"testing"

	"toolbox/core"
)

func TestCapturePopupIsASeparateSmallWindow(t *testing.T) {
	clip := &popup{}
	name, _, view, w, h := clip.dims()
	if name != "popup" || view != "clipboard" || w != popupW || h != popupH {
		t.Fatalf("clipboard popup = %s %s %dx%d", name, view, w, h)
	}
	capture := &popup{name: "capture", title: "Capture to Inbox", view: "capture", w: capturePopupW, h: capturePopupH}
	name, _, view, w, h = capture.dims()
	if name != "capture" || view != "capture" || w != capturePopupW || h != capturePopupH {
		t.Fatalf("capture popup = %s %s %dx%d", name, view, w, h)
	}
	if w >= popupW || h >= popupH {
		t.Fatalf("the capture box should be smaller than the clipboard popup: %dx%d", w, h)
	}
}

func TestCaptureHotkeyHasADefaultAndIsRegistered(t *testing.T) {
	accel := core.DefaultHotkeys()[core.HotkeyCapture]
	if accel != "CmdOrCtrl+Alt+N" {
		t.Fatalf("default = %q", accel)
	}
	if _, ok := core.CanonicalAccelerator(accel); !ok {
		t.Fatalf("%q is not a valid accelerator", accel)
	}
	reg := newFakeReg()
	hit := false
	m := newHotkeyManager(reg, nil, map[string]func(){core.HotkeyCapture: func() { hit = true }})
	st := m.Apply(map[string]string{core.HotkeyCapture: accel})
	found := false
	for _, s := range st {
		if s.Action == core.HotkeyCapture {
			found = s.Registered
		}
	}
	if !found {
		t.Fatalf("status = %+v", st)
	}
	for _, cb := range reg.live {
		cb()
	}
	if !hit {
		t.Fatal("the capture callback did not run")
	}
}
