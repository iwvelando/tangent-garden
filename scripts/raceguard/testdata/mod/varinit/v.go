package varinit

var hits int

var started = start()

func start() bool { go func() { hits++ }(); return true }
