package horizon

import (
	"context"
	"fmt"
	"strings"

	"toolbox/core"
	"toolbox/core/proc"
)

// cutAudio writes `seconds` of src from `from`, with short fades so it starts
// and ends cleanly.
func cutAudio(ctx context.Context, job *core.JobContext, ffmpeg, src, out string, from, seconds float64) error {
	res, err := proc.Run(ctx, proc.Spec{Path: ffmpeg, Args: []string{
		"-hide_banner", "-nostdin", "-v", "error", "-n",
		"-ss", fmt.Sprintf("%.3f", from), "-t", fmt.Sprintf("%.3f", seconds), "-i", src,
		"-af", fmt.Sprintf("afade=t=in:d=0.02,afade=t=out:st=%.3f:d=0.6", seconds-0.6),
		"-c:a", "pcm_s24le", out,
	}})
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return core.Errorf(core.CodeToolFailed, "FFmpeg couldn't cut the hook").WithHint(strings.Join(res.StderrTail, "\n")).WithCause(err)
	}
	return nil
}
