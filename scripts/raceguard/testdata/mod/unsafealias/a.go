package unsafealias

import u "unsafe"

func P(x *int) uintptr { return uintptr(u.Pointer(x)) }
