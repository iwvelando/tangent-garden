package named

import (
	"sync"
	"testing"
)

var hits int

// Shared helpers with effects, entered only by name: what calls them is
// known exactly, so a test that does not can stay exempt.
func sample() {
	var w sync.WaitGroup
	w.Go(func() { hits++ })
	w.Wait()
}

func subtests(t *testing.T) {
	t.Run("a", func(t *testing.T) { t.Parallel() })
}

// No test reaches this, and it still needs its review.
func unreached() { go func() { hits++ }() }

func TestSample(t *testing.T)   { sample() }
func TestSubtests(t *testing.T) { subtests(t) }
func TestSerial(t *testing.T)   { hits++ }
