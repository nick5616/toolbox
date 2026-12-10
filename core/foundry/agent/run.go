package agent

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// abandonAfter is how long a closed queue waits for a consumer that stopped
// reading before it drops what is left (so an abandoned run never leaks a
// goroutine).
var abandonAfter = 30 * time.Second

// pump is an unbounded FIFO that feeds a channel: push never blocks, so the
// reader goroutine is never held up by a slow consumer, and order is kept.
type pump[T any] struct {
	mu      sync.Mutex
	cond    *sync.Cond
	q       []T
	closed  bool
	out     chan T
	abandon chan struct{}
}

func newPump[T any]() *pump[T] {
	p := &pump[T]{out: make(chan T, 256), abandon: make(chan struct{})}
	p.cond = sync.NewCond(&p.mu)
	go p.loop()
	return p
}

func (p *pump[T]) push(v T) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed {
		return
	}
	p.q = append(p.q, v)
	p.cond.Signal()
}

// close ends the queue once what is queued has been delivered.
func (p *pump[T]) close() {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.closed = true
	p.cond.Broadcast()
	p.mu.Unlock()
	time.AfterFunc(abandonAfter, func() { close(p.abandon) })
}

func (p *pump[T]) loop() {
	defer close(p.out)
	for {
		p.mu.Lock()
		for len(p.q) == 0 && !p.closed {
			p.cond.Wait()
		}
		if len(p.q) == 0 {
			p.mu.Unlock()
			return
		}
		v := p.q[0]
		var zero T
		p.q[0] = zero
		p.q = p.q[1:]
		p.mu.Unlock()
		select {
		case p.out <- v:
		case <-p.abandon:
			return
		}
	}
}

// runCore is what the real and the fake run share: parsing, rendering, the
// transcript, the two queues and the final result.
type runCore struct {
	spec   Spec
	parser Parser
	rend   *Renderer
	evq    *pump[Event]
	tq     *pump[[]byte]

	tmu   sync.Mutex // transcript file
	tfile *os.File

	mu       sync.Mutex // parser, renderer, result, session
	result   *Result
	session  string
	finished bool
	onResult func() // called (outside mu) when the result event arrives

	done chan struct{}
	res  Result
	err  error
}

func newRunCore(s Spec) (*runCore, error) {
	c := &runCore{
		spec: s, rend: NewRenderer(s.Dir, s.Effort),
		evq: newPump[Event](), tq: newPump[[]byte](), done: make(chan struct{}),
	}
	if s.Transcript != "" {
		if err := os.MkdirAll(filepath.Dir(s.Transcript), 0o755); err != nil {
			return nil, fmt.Errorf("creating transcript folder: %w", err)
		}
		f, err := os.OpenFile(s.Transcript, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		if err != nil {
			return nil, fmt.Errorf("opening transcript: %w", err)
		}
		c.tfile = f
	}
	return c, nil
}

// feed handles one stdout line: transcript (verbatim), parse, queue.
func (c *runCore) feed(line string) {
	c.tmu.Lock()
	if c.tfile != nil {
		_, _ = c.tfile.WriteString(line + "\n")
	}
	c.tmu.Unlock()

	c.mu.Lock()
	evs := c.parser.Parse(line)
	var gotResult bool
	for _, ev := range evs {
		c.emitLocked(ev)
		if ev.Type == EvResult {
			gotResult = true
		}
	}
	cb := c.onResult
	c.mu.Unlock()
	if gotResult && cb != nil {
		cb()
	}
}

// stderrLine queues a stderr line as an EvStderr.
func (c *runCore) stderrLine(line string) {
	c.mu.Lock()
	c.emitLocked(Event{Type: EvStderr, Text: line})
	c.mu.Unlock()
}

func (c *runCore) emitLocked(ev Event) {
	if c.finished {
		return
	}
	switch ev.Type {
	case EvInit:
		c.session = ev.Session
	case EvResult:
		if ev.Result != nil {
			r := *ev.Result
			c.result = &r
		}
	}
	c.evq.push(ev)
	if b := c.rend.Render(ev); len(b) > 0 {
		c.tq.push(b)
	}
}

// snapshot returns the result received so far (nil = none) and the session.
func (c *runCore) snapshot() (*Result, string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.result == nil {
		return nil, c.session
	}
	r := *c.result
	return &r, c.session
}

// finish closes the queues and the transcript and releases Wait.
func (c *runCore) finish(res Result, err error) {
	c.mu.Lock()
	c.finished = true
	c.mu.Unlock()
	c.evq.close()
	c.tq.close()
	c.tmu.Lock()
	if c.tfile != nil {
		_ = c.tfile.Close()
		c.tfile = nil
	}
	c.tmu.Unlock()
	c.res, c.err = res, err
	close(c.done)
}

func (c *runCore) Events() <-chan Event    { return c.evq.out }
func (c *runCore) Terminal() <-chan []byte { return c.tq.out }

func (c *runCore) Wait() (Result, error) {
	<-c.done
	return c.res, c.err
}
