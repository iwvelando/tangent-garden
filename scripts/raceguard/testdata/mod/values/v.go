package values

var hits int

func spread() {
	go func() { hits++ }()
	hits++
}

func pick(f func()) { f() }

type builder struct{}

func (builder) build() { spread() }

// A callback one test stores and another calls.
var hook func()

type holder struct{ f func() }
