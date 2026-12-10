// Package recursive builds finite generations of two self-similar figures
// as explicit geometry, with every construction node's ancestry: the
// Sierpiński triangle's filled triangle regions, and the Koch snowflake's
// boundary segments. Generation n is exact finite geometry, never the
// infinite limit set. Each node keeps its parent and the map that made it,
// so its address, the sequence of maps from the seed, is recoverable and
// its geometry is that address's composite map applied to the seed.
//
// Definitions and checks: docs/mathematics.md, Recursive geometry.
package recursive

import (
	"math"

	"tangentgarden/engine"
)

// Version names the generator's definitions, for provenance.
const Version = "recursive/1"

// The families.
const (
	Sierpinski = "sierpinski"
	Koch       = "koch"
)

// Admission limits. They bound work and storage; they are not accuracy
// claims. A request is checked against them from its counts before any
// node is built.
const (
	// MinRatio and MaxRatio bound the Sierpiński maps' common ratio. At
	// 1/2 the three pieces meet at their corners; above it they would
	// overlap, so a point would no longer have one ancestry. The lower
	// bound is the figure's accepted design, not a failure.
	MinRatio = 0.25
	MaxRatio = 0.5
	// MaxBytes bounds a result's buffers: coordinates and the three
	// per-node index arrays, every ancestor included. Memory is what fails
	// past it: the result is held by the engine, copied into the reply and
	// kept by the page, and the next generations' (430 MB and 738 MB) are
	// more than a phone's tab can be expected to hold.
	MaxBytes = 256 << 20
	// MaxSierpinski and MaxKoch are the largest generations within
	// MaxBytes: 2,391,484 nodes (143 MB) and 4,194,303 nodes (185 MB). They
	// are its consequence, repeated for the page and links; the engine
	// checks MaxBytes itself.
	MaxSierpinski = 13
	MaxKoch       = 10
)

// Request asks for one finite generation. Ratio is the Sierpiński maps'
// common ratio; Koch takes none and ignores it.
type Request struct {
	Family     string  `json:"family"`
	Generation int     `json:"generation"`
	Ratio      float64 `json:"ratio"`
}

// Map is a similarity z ↦ az + b of the complex plane, each complex
// number as [re, im].
type Map struct {
	A [2]float64 `json:"a"`
	B [2]float64 `json:"b"`
}

// Result holds every node from the seed to the requested generation,
// breadth-first: generation k's nodes are Levels[k] up to Levels[k+1], and
// each parent's children are consecutive, in map order. Node i's points
// are Points[2·Arity·i …], (x, y) pairs: a triangle's three vertices
// counterclockwise, or a segment's start and end. Parent is −1 for a seed;
// Map is the index of the map that made the node from its parent, or for
// a seed its own index. The last generation's nodes are the primitives.
//
// Sierpiński: one seed, the triangle; Maps are fᵢ(z) = vᵢ + r(z − vᵢ),
// toward its vertices vᵢ. Koch: three seeds, the triangle's edges
// traversed counterclockwise; SeedMaps carry the unit segment [0, 1] onto
// each, and Maps are the four pieces of the unit segment, the bump to the
// right of travel, outward.
type Result struct {
	Version   string  `json:"version"`
	Family    string  `json:"family"`
	Depth     int     `json:"depth"`
	Ratio     float64 `json:"ratio,omitempty"`
	Arity     int     `json:"arity"`
	Branching int     `json:"branching"`
	Levels    []int   `json:"levels"`
	// The per-node arrays travel as typed views beside the JSON
	// (cmd/wasm/recursive.go).
	Points     []float64 `json:"-"`
	Parent     []int32   `json:"-"`
	Map        []int32   `json:"-"`
	Generation []int32   `json:"-"`
	Primitives int       `json:"primitives"`
	Nodes      int       `json:"nodes"`
	Bytes      int       `json:"bytes"`
	Maps       []Map     `json:"maps"`
	SeedMaps   []Map     `json:"seedMaps,omitempty"`
}

var s3 = math.Sqrt(3)

// The seed triangle: circumradius 1 about the origin, its top vertex at
// (0, 1), counterclockwise.
var seed = [3][2]float64{{0, 1}, {-s3 / 2, -0.5}, {s3 / 2, -0.5}}

type limits struct{ bytes int }

// Compute builds the request's generation within the package's ceiling.
func Compute(q Request) (Result, error) {
	return build(q, limits{MaxBytes})
}

// counts are a generation's pieces, nodes and buffer bytes, and whether
// they fit within the byte limit; they stop growing once past it, so no
// generation overflows them.
func counts(seeds, branch, arity, generation, limit int) (primitives, nodes, bytes int, fits bool) {
	per := 8*2*arity + 4*3
	primitives, nodes = seeds, seeds
	for k := 1; k <= generation; k++ {
		if nodes*per > limit {
			return primitives, nodes, nodes * per, false
		}
		primitives *= branch
		nodes += primitives
	}
	return primitives, nodes, nodes * per, nodes*per <= limit
}

func refuse(field, message string) error {
	return &engine.FieldError{Field: field, Message: message}
}

func build(q Request, l limits) (Result, error) {
	var seeds, branch, arity int
	var name string
	switch q.Family {
	case Sierpinski:
		seeds, branch, arity, name = 1, 3, 3, "The Sierpiński triangle"
	case Koch:
		seeds, branch, arity, name = 3, 4, 2, "The Koch snowflake"
	default:
		return Result{}, refuse("family", "family must be sierpinski or koch.")
	}
	// Growth, from the counts alone: nothing is allocated past the ceiling.
	// The message names the largest generation that fits.
	primitives, nodes, bytes, fits := counts(seeds, branch, arity, q.Generation, l.bytes)
	if q.Generation < 0 || !fits {
		largest := 0
		for {
			if _, _, _, ok := counts(seeds, branch, arity, largest+1, l.bytes); !ok {
				break
			}
			largest++
		}
		return Result{}, refuse("generation", name+"'s generation must be a whole number from 0 to "+itoa(largest)+", within the "+itoa(l.bytes>>20)+" MiB its pieces and their ancestors may take.")
	}
	if q.Family == Sierpinski && !(q.Ratio >= MinRatio && q.Ratio <= MaxRatio) {
		return Result{}, refuse("ratio", "ratio must be from 1/4 to 1/2.")
	}
	r := Result{
		Version: Version, Family: q.Family, Depth: q.Generation, Arity: arity, Branching: branch,
		Levels:     make([]int, q.Generation+2),
		Points:     make([]float64, 0, 2*arity*nodes),
		Parent:     make([]int32, 0, nodes),
		Map:        make([]int32, 0, nodes),
		Generation: make([]int32, 0, nodes),
		Primitives: primitives, Nodes: nodes, Bytes: bytes,
	}
	if q.Family == Sierpinski {
		r.Ratio = q.Ratio
		r.Points = append(r.Points, seed[0][0], seed[0][1], seed[1][0], seed[1][1], seed[2][0], seed[2][1])
		r.Parent, r.Map, r.Generation = append(r.Parent, -1), append(r.Map, 0), append(r.Generation, 0)
		for i := range 3 {
			c := 1 - q.Ratio
			r.Maps = append(r.Maps, Map{A: [2]float64{q.Ratio, 0}, B: [2]float64{c * seed[i][0], c * seed[i][1]}})
		}
	} else {
		for e := range 3 {
			p, n := seed[e], seed[(e+1)%3]
			r.Points = append(r.Points, p[0], p[1], n[0], n[1])
			r.Parent, r.Map, r.Generation = append(r.Parent, -1), append(r.Map, int32(e)), append(r.Generation, 0)
			r.SeedMaps = append(r.SeedMaps, Map{A: [2]float64{n[0] - p[0], n[1] - p[1]}, B: p})
		}
		// e^{−iπ/3}/3 and its conjugate: the bump's sides.
		c, s := 0.5/3, s3/2/3
		r.Maps = []Map{
			{A: [2]float64{1.0 / 3, 0}},
			{A: [2]float64{c, -s}, B: [2]float64{1.0 / 3, 0}},
			{A: [2]float64{c, s}, B: [2]float64{1.0/3 + c, -s}},
			{A: [2]float64{1.0 / 3, 0}, B: [2]float64{2.0 / 3, 0}},
		}
	}
	r.Levels[1] = seeds
	for g := 1; g <= q.Generation; g++ {
		for p := r.Levels[g-1]; p < r.Levels[g]; p++ {
			if q.Family == Sierpinski {
				sierpinskiChildren(&r, p, q.Ratio, int32(g))
			} else {
				kochChildren(&r, p, int32(g))
			}
		}
		r.Levels[g+1] = len(r.Parent)
	}
	return r, nil
}

// The parent's piece toward its own vertex i: the parent scaled by r
// about that vertex, which is fᵢ applied in the parent's frame, since the
// parent's composite map carries the seed's vertex vᵢ to it.
func sierpinskiChildren(r *Result, p int, ratio float64, g int32) {
	v := r.Points[6*p : 6*p+6]
	for i := range 3 {
		x, y := v[2*i], v[2*i+1]
		for j := range 3 {
			if j == i {
				r.Points = append(r.Points, x, y)
			} else {
				r.Points = append(r.Points, x+ratio*(v[2*j]-x), y+ratio*(v[2*j+1]-y))
			}
		}
		r.Parent, r.Map, r.Generation = append(r.Parent, int32(p)), append(r.Map, int32(i)), append(r.Generation, g)
	}
}

// The parent segment P→Q replaced by P→A→B→C→Q: A and C at its thirds, B
// the apex of an equilateral bump on A→C turned −60°, to the right of
// travel. Shared endpoints are the same values, so the polyline is
// continuous exactly.
func kochChildren(r *Result, p int, g int32) {
	s := r.Points[4*p : 4*p+4]
	px, py, qx, qy := s[0], s[1], s[2], s[3]
	dx, dy := (qx-px)/3, (qy-py)/3
	ax, ay := px+dx, py+dy
	cx, cy := px+2*dx, py+2*dy
	bx, by := ax+0.5*dx+s3/2*dy, ay-s3/2*dx+0.5*dy
	r.Points = append(r.Points, px, py, ax, ay, ax, ay, bx, by, bx, by, cx, cy, cx, cy, qx, qy)
	for j := range 4 {
		r.Parent, r.Map, r.Generation = append(r.Parent, int32(p)), append(r.Map, int32(j)), append(r.Generation, g)
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b [24]byte
	i := len(b)
	neg := n < 0
	if neg {
		n = -n
	}
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}
