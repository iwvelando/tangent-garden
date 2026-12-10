// Package recursive builds finite generations of a self-similar solid as
// explicit cells, and their boundary as a closed surface. The family is
// the canonical Menger construction: a cube is cut into 27 equal cells,
// and the center cell and the six face-center cells are removed; each of
// the 20 kept cells is cut again. Generation n is the exact finite union
// of 20ⁿ cubes, never the infinite sponge.
//
// Cells are integer addresses on the 3ⁿ lattice of the unit cube, kept in
// generation order: cell i of depth n is child slot i mod 20 of cell i/20
// of depth n−1, and its ancestor at generation g is its address divided by
// 3^(n−g). Nothing here knows millimeters; physical scaling belongs to the
// solid that prints it.
//
// Definitions and checks: docs/mathematics.md, Finite recursive solids.
package recursive

import (
	"fmt"

	"tangentgarden/engine3"
)

// Version names the generator's definitions, for provenance.
const Version = "recursive3/1"

// Menger is the canonical Menger construction.
const Menger = "menger"

// MaxDepth is the deepest generation admitted, for the study's drawing
// and its print alike. What fails past it is memory: generation 5's solid
// (3,200,000 cells, 13,062,144 boundary triangles) checked and packaged
// as a print ran out of WebAssembly's 4 GiB at 3.7 GB in use, and its
// drawing alone is a 312 MiB reply and as large a vertex buffer, about a
// gigabyte between the worker and the page. Generation 4 (160,000 cells,
// 672,768 triangles) prints in a browser worker peaking near 220 MiB and
// draws from a 16 MiB reply. Each generation costs twenty times the last,
// so there is no ceiling between the two. The depth also bounds an
// untrusted link, which would otherwise ask for 20ⁿ cells. The
// measurements: docs/mathematics.md, Finite recursive solids.
const MaxDepth = 4

// Slots are the 20 child offsets of a cell, in the order its children are
// listed: every offset in {0, 1, 2}³ with at most one coordinate equal to
// 1, lexicographically.
var Slots = func() (s [20][3]int32) {
	i := 0
	for a := range int32(3) {
		for b := range int32(3) {
			for c := range int32(3) {
				ones := 0
				for _, v := range []int32{a, b, c} {
					if v == 1 {
						ones++
					}
				}
				if ones <= 1 {
					s[i] = [3]int32{a, b, c}
					i++
				}
			}
		}
	}
	return
}()

// Request asks for one generation of one family.
type Request struct {
	Family string `json:"family"`
	Depth  int    `json:"depth"`
}

// Cells is one generation: Side is 3^Depth, and Cells the kept cells'
// addresses in generation order.
type Cells struct {
	Family string
	Depth  int
	Side   int
	Cells  [][3]int32
}

// Surface is the boundary of a generation's union of cells: lattice
// vertices (x, y, z per vertex, in cell units), triangles counterclockwise
// seen from outside, two per unit square. For each triangle, Cell is the
// kept cell it bounds, as its lattice index (x·Side + y)·Side + z, and
// Exposed the generation whose removal exposed it (0 for the outer cube's
// faces).
type Surface struct {
	V       []int32
	T       []int32
	Cell    []uint32
	Exposed []int8
}

// Admission is what a valid request will build, exactly, before it is
// built.
type Admission struct {
	Cells     int `json:"cells"`
	Squares   int `json:"squares"`
	Triangles int `json:"triangles"`
	Vertices  int `json:"vertices"`
	Genus     int `json:"genus"`
}

func pow(b, e int) int {
	r := 1
	for range e {
		r *= b
	}
	return r
}

func validate(q Request) error {
	if q.Family != Menger {
		return &engine3.FieldError{Field: "family", Message: fmt.Sprintf("Choose the Menger construction; %q is not a recursive solid this version builds.", q.Family)}
	}
	if q.Depth < 0 || q.Depth > MaxDepth {
		return &engine3.FieldError{Field: "depth", Message: fmt.Sprintf("Generation must be 0–%d.", MaxDepth)}
	}
	return nil
}

// Admit validates a request and gives its exact counts: 20ⁿ cells,
// 2·20ⁿ + 4·8ⁿ boundary squares, two triangles each, and as many
// vertices as squares plus the surface's Euler characteristic 2 − 2g.
func Admit(q Request) (Admission, error) {
	if err := validate(q); err != nil {
		return Admission{}, err
	}
	n := q.Depth
	sq := 2*pow(20, n) + 4*pow(8, n)
	g := Genus(n)
	return Admission{Cells: pow(20, n), Squares: sq, Triangles: 2 * sq, Vertices: sq + 2 - 2*g, Genus: g}, nil
}

// Genus is the genus of the boundary of generation n, from the Euler
// characteristic of the solid: χ₀ = 1 and χₙ₊₁ = 20·χₙ − 24·fₙ, where
// fₙ = (8 − 8ⁿ)/7 is that of a face, a Sierpiński carpet with (8ⁿ − 1)/7
// holes; the genus is 1 − χₙ. (Additivity over the open cells of the
// first subdivision: 20 open cubes, 96 open faces, 144 open edges and 64
// vertices; docs/mathematics.md.)
func Genus(n int) int {
	chi := 1
	for k := range n {
		chi = 20*chi - 24*(8-pow(8, k))/7
	}
	return 1 - chi
}

// Generate builds generation q.Depth by subdivision.
func Generate(q Request) (*Cells, error) {
	if err := validate(q); err != nil {
		return nil, err
	}
	cells := [][3]int32{{0, 0, 0}}
	for range q.Depth {
		next := make([][3]int32, 0, 20*len(cells))
		for _, c := range cells {
			for _, s := range Slots {
				next = append(next, [3]int32{3*c[0] + s[0], 3*c[1] + s[1], 3*c[2] + s[2]})
			}
		}
		cells = next
	}
	return &Cells{Family: q.Family, Depth: q.Depth, Side: pow(3, q.Depth), Cells: cells}, nil
}

// Slot is the child offset of cell i within its parent.
func (c *Cells) Slot(i int) [3]int32 { return Slots[i%20] }

// Ancestor is the address of cell i's ancestor at generation g ≤ Depth.
func (c *Cells) Ancestor(i, g int) [3]int32 {
	a := c.Cells[i]
	for range c.Depth - g {
		a = [3]int32{a[0] / 3, a[1] / 3, a[2] / 3}
	}
	return a
}

// Unrested counts the cells that would start in the air standing on the
// first corner, (0, 0, 0) lowest: kept cells other than the corner's own
// with no kept face neighbor toward it (at −x, −y or −z). With its faces
// leaning 54.7° from the horizontal, a solid with none prints without
// support.
func (c *Cells) Unrested() int {
	keep := newBits(c.Side)
	for _, a := range c.Cells {
		keep.set(int(a[0]), int(a[1]), int(a[2]))
	}
	n := 0
	for _, a := range c.Cells {
		x, y, z := int(a[0]), int(a[1]), int(a[2])
		if x+y+z > 0 && !keep.has(x-1, y, z) && !keep.has(x, y-1, z) && !keep.has(x, y, z-1) {
			n++
		}
	}
	return n
}

// bits is a set of cells of one generation's lattice.
type bits struct {
	side int
	w    []uint64
}

func newBits(side int) bits { return bits{side, make([]uint64, (side*side*side+63)/64)} }

func (b bits) at(x, y, z int) int { return (x*b.side+y)*b.side + z }
func (b bits) set(x, y, z int)    { i := b.at(x, y, z); b.w[i>>6] |= 1 << (i & 63) }
func (b bits) has(x, y, z int) bool {
	if x < 0 || y < 0 || z < 0 || x >= b.side || y >= b.side || z >= b.side {
		return false
	}
	i := b.at(x, y, z)
	return b.w[i>>6]>>(i&63)&1 == 1
}

// The six directions, in the order a cell's faces are emitted, and each
// face's corners counterclockwise seen from outside, as offsets from the
// cell's least corner.
var faces = [6]struct {
	d       [3]int
	corners [4][3]int32
}{
	{[3]int{-1, 0, 0}, [4][3]int32{{0, 0, 0}, {0, 0, 1}, {0, 1, 1}, {0, 1, 0}}},
	{[3]int{1, 0, 0}, [4][3]int32{{1, 0, 0}, {1, 1, 0}, {1, 1, 1}, {1, 0, 1}}},
	{[3]int{0, -1, 0}, [4][3]int32{{0, 0, 0}, {1, 0, 0}, {1, 0, 1}, {0, 0, 1}}},
	{[3]int{0, 1, 0}, [4][3]int32{{0, 1, 0}, {0, 1, 1}, {1, 1, 1}, {1, 1, 0}}},
	{[3]int{0, 0, -1}, [4][3]int32{{0, 0, 0}, {0, 1, 0}, {1, 1, 0}, {1, 0, 0}}},
	{[3]int{0, 0, 1}, [4][3]int32{{0, 0, 1}, {1, 0, 1}, {1, 1, 1}, {0, 1, 1}}},
}

// Boundary extracts the generation's surface: every face between a kept
// cell and a removed or outside one, swept in lattice order (x, then y,
// then z, then the six directions), each vertex indexed once. Only two
// planes of vertex indices are held at a time.
func (c *Cells) Boundary() (*Surface, error) {
	a, err := Admit(Request{Family: c.Family, Depth: c.Depth})
	if err != nil {
		return nil, err
	}
	n, side := c.Depth, c.Side
	// Each generation's kept cells: the ancestors of the kept cells.
	levels := make([]bits, n+1)
	for g := range n + 1 {
		levels[g] = newBits(pow(3, g))
	}
	for _, p := range c.Cells {
		x, y, z := int(p[0]), int(p[1]), int(p[2])
		for g := n; g >= 0; g-- {
			levels[g].set(x, y, z)
			x, y, z = x/3, y/3, z/3
		}
	}
	keep := levels[n]
	// exposed is the generation that removed the cell (x, y, z) of depth
	// n, 0 outside the cube.
	exposed := func(x, y, z int) int8 {
		if x < 0 || y < 0 || z < 0 || x >= side || y >= side || z >= side {
			return 0
		}
		for g := 1; g <= n; g++ {
			k := pow(3, n-g)
			if !levels[g].has(x/k, y/k, z/k) {
				return int8(g)
			}
		}
		panic("recursive: a kept cell has no exposed face here")
	}
	s := &Surface{
		V:       make([]int32, 0, 3*a.Vertices),
		T:       make([]int32, 0, 3*a.Triangles),
		Cell:    make([]uint32, 0, a.Triangles),
		Exposed: make([]int8, 0, a.Triangles),
	}
	w := side + 1
	planes := [2][]int32{make([]int32, w*w), make([]int32, w*w)}
	for i := range planes {
		for j := range planes[i] {
			planes[i][j] = -1
		}
	}
	// vertex indexes the lattice point (px, py, pz), px being x or x+1.
	var x int
	vertex := func(px, py, pz int) int32 {
		pl := planes[px-x]
		j := py*w + pz
		if pl[j] < 0 {
			pl[j] = int32(len(s.V) / 3)
			s.V = append(s.V, int32(px), int32(py), int32(pz))
		}
		return pl[j]
	}
	var idx [4]int32
	for x = 0; x < side; x++ {
		if x > 0 {
			planes[0], planes[1] = planes[1], planes[0]
			for j := range planes[1] {
				planes[1][j] = -1
			}
		}
		for y := range side {
			for z := range side {
				if !keep.has(x, y, z) {
					continue
				}
				cell := uint32(keep.at(x, y, z))
				for _, f := range faces {
					ox, oy, oz := x+f.d[0], y+f.d[1], z+f.d[2]
					if keep.has(ox, oy, oz) {
						continue
					}
					for k, o := range f.corners {
						idx[k] = vertex(x+int(o[0]), y+int(o[1]), z+int(o[2]))
					}
					e := exposed(ox, oy, oz)
					s.T = append(s.T, idx[0], idx[1], idx[2], idx[0], idx[2], idx[3])
					s.Cell = append(s.Cell, cell, cell)
					s.Exposed = append(s.Exposed, e, e)
				}
			}
		}
	}
	return s, nil
}
