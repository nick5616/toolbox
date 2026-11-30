package picks

import (
	"context"
	"path/filepath"
	"strconv"
	"strings"

	"toolbox/core/projectdocs"
)

// carrySessions is how many recent sessions a new session looks at for
// rankings of its pictures.
const carrySessions = 40

// knownFor returns what earlier sessions' rankings settled about items
// (orders of item indexes, best first), so a new session's ranking never
// asks it again. Pictures match by path, or else by camera frame name (the
// same frame split again, or a cleaned copy of it) when that name is unique
// in both sessions and at least half of one session's pictures match that
// way (so two shoots that reuse file numbers don't mix).
func (m *Module) knownFor(ctx context.Context, items []Item) [][]int {
	if len(items) < 2 {
		return nil
	}
	infos, err := m.docs.List(ctx)
	if err != nil {
		return nil
	}
	if len(infos) > carrySessions {
		infos = infos[:carrySessions]
	}
	byPath := make(map[string]int, len(items))
	byFrame := frameIndex(items)
	for i, it := range items {
		byPath[pathKey(it.Path)] = i
	}
	out := [][]int{}
	seen := map[string]bool{}
	total := 0
	for _, info := range infos {
		if ctx.Err() != nil {
			break
		}
		d, err := projectdocs.Get[Doc](ctx, m.docs, info.ID)
		if err != nil {
			continue
		}
		d.Normalize()
		chains := d.Known
		if d.Rank != nil {
			chains = append(d.Rank.Chains(), chains...)
		}
		if len(chains) == 0 {
			continue
		}
		mapIdx := matchItems(d.Items, items, byPath, byFrame)
		for _, c := range chains {
			mapped := make([]int, 0, len(c))
			for _, i := range c {
				if i >= 0 && i < len(mapIdx) && mapIdx[i] >= 0 {
					mapped = append(mapped, mapIdx[i])
				}
			}
			if len(mapped) < 2 || !uniqueIn(mapped, len(items)) {
				continue
			}
			key := intsKey(mapped)
			if seen[key] || total+len(mapped) > MaxKnown {
				continue
			}
			seen[key] = true
			total += len(mapped)
			out = append(out, mapped)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// matchItems maps each of src's items to its index in items (-1 = none).
func matchItems(src, items []Item, byPath, byFrame map[string]int) []int {
	out := make([]int, len(src))
	srcFrames := frameIndex(src)
	byFrameHits := 0
	for i, it := range src {
		out[i] = -1
		if j, ok := byPath[pathKey(it.Path)]; ok {
			out[i] = j
			continue
		}
		f := frameKey(it)
		if f == "" {
			continue
		}
		if si, ok := srcFrames[f]; ok && si == i {
			if j, ok := byFrame[f]; ok {
				out[i] = j
				byFrameHits++
			}
		}
	}
	if byFrameHits > 0 && 2*byFrameHits < len(src) && 2*byFrameHits < len(items) {
		// Too few frame names match to be the same shoot: keep path matches only.
		for i, it := range src {
			if _, ok := byPath[pathKey(it.Path)]; !ok {
				out[i] = -1
			}
		}
	}
	return out
}

// frameIndex maps each frame name used by exactly one item to that item.
func frameIndex(items []Item) map[string]int {
	out := make(map[string]int, len(items))
	dup := map[string]bool{}
	for i, it := range items {
		f := frameKey(it)
		if f == "" {
			continue
		}
		if _, ok := out[f]; ok {
			dup[f] = true
		}
		out[f] = i
	}
	for f := range dup {
		delete(out, f)
	}
	return out
}

// frameKey is an item's camera frame name without its extension, lowercased
// ("dsc09967" for DSC09967.ARW or a cleaned DSC09967.jpg).
func frameKey(it Item) string {
	name := it.Camera
	if name == "" {
		name = filepath.Base(it.Path)
	}
	stem := strings.TrimSuffix(name, filepath.Ext(name))
	return strings.ToLower(strings.TrimSpace(stem))
}

func pathKey(p string) string { return strings.ToLower(filepath.Clean(p)) }

func intsKey(xs []int) string {
	var b strings.Builder
	for _, x := range xs {
		b.WriteString(strconv.Itoa(x))
		b.WriteByte(',')
	}
	return b.String()
}
