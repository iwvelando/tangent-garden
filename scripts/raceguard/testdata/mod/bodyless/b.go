package bodyless

// No body and no assembly: the build fails, and the guard refuses first.
func f()

func F() { f() }
