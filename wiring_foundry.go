package main

import (
	"fmt"

	"github.com/wailsapp/wails/v3/pkg/application"

	"toolbox/core"
	foundrymod "toolbox/modules/foundry"
)

// newFoundry registers Foundry (Phase 26) and builds its service. Wave 0:
// the engine and terminals are wired at integration.
func newFoundry(reg *core.Registry) (*foundrymod.Service, error) {
	if _, err := foundrymod.Register(reg, nil); err != nil {
		return nil, fmt.Errorf("register foundry: %w", err)
	}
	return foundrymod.NewService(nil, nil, foundryDialogs{}), nil
}

// foundryDialogs are Foundry's native dialogs (modules never import Wails).
type foundryDialogs struct{}

func (foundryDialogs) PickFolder(title string) (string, error) {
	p, err := application.Get().Dialog.OpenFileWithOptions(&application.OpenFileDialogOptions{
		CanChooseDirectories: true, CanChooseFiles: false, CanCreateDirectories: false,
		Title: title, ButtonText: "Choose",
	}).PromptForSingleSelection()
	if err != nil {
		return "", fmt.Errorf("folder dialog: %w", err)
	}
	return p, nil
}

func (foundryDialogs) SaveFile(title, name string) (string, error) {
	p, err := application.Get().Dialog.SaveFileWithOptions(&application.SaveFileDialogOptions{
		CanCreateDirectories: true, Title: title, Filename: name, ButtonText: "Save",
	}).PromptForSingleSelection()
	if err != nil {
		return "", fmt.Errorf("save dialog: %w", err)
	}
	return p, nil
}
