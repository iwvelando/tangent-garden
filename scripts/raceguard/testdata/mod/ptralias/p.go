package ptralias

import "unsafe"

// P hides unsafe.Pointer behind an exported alias.
type P = unsafe.Pointer

func Size() uintptr { return unsafe.Sizeof(0) }
