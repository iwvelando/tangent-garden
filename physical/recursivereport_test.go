package physical

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strconv"
	"testing"
)

// TestRecursiveReport measures generations through BuildRecursiveSolid:
// RECURSIVE_REPORT=1 go test ./physical -run RecursiveReport -v, with
// RECURSIVE_DEPTHS to choose them (default 0–4). It prints each phase's
// time, the pair tests, the package and the peak of the Go runtime's
// memory: the measurements recursive.MaxDepth rests on
// (docs/mathematics.md, Finite recursive solids).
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

// TestRecursiveCorpus writes the evidence corpus's packages into the
// directory RECURSIVE_OUT names, for slicing and independent readback.
func TestRecursiveCorpus(t *testing.T) {
	dir := os.Getenv("RECURSIVE_OUT")
	if dir == "" {
		t.Skip("set RECURSIVE_OUT to a directory")
	}
	disk := &SurfaceBase{Kind: BaseDisk, Thickness: 4, Sink: 3, Margin: 10}
	for _, c := range []struct {
		name   string
		depth  int
		size   float64
		stance string
		base   *SurfaceBase
		wall   float64
	}{
		{"g3-81-corner", 3, 81, OrientCorner, disk, 0},
		{"g3-81-face", 3, 81, OrientFace, nil, 0},
		{"g3-53-face", 3, 53, OrientFace, nil, 0},
		{"g3-55-face", 3, 55, OrientFace, nil, 0},
		{"g4-60-face", 4, 60, OrientFace, nil, 0},
		{"g4-72-face", 4, 72, OrientFace, nil, 0},
		{"g4-140-corner", 4, 140, OrientCorner, disk, 1.5},
		{"g4-162-face", 4, 162, OrientFace, nil, 0},
		{"g2-60-corner", 2, 60, OrientCorner, disk, 0},
	} {
		q := mengerRequest(c.depth, c.size)
		q.Orientation, q.Base = c.stance, c.base
		if c.wall > 0 {
			q.Profile.Wall = c.wall
		}
		s, err := BuildRecursiveSolid(q, DefaultRecursiveLimits)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, c.name+".3mf"), s.Package, 0o644); err != nil {
			t.Fatal(err)
		}
		failing := []string{}
		for _, k := range s.Checks {
			if k.Required && k.Status != StatusPass {
				failing = append(failing, k.ID)
			}
		}
		fmt.Printf("%-14s validated %-5v failing %v cell %.3f mm dims %.1f×%.1f×%.1f volume %.0f mm³ triangles %d\n", c.name, s.Validated, failing,
			s.Construction.Cell, s.Dimensions[0], s.Dimensions[1], s.Dimensions[2], s.Mesh.Volume, s.Stats.Triangles)
	}
}
