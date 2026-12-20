package joinhook

import (
	"sync"
	"testing"
)

var n int
var hook = func() {}

func apply(f func()) { f() }

// Stores a closure that starts work and joins it.
func TestInstall(t *testing.T) {
	hook = func() {
		var w sync.WaitGroup
		w.Go(func() { n++ })
		w.Wait()
	}
}

// Calls the stored closure: it runs that work itself.
func TestChosen(t *testing.T) { apply(hook) }

func TestOther(t *testing.T) { n++ }
