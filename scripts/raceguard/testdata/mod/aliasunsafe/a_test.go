package aliasunsafe

import (
	"testing"
	"unsafe"
)

var buf = new([32]byte)
var val *byte

type Count = int

var hooks []func(Count)

func TestInstall(t *testing.T) {
	hooks = append(hooks, func(n int) { p := unsafe.Pointer(&buf[0]); val = (*byte)(unsafe.Pointer(uintptr(p) + 64)) })
}

func TestChosen(t *testing.T) {
	for _, f := range hooks {
		f(1)
	}
}
