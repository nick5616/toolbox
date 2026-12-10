package pty

import (
	"errors"
	"io"
)

var errClosed = errors.New("the terminal is closed")

// eof is what Read returns once the program's terminal is gone.
var eof = io.EOF

// dims returns a sane size (defaults 80x24).
func dims(s Spec) (cols, rows int) {
	cols, rows = s.Cols, s.Rows
	if cols <= 0 || cols > 1000 {
		cols = 80
	}
	if rows <= 0 || rows > 1000 {
		rows = 24
	}
	return
}
