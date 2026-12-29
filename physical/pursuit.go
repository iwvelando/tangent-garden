package physical

// A planar pursuit that climbs in time (#786): every pursuer's path is a raised
// line, and every line is as high as the chase's one clock says,
//
//	z(t) = floor + low + (high − low)·(t − t₀)/(t₁ − t₀),
//
// from the starting frame t₀ to the time t₁ that stands at the high rise. So all
// the pursuers of a moment stand at one height, however far each has run.
//
// The arms are chains of stretches (climbStroke), read from the solver's own
// state between its steps, never from the drawing's samples, until position is
// within the tolerance between their ends. Height is in proportion to time, and
// each runs at one speed, so it is straight along a stretch.
//
// Nothing is drawn past the last moment computed. Where the chase stops with the
// pursuers apart, the arms end apart, and no summit is made up between them.
// Docs: docs/mathematics.md, A chase in relief.

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"

	"tangentgarden/engine"
)

// How a chase in relief ends.
const (
	// ChaseCaptured is a pursuer within the capture distance of its target.
	ChaseCaptured = "capture"
	// ChaseCut is the end asked for, with the chase still running.
	ChaseCut = "cut"
	// ChaseDomain is the end of the study's domain, likewise.
	ChaseDomain = "domain"
	// ChaseExhausted is where the solver ran out of steps.
	ChaseExhausted = "exhausted"
)

const (
	// chaseMoments is how many even steps of time a report follows the chase by.
	chaseMoments = 400
	// chaseFraming is how many even steps of time frame it: an arm's farthest
	// point lies between two of them by the bulge of a stretch 1/2000 of it long.
	chaseFraming = 2000
	// chaseSpans is the even steps it is read by before any is halved, so that a
	// loop is not taken for its chord.
	chaseSpans = 64
	// chaseDepth halves one of those to the last bits of the time.
	chaseDepth = 44
	// chaseApart is how closely arms are read where they may touch, in
	// millimeters.
	chaseApart = 0.2
	// chasePost is the least length of a post's stretch, in millimeters, where the
	// tolerance allows it.
	chasePost = 0.01
)

// ChaseReport is what a chase in relief is. Times are the study's, lengths in
// millimeters on the plaque unless said otherwise, and pursuers count from 0.
//
//   - From stands low and To high; End is the last moment drawn, and Known the
//     last computed.
//   - Stop says why it ends there, and Pair which pursuer is nearest its target
//     then, Gap apart.
//   - Spread is the farthest two arms' ends lie apart. Together says that every
//     two print as one, closer than a line is wide. The polygon the pursuers form
//     never grows, so whatever came later would stay inside it.
//   - MeetsBy, for equal speeds, is the latest time by which all would have met
//     (engine.ChaseRun). Nothing is drawn of it.
//   - Solver is the most two solutions of the chase, one at a looser tolerance,
//     differ over what is drawn.
//   - Contact is the lowest place where two arms' sides touch.
//
// Moments is chaseMoments + 1 rows of the time, the height the clock gives, and
// for each pursuer its place, the highest arm's top over it and the solid's own;
// both NaN outside the disk. It travels with the mesh.
type ChaseReport struct {
	From     float64       `json:"from"`
	To       float64       `json:"to"`
	End      float64       `json:"end"`
	Known    float64       `json:"known"`
	Stop     string        `json:"stop"`
	Pair     [2]int        `json:"pair"`
	Gap      float64       `json:"gap"`
	Spread   float64       `json:"spread"`
	Together bool          `json:"together"`
	MeetsBy  *float64      `json:"meetsBy,omitempty"`
	Solver   float64       `json:"solver"`
	Arms     []ChaseArm    `json:"arms"`
	Contact  *ChaseContact `json:"contact,omitempty"`
	Moments  []float64     `json:"-"`
	peak     float64
}

// ChaseArm is one pursuer's: its speed and how far it ran, in the study's units,
// and that in millimeters; its top at the end; the share of it inside the disk
// that no higher arm covers; whether the disk cut it; and whether it moved too
// little to be a line, and stands as a post at the last moment's height.
type ChaseArm struct {
	Speed    float64 `json:"speed"`
	Distance float64 `json:"distance"`
	Length   float64 `json:"length"`
	Top      float64 `json:"top"`
	Shown    float64 `json:"shown"`
	Cut      bool    `json:"cut,omitempty"`
	Post     bool    `json:"post,omitempty"`
}

// ChaseContact is where two arms touch: the lower one, the other, and the lower
// one's time, place and top.
type ChaseContact struct {
	Arms [2]int     `json:"arms"`
	T    float64    `json:"t"`
	At   [2]float64 `json:"at"`
	Top  float64    `json:"top"`
}

func (c *Climb) validateChase(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	if q.Source.Kind != PlanarPursuit && q.Source.Kind != PlanarFlow {
		if c.From != nil {
			return bad("climb.from", "Only a pursuit's arms or a vector field's lines rise from a starting time.")
		}
		if c.To != nil {
			return bad("climb.to", "Only a pursuit's arms or a vector field's lines rise to an ending time.")
		}
		return nil
	}
	finite := func(v *float64) bool { return v == nil || math.Abs(*v) <= math.MaxFloat64 }
	switch {
	case c.Order != "" && q.Source.Kind == PlanarPursuit:
		return bad("climb.order", "A pursuit's arms rise in time, not in an order.")
	case !finite(c.From):
		return bad("climb.from", "The starting time must be a finite number.")
	case !finite(c.To):
		return bad("climb.to", "The ending time must be a finite number.")
	case c.From != nil && c.To != nil && !(*c.To > *c.From):
		return bad("climb.to", "The ending time must come after the starting time.")
	}
	return nil
}

// pursued is a request's chase, solved and placed.
type pursued struct {
	run      *engine.ChaseRun
	from, to float64
	report   *ChaseReport
	center   complex128
	scale    float64
	arms     []pursuedArm
}

type pursuedArm struct {
	piece  turnPiece
	points []complex128 // the readings, in the study's units
	bulge  float64      // the most a reading lay off the chord it halved, in millimeters
}

// chaseStudy reads the one study of a pursuit, for the settings as well.
func chaseStudy(raws []json.RawMessage) (engine.Request, error) {
	var st engine.Request
	if err := json.Unmarshal(raws[0], &st); err != nil {
		return st, &FieldError{"source.studies.0", "The study cannot be read: " + err.Error()}
	}
	if st.Curve.Format != "pursuit" {
		return st, &FieldError{"source.studies.0.curve.format", "Only a cyclic pursuit climbs in time."}
	}
	return st, nil
}

// newPursued solves the study's chase, settles its interval and reads its arms.
// rho is the radius lines are clipped at, and margin what they keep clear of it.
func newPursued(q *PlanarSolidRequest, st engine.Request, rho, margin float64) (*pursued, error) {
	bad := func(field, format string, args ...any) error {
		return &FieldError{field, fmt.Sprintf(format, args...)}
	}
	run, err := engine.RunChase(st.Curve)
	if err != nil {
		var fe *engine.FieldError
		if errors.As(err, &fe) {
			return nil, &FieldError{"source.studies.0.curve." + fe.Field, "The study: " + fe.Message}
		}
		return nil, &FieldError{"source.studies.0", "The study: " + err.Error()}
	}
	if !slices.ContainsFunc(run.Speeds, func(v float64) bool { return v > 0 }) {
		return nil, bad("source.studies.0.curve.pursuit.pursuers", "Every pursuer is still, so none climbs. Give one a speed.")
	}
	if !(run.End > run.Start) {
		if c := run.Capture; c != nil {
			return nil, bad("source.studies.0.curve.pursuit.capture", "Pursuer %d starts within the capture distance of pursuer %d, so the chase is over before anyone climbs.", c.Pursuer+1, c.Target+1)
		}
		return nil, bad("source.studies.0", "The chase could not be followed from its start.")
	}
	c := &pursued{run: run, from: run.Start, to: run.End}
	if f := q.Climb.From; f != nil {
		if c.from = *f; c.from < run.Start {
			return nil, bad("climb.from", "The chase starts at t = %.6g.", run.Start)
		}
		if c.from >= run.End {
			return nil, bad("climb.from", "The chase is over at t = %.6g: start before it.", run.End)
		}
	}
	if t := q.Climb.To; t != nil {
		if c.to = *t; !(c.to > c.from) {
			return nil, bad("climb.to", "The ending time must come after the start, t = %.6g.", c.from)
		}
	}
	r := &ChaseReport{From: c.from, To: c.to, Known: run.End, End: math.Min(c.to, run.End)}
	c.report = r
	// A stretch of time with no two moments in it has no arm.
	if !(r.End > c.from+1e-12*math.Max(math.Abs(c.from), run.End-run.Start)) {
		return nil, bad("climb.to", "The times leave no part of the chase between them.")
	}
	switch {
	case r.End < run.End:
		r.Stop = ChaseCut
	case run.Capture != nil:
		r.Stop = ChaseCaptured
	case run.Exhausted:
		r.Stop = ChaseExhausted
	default:
		r.Stop = ChaseDomain
	}

	disk := q.Disk
	if disk == nil {
		of := make([][]complex128, len(run.Speeds))
		for k := 0; k <= chaseFraming; k++ {
			for i, p := range run.At(c.moment(k, chaseFraming)) {
				of[i] = append(of[i], complex(p.X, p.Y))
			}
		}
		at, far := smallestDisk(of)
		if !(far > 0) {
			return nil, bad("climb.to", "Nobody moves between these times.")
		}
		disk = &PlanarDisk{X: real(at), Y: imag(at), Radius: rho / ((rho - margin) / far)}
	}
	c.center, c.scale = complex(disk.X, disk.Y), rho/disk.Radius
	left := MaxPlanarPoints
	for i := range run.Speeds {
		a, err := c.read(q, i, rho, &left)
		if err != nil {
			return nil, err
		}
		c.arms = append(c.arms, a)
	}
	c.ends(q)
	return c, nil
}

// moment is the time of step k of n, both ends exact.
func (c *pursued) moment(k, n int) float64 {
	if k == n {
		return c.report.End
	}
	return c.from + (c.report.End-c.from)*float64(k)/float64(n)
}

// up is how far up the climb a time stands, 0–1.
func (c *pursued) up(t float64) float64 {
	if t == c.to {
		return 1
	}
	return (t - c.from) / (c.to - c.from)
}

func (c *pursued) mm(p engine.Vec) complex128 {
	return (complex(p.X, p.Y) - c.center) * complex(c.scale, 0)
}

// read follows pursuer i through the interval, halving each stretch until the
// arm is straight enough between its readings.
func (c *pursued) read(q *PlanarSolidRequest, i int, rho float64, left *int) (pursuedArm, error) {
	var a pursuedArm
	half := q.Design.Line / 2
	n := len(c.run.Speeds)
	at := func(t float64) turnPoint {
		*left--
		ps := c.run.At(t)
		// It runs straight at its target.
		way := ps[(i+1)%n].Sub(ps[i])
		return turnPoint{Bend: engine.Bend{T: t, Point: ps[i], Tangent: &way}, x: c.mm(ps[i]), s: c.up(t), known: true}
	}
	// sag is the farthest a path this long can lie from the chord between its ends.
	sag := func(run, long float64) float64 { return math.Sqrt(math.Max(0, run*run-long*long)) / 2 }
	// A pursuer that hardly moves would be a cliff within its own width: the way it
	// ran stands whole at the last moment's height.
	if length := c.run.Speeds[i] * (c.report.End - c.from) * c.scale; length <= q.Grid {
		start, end := at(c.from), at(c.report.End)
		start.s = end.s
		a.bulge = sag(length, cmplx.Abs(end.x-start.x))
		if least := math.Min(chasePost, q.Tolerance/4); cmplx.Abs(end.x-start.x) < least {
			start.x = end.x - complex(least, 0)
			a.bulge = length + least
		}
		a.piece.legs, a.points = []turnLeg{{points: []turnPoint{start, end}}}, []complex128{complex(end.Point.X, end.Point.Y)}
		return a, nil
	}
	var all []turnPoint
	var between func(p, r turnPoint, depth int) bool
	between = func(p, r turnPoint, depth int) bool {
		long := cmplx.Abs(r.x - p.x)
		run := c.run.Speeds[i] * (r.T - p.T) * c.scale
		// Only a stretch that cannot reach the disk is left as its chord: it may wind
		// through it with both ends outside.
		if depth == 0 || segmentDistance(0, p.x, r.x)-sag(run, long) > rho+2*half {
			return true
		}
		m := at((p.T + r.T) / 2)
		if *left < 0 {
			return false
		}
		if m.T <= p.T || m.T >= r.T {
			return true
		}
		off := segmentDistance(m.x, p.x, r.x)
		if run <= turnStep && off <= q.Tolerance/20 && run-long <= q.Tolerance/20 && (run <= turnGap || math.Abs(cmplx.Phase(r.dir()/p.dir())) <= turnAngle) {
			a.bulge = math.Max(a.bulge, off)
			return true
		}
		if !between(p, m, depth-1) {
			return false
		}
		all = append(all, m)
		return between(m, r, depth-1)
	}
	all = append(all, at(c.from))
	for k := 1; k <= chaseSpans; k++ {
		p, r := all[len(all)-1], at(c.moment(k, chaseSpans))
		if !(r.T > p.T) {
			continue
		}
		if !between(p, r, chaseDepth) {
			return a, limitError{"number of source points"}
		}
		all = append(all, r)
	}
	for _, p := range all {
		a.points = append(a.points, complex(p.Point.X, p.Point.Y))
	}
	a.piece.legs = []turnLeg{{points: all}}
	return a, nil
}

// ends says how the chase stands at its last moment, and how surely it is known.
func (c *pursued) ends(q *PlanarSolidRequest) {
	r := c.report
	last := c.run.At(r.End)
	n := len(last)
	r.Gap = math.Inf(1)
	for i, p := range last {
		if g := last[(i+1)%n].Sub(p).Norm() * c.scale; g < r.Gap {
			r.Gap, r.Pair = g, [2]int{i, (i + 1) % n}
		}
		for _, o := range last[i+1:] {
			r.Spread = math.Max(r.Spread, o.Sub(p).Norm()*c.scale)
		}
	}
	if k := c.run.Capture; k != nil && r.Stop == ChaseCaptured {
		r.Pair = [2]int{k.Pursuer, k.Target}
	}
	r.Together = r.Stop == ChaseCaptured && r.Spread <= q.Design.Line
	if by, ok := c.run.MeetsBy(r.End); ok {
		r.MeetsBy = &by
	}
	for k := 0; k <= chaseMoments; k++ {
		r.Solver = math.Max(r.Solver, c.run.Apart(c.moment(k, chaseMoments))*c.scale)
	}
}

// paths are the arms as the relief's source paths.
func (c *pursued) paths() []planarPath {
	out := make([]planarPath, len(c.arms))
	for i := range c.arms {
		a := &c.arms[i]
		out[i] = planarPath{id: fmt.Sprintf("p%d", i), label: fmt.Sprintf("pursuer %d", i+1), role: RoleArms, member: i,
			points: a.points, err: (c.report.Solver + a.bulge) / c.scale, turns: &a.piece}
	}
	return out
}

// tell adds the chase to the climb's report, from the field its solid was built of
// and the solid itself.
func (c *pursued) tell(r *ClimbReport, f *climbField, m *Mesh, paths []PlanarPath) {
	h := c.report
	r.Chase = h
	// The end may lie outside the disk, so the highest top is the solid's own.
	end := f.top(c.up(h.End))
	for i := 2; i < len(m.V); i += 3 {
		h.peak = math.Max(h.peak, m.V[i])
	}
	n := len(c.arms)
	h.Moments = make([]float64, 0, (chaseMoments+1)*(2+4*n))
	for k := 0; k <= chaseMoments; k++ {
		t := c.moment(k, chaseMoments)
		h.Moments = append(h.Moments, t, f.top(c.up(t)))
		for _, p := range c.run.At(t) {
			x := c.mm(p)
			over, surface := math.NaN(), math.NaN()
			if cmplx.Abs(x) <= f.clip {
				_, over = f.winner(x)
				surface = f.surface(x)
			}
			h.Moments = append(h.Moments, real(x), imag(x), over, surface)
		}
	}
	rise := f.rise
	close := make([][]closePoint, n)
	for i := range c.arms {
		a := &c.arms[i]
		arm := ChaseArm{Speed: c.run.Speeds[i], Distance: c.run.Speeds[i] * (h.End - c.from), Top: end, Cut: paths[i].Clipped}
		arm.Length = arm.Distance * c.scale
		arm.Post = len(a.points) == 1
		close[i] = a.piece.close(f.clip)
		shown, all := 0, 0
		for _, p := range close[i] {
			all++
			if _, over := f.winner(p.x); over <= f.top(p.s)+0.03 {
				shown++
			}
		}
		if all > 0 {
			arm.Shown = float64(shown) / float64(all)
		}
		h.Arms = append(h.Arms, arm)
		if run := arm.Speed * (c.to - c.from) * c.scale / rise; run > 0 && run <= math.MaxFloat64/1e6 && !arm.Post {
			r.gentlest = math.Max(r.gentlest, run)
			if r.steepest == 0 || run < r.steepest {
				r.steepest = run
			}
		}
	}
	h.Contact = c.contact(close, f)
}

// closePoint is a place on an arm, in millimeters, and how far up it stands.
type closePoint struct {
	x complex128
	s float64
}

// close are a line's places inside the disk, no farther apart than chaseApart.
func (piece *turnPiece) close(clip float64) []closePoint {
	var out []closePoint
	for _, leg := range piece.legs {
		out = append(out, leg.close(clip)...)
	}
	return out
}

func (l turnLeg) close(clip float64) []closePoint {
	pts := l.points
	var out []closePoint
	put := func(x complex128, s float64) {
		if cmplx.Abs(x) <= clip {
			out = append(out, closePoint{x, s})
		}
	}
	put(pts[0].x, pts[0].s)
	for k := 1; k < len(pts); k++ {
		p, q := pts[k-1], pts[k]
		m := max(1, int(math.Ceil(cmplx.Abs(q.x-p.x)/chaseApart)))
		if segmentDistance(0, p.x, q.x) > clip {
			continue
		}
		for j := 1; j <= m; j++ {
			u := float64(j) / float64(m)
			put(p.x+complex(u, 0)*(q.x-p.x), p.s+u*(q.s-p.s))
		}
	}
	return out
}

// contact finds the lowest place where two arms' sides touch: on the lower of the
// two, a line's width from the middle of the other.
func (c *pursued) contact(arms [][]closePoint, f *climbField) *ChaseContact {
	wide := 2 * f.half
	type cell [2]int
	in := func(x complex128) cell {
		return cell{int(math.Floor(real(x) / wide)), int(math.Floor(imag(x) / wide))}
	}
	type mark struct {
		arm int
		closePoint
	}
	near := map[cell][]mark{}
	for i, a := range arms {
		for _, p := range a {
			near[in(p.x)] = append(near[in(p.x)], mark{i, p})
		}
	}
	best := math.Inf(1)
	var out *ChaseContact
	for i, a := range arms {
		for _, p := range a {
			if p.s >= best {
				break // it only climbs
			}
			at := in(p.x)
			for dx := -1; dx <= 1 && p.s < best; dx++ {
				for dy := -1; dy <= 1 && p.s < best; dy++ {
					for _, m := range near[cell{at[0] + dx, at[1] + dy}] {
						// The other is the higher here; its own turn finds it lower.
						if m.arm != i && m.s >= p.s && cmplx.Abs(m.x-p.x) <= wide {
							best = p.s
							out = &ChaseContact{Arms: [2]int{i, m.arm}, T: c.from + p.s*(c.to-c.from),
								At: [2]float64{real(p.x), imag(p.x)}, Top: f.top(p.s)}
							break
						}
					}
				}
			}
		}
	}
	return out
}

// check says where the chase ends, and why.
func (r *ChaseReport) check() CheckItem {
	out := CheckItem{ID: "chase-end", Label: "Where the chase ends", Evidence: Sampled, Status: StatusWarn, Value: r.Spread}
	caught := fmt.Sprintf("pursuer %d comes within the capture distance of pursuer %d at t = %.4g", r.Pair[0]+1, r.Pair[1]+1, r.End)
	apart := fmt.Sprintf("the arms end up to %.3g mm apart, and nothing is drawn between them", r.Spread)
	switch {
	case r.Together:
		out.Status = StatusPass
		out.Detail = fmt.Sprintf("%s, and every arm ends within %.2g mm of the rest", caught, r.Spread)
	case r.Stop == ChaseCaptured:
		out.Detail = caught + "; " + apart
	case r.Stop == ChaseCut:
		out.Detail = fmt.Sprintf("cut at t = %.4g, before any capture; %s", r.End, apart)
	case r.Stop == ChaseDomain:
		out.Detail = fmt.Sprintf("the study's own end, t = %.4g, stops it before any capture; %s", r.End, apart)
		out.Hint = "Lengthen the study's domain to follow it further."
	default:
		out.Detail = fmt.Sprintf("the solver ran out of steps at t = %.4g; %s", r.End, apart)
		out.Hint = "Enlarge the study's capture distance, or end the climb sooner."
	}
	return out
}
