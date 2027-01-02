package physical

import (
	"fmt"
	"math"
	"slices"
)

// Orientations of a surface solid on the bed.
const (
	// OrientStudy keeps the study's world frame, z up (the default).
	OrientStudy = "study"
	// OrientAuto turns the solid to the least overhang among a fixed set
	// of directions.
	OrientAuto = "auto"
)

// The kinds of base.
const (
	BaseDisk = "disk"
	BaseRing = "ring"
)

// SurfaceBase asks for bases under the solid: one under each place it
// touches the bed, an exact disk, or a ring (a disk with a round hole)
// where that place surrounds empty space, as a rim does. The solid sinks
// Sink mm into each base of Thickness mm, which reaches Margin mm past the
// contact on every side. Each base is a part of the one object, and the
// slicer joins the solid sunk into it.
type SurfaceBase struct {
	Kind      string  `json:"kind"`
	Thickness float64 `json:"thickness"`
	Sink      float64 `json:"sink"`
	Margin    float64 `json:"margin"`
}

// SurfaceBaseReport is one base: its kind as built, its center on the bed,
// its inner radius (0 for a disk) and outer radius, its volume, and the
// solid's vertices sunk into it.
type SurfaceBaseReport struct {
	Kind     string     `json:"kind"`
	Center   [2]float64 `json:"center"`
	Inner    float64    `json:"inner"`
	Outer    float64    `json:"outer"`
	Volume   float64    `json:"volume"`
	Contacts int        `json:"contacts"`
}

// SurfaceOrientation is the turn chosen: the direction in the study's
// frame that points down on the bed, and the overhang there, the area of
// faces facing down steeper than 45° from the horizontal, above the band
// that rests on the bed or sinks into a base.
type SurfaceOrientation struct {
	Kind     string     `json:"kind"`
	Down     [3]float64 `json:"down"`
	Overhang float64    `json:"overhang"`
	Share    float64    `json:"share"`
}

func (b *SurfaceBase) validate() error {
	if b.Kind != BaseDisk && b.Kind != BaseRing {
		return &FieldError{"base.kind", "A base is a disk or a ring."}
	}
	if !within(b.Thickness, 0.4, 20) {
		return &FieldError{"base.thickness", "Base thickness must be 0.4–20 mm."}
	}
	if !within(b.Sink, 0.1, b.Thickness) || b.Sink > 10 {
		return &FieldError{"base.sink", "The solid sinks 0.1–10 mm into the base, and no deeper than the base."}
	}
	if !within(b.Margin, 0, 50) {
		return &FieldError{"base.margin", "Base margin must be 0–50 mm."}
	}
	return nil
}

// restBand is how far above the bed, in millimeters, a piece still rests on it.
const restBand = 0.4

// downs are the candidate directions that may point down: −z first, so a
// tie keeps the study's frame, then ±x, ±y, +z and 252 more spread evenly
// over the sphere (a Fibonacci lattice).
func downs() []vec3 {
	out := []vec3{{0, 0, -1}, {1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}}
	const n = 252
	golden := math.Pi * (3 - math.Sqrt(5))
	for i := range n {
		z := 1 - 2*(float64(i)+0.5)/n
		r := math.Sqrt(1 - z*z)
		s, c := math.Sincos(golden * float64(i))
		out = append(out, vec3{r * c, r * s, z})
	}
	return out
}

// overhang is the area of faces facing down within 45° of d, leaving out
// those within band of the lowest point along d.
func overhang(m *Mesh, d vec3, band float64) (area, total float64) {
	lowest := math.Inf(-1)
	for i := 0; i < len(m.V); i += 3 {
		lowest = math.Max(lowest, vec3{m.V[i], m.V[i+1], m.V[i+2]}.dot(d))
	}
	limit := math.Cos(math.Pi / 4)
	for t := 0; t < len(m.T); t += 3 {
		a, b, c := m.vertex(m.T[t]), m.vertex(m.T[t+1]), m.vertex(m.T[t+2])
		n := b.sub(a).cross(c.sub(a))
		l := n.norm()
		total += l / 2
		if l == 0 || n.dot(d)/l <= limit {
			continue
		}
		if lowest-a.add(b).add(c).mul(1.0/3).dot(d) <= band {
			continue
		}
		area += l / 2
	}
	return area, total
}

// rotationTo returns the rotation taking d to −z, the smallest one.
func rotationTo(d vec3) func(vec3) vec3 {
	down := vec3{0, 0, -1}
	axis := d.cross(down)
	s, c := axis.norm(), d.dot(down)
	if s < 1e-12 {
		if c > 0 {
			return func(p vec3) vec3 { return p }
		}
		return func(p vec3) vec3 { return vec3{p[0], -p[1], -p[2]} }
	}
	k := axis.mul(1 / s)
	// Rodrigues: p cos θ + (k × p) sin θ + k (k·p)(1 − cos θ).
	return func(p vec3) vec3 {
		return p.mul(c).add(k.cross(p).mul(s)).add(k.mul(k.dot(p) * (1 - c)))
	}
}

// height is the mesh's extent along d.
func (b *surfaceBuild) height(d vec3) float64 {
	lo, hi := math.Inf(1), math.Inf(-1)
	for i := 0; i < len(b.mesh.V); i += 3 {
		v := vec3{b.mesh.V[i], b.mesh.V[i+1], b.mesh.V[i+2]}.dot(d)
		lo, hi = math.Min(lo, v), math.Max(hi, v)
	}
	return hi - lo
}

// orient turns the mesh (and its markers) so that the chosen direction
// points down, before it is placed on the bed.
func (b *surfaceBuild) orient() {
	q, out := b.q, b.out
	band := restBand
	if q.Base != nil {
		band = math.Max(band, q.Base.Sink)
	}
	best := vec3{0, 0, -1}
	area, total := overhang(b.mesh, best, band)
	study := area
	// A ribbon's report compares the two poses whichever is chosen.
	if q.Orientation == OrientAuto || b.strip != nil {
		down, least := best, area
		for _, d := range downs()[1:] {
			if a, _ := overhang(b.mesh, d, band); a < least*0.99 {
				down, least = d, a
			}
		}
		if b.strip != nil {
			out.Ribbon.Poses = []RibbonPose{{OrientStudy, study, b.height(best)}, {OrientAuto, least, b.height(down)}}
		}
		if q.Orientation == OrientAuto {
			best, area = down, least
		}
	}
	out.Orientation = SurfaceOrientation{Kind: q.Orientation, Down: best, Overhang: area, Share: area / total}
	if out.Orientation.Kind == "" {
		out.Orientation.Kind = OrientStudy
	}
	// A note, never a failure: supports are the slicer's.
	note := CheckItem{ID: "overhang", Label: "Overhang", Evidence: Measured, Value: area, Status: StatusPass,
		Detail: "no face above the bed faces down past 45°"}
	if area > 0 {
		note.Status = StatusWarn
		note.Detail = fmt.Sprintf("%s mm², %s%% of the surface, faces down past 45°; the slicer's supports hold it", grouped(math.Round(area)), mm(100*area/total))
		note.Hint = hintIf(q.Orientation != OrientAuto, "Choose the least overhang, or let the slicer add supports.")
	}
	b.add(note)
	if best == (vec3{0, 0, -1}) {
		return
	}
	turn := rotationTo(best)
	for i := 0; i < len(b.mesh.V); i += 3 {
		p := turn(vec3{b.mesh.V[i], b.mesh.V[i+1], b.mesh.V[i+2]})
		b.mesh.V[i], b.mesh.V[i+1], b.mesh.V[i+2] = p[0], p[1], p[2]
	}
	for i := range b.markers {
		b.markers[i].At = turn(b.markers[i].At)
	}
}

// ringMesh is a ring of inner radius r and outer radius R from z = 0 to
// top about the z axis, both rims cut into equal chords with sagittas
// within a quarter of eps.
func ringMesh(r, R, top, eps float64) *Mesh {
	n := 360
	if eps/4 < R {
		n = max(n, int(math.Ceil(math.Pi/math.Acos(1-eps/4/R))))
	}
	m := &Mesh{}
	for k := range n {
		s, c := math.Sincos(2 * math.Pi * float64(k) / float64(n))
		m.V = append(m.V, R*c, R*s, 0, R*c, R*s, top, r*c, r*s, 0, r*c, r*s, top)
	}
	// Per step k: outer bottom, outer top, inner bottom, inner top.
	ob := func(k int) int32 { return int32(4 * (k % n)) }
	ot, ib, it := func(k int) int32 { return ob(k) + 1 }, func(k int) int32 { return ob(k) + 2 }, func(k int) int32 { return ob(k) + 3 }
	for k := range n {
		m.T = append(m.T,
			ob(k), ob(k+1), ot(k+1), ob(k), ot(k+1), ot(k), // outer wall, facing out
			ib(k), it(k+1), ib(k+1), ib(k), it(k), it(k+1), // inner wall, facing the hole
			ot(k), ot(k+1), it(k+1), ot(k), it(k+1), it(k), // top
			ob(k), ib(k+1), ob(k+1), ob(k), ib(k), ib(k+1)) // bottom
	}
	return m
}

// bases stands the placed surface solid on its bases.
func (b *surfaceBuild) bases() {
	base := *b.q.Base
	if b.q.Ribbon != nil && b.q.Ribbon.Holds {
		base, _ = holding(b.mesh, base, b.q.Tolerance)
	}
	reports, parts, lift, item := standOnBases(b.mesh, &base, b.q.Tolerance)
	for i := range b.markers {
		b.markers[i].At[2] += lift
	}
	b.out.Bases = reports
	b.out.Offset[2] += lift
	b.out.Lowest = lift
	b.parts = parts
	b.add(item)
}

// standOnBases finds where the placed solid m touches the bed, the
// vertices within the sink of its lowest point, groups them through the
// mesh's edges and by proximity (3 mm), and builds a base under each
// group, its rims within eps; then it lifts m by the base's thickness
// less the sink, to sink into them. It returns each base's report and
// mesh, the lift, and the required check that every base is closed and
// every vertex below their top stands over one.
func standOnBases(m *Mesh, base *SurfaceBase, eps float64) ([]SurfaceBaseReport, []*Mesh, float64, CheckItem) {
	reports := []SurfaceBaseReport{}
	var contact []int32
	for i := 0; i < len(m.V)/3; i++ {
		if m.V[3*i+2] <= base.Sink {
			contact = append(contact, int32(i))
		}
	}
	// Groups: vertices within 3 mm of each other, through a grid of 3 mm.
	const link = 3.0
	parent := make([]int, len(contact))
	for i := range parent {
		parent[i] = i
	}
	find := func(x int) int {
		for parent[x] != x {
			parent[x] = parent[parent[x]]
			x = parent[x]
		}
		return x
	}
	cells := map[[2]int64][]int{}
	cellOf := func(x, y float64) [2]int64 { return [2]int64{int64(math.Floor(x / link)), int64(math.Floor(y / link))} }
	for i, v := range contact {
		c := cellOf(m.V[3*v], m.V[3*v+1])
		cells[c] = append(cells[c], i)
	}
	for i, v := range contact {
		x, y := m.V[3*v], m.V[3*v+1]
		c := cellOf(x, y)
		for dx := int64(-1); dx <= 1; dx++ {
			for dy := int64(-1); dy <= 1; dy++ {
				for _, j := range cells[[2]int64{c[0] + dx, c[1] + dy}] {
					w := contact[j]
					if j > i && math.Hypot(m.V[3*w]-x, m.V[3*w+1]-y) <= link {
						if a, bb := find(i), find(j); a != bb {
							parent[max(a, bb)] = min(a, bb)
						}
					}
				}
			}
		}
	}
	// And through the mesh's own edges between contact vertices.
	index := make(map[int32]int, len(contact))
	for i, v := range contact {
		index[v] = i
	}
	for t := 0; t < len(m.T); t += 3 {
		for k := range 3 {
			a, aok := index[m.T[t+k]]
			c, cok := index[m.T[t+(k+1)%3]]
			if aok && cok {
				if x, y := find(a), find(c); x != y {
					parent[max(x, y)] = min(x, y)
				}
			}
		}
	}
	groups := map[int][]int32{}
	var roots []int
	for i, v := range contact {
		r := find(i)
		if groups[r] == nil {
			roots = append(roots, r)
		}
		groups[r] = append(groups[r], v)
	}
	slices.Sort(roots)
	lift := base.Thickness - base.Sink
	parts := []*Mesh{}
	for _, r := range roots {
		vs := groups[r]
		lo, hi := [2]float64{math.Inf(1), math.Inf(1)}, [2]float64{math.Inf(-1), math.Inf(-1)}
		for _, v := range vs {
			for k := range 2 {
				lo[k], hi[k] = math.Min(lo[k], m.V[3*int(v)+k]), math.Max(hi[k], m.V[3*int(v)+k])
			}
		}
		center := [2]float64{(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2}
		near, far := math.Inf(1), 0.0
		for _, v := range vs {
			d := math.Hypot(m.V[3*v]-center[0], m.V[3*v+1]-center[1])
			near, far = math.Min(near, d), math.Max(far, d)
		}
		rep := SurfaceBaseReport{Kind: BaseDisk, Center: center, Outer: far + base.Margin, Contacts: len(vs)}
		// A ring where the contact surrounds a hole wider than the margin
		// on each side, leaving no gap of more than a quarter turn around
		// its center; a disk otherwise.
		angles := make([]float64, 0, len(vs))
		for _, v := range vs {
			angles = append(angles, math.Atan2(m.V[3*v+1]-center[1], m.V[3*v]-center[0]))
		}
		slices.Sort(angles)
		gap := angles[0] + 2*math.Pi - angles[len(angles)-1]
		for i := 1; i < len(angles); i++ {
			gap = math.Max(gap, angles[i]-angles[i-1])
		}
		if base.Kind == BaseRing && near-base.Margin >= base.Margin && gap <= math.Pi/2 {
			rep.Kind, rep.Inner = BaseRing, near-base.Margin
		}
		var part *Mesh
		if rep.Kind == BaseRing {
			part = ringMesh(rep.Inner, rep.Outer, base.Thickness, eps)
		} else {
			part = diskMesh(rep.Outer, base.Thickness, eps)
		}
		for i := 0; i < len(part.V); i += 3 {
			part.V[i] += center[0]
			part.V[i+1] += center[1]
		}
		rep.Volume = Check(part, Limits{}).Volume
		reports = append(reports, rep)
		parts = append(parts, part)
	}
	for i := 2; i < len(m.V); i += 3 {
		m.V[i] += lift
	}
	// Each base must be a closed exact solid, and every vertex below the
	// bases' top must stand over one of them.
	closed := true
	for _, p := range parts {
		if !Check(p, Limits{PairTests: 1 << 20, Triangles: 1 << 20}).Valid() {
			closed = false
		}
	}
	over := true
	for i := 0; i < len(m.V); i += 3 {
		if m.V[i+2] >= base.Thickness {
			continue
		}
		inside := false
		for _, r := range reports {
			d := math.Hypot(m.V[i]-r.Center[0], m.V[i+1]-r.Center[1])
			if d <= r.Outer && d >= r.Inner {
				inside = true
				break
			}
		}
		over = over && inside
	}
	kinds := map[string]int{}
	for _, r := range reports {
		kinds[r.Kind]++
	}
	return reports, parts, lift, CheckItem{ID: "base", Label: "Bases", Required: true, Evidence: Exact, Status: pass(closed && over && len(parts) > 0), Value: float64(len(parts)),
		Detail: fmt.Sprintf("%d disk%s and %d ring%s, %s mm thick, the solid sunk %s mm into each; the slicer joins them",
			kinds[BaseDisk], map[bool]string{true: "s"}[kinds[BaseDisk] != 1], kinds[BaseRing], map[bool]string{true: "s"}[kinds[BaseRing] != 1], mm(base.Thickness), mm(base.Sink))}
}
