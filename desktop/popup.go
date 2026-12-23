package desktop

import (
	"context"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
)

const (
	popupW = 440
	popupH = 560

	// The capture popup (Inbox, Phase 28 Part B) is a smaller sibling.
	capturePopupW = 420
	capturePopupH = 200
)

func timeoutCtx() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 3*time.Second)
}

// popupBackground returns the popup window colour for the theme.
func popupBackground(dark bool) application.RGBA {
	if dark {
		return application.NewRGB(19, 20, 23)
	}
	return application.NewRGB(247, 247, 249)
}

// popupPosition centres a w×h window horizontally in the work area and puts
// it in the upper third.
func popupPosition(wx, wy, ww, wh, w, h int) (x, y int) {
	x = wx + (ww-w)/2
	y = wy + (wh-h)/3
	if y < wy {
		y = wy
	}
	return x, y
}

// popup is one hidden always-on-top window: the clipboard history (zero
// name/view/size) or the Inbox capture box.
type popup struct {
	s     *Shell
	win   *application.WebviewWindow
	mu    sync.Mutex
	name  string
	title string
	view  string
	w, h  int
}

func (p *popup) dims() (name, title, view string, w, h int) {
	name, title, view, w, h = p.name, p.title, p.view, p.w, p.h
	if name == "" {
		name, title, view = "popup", "Clipboard history", "clipboard"
	}
	if w == 0 {
		w, h = popupW, popupH
	}
	return
}

func (p *popup) create() {
	name, title, view, w, h := p.dims()
	dark := p.s.o.DarkMode != nil && p.s.o.DarkMode()
	p.win = p.s.o.App.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             name,
		Title:            title,
		Width:            w,
		Height:           h,
		URL:              "/?window=popup&view=" + view,
		Frameless:        true,
		AlwaysOnTop:      true,
		Hidden:           true,
		HideOnFocusLost:  true,
		HideOnEscape:     true,
		DisableResize:    true,
		BackgroundColour: popupBackground(dark),
		Permissions:      secondaryPermissions(),
		Windows:          secondaryWindows(application.WindowsWindow{HiddenOnTaskbar: true}),
	})
	// Follow theme changes (the popup is hidden most of the time).
	p.s.o.Settings.OnChange(func(old, new core.Settings) {
		if old.Theme != new.Theme {
			p.applyTheme()
		}
	})
}

func (p *popup) applyTheme() {
	if p.win == nil || p.s.o.DarkMode == nil {
		return
	}
	p.win.SetBackgroundColour(popupBackground(p.s.o.DarkMode()))
}

func (p *popup) toggle() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.win == nil {
		return core.Errorf(core.CodeInternal, "The popup isn't ready yet")
	}
	if p.win.IsVisible() {
		p.win.Hide()
		return nil
	}
	_, _, view, w, h := p.dims()
	// --- auto-paste (WP-D2)
	if p.name == "" {
		p.s.rememberForPaste() // before we take focus (clipboard popup only)
	}
	// --- end auto-paste ---
	p.applyTheme()
	if scr := p.s.o.App.Screen.GetPrimary(); scr != nil {
		wa := scr.WorkArea
		x, y := popupPosition(wa.X, wa.Y, wa.Width, wa.Height, w, h)
		p.win.SetPosition(x, y)
	}
	p.win.Show()
	p.win.Focus()
	p.s.o.Emitter.Emit(core.EventWindowShow, core.ShowView{View: view})
	return nil
}

func (p *popup) hide() error {
	if p.win != nil {
		p.win.Hide()
	}
	return nil
}
