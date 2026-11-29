package picks

import (
	"bytes"
	"compress/zlib"
	"fmt"
	"strings"
)

// A minimal PDF 1.4 writer for the picks sheet: A4 portrait, 3 × 4 pictures
// per page, Helvetica (WinAnsi) captions.

const (
	pageW, pageH = 595.28, 841.89
	margin       = 36.0
	gridCols     = 3
	gridRows     = 4
	perPage      = gridCols * gridRows
	headerH      = 34.0
	footerH      = 30.0
	cellPad      = 6.0
	capSize      = 7.5
	capLead      = 9.5
	noteLines    = 3
)

// sheetPick is one picture on the sheet.
type sheetPick struct {
	label string // "3. DSC09967.ARW"
	note  string
	jpeg  []byte // nil = couldn't be read
	w, h  int    // pixels of jpeg
}

// helvWidths are Helvetica's advances (1/1000 em) for 32..126.
var helvWidths = [95]int{
	278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space .. /
	556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // 0 .. ?
	1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // @ .. O
	667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // P .. _
	333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // ` .. o
	556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, // p .. ~
}

// cp1252 maps 0x80..0x9F to Unicode (0 = undefined in WinAnsi).
var cp1252 = [32]rune{
	0x20AC, 0, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017D, 0,
	0, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0, 0x017E, 0x0178,
}

// winAnsi encodes s for a WinAnsiEncoding font; anything outside it becomes
// "?" and control characters become spaces.
func winAnsi(s string) []byte {
	out := make([]byte, 0, len(s))
	for _, r := range s {
		switch {
		case r < 0x20 || r == 0x7F:
			out = append(out, ' ')
		case r < 0x7F:
			out = append(out, byte(r))
		case r >= 0xA0 && r <= 0xFF:
			out = append(out, byte(r))
		default:
			b := byte('?')
			for i, u := range cp1252 {
				if u != 0 && u == r {
					b = byte(0x80 + i)
					break
				}
			}
			out = append(out, b)
		}
	}
	return out
}

// textWidth is the width of s in points at size (bold is ~7 % wider).
func textWidth(s string, size float64, bold bool) float64 {
	w := 0
	for _, b := range winAnsi(s) {
		if b >= 32 && b <= 126 {
			w += helvWidths[b-32]
		} else {
			w += 556
		}
	}
	f := float64(w) * size / 1000
	if bold {
		f *= 1.07
	}
	return f
}

// wrapText breaks s into at most maxLines lines no wider than width; text that
// doesn't fit ends in "...".
func wrapText(s string, size, width float64, maxLines int) []string {
	words := strings.Fields(s)
	lines := []string{}
	cur := ""
	fits := func(t string) bool { return textWidth(t, size, false) <= width }
	for _, w := range words {
		for !fits(w) { // a word wider than a line: split it
			cut := len([]rune(w))
			for cut > 1 && !fits(string([]rune(w)[:cut])) {
				cut--
			}
			head, tail := string([]rune(w)[:cut]), string([]rune(w)[cut:])
			if cur != "" {
				lines = append(lines, cur)
				cur = ""
			}
			lines = append(lines, head)
			w = tail
			if w == "" {
				break
			}
		}
		if w == "" {
			continue
		}
		switch {
		case cur == "":
			cur = w
		case fits(cur + " " + w):
			cur += " " + w
		default:
			lines = append(lines, cur)
			cur = w
		}
	}
	if cur != "" {
		lines = append(lines, cur)
	}
	if len(lines) > maxLines {
		lines = lines[:maxLines]
		last := []rune(lines[maxLines-1])
		for len(last) > 0 && !fits(string(last)+"...") {
			last = last[:len(last)-1]
		}
		lines[maxLines-1] = string(last) + "..."
	}
	return lines
}

// fitText shortens s with "..." until it fits width.
func fitText(s string, size, width float64, bold bool) string {
	if textWidth(s, size, bold) <= width {
		return s
	}
	r := []rune(s)
	for len(r) > 0 && textWidth(string(r)+"...", size, bold) > width {
		r = r[:len(r)-1]
	}
	return string(r) + "..."
}

func pdfString(s string) string {
	var b strings.Builder
	b.WriteByte('(')
	for _, c := range winAnsi(s) {
		switch {
		case c == '(' || c == ')' || c == '\\':
			b.WriteByte('\\')
			b.WriteByte(c)
		case c > 126:
			fmt.Fprintf(&b, "\\%03o", c)
		default:
			b.WriteByte(c)
		}
	}
	b.WriteByte(')')
	return b.String()
}

type pdfWriter struct{ objs [][]byte }

func (w *pdfWriter) reserve() int { w.objs = append(w.objs, nil); return len(w.objs) }

func (w *pdfWriter) set(id int, dict string) { w.objs[id-1] = []byte(dict) }

func (w *pdfWriter) add(dict string) int {
	w.objs = append(w.objs, []byte(dict))
	return len(w.objs)
}

func (w *pdfWriter) addStream(dict string, data []byte) int {
	var b bytes.Buffer
	fmt.Fprintf(&b, "<< %s /Length %d >>\nstream\n", dict, len(data))
	b.Write(data)
	b.WriteString("\nendstream")
	w.objs = append(w.objs, b.Bytes())
	return len(w.objs)
}

func (w *pdfWriter) bytes(root int) []byte {
	var b bytes.Buffer
	b.WriteString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
	offs := make([]int, len(w.objs))
	for i, o := range w.objs {
		offs[i] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n", i+1)
		b.Write(o)
		b.WriteString("\nendobj\n")
	}
	xref := b.Len()
	fmt.Fprintf(&b, "xref\n0 %d\n0000000000 65535 f \n", len(w.objs)+1)
	for _, off := range offs {
		fmt.Fprintf(&b, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(w.objs)+1, root, xref)
	return b.Bytes()
}

func deflate(b []byte) []byte {
	var buf bytes.Buffer
	zw := zlib.NewWriter(&buf)
	_, _ = zw.Write(b)
	_ = zw.Close()
	return buf.Bytes()
}

// pageCount is how many pages n pictures take (at least one).
func pageCount(n int) int { return max(1, (n+perPage-1)/perPage) }

// buildSheet writes the picks sheet PDF.
func buildSheet(title, date string, picks []sheetPick) []byte {
	w := &pdfWriter{}
	catalog, pages := w.reserve(), w.reserve()
	font := w.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
	bold := w.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")

	nPages := pageCount(len(picks))
	cellW := (pageW - 2*margin) / gridCols
	gridTop := pageH - margin - headerH
	cellH := (gridTop - margin - footerH) / gridRows
	captionH := capLead * (1 + noteLines)
	imgBoxH := cellH - 2*cellPad - captionH - 4

	var kids []string
	for p := 0; p < nPages; p++ {
		var c bytes.Buffer
		xobjs := []string{}
		text := func(f string, size, x, y float64, s string) {
			fmt.Fprintf(&c, "BT /%s %.2f Tf %.2f %.2f Td %s Tj ET\n", f, size, x, y, pdfString(s))
		}
		text("F2", 12, margin, pageH-margin-12, fitText(title, 12, pageW-2*margin-120, true))
		ds := textWidth(date, 9, false)
		text("F1", 9, pageW-margin-ds, pageH-margin-11, date)
		fmt.Fprintf(&c, "0.8 G 0.5 w %.2f %.2f m %.2f %.2f l S\n", margin, pageH-margin-headerH+8, pageW-margin, pageH-margin-headerH+8)
		pg := fmt.Sprintf("Page %d of %d", p+1, nPages)
		text("F1", 8, (pageW-textWidth(pg, 8, false))/2, margin-4, pg)

		for k := 0; k < perPage; k++ {
			i := p*perPage + k
			if i >= len(picks) {
				break
			}
			pk := picks[i]
			col, row := k%gridCols, k/gridCols
			x0 := margin + float64(col)*cellW + cellPad
			top := gridTop - float64(row)*cellH - cellPad
			bw := cellW - 2*cellPad
			if pk.jpeg != nil && pk.w > 0 && pk.h > 0 {
				s := min(bw/float64(pk.w), imgBoxH/float64(pk.h))
				dw, dh := float64(pk.w)*s, float64(pk.h)*s
				id := w.addStream(fmt.Sprintf("/Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", pk.w, pk.h), pk.jpeg)
				name := fmt.Sprintf("Im%d", len(xobjs))
				xobjs = append(xobjs, fmt.Sprintf("/%s %d 0 R", name, id))
				fmt.Fprintf(&c, "q %.2f 0 0 %.2f %.2f %.2f cm /%s Do Q\n", dw, dh, x0+(bw-dw)/2, top-dh-(imgBoxH-dh)/2, name)
			} else {
				fmt.Fprintf(&c, "0.92 g %.2f %.2f %.2f %.2f re f 0 g\n", x0, top-imgBoxH, bw, imgBoxH)
			}
			ty := top - imgBoxH - 4 - capSize
			text("F2", capSize+0.5, x0, ty, fitText(pk.label, capSize+0.5, bw, true))
			for li, line := range wrapText(pk.note, capSize, bw, noteLines) {
				text("F1", capSize, x0, ty-capLead*float64(li+1), line)
			}
		}
		content := w.addStream("/Filter /FlateDecode", deflate(c.Bytes()))
		res := fmt.Sprintf("<< /Font << /F1 %d 0 R /F2 %d 0 R >>", font, bold)
		if len(xobjs) > 0 {
			res += " /XObject << " + strings.Join(xobjs, " ") + " >>"
		}
		res += " >>"
		kids = append(kids, fmt.Sprintf("%d 0 R", w.add(fmt.Sprintf("<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %.2f %.2f] /Resources %s /Contents %d 0 R >>", pages, pageW, pageH, res, content))))
	}
	w.set(pages, fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", strings.Join(kids, " "), nPages))
	w.set(catalog, fmt.Sprintf("<< /Type /Catalog /Pages %d 0 R >>", pages))
	return w.bytes(catalog)
}
