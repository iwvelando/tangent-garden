package funcvalue

var hits int

func spread() { go func() { hits++ }(); hits++ }

var table = map[string]func(){"a": nil}

func pick(f func()) { f() }
