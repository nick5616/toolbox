//go:build !windows && !darwin

package pty

import "context"

func open(ctx context.Context, s Spec) (PTY, error) { return nil, ErrUnsupported }
