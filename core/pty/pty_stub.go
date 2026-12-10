package pty

import "context"

// Wave 0 stub; F4 replaces it with pty_windows.go / pty_darwin.go.
func open(ctx context.Context, s Spec) (PTY, error) { return nil, ErrUnsupported }
