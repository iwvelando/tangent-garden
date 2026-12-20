package callthrough

import "testing"

type p interface{ Parallel() }

// The embedded interface promotes Parallel to runner.
type runner struct{ p }

var hits int

func TestSide(t *testing.T) { t.Parallel(); hits++ }

func TestChosen(t *testing.T) {
	runner{t}.Parallel()
	hits++
}

func TestMethodValue(t *testing.T) {
	f := runner{t}.Parallel
	f()
}
