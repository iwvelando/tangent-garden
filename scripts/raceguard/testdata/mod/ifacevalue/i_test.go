package ifacevalue

import "testing"

var hits int

type runner interface{ work() }
type worker struct{}

func (worker) work() { go func() { hits++ }() }

var methods []func()

// The only function used as a value here is a method taken through an
// interface, which names no body.
func TestInstall(t *testing.T) {
	var r runner = worker{}
	methods = append(methods, r.work)
}

func TestChosen(t *testing.T) {
	for _, f := range methods {
		f()
	}
}
