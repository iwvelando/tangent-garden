package aliastype

import (
	"testing"
	"unsafe"
)

type internal = unsafe.Pointer

var buf = new([32]byte)
var val *byte

func TestChosen(t *testing.T) {
	p := internal(&buf[0])
	val = (*byte)(internal(uintptr(p) + 64))
}
