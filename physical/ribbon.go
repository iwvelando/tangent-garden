package physical

import (
	"fmt"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"

	"tangentgarden/engine3"
)

// A framed ribbon as a solid (docs/mathematics.md, Printed ribbons). The sheet is the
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

// RibbonSettings are a ribbon's own: its exposed edge (square when empty),
// and a gap in millimeters along the curve to leave at the seam, 0 for none.
// Width (the half-width w, in the study's units), Twist and Closure take the
// place of the study's own in the print, absent to keep them; the request
// keeps the study's beside them. Holds widens the base's margin as far as it
// takes for the piece to stand (see holding).
type RibbonSettings struct {
	Edge    string   `json:"edge,omitempty"`
	Gap     float64  `json:"gap,omitempty"`
	Width   *float64 `json:"width,omitempty"`
	Twist   *float64 `json:"twist,omitempty"`
	Closure string   `json:"closure,omitempty"`
	Holds   bool     `json:"holds,omitempty"`
}

// The changes that mend a ribbon.
const (
	RemedyTwist  = "twist"  // a twist whose seam closes
	RemedySpread = "spread" // the return angle spread along the curve
	RemedyGap    = "gap"    // a gap the printer keeps open
	RemedyWidth  = "width"  // a half-width within the bend
	RemedyBase   = "base"   // a base, or a wider margin, that holds its pose
)

// RibbonRemedy is one change that settles a failed seam (a twist, spreading
// the return angle or a gap), a fold (a width) or a piece that tips (a base's
// margin), by its kind, with the value that change sets. Turned says that the
// strip it closes is joined turned over, with one edge. Each has been tried on
// the ribbon itself.
type RibbonRemedy struct {
	Kind   string  `json:"kind"`
	Twist  float64 `json:"twist"`
	Gap    float64 `json:"gap"`
	Width  float64 `json:"width"`
	Margin float64 `json:"margin"`
	Turned bool    `json:"turned"`
}

// RibbonPose is one way to lay the ribbon on the bed: the overhang it leaves,
// as SurfaceOrientation's, and its height in millimeters.
type RibbonPose struct {
	Kind     string  `json:"kind"`
	Overhang float64 `json:"overhang"`
	Height   float64 `json:"height"`
}

// RibbonReport is the ribbon as built. Loop says that the curve returns, and
// Closed that the strip is joined there. Width, Length and EdgeLength are in
// millimeters, angles in radians. Seam is the strip's seam angle and
// Residual what is left of it past the nearest half turn; Mismatch is the
// farthest two corners to be joined lie apart. Circuits counts the
// connected edges of the finished solid, an open strip's ends included.
// Linking is how many times the edge, followed until it returns, winds
// through the curve, positive for a right-handed screw, which a positive
// twist adds. Swept is the thinnest a section of constant thickness in the
// curve's normal plane would measure along the sheet's normal. Bend is the
// curve's tightest radius within the sheet. Stations counts the cells along
// the strip, for reading its triangles' places on the edge. Tip is the least
// tilt, in degrees, that topples it from what it stands on.
type RibbonReport struct {
	Loop       bool           `json:"loop"`
	Closed     bool           `json:"closed"`
	Turned     bool           `json:"turned"`
	Edge       string         `json:"edge"`
	Width      float64        `json:"width"`
	Length     float64        `json:"length"`
	EdgeLength float64        `json:"edgeLength"`
	Twist      float64        `json:"twist"`
	Holonomy   float64        `json:"holonomy"`
	Correction float64        `json:"correction"`
	Seam       float64        `json:"seam"`
	Residual   float64        `json:"residual"`
	Mismatch   float64        `json:"mismatch"`
	Remedies   []RibbonRemedy `json:"remedies"`
	Circuits   int            `json:"circuits"`
	Linking    float64        `json:"linking"`
	Swept      float64        `json:"swept"`
	Bend       float64        `json:"bend"`
	Stations   int            `json:"stations"`
	Across     int            `json:"across"`
	Poses      []RibbonPose   `json:"poses"`
	Tip        float64        `json:"tip"`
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
	if s.Closure != "" && s.Closure != "seam" && s.Closure != "distribute" {
		return &FieldError{"ribbon.closure", "Leave the seam as the frame returns, or spread the return angle along the curve."}
	}
	if !within(s.Gap, 0, 1000) {
		return &FieldError{"ribbon.gap", "The gap must be 0–1,000 mm."}
	}
	return nil
}

// ribbonStrip is the ribbon to print, in millimeters: the study's, with the
// print's own width, twist and closure in their place, and opened by its gap.
type ribbonStrip struct {
	rb     engine3.Ribbon
	g      *patchGeometry
	h      float64
	length float64
	gap    float64
	start  vec3 // the curve's start, where a closed strip's seam is
	round  int  // the steps from a round edge's tip to a face, 0 for a square one
}

// roundSteps are the chords of a round edge's half circle, for a wall h thick.
func roundSteps(h, tolerance float64) int {
	return max(4, int(math.Ceil(math.Pi/2/math.Acos(1-math.Min(0.3, tolerance/4/(h/2))))))
}

func ribbonStripOf(q SurfaceSolidRequest, s RibbonSettings) (*ribbonStrip, error) {
	study := *q.Source.Ribbon
	if s.Width != nil {
		study.Frame.Width = *s.Width
	}
	if s.Twist != nil {
		study.Frame.Twist = *s.Twist
	}
	if s.Closure != "" {
		study.Frame.Closure = s.Closure
	}
	rb, err := engine3.RibbonEvaluator(study)
	if err != nil {
		// A refusal of the print's own value belongs to its control.
		if fe, ok := err.(*engine3.FieldError); ok && (fe.Field == "frame.width" && s.Width != nil || fe.Field == "frame.twist" && s.Twist != nil) {
			return nil, &FieldError{"ribbon" + fe.Field[len("frame"):], strings.ToUpper(fe.Message[:1]) + fe.Message[1:] + "."}
		}
		return nil, engineField(err, "source.ribbon")
	}
	p, w := rb.Patch, rb.VMax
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
		return nil, &FieldError{"source", "The ribbon has no extent to print."}
	}
	g := &patchGeometry{scale: q.Size / largest, c: lo.add(hi).mul(0.5)}
	g.tiny = 1e-10 * q.Size * q.Size / ((p.UMax - p.UMin) * 2 * w)
	start, _, _, _, _, _ := p.At(p.UMin, 0)
	r := &ribbonStrip{rb: rb, g: g, h: q.Thickness, length: rb.Length * g.scale, gap: s.Gap,
		start: ev(start).sub(g.c).mul(g.scale)}
	if s.Edge == EdgeRound {
		r.round = (roundSteps(r.h, q.Tolerance) + 1) / 2
	}
	// A gap opens the strip by half of it at each end.
	if s.Gap > 0 {
		if s.Gap >= r.length/2 {
			return nil, &FieldError{"ribbon.gap", fmt.Sprintf("The gap must be under half the ribbon's length, %s mm.", mm(r.length/2))}
		}
		if rb.Closed {
			p.UMin, p.UMax = r.step(p, p.UMin, s.Gap/2), r.step(p, p.UMax, -s.Gap/2)
		}
	}
	g.p = p
	return r, nil
}

// step is the parameter the given length along the curve from t, in steps of a
// five-hundredth of it, by the curve's speed.
func (r *ribbonStrip) step(p engine3.Patch, t, length float64) float64 {
	ds := length / 500
	for range 500 {
		_, xt, _, _, _, _ := p.At(t, 0)
		_, xt, _, _, _, _ = p.At(t+ds/2/(ev(xt).norm()*r.g.scale), 0)
		t += ds / (ev(xt).norm() * r.g.scale)
	}
	return t
}

// returns is whether the strip's ends are at one place, to be joined there.
func (r *ribbonStrip) returns() bool { return r.rb.Closed && r.gap == 0 }

// endCells is how many cells across the sheet an end is read by.
const endCells = 8

// end is the section at t, as the points of its two faces across it, and of
// its two round edges beyond them, each as many steps from its tip.
func (r *ribbonStrip) end(t float64) (back, front []vec3) {
	for j := range endCells + 1 {
		s := r.g.at(t, r.g.p.VMin+(r.g.p.VMax-r.g.p.VMin)*float64(j)/endCells)
		back, front = append(back, s.P.add(s.N.mul(-r.h/2))), append(front, s.P.add(s.N.mul(r.h/2)))
	}
	if r.round == 0 {
		return back, front
	}
	tip := func(u, side float64) (back, front []vec3) {
		s := r.g.at(t, u)
		_, _, xu, _, _, _ := r.g.p.At(t, u)
		out := ev(xu).unit().mul(side)
		for k := range r.round {
			sn, cs := math.Sincos(math.Pi / 2 * float64(k) / float64(r.round))
			p, n := s.P.add(out.mul(cs*r.h/2)), s.N.mul(sn*r.h/2)
			back, front = append(back, p.sub(n)), append(front, p.add(n))
		}
		return back, front
	}
	b0, f0 := tip(r.g.p.VMin, -1)
	b1, f1 := tip(r.g.p.VMax, 1)
	slices.Reverse(b1)
	slices.Reverse(f1)
	return slices.Concat(b0, back, b1), slices.Concat(f0, front, f1)
}

// meets says how the returning strip's ends come together: turned over or not,
// by the nearer, what is left of the angle, and how far the farthest two
// points to be joined lie apart.
func (r *ribbonStrip) meets() (turned bool, residual, miss float64) {
	residual = r.rb.Seam
	if turned = math.Abs(residual) > math.Pi/2; turned {
		residual -= math.Copysign(math.Pi, residual)
	}
	b0, f0 := r.end(r.g.p.UMin)
	b1, f1 := r.end(r.g.p.UMax)
	if turned {
		slices.Reverse(b1)
		slices.Reverse(f1)
		b1, f1 = f1, b1
	}
	for j := range b0 {
		miss = math.Max(miss, math.Max(b0[j].sub(b1[j]).norm(), f0[j].sub(f1[j]).norm()))
	}
	return turned, residual, miss
}

// apart is how far a gap keeps the strip's two end faces from each other: the
// least distance from a fine grid on either to the other's triangles.
func (r *ribbonStrip) apart() float64 {
	least := math.Inf(1)
	b0, f0 := r.end(r.g.p.UMin)
	b1, f1 := r.end(r.g.p.UMax)
	to := func(back, front, b, f []vec3) {
		const along, up = 8, 4 // between two points across the sheet, and through the wall
		mix := func(p, q vec3, t float64) vec3 { return p.mul(1 - t).add(q.mul(t)) }
		for i := range along*(len(back)-1) + 1 {
			j := min(i/along, len(back)-2)
			if i%along > 0 && (j < r.round || j >= r.round+endCells) {
				continue // a round edge's points are close enough together
			}
			t := float64(i-j*along) / along
			p, q := mix(back[j], back[j+1], t), mix(front[j], front[j+1], t)
			for k := range up + 1 {
				x := mix(p, q, float64(k)/up)
				for c := range len(b) - 1 {
					least = min(least, toTriangle(x, b[c], b[c+1], f[c+1]), toTriangle(x, b[c], f[c+1], f[c]))
				}
			}
		}
	}
	to(b0, f0, b1, f1)
	to(b1, f1, b0, f0)
	return least
}

// toTriangle is the distance from p to the triangle a, b, c: to its plane where
// p stands over it, or else to the nearest of its sides.
func toTriangle(p, a, b, c vec3) float64 {
	n := b.sub(a).cross(c.sub(a))
	over := n.norm() > 0
	least := math.Inf(1)
	for _, e := range [][2]vec3{{a, b}, {b, c}, {c, a}} {
		d, v := e[1].sub(e[0]), p.sub(e[0])
		over = over && d.cross(v).dot(n) >= 0
		t := 0.
		if l := d.dot(d); l > 0 {
			t = max(0, min(1, v.dot(d)/l))
		}
		least = min(least, v.sub(d.mul(t)).norm())
	}
	if over {
		return math.Abs(p.sub(a).dot(n.unit()))
	}
	return least
}

// remedies are the changes that close the returning strip's seam, or open it
// for good: spreading the return angle, which keeps the twist, the nearest
// twist that closes on either side, and the least gap the printer keeps. Each
// is tried, and left out when it fails or brings a fault the strip did not
// have (see worsens).
func (b *surfaceBuild) remedies(r *ribbonStrip) []RibbonRemedy {
	q := b.q
	var out []RibbonRemedy
	// It says whether the change does what it is for, and whether it is offered.
	try := func(m RibbonRemedy, works func(*ribbonStrip) bool) (does, offered bool) {
		s := *q.Ribbon
		switch m.Kind {
		case RemedyTwist:
			s.Twist = &m.Twist
		case RemedySpread:
			s.Closure = "distribute"
		case RemedyGap:
			s.Gap = m.Gap
		}
		c, err := ribbonStripOf(q, s)
		if err != nil || !works(c) {
			return false, false
		}
		if b.worsens(s) {
			return true, false
		}
		if c.returns() {
			m.Turned, _, _ = c.meets()
		}
		out = append(out, m)
		return true, true
	}
	closes := func(c *ribbonStrip) bool {
		_, _, miss := c.meets()
		return miss <= q.Tolerance
	}
	_, residual, _ := r.meets()
	try(RibbonRemedy{Kind: RemedySpread}, closes)
	// To nine decimals of a turn, which moves an edge by less than the mesh's
	// own rounding; adding 0 makes −0 zero.
	twist := func(x float64) float64 { return math.Round(x*1e9)/1e9 + 0 }
	near := r.rb.Twist - residual/(2*math.Pi)
	first, second := near-0.5, near
	if residual > 0 {
		first, second = near, near+0.5
	}
	try(RibbonRemedy{Kind: RemedyTwist, Twist: twist(first)}, closes)
	try(RibbonRemedy{Kind: RemedyTwist, Twist: twist(second)}, closes)
	// Half a millimeter at a time past the printer's need and the chord error
	// that the gap's check counts on each side. Where the strip still meets
	// itself beside its parted ends, a few wider ones are tried, each a build.
	need := GapNeed(q.Profile) + 2*q.Tolerance
	builds := 0
	for gap := math.Ceil(2*need) / 2; gap < r.length/4 && builds < 6; gap += 0.5 {
		does, offered := try(RibbonRemedy{Kind: RemedyGap, Gap: gap}, func(c *ribbonStrip) bool { return c.apart() >= need })
		if offered {
			break
		}
		if does {
			builds++
		}
	}
	return out
}

// worsens is whether the ribbon with these settings has a fault that this one,
// its mesh checked, has not: a wall or a sheet that folds, or a strip that
// passes through itself. It is built no finer than a four-hundredth of its
// size, which is enough to tell.
func (b *surfaceBuild) worsens(s RibbonSettings) bool {
	q := b.q
	q.Ribbon, q.Tolerance = &s, math.Max(q.Tolerance, q.Size/400)
	c := &surfaceBuild{q: q, lim: b.lim, out: &SurfaceSolid{}}
	if c.ribbon(func() float64 { return 0 }) != nil {
		return true
	}
	c.validate()
	passes := map[string]bool{}
	for _, k := range b.checks {
		passes[k.ID] = k.Status == StatusPass
	}
	return slices.ContainsFunc(c.checks, func(k CheckItem) bool {
		return k.Required && k.Status != StatusPass && k.ID != "accuracy" && passes[k.ID]
	})
}

// mend offers the remedies of a seam that failed, once the strip's own faults
// are known.
func (b *surfaceBuild) mend() {
	if b.loose != nil {
		b.out.Ribbon.Remedies = append(b.out.Ribbon.Remedies, b.remedies(b.loose)...)
	}
}

func (b *surfaceBuild) ribbon(phase func() float64) error {
	q, out := b.q, b.out
	r, err := ribbonStripOf(q, *q.Ribbon)
	if err != nil {
		return err
	}
	rb, g, h := r.rb, r.g, r.h
	p, w := g.p, rb.VMax
	rep := &RibbonReport{Loop: rb.Closed, Edge: q.Ribbon.Edge, Width: 2 * w * g.scale, Length: r.length, Twist: rb.Twist, Holonomy: rb.Holonomy, Correction: rb.Correction, Seam: rb.Seam, Remedies: []RibbonRemedy{}, Poses: []RibbonPose{}}
	out.Ribbon = rep
	out.Scale, out.Offset, out.Band = g.scale, g.c.mul(-g.scale), [2]float64{-h / 2, h / 2}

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
	folds := b.ribbonBend(r)
	// The steps round each edge: one chord square, or a half circle's.
	a := 1
	if rep.Edge == EdgeRound {
		a = roundSteps(h, q.Tolerance)
	}
	for round := 0; ; round++ {
		if n := 4 * float64(pg.nu) * float64(pg.nv+a); n > float64(b.lim.Triangles) {
			return fmt.Errorf("%w: the tolerance needs %s triangles, more than the %s a phone's memory holds; raise the tolerance or reduce the size", ErrLimit, grouped(n), grouped(float64(b.lim.Triangles)))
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

	// The seam: corner to corner, or to the one half a turn on.
	var glue func(k, K int) int
	failed := false
	if r.returns() {
		turned, residual, _ := r.meets()
		rep.Turned, rep.Residual = turned, residual
		glue = func(k, K int) int { return k }
		if turned {
			glue = func(k, K int) int { return (k + K/2) % K }
		}
		for k, c := range rings[nu] {
			rep.Mismatch = math.Max(rep.Mismatch, c.sub(rings[0][glue(k, K)]).norm())
		}
		item := CheckItem{ID: "seam", Label: "Seam", Required: true, Evidence: Measured, Value: rep.Mismatch, Limit: q.Tolerance, Status: pass(rep.Mismatch <= q.Tolerance)}
		if item.Status == StatusPass {
			item.Detail = "the ends meet " + map[bool]string{true: "exactly, ", false: fmt.Sprintf("within %s mm, ", mm(rep.Mismatch))}[rep.Mismatch < 1e-6] + map[bool]string{true: "turned over: the two faces run into one another", false: "the same way up"}[turned]
		} else {
			failed, glue = true, nil
			item.Detail = fmt.Sprintf("the ends meet turned by %s°, and their corners miss by %s mm, so they are not joined", mm(rb.Seam*180/math.Pi), mm(rep.Mismatch))
			b.loose = r
			b.mark("seam", r.start, item.Detail)
		}
		b.add(item)
	}
	closed := glue != nil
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
	b.strip = &stripPlaces{n: nu, K: K, arc: make([]float64, nu+1), closed: closed, unjoined: failed, near: rep.Width + h}
	for i := range nu {
		x, _, _, _, _, _ := p.At(pg.node(i, 0).U, 0)
		y, _, _, _, _, _ := p.At(pg.node(i+1, 0).U, 0)
		b.strip.arc[i+1] = b.strip.arc[i] + ev(y).sub(ev(x)).norm()*g.scale
	}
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

// bend looks for places where the curve bends within the sheet
// tighter than the half-width, so that one edge runs backward. At such a
// station the sheet advances least at u* = κ/(κ² + Ω²), with κ the curve's
// bend toward D and Ω the rate D turns about T, where its own radius is at
// most |Ω|/(κ² + Ω²). An untwisted band has none: it folds flat on itself. A
// turning one passes the place like a spiral stair, and prints if its radius
// there is more than the wall's half.
func (r *ribbonStrip) bend() (out struct {
	radius          float64 // the tightest bend within the sheet
	backward, folds bool
	width           float64 // the half-width, in the study's units, at which the folds end
	at              vec3    // and the place that sets it
}) {
	const n = 2048
	g, w := r.g, r.g.p.VMax
	out.radius, out.width = math.Inf(1), math.Inf(1)
	for i := range n + 1 {
		t := g.p.UMin + (g.p.UMax-g.p.UMin)*float64(i)/n
		x, xt, d, _, dt, _ := g.p.At(t, 0)
		v := ev(xt).norm()
		T := ev(xt).unit()
		kappa, omega := -ev(dt).dot(T)/v, ev(dt).dot(T.cross(ev(d)))/v
		out.radius = math.Min(out.radius, g.scale/math.Abs(kappa))
		if math.Abs(kappa)*w < 1 {
			continue
		}
		out.backward = true
		if own := g.scale * math.Abs(omega) / (kappa*kappa + omega*omega); own < r.h/2 {
			out.folds = true
			if bend := 1 / math.Abs(kappa); bend < out.width {
				out.width, out.at = bend, ev(x).sub(g.c).mul(g.scale)
			}
		}
	}
	return out
}

// ribbonBend checks the bend, and for a fold offers the width that ends it,
// 3% inside and cut to three digits.
func (b *surfaceBuild) ribbonBend(r *ribbonStrip) bool {
	w := r.g.p.VMax * r.g.scale
	v := r.bend()
	item := CheckItem{ID: "bend", Label: "Bend within the sheet", Required: true, Evidence: Sampled, Status: StatusPass, Value: v.radius, Limit: w}
	straight := math.IsInf(v.radius, 1) || v.radius > 1e6
	if !straight {
		b.out.Ribbon.Bend = v.radius
	}
	switch {
	case v.folds:
		item.Status = StatusFail
		item.Detail = fmt.Sprintf("the curve bends within the sheet to a radius of %s mm, less than the %s mm half-width: the strip folds over itself", mm(v.radius), mm(w))
		item.Hint = "Narrow the ribbon, or turn it with the twist or the study's starting angle."
		b.mark("bend", v.at, item.Detail)
		width := 0.97 * v.width
		digit := math.Pow(10, math.Floor(math.Log10(width))-2)
		width, _ = strconv.ParseFloat(strconv.FormatFloat(math.Floor(width/digit)*digit, 'g', 6, 64), 64)
		s := *b.q.Ribbon
		s.Width = &width
		if c, err := ribbonStripOf(b.q, s); err == nil && !c.bend().folds {
			b.out.Ribbon.Remedies = append(b.out.Ribbon.Remedies, RibbonRemedy{Kind: RemedyWidth, Width: width})
		}
	case v.backward:
		item.Status = StatusWarn
		item.Required = false
		item.Detail = fmt.Sprintf("an edge runs backward round a bend of %s mm; the twist carries it past itself", mm(v.radius))
	case straight:
		item.Value = 0
		item.Detail = "the curve never bends within the sheet"
	default:
		item.Detail = fmt.Sprintf("the curve's tightest bend within the sheet, %s mm, is wider than the %s mm half-width", mm(v.radius), mm(w))
	}
	b.add(item)
	return v.folds
}

// stripPlaces reads a strip's triangles as places along it, to tell apart the
// ways it can meet itself: n stations of K corners, two triangles each, then
// the sealed ends; the length along the curve to each station; and how near,
// along it, two places are one neighborhood. Unjoined says that its ends are
// at one place and were not joined.
type stripPlaces struct {
	n, K             int
	arc              []float64
	closed, unjoined bool
	near             float64
	met              [][2]int32
	more             bool // it meets itself in more pairs than are kept
	overlaps         []vec3
	seams, folds     int
}

// meet keeps a pair of triangles that meet, a million at most: a strip folded
// over and over meets itself everywhere.
func (s *stripPlaces) meet(a, b int32) {
	if s.more = len(s.met) == 1_000_000; !s.more {
		s.met = append(s.met, [2]int32{a, b})
	}
}

func (s *stripPlaces) station(t int32, triangles int) int {
	walls := 2 * s.K * s.n
	switch i := int(t); {
	case i < walls:
		return i / (2 * s.K)
	case i < walls+(triangles-walls)/2:
		return 0
	}
	return s.n
}

// sort tells each pair of triangles that meet: the ends left unjoined at the
// seam, a fold of one stretch on itself, or an overlap of two. The overlaps
// are gathered into places through the triangles they share, since a crossing
// runs on from one to the next, each at the pair nearest its middle.
func (s *stripPlaces) sort(m *Mesh) {
	total := s.arc[s.n]
	parent := map[int32]int32{}
	var find func(int32) int32
	find = func(v int32) int32 {
		if p, ok := parent[v]; ok && p != v {
			parent[v] = find(p)
			return parent[v]
		}
		parent[v] = v
		return v
	}
	var pairs [][2]int32
	for _, p := range s.met {
		d := math.Abs(s.arc[s.station(p[0], len(m.T)/3)] - s.arc[s.station(p[1], len(m.T)/3)])
		switch {
		case s.unjoined && total-d < s.near:
			s.seams++
		case d < s.near, s.closed && total-d < s.near:
			s.folds++
		default:
			pairs = append(pairs, p)
			parent[find(p[0])] = find(p[1])
		}
	}
	center := func(p [2]int32) vec3 {
		var c vec3
		for _, t := range p {
			for k := range int32(3) {
				c = c.add(m.vertex(m.T[3*t+k]))
			}
		}
		return c.mul(1. / 6)
	}
	type place struct {
		sum vec3
		n   int
	}
	places := map[int32]*place{}
	var roots []int32
	for _, p := range pairs {
		root := find(p[0])
		if places[root] == nil {
			places[root] = &place{}
			roots = append(roots, root)
		}
		places[root].sum, places[root].n = places[root].sum.add(center(p)), places[root].n+1
	}
	for _, root := range roots {
		mid, best, at := places[root].sum.mul(1/float64(places[root].n)), math.Inf(1), vec3{}
		for _, p := range pairs {
			if c := center(p); find(p[0]) == root && c.sub(mid).norm() < best {
				best, at = c.sub(mid).norm(), c
			}
		}
		s.overlaps = append(s.overlaps, at)
	}
}

// overlap is the check that the strip never runs through itself.
func (b *surfaceBuild) overlap(unresolved bool) {
	n := len(b.strip.overlaps)
	item := CheckItem{ID: "overlap", Label: "Overlap", Required: true, Evidence: Measured, Value: float64(n), Status: pass(n == 0), Detail: "the strip passes through itself nowhere"}
	switch {
	case n > 0:
		item.Detail = "the strip passes through itself in one place"
		if n > 1 {
			item.Detail = fmt.Sprintf("the strip passes through itself in %d places", n)
		}
		item.Hint = "Narrow the ribbon, thin it, or change its twist."
		for _, at := range b.strip.overlaps {
			b.mark("overlap", at, "the strip passes through itself here")
		}
	case unresolved:
		item.Status, item.Detail = StatusUnresolved, "it meets itself in too many places to sort"
	}
	b.add(item)
}

// massOf is the closed meshes' volume and center of mass, taken as solid.
func massOf(ms ...*Mesh) (volume float64, center vec3) {
	for _, m := range ms {
		for t := 0; t < len(m.T); t += 3 {
			p, q, r := m.vertex(m.T[t]), m.vertex(m.T[t+1]), m.vertex(m.T[t+2])
			v := p.dot(q.cross(r)) / 6
			volume, center = volume+v, center.add(p.add(q).add(r).mul(v/4))
		}
	}
	return volume, center.mul(1 / volume)
}

// tips is the least tilt, in degrees, that puts the center of mass of what
// stands on the bed past the outline of its bases, or of what of it rests on
// the bed without any; negative where it is past it already.
func tips(m *Mesh, bases []SurfaceBaseReport, parts []*Mesh) float64 {
	var rests [][2]float64
	for _, r := range bases {
		for k := range 360 {
			s, c := math.Sincos(float64(k) * math.Pi / 180)
			rests = append(rests, [2]float64{r.Center[0] + r.Outer*c, r.Center[1] + r.Outer*s})
		}
	}
	if len(bases) == 0 {
		for i := 0; i < len(m.V); i += 3 {
			if m.V[i+2] <= restBand {
				rests = append(rests, [2]float64{m.V[i], m.V[i+1]})
			}
		}
	}
	_, mass := massOf(append([]*Mesh{m}, parts...)...)
	return math.Atan2(inside(rests, [2]float64{mass[0], mass[1]}), mass[2]) * 180 / math.Pi
}

// holding is the least margin of the base, in half millimeters up to 50 mm,
// that the placed, unlifted ribbon stands on through a degree more than
// leastTip, and whether there is one. A wider base always holds better.
func holding(m *Mesh, base SurfaceBase, eps float64) (SurfaceBase, bool) {
	from := int(math.Ceil(2 * base.Margin))
	k := sort.Search(101-from, func(k int) bool {
		on, stood := base, &Mesh{V: slices.Clone(m.V), T: m.T}
		on.Margin = float64(from+k) / 2
		bases, parts, _, _ := standOnBases(stood, &on, eps)
		return tips(stood, bases, parts) >= leastTip+1
	})
	if from+k > 100 {
		return base, false
	}
	base.Margin = float64(from+k) / 2
	return base, true
}

// stand finds how far the placed ribbon tips before it falls. It counts the
// ribbon and its bases as solid, and no supports: a note, never a verdict. One
// that would fall from a pose it was asked to keep is offered the least margin
// that holds it.
func (b *surfaceBuild) stand() {
	tip := tips(b.mesh, b.out.Bases, b.parts)
	b.out.Ribbon.Tip = tip
	item := CheckItem{ID: "stand", Label: "How it stands", Evidence: Estimated, Value: tip, Limit: leastTip, Status: StatusPass,
		Detail: fmt.Sprintf("once its supports are off it tips past %.0f°", tip)}
	switch {
	case tip >= leastTip:
	case len(b.parts) == 0 && b.q.Orientation != OrientAuto:
		// Lying down it only settles.
		item.Detail = "it rests on a few places and settles as it likes once its supports are off"
	default:
		item.Status = StatusWarn
		if tip <= 0 {
			item.Detail = "its weight is not over what it stands on, so it does not keep this pose once its supports are off"
		}
		item.Hint = "Stand it on a wider base. This is advice: it never stops a print."
		base := SurfaceBase{Kind: BaseDisk, Thickness: 3, Sink: 2}
		if b.q.Base != nil {
			base = *b.q.Base
		}
		m := &Mesh{V: slices.Clone(b.mesh.V), T: b.mesh.T}
		for i := 2; i < len(m.V); i += 3 {
			m.V[i] -= b.out.Lowest
		}
		if on, ok := holding(m, base, b.q.Tolerance); ok {
			b.out.Ribbon.Remedies = append(b.out.Ribbon.Remedies, RibbonRemedy{Kind: RemedyBase, Margin: on.Margin})
		}
	}
	b.add(item)
}

// inside is how far q lies within the convex hull of the points, from its
// nearest side; negative outside.
func inside(points [][2]float64, q [2]float64) float64 {
	slices.SortFunc(points, func(a, b [2]float64) int { return slices.Compare(a[:], b[:]) })
	turn := func(a, b, c [2]float64) float64 { return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]) }
	var hull [][2]float64
	half := func() {
		from := len(hull)
		for _, p := range points {
			for len(hull) >= from+2 && turn(hull[len(hull)-2], hull[len(hull)-1], p) <= 0 {
				hull = hull[:len(hull)-1]
			}
			hull = append(hull, p)
		}
		hull = hull[:len(hull)-1]
	}
	half()
	slices.Reverse(points)
	half()
	least := math.Inf(1)
	for i, a := range hull {
		c := hull[(i+1)%len(hull)]
		if l := math.Hypot(c[0]-a[0], c[1]-a[1]); l > 0 {
			least = math.Min(least, turn(a, c, q)/l)
		}
	}
	if math.IsInf(least, 1) {
		return 0
	}
	return least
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
