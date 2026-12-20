package stdheld

import (
	"sync"
	"testing"
)

// A standard method that spawns, stored as a value where only the
// standard library holds it.
var group sync.WaitGroup
var body sync.Map

func TestInstall(t *testing.T) { body.Store(1, group.Go) }

// Reaches none of it.
func TestOther(t *testing.T) {}

func TestChosen(t *testing.T) {
	if f, ok := body.Load(1); ok {
		f.(func(func()))(func() {})
	}
}
