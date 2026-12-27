package physical

// A lace whose heights are read from the hyperbolic plane (#779): raised by
// distance from a point, by the generation each tile was reflected in, or
// tile about tile where the tiling allows it.
//
// Each reading is a value from 0 to 1 in the disk itself, before any
// millimeter enters (laceRise), so that a shell can carry the same one (#780).
// By distance it belongs to a point: two tiles' shared side, a tile the rim
// clips and the frame all have a height wherever they lie, and the top is one
// smooth surface. By tile it belongs to a line: a motif's is its tile's, a
// side's the earlier of its two tiles', and the frame, which is no tile's,
// stands low. Lines then stand level, whole printer layers apart, as a
// packing's circles do (births.go): the higher shows over its whole width.
//
// The footprint is the uniform disk's in either case. Docs:
// docs/mathematics.md, Graded lace.

import (
	"fmt"
	"maps"
	"math"
	"math/cmplx"
	"slices"

	"tangentgarden/engine"
)

// The readings.
const (
	GradeDistance   = "distance"
	GradeGeneration = "generation"
	GradeNeighbors  = "neighbors"
	// FromDisk measures distance from the disk's own center.
	FromDisk = "disk"
)

// gradeChord is a smooth top's chord budget in millimeters, as BowlChord is a
// bowl's: a tenth of a 0.2 mm layer.
const gradeChord = 0.02

// Grade asks for a lace disk whose heights differ.
//
//   - By is the reading. Order is OrderUp, the reference or the first tile low,
//     or OrderDown, it high.
//   - By distance, High is the rise at full height, in millimeters above the
//     floor, the design's relief being the low one; Full the hyperbolic
//     distance it is reached at, 0 for where the lace ends, farthest from the
//     reference; and From the reference: the first tile's center, wherever the
//     isometry takes it, or FromDisk.
//   - By tile, Layers is how many of the printer's ordinary layers one height
//     stands past the last.
type Grade struct {
	By     string  `json:"by"`
	Order  string  `json:"order"`
	High   float64 `json:"high,omitempty"`
	Full   float64 `json:"full,omitempty"`
	From   string  `json:"from,omitempty"`
	Layers int     `json:"layers,omitempty"`
}

// GradeReport is what a grade did, in millimeters: the lowest and highest
// tops, and the frame's, or where a frame would stand. At is the point
// distances are measured from, or the first tile's center.
//
// By distance, Full is the distance full height is reached at, Edge the least
// and greatest distance around the lace's edge, and Chord the most a flat
// triangle strays from the surface. By tile, Landings are the heights that
// stand, lowest first; Generations lists every generation of the patch, and
// Neighbors counts the tiles low and high.
type GradeReport struct {
	By          string           `json:"by"`
	Order       string           `json:"order"`
	Low         float64          `json:"low"`
	High        float64          `json:"high"`
	Frame       float64          `json:"frame"`
	FrameTo     float64          `json:"frameTo"`
	From        string           `json:"from,omitempty"`
	At          [2]float64       `json:"at"`
	Full        float64          `json:"full,omitempty"`
	Edge        *[2]float64      `json:"edge,omitempty"`
	Chord       float64          `json:"chord,omitempty"`
	Generations []LaceGeneration `json:"generations,omitempty"`
	Neighbors   *[2]int          `json:"neighbors,omitempty"`
	Landings    []ClimbLanding   `json:"landings,omitempty"`
	// LoweredAt marks the raised slivers too thin to print that removal
	// lowered to what they lean on, x and y in turn.
	LoweredAt []float64 `json:"loweredAt,omitempty"`

	steps *ClimbReport // by tile, the climb it was built as
}

// LaceGeneration is one generation's tiles that print, those left out or cut to
// scraps by the rim, and the top the first stand at, 0 where none prints.
type LaceGeneration struct {
	Generation int     `json:"generation"`
	Tiles      int     `json:"tiles"`
	Left       int     `json:"left"`
	Top        float64 `json:"top"`
}

// numbers in words, for the tiles about a corner.
var tilesAbout = map[int]string{3: "three", 5: "five", 7: "seven"}

func (g *Grade) validate(q *LaceSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	switch g.By {
	case GradeDistance, GradeGeneration, GradeNeighbors:
	default:
		return bad("grade.by", "Choose heights by distance, by generation or by neighbor.")
	}
	switch {
	case q.Design.Treatment == Recessed:
		return bad("design.treatment", "Grooves keep one depth: choose raised lines to rise.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "Lines of different heights print face up.")
	case g.Order != OrderUp && g.Order != OrderDown:
		return bad("grade.order", "Choose which end stands low.")
	}
	if g.By == GradeDistance {
		switch {
		case !(g.High > 0) || g.High > maxClimbHigh:
			return bad("grade.high", fmt.Sprintf("The high rise must be above 0 and at most %s mm.", grouped(maxClimbHigh)))
		case g.High <= q.Design.Relief:
			return bad("grade.high", "The high rise must be above the low rise.")
		case g.Full != 0 && !(g.Full > 0 && !math.IsInf(g.Full, 1)):
			return bad("grade.full", "The distance of full height must be above 0, or automatic.")
		case g.From != "" && g.From != FromDisk:
			return bad("grade.from", "Measure from the first tile's center or the disk's.")
		}
		return nil
	}
	if g.Layers < 1 {
		return bad("grade.layers", "Layers per step is a whole number, 1 or more.")
	}
	if g.By == GradeNeighbors && q.Lines == LinesSides {
		return bad("lines", "Every side lies between a low tile and a high one, so sides alone have nothing to alternate: draw the motif.")
	}
	return nil
}

// laceRise is a grade read on a patch: a value from 0, the low end, to 1.
type laceRise struct {
	g *Grade
	// By distance: the reference, and the distance of full height.
	from complex128
	full float64
	// By tile: the step of each tile's motif and of each side, and the last
	// that prints.
	tile, side []int
	last       int
	// shell is a bowl's design sphere, nil for a disk.
	shell *Sphere
}

// readGrade reads a grade on the source's patch, before any cutoff.
func readGrade(g *Grade, res *engine.LaceResult) (*laceRise, error) {
	r := &laceRise{g: g}
	if g.From != FromDisk && len(res.Center) > 0 {
		r.from = complex(res.Center[0].X, res.Center[0].Y)
	}
	n := len(res.Center)
	switch g.By {
	case GradeGeneration:
		r.tile = make([]int, n)
		for i, d := range res.Depth {
			r.tile[i] = int(d)
		}
		r.side = res.SideGenerations()
	case GradeNeighbors:
		odd, _ := res.Alternation()
		if odd == nil {
			q := res.Around()
			return nil, &FieldError{"grade.by", fmt.Sprintf("Neighbors cannot alternate here: %s tiles meet at each corner, and going around them low, high, low, … leaves the last beside the first at the same height. A tiling with an even number at each corner alternates, as {5,4} does.", tilesAbout[q])}
		}
		r.tile, r.side = make([]int, n), make([]int, len(res.EdgeA))
		for i := range odd {
			if odd[i] == (g.Order == OrderUp) {
				r.tile[i] = 1
			}
		}
	}
	return r, nil
}

// at is the value at a point of the disk, by distance.
func (r *laceRise) at(z complex128) float64 {
	s := math.Min(1, engine.DiskDistance(z, r.from)/r.full)
	if r.g.Order == OrderDown {
		return 1 - s
	}
	return s
}

// scrap is the step of a line the rim leaves less of than prints: the frame's
// height, whichever way the lace climbs.
const scrap = -1

// place is the value of a step, by tile. Neighbors are read the right way up.
func (r *laceRise) place(step int) float64 {
	if step == scrap {
		return 0
	}
	if r.g.By == GradeGeneration && r.g.Order == OrderDown {
		step = r.last - step
	}
	return float64(step) / float64(r.last)
}

// step is the k-th stroke's, of tile i's as laceStrokes lists them: its
// motif's first and then, where lines draws them, its sides.
func (r *laceRise) step(res *engine.LaceResult, i, k, of int, lines string) int {
	if lines == LinesSides || lines == LinesBoth {
		p := len(res.Sides) / len(res.Center)
		if at := k - (of - p); at >= 0 {
			return r.side[int(res.Sides[p*i+at])]
		}
	}
	return r.tile[i]
}

// settle works out what depends on the tiles kept: where the lace ends, edge
// in the disk's units, or the last step of the lines that print, and the
// climb's high rise.
func (r *laceRise) settle(edge float64, steps []int, low float64, p Profile) (high float64, err error) {
	if r.g.By == GradeDistance {
		if r.full = r.g.Full; r.full == 0 {
			r.full = engine.Farthest(r.from, edge)
		}
		return r.g.High, nil
	}
	least := math.MaxInt
	r.last = 0
	for _, k := range steps {
		if k != scrap {
			r.last, least = max(r.last, k), min(least, k)
		}
	}
	if r.last <= least {
		return 0, r.level()
	}
	// To the picometer, as landings are.
	step := math.Round(float64(r.g.Layers)*p.LayerHeight*1e9) / 1e9
	if high = low + float64(r.last)*step; high > maxClimbHigh {
		return 0, &FieldError{"grade.layers", fmt.Sprintf("At %d layers a step the lace rises past %s mm. Use fewer layers.", r.g.Layers, grouped(maxClimbHigh))}
	}
	return high, nil
}

// level refuses a lace that would stand at one height.
func (r *laceRise) level() error {
	if r.g.By == GradeNeighbors {
		return &FieldError{"grade.by", "Nothing rises here: no two neighbors print. Enlarge the plaque, add generations, or choose one height."}
	}
	return &FieldError{"grade.by", "Nothing rises here: every line that prints is of one generation. Enlarge the plaque, add generations, or choose one height."}
}

// stepped is the lace by tile as a climb: each stroke level at its step.
func (r *laceRise) stepped(plan Plan, steps []int, lv Levels, low, high, gap, R float64, p Profile) *climbField {
	climbs := make([]climbStroke, len(plan.Strokes))
	for k := range plan.Strokes {
		st, at := &plan.Strokes[k], r.place(steps[k])
		climbs[k] = climbStroke{a: st.A, b: st.B, s0: at, s1: at, arc: st}
		if r.shell != nil {
			image := r.shell.arc(*st)
			climbs[k].on, climbs[k].image = r.shell, &image
		}
	}
	reach := math.Max(R, plan.planar(plan.Reach))
	clip := plan.Clip
	if clip == 0 {
		clip = reach // whole tiles, none of them cut
	}
	levels := newClimbLevels(equalLevels(r.last+1), lv.Rest, low, high, p)
	if r.shell != nil {
		levels = shellLevels(r.last+1, lv.Rest, low, high, p)
	}
	return newClimbField(climbs, plan.Strokes[0].Half, clip, reach, gap, plan.Frame > 0, plan.Outer, lv.Rest, low, high, 0, levels)
}

// thin makes scraps of the generations past the last of which removal, clearing
// raised pieces under a wall wide, leaves anything standing. Climbing down they
// would lie at the low rise, where nothing shows that they do not print, so
// they are looked for climbing up. It says whether it found any.
func (r *laceRise) thin(g *Grid, plan Plan, steps []int, lv Levels, low, high, gap, R, wall float64, p Profile) bool {
	if r.g.By != GradeGeneration {
		return false
	}
	up := *r
	up.g = &Grade{By: GradeGeneration, Order: OrderUp}
	field := up.stepped(plan, steps, lv, low, high, gap, R, p)
	field.clears = wall
	seen := *g
	seen.F = slices.Clone(g.F) // clearing takes specks from it
	field.stand(&seen)
	last := 0
	for _, l := range field.lab {
		for last < r.last && l > 0 && field.planes[l].z0 > field.planes[field.tread[last]].z0 {
			last++
		}
	}
	if last == r.last {
		return false
	}
	for k, s := range steps {
		if s > last {
			steps[k] = scrap
		}
	}
	return true
}

// steppedLace builds the solid of such a climb.
func (r *laceRise) steppedLace(field *climbField, g *Grid, b Base, rest float64, p Profile, lim Limits) (*Mesh, *GradeReport, error) {
	m, built, err := field.climbSolid(g, b, rest, lim)
	if err != nil {
		return nil, nil, err
	}
	if len(built.Landings) < 2 {
		return nil, nil, r.level() // the rim or removal took the others
	}
	built.fins, built.finLevel = field.fins(g, p.XYDetail)
	rep := &GradeReport{Landings: built.Landings, Frame: field.low, FrameTo: field.low, Low: field.high, High: field.low, steps: built}
	for _, k := range sortedNodes(field.lowered) {
		if len(rep.LoweredAt) >= 40000 {
			break // marks for the view
		}
		x := g.At(k%g.NX, k/g.NX)
		rep.LoweredAt = append(rep.LoweredAt, real(x), imag(x))
	}
	for _, l := range built.Landings {
		rep.Low, rep.High = math.Min(rep.Low, l.Top), math.Max(rep.High, l.Top)
	}
	switch r.g.By {
	case GradeGeneration:
		rep.Generations = make([]LaceGeneration, 0, r.last+1)
		for i := range r.tile {
			for len(rep.Generations) <= r.tile[i] {
				rep.Generations = append(rep.Generations, LaceGeneration{Generation: len(rep.Generations)})
			}
			rep.Generations[r.tile[i]].Left++
		}
	case GradeNeighbors:
		rep.Neighbors = new([2]int)
	}
	return m, rep, nil
}

func sortedNodes(m map[int][2]int32) []int {
	return slices.Sorted(maps.Keys(m))
}

// count sorts the tiles that print into the report, top giving a step's.
func (r *laceRise) count(rep *GradeReport, kept []int, top func(step int) float64) {
	for _, i := range kept {
		k := r.tile[i]
		if rep.Neighbors != nil {
			rep.Neighbors[k]++
			continue
		}
		of := &rep.Generations[k]
		of.Tiles++
		of.Left--
		of.Top = top(k)
	}
}

// top is the smooth top at a point, by distance. S is millimeters to a unit of
// the disk.
func (r *laceRise) top(lv Levels, high, S float64) func(complex128) float64 {
	return func(x complex128) float64 {
		return lv.Plan + (high-(lv.Plan-lv.Rest))*r.at(x/complex(S, 0))
	}
}

// heldPast is a height kept past the circle a cut makes, of planar radius r, as it
// is beside it: a bowl's frame and openwork's band, which run on toward the lip,
// where the disk's own distances grow without end.
func heldPast(r float64, top func(complex128) float64) func(complex128) float64 {
	return func(x complex128) float64 {
		if a := cmplx.Abs(x); a > r {
			x *= complex(r/a, 0)
		}
		return top(x)
	}
}

// shellTops are the least and greatest height of a bowl's tops, read from the
// planar solid before its wrap w: every point at the least top or above it, at
// that height or at the one a smooth top has there, down to the geodesic radius
// where the plan's lines and frame end. A foot's cut takes what stands past it.
func shellTops(m *Mesh, w Wrap, least, end float64) (low, high float64) {
	low, high = math.Inf(1), 0
	for i := 0; i < len(m.V); i += 3 {
		x, y, z := m.V[i], m.V[i+1], m.V[i+2]
		if z < least-1e-9 || w.Sphere.Radial(math.Hypot(x, y)) > end+1e-6 {
			continue
		}
		if w.shape.cut > 0 && w.point(x, y, z)[2] > w.shape.cut {
			continue
		}
		if w.grade != nil {
			z = w.grade.top(complex(x, y))
		}
		low, high = math.Min(low, z), math.Max(high, z)
	}
	if low > high {
		low, high = least, least // removal, or the foot, left no line
	}
	return low, high
}

// greatest is the highest a line of the tiles given can stand.
func (r *laceRise) greatest(kept []int, low float64, p Profile) float64 {
	if r.g.By == GradeDistance {
		return r.g.High
	}
	last := 0
	for _, i := range kept {
		last = max(last, r.tile[i])
	}
	return low + float64(last*r.g.Layers)*p.LayerHeight
}

// onTop says whether three corners of a bowl's mesh, seen from its sphere's
// center, are of one of the lace's tops.
func (r *laceRise) onTop(sp *Sphere, inner float64, height func(complex128) float64, stepped *climbField) func(p, q, r vec3) bool {
	return func(a, b, c vec3) bool {
		first := a.norm() - inner
		for _, v := range [3]vec3{a, b, c} {
			d := v.norm()
			want := 0.0
			if stepped == nil {
				want = height(complex(v[0], v[1]) * complex(2*sp.R/(d+v[2]), 0))
			} else if want = first; !slices.ContainsFunc(stepped.levels.tops, func(z float64) bool { return math.Abs(z-first) < 0.01 }) {
				return false
			}
			if math.Abs(d-inner-want) > 0.01 {
				return false
			}
		}
		return true
	}
}

// toward is the place on the lace's edge nearest the reference.
func (r *laceRise) toward(edge float64) complex128 {
	if a := cmplx.Abs(r.from); a > 0 {
		return complex(edge/a, 0) * r.from
	}
	return complex(edge, 0)
}

// edges starts a smooth lace's report. Around the edge the distance runs between
// the two ends of the diameter through the reference, or from 0 to them where it
// lies past the edge.
func (r *laceRise) edges(edge float64) *GradeReport {
	return &GradeReport{Full: r.full, Edge: &[2]float64{engine.DiskDistance(r.toward(edge), r.from), engine.Farthest(r.from, edge)}}
}

// frame is the least and greatest height there.
func (r *laceRise) frame(edge float64, top func(complex128) float64, S float64) (least, most float64) {
	x := r.toward(edge) * complex(S, 0)
	least, most = top(x), top(-x)
	return math.Min(least, most), math.Max(least, most)
}

// smoothLace lifts the uniform disk's top, at lv.Plan, to that surface.
func (r *laceRise) smoothLace(m *Mesh, lv Levels, top func(complex128) float64, S, edge float64, lim Limits) (*Mesh, *GradeReport, error) {
	out, chord, err := liftTop(m, lv.Plan, top, r.from*complex(S, 0), gradeChord, lim)
	if err != nil {
		return nil, nil, err
	}
	rep := &GradeReport{Full: r.full, Chord: chord, Low: math.Inf(1), High: math.Inf(-1)}
	for i := 2; i < len(out.V); i += 3 {
		if z := out.V[i]; z >= lv.Plan {
			rep.Low, rep.High = math.Min(rep.Low, z), math.Max(rep.High, z)
		}
	}
	if rep.Low > rep.High {
		// Removal left no line: the checks say why.
		rep.Low, rep.High = lv.Plan, lv.Plan
	}
	around := r.edges(edge)
	rep.Edge = around.Edge
	rep.Frame, rep.FrameTo = r.frame(edge, top, S)
	return out, rep, nil
}

// liftTop moves every vertex at height z to top, after splitting the edges of
// that face whose image strays from the surface by more than the chord budget,
// or that a straying triangle has longest, in both their triangles, so that
// the mesh stays closed with nothing welded. It reports the most that is left.
// Walls stay upright, so only their top edges are read. Tip is where the surface
// comes to a point.
func liftTop(m *Mesh, z float64, top func(complex128) float64, tip complex128, chord float64, lim Limits) (*Mesh, float64, error) {
	v := append([]float64(nil), m.V...)
	tris := make([][3]int32, len(m.T)/3)
	for i := range tris {
		tris[i] = [3]int32{m.T[3*i], m.T[3*i+1], m.T[3*i+2]}
	}
	at := func(i int32) complex128 { return complex(v[3*i], v[3*i+1]) }
	up := make([]bool, 0, len(v)/3)
	h := make([]float64, 0, len(v)/3)
	for i := range int32(len(v) / 3) {
		up = append(up, v[3*i+2] == z)
		if h = append(h, v[3*i+2]); up[i] {
			h[i] = top(at(i))
		}
	}
	image := func(i int32) vec3 { return vec3{v[3*i], v[3*i+1], h[i]} }
	length := func(a, b int32) float64 { return image(a).sub(image(b)).norm() }
	lifted := func(x complex128) vec3 { return vec3{real(x), imag(x), top(x)} }
	// strays is how far t's top edges and, when all of it is top, its inside lie
	// from the surface, at a few places along each, and the longest of those
	// edges.
	strays := func(t [3]int32) (off float64, a, b int32) {
		best := -1.0
		for k := range 3 {
			p, q := t[k], t[(k+1)%3]
			if !up[p] || !up[q] {
				continue
			}
			for _, u := range [3]complex128{0.25, 0.5, 0.75} {
				off = math.Max(off, segmentGap(lifted(at(p)+u*(at(q)-at(p))), image(p), image(q)))
			}
			if l := length(p, q); l > best {
				best, a, b = l, p, q
			}
		}
		if up[t[0]] && up[t[1]] && up[t[2]] {
			mid := (at(t[0]) + at(t[1]) + at(t[2])) / 3
			n := image(t[1]).sub(image(t[0])).cross(image(t[2]).sub(image(t[0])))
			if l := n.norm(); l > 0 {
				for _, x := range [4]complex128{mid, (mid + at(t[0])) / 2, (mid + at(t[1])) / 2, (mid + at(t[2])) / 2} {
					off = math.Max(off, math.Abs(lifted(x).sub(image(t[0])).dot(n))/l)
				}
			}
		}
		return off, a, b
	}
	// The surface comes to a point at the reference: a vertex stands there.
	for i, t := range tris {
		a, b, c := at(t[0]), at(t[1]), at(t[2])
		clear := 1e-3 * cmplx.Abs(b-a)
		if up[t[0]] && up[t[1]] && up[t[2]] && cross(b-a, tip-a) > clear*cmplx.Abs(b-a) && cross(c-b, tip-b) > clear*cmplx.Abs(c-b) && cross(a-c, tip-c) > clear*cmplx.Abs(a-c) {
			n := int32(len(h))
			v = append(v, real(tip), imag(tip), z)
			up, h = append(up, true), append(h, top(tip))
			tris[i] = [3]int32{t[0], t[1], n}
			tris = append(tris, [3]int32{t[1], t[2], n}, [3]int32{t[2], t[0], n})
			break
		}
	}
	for round := 0; ; round++ {
		mid := map[uint64]int32{}
		for _, t := range tris {
			off, a, b := strays(t)
			if off <= stray*chord {
				continue
			}
			if _, ok := mid[edgeKey(a, b)]; ok {
				continue
			}
			x := (at(a) + at(b)) / 2
			mid[edgeKey(a, b)] = int32(len(h))
			v = append(v, real(x), imag(x), z)
			up, h = append(up, true), append(h, top(x))
		}
		if len(mid) == 0 {
			break
		}
		if tris = splitMarked(tris, mid, length); len(tris) > lim.Triangles || round == 60 {
			return nil, 0, &FieldError{"grade.high", fmt.Sprintf("The smooth top would pass its ceiling of %s triangles: lower the high rise, or reach it farther out.", grouped(float64(lim.Triangles)))}
		}
	}
	out := &Mesh{V: v, T: make([]int32, 0, 3*len(tris))}
	for i, z := range h {
		out.V[3*i+2] = z
	}
	worst := 0.0
	for _, t := range tris {
		out.T = append(out.T, t[0], t[1], t[2])
		off, _, _ := strays(t)
		worst = math.Max(worst, off)
	}
	return out, worst, nil
}

// checks are a grade's own: the rise it must print, the layers its peak takes
// and, by tile, its landings'.
func (r *GradeReport) checks(q LaceSolidRequest) []CheckItem {
	p := q.Profile
	shell := q.Shape == ShapeBowl
	out := []CheckItem{
		{ID: "climb", Label: "Rise from low to high", Required: true, Status: pass(r.High-r.Low >= p.ZDetail-1e-9), Evidence: Measured,
			Value: r.High - r.Low, Limit: p.ZDetail, Hint: "Raise the high rise, or reach it nearer, until the heights differ by the finest height step."},
	}
	if !shell {
		out = append(out, layerNote("layers-peak", "Highest top in layers", r.High, p))
	}
	if r.steps == nil {
		if shell {
			return out // the wrap's own chord covers it
		}
		return append(out, CheckItem{ID: "grade-chord", Label: "Top within the chord budget", Required: true, Evidence: Sampled,
			Status: pass(r.Chord <= gradeChord), Value: r.Chord, Limit: gradeChord,
			Detail: "farthest any flat triangle lies from the surface it stands for, at places along its edges and inside",
			Hint:   "This should not happen: please report the settings that made it."})
	}
	out[0].Hint = "Use more layers per step."
	for _, c := range r.steps.landingChecks(PlanarSolidRequest{Profile: p}) {
		switch c.ID {
		case "landing-rise":
			c.Hint = "Use more layers per step."
		case "landing-pieces": // all that a bowl's steps, which no layer follows, have of them
			c.Hint = "Turn on Remove features below the minimums to lower them, choose whole tiles, or move the rim or crop so that it does not cut a line just past its edge."
		}
		if !shell || c.ID == "landing-pieces" {
			out = append(out, c)
		}
	}
	return out
}

// shellNotes are a graded bowl's own: tops that turn toward the bed, and an
// openwork band that narrows to its lip.
func (r *GradeReport) shellNotes(b *BowlReport, q LaceSolidRequest) (out []CheckItem) {
	if b.leaned >= 1 {
		out = append(out, CheckItem{ID: "tops-down", Label: "Tops that face down", Evidence: Measured, Status: StatusWarn, Value: b.leaned,
			Detail: fmt.Sprintf("the lines fall so steeply toward the rim that %s mm² of their tops overhang more than 45° mouth down", grouped(math.Round(b.leaned))),
			Hint:   "Lower the high rise, reach it farther out, or reverse the climb."})
	}
	if q.Design.Openwork() && r.FrameTo > b.Lip+0.005 {
		out = append(out, CheckItem{ID: "band-narrows", Label: "Band narrows to the lip", Evidence: Exact, Status: StatusWarn, Value: r.FrameTo, Limit: b.Lip,
			Detail: fmt.Sprintf("up to %.3g mm thick where the lace ends, it leans in to a %.3g mm lip", r.FrameTo, b.Lip),
			Hint:   fmt.Sprintf("Widen the lip to %g mm, or the band.", math.Ceil(r.FrameTo*10)/10)})
	}
	return out
}
