package engine

import (
	"runtime"
	"testing"
	"unsafe"
)

// The loom at its finest controls (#588): the budgets bind there, and the
// level buffers every refinement pass keeps are the engine's memory, which
// a phone's WebAssembly never returns. Two #585 fixtures, the nautilus
// (exponential, 32 circles) and the flower (z⁶, 20 circles).
func finestLoom(m string) LoomRequest {
	q := LoomRequest{Map: m, Samples: 1024, Tolerance: 1e-6, Source: LoomSource{Kind: "concentric", Count: 32, Radius: 6, XCount: 13, YCount: 13, XMin: -2, XMax: 2, YMin: -2, YMax: 2, Input: "curve"}}
	if m == "power" {
		q.Degree, q.Source.Count, q.Source.Radius = 6, 20, 1
	}
	return q
}

// allocated is the objects and bytes a loom request allocates, and its
// evaluations.
func allocated(t *testing.T, q LoomRequest) (objects, bytes float64, evaluations int) {
	t.Helper()
	var a, b runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&a)
	r, err := ComputeLoom(q)
	runtime.ReadMemStats(&b)
	if err != nil {
		t.Fatal(err)
	}
	return float64(b.Mallocs - a.Mallocs), float64(b.TotalAlloc - a.TotalAlloc), r.Evaluations
}

// Refinement allocates, per evaluation it adds, at most 1.45 times the
// bytes and 0.85 more objects than the same study's pilot samples per
// evaluation (the coarsest tolerance, where few pieces are bisected): its
// nodes are evaluated like the pilots', and its segments are kept by value
// in two buffers the levels share. The bounds compare the study with
// itself, so making evaluation itself cheaper leaves them as tight.
// Measured: bytes 1.01 and 1.31 times the pilots', objects 0.71 more and
// 0.04 fewer, for the nautilus and the flower; before #588, 1.55 and 1.73
// times the bytes, and a level's buffer made anew 1.62 and 1.64 times;
// with a bisection's probes on the heap, 0.96 more objects for the
// nautilus. The nodes and segments themselves stay small.
func TestLoomRefinementAllocation(t *testing.T) {
	if n, s, k := unsafe.Sizeof(loomNode{}), unsafe.Sizeof(loomSegment{}), unsafe.Sizeof(loomSettled{}); n > 56 || s > 3*n+32 || k > 48 {
		t.Errorf("a node is %d bytes, a segment %d and a settled segment %d", n, s, k)
	}
	for _, m := range []string{"exp", "power"} {
		fine := finestLoom(m)
		coarse := fine
		coarse.Tolerance = 0.05
		pilotObjects, pilotBytes, pilotEvaluations := allocated(t, coarse)
		objects, bytes, evaluations := allocated(t, fine)
		if evaluations < 4*pilotEvaluations {
			t.Fatalf("%s: %d evaluations at the finest tolerance, %d at the coarsest", m, evaluations, pilotEvaluations)
		}
		perPilot := pilotBytes / float64(pilotEvaluations)
		perRefined := (bytes - pilotBytes) / float64(evaluations-pilotEvaluations)
		if perRefined > 1.45*perPilot {
			t.Errorf("%s: refinement allocates %.0f bytes per evaluation, the pilots %.0f", m, perRefined, perPilot)
		}
		pilot, refined := pilotObjects/float64(pilotEvaluations), (objects-pilotObjects)/float64(evaluations-pilotEvaluations)
		if refined > pilot+0.85 {
			t.Errorf("%s: refinement allocates %.2f objects per evaluation, the pilots %.2f", m, refined, pilot)
		}
		t.Logf("%s: %.0f MB for %d evaluations; refinement %.0f bytes and %.2f objects per evaluation, pilots %.0f and %.2f", m, bytes/1e6, evaluations, perRefined, refined, perPilot, pilot)
	}
}
