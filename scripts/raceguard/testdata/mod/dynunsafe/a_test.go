package dynunsafe

import (
	"fmt"
	"testing"
	"unsafe"
)

var buf = new([32]byte)
var val *byte

type label struct{}

func (label) String() string {
	p := unsafe.Pointer(&buf[0])
	val = (*byte)(unsafe.Pointer(uintptr(p) + 64))
	return "x"
}

var last any

func TestInstall(t *testing.T) { last = label{} }

func TestChosen(t *testing.T) { _ = fmt.Sprint(last) }
