package unsafeblank

import _ "unsafe"

//go:linkname now time.now
func now() (int64, int32, int64)

func Now() int64 { s, _, _ := now(); return s }
