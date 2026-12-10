package physical

import (
	"fmt"
	"os"
	"runtime"
	"runtime/debug"
	"strconv"
	"testing"
)

// TestRecursiveReport measures generations through BuildRecursiveSolid:
// RECURSIVE_REPORT=1 go test ./physical -run RecursiveReport -v, with
// RECURSIVE_DEPTHS to choose them (default 0–4). It prints each phase's
// time, the pair tests, the package and the peak of the Go runtime's
// memory, for the research report (#564).
func TestRecursiveReport(t *testing.T) {
	if os.Getenv("RECURSIVE_REPORT") == "" {
		t.Skip("set RECURSIVE_REPORT=1")
	}
	depths := os.Getenv("RECURSIVE_DEPTHS")
	if depths == "" {
		depths = "01234"
	}
	for _, c := range depths {
		n, _ := strconv.Atoi(string(c))
		for _, orient := range []string{OrientFace, OrientCorner} {
			runtime.GC()
			debug.FreeOSMemory()
			q := mengerRequest(n, 240)
			q.Orientation = orient
			if orient == OrientCorner {
				q.Size = 140
				q.Base = &SurfaceBase{Kind: BaseDisk, Thickness: 2.4, Sink: 1.5, Margin: 4}
			}
			s, err := BuildRecursiveSolid(q, DefaultRecursiveLimits)
			if err != nil {
				t.Fatalf("depth %d %s: %v", n, orient, err)
			}
			var m runtime.MemStats
			runtime.ReadMemStats(&m)
			fmt.Printf("depth %d %-6s %10d tri  valid %-5v  gen %8.0f  boundary %8.0f  check %8.0f  package %8.0f ms  pairs %11d  pkg %6.1f MiB  sys %7.1f MiB  cell %.3f mm\n",
				n, orient, s.Stats.Triangles, s.Mesh.Valid(), s.Stats.Phases[0], s.Stats.Phases[1], s.Stats.Phases[2], s.Stats.Phases[3],
				s.Stats.PairTests, float64(s.Stats.PackageBytes)/(1<<20), float64(m.Sys)/(1<<20), s.Construction.Cell)
		}
	}
}
