package shorten

// Which of a shrinking loop's outlines lie inside which (#782, #783).
//
// The flow moves an outline inward only where it is convex. Where it is
// concave the outline moves outward, so a loop with a notch crosses its own
// near future although its area always falls. Two outlines may therefore be
// stacked as filled terraces only when the later one is shown to lie strictly
// inside the earlier one, by more than either is uncertain.
//
// Both outlines are closed polygons. They are disjoint by a gap d > 0 when no
// two edges come closer than d; one vertex then decides which side the whole
// later outline lies on. Each polygon lies within its own uncertainty of the
// outline it stands for, so a gap above the two uncertainties together holds
// for the outlines themselves. Containment is transitive: outlines nested one
// to the next are all nested.

import (
	"math"
	"strconv"
	"time"
)

// The relations of a later outline to an earlier one.
const (
	NestInside  = "inside"  // strictly inside, by more than the need
	NestClose   = "close"   // disjoint and inside, but by no more than the need
	NestCross   = "cross"   // some of it outside, or meeting it
	NestOutside = "outside" // disjoint and not inside
)

// Nesting is how a later outline lies in an earlier one.
type Nesting struct {
	Relation string `json:"relation"`
	// Gap is the least distance between the two polygons, 0 where they meet,
	// and At the later outline's end of it, or where they first cross.
	Gap float64    `json:"gap"`
	At  [2]float64 `json:"at"`
	// Beyond is how far the later outline's vertices reach outside the
	// earlier outline at most, and Outside the share of its length there.
	Beyond  float64 `json:"beyond,omitempty"`
	Outside float64 `json:"outside,omitempty"`
}

// Nest compares two counterclockwise outlines. need is the uncertainty of the
// two together, in their own units.
func Nest(earlier, later Contour, need float64) Nesting {
	tree := newEdgeTree(earlier.X, earlier.Y)
	r := Nesting{Gap: math.Inf(1)}
	n := len(later.X)
	crossed := false
	out, total := 0.0, 0.0
	was := insidePolygon(earlier.X, earlier.Y, later.X[0], later.Y[0])
	first := was
	for i := range n {
		j := (i + 1) % n
		ax, ay, bx, by := later.X[i], later.Y[i], later.X[j], later.Y[j]
		d, meets := tree.nearest(ax, ay, bx, by, r.Gap)
		if meets && !crossed {
			crossed = true
			r.Gap, r.At = 0, [2]float64{ax, ay}
		} else if d < r.Gap {
			r.Gap, r.At = d, [2]float64{ax, ay}
		}
		now := was
		if meets {
			now = insidePolygon(earlier.X, earlier.Y, bx, by)
		}
		l := math.Hypot(bx-ax, by-ay)
		total += l
		if !was {
			out += l / 2
			far, _ := tree.nearest(ax, ay, ax, ay, math.Inf(1))
			r.Beyond = math.Max(r.Beyond, far)
		}
		if !now {
			out += l / 2
		}
		was = now
	}
	r.Outside = out / total
	switch {
	case crossed:
		r.Relation = NestCross
	case !first:
		r.Relation = NestOutside
	case !(r.Gap > need):
		r.Relation = NestClose
	default:
		r.Relation = NestInside
	}
	return r
}

// insidePolygon is the even-odd rule with half-open edges.
func insidePolygon(x, y []float64, px, py float64) bool {
	in := false
	n := len(x)
	for i, j := 0, n-1; i < n; j, i = i, i+1 {
		if (y[i] > py) != (y[j] > py) && px < (x[j]-x[i])*(py-y[i])/(y[j]-y[i])+x[i] {
			in = !in
		}
	}
	return in
}

// edgeTree holds a closed polygon's edges under nested boxes: node k has
// children 2k and 2k+1, and the leaves, from size on, hold edgesPerLeaf
// edges each in the polygon's order.
type edgeTree struct {
	x, y []float64
	size int
	box  [][4]float64 // x0, y0, x1, y1
}

const edgesPerLeaf = 4

func newEdgeTree(x, y []float64) *edgeTree {
	leaves := pow2((len(x) + edgesPerLeaf - 1) / edgesPerLeaf)
	t := &edgeTree{x: x, y: y, size: leaves, box: make([][4]float64, 2*leaves)}
	n := len(x)
	for k := range t.box {
		t.box[k] = [4]float64{math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)}
	}
	for i := range n {
		b := &t.box[leaves+i/edgesPerLeaf]
		j := (i + 1) % n
		b[0], b[1] = min(b[0], x[i], x[j]), min(b[1], y[i], y[j])
		b[2], b[3] = max(b[2], x[i], x[j]), max(b[3], y[i], y[j])
	}
	for k := leaves - 1; k > 0; k-- {
		a, b := t.box[2*k], t.box[2*k+1]
		t.box[k] = [4]float64{min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])}
	}
	return t
}

// nearest is the segment's distance from the polygon's edges when that is
// below limit, or else limit, and whether it meets one.
func (t *edgeTree) nearest(ax, ay, bx, by, limit float64) (d float64, meets bool) {
	x0, y0, x1, y1 := min(ax, bx), min(ay, by), max(ax, bx), max(ay, by)
	away := func(k int) float64 {
		b := t.box[k]
		return math.Hypot(max(0, b[0]-x1, x0-b[2]), max(0, b[1]-y1, y0-b[3]))
	}
	d = limit
	n := len(t.x)
	var visit func(k int)
	visit = func(k int) {
		// An edge that meets the segment is found whatever the limit.
		if a := away(k); a > 0 && a >= d {
			return
		}
		if k < t.size {
			l, r := 2*k, 2*k+1
			if away(r) < away(l) {
				l, r = r, l
			}
			visit(l)
			visit(r)
			return
		}
		from := (k - t.size) * edgesPerLeaf
		for i := from; i < min(n, from+edgesPerLeaf); i++ {
			j := (i + 1) % n
			cx, cy, dx, dy := t.x[i], t.y[i], t.x[j], t.y[j]
			if segmentsMeet(ax, ay, bx, by, cx, cy, dx, dy) {
				d, meets = 0, true
				continue
			}
			e := min(pointSegment(ax, ay, cx, cy, dx, dy), pointSegment(bx, by, cx, cy, dx, dy),
				pointSegment(cx, cy, ax, ay, bx, by), pointSegment(dx, dy, ax, ay, bx, by))
			d, meets = min(d, e), meets || e == 0
		}
	}
	visit(1)
	return d, meets
}

// segmentsMeet reports whether two segments properly cross. Segments that
// only touch lie at distance 0, which nearest counts as meeting.
func segmentsMeet(ax, ay, bx, by, cx, cy, dx, dy float64) bool {
	o := func(px, py, qx, qy, rx, ry float64) float64 {
		return (qx-px)*(ry-py) - (qy-py)*(rx-px)
	}
	return o(ax, ay, bx, by, cx, cy)*o(ax, ay, bx, by, dx, dy) < 0 &&
		o(cx, cy, dx, dy, ax, ay)*o(cx, cy, dx, dy, bx, by) < 0
}

// Trace is an evolution's outlines at chosen times, in the source's own fixed
// frame, with what nests in what.
//
// A time is kept twice: as T, the flow's physical time, a length squared in
// the source's units, and as a share of the extinction time A₀/2π, which the
// frozen source alone sets. Neither depends on the solver. The film's last
// time does, and so would a motion's progress, which is a share of it.
type Trace struct {
	Extinction float64   `json:"extinction"`
	Area0      float64   `json:"area0"`
	End        float64   `json:"end"`
	Outlines   []Contour `json:"outlines"`
	// Errors bound each polygon's distance from the outline it stands for:
	// an estimate, not a proof (uncertainty).
	Errors []float64 `json:"errors"`
	// Steps compares each outline with the one before it, Steps[k] being
	// outline k + 1 in outline k.
	Steps []Nesting `json:"steps"`
	// Nested says every step is strictly inside.
	Nested bool `json:"nested"`
	// Admission is a user loop's.
	Admission *Admission `json:"admission,omitempty"`
}

// maxTraceTimes bounds one trace, as an engraving's members are bounded.
const maxTraceTimes = 64

// Tracer keeps a loop's evolution, and the one its errors are judged against
// once that is needed, so that each is solved once.
type Tracer struct {
	q      FrameRequest
	film   Evolution
	head   Reply
	others []companion
	// Report, when set, hears of each solve before it starts.
	Report func(Progress)
	took   time.Duration // the first solve's
}

// Progress is one of a tracer's solves about to start, counted from 1, and about
// how many seconds it and the rest will take, 0 before any has been timed.
type Progress struct {
	Step int     `json:"step"`
	Of   int     `json:"of"`
	Left float64 `json:"left"`
}

// companion is the same loop solved with one thing coarser or finer.
type companion struct {
	film Evolution
	head Reply
}

// NewTracer evolves q's loop.
func NewTracer(q FrameRequest) (*Tracer, error) {
	film, err := q.Evolve()
	if err != nil {
		return nil, err
	}
	head, err := film.Frames(nil)
	return &Tracer{q: q, film: film, head: head}, err
}

// NewPrintTracer evolves q's loop for a print, whose outlines must lie closer to
// the flow's than a drawing's: a seed on twice its nodes, whose edges are then
// four times closer to it, and a drawn outline, whose solver is first order in
// time, by half its usual step. An outline whose finer solve meets the solver's
// work limit is followed at its usual step.
func NewPrintTracer(q FrameRequest, report func(Progress)) (*Tracer, error) {
	x := &Tracer{q: q, Report: report}
	solve := q.Evolve
	of := 3
	switch l := q.Loop; {
	case q.Bloom != nil && q.Convex == nil && l == nil:
		if err := validateBloom(*q.Bloom); err != nil {
			return nil, err
		}
		b := *q.Bloom
		b.Nodes *= 2
		x.q.Bloom = &b
		solve = func() (Evolution, error) { return solveBloom(b) }
	case q.Convex != nil && q.Bloom == nil && l == nil:
		if err := validate(*q.Convex); err != nil {
			return nil, err
		}
		c := *q.Convex
		c.Nodes *= 2
		x.q.Convex = &c
		solve = func() (Evolution, error) { return solveConvex(c) }
	case l != nil && len(l.Loop.Points) > 0 && l.Tau == 0:
		finer := *l
		finer.Tau = bgnTau / 2
		solve = func() (Evolution, error) {
			film, err := SolveLoop(finer)
			if err == nil {
				if head, _ := film.Frames(nil); head.Stop != "work" {
					x.q.Loop = &finer
					return film, nil
				}
			}
			return q.Evolve()
		}
	case l != nil:
		of = 1 // unless its corners need the polygon solver
	}
	x.tell(1, of, 0)
	from := time.Now()
	var err error
	if x.film, err = solve(); err != nil {
		return nil, err
	}
	x.took = time.Since(from)
	x.head, err = x.film.Frames(nil)
	return x, err
}

func (x *Tracer) tell(step, of int, left float64) {
	if x.Report != nil {
		x.Report(Progress{step, of, left})
	}
}

// TraceTimes is a new Tracer's Trace.
func (q FrameRequest) TraceTimes(shares []float64) (*Trace, error) {
	tr, err := NewTracer(q)
	if err != nil {
		return nil, err
	}
	return tr.Trace(shares)
}

// Trace compares the loop's outlines at the given shares of the extinction
// time, ascending.
func (x *Tracer) Trace(shares []float64) (*Trace, error) {
	if len(shares) == 0 || len(shares) > maxTraceTimes {
		return nil, field("times", "Choose 1 to %d times.", maxTraceTimes)
	}
	film, head := x.film, x.head
	times := make([]float64, len(shares))
	for i, s := range shares {
		if !(s >= 0) || i > 0 && !(s > shares[i-1]) {
			return nil, field(timeField(i), "Times must rise from 0 on.")
		}
		times[i] = s * head.Extinction
		if times[i] > head.End {
			return nil, field(timeField(i), "This loop is followed to %.4g of its extinction time (%s).", math.Floor(1e4*head.End/head.Extinction)/1e4, head.Stop)
		}
	}
	r, err := timed(film, head, times)
	if err != nil {
		return nil, err
	}
	tr := &Trace{Extinction: r.Extinction, Area0: r.Area0, End: r.End, Outlines: r.Contours, Admission: r.Admission, Nested: true}
	if tr.Errors, err = x.uncertainty(r); err != nil {
		return nil, err
	}
	for i := 1; i < len(r.Contours); i++ {
		n := Nest(r.Contours[i-1], r.Contours[i], tr.Errors[i-1]+tr.Errors[i])
		tr.Steps = append(tr.Steps, n)
		tr.Nested = tr.Nested && n.Relation == NestInside
	}
	return tr, nil
}

// timed samples a film at physical times. The polygon solver is first order in
// time, and nearly all of its error is in the clock: the outline is right, but
// late. The area an outline encloses falls at exactly 2π per unit of time, and
// a polygon's own area is exact, so its film is read where the area is
// A₀ − 2πt. The other solvers' clocks are better than their polygons' areas,
// and are read as they are.
func timed(film Evolution, head Reply, times []float64) (Reply, error) {
	if head.Admission == nil || head.Admission.Solver != "bgn" {
		return film.Frames(times)
	}
	out := head
	for i, t := range times {
		at := t
		var c Contour
		for range 12 {
			r, err := film.Frames([]float64{at})
			if err != nil {
				return Reply{}, err
			}
			c = r.Contours[0]
			late := (c.Area - (head.Area0 - 2*math.Pi*t)) / (2 * math.Pi)
			if t == 0 || math.Abs(late) <= 1e-9*head.Extinction {
				break
			}
			if at+late > head.End && at >= head.End {
				return Reply{}, field(timeField(i), "This time is too near the loop's end to follow.")
			}
			at = max(0, min(at+late, head.End))
		}
		c.T = t
		out.Contours = append(out.Contours, c)
	}
	return out, nil
}

func timeField(i int) string { return "times." + strconv.Itoa(i) }

// uncertainty estimates how far each outline of r may lie from the one it
// stands for: twice the sum of
//
//   - its edges' sag, an edge times its ends' turn over 8, for the curve the
//     polygon samples;
//   - its distance from the same outline solved with steps twice as long, about
//     its own error in time for a solver first order in time, and more for one
//     of higher order;
//   - its distance from the same outline solved on twice as many nodes, three
//     quarters of its own error in space for a solver second order in space.
//
// The two solves are kept apart, since errors in time and space can cancel.
// The area law is no substitute either: it is exact for the enclosed area, so
// errors of opposite signs around the loop cancel in it.
func (x *Tracer) uncertainty(r Reply) ([]float64, error) {
	out := make([]float64, len(r.Contours))
	points := x.q.Loop != nil && len(x.q.Loop.Loop.Points) > 0
	var times []float64
	for i, c := range r.Contours {
		if c.T > 0 || !points {
			out[i] = 2 * edgeSag(c)
		}
		if c.T > 0 {
			times = append(times, c.T)
		}
	}
	if len(times) == 0 {
		return out, nil // the source itself
	}
	if x.others == nil {
		if err := x.accompany(); err != nil {
			return nil, err
		}
	}
	first := len(r.Contours) - len(times)
	for _, o := range x.others {
		for i, t := range times {
			if t > o.head.End {
				if o.head.End < nearExtinction*o.head.Extinction {
					return nil, field(timeField(first+i), "This outline's accuracy can be judged only to %.4g of the loop's extinction time: a finer solve stopped there (%s).", math.Floor(1e4*o.head.End/o.head.Extinction)/1e4, o.head.Stop)
				}
				return nil, field(timeField(first+i), "This time is too near the loop's end to say how far its outline can be trusted.")
			}
		}
		other, err := timed(o.film, o.head, times)
		if err != nil {
			return nil, err
		}
		for i := range times {
			out[first+i] += 2 * outlineDistance(r.Contours[first+i], other.Contours[i])
		}
	}
	return out, nil
}

// accompany solves the loop again, for uncertainty.
func (x *Tracer) accompany() error {
	add := func(film Evolution, err error) error {
		if err != nil {
			return err
		}
		head, err := film.Frames(nil)
		x.others = append(x.others, companion{film, head})
		return err
	}
	// The steps twice as long take half the first solve's time, and the nodes
	// twice as many double their own.
	first, second := x.took.Seconds()/2, 2*x.took.Seconds()
	if x.q.Loop != nil {
		second = x.took.Seconds()
	}
	both := func(steps, nodes func() (Evolution, error)) error {
		x.tell(2, 3, first+second)
		if err := add(steps()); err != nil {
			return err
		}
		x.tell(3, 3, second)
		return add(nodes())
	}
	q := x.q
	switch {
	case q.Bloom != nil:
		steps, nodes := *q.Bloom, *q.Bloom
		steps.Tau *= 2
		nodes.Nodes *= 2
		return both(func() (Evolution, error) { return solveBloom(steps) }, func() (Evolution, error) { return solveBloom(nodes) })
	case q.Convex != nil:
		steps, nodes := *q.Convex, *q.Convex
		steps.Tau *= 2
		nodes.Nodes *= 2
		return both(func() (Evolution, error) { return solveConvex(steps) }, func() (Evolution, error) { return solveConvex(nodes) })
	case x.head.Admission.Solver != "bgn":
		return nil // spectral in space, and each step held to 1e-9 of the loop
	}
	steps := *q.Loop
	steps.Solver = "bgn"
	if steps.Tau == 0 {
		steps.Tau = bgnTau
	}
	nodes := steps
	steps.Tau *= 2
	// As many again, or as many as the solver holds. The nodes' errors are the
	// smaller, and longer steps show them as well.
	nodes.Tau *= 2
	nodes.Nodes = min(2*x.head.Admission.Nodes, bgnTo*3/4)
	return both(func() (Evolution, error) { return SolveLoop(steps) }, func() (Evolution, error) { return SolveLoop(nodes) })
}

// bgnTau is the polygon solver's default step factor (bgn.go).
const bgnTau = 0.0025

// edgeSag is the most a smooth curve through the polygon's vertices, turning
// as it does, departs from an edge.
func edgeSag(c Contour) float64 {
	n, top := len(c.X), 0.0
	turn := func(i int) float64 {
		a, b := (i+n-1)%n, (i+1)%n
		ux, uy, vx, vy := c.X[i]-c.X[a], c.Y[i]-c.Y[a], c.X[b]-c.X[i], c.Y[b]-c.Y[i]
		return math.Abs(math.Atan2(ux*vy-uy*vx, ux*vx+uy*vy))
	}
	last := turn(0)
	for i := range n {
		b := (i + 1) % n
		next := turn(b)
		top = max(top, math.Hypot(c.X[b]-c.X[i], c.Y[b]-c.Y[i])*max(last, next)/8)
		last = next
	}
	return top
}

// outlineDistance is the larger distance from either polygon's vertices to
// the other.
func outlineDistance(a, b Contour) float64 {
	far := func(p, q Contour) float64 {
		t, worst := newEdgeTree(q.X, q.Y), 0.0
		for i := range p.X {
			d, _ := t.nearest(p.X[i], p.Y[i], p.X[i], p.Y[i], math.Inf(1))
			worst = max(worst, d)
		}
		return worst
	}
	return max(far(a, b), far(b, a))
}

// Inside reports whether a point lies inside an outline.
func Inside(c Contour, x, y float64) bool { return insidePolygon(c.X, c.Y, x, y) }

// DistanceTo returns the distance of a point from an outline.
func DistanceTo(c Contour) func(x, y float64) float64 {
	t := newEdgeTree(c.X, c.Y)
	return func(x, y float64) float64 {
		d, _ := t.nearest(x, y, x, y, math.Inf(1))
		return d
	}
}

// Milestones are the times that decide what may be filled, as shares of the
// extinction time: the film's end; Inward, from which every point only moves
// inward, so that all later outlines nest; and After, the first time whose
// outline lies inside the one at the share asked for by more than gap, 0 when
// none does.
//
// Whole says the film was followed to near its extinction. Without it a 0 says
// only that no such time comes before End, where Stop names what ended it.
type Milestones struct {
	Whole  bool    `json:"whole"`
	Stop   string  `json:"stop"`
	End    float64 `json:"end"`
	Inward float64 `json:"inward"`
	After  float64 `json:"after"`
}

// Milestones finds them to within a thousandth, on a film sampled at
// milestonePlaces even steps of a round loop's radius.
func (x *Tracer) Milestones(share, gap float64) (Milestones, error) {
	film, r := x.film, x.head
	var err error
	at := func(s float64) (Contour, error) {
		f, err := film.Frames([]float64{min(s*r.Extinction, r.End)})
		if err != nil {
			return Contour{}, err
		}
		return f.Contours[0], nil
	}
	m := Milestones{End: r.End / r.Extinction, Stop: r.Stop}
	m.Whole = m.End >= nearExtinction
	first := func(from float64, ok func(Contour) bool) (float64, error) {
		place := func(i int) float64 {
			f := 1 - float64(i)/milestonePlaces
			return from + (m.End-from)*(1-f*f)
		}
		for i := range milestonePlaces + 1 {
			c, err := at(place(i))
			if err != nil {
				return 0, err
			}
			if !ok(c) {
				continue
			}
			if i == 0 {
				return from, nil
			}
			lo, hi := place(i-1), place(i)
			for hi-lo > 1e-3 {
				mid := (lo + hi) / 2
				if c, err = at(mid); err != nil {
					return 0, err
				}
				if ok(c) {
					hi = mid
				} else {
					lo = mid
				}
			}
			return hi, nil
		}
		return 0, nil
	}
	if m.Inward, err = first(0, func(c Contour) bool { return turnsInward(c) }); err != nil {
		return m, err
	}
	start, err := at(share)
	if err != nil {
		return m, err
	}
	m.After, err = first(share, func(c Contour) bool { return Nest(start, c, gap).Relation == NestInside })
	return m, err
}

// StartsInward says the loop only moves inward from the first.
func (x *Tracer) StartsInward() bool {
	r, err := x.film.Frames([]float64{0})
	return err == nil && turnsInward(r.Contours[0])
}

const milestonePlaces = 64

// Admission is a user loop's, nil for a seed.
func (x *Tracer) Admission() *Admission { return x.head.Admission }

// nearExtinction is the share of the extinction time past which a film counts
// as followed to its end: the loop has a tenth of its radius left. Every
// solver's own floor lies beyond it.
const nearExtinction = 0.99

// Followed is the share of the extinction time the film reaches, and what
// ended it.
func (x *Tracer) Followed() (share float64, stop string) {
	return x.head.End / x.head.Extinction, x.head.Stop
}

// turnsInward reports a polygon with no turn to the right, but for a
// rounding error's along a straight edge.
func turnsInward(c Contour) bool {
	n := len(c.X)
	for i := range n {
		j, k := (i+1)%n, (i+2)%n
		ux, uy, vx, vy := c.X[j]-c.X[i], c.Y[j]-c.Y[i], c.X[k]-c.X[j], c.Y[k]-c.Y[j]
		if ux*vy-uy*vx < -1e-12*(ux*ux+uy*uy+vx*vx+vy*vy) {
			return false
		}
	}
	return true
}
