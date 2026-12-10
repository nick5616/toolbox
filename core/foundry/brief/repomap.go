package brief

import (
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// dir is a folder of the tracked tree.
type dir struct {
	name     string
	path     string // "" for the root
	files    []string
	dirs     map[string]*dir
	count    int // tracked files below, recursive
	churn    int // recent changes below, recursive
	expanded bool
}

func buildTree(tracked []string, churn map[string]int) *dir {
	root := &dir{dirs: map[string]*dir{}}
	for _, f := range tracked {
		parts := strings.Split(f, "/")
		n := root
		n.count++
		n.churn += churn[f]
		for i, seg := range parts[:len(parts)-1] {
			c := n.dirs[seg]
			if c == nil {
				c = &dir{name: seg, path: strings.Join(parts[:i+1], "/"), dirs: map[string]*dir{}}
				n.dirs[seg] = c
			}
			c.count++
			c.churn += churn[f]
			n = c
		}
		n.files = append(n.files, f)
	}
	return root
}

func (d *dir) sortedDirs() []*dir {
	out := make([]*dir, 0, len(d.dirs))
	for _, c := range d.dirs {
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].name < out[j].name })
	return out
}

// shownFiles picks the files a folder lists: the most recently changed, at
// most maxFilesPerDir, shown by name.
func (d *dir) shownFiles(churn map[string]int) (shown []string, more int) {
	files := append([]string(nil), d.files...)
	sort.Slice(files, func(i, j int) bool {
		if churn[files[i]] != churn[files[j]] {
			return churn[files[i]] > churn[files[j]]
		}
		return files[i] < files[j]
	})
	if len(files) > maxFilesPerDir {
		more = len(files) - maxFilesPerDir
		files = files[:maxFilesPerDir]
	}
	sort.Strings(files)
	return files, more
}

// cost is how many lines expanding d adds (its line becomes a header, its
// children appear).
func (d *dir) cost() int {
	n := len(d.files)
	if n > maxFilesPerDir {
		n = maxFilesPerDir + 1
	}
	return n + len(d.dirs)
}

// repoMap renders the tracked tree folded to at most maxLines lines, with
// top-level symbols for the files it lists. Folders are expanded in order of
// recent churn (then size, then name) until the line budget is used.
func repoMap(root string, tracked []string, churn map[string]int, maxLines int, isGit bool) string {
	if !isGit {
		return "## Repo map\n\n(not a git repository: no map)\n"
	}
	if len(tracked) == 0 {
		return "## Repo map\n\n(no tracked files yet)\n"
	}
	var b strings.Builder
	b.WriteString("## Repo map\n\nFolders are ordered by recent change; symbols are top-level names.\n\n")
	tree := buildTree(tracked, churn)
	if len(tracked) > maxTrackedForMap {
		fmt.Fprintf(&b, "(%d tracked files: only the top folders are listed)\n\n", len(tracked))
		lines := 0
		for _, c := range tree.sortedDirs() {
			if lines >= maxLines {
				break
			}
			fmt.Fprintf(&b, "- %s/ (%d files)\n", c.name, c.count)
			lines++
		}
		return b.String()
	}

	tree.expanded = true
	used := tree.cost()
	for {
		var best *dir
		var walk func(d *dir)
		walk = func(d *dir) {
			for _, c := range d.sortedDirs() {
				if c.expanded {
					walk(c)
					continue
				}
				if c.count == 0 || used+c.cost() > maxLines {
					continue
				}
				if best == nil || c.churn > best.churn || c.churn == best.churn && (c.count > best.count || c.count == best.count && c.path < best.path) {
					best = c
				}
			}
		}
		walk(tree)
		if best == nil {
			break
		}
		best.expanded = true
		used += best.cost()
	}

	var render func(d *dir, depth int)
	render = func(d *dir, depth int) {
		ind := strings.Repeat("  ", depth)
		files, more := d.shownFiles(churn)
		for _, f := range files {
			line := ind + "- " + path.Base(f)
			if syms := symbolsOf(root, f); len(syms) > 0 {
				line += " — " + strings.Join(syms, ", ")
			}
			b.WriteString(clip(line) + "\n")
		}
		if more > 0 {
			fmt.Fprintf(&b, "%s- … +%d more files\n", ind, more)
		}
		for _, c := range d.sortedDirs() {
			if c.expanded {
				fmt.Fprintf(&b, "%s- %s/\n", ind, c.name)
				render(c, depth+1)
			} else {
				fmt.Fprintf(&b, "%s- %s/ (%d files)\n", ind, c.name, c.count)
			}
		}
	}
	render(tree, 0)
	return b.String()
}

func clip(s string) string {
	if len(s) <= maxLineChars {
		return s
	}
	return cutOnLine(s, maxLineChars-1) + "…"
}

// Symbol extraction is regex-based, not a parser: top-level declarations only.
var (
	reGo     = regexp.MustCompile(`(?m)^(?:func\s+(?:\(\s*\w+\s+\*?(\w+)(?:\[[^\]]*\])?\s*\)\s*)?(\w+)|type\s+(\w+)|(?:var|const)\s+(\w+)\s)`)
	reJS     = regexp.MustCompile(`(?m)^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|const|let|var)\s+(\w+)`)
	rePy     = regexp.MustCompile(`(?m)^(?:async\s+)?(?:def|class)\s+(\w+)`)
	reCS     = regexp.MustCompile(`(?m)^[ \t]{0,8}(?:(?:public|internal|private|protected|static|sealed|abstract|partial|readonly|unsafe)\s+)*(?:class|interface|struct|enum|record)\s+(\w+)`)
	reRust   = regexp.MustCompile(`(?m)^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|type|mod|const|static)\s+(\w+)`)
	symbolRe = map[string]*regexp.Regexp{
		".go": reGo, ".js": reJS, ".jsx": reJS, ".mjs": reJS, ".cjs": reJS, ".ts": reJS, ".tsx": reJS, ".mts": reJS,
		".py": rePy, ".cs": reCS, ".rs": reRust,
	}
)

// symbolsOf lists up to maxSymbols top-level names of a source file under
// maxSymbolFile bytes ("" for other files or unreadable ones).
func symbolsOf(root, rel string) []string {
	re := symbolRe[strings.ToLower(path.Ext(rel))]
	if re == nil {
		return nil
	}
	full := filepath.Join(root, filepath.FromSlash(rel))
	st, err := os.Stat(full)
	if err != nil || !st.Mode().IsRegular() || st.Size() > maxSymbolFile {
		return nil
	}
	data, err := os.ReadFile(full)
	if err != nil || strings.IndexByte(string(data[:min(len(data), 4000)]), 0) >= 0 {
		return nil
	}
	var out []string
	seen := map[string]bool{}
	for _, m := range re.FindAllStringSubmatch(string(data), -1) {
		name := ""
		if path.Ext(rel) == ".go" {
			switch {
			case m[3] != "":
				name = m[3]
			case m[4] != "":
				name = m[4]
			case m[1] != "":
				name = m[1] + "." + m[2]
			default:
				name = m[2]
			}
			if name == "init" || name == "main" || name == "_" {
				continue
			}
		} else {
			name = m[1]
		}
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		out = append(out, name)
		if len(out) >= maxSymbols {
			break
		}
	}
	return out
}
