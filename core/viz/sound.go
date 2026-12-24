package viz

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"toolbox/core"
	"toolbox/core/arrange"
)

// Rendering sound (Phase 29). The main window renders a SoundPlan with the live
// mixer, offline, and streams 32-bit float stereo back over the raw-message
// protocol, one WAV per output. Files are written as the sound arrives, so
// hundreds of megabytes never sit in memory on either side: the window may be
// at most a few chunks ahead of what Go has acknowledged (viz:render-ack).

var _ arrange.AudioHost = (*RenderBroker)(nil)

// HostError implements arrange.AudioHost.
func (b *RenderBroker) HostError() error { return b.WaitForHost() }

const (
	soundKind    = "sound"
	soundEncoder = "wav-f32"
	mixOutput    = "mix"
	wavHeader    = 58
	frameBytes   = 8 // two float32
	// maxSoundSec bounds a plan (an hour).
	maxSoundSec = 3600
	// maxWavBytes keeps the RIFF sizes in 32 bits.
	maxWavBytes = math.MaxUint32 - wavHeader
)

// soundPlanFile is what the window fetches (the twin of viz/edit/headless.ts).
type soundPlanFile struct {
	Kind  string            `json:"kind"`
	Sound arrange.SoundPlan `json:"sound"`
}

// soundChunk is a piece of one output.
type soundChunk struct {
	output int
	data   []byte
	rest   int64 // so many bytes of silence instead
}

// soundJob is the sound side of one in-flight render. render.mu guards it
// until the writer is closed.
type soundJob struct {
	sampleRate int
	outputs    []string
	paths      []string
	files      []*os.File
	got        []int64
	chunks     chan soundChunk
	peak       float64
}

// outputsOf mirrors blocks/live-audio/render.ts outputsOf.
func outputsOf(p arrange.SoundPlan) []string {
	var out []string
	if p.Mix || !p.Stems {
		out = append(out, mixOutput)
	}
	if p.Stems {
		for _, l := range p.Lanes {
			out = append(out, l.ID)
		}
	}
	return out
}

func checkSoundPlan(p arrange.SoundPlan) error {
	if p.Version != arrange.SoundPlanVersion {
		return core.Errorf(core.CodeInternal, "This sound plan is from another version of Toolbox")
	}
	if p.SampleRate < 8000 || p.SampleRate > 192000 {
		return core.ValidationError("That sample rate isn't supported", nil)
	}
	if !(p.Seconds > 0) || p.Seconds > maxSoundSec {
		return core.ValidationError("The sound must be between a moment and an hour long", nil)
	}
	lanes := map[string]bool{}
	for _, l := range p.Lanes {
		if l.ID == "" || l.ID == mixOutput || lanes[l.ID] {
			return core.Errorf(core.CodeInternal, "The sound plan has a bad lane name %q", l.ID)
		}
		lanes[l.ID] = true
	}
	ids := map[string]bool{}
	for _, b := range p.Buffers {
		ids[b.ID] = true
		if _, err := os.Stat(b.Path); err != nil {
			return core.ValidationError(fmt.Sprintf("%s is missing", filepath.Base(b.Path)), nil)
		}
	}
	for _, l := range p.Lanes {
		for _, c := range l.Clips {
			if !ids[c.Buffer] {
				return core.Errorf(core.CodeInternal, "The sound plan points at a file it doesn't list")
			}
		}
	}
	return nil
}

// writeSoundPlan writes the window's copy of the plan, with paths as URLs.
func writeSoundPlan(dir string, p arrange.SoundPlan, urlFor func(string) (string, error)) (string, error) {
	urls := map[string]string{}
	buffers := make([]arrange.SoundBuffer, len(p.Buffers))
	for i, b := range p.Buffers {
		u, ok := urls[b.Path]
		if !ok {
			var err error
			if u, err = urlFor(b.Path); err != nil {
				return "", fmt.Errorf("sound url: %w", err)
			}
			urls[b.Path] = u
		}
		buffers[i] = arrange.SoundBuffer{ID: b.ID, Path: u, File: b.Path}
	}
	p.Buffers = buffers
	if p.Lanes == nil {
		p.Lanes = []arrange.SoundLane{}
	}
	data, err := json.Marshal(soundPlanFile{Kind: soundKind, Sound: p})
	if err != nil {
		return "", fmt.Errorf("encode sound plan: %w", err)
	}
	path := filepath.Join(dir, "sound-plan.json")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return "", fmt.Errorf("write sound plan: %w", err)
	}
	u, err := urlFor(path)
	if err != nil {
		return "", fmt.Errorf("sound plan url: %w", err)
	}
	return u, nil
}

// RenderSound implements arrange.AudioHost: the main window renders the plan
// with the live mixer, offline. Every render gets its own folder in job.TempDir:
// stems are named by lane, so a second render of the same piece (the dry stems)
// would otherwise write over the first.
func (b *RenderBroker) RenderSound(ctx context.Context, job *core.JobContext, plan arrange.SoundPlan) (arrange.SoundResult, error) {
	var none arrange.SoundResult
	if err := b.WaitForHost(); err != nil {
		return none, err
	}
	if err := checkSoundPlan(plan); err != nil {
		return none, err
	}
	select {
	case b.sem <- struct{}{}:
	default:
		job.Progress(core.IndeterminateProgress, "Waiting for another render to finish")
		select {
		case b.sem <- struct{}{}:
		case <-ctx.Done():
			return none, ctx.Err()
		}
	}
	defer func() { <-b.sem }()
	if err := ctx.Err(); err != nil {
		return none, err
	}

	tok := make([]byte, 16)
	if _, err := rand.Read(tok); err != nil {
		return none, fmt.Errorf("render token: %w", err)
	}
	if err := os.MkdirAll(job.TempDir, 0o755); err != nil {
		return none, fmt.Errorf("create temp folder: %w", err)
	}
	dir, err := os.MkdirTemp(job.TempDir, "sound-")
	if err != nil {
		return none, fmt.Errorf("create render folder: %w", err)
	}
	s := &soundJob{sampleRate: plan.SampleRate, outputs: outputsOf(plan)}
	r := &render{
		token: hex.EncodeToString(tok), job: job, tempDir: dir, sound: s,
		events: make(chan renderEvent, 64), touch: make(chan struct{}, 1), done: make(chan struct{}),
	}
	planURL, err := writeSoundPlan(dir, plan, b.urlFor)
	if err != nil {
		return none, core.Errorf(core.CodeInternal, "Couldn't prepare the sound").WithCause(err)
	}

	b.mu.Lock()
	b.active[r.token] = r
	b.mu.Unlock()
	ok := false
	defer func() {
		b.mu.Lock()
		delete(b.active, r.token)
		b.mu.Unlock()
		close(r.done)
		r.closeSound()
		if !ok {
			for _, p := range s.paths {
				_ = os.Remove(p)
			}
		}
	}()

	job.Progress(0, "Starting the sound renderer…")
	b.emitter.Emit(EventRender, RenderStart{Token: r.token, PlanURL: planURL, JobID: job.ID, Kind: soundKind})
	cancelRenderer := func() { b.emitter.Emit(EventRenderCancel, RenderCancel{Token: r.token}) }

	timer := time.NewTimer(startTimeout)
	defer timer.Stop()
	heard := false
	for {
		select {
		case <-ctx.Done():
			cancelRenderer()
			wait := time.NewTimer(cancelWait)
			defer wait.Stop()
			for {
				select {
				case ev := <-r.events:
					if ev.kind == evCancelled || ev.kind == evDone || ev.kind == evError {
						return none, context.Canceled
					}
				case <-wait.C:
					return none, context.Canceled
				}
			}
		case <-r.touch:
			heard = true
			timer.Reset(idleTimeout)
		case <-timer.C:
			cancelRenderer()
			msg := "The sound renderer stopped responding"
			if !heard {
				msg = "The sound renderer didn't start"
			}
			return none, core.Errorf(core.CodeInternal, "%s", msg).WithHint("Show Toolbox's window and try again")
		case ev := <-r.events:
			heard = true
			timer.Reset(idleTimeout)
			switch ev.kind {
			case evStart:
				job.Progress(0, "Rendering sound…")
			case evProgress:
				if ev.frames > 0 {
					job.Progress(math.Min(math.Max(float64(ev.frame)/float64(ev.frames), 0), 1), "Rendering sound…")
				}
			case evFail:
				cancelRenderer()
				return none, ev.err
			case evError:
				cancelRenderer()
				msg := ev.message
				if msg == "" {
					msg = "The sound couldn't be rendered"
				}
				return none, core.Errorf(core.CodeToolFailed, "%s", msg).WithHint(ev.detail)
			case evCancelled:
				if ctx.Err() != nil { // our own cancel, heard back before we looked
					cancelRenderer()
					return none, context.Canceled
				}
				return none, core.Errorf(core.CodeCancelled, "The sound renderer stopped")
			case evDone:
				res, err := b.finishSound(r, ev)
				ok = err == nil
				return res, err
			}
		}
	}
}

// closeSound stops accepting data, waits for the writer and closes the files.
func (r *render) closeSound() {
	r.closeWriter()
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, f := range r.sound.files {
		_ = f.Close()
	}
	r.sound.files = nil
}

func (b *RenderBroker) finishSound(r *render, ev renderEvent) (arrange.SoundResult, error) {
	var none arrange.SoundResult
	r.closeWriter()
	if err := r.writeErr.Load(); err != nil {
		return none, core.Errorf(core.CodeInternal, "Couldn't save the rendered sound").WithCause(*err)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	s, frames := r.sound, int64(ev.frames)
	damaged := core.Errorf(core.CodeInternal, "The rendered sound didn't arrive intact").WithHint("Try the render again")
	if !r.started || frames < 1 || ev.bytes != r.received || r.written.Load() != r.received {
		return none, damaged
	}
	res := arrange.SoundResult{Stems: map[string]string{}, Seconds: float64(frames) / float64(s.sampleRate), PeakDB: -240}
	if s.peak > 1e-12 {
		res.PeakDB = 20 * math.Log10(s.peak)
	}
	for i, name := range s.outputs {
		if s.got[i] < frames*frameBytes {
			return none, damaged
		}
		f := s.files[i]
		// The tail is trimmed here; then the header can say how long it is.
		if err := f.Truncate(wavHeader + frames*frameBytes); err != nil {
			return none, core.Errorf(core.CodeInternal, "Couldn't save the rendered sound").WithCause(err)
		}
		if _, err := f.WriteAt(floatWAVHeader(s.sampleRate, frames), 0); err != nil {
			return none, core.Errorf(core.CodeInternal, "Couldn't save the rendered sound").WithCause(err)
		}
		if err := f.Close(); err != nil {
			return none, core.Errorf(core.CodeInternal, "Couldn't save the rendered sound").WithCause(err)
		}
		if name == mixOutput {
			res.Mix = s.paths[i]
		} else {
			res.Stems[name] = s.paths[i]
		}
	}
	s.files = nil
	r.job.Progress(1, "Rendered")
	return res, nil
}

// floatWAVHeader is the 58-byte header of a stereo 32-bit float WAV.
func floatWAVHeader(sampleRate int, frames int64) []byte {
	data := uint32(frames * frameBytes)
	h := make([]byte, 0, wavHeader)
	le := binary.LittleEndian
	h = append(h, "RIFF"...)
	h = le.AppendUint32(h, data+wavHeader-8)
	h = append(h, "WAVEfmt "...)
	h = le.AppendUint32(h, 18)
	h = le.AppendUint16(h, 3) // IEEE float
	h = le.AppendUint16(h, 2)
	h = le.AppendUint32(h, uint32(sampleRate))
	h = le.AppendUint32(h, uint32(sampleRate*frameBytes))
	h = le.AppendUint16(h, frameBytes)
	h = le.AppendUint16(h, 32)
	h = le.AppendUint16(h, 0)
	h = append(h, "fact"...)
	h = le.AppendUint32(h, 4)
	h = le.AppendUint32(h, uint32(frames))
	h = append(h, "data"...)
	return le.AppendUint32(h, data)
}

var badFileRune = strings.NewReplacer("/", "_", "\\", "_", ":", "_", "*", "_", "?", "_", `"`, "_", "<", "_", ">", "_", "|", "_", "..", "_")

// handleSound handles "start" and "data" of a sound render; the other kinds
// are shared with video renders.
func (b *RenderBroker) handleSound(r *render, kind, args string) bool {
	switch kind {
	case "start":
		if r.beginSound(b, args) {
			r.push(renderEvent{kind: evStart})
		}
	case "data":
		r.soundData(args)
	case "done":
		var d struct {
			Frames int     `json:"frames"`
			Bytes  int64   `json:"bytes"`
			Peak   float64 `json:"peak"`
		}
		if err := json.Unmarshal([]byte(args), &d); err != nil {
			r.fail(core.Errorf(core.CodeInternal, "The renderer sent an unreadable message"))
			return true
		}
		r.mu.Lock()
		r.sound.peak = d.Peak
		r.mu.Unlock()
		r.push(renderEvent{kind: evDone, frames: d.Frames, bytes: d.Bytes})
	default:
		return false
	}
	return true
}

func (r *render) beginSound(b *RenderBroker, args string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.started || r.failed || r.closed {
		return false
	}
	s := r.sound
	var info struct {
		Encoder    string   `json:"encoder"`
		SampleRate int      `json:"sampleRate"`
		Outputs    []string `json:"outputs"`
	}
	if err := json.Unmarshal([]byte(args), &info); err != nil {
		r.failLocked(core.Errorf(core.CodeInternal, "The renderer sent an unreadable message"))
		return false
	}
	if info.Encoder != soundEncoder || info.SampleRate != s.sampleRate || strings.Join(info.Outputs, "\x00") != strings.Join(s.outputs, "\x00") {
		r.failLocked(core.Errorf(core.CodeInternal, "The renderer is set up differently from the plan"))
		return false
	}
	for i, name := range s.outputs {
		file := mixOutput + ".wav"
		if name != mixOutput {
			file = fmt.Sprintf("stem-%02d-%.60s.wav", i, badFileRune.Replace(name))
		}
		path := filepath.Join(r.tempDir, file)
		f, err := os.Create(path)
		if err == nil {
			s.paths, s.files = append(s.paths, path), append(s.files, f)
			_, err = f.Seek(wavHeader, io.SeekStart)
		}
		if err != nil {
			r.failLocked(core.Errorf(core.CodeInternal, "Couldn't save the rendered sound").WithCause(err))
			return false
		}
	}
	s.got = make([]int64, len(s.outputs))
	s.chunks = make(chan soundChunk, 16)
	r.started = true
	r.writerWG = make(chan struct{})
	go r.soundWriter(b, s.files, s.chunks, r.writerWG)
	return true
}

func (r *render) soundWriter(b *RenderBroker, files []*os.File, chunks chan soundChunk, exited chan struct{}) {
	defer close(exited)
	var lastAck int64
	for c := range chunks {
		if r.writeErr.Load() != nil {
			continue // drain
		}
		var err error
		if c.rest > 0 {
			// left as a hole: it reads as zeros
			_, err = files[c.output].Seek(c.rest, io.SeekCurrent)
		} else {
			_, err = files[c.output].Write(c.data)
		}
		if err != nil {
			e := fmt.Errorf("write sound: %w", err)
			r.writeErr.Store(&e)
			go r.push(renderEvent{kind: evFail, err: e})
			continue
		}
		n := r.written.Add(int64(len(c.data)) + c.rest)
		if n-lastAck >= ackEvery {
			lastAck = n
			b.emitter.Emit(EventRenderAck, RenderAck{Token: r.token, Bytes: n})
		}
	}
}

// soundData takes "<seq>|<output>|<base64>", or "~<bytes>" for silence.
func (r *render) soundData(args string) {
	seqStr, rest, ok := strings.Cut(args, "|")
	outStr, payload, ok2 := strings.Cut(rest, "|")
	seq, e1 := strconv.Atoi(seqStr)
	output, e2 := strconv.Atoi(outStr)
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.failed || r.closed {
		return
	}
	if !ok || !ok2 || e1 != nil || e2 != nil || !r.started || seq != r.nextSeq || output < 0 || output >= len(r.sound.outputs) {
		r.failLocked(core.Errorf(core.CodeInternal, "The renderer sent data out of order"))
		return
	}
	var raw []byte
	var err error
	hush := int64(0)
	if z, silent := strings.CutPrefix(payload, "~"); silent {
		if hush, err = strconv.ParseInt(z, 10, 64); err == nil && (hush <= 0 || hush%frameBytes != 0) {
			err = strconv.ErrRange
		}
	} else {
		raw, err = base64.StdEncoding.DecodeString(payload)
	}
	if err != nil {
		r.failLocked(core.Errorf(core.CodeInternal, "The renderer sent damaged data"))
		return
	}
	n := int64(len(raw)) + hush
	if r.received+n > maxBytes || r.sound.got[output]+n > maxWavBytes {
		r.failLocked(core.Errorf(core.CodeInternal, "The rendered sound is too large").WithHint("Render a shorter piece, or without stems"))
		return
	}
	r.nextSeq++
	r.received += n
	r.sound.got[output] += n
	r.sound.chunks <- soundChunk{output, raw, hush}
}
