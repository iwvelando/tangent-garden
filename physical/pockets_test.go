package physical

import (
	"math"
	"testing"
)

// boxMesh is an axis box from lo to hi, outward, or inward when flipped.
func boxMesh(lo, hi vec3, flip bool) *Mesh {
	m := &Mesh{}
	for i := range 8 {
		m.V = append(m.V, [2]float64{lo[0], hi[0]}[i&1], [2]float64{lo[1], hi[1]}[i>>1&1], [2]float64{lo[2], hi[2]}[i>>2&1])
	}
	quads := [][4]int32{{0, 2, 3, 1}, {4, 5, 7, 6}, {0, 1, 5, 4}, {2, 6, 7, 3}, {0, 4, 6, 2}, {1, 3, 7, 5}}
	for _, q := range quads {
		if flip {
			q[1], q[3] = q[3], q[1]
		}
		m.T = append(m.T, q[0], q[1], q[2], q[0], q[2], q[3])
	}
	return m
}

// A sealed pocket smaller than one grid cell is the grid's, not the
// solid's: it is filled and counted. A larger void is left for the checks.
func TestFillPockets(t *testing.T) {
	m := boxMesh(vec3{0, 0, 0}, vec3{10, 10, 10}, false)
	m.append(boxMesh(vec3{2, 2, 2}, vec3{2.05, 2.05, 2.05}, true)) // 1.25e-4 mm³
	m.append(boxMesh(vec3{5, 5, 5}, vec3{6, 6, 6}, true))          // 1 mm³
	n, vol := fillPockets(m, 0.5*0.5*0.5)
	if n != 1 || math.Abs(vol-0.05*0.05*0.05) > 1e-12 {
		t.Fatalf("%d pockets, %g mm³", n, vol)
	}
	if len(m.T)/3 != 24 || len(m.V)/3 != 16 {
		t.Fatalf("%d triangles, %d vertices left", len(m.T)/3, len(m.V)/3)
	}
	rep := Check(m, DefaultLimits)
	if rep.Nested != 1 || math.Abs(rep.Volume-999) > 1e-9 {
		t.Fatalf("%+v", rep)
	}
	// Separate pieces are never pockets, however small.
	m = boxMesh(vec3{0, 0, 0}, vec3{10, 10, 10}, false)
	m.append(boxMesh(vec3{20, 0, 0}, vec3{20.05, 0.05, 0.05}, false))
	if n, _ := fillPockets(m, 1); n != 0 || len(m.T)/3 != 24 {
		t.Fatal("a small separate piece was removed")
	}
}
