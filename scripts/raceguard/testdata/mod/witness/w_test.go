package witness

import "testing"

// E1: top-level parallel tests share Compute: one race invocation.
func TestComputeA(t *testing.T) { t.Parallel(); Compute() }
func TestComputeB(t *testing.T) { t.Parallel(); Compute() }

// E2: the zoetrope pattern, builds in parallel subtests.
func TestDrums(t *testing.T) {
	for _, name := range []string{"a", "b"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			Compute()
		})
	}
}

// E3.
func TestBuild(t *testing.T) { Build() }
