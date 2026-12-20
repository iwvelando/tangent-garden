package inplace

import (
	"sync"
	"testing"
)

var hits int

func spread() {
	var w sync.WaitGroup
	w.Go(func() { hits++ })
	w.Wait()
}

type quiet struct{}

// A method nothing seems to call, whose literals run where they stand.
func (quiet) Hidden() { defer func() { spread() }() }

func TestChosen(t *testing.T) { hits++ }
