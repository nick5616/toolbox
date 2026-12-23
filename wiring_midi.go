package main

// Phase 29 (Jam): where MIDI controllers are allowed.
//
// Since Chromium 124 every use of Web MIDI needs a permission, with or without
// SysEx, and WebView2 reports even requestMIDIAccess({sysex: false}) as
// COREWEBVIEW2_PERMISSION_KIND_MIDI_SYSTEM_EXCLUSIVE_MESSAGES (11; seen on
// Windows: https://github.com/lsegal/zvid/pull/1580). Wails v3.0.0 has no
// PermissionType for MIDI, but its Windows-only map takes any WebView2 kind.
// Only the main window gets this entry; the page asks only when the person
// opens Controllers or has bindings saved (tools/jam/controllers), and never
// asks for SysEx. If a WebView2 reports another kind, it shows its own prompt
// and a refusal is said on screen.
//
// macOS and Linux webviews have no Web MIDI at all.

import "github.com/wailsapp/wails/v3/pkg/application"

const webview2PermissionMIDI = application.CoreWebView2PermissionKind(11)

// allowMIDI lets the window's page use MIDI controllers without WebView2's
// prompt. Call it on the main window's options only.
func allowMIDI(o *application.WebviewWindowOptions) {
	if o.Windows.Permissions == nil {
		o.Windows.Permissions = map[application.CoreWebView2PermissionKind]application.CoreWebView2PermissionState{}
	}
	o.Windows.Permissions[webview2PermissionMIDI] = application.CoreWebView2PermissionStateAllow
}
