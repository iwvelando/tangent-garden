package heldunsafe

import (
	"sync"
	"testing"
	"unsafe"
)

var buf = new([32]byte)
var val *byte

var body sync.Map

func apply(f func()) { f() }

func TestInstall(t *testing.T) {
	body.Store(1, func() { p := unsafe.Pointer(&buf[0]); val = (*byte)(unsafe.Pointer(uintptr(p) + 64)) })
}

func TestChosen(t *testing.T) {
	if f, ok := body.Load(1); ok {
		apply(f.(func()))
	}
}
