package grouping

import "testing"

func TestDirect(t *testing.T) { t.Parallel() }

func helper(t *testing.T) { t.Parallel() }

func TestHelper(t *testing.T) { helper(t) }

type par interface{ Parallel() }

func TestThroughInterface(t *testing.T) {
	var p par = t
	p.Parallel()
}

// Parallel subtests finish before their parent: self-contained.
func TestSubtests(t *testing.T) {
	for _, name := range []string{"a", "b"} {
		t.Run(name, func(t *testing.T) { t.Parallel() })
	}
}

func TestSerial(t *testing.T) {}
