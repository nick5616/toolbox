package foundry

import (
	"encoding/base64"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	termKeep      = 2 << 20   // bytes of a run's terminal kept in memory
	termSlack     = 256 << 10 // the buffer may grow this far past termKeep before it is trimmed
	termChunkRaw  = 48 << 10  // 48 KiB raw = 64 KiB base64
	termFlush     = 50 * time.Millisecond
	termFileRead  = 4 << 20 // most a backlog read from disk returns
	termEndedKept = 20      // finished runs whose buffer stays in memory
)

// termBuf holds one run's ANSI stream: the last 2 MiB in memory (the offset of
// the first kept byte is base), everything on disk, and a 50 ms batcher that
// emits foundry:term chunks.
type termBuf struct {
	mu      sync.Mutex
	runID   string
	path    string
	file    *os.File
	base    int64
	buf     []byte
	total   int64
	pending []byte
	pendSeq int64
	timer   *time.Timer
	emit    func(TermChunk)
	live    bool
}

func newTermBuf(runID, path string, emit func(TermChunk)) *termBuf {
	return &termBuf{runID: runID, path: path, emit: emit, live: true}
}

// Write appends p and returns its offset in the run's stream.
func (t *termBuf) Write(p []byte) int64 {
	if len(p) == 0 {
		return t.total
	}
	t.mu.Lock()
	off := t.total
	if t.file == nil && t.path != "" {
		if err := os.MkdirAll(filepath.Dir(t.path), 0o755); err == nil {
			t.file, _ = os.OpenFile(t.path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
		}
	}
	if t.file != nil {
		_, _ = t.file.Write(p)
	}
	t.buf = append(t.buf, p...)
	t.total += int64(len(p))
	if len(t.buf) > termKeep+termSlack {
		cut := len(t.buf) - termKeep
		t.buf = append([]byte(nil), t.buf[cut:]...)
		t.base += int64(cut)
	}
	if len(t.pending) == 0 {
		t.pendSeq = off
	}
	t.pending = append(t.pending, p...)
	if t.timer == nil && t.emit != nil {
		t.timer = time.AfterFunc(termFlush, t.flush)
	}
	t.mu.Unlock()
	return off
}

func (t *termBuf) flush() {
	t.mu.Lock()
	t.timer = nil
	data, seq := t.pending, t.pendSeq
	t.pending = nil
	emit := t.emit
	t.mu.Unlock()
	if emit == nil {
		return
	}
	for len(data) > 0 {
		n := len(data)
		if n > termChunkRaw {
			n = termChunkRaw
		}
		emit(TermChunk{RunID: t.runID, Seq: seq, Data: base64.StdEncoding.EncodeToString(data[:n])})
		data, seq = data[n:], seq+int64(n)
	}
}

// Close flushes what is pending and closes the file.
func (t *termBuf) Close() {
	t.mu.Lock()
	if t.timer != nil {
		t.timer.Stop()
		t.timer = nil
	}
	t.live = false
	f := t.file
	t.file = nil
	t.mu.Unlock()
	t.flush()
	if f != nil {
		_ = f.Close()
	}
}

func (t *termBuf) isLive() bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.live
}

// Backlog returns the stream from offset from: from memory when it is still
// there, else from the file.
func (t *termBuf) Backlog(from int64) (int64, []byte) {
	t.mu.Lock()
	if from < 0 {
		from = 0
	}
	if from >= t.base {
		var out []byte
		if from < t.total {
			out = append([]byte(nil), t.buf[from-t.base:]...)
		}
		t.mu.Unlock()
		return from, out
	}
	path := t.path
	t.mu.Unlock()
	return from, readTermFile(path, from)
}

// readTermFile reads up to termFileRead bytes of a finished terminal from off.
func readTermFile(path string, off int64) []byte {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	if _, err := f.Seek(off, io.SeekStart); err != nil {
		return nil
	}
	b, _ := io.ReadAll(io.LimitReader(f, termFileRead))
	return b
}

func (e *Engine) newTerm(runID string) *termBuf {
	t := newTermBuf(runID, e.o.Paths.TermFile(runID), func(c TermChunk) { e.o.Emitter.Emit(EventTerm, c) })
	e.termMu.Lock()
	e.terms[runID] = t
	e.termOrder = append(e.termOrder, runID)
	e.termMu.Unlock()
	return t
}

// endTerm closes a run's buffer and evicts old finished ones.
func (e *Engine) endTerm(t *termBuf) {
	t.Close()
	e.termMu.Lock()
	defer e.termMu.Unlock()
	ended := 0
	for i := len(e.termOrder) - 1; i >= 0; i-- {
		tb := e.terms[e.termOrder[i]]
		if tb != nil && !tb.isLive() {
			ended++
		}
	}
	for ended > termEndedKept && len(e.termOrder) > 0 {
		id := e.termOrder[0]
		tb := e.terms[id]
		if tb != nil && tb.isLive() {
			break
		}
		delete(e.terms, id)
		e.termOrder = e.termOrder[1:]
		ended--
	}
}

// TermBacklog serves a late viewer: the last 2 MiB from memory, older bytes
// and finished runs from the terminal file.
func (e *Engine) TermBacklog(runID string, from int64) (TermBacklog, error) {
	e.termMu.Lock()
	t := e.terms[runID]
	e.termMu.Unlock()
	if t != nil {
		off, data := t.Backlog(from)
		return TermBacklog{RunID: runID, From: off, Data: base64.StdEncoding.EncodeToString(data), Live: t.isLive()}, nil
	}
	if from < 0 {
		from = 0
	}
	data := readTermFile(e.o.Paths.TermFile(runID), from)
	return TermBacklog{RunID: runID, From: from, Data: base64.StdEncoding.EncodeToString(data)}, nil
}
