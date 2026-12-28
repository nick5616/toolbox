package crate

import (
	"context"
	"errors"
	"fmt"
	"io"
	"path/filepath"

	"toolbox/core"
)

// testArchive reads every entry of one archive to its end (the libraries
// verify the checksums) and writes nothing.
func (m *Module) testArchive(ctx context.Context, job *core.JobContext, path, pw string) (TestResult, error) {
	res := TestResult{Archive: path, Bad: []string{}}
	a, err := openArchive(path, pw)
	if err != nil {
		return res, err
	}
	job.Progress(core.IndeterminateProgress, "Testing "+filepath.Base(path))
	var total, done int64
	files := 0
	if !a.streamed {
		_ = a.walk(ctx, false, func(e *rawEntry, _ func() (io.Reader, error)) error {
			if e.Skip == "" && !e.Dir && e.Size > 0 {
				total += e.Size
			}
			return nil
		})
	}
	buf := make([]byte, copyBuf)
	walkErr := a.walk(ctx, true, func(e *rawEntry, body func() (io.Reader, error)) error {
		if e.Skip != "" || e.Dir {
			return nil
		}
		files++
		var read int64
		r, err := body()
		if err == nil {
			for {
				if cerr := ctx.Err(); cerr != nil {
					return cerr
				}
				n, rerr := r.Read(buf)
				read += int64(n)
				done += int64(n)
				if e.declared >= 0 && read > e.declared {
					err = errDamaged(errors.New("entry is larger than its header says"))
					break
				}
				if rerr != nil {
					if !errors.Is(rerr, io.EOF) {
						err = rerr
					}
					break
				}
			}
			if err == nil && e.declared >= 0 && read != e.declared {
				err = errDamaged(errors.New("entry is shorter than its header says"))
			}
		}
		if total > 0 {
			job.Progress(float64(done)/float64(total), fmt.Sprintf("Testing %s files", commas(files)))
		}
		if err != nil {
			if isPasswordProblem(err) {
				return err
			}
			if cerr := ctx.Err(); cerr != nil {
				return cerr
			}
			res.Bad = append(res.Bad, e.Path+": "+reason(err))
		}
		return nil
	})
	res.Files = files
	if walkErr != nil {
		if isPasswordProblem(walkErr) || ctx.Err() != nil {
			return res, walkErr
		}
		res.Bad = append(res.Bad, "the rest of the archive: "+reason(walkErr))
	}
	res.OK = len(res.Bad) == 0
	if len(res.Bad) > maxListed {
		res.Bad = append(res.Bad[:maxListed:maxListed], "…and more")
	}
	return res, nil
}

// isPasswordProblem is true for the errors that mean "give a password".
func isPasswordProblem(err error) bool {
	return passwordField(err) != "" || errors.Is(err, errZipPasswordV)
}

// reason is a short user-facing cause for a bad entry.
func reason(err error) string {
	var ae *core.AppError
	if errors.As(err, &ae) {
		if ae.Err != nil {
			return ae.Message + " (" + ae.Err.Error() + ")"
		}
		return ae.Message
	}
	return err.Error()
}

// test runs ActionTest for every input.
func (m *Module) test(ctx context.Context, job *core.JobContext, o Options) error {
	pw, err := m.password(o.PasswordRef)
	if err != nil {
		return err
	}
	var all TestResult
	all.Bad = []string{}
	badFiles := 0
	for i, in := range job.Inputs {
		sub := job
		if len(job.Inputs) > 1 {
			sub = job.Scoped(float64(i)/float64(len(job.Inputs)), float64(i+1)/float64(len(job.Inputs)))
		}
		res, err := m.testArchive(ctx, sub, in, pw)
		if err != nil {
			return err
		}
		badFiles += len(res.Bad)
		if len(job.Inputs) == 1 {
			all = res
		} else {
			all.Files += res.Files
			for _, b := range res.Bad {
				all.Bad = append(all.Bad, filepath.Base(in)+": "+b)
			}
		}
	}
	if len(job.Inputs) > 1 {
		all.OK = badFiles == 0
		if len(all.Bad) > maxListed {
			all.Bad = append(all.Bad[:maxListed:maxListed], "…and more")
		}
	}
	if err := job.SetResult(all); err != nil {
		return err
	}
	if badFiles > 0 {
		noun := "files are"
		if badFiles == 1 {
			noun = "file is"
		}
		return core.Errorf(core.CodeToolFailed, "%d %s damaged", badFiles, noun).WithHint(all.Bad[0])
	}
	job.Progress(1, fmt.Sprintf("All %s files are fine", commas(all.Files)))
	return nil
}
