// Package motw marks files as coming from the internet (Windows' "Mark of the
// Web", macOS' quarantine flag) so the OS warns before running them. The
// Downloader's file mode writes it on every download; Crate copies an
// archive's mark onto everything it unpacks, as Explorer and 7-Zip do.
// Writing a mark never fails a job: callers log the error and carry on.
package motw

// Mark is what a file's mark says.
type Mark struct {
	// Data is the raw mark: the Zone.Identifier stream on Windows, the
	// com.apple.quarantine attribute on macOS.
	Data []byte
}

// ForURL is a fresh mark for a file downloaded from url (zone 3, Internet).
func ForURL(url, referrer string) Mark { return forURL(url, referrer) }

// Read returns path's mark, or ok=false when it has none (or the OS has no
// marks).
func Read(path string) (m Mark, ok bool) { return read(path) }

// Write puts m on path. A zero mark is a no-op.
func Write(path string, m Mark) error {
	if len(m.Data) == 0 {
		return nil
	}
	return write(path, m)
}
