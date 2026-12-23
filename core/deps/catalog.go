package deps

import "regexp"

// Catalog returns the Phase 1 dependency catalog.
func Catalog() []Spec {
	return []Spec{
		{
			ID: YtDlp, Name: "yt-dlp", Purpose: "Downloads audio and video from links",
			Binary: "yt-dlp", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`^(\S+)`), Managed: true,
			InstallHint: map[string]string{
				"darwin":  "Install from Settings → Dependencies, or run: brew install yt-dlp",
				"windows": "Install from Settings → Dependencies, or run: winget install yt-dlp.yt-dlp",
				"linux":   "Install from Settings → Dependencies, or use your package manager",
			},
		},
		{
			ID: FFmpeg, Name: "FFmpeg", Purpose: "Converts and merges audio and video (≈210 MB)",
			Binary: "ffmpeg", VersionArgs: []string{"-version"},
			VersionRegex: regexp.MustCompile(`ffmpeg version (\S+)`),
			Managed:      true, ArchiveDir: "ffmpeg", VersionFile: "VERSION", PinnedVersion: FFmpegVersion, AllowSystem: true,
			InstallHint: map[string]string{
				"darwin":  "Install it in Settings → Tool packs (or: brew install ffmpeg)",
				"windows": "Install it in Settings → Tool packs (or: winget install Gyan.FFmpeg)",
				"linux":   "sudo apt install ffmpeg",
			},
		},
		{
			ID: FFprobe, Name: "FFprobe", Purpose: "Reads media file details",
			Binary: "ffprobe", VersionArgs: []string{"-version"},
			VersionRegex: regexp.MustCompile(`ffprobe version (\S+)`),
			Managed:      true, ArchiveDir: "ffmpeg", VersionFile: "VERSION", PinnedVersion: FFmpegVersion, AllowSystem: true,
			InstallHint: map[string]string{
				"darwin":  "Comes with FFmpeg: install it in Settings → Tool packs",
				"windows": "Comes with FFmpeg: install it in Settings → Tool packs",
				"linux":   "Comes with ffmpeg: sudo apt install ffmpeg",
			},
		},
		{
			ID: Deno, Name: "Deno", Purpose: "JavaScript runtime that helps yt-dlp with some sites",
			Binary: "deno", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`deno (\S+)`),
			Managed:      true, ArchiveDir: "deno", VersionFile: "VERSION", PinnedVersion: DenoVersion, AllowSystem: true,
			InstallHint: map[string]string{
				"darwin":  "Install it in Settings → Tool packs (or: brew install deno)",
				"windows": "Install it in Settings → Tool packs (or: winget install DenoLand.Deno)",
				"linux":   "curl -fsSL https://deno.land/install.sh | sh",
			},
		},
		{
			ID: Pandoc, Name: "Pandoc", Purpose: "Converts documents between Markdown, Word, HTML, EPUB and more",
			Binary: "pandoc", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`pandoc(?:\.exe)? (\S+)`),
			Managed:      true, ArchiveDir: "pandoc", VersionFile: "VERSION", PinnedVersion: PandocVersion, AllowSystem: true,
			InstallHint: map[string]string{
				"darwin":  "Install it in Settings → Tool packs (or: brew install pandoc)",
				"windows": "Install it in Settings → Tool packs (or: winget install JohnMacFarlane.Pandoc)",
				"linux":   "sudo apt install pandoc",
			},
		},
		{
			ID: Typst, Name: "Typst", Purpose: "Typesetting engine that makes PDFs from documents",
			Binary: "typst", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`typst (\S+)`),
			Managed:      true, ArchiveDir: "typst", VersionFile: "VERSION", PinnedVersion: TypstVersion, AllowSystem: true,
			MinVersion: TypstMinVersion,
			InstallHint: map[string]string{
				"darwin":  "Install it in Settings → Tool packs (or: brew install typst)",
				"windows": "Install it in Settings → Tool packs (or: winget install Typst.Typst)",
				"linux":   "Install Typst 0.12 or newer from your package manager",
			},
		},
		{
			ID: Monolith, Name: "Monolith", Purpose: "Saves a web page as one self-contained HTML file",
			Binary: "monolith", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`monolith (\S+)`),
			Managed:      true, ArchiveDir: "monolith", VersionFile: "VERSION", PinnedVersion: MonolithVersion,
			InstallHint: map[string]string{
				"darwin":  "Install it in Settings → Tool packs",
				"windows": "Install it in Settings → Tool packs",
				"linux":   "The web archiver isn't available for this platform yet",
			},
		},
		{
			ID: Node, Name: "Node.js", Purpose: "Fallback JavaScript runtime for yt-dlp",
			Binary: "node", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`v?(\S+)`),
			InstallHint: map[string]string{
				"darwin":  "brew install node",
				"windows": "winget install OpenJS.NodeJS.LTS",
				"linux":   "sudo apt install nodejs",
			},
		},
		{
			ID: ClaudeCode, Name: "Claude Code", Purpose: "Runs Foundry's coding agents",
			Binary: "claude", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`^(\d+\.\d+\.\d+)`),
			InstallHint: map[string]string{
				"darwin":  "Install Claude Code (npm install -g @anthropic-ai/claude-code or the native installer), then sign in once by running claude in a terminal",
				"windows": "Install Claude Code (the native installer or npm install -g @anthropic-ai/claude-code), then sign in once by running claude in a terminal",
				"linux":   "Install Claude Code, then sign in once by running claude in a terminal",
			},
		},
		{
			ID: Git, Name: "Git", Purpose: "Commits Foundry's work in your repos",
			Binary: "git", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`git version (\S+)`),
			InstallHint: map[string]string{
				"darwin":  "xcode-select --install, or brew install git",
				"windows": "winget install Git.Git",
				"linux":   "sudo apt install git",
			},
		},
		{
			ID: ExifTool, Name: "ExifTool", Purpose: "Reads and edits file metadata",
			Binary: "exiftool", VersionArgs: []string{"-ver"},
			VersionRegex: regexp.MustCompile(`^(\S+)`), Managed: true, ArchiveDir: "exiftool",
			InstallHint: map[string]string{
				"darwin":  "Install it in Settings → Dependencies (or: brew install exiftool)",
				"windows": "Install it in Settings → Dependencies (or: winget install OliverBetz.ExifTool)",
				"linux":   "Install it in Settings → Dependencies (or: sudo apt install libimage-exiftool-perl)",
			},
		},
		{
			ID: Upscayl, Name: "Upscaler engine", Purpose: "Real-ESRGAN image upscaling on your GPU (≈50 MB)",
			Binary: "upscayl-bin", Managed: true, ArchiveDir: "upscaler",
			VersionFile: "VERSION", PinnedVersion: UpscaylVersion,
			InstallHint: map[string]string{
				"darwin":  "Install it in Settings → Dependencies",
				"windows": "Install it in Settings → Dependencies",
				"linux":   "The upscaler isn't available for this platform yet",
			},
		},
		{
			ID: RubberBand, Name: "Rubber Band", Purpose: "Stretches time and shifts pitch for Overprint (≈2 MB, GPL, run as its own program)",
			Binary: "rubberband", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`(\d+\.\d+(?:\.\d+)?)`),
			Managed:      true, ArchiveDir: "rubberband", VersionFile: "VERSION", PinnedVersion: RubberBandVersion, AllowSystem: true,
			MinVersion: RubberBandMinVersion,
			InstallHint: map[string]string{
				"darwin":  "Not pinned for the Mac yet: use your own copy (brew install rubberband)",
				"windows": "Install it in Settings → Tool packs",
				"linux":   "sudo apt install rubberband-cli",
			},
		},
		{
			ID: Llama, Name: "Chat engine", Purpose: "llama.cpp runtime for Local Chat (≈40 MB)",
			Binary: "llama-server", Managed: true, ArchiveDir: "llama",
			VersionFile: "VERSION", PinnedVersion: LlamaVersion,
			InstallHint: map[string]string{
				"darwin":  "Install it in Settings → Tool packs",
				"windows": "Install it in Settings → Tool packs",
				"linux":   "Local Chat isn't available for this platform yet",
			},
		},
		{
			ID: UV, Name: "uv", Purpose: "Installs the Python runtime for the AI engine",
			Binary: "uv", VersionArgs: []string{"--version"},
			VersionRegex: regexp.MustCompile(`^uv (\S+)`), Managed: true,
			InstallHint: map[string]string{
				"darwin":  "Installed with the AI engine",
				"windows": "Installed with the AI engine",
				"linux":   "Installed with the AI engine",
			},
		},
	}
}
