package als

import (
	"bytes"
	"compress/gzip"
	"encoding/xml"
	"errors"
	"io"
	"os"
	"slices"
	"strings"
)

// A small XML tree that writes back what it read, for filling a template. Only
// the writer uses it; reading a set stays streamed.

type node struct {
	name  string
	attrs []xml.Attr
	kids  []*node
	text  string // set on text nodes, whose name is ""
}

const maxNodes = 2_000_000

func parseTree(data []byte) (*node, error) {
	z, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, ErrNotSet
	}
	defer z.Close()
	d := xml.NewDecoder(&guard{r: z, total: MaxXMLBytes, maxRun: MaxRun})
	root := &node{}
	stack := []*node{root}
	count := 0
	for {
		tok, err := d.RawToken()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, ErrNotSet
		}
		top := stack[len(stack)-1]
		if count++; count > maxNodes || len(stack) > MaxDepth {
			return nil, ErrTooBig
		}
		switch t := tok.(type) {
		case xml.StartElement:
			n := &node{name: qname(t.Name), attrs: slices.Clone(t.Attr)}
			top.kids = append(top.kids, n)
			stack = append(stack, n)
		case xml.EndElement:
			if len(stack) < 2 || top.name != qname(t.Name) {
				return nil, ErrNotSet
			}
			stack = stack[:len(stack)-1]
		case xml.CharData:
			if len(stack) > 1 {
				top.kids = append(top.kids, &node{text: string(t)})
			}
		case xml.Directive:
			return nil, ErrNotSet
		}
	}
	if len(stack) != 1 {
		return nil, ErrNotSet
	}
	for _, k := range root.kids {
		if k.name == "Ableton" {
			return k, nil
		}
	}
	return nil, ErrNotSet
}

func qname(n xml.Name) string {
	if n.Space != "" {
		return n.Space + ":" + n.Local
	}
	return n.Local
}

var escaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "\n", "&#xA;", "\r", "&#xD;", "\t", "&#x9;")
var textEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

func (n *node) write(b *strings.Builder) {
	if n.name == "" {
		b.WriteString(textEscaper.Replace(n.text))
		return
	}
	b.WriteByte('<')
	b.WriteString(n.name)
	for _, a := range n.attrs {
		b.WriteByte(' ')
		b.WriteString(qname(a.Name))
		b.WriteString(`="`)
		b.WriteString(escaper.Replace(a.Value))
		b.WriteByte('"')
	}
	if len(n.kids) == 0 {
		b.WriteString(" />")
		return
	}
	b.WriteByte('>')
	for _, k := range n.kids {
		k.write(b)
	}
	b.WriteString("</")
	b.WriteString(n.name)
	b.WriteByte('>')
}

func writeSet(path string, root *node) error {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	root.write(&b)
	f, err := os.Create(path + ".part")
	if err != nil {
		return err
	}
	z := gzip.NewWriter(f)
	_, err = io.WriteString(z, b.String())
	if e := z.Close(); err == nil {
		err = e
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		_ = os.Remove(path + ".part")
		return err
	}
	return os.Rename(path+".part", path)
}

func (n *node) clone() *node {
	c := &node{name: n.name, text: n.text, attrs: slices.Clone(n.attrs)}
	for _, k := range n.kids {
		c.kids = append(c.kids, k.clone())
	}
	return c
}

// child is the first direct child of that name.
func (n *node) child(name string) *node {
	if n == nil {
		return nil
	}
	for _, k := range n.kids {
		if k.name == name {
			return k
		}
	}
	return nil
}

// at follows direct children.
func (n *node) at(path ...string) *node {
	for _, p := range path {
		n = n.child(p)
	}
	return n
}

// walk visits n and everything under it.
func (n *node) walk(f func(*node)) {
	if n.name != "" {
		f(n)
	}
	for _, k := range n.kids {
		k.walk(f)
	}
}

// find is the first element of that name anywhere under n.
func (n *node) find(name string) *node {
	if n == nil {
		return nil
	}
	for _, k := range n.kids {
		if k.name == name {
			return k
		}
		if x := k.find(name); x != nil {
			return x
		}
	}
	return nil
}

func (n *node) get(key string) string {
	if n == nil {
		return ""
	}
	for _, a := range n.attrs {
		if a.Name.Local == key {
			return a.Value
		}
	}
	return ""
}

func (n *node) put(key, value string) {
	if n == nil {
		return
	}
	for i := range n.attrs {
		if n.attrs[i].Name.Local == key {
			n.attrs[i].Value = value
			return
		}
	}
	n.attrs = append(n.attrs, xml.Attr{Name: xml.Name{Local: key}, Value: value})
}

// val sets the Value of a child that is already there; a child the template
// doesn't have isn't invented.
func (n *node) val(name, value string) {
	if c := n.child(name); c != nil {
		c.put("Value", value)
	}
}

func el(name string, attrs ...string) *node {
	n := &node{name: name}
	for i := 0; i+1 < len(attrs); i += 2 {
		n.put(attrs[i], attrs[i+1])
	}
	return n
}
