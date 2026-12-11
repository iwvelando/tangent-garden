package quaternion

import (
	"fmt"
	"math"
	"sort"

	"tangentgarden/engine"
	"tangentgarden/engine/escape"
	"tangentgarden/engine3"
)

// Request asks for one three-dimensional slice of the filled Julia set of
// q² + c: the cube [−Window, Window]³ of the 3-plane NewPlane(Angles,
// Slice), sampled at (Cells + 1)³ grid points with at most Cap iterations
// each and Budget in all, and its shell at smooth escape count Level.
// Sections asks for that many parallel contours of the shell on grid
// planes z = constant, the middle one included when the count is odd.
type Request struct {
	C        Quat       `json:"c"`
	Angles   [6]float64 `json:"angles"`
	Slice    float64    `json:"slice"`
	Window   float64    `json:"window"`
	Cells    int        `json:"cells"`
	Cap      int        `json:"cap"`
	Level    float64    `json:"level"`
	Budget   int        `json:"budget"`
	Sections int        `json:"sections"`
	Solve    int        `json:"solve"`
	// Passage, when present, is a slice passage's progress p in [0, 1]:
	// the slice is then at h = E(2p − 1), with E the shell's Reach along
	// the normal, and Slice is ignored.
	Passage *float64 `json:"passage,omitempty"`
}

// The admitted ranges. The issue's provisional starting limits were 64
// cells, 256 iterations and 20,000,000 attempts; the research lifts them
// to measure what fails past them (see report_test.go). The rest are
// domains.
var (
	MaxCells      = 256
	MaxIterations = 2048
	MaxBudget     = 1_000_000_000
)

const (
	minCells    = 4
	maxC        = 4
	maxAngle    = 1e6
	maxSlice    = 8
	minWindow   = 0.01
	maxWindow   = 8
	maxSections = 25
	maxSolve    = 16
)

// solveTolerance ends a vertex's search when its bracket is narrower than
// this fraction of its grid edge.
const solveTolerance = 1e-6

// Clamp is how far above the shell's level N the escape count is kept,
// F = min(ν, N + Clamp): a vertex between an escape before N and a sample
// at the clamp lies where F would cross N if it rose linearly to N + Clamp
// there. The cap must exceed N + Clamp, so that a sample undecided at the
// cap is known to reach the clamp.
const Clamp = 2

// Validate refuses a request outside the admitted ranges, naming the field.
func (q Request) Validate() error {
	for k, x := range q.C {
		if !finite(x) {
			return fieldErr(fmt.Sprintf("c.%d", k), "c must be finite")
		}
	}
	if magnitude(q.C) > maxC {
		return fieldErr("c", "use |c| ≤ %d", maxC)
	}
	for k, a := range q.Angles {
		if !finite(a) || math.Abs(a) > maxAngle {
			return fieldErr(fmt.Sprintf("angles.%d", k), "angles must be finite and within ±1,000,000 radians")
		}
	}
	if !finite(q.Slice) || math.Abs(q.Slice) > maxSlice {
		return fieldErr("slice", "the slice offset must be within ±%d", maxSlice)
	}
	if !finite(q.Window) || q.Window < minWindow || q.Window > maxWindow {
		return fieldErr("window", "the window's half-width must be %v–%v", minWindow, maxWindow)
	}
	if q.Cells < minCells || q.Cells > MaxCells || q.Cells%2 != 0 {
		return fieldErr("cells", "use an even count of %d–%d cells along each side", minCells, MaxCells)
	}
	if q.Cap < Clamp+2 || q.Cap > MaxIterations {
		return fieldErr("cap", "use %d–%d iterations per sample", Clamp+2, MaxIterations)
	}
	if !finite(q.Level) || q.Level < 1 || q.Level > float64(q.Cap-Clamp-1) {
		return fieldErr("level", "the shell's escape count must be 1–%d, %d below the cap", q.Cap-Clamp-1, Clamp+1)
	}
	if q.Budget < 1 || q.Budget > MaxBudget {
		return fieldErr("budget", "use 1–%d attempts in all", MaxBudget)
	}
	if q.Sections < 0 || q.Sections > maxSections {
		return fieldErr("sections", "use 0–%d sections", maxSections)
	}
	if q.Solve < 0 || q.Solve > maxSolve {
		return fieldErr("solve", "use 0–%d solving steps per vertex", maxSolve)
	}
	return nil
}

// Count is the sample's smoothed escape count clamped at ceiling,
// F = min(ν, ceiling), from which the shell is meshed: ν is continuous
// across the set's complement and grows without bound toward the set (as
// −log₂ of its Green's function), so near the shell F changes by a few
// units per cell where Φ = 2^(−ν) would change by orders of magnitude.
//
// Interior samples are at the ceiling. A sample decided at iterate b
// without a smoothed escape (undecided at the cap, or a precision loss)
// bounds its own count: the computed orbit stayed within R + e of the
// origin with e ≤ ⅛ through iterate b − 1, so the exact one stayed within
// R + ¼ < 1,024 there and beyond the next step, and ν ≥ b − 1. So does an
// escape the cap stopped before smoothing, with b = cap. Where the bound
// reaches the ceiling, F is exactly the ceiling; otherwise, and for
// pending samples, of which nothing is known, F is undefined (NaN) and the
// shell is left open beside it.
func (s Sample) Count(ceiling float64, cap int) float64 {
	b := float64(s.Iterate) - 1
	switch s.Class {
	case escape.Escaped:
		if !math.IsNaN(s.Smooth) {
			return math.Min(s.Smooth, ceiling)
		}
		b = float64(cap) - 1
	case escape.Interior:
		return ceiling
	case escape.Undecided, escape.Precision:
	default:
		return math.NaN()
	}
	if b >= ceiling {
		return ceiling
	}
	return math.NaN()
}

// Counts tallies the samples by class, and the attempts spent.
type Counts struct {
	Escaped   int   `json:"escaped"`
	Interior  int   `json:"interior"`
	Undecided int   `json:"undecided"`
	Precision int   `json:"precision"`
	Pending   int   `json:"pending"`
	Attempts  int64 `json:"attempts"`
	// Within counts the escaped samples inside the shell: certified
	// outside the set, but at a smoothed count N or more.
	Within int `json:"within"`
	// Solving counts the attempts spent placing vertices on the
	// equipotential and taking their normals, apart from the grid's, from
	// the same budget; Unsolved counts the vertices placed by the samples'
	// interpolant, with their normals, once it ran out.
	Solving  int64 `json:"solving"`
	Unsolved int   `json:"unsolved"`
}

// Slice is a computed slice: its plane, its samples' classes and field,
// and the shell's mesh in the 3D notebook's implicit-surface form, its
// sections drawn on grid planes.
type Slice struct {
	Version  string                  `json:"version"`
	Request  Request                 `json:"request"`
	Plane    Plane                   `json:"plane"`
	Radius   float64                 `json:"radius"`
	Trap     *Trap                   `json:"trap"`
	Setup    int                     `json:"setup"`
	Counts   Counts                  `json:"counts"`
	Stopped  bool                    `json:"stopped"`
	Spacing  float64                 `json:"spacing"`
	Shell    *engine3.ImplicitResult `json:"shell"`
	Classes  []int32                 `json:"-"`
	Values   []float64               `json:"-"`
	Vertices int                     `json:"vertices"`
	exact    func(p int) float64
	// A passage frame's extent (Reach), whose slice offset is
	// Request.Slice.
	Extent *Extent `json:"extent,omitempty"`
}

// deferOutside lets the grid leave unsmoothed the samples it can tell
// lie outside the shell (sampleSlice); tests turn it off to compare.
var deferOutside = true

// Value is grid point p's value g = N − F, as Values holds it, but exact
// for a sample Values still holds at +∞, which this finds.
func (s *Slice) Value(p int) float64 {
	if s.exact == nil {
		return s.Values[p]
	}
	return s.exact(p)
}

// Compute samples the slice and extracts its shell.
func Compute(q Request) (*Slice, error) {
	if err := q.Validate(); err != nil {
		return nil, err
	}
	var extent *Extent
	if q.Passage != nil {
		p := *q.Passage
		if !(p >= 0 && p <= 1) {
			return nil, fmt.Errorf("a passage's progress must be 0–1")
		}
		x, err := Reach(q.C, q.Angles, q.Level, q.Budget)
		if err != nil {
			return nil, err
		}
		q.Slice, extent = x.Reach*(2*p-1), &x
	}
	plane, err := NewPlane(q.Angles, q.Slice)
	if err != nil {
		return nil, fieldErr("angles", "%v", err)
	}
	s := sampleSlice(q, plane, NewEvaluator(q.C, q.Cap))
	s.Extent = extent
	return s, nil
}

// sampleSlice samples the request's grid over plane with e, and extracts
// its shell.
func sampleSlice(q Request, plane Plane, e *Evaluator) *Slice {
	n := q.Cells
	s := &Slice{Version: Version, Request: q, Plane: plane, Radius: e.Radius(), Trap: e.Trap(), Setup: e.Setup(), Spacing: 2 * q.Window / float64(n)}
	m := &mesher{n: n, window: q.Window}
	// An escaped sample whose orbit passes 1,024 before iterate N is
	// outside the shell; its exact value, g = +∞ until then, is found
	// when a crossed edge or a fallback normal reads it, by the same
	// orbit from the same start, which the grid's attempts already paid
	// for. The shell is the same bit for bit.
	below := 0.0
	if deferOutside {
		below = q.Level
	}
	m.exact = func(p int) float64 {
		c := m.node(p)
		smp := e.Sample(plane.At(m.coord(c[0]), m.coord(c[1]), m.coord(c[2])), q.Cap)
		return q.Level - smp.Count(q.Level+Clamp, q.Cap)
	}
	points := (n + 1) * (n + 1) * (n + 1)
	m.values = make([]float64, points)
	s.Classes = make([]int32, points)
	remaining := int64(q.Budget)
	for k := 0; k <= n; k++ {
		for j := 0; j <= n; j++ {
			for i := 0; i <= n; i++ {
				p := m.index(i, j, k)
				x, y, z := m.coord(i), m.coord(j), m.coord(k)
				var sample Sample
				if remaining <= 0 {
					sample = Sample{Class: escape.Pending, Smooth: math.NaN()}
				} else {
					sample = e.sample(plane.At(x, y, z), int(min(remaining, int64(q.Cap))), below)
				}
				remaining -= int64(sample.Attempts)
				s.Counts.Attempts += int64(sample.Attempts)
				s.Classes[p] = int32(sample.Class)
				// g = N − F: at or above 0 outside the shell.
				m.values[p] = q.Level - sample.Count(q.Level+Clamp, q.Cap)
				switch sample.Class {
				case escape.Escaped:
					s.Counts.Escaped++
					if !(sample.Smooth < q.Level) {
						s.Counts.Within++
					}
				case escape.Interior:
					s.Counts.Interior++
				case escape.Undecided:
					s.Counts.Undecided++
				case escape.Precision:
					s.Counts.Precision++
				default:
					s.Counts.Pending++
				}
			}
		}
	}
	s.Stopped = s.Counts.Pending > 0
	s.Values = m.values
	s.exact = m.val
	if q.Solve > 0 {
		ceiling := q.Level + Clamp
		limit := int(math.Ceil(ceiling)) + 1
		m.solve = func(a, b [3]float64, ga, gb float64) float64 {
			return illinois(func(t float64) float64 {
				c, spent := e.count(plane.At(a[0]+t*(b[0]-a[0]), a[1]+t*(b[1]-a[1]), a[2]+t*(b[2]-a[2])), ceiling)
				s.Counts.Solving += int64(spent)
				remaining -= int64(spent)
				return q.Level - c
			}, ga, gb, q.Solve, solveTolerance)
		}
		m.normal = func(p [3]float64) ([3]float64, bool) {
			g, spent, ok := e.gradient(plane.At(p[0], p[1], p[2]), plane.Frame, limit)
			s.Counts.Solving += int64(spent)
			remaining -= int64(spent)
			// Outward is toward smaller ν.
			return [3]float64{-g[0], -g[1], -g[2]}, ok
		}
	}
	m.left = func() bool { return remaining > 0 }
	s.Shell = m.extract(q.Sections)
	s.Vertices = len(s.Shell.Positions) / 3
	s.Counts.Unsolved = m.unsolved
	return s
}

// mesher marches the Kuhn tetrahedra of the grid over g = N − F,
// with the 3D notebook's conventions (engine3/implicit.go): six
// tetrahedra per cube, the paths from its lowest corner to its highest; a
// grid point is above the level when g ≥ 0; a tetrahedron with one or
// three corners above holds a triangle, with two a quadrilateral split in
// two; a cube touching an undefined sample is left out. A vertex lies on
// its grid edge where the linear interpolant of F crosses N,
// t = g_a/(g_a − g_b), so the shell is exactly the level set of the
// piecewise-linear interpolant of the samples over the tetrahedra; a
// crossing at a grid point is one vertex. Normals interpolate ∇g, by
// central differences of the samples, which points out of the shell.
type mesher struct {
	n      int
	window float64
	level  float64
	// solve, when set, places a vertex on the field itself between grid
	// points a and b (values ga ≥ 0 > gb), as the fraction of the way from
	// a; normal gives the field's exact outward normal at a point, or
	// false where it has none.
	solve  func(a, b [3]float64, ga, gb float64) float64
	normal func(p [3]float64) ([3]float64, bool)
	// exact is the value of a grid point held at +∞ (sampleSlice).
	exact func(p int) float64
	// left reports whether attempts remain for solving; unsolved counts
	// the vertices placed without, once they ran out.
	left      func() bool
	unsolved  int
	values    []float64
	vertices  map[int]int32
	positions []float64
	normals   []float64
	triangles []int32
}

// val is grid point p's value g = N − F, found exactly if it was held at
// +∞, which no computed value is: an escaped sample outside the shell
// whose smoothed count nothing had read.
func (m *mesher) val(p int) float64 {
	v := m.values[p]
	if math.IsInf(v, 1) && m.exact != nil {
		v = m.exact(p)
		m.values[p] = v
	}
	return v
}

// coord is grid coordinate i, Window·(2i − n)/n: exactly 0 at the middle
// and exactly opposite at i and n − i.
func (m *mesher) coord(i int) float64 { return m.window * float64(2*i-m.n) / float64(m.n) }

func (m *mesher) index(i, j, k int) int { return i + (m.n+1)*(j+(m.n+1)*k) }

func (m *mesher) node(p int) [3]int {
	row := m.n + 1
	return [3]int{p % row, p / row % row, p / (row * row)}
}

func (m *mesher) at(p int) [3]float64 {
	c := m.node(p)
	return [3]float64{m.coord(c[0]), m.coord(c[1]), m.coord(c[2])}
}

// corner is the grid point at corner bits (x + 2y + 4z) of the cube whose
// lowest corner is p.
func (m *mesher) corner(p, bits int) int {
	return p + bits&1 + (m.n+1)*(bits>>1&1) + (m.n+1)*(m.n+1)*(bits>>2&1)
}

var kuhn = [6][4]int{{0, 1, 3, 7}, {0, 1, 5, 7}, {0, 2, 3, 7}, {0, 2, 6, 7}, {0, 4, 5, 7}, {0, 4, 6, 7}}

// gradient is ∇Φ at grid point p by central differences of the samples
// (one-sided at the box), or NaN where a neighbor is undefined.
func (m *mesher) gradient(p int) [3]float64 {
	c := m.node(p)
	h := 2 * m.window / float64(m.n)
	var g [3]float64
	for a := range 3 {
		lo, hi := c, c
		if c[a] > 0 {
			lo[a]--
		}
		if c[a] < m.n {
			hi[a]++
		}
		g[a] = (m.val(m.index(hi[0], hi[1], hi[2])) - m.val(m.index(lo[0], lo[1], lo[2]))) / (float64(hi[a]-lo[a]) * h)
	}
	return g
}

// vertex is the shell's vertex on the grid edge from a (above) to b
// (below), made once: keyed by the edge, or by a itself where it lies
// exactly on the level.
func (m *mesher) vertex(a, b int) int32 {
	ga, gb := m.val(a)-m.level, m.val(b)-m.level
	lo, hi := min(a, b), max(a, b)
	key := 2*(len(m.values)*lo+hi) + 1
	if ga == 0 {
		key = 2 * a
	}
	if v, ok := m.vertices[key]; ok {
		return v
	}
	pa, pb := m.at(a), m.at(b)
	// A vertex is placed on the field while attempts remain as it begins;
	// past them, where the samples' interpolant crosses, with their normal.
	solving := m.solve != nil && m.left()
	if m.solve != nil && !solving {
		m.unsolved++
	}
	t := 0.0
	if ga != 0 {
		t = ga / (ga - gb)
		if solving {
			t = m.solve(pa, pb, ga, gb)
		}
	}
	v := int32(len(m.positions) / 3)
	var p [3]float64
	for k := range 3 {
		p[k] = pa[k] + t*(pb[k]-pa[k])
	}
	m.positions = append(m.positions, p[:]...)
	var nv [3]float64
	ok := false
	if solving {
		nv, ok = m.normal(p)
	}
	if !ok {
		na, nb := m.gradient(a), m.gradient(b)
		for k := range 3 {
			nv[k] = na[k] + t*(nb[k]-na[k])
		}
	}
	l := math.Sqrt(nv[0]*nv[0] + nv[1]*nv[1] + nv[2]*nv[2])
	for k := range 3 {
		if l > 0 && finite(l) {
			nv[k] /= l
		} else {
			nv[k] = 0
		}
	}
	m.normals = append(m.normals, nv[:]...)
	m.vertices[key] = v
	return v
}

// illinois finds g = 0 on [0, 1] from g(0) = ga ≥ 0 > g(1) = gb by the
// Illinois form of false position, which halves the value kept at an end
// replaced from the same side twice, so one end cannot stall it. It stops
// after steps evaluations, when an estimate moves by less than tol, or at
// an exact root, and returns the last estimate. An undefined value ends
// the search with the estimate before it.
func illinois(g func(float64) float64, ga, gb float64, steps int, tol float64) float64 {
	lo, hi, glo, ghi := 0.0, 1.0, ga, gb
	side := 0
	t := lo + (hi-lo)*glo/(glo-ghi)
	for k := 0; k < steps; k++ {
		gt := g(t)
		if math.IsNaN(gt) || gt == 0 {
			return t
		}
		if gt > 0 {
			lo, glo = t, gt
			if side > 0 {
				ghi /= 2
			}
			side = 1
		} else {
			hi, ghi = t, gt
			if side < 0 {
				glo /= 2
			}
			side = -1
		}
		next := lo + (hi-lo)*glo/(glo-ghi)
		if math.Abs(next-t) < tol {
			return next
		}
		t = next
	}
	return t
}

// marchTet adds the triangles of one tetrahedron, wound counterclockwise
// seen from larger Φ.
func (m *mesher) marchTet(corners [4]int) {
	// Fixed arrays, not slices or a closure: a frame marches six
	// tetrahedra a cube, and in WebAssembly each allocation costs more
	// than the arithmetic around it.
	var above, below [4]int
	na, nb := 0, 0
	for _, p := range corners {
		if m.values[p]-m.level >= 0 {
			above[na] = p
			na++
		} else {
			below[nb] = p
			nb++
		}
	}
	var polygon [4]int32
	sides := 3
	switch na {
	case 1:
		polygon = [4]int32{m.vertex(above[0], below[0]), m.vertex(above[0], below[1]), m.vertex(above[0], below[2])}
	case 3:
		polygon = [4]int32{m.vertex(above[0], below[0]), m.vertex(above[1], below[0]), m.vertex(above[2], below[0])}
	case 2:
		polygon = [4]int32{m.vertex(above[0], below[0]), m.vertex(above[0], below[1]), m.vertex(above[1], below[1]), m.vertex(above[1], below[0])}
		sides = 4
	default:
		return
	}
	// Toward larger Φ: from the below corners' centroid to the above ones'.
	var toward [3]float64
	for _, p := range above[:na] {
		x := m.at(p)
		for k := range 3 {
			toward[k] += x[k] / float64(na)
		}
	}
	for _, p := range below[:nb] {
		x := m.at(p)
		for k := range 3 {
			toward[k] -= x[k] / float64(nb)
		}
	}
	m.emit(polygon[0], polygon[1], polygon[2], toward)
	if sides == 4 {
		m.emit(polygon[0], polygon[2], polygon[3], toward)
	}
}

// emit adds the triangle abc, wound so its normal points toward.
func (m *mesher) emit(a, b, c int32, toward [3]float64) {
	if a == b || b == c || a == c {
		return
	}
	pa, pb, pc := m.pos(a), m.pos(b), m.pos(c)
	e, f := sub(pb, pa), sub(pc, pa)
	nrm := [3]float64{e[1]*f[2] - e[2]*f[1], e[2]*f[0] - e[0]*f[2], e[0]*f[1] - e[1]*f[0]}
	if nrm[0]*toward[0]+nrm[1]*toward[1]+nrm[2]*toward[2] < 0 {
		b, c = c, b
	}
	m.triangles = append(m.triangles, a, b, c)
}

func (m *mesher) pos(v int32) [3]float64 {
	return [3]float64{m.positions[3*v], m.positions[3*v+1], m.positions[3*v+2]}
}

func sub(a, b [3]float64) [3]float64 { return [3]float64{a[0] - b[0], a[1] - b[1], a[2] - b[2]} }

// extract meshes the shell, reads its topology and traces its sections.
func (m *mesher) extract(sections int) *engine3.ImplicitResult {
	m.vertices = map[int]int32{}
	m.positions, m.normals, m.triangles = []float64{}, []float64{}, []int32{}
	nonfinite := 0
	for _, v := range m.values {
		if math.IsNaN(v) {
			nonfinite++
		}
	}
	n := m.n
	for k := 0; k < n; k++ {
		for j := 0; j < n; j++ {
			for i := 0; i < n; i++ {
				p := m.index(i, j, k)
				defined, above := true, 0
				for c := range 8 {
					v := m.values[m.corner(p, c)]
					defined = defined && !math.IsNaN(v)
					if v-m.level >= 0 {
						above++
					}
				}
				// A cube whose corners all lie on one side holds no
				// triangle: none of its tetrahedra is crossed.
				if !defined || above == 0 || above == 8 {
					continue
				}
				for _, tet := range kuhn {
					m.marchTet([4]int{m.corner(p, tet[0]), m.corner(p, tet[1]), m.corner(p, tet[2]), m.corner(p, tet[3])})
				}
			}
		}
	}
	w := m.window
	out := &engine3.ImplicitResult{
		Box:       engine3.Box{XMin: -w, XMax: w, YMin: -w, YMax: w, ZMin: -w, ZMax: w},
		Grid:      [3]int{n, n, n},
		Positions: m.positions, Normals: m.normals, Triangles: m.triangles,
		Cut: []int32{}, Open: []int32{}, Crossings: []int32{}, Twins: []int32{}, OnCrossing: []int32{},
		Components: []engine3.ImplicitComponent{}, Sections: []engine3.ImplicitSection{}, Marks: []engine3.Vec3{},
		Nonfinite: nonfinite,
	}
	m.topology(out)
	for _, k := range sectionPlanes(n, sections) {
		out.Sections = append(out.Sections, m.section(k))
	}
	return out
}

// sectionPlanes are the grid planes of count sections spread through the
// cube's interior, k = round(n(s + 1)/(count + 1)): the middle plane is
// among them when count is odd.
func sectionPlanes(n, count int) []int {
	ks := []int{}
	for s := range count {
		ks = append(ks, int(math.Round(float64(n*(s+1))/float64(count+1))))
	}
	return ks
}

// topology groups triangles into pieces through shared vertices, reads
// each piece's Euler characteristic and closure, and lists boundary edges:
// cut where both ends lie on one face of the box (display clipping), open
// otherwise (beside cubes left out). Every triangle is wound toward larger
// Φ, so every piece is orientable.
func (m *mesher) topology(out *engine3.ImplicitResult) {
	t := m.triangles
	parent := make([]int32, len(m.positions)/3)
	for i := range parent {
		parent[i] = int32(i)
	}
	var find func(int32) int32
	find = func(v int32) int32 {
		for parent[v] != v {
			parent[v] = parent[parent[v]]
			v = parent[v]
		}
		return v
	}
	type edge struct{ a, b int32 }
	count := map[edge]int{}
	for f := 0; f < len(t); f += 3 {
		for e := range 3 {
			a, b := t[f+e], t[f+(e+1)%3]
			if ra, rb := find(a), find(b); ra != rb {
				parent[ra] = rb
			}
			count[edge{min(a, b), max(a, b)}]++
		}
	}
	type piece struct{ vertices, edges, faces, boundary int }
	pieces := map[int32]*piece{}
	get := func(v int32) *piece {
		r := find(v)
		if pieces[r] == nil {
			pieces[r] = &piece{}
		}
		return pieces[r]
	}
	seen := make([]bool, len(parent))
	for f := 0; f < len(t); f += 3 {
		get(t[f]).faces++
		for e := range 3 {
			if v := t[f+e]; !seen[v] {
				seen[v] = true
				get(v).vertices++
			}
		}
	}
	edges := make([]edge, 0, len(count))
	for e := range count {
		edges = append(edges, e)
	}
	sort.Slice(edges, func(i, j int) bool {
		return edges[i].a < edges[j].a || edges[i].a == edges[j].a && edges[i].b < edges[j].b
	})
	for _, e := range edges {
		p := get(e.a)
		p.edges++
		if count[e] == 1 {
			p.boundary++
			pa, pb := m.pos(e.a), m.pos(e.b)
			face := false
			for k := range 3 {
				face = face || math.Abs(pa[k]) == m.window && pa[k] == pb[k]
			}
			if face {
				out.Cut = append(out.Cut, e.a, e.b)
			} else {
				out.Open = append(out.Open, e.a, e.b)
			}
		}
	}
	roots := make([]int32, 0, len(pieces))
	for r := range pieces {
		roots = append(roots, r)
	}
	sort.Slice(roots, func(i, j int) bool { return roots[i] < roots[j] })
	for _, r := range roots {
		p := pieces[r]
		out.Components = append(out.Components, engine3.ImplicitComponent{Triangles: p.faces, Euler: p.vertices - p.edges + p.faces, Closed: p.boundary == 0, Orientable: true})
	}
}

// section traces the shell on grid plane k: marching triangles over the
// plane's squares, each split along its diagonal from (i, j) to
// (i + 1, j + 1), which is how the Kuhn tetrahedra cut the cubes' faces.
// So its points are the shell's own vertices on that plane, and the
// section is exactly the shell's intersection with it. Curves run with
// larger Φ on their left, seen from +z.
func (m *mesher) section(k int) engine3.ImplicitSection {
	z, w := m.coord(k), m.window
	out := engine3.ImplicitSection{Offset: z, Paths: []engine3.SectionPath{},
		Polygon: []engine3.Vec3{{X: -w, Y: -w, Z: z}, {X: w, Y: -w, Z: z}, {X: w, Y: w, Z: z}, {X: -w, Y: w, Z: z}}}
	next := map[int]int{}
	point := map[int][3]float64{}
	// A segment's end is the shell's own vertex on that grid edge.
	key := func(a, b int) (int, [3]float64) {
		if m.values[b]-m.level >= 0 {
			a, b = b, a
		}
		v := m.vertex(a, b)
		return int(v), m.pos(v)
	}
	n := m.n
	for j := 0; j < n; j++ {
		for i := 0; i < n; i++ {
			c := [4]int{m.index(i, j, k), m.index(i+1, j, k), m.index(i, j+1, k), m.index(i+1, j+1, k)}
			defined := true
			for _, p := range c {
				defined = defined && !math.IsNaN(m.values[p])
			}
			if !defined {
				continue
			}
			for _, tri := range [2][3]int{{c[0], c[1], c[3]}, {c[0], c[3], c[2]}} {
				var corners [3]int
				na, nb := 0, 0
				for _, p := range tri {
					if m.values[p]-m.level >= 0 {
						corners[na] = p
						na++
					} else {
						nb++
						corners[3-nb] = p
					}
				}
				// The above corners in order, then the below ones in order.
				above, below := corners[:na], corners[na:]
				if nb == 2 {
					below[0], below[1] = below[1], below[0]
				}
				if na == 0 || nb == 0 {
					continue
				}
				var ka, kb int
				var pa, pb [3]float64
				if len(above) == 1 {
					ka, pa = key(above[0], below[0])
					kb, pb = key(above[0], below[1])
				} else {
					ka, pa = key(above[0], below[0])
					kb, pb = key(above[1], below[0])
				}
				if ka == kb {
					continue
				}
				// Larger Φ on the left: the segment's direction d and the
				// direction toward the above corners satisfy d × toward > 0.
				var toward [2]float64
				for _, p := range above {
					x := m.at(p)
					toward[0] += x[0] / float64(len(above))
					toward[1] += x[1] / float64(len(above))
				}
				for _, p := range below {
					x := m.at(p)
					toward[0] -= x[0] / float64(len(below))
					toward[1] -= x[1] / float64(len(below))
				}
				d := [2]float64{pb[0] - pa[0], pb[1] - pa[1]}
				if d[0]*toward[1]-d[1]*toward[0] < 0 {
					ka, kb, pa, pb = kb, ka, pb, pa
				}
				next[ka] = kb
				point[ka], point[kb] = pa, pb
			}
		}
	}
	// Chain the segments: open chains from their starts, then loops.
	into := map[int]bool{}
	for _, b := range next {
		into[b] = true
	}
	starts := []int{}
	for a := range next {
		if !into[a] {
			starts = append(starts, a)
		}
	}
	sort.Ints(starts)
	used := map[int]bool{}
	walk := func(a int, closed bool) {
		path := engine3.SectionPath{Closed: closed}
		for x := a; ; {
			p := point[x]
			path.Points = append(path.Points, engine3.Vec3{X: p[0], Y: p[1], Z: p[2]})
			used[x] = true
			y, ok := next[x]
			if !ok {
				break
			}
			if y == a {
				break
			}
			if used[y] {
				p := point[y]
				path.Points = append(path.Points, engine3.Vec3{X: p[0], Y: p[1], Z: p[2]})
				break
			}
			x = y
		}
		out.Paths = append(out.Paths, path)
	}
	for _, a := range starts {
		walk(a, false)
	}
	rest := []int{}
	for a := range next {
		if !used[a] {
			rest = append(rest, a)
		}
	}
	sort.Ints(rest)
	for _, a := range rest {
		if !used[a] {
			walk(a, true)
		}
	}
	return out
}

func fieldErr(field, format string, args ...any) error {
	return &engine.FieldError{Field: field, Message: fmt.Sprintf(format, args...)}
}
