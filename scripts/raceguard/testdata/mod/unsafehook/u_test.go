package unsafehook

import (
	"testing"
	"unsafe"
)

var buf = new([32]byte)
var val *byte
var hook = func() {}

func apply(f func()) { f() }

func TestInstall(t *testing.T) {
	hook = func() { p := unsafe.Pointer(&buf[0]); val = (*byte)(unsafe.Pointer(uintptr(p) + 64)) }
}

// Passes the variable, not a function it names.
func TestChosen(t *testing.T) { apply(hook) }
