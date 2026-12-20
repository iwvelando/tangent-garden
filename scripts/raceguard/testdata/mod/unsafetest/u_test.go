package unsafetest

import (
	"testing"
	"unsafe"
)

func TestPointer(t *testing.T) { x := 1; _ = unsafe.Pointer(&x) }

// unsafe.Slice involves no unsafe.Pointer value, and checkptr checks it.
func TestSlice(t *testing.T) { x := 1; _ = unsafe.Slice(&x, 1) }

func TestPlain(t *testing.T) {}
