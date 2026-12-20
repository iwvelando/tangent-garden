package unsafedot

import . "unsafe"

func P(x *int) uintptr { return uintptr(Pointer(x)) }
