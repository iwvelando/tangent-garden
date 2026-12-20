//go:build race

package raceonly

import "testing"

// Listed under race alone: exempt, it would run in neither pass.
func TestChosen(t *testing.T) { t.Error("not run") }
