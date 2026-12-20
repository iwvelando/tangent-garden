package helperpkg

func Spread(f func()) { go f() }
