//go:build race

package paired

import "testing"

func TestChosen(t *testing.T) { t.Error("race-only assertion") }
