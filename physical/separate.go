package physical

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
)

// Separate printing (#639): each strand prints as its own piece standing
// on a foot, a flat-bottomed D-shaped pad whose top sits flush with the
// disk's top once seated; the disk is cut with a matching pocket for each
// foot. A foot rests on its pocket's shoulder, which sets its height, and a
// shallower well inside the shoulder leaves room for glue. The flat of the
// D registers the angle. Everything above the disk is the tube the joined
// print has, unchanged.

// PathSeparate asks for the pieces printed separately. Fit is the XY
// allowance on each mating side (a foot of width w sits in a pocket
// w + 2·Fit wide), End the depth of the glue well below the shoulder.
type PathSeparate struct {
	Fit float64 `json:"fit"`
	End float64 `json:"end"`
	// Together names, by member ID, strands printed as one piece on a
	// shared foot: strands no route separates.
	Together [][]string `json:"together,omitempty"`
}

// dLoops are D shapes about one center c with one flat direction n (a
// unit vector): each the disk of radius a cut by the line at distance h
// from c across n, as (a, h) pairs. Every loop is sampled at the same
// polar angles about c, counterclockwise: equal steps whose chords keep a
// sagitta within eps/4 on the largest, as the disk's rim, and every loop's two corners. Loops
// therefore correspond point for point along rays from c, and a strip of
// quads between two of them never crosses itself.
func dLoops(c, n [2]float64, shapes [][2]float64, eps float64) [][]complex128 {
	phi := math.Atan2(n[1], n[0])
	big := 0.
	for _, s := range shapes {
		big = math.Max(big, s[0])
	}
	steps := 48
	if eps/4 < big {
		steps = max(steps, int(math.Ceil(math.Pi/math.Acos(1-eps/4/big))))
	}
	// Angles measured from n, in [−π, π).
	angles := make([]float64, 0, steps+2*len(shapes))
	for i := range steps {
		angles = append(angles, -math.Pi+2*math.Pi*float64(i)/float64(steps))
	}
	for _, s := range shapes {
		al := math.Acos(math.Max(-1, math.Min(1, s[1]/s[0])))
		angles = append(angles, -al, al)
	}
	slices.Sort(angles)
	angles = slices.CompactFunc(angles, func(x, y float64) bool { return math.Abs(y-x) < 1e-9 })
	out := make([][]complex128, len(shapes))
	for k, s := range shapes {
		a, h := s[0], s[1]
		loop := make([]complex128, len(angles))
		for i, t := range angles {
			rho := a
			if ct := math.Cos(t); a*ct > h {
				rho = h / ct
			}
			sn, cs := math.Sincos(phi + t)
			loop[i] = complex(c[0]+rho*cs, c[1]+rho*sn)
		}
		out[k] = loop
	}
	return out
}

// meshBuilder collects vertices and triangles.
type meshBuilder struct{ m Mesh }

func (b *meshBuilder) loop(pts []complex128, z float64) []int32 {
	out := make([]int32, len(pts))
	for i, p := range pts {
		out[i] = int32(len(b.m.V) / 3)
		b.m.V = append(b.m.V, real(p), imag(p), z)
	}
	return out
}

// face fills a polygon, its loops as vertex indices of b, counterclockwise
// outer and clockwise holes seen from above; up says which way it faces.
func (b *meshBuilder) face(outer []int32, holes [][]int32, up bool) error {
	pts := make([]complex128, len(b.m.V)/3)
	for i := range pts {
		pts[i] = complex(b.m.V[3*i], b.m.V[3*i+1])
	}
	tris, err := Triangulate(pts, Polygon{Outer: outer, Holes: holes})
	if err != nil {
		return err
	}
	for _, t := range tris {
		if up {
			b.m.T = append(b.m.T, t[0], t[1], t[2])
		} else {
			b.m.T = append(b.m.T, t[0], t[2], t[1])
		}
	}
	return nil
}

// wall joins two corresponding loops, lo below hi, both counterclockwise
// seen from above: out faces away from the loops' inside (a solid's rim),
// otherwise toward it (a pocket's side).
func (b *meshBuilder) wall(lo, hi []int32, out bool) {
	n := len(lo)
	for i := range n {
		j := (i + 1) % n
		if out {
			b.m.T = append(b.m.T, lo[i], lo[j], hi[j], lo[i], hi[j], hi[i])
		} else {
			b.m.T = append(b.m.T, lo[i], hi[j], lo[j], lo[i], hi[i], hi[j])
		}
	}
}

// fan fills a convex loop at height z from a vertex at c, facing up or
// down.
func (b *meshBuilder) fan(loop []int32, c [2]float64, z float64, up bool) {
	o := int32(len(b.m.V) / 3)
	b.m.V = append(b.m.V, c[0], c[1], z)
	n := len(loop)
	for i := range n {
		j := (i + 1) % n
		if up {
			b.m.T = append(b.m.T, o, loop[i], loop[j])
		} else {
			b.m.T = append(b.m.T, o, loop[j], loop[i])
		}
	}
}

// strip fills the flat ring between an outer and an inner loop at one
// height, corresponding point for point, facing up or down.
func (b *meshBuilder) strip(outer, inner []int32, up bool) {
	n := len(outer)
	for i := range n {
		j := (i + 1) % n
		if up {
			b.m.T = append(b.m.T, outer[i], outer[j], inner[j], outer[i], inner[j], inner[i])
		} else {
			b.m.T = append(b.m.T, outer[i], inner[j], outer[j], outer[i], inner[i], inner[j])
		}
	}
}

func reversed(l []int32) []int32 {
	out := make([]int32, len(l))
	for i, v := range l {
		out[len(l)-1-i] = v
	}
	return out
}

// footShape is one foot: its D (center, flat direction, radius and flat
// distance), how deep it reaches below the disk's top, and the chamfer on
// its bottom edge.
type footShape struct {
	c, n    [2]float64
	a, h    float64
	depth   float64
	chamfer float64
}

// footMesh is the foot as a closed prism from top − depth to top, its
// bottom edge chamfered at 45°: a lead-in for seating and relief for the
// first layer's flare.
func footMesh(f footShape, top, eps float64) *Mesh {
	l := dLoops(f.c, f.n, [][2]float64{{f.a - f.chamfer, f.h - f.chamfer}, {f.a, f.h}}, eps)
	var b meshBuilder
	bottom := b.loop(l[0], top-f.depth)
	ring := b.loop(l[1], top-f.depth+f.chamfer)
	cap := b.loop(l[1], top)
	b.fan(cap, f.c, top, true)
	b.fan(bottom, f.c, top-f.depth, false)
	b.wall(bottom, ring, true)
	b.wall(ring, cap, true)
	return &b.m
}

// pocketDisk is the disk of radius R and height top about the z axis, cut
// with a pocket for each foot: the foot's D grown by fit, depth deep, and
// inside its shoulder, the D shrunk by shoulder, a well end deeper.
func pocketDisk(R, top float64, feet []footShape, fit, end, shoulder, eps float64) (*Mesh, error) {
	n := 360
	if eps/4 < R {
		n = max(n, int(math.Ceil(math.Pi/math.Acos(1-eps/4/R))))
	}
	circle := make([]complex128, n)
	for i := range n {
		s, c := math.Sincos(2 * math.Pi * float64(i) / float64(n))
		circle[i] = complex(R*c, R*s)
	}
	var b meshBuilder
	lo := b.loop(circle, 0)
	hi := b.loop(circle, top)
	b.wall(lo, hi, true)
	if err := b.face(lo, nil, false); err != nil {
		return nil, err
	}
	var holes [][]int32
	for _, f := range feet {
		l := dLoops(f.c, f.n, [][2]float64{{f.a + fit, f.h + fit}, {f.a - shoulder, f.h - shoulder}}, eps)
		at := b.loop(l[0], top)
		floor := b.loop(l[0], top-f.depth)
		holes = append(holes, reversed(at))
		b.wall(floor, at, false)
		if end > 0 {
			wt := b.loop(l[1], top-f.depth)
			wb := b.loop(l[1], top-f.depth-end)
			b.strip(floor, wt, true)
			b.wall(wb, wt, false)
			b.fan(wb, f.c, top-f.depth-end, true)
		} else {
			b.fan(floor, f.c, top-f.depth, true)
		}
	}
	if err := b.face(hi, holes, true); err != nil {
		return nil, err
	}
	return &b.m, nil
}

// SeparateReport is what printing separately made: the pocket's
// dimensions, each foot, the route that assembles the pieces and each
// piece as printed.
type SeparateReport struct {
	Fit      float64 `json:"fit"`
	End      float64 `json:"end"`
	Depth    float64 `json:"depth"`
	Shoulder float64 `json:"shoulder"`
	Chamfer  float64 `json:"chamfer"`
	// Floor is the disk left under a well; Web the narrowest wall between
	// two pockets or a pocket and the rim.
	Floor float64 `json:"floor"`
	Web   float64 `json:"web"`
	// Radius is the disk's, Grown how much it grew to hold the feet.
	Radius   float64       `json:"radius"`
	Grown    float64       `json:"grown"`
	Feet     []FootReport  `json:"feet"`
	Assembly Assembly      `json:"assembly"`
	Pieces   []PieceReport `json:"pieces"`
	Together bool          `json:"together"`
}

// FootReport is one foot: the members it holds, its center in the
// assembled frame, its radius, the flat's distance from the center and
// the direction the flat faces (radians from +x, counterclockwise), the
// largest radius its neighbors and the rim allow, and how far the tube
// reaches below the disk's top from the center.
type FootReport struct {
	Members   []int      `json:"members"`
	Piece     int        `json:"piece"`
	Center    [2]float64 `json:"center"`
	Radius    float64    `json:"radius"`
	Flat      float64    `json:"flat"`
	Facing    float64    `json:"facing"`
	Bound     float64    `json:"bound"`
	Footprint float64    `json:"footprint"`
}

// PieceReport is a piece as printed: its name, the members it holds (none
// for the disk), its extent, the translation from the assembled frame to
// its place on the bed in the file of all pieces, and its own file.
type PieceReport struct {
	Name      string     `json:"name"`
	Members   []int      `json:"members"`
	Disk      bool       `json:"disk"`
	Size      [3]float64 `json:"size"`
	Print     [3]float64 `json:"print"`
	Triangles int        `json:"triangles"`
	Bytes     int        `json:"bytes"`
}

// submesh is the triangles of one component, renumbered.
func submesh(m *Mesh, parts []int32, k int32) *Mesh {
	out := &Mesh{}
	at := map[int32]int32{}
	for t := range len(m.T) / 3 {
		if parts[t] != k {
			continue
		}
		for j := range 3 {
			v := m.T[3*t+j]
			n, ok := at[v]
			if !ok {
				n = int32(len(out.V) / 3)
				at[v] = n
				out.V = append(out.V, m.V[3*v], m.V[3*v+1], m.V[3*v+2])
			}
			out.T = append(out.T, n)
		}
	}
	return out
}

func extent(ms ...*Mesh) (lo, hi vec3) {
	lo = vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi = vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for _, m := range ms {
		for i := 0; i < len(m.V); i += 3 {
			for k := range 3 {
				lo[k] = math.Min(lo[k], m.V[i+k])
				hi[k] = math.Max(hi[k], m.V[i+k])
			}
		}
	}
	return
}

// apartInput is the separate print's inputs from the joined build.
type apartInput struct {
	q          PathSolidRequest
	ms         []*member
	mesh       *Mesh
	parts      []int32
	components int
	members    []MemberReport
	R, top     float64
	r          float64
	margin     []float64 // each member's mesh reach beyond its capsule
	origin     [2]float64
}

// MaxSeparate is the most strands printed separately: with the disk, as many
// pieces as the workshop's drawing can pose along their routes (web/paths/
// viewer.ts, motion). The search itself goes further: eight wound strands took
// 4 s, and its distance tests are counted against a ceiling of their own.
const MaxSeparate = 15

// checkTogether refuses more strands than MaxSeparate, and a group that names fewer than two members, a
// member the print does not keep, or a member already in a group.
func checkTogether(together [][]string, paths []worldPath) error {
	if len(paths) > MaxSeparate {
		return &FieldError{"separate", fmt.Sprintf("Printing separately is offered for at most %d strands; this print keeps %d.", MaxSeparate, len(paths))}
	}
	kept := map[string]string{}
	for _, w := range paths {
		kept[w.id] = w.label
	}
	seen := map[string]bool{}
	for g, ids := range together {
		field := fmt.Sprintf("separate.together.%d", g)
		if len(ids) < 2 {
			return &FieldError{field, "A group printed together names at least two pieces."}
		}
		for _, id := range ids {
			label, ok := kept[id]
			if !ok {
				return &FieldError{field, fmt.Sprintf("%q is not a piece of this print.", id)}
			}
			if seen[id] {
				return &FieldError{field, fmt.Sprintf("%s is in two groups.", label)}
			}
			seen[id] = true
		}
	}
	return nil
}

// groups are the pieces: each member's tube component, with the members
// Together names joined into one piece, in the order of their first
// member. checkTogether has read Together.
func (s apartInput) groups() [][]int {
	at := map[string]int{}
	for i, m := range s.members {
		at[m.ID] = i
	}
	var out [][]int
	seen := map[int]bool{}
	for _, ids := range s.q.Separate.Together {
		var group []int
		for _, id := range ids {
			group = append(group, at[id])
			seen[at[id]] = true
		}
		out = append(out, group)
	}
	// Members fused into one tube component print together too.
	for i, m := range s.members {
		if seen[i] {
			continue
		}
		placed := false
		for k, g := range out {
			if s.members[g[0]].Component == m.Component {
				out[k] = append(out[k], i)
				placed = true
				break
			}
		}
		if !placed {
			out = append(out, []int{i})
		}
		seen[i] = true
	}
	for k := range out {
		slices.Sort(out[k])
	}
	slices.SortFunc(out, func(a, b []int) int { return a[0] - b[0] })
	return out
}

// build makes the pieces printed apart: a foot for each piece, the disk
// cut with pockets, the route that assembles them, their checks and
// packages. It returns the report, the assembled solid (tubes, feet and
// disk) with each triangle's component, the disk, the checks, each piece's
// package and the package of every piece, empty when they cannot share
// the bed.
func (s apartInput) build(lim PathLimits) (*SeparateReport, *Mesh, *Mesh, []int32, []CheckItem, [][]byte, []byte, error) {
	p := s.q.Profile
	sep := s.q.Separate
	wall, detail := WallNeed(p), p.XYDetail
	groups := s.groups()
	out := &SeparateReport{Fit: sep.Fit, End: sep.End, Chamfer: 1.5 * p.FirstLayer, Feet: []FootReport{}, Pieces: []PieceReport{}}
	var checks []CheckItem
	label := func(g []int) string {
		var ls []string
		for _, i := range g {
			ls = append(ls, s.members[i].Label)
		}
		return strings.Join(ls, " with ")
	}
	// The foot's depth: the disk less the floor under the well, in whole
	// layers.
	layer := p.LayerHeight
	depth := math.Floor((s.top-sep.End-p.Floor)/layer+1e-9) * layer
	out.Depth = depth
	out.Floor = s.top - depth - sep.End
	sink := s.q.Base.Sink
	floorOK := depth >= 2*layer && sink <= depth-out.Chamfer
	fl := CheckItem{ID: "pocket", Label: "Pockets", Required: true, Status: pass(floorOK), Evidence: Exact, Value: depth, Limit: math.Max(2*layer, sink+out.Chamfer),
		Detail: fmt.Sprintf("feet %s mm deep, with %s mm of disk under each well", mm(depth), mm(out.Floor))}
	if !floorOK {
		fl.Detail = fmt.Sprintf("the disk leaves feet only %s mm deep after its %s mm floor and the %s mm well, against the %s mm sink", mm(math.Max(depth, 0)), mm(p.Floor), mm(sep.End), mm(sink))
		fl.Hint = "Thicken the base, or reduce the sink or the end clearance."
	}
	checks = append(checks, fl)

	// Each strand's seated end, and the tube's footprint: what of it comes
	// within the route's gap of the disk's top, which the foot must hold so
	// that the tube clears the disk beyond it.
	need := s.q.Clearance / 2
	type strand struct {
		end   int
		start [2]float64
		pts   [][2]float64
	}
	strands := make([]strand, len(s.ms))
	var problems []string
	for i, m := range s.ms {
		e := 0
		if m.p[len(m.p)-1][2] < m.p[0][2] {
			e = len(m.p) - 1
		}
		st := strand{end: e, start: [2]float64{m.p[e][0], m.p[e][1]}}
		tube := submesh(s.mesh, s.parts, int32(s.members[i].Component))
		for t := range len(tube.T) / 3 {
			low := false
			for j := range 3 {
				low = low || tube.V[3*tube.T[3*t+j]+2] < s.top+need
			}
			if low {
				for j := range 3 {
					v := tube.T[3*t+j]
					st.pts = append(st.pts, [2]float64{tube.V[3*v], tube.V[3*v+1]})
				}
			}
		}
		// A footprint reaching farther than the tube could run below the
		// band from its end touches the disk elsewhere too.
		_, rho := enclosing(st.pts)
		if far := (s.r + need + sink) / math.Max(1e-9, slope(m.p, e)); rho > far+2*s.r && rho > 6*s.r {
			problems = append(problems, fmt.Sprintf("%s touches the disk away from its end", m.label))
		}
		strands[i] = st
	}

	// One foot per piece. It holds its strands' footprints a finest wall
	// inside its arc and its flat, the flat at least a finest wall deep, and
	// is as large as 1.5 tube diameters where its neighbors leave room, each
	// pocket a wall from the next. The flat faces back, past the strands'
	// starts, away from where the tubes leave the foot. The disk grows
	// where a foot comes within a wall of its rim.
	type seat struct {
		c, n        [2]float64
		rho, toward float64
	}
	seats := make([]seat, len(groups))
	for k, g := range groups {
		var pts [][2]float64
		var start [2]float64
		for _, i := range g {
			pts = append(pts, strands[i].pts...)
			start[0] += strands[i].start[0] / float64(len(g))
			start[1] += strands[i].start[1] / float64(len(g))
		}
		c, rho := enclosing(pts)
		n := [2]float64{start[0] - c[0], start[1] - c[1]}
		if math.Hypot(n[0], n[1]) < 0.1*s.r {
			m, e := s.ms[g[0]], strands[g[0]].end
			k := min(e+1, len(m.p)-1)
			if e > 0 {
				k = e - 1
			}
			n = [2]float64{m.p[e][0] - m.p[k][0], m.p[e][1] - m.p[k][1]}
		}
		if math.Hypot(n[0], n[1]) < 1e-9 {
			n = c
		}
		if math.Hypot(n[0], n[1]) < 1e-9 {
			n = [2]float64{1, 0}
		}
		l := math.Hypot(n[0], n[1])
		st := seat{c: c, n: [2]float64{n[0] / l, n[1] / l}, rho: rho}
		for _, q := range pts {
			st.toward = math.Max(st.toward, (q[0]-c[0])*st.n[0]+(q[1]-c[1])*st.n[1])
		}
		seats[k] = st
	}
	feet := make([]footShape, len(groups))
	feetOK := len(problems) == 0
	var crowded []string
	for k, g := range groups {
		st := seats[k]
		least := math.Max(st.rho+detail, st.toward+2*detail)
		bound := math.Inf(1)
		for j := range groups {
			if j != k {
				d := math.Hypot(st.c[0]-seats[j].c[0], st.c[1]-seats[j].c[1])
				bound = math.Min(bound, (d-wall-2*sep.Fit)/2)
			}
		}
		a := math.Max(least, math.Min(1.5*s.q.Diameter, bound))
		if a > bound {
			feetOK = false
			crowded = append(crowded, label(g))
			// Drawn no larger than its neighbors allow, so that the pockets
			// stay apart; the check has failed.
			a = math.Max(bound, 2*detail)
		}
		h := math.Max(a/2, st.toward+detail)
		h = math.Min(h, a-detail/2)
		feet[k] = footShape{c: st.c, n: st.n, a: a, h: h, depth: depth, chamfer: out.Chamfer}
		out.Feet = append(out.Feet, FootReport{Members: slices.Clone(g), Piece: k, Center: st.c, Radius: a, Flat: h,
			Facing: math.Atan2(st.n[1], st.n[0]), Bound: bound, Footprint: st.rho})
	}
	R := s.R
	for _, f := range feet {
		R = math.Max(R, math.Hypot(f.c[0], f.c[1])+f.a+sep.Fit+wall)
	}
	out.Radius, out.Grown = R, R-s.R
	out.Web = math.Inf(1)
	for i := range feet {
		out.Web = math.Min(out.Web, R-math.Hypot(feet[i].c[0], feet[i].c[1])-feet[i].a-sep.Fit)
		for j := i + 1; j < len(feet); j++ {
			d := math.Hypot(feet[i].c[0]-feet[j].c[0], feet[i].c[1]-feet[j].c[1])
			out.Web = math.Min(out.Web, d-feet[i].a-feet[j].a-2*sep.Fit)
		}
	}
	shoulder := math.Inf(1)
	for _, f := range feet {
		shoulder = math.Min(shoulder, math.Max(detail, f.a/4))
	}
	out.Shoulder = shoulder
	fi := CheckItem{ID: "feet", Label: "Feet", Required: true, Status: pass(feetOK && out.Web >= wall-1e-9), Evidence: Exact, Value: out.Web, Limit: wall}
	switch {
	case len(problems) > 0:
		fi.Detail = strings.Join(problems, "; ")
		fi.Hint = "Each strand must meet the disk at one end only: reduce the sink."
	case len(crowded) > 0:
		verb := "starts"
		if len(crowded) > 1 {
			verb = "start"
		}
		fi.Detail = fmt.Sprintf("%s %s too close to a neighbor for a foot and the wall between pockets", strings.Join(crowded, " and "), verb)
		fi.Hint = "Enlarge the size, thin the tube, or print the crowded strands together on one foot."
	default:
		lo, hi := math.Inf(1), 0.
		for _, f := range feet {
			lo, hi = math.Min(lo, 2*f.a), math.Max(hi, 2*f.a)
		}
		across := mm(lo) + "–" + mm(hi)
		if mm(lo) == mm(hi) {
			across = mm(lo)
		}
		fi.Detail = fmt.Sprintf("feet %s mm across, the walls between pockets at least %s mm", across, mm(out.Web))
		if out.Grown > 0 {
			fi.Detail += fmt.Sprintf("; the disk grows %s mm to hold them", mm(out.Grown))
		}
	}
	checks = append(checks, fi)

	// The disk with its pockets, and each foot.
	disk, err := pocketDisk(R, s.top, feet, sep.Fit, sep.End, shoulder, s.q.Tolerance)
	cut := err == nil
	if !cut {
		// Pockets that meet cannot be cut: the disk is drawn whole.
		if disk, err = pocketDisk(R, s.top, nil, sep.Fit, sep.End, shoulder, s.q.Tolerance); err != nil {
			return nil, nil, nil, nil, nil, nil, nil, err
		}
	}
	if dr := Check(disk, Limits{PairTests: lim.PairTests, Triangles: lim.Triangles}); !dr.Valid() || !cut {
		checks[0].Status = StatusFail
		checks[0].Detail = "the pockets cannot be cut: they meet one another"
		if cut {
			checks[0].Detail = "the disk with its pockets is not a closed solid"
		}
	}
	footMeshes := make([]*Mesh, len(feet))
	for k, f := range feet {
		footMeshes[k] = footMesh(f, s.top, s.q.Tolerance)
	}

	// The route, over the pieces' conservative shapes.
	shape := func(i int, foot routeCylinder) routePiece {
		return routeShape(s.ms[i].p, s.r+s.margin[i], 2, foot)
	}
	route := make([]routePiece, len(groups))
	for k, g := range groups {
		f := routeCylinder{c: feet[k].c, a: feet[k].a, z0: s.top - depth, z1: s.top}
		route[k] = shape(g[0], f)
		for _, i := range g[1:] {
			r := shape(i, f)
			r.feet = nil
			route[k] = together(route[k], r)
		}
	}
	axes := [][2]float64{{0, 0}, s.origin}
	var cen [2]float64
	for _, f := range feet {
		axes = append(axes, f.c)
		cen[0] += f.c[0] / float64(len(feet))
		cen[1] += f.c[1] / float64(len(feet))
	}
	axes = append(axes, cen)
	for i := range feet {
		for j := i + 1; j < len(feet); j++ {
			axes = append(axes, [2]float64{(feet[i].c[0] + feet[j].c[0]) / 2, (feet[i].c[1] + feet[j].c[1]) / 2})
		}
	}
	var distinct [][2]float64
	for _, a := range axes {
		if !slices.ContainsFunc(distinct, func(b [2]float64) bool { return math.Hypot(a[0]-b[0], a[1]-b[1]) < 0.5 }) {
			distinct = append(distinct, a)
		}
	}
	rs := &routeSearch{need: need, lift: depth + layer, axes: distinct, budget: 5 * lim.PairTests}
	out.Assembly = rs.assemble(route)
	as := CheckItem{ID: "assembly", Label: "Assembly route", Required: true, Evidence: Conservative, Limit: need}
	switch {
	case out.Assembly.Found:
		as.Status = StatusPass
		as.Value = need
		var order []string
		least := math.Inf(1)
		for _, st := range out.Assembly.Steps {
			order = append(order, label(groups[st.Piece]))
			if st.Gap > 0 {
				least = math.Min(least, st.Gap)
			}
		}
		if !math.IsInf(least, 1) {
			as.Value = least
		}
		as.Detail = fmt.Sprintf("%s, each keeping at least %s mm from the pieces already in place", strings.Join(order, ", then "), mm(as.Value))
	case rs.stopped:
		as.Status, as.Detail = StatusUnresolved, "the distance-test ceiling stopped the search"
	default:
		as.Status = StatusFail
		var names []string
		for _, k := range out.Assembly.Blocked {
			names = append(names, label(groups[k]))
		}
		as.Detail = fmt.Sprintf("no straight lift or screw separates %s while keeping %s mm", strings.Join(names, " and "), mm(need))
		as.Hint = "These strands interlock: print them together on one foot, or print the sculpture joined."
	}
	checks = append(checks, as)
	// Strands printed together: whether a route would have separated them.
	for _, g := range groups {
		if len(g) < 2 || len(sep.Together) == 0 {
			continue
		}
		var parts []routePiece
		for _, i := range g {
			parts = append(parts, shape(i, routeCylinder{c: strands[i].start, a: s.r, z0: s.top - depth, z1: s.top}))
		}
		alone := (&routeSearch{need: need, lift: depth + layer, axes: distinct, budget: lim.PairTests}).assemble(parts)
		tg := CheckItem{ID: "together", Label: "Printed together", Status: StatusWarn, Evidence: Conservative, Value: float64(len(g))}
		if alone.Found {
			tg.Detail = fmt.Sprintf("%s share one foot, though a route separates them: they could print apart", label(g))
		} else {
			tg.Detail = fmt.Sprintf("%s print as one piece on a shared foot, hidden in the disk: no straight lift or screw separates them", label(g))
		}
		checks = append(checks, tg)
	}

	// The assembled solid, each body in its own ink: tubes, then feet,
	// then the disk.
	var labels []int32
	solid := &Mesh{}
	for k := range s.components {
		tube := submesh(s.mesh, s.parts, int32(k))
		solid.append(tube)
		for range len(tube.T) / 3 {
			labels = append(labels, int32(k))
		}
	}
	for k, f := range footMeshes {
		solid.append(f)
		for range len(f.T) / 3 {
			labels = append(labels, int32(s.members[groups[k][0]].Component))
		}
	}
	solid.append(disk)
	for range len(disk.T) / 3 {
		labels = append(labels, int32(s.components))
	}

	// The pieces as printed: each its tubes on its foot, then the disk.
	env := p.Envelope
	var objects []Object3MF
	for k, g := range groups {
		o := Object3MF{Name: label(g)}
		done := map[int]bool{}
		for _, i := range g {
			c := s.members[i].Component
			if done[c] {
				continue
			}
			done[c] = true
			o.Parts = append(o.Parts, submesh(s.mesh, s.parts, int32(c)))
			if len(g) > 1 {
				o.PartNames = append(o.PartNames, s.members[i].Label+" tube")
			} else {
				o.PartNames = append(o.PartNames, "tube")
			}
		}
		o.Parts = append(o.Parts, footMeshes[k])
		o.PartNames = append(o.PartNames, "foot")
		objects = append(objects, o)
		out.Pieces = append(out.Pieces, PieceReport{Name: o.Name, Members: slices.Clone(g)})
	}
	objects = append(objects, Object3MF{Name: "Disk", Parts: []*Mesh{disk}})
	out.Pieces = append(out.Pieces, PieceReport{Name: "Disk", Members: []int{}, Disk: true})
	// Each piece on the bed, its lowest point at 0, in rows about the bed's
	// middle for the file of all pieces (bedRows).
	los, sizes, tall := make([]vec3, len(objects)), make([][2]float64, len(objects)), 0.
	for k := range objects {
		lo, hi := extent(objects[k].Parts...)
		size := hi.sub(lo)
		los[k], sizes[k], tall = lo, [2]float64{size[0], size[1]}, math.Max(tall, size[2])
		pr := &out.Pieces[k]
		pr.Size = [3]float64(size)
		for _, m := range objects[k].Parts {
			pr.Triangles += len(m.T) / 3
		}
	}
	at, fits, clear := bedRows(sizes, env)
	out.Together = p.printsTogether(fits && tall <= env[2], clear)
	for k, lo := range los {
		out.Pieces[k].Print = [3]float64{at[k][0] - lo[0], at[k][1] - lo[1], -lo[2]}
		objects[k].Translate = out.Pieces[k].Print
	}
	settings, err := json.Marshal(s.q)
	if err != nil {
		return nil, nil, nil, nil, nil, nil, nil, err
	}
	record := func(objs []Object3MF) []byte {
		type placed struct {
			Name    string     `json:"name"`
			Members []string   `json:"members"`
			Print   [3]float64 `json:"print"`
		}
		var ps []placed
		for _, o := range objs {
			pl := placed{Name: o.Name, Members: []string{}, Print: o.Translate}
			for _, pr := range out.Pieces {
				if pr.Name == o.Name {
					for _, i := range pr.Members {
						pl.Members = append(pl.Members, s.members[i].ID)
					}
				}
			}
			ps = append(ps, pl)
		}
		b, _ := json.Marshal(map[string]any{
			"kind":     "separate-pieces",
			"frame":    "each object's mesh is in the assembled frame, in millimeters, the disk's center at the origin and its bottom at z = 0; its build item's translation places it for printing, and subtracting it returns the piece to its assembled place",
			"pieces":   ps,
			"feet":     out.Feet,
			"pocket":   map[string]float64{"fit": out.Fit, "end": out.End, "depth": out.Depth, "shoulder": out.Shoulder, "chamfer": out.Chamfer, "floor": out.Floor, "radius": out.Radius},
			"assembly": out.Assembly,
		})
		return b
	}
	var all []byte
	if out.Together {
		var pkg bytes.Buffer
		if err := Write3MFObjects(&pkg, objects, PackageInfo{Title: "Tangent Garden path solid, pieces printed separately", Settings: settings}, record(objects), Limits{Package: lim.Package}); err != nil {
			return nil, nil, nil, nil, nil, nil, nil, err
		}
		all = pkg.Bytes()
	}
	var each [][]byte
	for k, o := range objects {
		lo, hi := extent(o.Parts...)
		o.Translate = [3]float64{env[0]/2 - (lo[0]+hi[0])/2, env[1]/2 - (lo[1]+hi[1])/2, -lo[2]}
		var pkg bytes.Buffer
		if err := Write3MFObjects(&pkg, []Object3MF{o}, PackageInfo{Title: "Tangent Garden path solid, " + o.Name, Settings: settings}, record([]Object3MF{o}), Limits{Package: lim.Package}); err != nil {
			return nil, nil, nil, nil, nil, nil, nil, err
		}
		each = append(each, pkg.Bytes())
		out.Pieces[k].Bytes = pkg.Len()
	}
	return out, solid, disk, labels, checks, each, all, nil
}

// slope is the centerline's rise over its horizontal run leaving end e.
func slope(p []vec3, e int) float64 {
	k := min(e+1, len(p)-1)
	if e > 0 {
		k = e - 1
	}
	d := p[k].sub(p[e])
	return math.Abs(d[2]) / math.Max(1e-12, math.Hypot(d[0], d[1]))
}

// enclosing is the smallest circle holding the points (Welzl's algorithm,
// iterated, in the points' order).
func enclosing(pts [][2]float64) ([2]float64, float64) {
	if len(pts) == 0 {
		return [2]float64{}, 0
	}
	dist := func(a, b [2]float64) float64 { return math.Hypot(a[0]-b[0], a[1]-b[1]) }
	two := func(a, b [2]float64) ([2]float64, float64) {
		c := [2]float64{(a[0] + b[0]) / 2, (a[1] + b[1]) / 2}
		return c, dist(a, c)
	}
	three := func(a, b, c [2]float64) ([2]float64, float64) {
		bx, by := b[0]-a[0], b[1]-a[1]
		cx, cy := c[0]-a[0], c[1]-a[1]
		d := 2 * (bx*cy - by*cx)
		if math.Abs(d) < 1e-15 {
			// Collinear: the widest pair.
			p, r := two(a, b)
			if q, s := two(a, c); s > r {
				p, r = q, s
			}
			if q, s := two(b, c); s > r {
				p, r = q, s
			}
			return p, r
		}
		ux := (cy*(bx*bx+by*by) - by*(cx*cx+cy*cy)) / d
		uy := (bx*(cx*cx+cy*cy) - cx*(bx*bx+by*by)) / d
		o := [2]float64{a[0] + ux, a[1] + uy}
		return o, dist(o, a)
	}
	const eps = 1e-9
	c, r := pts[0], 0.
	for i := 1; i < len(pts); i++ {
		if dist(pts[i], c) <= r+eps {
			continue
		}
		c, r = pts[i], 0
		for j := 0; j < i; j++ {
			if dist(pts[j], c) <= r+eps {
				continue
			}
			c, r = two(pts[i], pts[j])
			for k := 0; k < j; k++ {
				if dist(pts[k], c) <= r+eps {
					continue
				}
				c, r = three(pts[i], pts[j], pts[k])
			}
		}
	}
	return c, r
}
