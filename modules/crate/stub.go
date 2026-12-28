package crate

// Foundation stubs: the Crate package builder replaces this file.

import (
	"context"
	"encoding/json"

	"toolbox/core"
)

type secrets struct{}

func newSecrets() *secrets                                 { return &secrets{} }
func (s *secrets) put(string) string                       { return "" }
func (s *secrets) drop(string)                             {}
func (m *Module) isArchive(string) bool                    { return false }
func (m *Module) validate([]string, json.RawMessage) error { return core.NotImplemented("crate") }
func (m *Module) run(context.Context, *core.JobContext) error {
	return core.NotImplemented("crate")
}
func (m *Module) list(context.Context, string, string) (Listing, error) {
	return Listing{}, core.NotImplemented("crate")
}
func (m *Module) peek(context.Context, string, string, string) (string, error) {
	return "", core.NotImplemented("crate")
}
