package flows

import (
	"sync"
	"testing"
)

// Each Install test stores a spawner by a route the stored variable's own
// assignments do not show; the matching Chosen test calls it.

var hits int

func spread() { go func() { hits++ }() }
func quiet()  {}

// A conversion between struct types: the fields are different objects.
type a struct{ f func() }
type b struct{ f func() }

var converted a

func TestInstallConverted(t *testing.T) { converted.f = quiet; converted = a(b{f: spread}) }
func TestChosenConverted(t *testing.T) {
	if converted.f != nil {
		converted.f()
	}
}

// A generic type's field: the method sees the origin's, the literal the
// instance's.
type holder[T any] struct {
	f func()
	v T
}

func (h *holder[T]) reset() { h.f = quiet }
func (h *holder[T]) run() {
	if h.f != nil {
		h.f()
	}
}

var generic holder[int]

func TestInstallGeneric(t *testing.T) { generic.reset(); generic = holder[int]{f: spread} }
func TestChosenGeneric(t *testing.T)  { generic.run() }

var hook func(int) = func(int) {}

// A standard method value kept in a slice.
var group sync.WaitGroup
var starters []func(func())

func TestInstallStarter(t *testing.T) { starters = append(starters, group.Go) }
func TestChosenStarter(t *testing.T) {
	for _, start := range starters {
		start(quiet)
	}
}

// The control calls through a function value too, of a signature nothing
// that spawns has.
func TestControl(t *testing.T) { hook(1) }
