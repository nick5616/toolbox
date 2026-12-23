package desktop

import "github.com/wailsapp/wails/v3/pkg/application"

// secondaryPermissions are what every window except the main one gets. Wails
// allows everything (camera and microphone included) in a WebView2 window that
// has no permission list at all, so pop-outs and popups must say no
// themselves: only the main window may use them (CLAUDE.md "Camera and
// microphone"). Reading the clipboard stays allowed, as it was.
func secondaryPermissions() map[application.PermissionType]application.Permission {
	return map[application.PermissionType]application.Permission{
		application.PermissionCamera:        application.PermissionDeny,
		application.PermissionMicrophone:    application.PermissionDeny,
		application.PermissionGeolocation:   application.PermissionDeny,
		application.PermissionClipboardRead: application.PermissionAllow,
	}
}

// secondaryWindows denies MIDI (WebView2 kind 11), which has no
// application.PermissionType.
func secondaryWindows(o application.WindowsWindow) application.WindowsWindow {
	o.Permissions = map[application.CoreWebView2PermissionKind]application.CoreWebView2PermissionState{
		application.CoreWebView2PermissionKind(11): application.CoreWebView2PermissionStateDeny,
	}
	return o
}
