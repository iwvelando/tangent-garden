package benignhook

import "testing"

var n int
var hook = func() {}

func apply(f func()) { f() }

func TestInstall(t *testing.T) { hook = func() { n++ } }

// The control: what reaches apply holds no goroutine or unsafe.
func TestChosen(t *testing.T) { apply(hook) }
