package crate

// FROZEN (docs/specs/crate.md §3): the UI and the pipeline step build on these.

// Action is what a Crate job does.
type Action string

const (
	ActionExtract Action = "extract" // unpack archives
	ActionTest    Action = "test"    // read every entry, check its checksum, write nothing
	ActionPack    Action = "pack"    // make one archive of the inputs (files and folders)
)

// Dest is where an extract job unpacks.
type Dest string

const (
	DestLibrary Dest = "library" // <library>/Unpacked/ (default)
	DestBeside  Dest = "beside"  // next to the archive
	DestFolder  Dest = "folder"  // Options.Folder
)

// PackFormat is what ActionPack makes.
type PackFormat string

const (
	PackZip   PackFormat = "zip"
	PackTarGz PackFormat = "tar.gz"
)

// Options are a Crate job's options.
type Options struct {
	Action Action `json:"action"`
	Dest   Dest   `json:"dest"`
	// Folder is the destination for DestFolder (absolute).
	Folder string `json:"folder"`
	// OwnFolder unpacks into a new folder named after the archive (default),
	// else straight into the destination (never overwriting).
	OwnFolder bool `json:"ownFolder"`
	// Entries limits extraction to these entry paths (as Listing.Entries
	// gives them; a folder means everything inside it). Empty = everything.
	Entries []string `json:"entries"`
	// PasswordRef comes from Service.SetPassword. The password itself is
	// never in options, the DB or logs.
	PasswordRef string     `json:"passwordRef"`
	PackFormat  PackFormat `json:"packFormat"`
	// PackName is the archive's file name without extension ("" = from the
	// first input).
	PackName string `json:"packName"`
}

// DefaultOptions: extract into the Library, each archive in its own folder.
func DefaultOptions() Options {
	return Options{Action: ActionExtract, Dest: DestLibrary, OwnFolder: true, Entries: []string{}, PackFormat: PackZip}
}

// Entry is one file or folder inside an archive.
type Entry struct {
	// Path is the entry's cleaned slash path inside the archive ("a/b.txt").
	Path string `json:"path"`
	Name string `json:"name"`
	Dir  bool   `json:"dir"`
	// Size is the unpacked size; Packed the compressed size (-1 unknown).
	Size   int64 `json:"size"`
	Packed int64 `json:"packed"`
	// Modified is Unix ms (0 = unknown).
	Modified  int64 `json:"modified"`
	Encrypted bool  `json:"encrypted"`
	// Program is true for files that run code when opened (.exe, .msi,
	// .bat, .ps1, .app, .pkg, …): Crate never opens these, only unpacks them.
	Program bool `json:"program"`
	// Skip says why this entry is never unpacked ("" = it is): "link"
	// (symbolic or hard link), "special" (device, pipe), "unsafe path"
	// (absolute, or climbs out of the destination).
	Skip string `json:"skip"`
}

// Listing is what is inside an archive.
type Listing struct {
	Path string `json:"path"`
	Name string `json:"name"`
	// Format: "rar", "zip", "7z", "tar", "tar.gz", "tar.bz2", "tar.xz",
	// "tar.zst", "gz", "bz2", "xz", "zst".
	Format string `json:"format"`
	// Size is the archive's own size on disk (all volumes).
	Size     int64 `json:"size"`
	Unpacked int64 `json:"unpacked"`
	Files    int   `json:"files"`
	Folders  int   `json:"folders"`
	// Encrypted: at least one entry needs a password.
	Encrypted bool `json:"encrypted"`
	// NeedsPassword: the names themselves are encrypted, so nothing could be
	// listed without one (Entries is empty).
	NeedsPassword bool `json:"needsPassword"`
	Solid         bool `json:"solid"`
	// Volumes are the parts of a multi-volume archive, in order (just the
	// archive itself otherwise).
	Volumes []string `json:"volumes"`
	Entries []Entry  `json:"entries"`
	// Truncated: more than MaxListEntries entries; the rest aren't listed
	// (extracting everything still unpacks them).
	Truncated bool   `json:"truncated"`
	Comment   string `json:"comment"`
}

// MaxListEntries caps Listing.Entries.
const MaxListEntries = 200_000

// TestResult is an ActionTest job's result (job.SetResult).
type TestResult struct {
	Archive string `json:"archive"`
	OK      bool   `json:"ok"`
	Files   int    `json:"files"`
	// Bad lists entries that failed, as "path: reason".
	Bad []string `json:"bad"`
}

// ExtractResult is an ActionExtract job's result (job.SetResult).
type ExtractResult struct {
	Archive string `json:"archive"`
	// Folder is where the files went (the new folder, or the destination).
	Folder string `json:"folder"`
	Files  int    `json:"files"`
	Bytes  int64  `json:"bytes"`
	// Skipped lists entries not unpacked, as "path: reason".
	Skipped []string `json:"skipped"`
	// Renamed lists names changed to be valid on this OS, as "from → to".
	Renamed []string `json:"renamed"`
}
