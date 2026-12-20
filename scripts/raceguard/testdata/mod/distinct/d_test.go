package distinct

import (
	"testing"
	"unsafe"
)

// A defined type, not an alias.
type internal unsafe.Pointer

var buf = new([32]byte)
var val *byte

func TestChosen(t *testing.T) { p := internal(&buf[0]); val = (*byte)(internal(uintptr(p) + 64)) }
