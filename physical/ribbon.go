package physical

import (
	"fmt"
	"math"

	"tangentgarden/engine3"
)

// A framed ribbon as a solid (#799, a prototype). The sheet is the
// notebook's own, X(t, u) = r + uD for |u| ≤ w (engine3.RibbonEvaluator),
// and the solid is the band of thickness h about it: every point within h/2
// of the sheet along its own normal n(t, u). Since n ⟂ D everywhere, the
// section at one t is bounded by the two curves X ± (h/2)n and, past each
// edge, by the segment (square) or the half circle (round) of radius h/2
// that joins their ends.
//
// The section's corners, counted once round counterclockwise about T, are
// the ring. After a closed curve's whole length D returns turned by the
// seam angle δ about T, and so do the section and its thickness together:
//
//   - δ = 0: corner k meets corner k. Two edges, two faces.
//   - δ = ±π: u ↦ −u and n ↦ −n at once, a half turn of the section, so
//     corner k meets corner k + K/2. One edge, one face. The sheet is a
//     Möbius band, which has no side to put a wall on: only a band the same
//     on both sides is carried onto itself.
//   - anything else: the ends do not meet, and nothing here joins them.
//
// Reversing only one of the two directions is a reflection, not a turn, and
// closes nothing (see TestWrongGluingsAreCaught).

// The exposed edges.
const (
	EdgeSquare = "square"
	EdgeRound  = "round"
)

// Research-only gluings that override the seam's own, to show what they do.
const (
	GluePlain  = "plain"  // corner k to corner k, whatever the seam
	GlueForced = "forced" // the nearest of the two, however far it misses
)

// RibbonSettings are a ribbon's own: its exposed edge (square when empty),
// and a gap in millimeters along the curve to leave at the seam, 0 for none.
type RibbonSettings struct {
	Edge string  `json:"edge,omitempty"`
	Gap  float64 `json:"gap,omitempty"`
	Glue string  `json:"glue,omitempty"`
}

// RibbonReport is the ribbon as built. Width, Length and EdgeLength are in
// millimeters, angles in radians. Seam is the study's seam angle and
// Residual what is left of it past the nearest half turn; Mismatch is the
// farthest two corners to be joined lie apart. Closes are the twists nearest
// the study's that would close it, one each way. Circuits counts the
// connected edges of the finished solid, an open strip's ends included.
// Linking is how many times the edge, followed until it returns, winds
// through the curve, positive for a right-handed screw, which a positive
// twist adds. Swept is the thinnest a
// section of constant thickness in the curve's normal plane would measure
// along the sheet's normal. Bend is the curve's tightest radius within the
// sheet.
type RibbonReport struct {
	Closed     bool       `json:"closed"`
	Turned     bool       `json:"turned"`
	Edge       string     `json:"edge"`
	Width      float64    `json:"width"`
	Length     float64    `json:"length"`
	EdgeLength float64    `json:"edgeLength"`
	Twist      float64    `json:"twist"`
	Holonomy   float64    `json:"holonomy"`
	Correction float64    `json:"correction"`
	Seam       float64    `json:"seam"`
	Residual   float64    `json:"residual"`
	Mismatch   float64    `json:"mismatch"`
	Closes     [2]float64 `json:"closes"`
	Circuits   int        `json:"circuits"`
	Linking    float64    `json:"linking"`
	Swept      float64    `json:"swept"`
	Bend       float64    `json:"bend"`
	Stations   int        `json:"stations"`
	Across     int        `json:"across"`
}

func (q *SurfaceSolidRequest) validateRibbon() error {
	if q.Source.Ribbon == nil {
		return &FieldError{"source.ribbon", "Choose a framed ribbon to print."}
	}
	if q.Treatment != TreatmentShell {
		return &FieldError{"treatment", "A ribbon encloses nothing: print it as a band."}
	}
	if q.Side != SideSymmetric {
		return &FieldError{"side", "A ribbon is thickened on both sides alike: a half twist carries one side onto the other."}
	}
	if q.Ribbon == nil {
		q.Ribbon = &RibbonSettings{}
	}
	s := *q.Ribbon
	q.Ribbon = &s
	if s.Edge == "" {
		q.Ribbon.Edge = EdgeSquare
	} else if s.Edge != EdgeSquare && s.Edge != EdgeRound {
		return &FieldError{"ribbon.edge", "The edge is square or round."}
	}
	if s.Glue != "" && s.Glue != GluePlain && s.Glue != GlueForced {
		return &FieldError{"ribbon.glue", "Unknown gluing."}
	}
	if !within(s.Gap, 0, 1000) {
		return &FieldError{"ribbon.gap", "The gap must be 0–1,000 mm."}
	}
	return nil
}

func (b *surfaceBuild) ribbon(phase func() float64) error {
	q, out := b.q, b.out
	rb, err := engine3.RibbonEvaluator(*q.Source.Ribbon)
	if err != nil {
		return engineField(err, "source.ribbon")
	}
	p, h, w := rb.Patch, q.Thickness, rb.VMax
	rep := &RibbonReport{Edge: q.Ribbon.Edge, Twist: rb.Twist, Holonomy: rb.Holonomy, Correction: rb.Correction, Seam: rb.Seam}
	out.Ribbon = rep

	// The extent, from the sheet's edges and its curve: a ruling ends on
	// its edges.
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	const n = 1024
	for i := range n + 1 {
		for _, u := range []float64{-w, w} {
			x, _, _, _, _, _ := p.At(p.UMin+(p.UMax-p.UMin)*float64(i)/n, u)
			for k, v := range ev(x) {
				lo[k], hi[k] = math.Min(lo[k], v), math.Max(hi[k], v)
			}
		}
	}
	ext := hi.sub(lo)
	largest := math.Max(ext[0], math.Max(ext[1], ext[2]))
	if !(largest > 0) || math.IsInf(largest, 0) {
		return &FieldError{"source", "The ribbon has no extent to print."}
	}
	g := &patchGeometry{scale: q.Size / largest, c: lo.add(hi).mul(0.5)}
	g.tiny = 1e-10 * q.Size * q.Size / ((p.UMax - p.UMin) * 2 * w)
	out.Scale, out.Offset, out.Band = g.scale, g.c.mul(-g.scale), [2]float64{-h / 2, h / 2}
	rep.Width, rep.Length = 2*w*g.scale, rb.Length*g.scale
	start, _, _, _, _, _ := p.At(p.UMin, 0)
	seamAt := ev(start).sub(g.c).mul(g.scale)

	// A gap opens the strip by half of it at each end.
	closed := rb.Closed
	if gap := q.Ribbon.Gap; gap > 0 {
		if gap >= rep.Length/2 {
			return &FieldError{"ribbon.gap", fmt.Sprintf("The gap must be under half the ribbon's length, %s mm.", mm(rep.Length/2))}
		}
		if closed {
			closed = false
			along := func(from, sign float64) float64 {
				// Steps of a thousandth of the gap, by the curve's speed.
				t := from
				for range 500 {
					_, xt, _, _, _, _ := p.At(t, 0)
					mid := t + sign*gap/2000/(ev(xt).norm()*g.scale)
					_, xt, _, _, _, _ = p.At(mid, 0)
					t += sign * gap / 1000 / (ev(xt).norm() * g.scale)
				}
				return t
			}
			p.UMin, p.UMax = along(p.UMin, 1), along(p.UMax, -1)
		}
	}
	g.p = p

	// The grid: even steps of t, and of u across, raised until both faces'
	// sampled chord error is within the tolerance.
	pg := &patchGrid{g: g, nu: max(48, int(math.Ceil(rep.Length/(q.Size/24)))), nv: 2}
	walls := []float64{-h / 2, h / 2}
	singular, worst, worstAt := 0, 0.0, vec3{}
	visit := func(s patchSample) {
		if s.Singular {
			singular++
			return
		}
		if k := math.Max(math.Abs(s.K1), math.Abs(s.K2)) * h / 2; k > worst {
			worst, worstAt = k, s.P
		}
	}
	// Where the strip folds on itself no grid settles: three rounds place
	// the fold, and the checks name it.
	folds := b.ribbonBend(g, h)
	for round := 0; ; round++ {
		samples := (pg.nu + 1) * (pg.nv + 1) * 2
		if samples > b.lim.Samples || 4*samples+g.evals > b.lim.Evaluations {
			return fmt.Errorf("%w: the tolerance needs a %d × %d grid, more than %s samples; raise the tolerance or reduce the size", ErrLimit, pg.nu, pg.nv, grouped(float64(b.lim.Samples)))
		}
		singular, worst = 0, 0
		pg.sample()
		for _, s := range pg.nodes {
			visit(s)
		}
		eu, evv, ec := pg.chord(walls, visit)
		eu = math.Max(eu, pg.ribbonEdgeError(h))
		out.Source.ChordError = math.Max(eu, math.Max(evv, ec))
		// A fold has no normal to converge on; its checks say so below.
		if out.Source.ChordError <= q.Tolerance || singular > 0 || worst >= 1 || folds && round == 2 {
			break
		}
		if round == 6 {
			return fmt.Errorf("%w: the grid did not reach the tolerance in %d rounds; raise it", ErrLimit, round)
		}
		grow := func(n int, err float64) int {
			if err <= q.Tolerance {
				return n
			}
			return int(math.Ceil(float64(n) * math.Min(4, 1.15*math.Sqrt(err/q.Tolerance))))
		}
		pg.nu, pg.nv = grow(pg.nu, math.Max(eu, ec)), grow(pg.nv, math.Max(evv, ec))
	}
	nu, m := pg.nu, pg.nv
	rep.Stations, rep.Across = nu, m
	out.Source.Grid = [2]int{nu, m}
	out.Stats.Samples = (nu + 1) * (m + 1) * 2
	out.Stats.Phases.Source = phase()
	accurate := CheckItem{ID: "accuracy", Label: "Surface accuracy", Required: true, Status: pass(out.Source.ChordError <= q.Tolerance), Evidence: Sampled, Value: out.Source.ChordError, Limit: q.Tolerance,
		Detail: fmt.Sprintf("%s mm at most between each face and its triangles, at edge midpoints and cell centers of a %d × %d grid", mm(out.Source.ChordError), nu, m)}
	b.add(accurate)
	b.add(CheckItem{ID: "chart", Label: "Regular sheet", Required: true, Evidence: Sampled, Status: pass(singular == 0), Value: float64(singular),
		Detail: map[bool]string{true: "the sheet has a normal at every sample", false: fmt.Sprintf("%d samples have no normal: the sheet folds on a line", singular)}[singular == 0]})

	// The sections, each corner h/2 from the sheet.
	a := 1
	if rep.Edge == EdgeRound {
		a = max(4, int(math.Ceil(math.Pi/2/math.Acos(1-math.Min(0.3, q.Tolerance/4/(h/2))))))
	}
	K := 2 * (m + a)
	rings := make([][]vec3, nu+1)
	rep.Swept = h
	for i := range rings {
		_, xt, d, _, _, _ := p.At(pg.node(i, 0).U, 0)
		flat := ev(xt).unit().cross(ev(d))
		for j := range m + 1 {
			rep.Swept = math.Min(rep.Swept, h*math.Abs(pg.node(i, j).N.dot(flat)))
		}
		ring := make([]vec3, 0, K)
		face := func(sign float64, from, to int) {
			for step := 0; step <= m; step++ {
				j := from + step*(to-from)/m
				s := pg.node(i, j)
				ring = append(ring, s.P.add(s.N.mul(sign*h/2)))
			}
		}
		cap := func(j int, sign float64) {
			s := pg.node(i, j)
			_, _, xu, _, _, _ := p.At(s.U, s.V)
			out := ev(xu).unit().mul(sign)
			for k := 1; k < a; k++ {
				sn, cs := math.Sincos(math.Pi * float64(k) / float64(a))
				ring = append(ring, s.P.add(s.N.mul(sign*cs*h/2)).add(out.mul(sn*h/2)))
			}
		}
		face(1, 0, m)
		cap(m, 1)
		face(-1, m, 0)
		cap(0, -1)
		rings[i] = ring
	}

	// The seam.
	half := func(k, K int) int { return (k + K/2) % K }
	same := func(k, K int) int { return k }
	var glue func(k, K int) int
	if rb.Closed && !(q.Ribbon.Gap > 0) {
		rep.Turned = math.Abs(rb.Seam) > math.Pi/2
		rep.Residual = rb.Seam
		if rep.Turned {
			rep.Residual = rb.Seam - math.Copysign(math.Pi, rb.Seam)
		}
		glue = same
		if rep.Turned && q.Ribbon.Glue != GluePlain {
			glue = half
		}
		for k, c := range rings[nu] {
			rep.Mismatch = math.Max(rep.Mismatch, c.sub(rings[0][glue(k, K)]).norm())
		}
		near := rb.Twist - rep.Residual/(2*math.Pi)
		other := near + 0.5
		if rep.Residual < 0 {
			other = near - 0.5
		}
		rep.Closes = [2]float64{near, other}
		item := CheckItem{ID: "seam", Label: "Seam", Required: true, Evidence: Measured, Value: rep.Mismatch, Limit: q.Tolerance, Status: pass(rep.Mismatch <= q.Tolerance)}
		if item.Status == StatusPass {
			item.Detail = "the ends meet " + map[bool]string{true: "exactly, ", false: fmt.Sprintf("within %s mm, ", mm(rep.Mismatch))}[rep.Mismatch < 1e-6] + map[bool]string{true: "turned over: the two faces run into one another", false: "the same way up"}[rep.Turned]
		} else {
			item.Detail = fmt.Sprintf("the ends meet turned by %s°, and their corners miss by %s mm", mm(rb.Seam*180/math.Pi), mm(rep.Mismatch))
			item.Hint = fmt.Sprintf("Spread the frame's return angle along the curve, or set the twist to %.4f or %.4f turns, or leave a gap.", min(near, other)+0, max(near, other)+0)
			b.mark("seam", seamAt, item.Detail)
			closed = q.Ribbon.Glue != ""
		}
		b.add(item)
	}
	if !closed {
		glue = nil
	}
	rep.Closed = closed
	if closed {
		out.Source.Seams = append(out.Source.Seams, "u")
	}

	offset := CheckItem{ID: "offset", Label: "Offset within the bend", Required: true, Evidence: Sampled, Value: h / 2 / math.Max(worst, 1e-12), Limit: h / 2, Status: pass(worst < 1),
		Detail: fmt.Sprintf("the sheet's tightest bend, %s mm, against the %s mm of wall on its inner side", mm(h/2/math.Max(worst, 1e-12)), mm(h/2))}
	if worst >= 1 {
		offset.Hint = "Thin the ribbon, lower its twist, or enlarge the size."
		b.mark("offset", worstAt, offset.Detail)
	}
	b.add(offset)
	need := WallNeed(q.Profile)
	b.add(CheckItem{ID: "profile", Label: "Thickness", Required: true, Evidence: Exact, Value: h, Limit: need, Status: pass(h >= need),
		Detail: "along the sheet's normal at every corner", Hint: hintIf(h < need, "Thicken the ribbon to the profile's minimum.")})

	var edgeOf []int32
	b.mesh, b.kinds, edgeOf = ribbonMesh(rings, m, a, pg, glue)
	out.rings = rings
	rep.Circuits = edgeCircuits(b.mesh, b.kinds)
	out.edgeOf = edgeOf
	for j := range 2 {
		for i := range nu {
			rep.EdgeLength += pg.node(i, j*m).P.sub(pg.node(i+1, j*m).P).norm()
		}
	}
	if closed {
		rep.Linking = ribbonLinking(pg, rep.Turned)
	}
	out.Volume.Formula, out.Volume.Expected = "steiner", ribbonVolume(g, h, rep.Edge == EdgeRound)
	out.Stats.Evaluations = g.evals
	return nil
}

// ribbonEdgeError is the largest distance, halfway between two stations,
// from the sheet's edge to the shorter diagonal of the square edge's cell
// there: a cell turns by its share of the twist, which falls only in
// proportion to its length. A round edge's cells are narrower and nearer.
func (pg *patchGrid) ribbonEdgeError(h float64) float64 {
	worst := 0.0
	for i := range pg.nu {
		for _, j := range []int{0, pg.nv} {
			a, b := pg.node(i, j), pg.node(i+1, j)
			u, v := pg.uv(float64(i)+0.5, float64(j))
			m := pg.g.at(u, v)
			p, q := a.P.add(a.N.mul(h/2)), a.P.sub(a.N.mul(h/2))
			r, s := b.P.sub(b.N.mul(h/2)), b.P.add(b.N.mul(h/2))
			mid := p.add(r).mul(0.5)
			if s.sub(q).norm() < r.sub(p).norm() {
				mid = s.add(q).mul(0.5)
			}
			worst = math.Max(worst, m.P.sub(mid).norm())
		}
	}
	return worst
}

// ribbonBend looks for places where the curve bends within the sheet
// tighter than the half-width, so that one edge runs backward. At such a
// station the sheet advances least at u* = κ/(κ² + Ω²), with κ the curve's
// bend toward D and Ω the rate D turns about T, where its own radius is at
// most |Ω|/(κ² + Ω²). An untwisted band has none: it folds flat on itself. A
// turning one passes the place like a spiral stair, and prints if its radius
// there is more than the wall's half.
func (b *surfaceBuild) ribbonBend(g *patchGeometry, h float64) bool {
	const n = 2048
	w := g.p.VMax
	item := CheckItem{ID: "bend", Label: "Bend within the sheet", Required: true, Evidence: Sampled, Status: StatusPass, Value: math.Inf(1), Limit: w * g.scale}
	var at vec3
	backward, folds := false, false
	least := math.Inf(1)
	for i := range n + 1 {
		t := g.p.UMin + (g.p.UMax-g.p.UMin)*float64(i)/n
		x, xt, d, _, dt, _ := g.p.At(t, 0)
		v := ev(xt).norm()
		T := ev(xt).unit()
		kappa, omega := -ev(dt).dot(T)/v, ev(dt).dot(T.cross(ev(d)))/v
		r := g.scale / math.Abs(kappa)
		if r < item.Value {
			item.Value = r
		}
		if math.Abs(kappa)*w < 1 {
			continue
		}
		backward = true
		own := g.scale * math.Abs(omega) / (kappa*kappa + omega*omega)
		if own < least {
			least, at = own, ev(x).sub(g.c).mul(g.scale)
		}
		folds = folds || own < h/2
	}
	b.out.Ribbon.Bend = item.Value
	switch {
	case folds:
		item.Status = StatusFail
		item.Detail = fmt.Sprintf("the curve bends within the sheet to a radius of %s mm, less than the %s mm half-width: the strip folds over itself", mm(item.Value), mm(w*g.scale))
		item.Hint = "Narrow the ribbon, or turn it with the twist or its starting angle."
		b.mark("bend", at, item.Detail)
	case backward:
		item.Status = StatusWarn
		item.Required = false
		item.Detail = fmt.Sprintf("an edge runs backward round a bend of %s mm; the twist carries it past itself", mm(item.Value))
	case math.IsInf(item.Value, 1) || item.Value > 1e6:
		item.Value = 0
		item.Detail = "the curve never bends within the sheet"
	default:
		item.Detail = fmt.Sprintf("the curve's tightest bend within the sheet, %s mm, is wider than the %s mm half-width", mm(item.Value), mm(w*g.scale))
	}
	if math.IsInf(b.out.Ribbon.Bend, 1) || b.out.Ribbon.Bend > 1e6 {
		b.out.Ribbon.Bend = 0
	}
	b.add(item)
	return folds
}

// ribbonMesh joins consecutive rings of K = 2(m + a) corners: m cells across
// each face and a steps round each edge. glue says which corner of the first
// ring corner k of the last one is, and nil seals both ends instead. It also
// returns each triangle's kind (0 and 1 the faces, 2 an edge or end, as
// measureRays reads them) and its place along the edge: 1 + i + side·n for
// the edge's triangles past ring i of n, 0 for others.
func ribbonMesh(rings [][]vec3, m, a int, pg *patchGrid, glue func(k, K int) int) (*Mesh, []int8, []int32) {
	K, n := len(rings[0]), len(rings)-1
	mesh := &Mesh{}
	kept := n
	if glue == nil {
		kept = n + 1
	}
	for _, ring := range rings[:kept] {
		for _, p := range ring {
			mesh.V = append(mesh.V, p[0], p[1], p[2])
		}
	}
	id := func(i, k int) int32 {
		k %= K
		if i == n && glue != nil {
			return int32(glue(k, K))
		}
		return int32(i*K + k)
	}
	var kinds []int8
	var edge []int32
	tri := func(a, b, c int32, kind int8, e int32) {
		mesh.T = append(mesh.T, a, b, c)
		kinds, edge = append(kinds, kind), append(edge, e)
	}
	for i := range n {
		for k := range K {
			p, q, r, s := id(i, k), id(i, k+1), id(i+1, k+1), id(i+1, k)
			// An edge's cell is split along its shorter diagonal, so that a
			// mirrored ribbon is split as its mirror image.
			next := (k + 1) % K
			kind, e, first := int8(1), int32(0), rings[i+1][next].sub(rings[i][k]).norm() <= rings[i+1][k].sub(rings[i][next]).norm()
			switch {
			case k < m:
				// Split as the sheet's own cell (i, k) is.
				first = pg == nil || pg.diagonalAC(i, k)
			case k < m+a:
				kind, e = 2, int32(1+i+n)
			case k < 2*m+a:
				kind = 0
				first = pg != nil && !pg.diagonalAC(i, 2*m+a-1-k)
			default:
				kind, e = 2, int32(1+i)
			}
			if first {
				tri(p, q, r, kind, e)
				tri(p, r, s, kind, e)
			} else {
				tri(p, q, s, kind, e)
				tri(q, r, s, kind, e)
			}
		}
	}
	if glue == nil {
		seal := func(i int, out bool) {
			face := func(a, b, c int) {
				if !out {
					b, c = c, b
				}
				tri(id(i, a), id(i, b), id(i, c), 2, 0)
			}
			under := func(j int) int { return 2*m + a - j }
			for j := range m {
				face(j, j+1, under(j+1))
				face(j, under(j+1), under(j))
			}
			for k := 1; k < a; k++ {
				face(m, m+k, m+k+1)
				face(2*m+a, 2*m+a+k, 2*m+a+k+1)
			}
		}
		seal(0, false)
		seal(n, true)
	}
	return mesh, kinds, edge
}

// edgeCircuits counts the connected pieces of the solid's edge (kind 2)
// through shared mesh edges, knowing only the triangles.
func edgeCircuits(m *Mesh, kinds []int8) int {
	parent := map[int32]int32{}
	var find func(int32) int32
	find = func(t int32) int32 {
		for parent[t] != t {
			parent[t] = parent[parent[t]]
			t = parent[t]
		}
		return t
	}
	by := map[[2]int32]int32{}
	pieces := 0
	for t := range int32(len(m.T) / 3) {
		if kinds[t] != 2 {
			continue
		}
		parent[t] = t
		pieces++
		for k := range int32(3) {
			a, b := m.T[3*t+k], m.T[3*t+(k+1)%3]
			key := [2]int32{min(a, b), max(a, b)}
			if s, ok := by[key]; ok {
				if x, y := find(s), find(t); x != y {
					parent[x] = y
					pieces--
				}
			} else {
				by[key] = t
			}
		}
	}
	return pieces
}

// ribbonLinking is the linking number of the curve and the ribbon's edge
// from u = −w, followed until it returns: the solid angles of every pair of
// segments, over 4π.
func ribbonLinking(pg *patchGrid, turned bool) float64 {
	var curve, edge []vec3
	stride := max(1, pg.nu/600)
	for i := 0; i < pg.nu; i += stride {
		t, _ := pg.uv(float64(i), 0)
		x, _, _, _, _, _ := pg.g.p.At(t, 0)
		curve = append(curve, ev(x).sub(pg.g.c).mul(pg.g.scale))
		edge = append(edge, pg.node(i, 0).P)
	}
	if turned {
		for i := 0; i < pg.nu; i += stride {
			edge = append(edge, pg.node(i, pg.nv).P)
		}
	}
	return math.Round(linkingNumber(curve, edge))
}

// linkingNumber is the Gauss linking integral of two closed polylines, exact
// for each pair of segments: positive where one winds about the other as a
// right-handed screw.
func linkingNumber(p, q []vec3) float64 {
	angle := func(a, b, c vec3) float64 {
		la, lb, lc := a.norm(), b.norm(), c.norm()
		return 2 * math.Atan2(a.dot(b.cross(c)), la*lb*lc+a.dot(b)*lc+b.dot(c)*la+c.dot(a)*lb)
	}
	sum := 0.0
	for i := range p {
		a, b := p[i], p[(i+1)%len(p)]
		for j := range q {
			c, d := q[j], q[(j+1)%len(q)]
			ac, ad, bd, bc := a.sub(c), a.sub(d), b.sub(d), b.sub(c)
			sum += angle(ac, ad, bd) + angle(ac, bd, bc)
		}
	}
	return sum / (4 * math.Pi)
}

// ribbonVolume is the band's volume by quadrature of the sheet's own forms:
// hA + (h³/12)∫K dA for the band, and for a round edge the half disk of
// radius ρ = h/2 past each edge, its centroid 4ρ/(3π) beyond it.
func ribbonVolume(g *patchGeometry, h float64, round bool) float64 {
	p := g.p
	const nu, nv = 1024, 16
	du, dv := (p.UMax-p.UMin)/nu, (p.VMax-p.VMin)/nv
	sum, ends := 0.0, 0.0
	for i := range nu {
		t := p.UMin + (float64(i)+0.5)*du
		for j := range nv {
			if s := g.at(t, p.VMin+(float64(j)+0.5)*dv); !s.Singular {
				sum += (h + h*h*h/12*s.K1*s.K2) * s.Area
			}
		}
		if round {
			for _, side := range []float64{-1, 1} {
				_, xt, xu, _, xtu, _ := p.At(t, side*p.VMax)
				along := ev(xt).sub(ev(xu).mul(ev(xt).dot(ev(xu))))
				e := along.unit()
				past := side * 4 * h / 2 / (3 * math.Pi)
				ends += math.Pi * h * h / 8 * (along.norm()*g.scale + past*ev(xtu).dot(e)) * du
			}
		}
	}
	return sum*du*dv + ends
}
