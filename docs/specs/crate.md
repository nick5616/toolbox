# Crate, and direct file downloads

Dec 28, 2026 · asked for by Nicole ("basically WinRAR but my own", "I gave the link and it did it"). Two small additions on top of Phase 29; every rule in CLAUDE.md holds.

## 1. Goals

- **Crate** (`crate`, category Utility, built in, no download): open an archive, see what is inside, test it, unpack all or part of it **safely**, and pack files and folders into a zip or tar.gz. WinRAR's everyday jobs, our own way.
- **Downloader file mode**: paste a link to a file and get that file, as safely as a downloader can: HTTPS only, the server's address checked, resumable, an optional SHA-256 check, the real file type named, and the file marked as from the internet.

Non-goals: making RAR or 7z archives (RAR is proprietary; no pure-Go 7z writer), self-extracting archives, repairing archives, opening disk images, scraping file-hosting sites (a link that answers with a web page is refused with a clear message), running anything.

## 2. Formats (Go only, no external tools)

| Format | Library | List | Extract | Password |
|---|---|---|---|---|
| RAR 1.5–5, multi-volume (`.part1.rar`, `.r00`), solid | `github.com/nwaples/rardecode/v2` (`List`, `OpenReader`, `Password`) | yes | yes | yes, incl. encrypted names |
| ZIP (incl. zip64) | `archive/zip` | yes | yes | no (traditional/AES zips: entry marked `Encrypted`, extract fails with a clear "Crate can't open password-protected zips yet") |
| 7z | `github.com/bodgit/sevenzip` (`OpenReaderWithPassword`) | yes | yes | yes |
| tar, tar.gz/tgz, tar.bz2/tbz, tar.xz/txz, tar.zst/tzst | `archive/tar` + `compress/gzip`, `compress/bzip2`, `github.com/ulikunitz/xz`, `github.com/klauspost/compress/zstd` | yes | yes | — |
| gz, bz2, xz, zst (one file) | same | one entry (name = archive name minus the extension) | yes | — |
| `.001` split 7z/zip | volumes joined with a multi-reader | yes | yes | as the format |

The format is found from the **first bytes** (`Rar!\x1a\x07`, `PK\x03\x04`/`PK\x05\x06`, `7z\xbc\xaf\x27\x1c`, gzip `1f 8b`, bzip2 `BZh`, xz `fd 37 7a 58 5a 00`, zstd `28 b5 2f fd`, tar `ustar` at 257), never the name alone. `Service.IsArchive` uses the same check. A later RAR volume (`.part2.rar`, `.r01`) opens as the whole set from its first part; Listing.Volumes lists the parts found.

## 3. Contracts (frozen in the foundation commit)

- `modules/crate/types.go`: `Action` (extract | test | pack), `Dest` (library | beside | folder), `PackFormat` (zip | tar.gz), `Options`, `Entry`, `Listing`, `TestResult`, `ExtractResult`, `MaxListEntries`.
- `modules/crate/service.go`: `Defaults`, `StepShape`, `IsArchive(path)`, `List(path, passwordRef)`, `SetPassword(pw) ref`, `ForgetPassword(ref)`, `Peek(archive, entry, passwordRef) path`, `Enqueue(inputs, opts)`.
- `modules/crate/module.go`: descriptor (`Accepts{Any: true}`: archives open, anything else packs), `Extensions`, `Config{TmpDir}`.
- `core/motw`: `ForURL`, `Read`, `Write` (Mark of the Web on Windows, quarantine attribute on macOS).
- `modules/downloader/options.go`: `ModeFile = "file"`, `Options.Checksum`.

## 4. Crate behaviour

**Passwords** live only in the module's in-memory store (the PDF pattern: opaque ULID refs, 24 h TTL, never in options, the DB, logs or errors). A wrong password is `core.ValidationError("That password didn't open it.", {"password": "wrong"})`; a missing one for encrypted names is the same with message "This archive needs a password." and field `password: "needed"`. A job whose ref is gone (app restarted) fails with "Enter the password again." (field `password: "needed"`).

**Extract** (one job per archive):
- Destination: `job.OutputDir` (Library/Unpacked) for `library`; the archive's folder for `beside`; `Options.Folder` for `folder` (must be an existing absolute folder). With `OwnFolder` a new folder named after the archive (volume suffixes `.part1`, extensions `.tar.gz` etc. stripped) is made with a unique name (`Name (2)`); never merged into an existing one.
- **Never outside the destination**: every entry path is cleaned; absolute paths, drive letters, UNC paths, and anything that climbs out with `..` are skipped (`Skip: "unsafe path"`), checked again on the final joined path.
- **No links, no specials**: symbolic and hard links, devices and pipes are skipped (`"link"`, `"special"`).
- **Never overwrite**: an existing file (or a duplicate entry) gets `name (2).ext`. Nothing is ever deleted except Crate's own half-written file when an entry fails or the job is cancelled.
- **Names valid on this OS**: on Windows `<>:"|?*` and control chars become `_`, trailing dots/spaces are trimmed, reserved names (`CON`, `NUL`, `COM1`… with any extension) get a leading `_`. Every change is listed in `ExtractResult.Renamed`.
- **Bombs**: an entry that unpacks more bytes than its header says (when it says) stops with "This file is damaged"; before starting, if the declared unpacked size is larger than the destination's free space (`core/disk.Free`) the job fails with how much room it needs.
- **Mark of the Web**: if the archive has a mark (`motw.Read`), every unpacked file gets it (`motw.Write`); failures are logged, never fatal.
- Times: files get the entry's modified time when known. Permissions: never set the executable bit from the archive except on macOS/Linux for entries that had it.
- Progress: bytes unpacked / declared total ("Unpacking 1,234 of 5,678 files"); cancellable between and inside entries (check ctx every 1 MiB).
- `Entries` selects paths; a folder selects everything under it.
- Outputs: every unpacked file is registered with `job.OutputFrom(path, archive)` (in archive order). Files written outside the Library are still registered (as the Organizer does). `job.SetResult(ExtractResult)`.

**Test** reads every entry to the end (checksums are verified by the libraries) and writes nothing. `job.SetResult(TestResult)`. A bad entry doesn't stop the test; the job fails at the end with "N files are damaged" if any are.

**Pack** (one job for all inputs): files and folders (recursively, skipping hidden/system files and links) into `<OutputDir>/<PackName or first input's name>.zip` (Deflate) or `.tar.gz`; folders keep their name as the top folder; unique name, never overwriting; the archive is written to a `.part` file and renamed when done. Output registered with `job.OutputFrom(archive, inputs...)`.

**Peek** unpacks one file into `<TmpDir>/crate/<ulid>/<name>` for "Open". Refuses `Program` entries ("Unpack it first: Crate never opens programs"), folders, skipped entries and files over 2 GiB. `<TmpDir>/crate` is cleared at start (the module's first Peek clears entries older than a day).

**Program** extensions: `.exe .msi .msix .appx .bat .cmd .com .scr .pif .ps1 .psm1 .vbs .vbe .js .jse .wsf .wsh .hta .cpl .lnk .reg .dll .sys .jar .app .command .pkg .dmg .sh .run .bin .apk`, plus anything inside a `.app/` folder.

**Pipeline step** (`core.Chainable`, `modules/crate/pipeline.go`): "Unpack archives" by default (Action extract, Dest library; accepts archive files; produces role `files`, var `{folder}`), with Action test ("Test archives", produces nothing, passes files through) and pack ("Make a zip", produces role `archive`). Templates: `/folder`, `/packName`. `PasswordRef` is never a template or param (hidden in paramDefs); password-protected archives fail the cell with the password message, which the person can fix with "Do it myself".

## 5. Downloader file mode

- **Only HTTPS.** `http://` and any other scheme are refused at Validate ("Only secure https links"). Redirects (≤ 10) must stay HTTPS.
- **Public servers only:** the dialer's `Control` refuses loopback, private, link-local, CGNAT and unspecified addresses (checked on the IP actually dialed, so DNS can't swap it).
- TLS 1.2+, Go's default verification. A generic `User-Agent: Toolbox` (nothing about the user). No cookies kept.
- **A page is not a file:** a `text/html` answer, or a body that starts like HTML, fails with "That link opens a web page, not a file" and hint "Use the direct link to the file. Sharing sites usually show a page with their own download button first."
- **Name:** `Content-Disposition` (`filename*` UTF-8 first), else the last path segment of the final URL, else `download`; cleaned like Crate's names; saved in `<library>/Downloads/` with a unique name, written to `<name>.part` and renamed when complete and verified.
- **Resume:** a dropped connection retries up to 5 times with `Range` + `If-Range` (ETag or Last-Modified) when the server accepted ranges; otherwise it starts over.
- **Checksum:** SHA-256 is always computed and shown (`job.SetResult`). With `Options.Checksum` a mismatch deletes the file and fails "The file doesn't match the checksum".
- **What it is:** the first bytes name the kind (archive, program, document, picture, audio, video, other). `FileResult{url, file, bytes, sha256, kind, program, extMismatch}` is the job's result. Programs get a line in the UI: "This is a program. Scan it (right-click → Scan with Microsoft Defender) before you run it."; a name whose extension doesn't match its bytes is called out ("Named .pdf but it is a program").
- **Mark of the Web** on the finished file (`motw.ForURL(finalURL, "")`).
- The UI: a third mode "File" next to Audio and Video; in File mode the audio/video options hide and an optional "SHA-256 from the site" field shows. A link whose path ends in a known non-media extension (`.zip .rar .7z .exe .msi .pdf .dmg .iso` …) switches the suggestion to File.

## 6. UI (Crate)

Empty: `<DropZone tool="crate">` with "Open an archive" and "Pack files" buttons (native pick + From Library). With an archive open: a one-row header (archive name, format, size → unpacked size, file count; Test, Unpack all; More: Unpack to…, Next to the archive, Copy list); the contents as a dense tree (≈ 32 px rows: name, size, packed, modified; folders expand; a lock on encrypted entries; a mark on programs and skipped entries with the reason as tooltip), a filter box, multi-select (click, Shift-click, Ctrl-click, Ctrl+A) and "Unpack selected". Double-click a file: Peek + open in its default app (not for programs). A password dialog when needed (the password field, "Show", Open; never remembered across restarts). After a job: the kit's result bar for the folder (Show in folder, Open, Save a copy…) plus the skipped/renamed lists. Pack mode: the dropped files, format (zip / tar.gz), name, Pack. Every action is keyboard reachable; works at 960×600.

## 7. Work packages

- **A: Crate Go** — owns `modules/crate/**` except `types.go`, `module.go`, `service.go` signatures (bodies of `service.go` may not change either: they call module methods); deletes `stub.go`. Formats, list, extract, test, pack, peek, secrets, pipeline step, tests (synthetic archives made in the test: zip/tar/gz/bz2? via writers; 7z and RAR from tiny hand-built byte fixtures; a store-only RAR5 writer in test code is fine; zip-slip, links, reserved names, duplicates, wrong password, cancel).
- **B: Crate UI** — owns `frontend/src/tools/crate/**`, its step editor in `frontend/src/pipelines/steps/`, the `crate` drawing in `components/glyphs/drawings.ts`, keywords in `shell/keywords.ts`, `tools/index.ts` line, paramDefs entries.
- **C: Downloader file mode** — owns `modules/downloader/**` (except the frozen option fields) and `frontend/src/tools/downloader/**`, paramDefs entry for `checksum`.

## 8. Acceptance

1. A RAR5, a zip, a 7z and a tar.gz made in tests list, test and unpack byte-identical; a multi-volume RAR opens from any part.
2. Zip-slip, absolute paths, links and reserved names never write outside or over anything; the result lists what was skipped/renamed.
3. Encrypted RAR/7z: wrong password refused, right one works, the password never appears in options, DB, logs or job errors.
4. `go test ./modules/crate/ ./modules/downloader/ ./core/motw/` and `npm run check` pass; `TestEveryToolIsAPipelineStep` passes.
5. Downloader file mode refuses http://, private addresses and HTML pages; resumes after a dropped connection (httptest TLS server); verifies the checksum; writes Mark of the Web on Windows.
