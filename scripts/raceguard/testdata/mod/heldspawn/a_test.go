package heldspawn

import (
	"sync"
	"testing"
)

var hits int

var body sync.Map

func apply(f func()) { f() }

func TestInstall(t *testing.T) {
	body.Store(1, func() { var w sync.WaitGroup; w.Go(func() { hits++ }); w.Wait() })
}

func TestChosen(t *testing.T) {
	if f, ok := body.Load(1); ok {
		apply(f.(func()))
	}
}
