package recursive

import (
	"errors"
	"fmt"
	"testing"

	"tangentgarden/engine3"
)

// The checks below derive their expectations from the definitions in
// docs/mathematics.md (Finite recursive solids), independently of the
// generator's subdivision: a cell of the depth-n lattice is kept exactly
// when no ternary digit position holds 1 in two or more of its
// coordinates (the digit rule), and the counts come from recurrences.

// digit returns the ternary digit of v at position d, counted from the
// most significant of n digits (d = 0 is the first subdivision).
func digit(v, n, d int) int {
	for range n - 1 - d {
		v /= 3
	}
	return v % 3
}

// removedAt is the generation whose removal takes out the cell (x, y, z)
// of the depth-n lattice, from the digit rule: the first position with
// two or more ones, plus one; 0 when the cell is kept; -1 outside.
func removedAt(x, y, z, n int) int {
	side := pow(3, n)
	if x < 0 || y < 0 || z < 0 || x >= side || y >= side || z >= side {
		return -1
	}
	for d := range n {
		ones := 0
		for _, v := range []int{x, y, z} {
			if digit(v, n, d) == 1 {
				ones++
			}
		}
		if ones >= 2 {
			return d + 1
		}
	}
	return 0
}

func kept(x, y, z, n int) bool { return removedAt(x, y, z, n) == 0 }

func mustGenerate(t *testing.T, depth int) *Cells {
	t.Helper()
	c, err := Generate(Request{Family: Menger, Depth: depth})
	if err != nil {
		t.Fatalf("depth %d: %v", depth, err)
	}
	return c
}

// The kept cells are exactly the digit rule's, once each: 20ⁿ of them.
func TestCellsFollowTheDigitRule(t *testing.T) {
	for n := 0; n <= MaxDepth; n++ {
		c := mustGenerate(t, n)
		side := pow(3, n)
		if c.Side != side || c.Depth != n || c.Family != Menger {
			t.Fatalf("depth %d: side %d, depth %d, family %q", n, c.Side, c.Depth, c.Family)
		}
		if want := pow(20, n); len(c.Cells) != want {
			t.Fatalf("depth %d: %d cells, want 20ⁿ = %d", n, len(c.Cells), want)
		}
		seen := make(map[[3]int32]bool, len(c.Cells))
		for _, a := range c.Cells {
			if seen[a] {
				t.Fatalf("depth %d: cell %v twice", n, a)
			}
			seen[a] = true
			if !kept(int(a[0]), int(a[1]), int(a[2]), n) {
				t.Fatalf("depth %d: cell %v breaks the digit rule", n, a)
			}
		}
		count := 0
		for x := range side {
			for y := range side {
				for z := range side {
					if kept(x, y, z, n) {
						count++
					}
				}
			}
		}
		if count != len(c.Cells) {
			t.Fatalf("depth %d: the digit rule keeps %d cells, the generator %d", n, count, len(c.Cells))
		}
	}
}

// A cell's ancestry is its address: cell i of depth n comes from cell
// i/20 of depth n−1, whose address is its own divided by 3, through child
// slot i mod 20; and each parent's 20 children are distinct.
func TestAncestryFollowsTheAddress(t *testing.T) {
	for n := 1; n <= 3; n++ {
		child, parent := mustGenerate(t, n), mustGenerate(t, n-1)
		for i, a := range child.Cells {
			p := parent.Cells[i/20]
			if a[0]/3 != p[0] || a[1]/3 != p[1] || a[2]/3 != p[2] {
				t.Fatalf("depth %d: cell %d %v is not inside parent %d %v", n, i, a, i/20, p)
			}
			if got, want := child.Slot(i), Slots[i%20]; got != want {
				t.Fatalf("depth %d: cell %d slot %v, want %v", n, i, got, want)
			}
			off := [3]int32{a[0] % 3, a[1] % 3, a[2] % 3}
			if off != Slots[i%20] {
				t.Fatalf("depth %d: cell %d offset %v in slot %d %v", n, i, off, i%20, Slots[i%20])
			}
		}
		for g := range n + 1 {
			for i := range child.Cells {
				anc := child.Ancestor(i, g)
				want := child.Cells[i]
				for range n - g {
					want = [3]int32{want[0] / 3, want[1] / 3, want[2] / 3}
				}
				if anc != want {
					t.Fatalf("depth %d: ancestor at %d of cell %d is %v, want %v", n, g, i, anc, want)
				}
			}
		}
	}
	// The slots are the 20 offsets with at most one coordinate equal to 1.
	seen := map[[3]int32]bool{}
	for _, s := range Slots {
		ones := 0
		for _, v := range s {
			if v < 0 || v > 2 {
				t.Fatalf("slot %v out of range", s)
			}
			if v == 1 {
				ones++
			}
		}
		if ones > 1 || seen[s] {
			t.Fatalf("slot %v: %d ones, repeated %v", s, ones, seen[s])
		}
		seen[s] = true
	}
}

func mustBoundary(t *testing.T, n int) (*Cells, *Surface) {
	t.Helper()
	c := mustGenerate(t, n)
	s, err := c.Boundary()
	if err != nil {
		t.Fatalf("depth %d: %v", n, err)
	}
	return c, s
}

func (s *Surface) vertex(i int32) [3]int32 {
	return [3]int32{s.V[3*i], s.V[3*i+1], s.V[3*i+2]}
}

// The boundary is the faces between a kept cell and a removed or outside
// one: 2·20ⁿ + 4·8ⁿ unit squares, each two triangles facing out of the
// kept cell it names, with the generation that exposed it.
func TestBoundaryIsTheKeptCellsExposedFaces(t *testing.T) {
	for n := 0; n <= MaxDepth; n++ {
		c, s := mustBoundary(t, n)
		squares := 2*pow(20, n) + 4*pow(8, n)
		if len(s.T) != 3*2*squares || len(s.Cell) != 2*squares || len(s.Exposed) != 2*squares {
			t.Fatalf("depth %d: %d triangles, %d cells, %d tags; want %d squares", n, len(s.T)/3, len(s.Cell), len(s.Exposed), squares)
		}
		if p, err := Admit(Request{Family: Menger, Depth: n}); err != nil || p.Cells != len(c.Cells) || p.Squares != squares || p.Triangles != len(s.T)/3 || p.Vertices != len(s.V)/3 {
			t.Fatalf("depth %d: admitted %+v, built %d cells, %d triangles, %d vertices", n, p, len(c.Cells), len(s.T)/3, len(s.V)/3)
		}
		// Each pair of triangles is one unit square of the lattice: its
		// normal is a unit axis, it lies on the cell's side, the cell
		// within is kept and the one without is not.
		bySquare := map[[4]int64]int{}
		for k := 0; k < len(s.T)/3; k++ {
			a, b, cc := s.vertex(s.T[3*k]), s.vertex(s.T[3*k+1]), s.vertex(s.T[3*k+2])
			var u, v [3]int32
			for i := range 3 {
				u[i], v[i] = b[i]-a[i], cc[i]-a[i]
			}
			nrm := [3]int32{u[1]*v[2] - u[2]*v[1], u[2]*v[0] - u[0]*v[2], u[0]*v[1] - u[1]*v[0]}
			axis, sign := -1, int32(0)
			for i := range 3 {
				if nrm[i] != 0 {
					if axis >= 0 || (nrm[i] != 1 && nrm[i] != -1) {
						t.Fatalf("depth %d: triangle %d normal %v is not a unit axis", n, k, nrm)
					}
					axis, sign = i, nrm[i]
				}
			}
			side := uint32(c.Side)
			cell := [3]int32{int32(s.Cell[k] / (side * side)), int32(s.Cell[k] / side % side), int32(s.Cell[k] % side)}
			if !kept(int(cell[0]), int(cell[1]), int(cell[2]), n) {
				t.Fatalf("depth %d: triangle %d bounds cell %v, which is not kept", n, k, cell)
			}
			// The face plane: the cell's side toward the normal.
			plane := cell[axis]
			if sign > 0 {
				plane++
			}
			for _, p := range [][3]int32{a, b, cc} {
				if p[axis] != plane {
					t.Fatalf("depth %d: triangle %d is not on cell %v's side %d%+d", n, k, cell, axis, sign)
				}
				for i := range 3 {
					if i != axis && (p[i] < cell[i] || p[i] > cell[i]+1) {
						t.Fatalf("depth %d: triangle %d leaves cell %v's face", n, k, cell)
					}
				}
			}
			out := cell
			out[axis] += sign
			r := removedAt(int(out[0]), int(out[1]), int(out[2]), n)
			if r == 0 {
				t.Fatalf("depth %d: triangle %d faces kept cell %v", n, k, out)
			}
			if want := max(r, 0); int(s.Exposed[k]) != want {
				t.Fatalf("depth %d: triangle %d exposed by generation %d, want %d", n, k, s.Exposed[k], want)
			}
			bySquare[[4]int64{int64(s.Cell[k]), int64(axis), int64(sign), 0}]++
		}
		if len(bySquare) != squares {
			t.Fatalf("depth %d: %d squares, want %d", n, len(bySquare), squares)
		}
		for sq, k := range bySquare {
			if k != 2 {
				t.Fatalf("depth %d: square %v has %d triangles", n, sq, k)
			}
		}
		// Vertices are distinct lattice points.
		seen := map[[3]int32]bool{}
		for i := range len(s.V) / 3 {
			p := s.vertex(int32(i))
			if seen[p] {
				t.Fatalf("depth %d: vertex %v twice", n, p)
			}
			seen[p] = true
		}
	}
}

// Generation g's faces: the outer cube's 6·8ⁿ at 0, and each removal's
// tunnel walls. Removing generation g's 7·20^(g−1) cubes of side 3^(n−g)
// exposes, per parent, 24 tunnel-wall faces of that side, carved by later
// generations to (8/9) per generation: 24·20^(g−1)·8^(n−g) unit squares.
func TestExposedGenerationsFollowTheRecurrence(t *testing.T) {
	for n := 0; n <= MaxDepth; n++ {
		_, s := mustBoundary(t, n)
		got := make([]int, n+1)
		for _, e := range s.Exposed {
			got[e]++
		}
		total := 0
		for g := 0; g <= n; g++ {
			want := 6 * pow(8, n)
			if g > 0 {
				want = 24 * pow(20, g-1) * pow(8, n-g)
			}
			if got[g] != 2*want {
				t.Errorf("depth %d generation %d: %d triangles, want %d", n, g, got[g], 2*want)
			}
			total += want
		}
		if total != 2*pow(20, n)+4*pow(8, n) {
			t.Errorf("depth %d: the generations sum to %d squares, not 2·20ⁿ + 4·8ⁿ", n, total)
		}
	}
}

// chiOfCubes is the Euler characteristic of the union of the kept closed
// unit cubes, counted from the cubical complex: distinct lattice vertices,
// edges and faces of the kept cubes, and the cubes.
func chiOfCubes(n int) int {
	side := pow(3, n)
	type elem struct{ x, y, z, kind int }
	set := map[elem]bool{}
	cubes := 0
	for x := range side {
		for y := range side {
			for z := range side {
				if !kept(x, y, z, n) {
					continue
				}
				cubes++
				for dx := range 2 {
					for dy := range 2 {
						for dz := range 2 {
							set[elem{x + dx, y + dy, z + dz, 0}] = true
						}
					}
				}
				for a := range 2 {
					for b := range 2 {
						set[elem{x, y + a, z + b, 1}] = true // along x
						set[elem{x + a, y, z + b, 2}] = true // along y
						set[elem{x + a, y + b, z, 3}] = true // along z
					}
				}
				for a := range 2 {
					set[elem{x + a, y, z, 4}] = true // normal x
					set[elem{x, y + a, z, 5}] = true // normal y
					set[elem{x, y, z + a, 6}] = true // normal z
				}
			}
		}
	}
	var v, e, f int
	for k := range set {
		switch {
		case k.kind == 0:
			v++
		case k.kind <= 3:
			e++
		default:
			f++
		}
	}
	return v - e + f - cubes
}

// The boundary is the closed surface of the solid: its Euler
// characteristic V − E + F is twice the solid's, counted from the cubical
// complex instead, and its genus follows. Its edges are each shared by
// two triangles in opposite directions.
func TestBoundaryEulerMatchesTheCubicalComplex(t *testing.T) {
	for n := 0; n <= 3; n++ {
		_, s := mustBoundary(t, n)
		edges := map[[2]int32]int{}
		for k := 0; k < len(s.T); k += 3 {
			for i := range 3 {
				a, b := s.T[k+i], s.T[k+(i+1)%3]
				edges[[2]int32{a, b}]++
			}
		}
		for e, m := range edges {
			if m != 1 || edges[[2]int32{e[1], e[0]}] != 1 {
				t.Fatalf("depth %d: directed edge %v occurs %d times, its reverse %d", n, e, m, edges[[2]int32{e[1], e[0]}])
			}
		}
		chi := len(s.V)/3 - len(edges)/2 + len(s.T)/3
		solid := chiOfCubes(n)
		if chi != 2*solid {
			t.Fatalf("depth %d: boundary χ %d, solid χ %d", n, chi, solid)
		}
		if g := Genus(n); 2-2*g != chi {
			t.Fatalf("depth %d: Genus %d, boundary χ %d", n, g, chi)
		}
	}
}

// No two kept cells meet only along an edge or at a point: around every
// lattice edge the kept cells are not a diagonal pair, and around every
// lattice vertex the kept and the empty cells of its 2×2×2 block are each
// joined through faces. That is the condition for the boundary of a union
// of cubes to be a 2-manifold.
func TestNoEdgeOrPointContacts(t *testing.T) {
	for n := 0; n <= 3; n++ {
		side := pow(3, n)
		k := func(x, y, z int) bool { return kept(x, y, z, n) }
		for x := 0; x <= side; x++ {
			for y := 0; y <= side; y++ {
				for z := 0; z <= side; z++ {
					// The block around vertex (x, y, z): cells (x−1..x, …).
					var in [8]bool
					for i := range 8 {
						in[i] = k(x-1+i&1, y-1+i>>1&1, z-1+i>>2&1)
					}
					// Edge diagonals: cells i and j differing in two
					// coordinates share only the edge between them; the ring
					// around that edge is i, i^lo, j, i^hi.
					for i := range 8 {
						for _, d := range []int{3, 5, 6} {
							j := i ^ d
							if j < i {
								continue
							}
							lo := d & -d
							o1, o2 := i^lo, i^(d^lo)
							if in[i] == in[j] && in[o1] == in[o2] && in[i] != in[o1] {
								t.Fatalf("depth %d: around the edge between cells %d and %d of the block at %v, only a diagonal pair is kept", n, i, j, [3]int{x, y, z})
							}
						}
					}
					if !faceJoined(in, true) || !faceJoined(in, false) {
						t.Fatalf("depth %d: the block at %v is not a disk link: %v", n, [3]int{x, y, z}, in)
					}
				}
			}
		}
	}
}

// faceJoined reports whether the block's cells equal to want are one
// face-connected set (or none).
func faceJoined(in [8]bool, want bool) bool {
	start := -1
	total := 0
	for i := range 8 {
		if in[i] == want {
			total++
			if start < 0 {
				start = i
			}
		}
	}
	if total == 0 {
		return true
	}
	seen := [8]bool{}
	stack := []int{start}
	seen[start] = true
	reached := 1
	for len(stack) > 0 {
		i := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		for _, d := range []int{1, 2, 4} {
			j := i ^ d
			if in[j] == want && !seen[j] {
				seen[j] = true
				reached++
				stack = append(stack, j)
			}
		}
	}
	return reached == total
}

// The enclosed volume, by the divergence theorem over the boundary's
// triangles, is the cell count: (20/27)ⁿ of the cube.
func TestBoundaryEnclosesTheCells(t *testing.T) {
	for n := 0; n <= 3; n++ {
		_, s := mustBoundary(t, n)
		var six int64
		for k := 0; k < len(s.T); k += 3 {
			a, b, c := s.vertex(s.T[k]), s.vertex(s.T[k+1]), s.vertex(s.T[k+2])
			ax, ay, az := int64(a[0]), int64(a[1]), int64(a[2])
			bx, by, bz := int64(b[0]), int64(b[1]), int64(b[2])
			cx, cy, cz := int64(c[0]), int64(c[1]), int64(c[2])
			six += ax*(by*cz-bz*cy) - ay*(bx*cz-bz*cx) + az*(bx*cy-by*cx)
		}
		if six != 6*int64(pow(20, n)) {
			t.Fatalf("depth %d: 6·volume %d, want 6·20ⁿ = %d", n, six, 6*pow(20, n))
		}
	}
}

// The genus has the closed form (21·20ⁿ + 38·8ⁿ − 59)/133.
func TestGenusClosedForm(t *testing.T) {
	for n := 0; n <= MaxDepth+2; n++ {
		if g, want := Genus(n), (21*pow(20, n)+38*pow(8, n)-59)/133; g != want || (21*pow(20, n)+38*pow(8, n)-59)%133 != 0 {
			t.Errorf("depth %d: genus %d, closed form %d", n, g, want)
		}
	}
}

// A request is refused by name before anything is built: an unknown
// family, a negative depth, or a depth past the ceiling.
func TestRefusals(t *testing.T) {
	for _, c := range []struct {
		q     Request
		field string
	}{
		{Request{Family: "sierpinski", Depth: 1}, "family"},
		{Request{Family: "", Depth: 1}, "family"},
		{Request{Family: Menger, Depth: -1}, "depth"},
		{Request{Family: Menger, Depth: MaxDepth + 1}, "depth"},
		{Request{Family: Menger, Depth: 1 << 30}, "depth"},
	} {
		_, err := Generate(c.q)
		var fe *engine3.FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%+v: %v, want a refusal of %q", c.q, err, c.field)
		}
	}
	if _, err := Generate(Request{Family: Menger, Depth: MaxDepth}); err != nil && testing.Short() {
		t.Skip("the deepest admitted depth is measured by physical.TestRecursiveReport")
	}
}

func ExampleGenerate() {
	c, _ := Generate(Request{Family: Menger, Depth: 2})
	s, _ := c.Boundary()
	fmt.Println(len(c.Cells), "cells,", len(s.T)/3, "triangles, genus", Genus(2))
	// Output: 400 cells, 2112 triangles, genus 81
}

// Standing on its first corner, the solid has no islands: every kept cell
// but the corner's own rests on a kept face neighbor toward that corner,
// by the digit rule. A fault that drops one supporting cell shows.
func TestRestingOnTheCorner(t *testing.T) {
	for n := 0; n <= MaxDepth; n++ {
		c := mustGenerate(t, n)
		want := 0
		for _, a := range c.Cells {
			x, y, z := int(a[0]), int(a[1]), int(a[2])
			if x+y+z > 0 && !kept(x-1, y, z, n) && !kept(x, y-1, z, n) && !kept(x, y, z-1, n) {
				want++
			}
		}
		if got := c.Unrested(); got != want || got != 0 {
			t.Errorf("depth %d: %d cells without a kept cell below, the digit rule finds %d", n, got, want)
		}
	}
	// Without the edge cell (1, 0, 0), the corner cell (2, 0, 0) floats.
	c := mustGenerate(t, 1)
	var cells [][3]int32
	for _, a := range c.Cells {
		if a != [3]int32{1, 0, 0} {
			cells = append(cells, a)
		}
	}
	c.Cells = cells
	if got := c.Unrested(); got != 1 {
		t.Errorf("%d floating cells, want (2, 0, 0)", got)
	}
}
