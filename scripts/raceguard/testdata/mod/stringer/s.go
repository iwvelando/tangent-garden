package stringer

var hits int

// fmt calls String through an interface the test never names.
type spawner struct{}

func (spawner) String() string {
	go func() { hits++ }()
	return "s"
}

func Value() any { return spawner{} }
