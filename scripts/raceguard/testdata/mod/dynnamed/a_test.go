package dynnamed

import (
	"fmt"
	"sync"
	"testing"
)

var hits int

// The effect sits in a function entered by name, but a method names it.
func work() {
	var w sync.WaitGroup
	w.Go(func() { hits++ })
	w.Wait()
}

type label struct{}

func (label) String() string { work(); return "x" }

var last any

func TestInstall(t *testing.T) { last = label{} }

func TestChosen(t *testing.T) { _ = fmt.Sprint(last) }
