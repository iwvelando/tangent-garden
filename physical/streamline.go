package physical

// A planar vector field's trajectories in relief (#787), as high as the time or as
// the speed there. With t₀ and t₁ the times that stand low and high, V the field
// and v₁ the full speed,
//
//	time:  s = (t − t₀)/(t₁ − t₀)
//	speed: s = min(1, |V(x, y, t)|/v₁)
//
// and a top stands at floor + low + (high − low)·s. Every seed is at its place at
// the start of the study's domain, so one time is one height whatever line it is
// on, and a line may be followed back from its seed as well as on: time climbs along
// the flow either way. Speed is the field's own, never a drawn arrow's, whose length
// means nothing.
//
// Lines are chains of stretches (climbStroke), read from the solver's own state
// between its steps, never from the drawing's samples, until place and height are
// both within the tolerance between their ends. Where a line all but stops, time
// goes on: the wait is an upright wall, and at rest a post.
//
// Nothing is drawn past the last place computed, and nothing joins two lines' ends.
// Docs: docs/mathematics.md, Streamlines in relief.

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strings"

	"tangentgarden/engine"
)

// What a streamline's height tells.
const (
	FlowTime  = "time"
	FlowSpeed = "speed"
)

// How a line ends, beside an engine.TrajectoryEnd's "escape", "singular" and
// "exhausted".
const (
	// FlowSeed is a line that starts at its seed.
	FlowSeed = "seed"
	// FlowCut is a time asked for, with the line running on.
	FlowCut = "cut"
	// FlowDomain is the end of the study's domain, likewise.
	FlowDomain = "domain"
)

const (
	// flowEven is the most an automatic full speed may exceed the lines' mean one,
	// taken over their length. Beside a pole speed has no bound, and everything else
	// would sink to nothing.
	flowEven = 4
	// flowGap is the shortest stretch read for its height, in millimeters, where the
	// tolerance allows it: a height that changes within it is a wall.
	flowGap = 0.01
	// flowBeside is how near a pass may run to one as high or higher, in grid steps,
	// and be drawn as it. What of it stood out would be a ledge along the other's
	// wall, and one narrower than √2 steps passes between the grid's nodes here and
	// is caught by them there: the wall would comb in and out along it. flowHold is
	// how much farther one so hidden must run before it shows again.
	flowBeside, flowHold = 1.5, 1.5
	// flowSlack is how much lower, in millimeters, the one drawn may stand and count as
	// high: half an ordinary layer.
	flowSlack = 0.1
	// flowEase is how far, in millimeters, a line cut short beside another goes over
	// onto it. The two ran up to half a millimeter apart there, and a line that
	// stopped so left a jog down the whole wall. Over 6 mm it turns by 6° at the most.
	flowEase = 6.0
	// maxFlowReadings is how many places the lines may be read at, against memory: at
	// 1.2 million, a hundred turns of sixteen circles on a 300 mm plaque, a build
	// holds 266 MB, and one line's own readings are 72 bytes each, twice over as they
	// grow.
	maxFlowReadings = 2_000_000
	// FlowValues is how many numbers a moment holds for each seed.
	FlowValues = 6
	// The widest interval of time and the farthest from 0, a study's own domain's. A
	// step under 10⁻¹² of the interval reads as a break in the field, so a longer one
	// stops lines short of it: by 0.0013 of ẋ = −1/x's pole at 10⁵, and 0.035 at 10⁸.
	maxFlowSpan, maxFlowTime = 1e5, 1e6
)

// FlowReport is what the lines are. Times are the study's, speeds in its units, and
// seeds count from 0.
//
//   - Seed is the seeds' own time, From and To the times that stand low and high.
//   - Full is the speed that stands high, Automatic says whether it was chosen here,
//     and Mean is the lines' mean speed over their length. In a relief of time they
//     are what one of speed would open with.
//   - Cut is the share of the lines on the plaque past the full speed, cut off level.
//   - Timed is whether the field changes with time, so that its lines are the paths
//     of moving points and not the streamlines of one moment.
//   - Solver is the most two solutions, one at a looser tolerance, differ over what
//     is drawn, in millimeters.
//   - Eased is the most a line cut short beside another moves aside, in millimeters,
//     to go over onto it (ease).
//
// Moments is chaseMoments + 1 rows of a time and, for each seed, FlowValues numbers:
// its place in millimeters, the speed there, its line's own top, that of the highest
// line over it and the solid's; not numbers where it has no line then, the last two
// outside the disk as well. It travels with the mesh.
type FlowReport struct {
	Reading   string     `json:"reading"`
	Seed      float64    `json:"seed"`
	From      float64    `json:"from"`
	To        float64    `json:"to"`
	Full      float64    `json:"full"`
	Automatic bool       `json:"automatic"`
	Mean      float64    `json:"mean"`
	Cut       float64    `json:"cut"`
	Timed     bool       `json:"timed"`
	Solver    float64    `json:"solver"`
	Eased     float64    `json:"eased"`
	Lines     []FlowLine `json:"lines"`
	Moments   []float64  `json:"-"`
	peak      float64
}

// FlowLine is one seed's.
//
//   - None is why it has no line, an engine.FlowLine's; the rest is then empty.
//   - From and To are the times it is drawn for, and Back and Ahead why it starts
//     and ends there.
//   - Distance is how far it runs, in the study's units, and Length that in
//     millimeters.
//   - Top is its last place's, in millimeters.
//   - Fast and Slow are its fastest and slowest.
//   - Shown is the share of it inside the disk that no higher line, or later pass of
//     its own, covers, and Clipped whether the disk cut it.
//   - Repeats is the share of it that runs beside a line already drawn (flowBeside),
//     its own included, at the same height, and is drawn once.
//   - Post says that it moves too little to be a line.
type FlowLine struct {
	None     string   `json:"none,omitempty"`
	From     float64  `json:"from"`
	To       float64  `json:"to"`
	Back     string   `json:"back,omitempty"`
	Ahead    string   `json:"ahead,omitempty"`
	Distance float64  `json:"distance"`
	Length   float64  `json:"length"`
	Top      float64  `json:"top"`
	Fast     FlowPace `json:"fast"`
	Slow     FlowPace `json:"slow"`
	Shown    float64  `json:"shown"`
	Clipped  bool     `json:"clipped,omitempty"`
	Repeats  float64  `json:"repeats,omitempty"`
	Post     bool     `json:"post,omitempty"`
}

// FlowPace is a line's speed at a time.
type FlowPace struct {
	T     float64 `json:"t"`
	Speed float64 `json:"speed"`
}

func (c *Climb) validateFlow(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	if q.Source.Kind != PlanarFlow {
		if c.Flow != "" {
			return bad("climb.flow", "Only a vector field's lines stand by their time or speed.")
		}
		if c.FullSpeed != 0 {
			return bad("climb.fullSpeed", "Only a vector field's lines stand by their speed.")
		}
		return nil
	}
	switch {
	case c.Order != "":
		return bad("climb.order", "A vector field's lines stand by their time or speed, not in an order.")
	case c.Flow != FlowTime && c.Flow != FlowSpeed:
		return bad("climb.flow", "Choose whether the lines' height tells time or speed.")
	case c.Flow == FlowTime && c.FullSpeed != 0:
		return bad("climb.fullSpeed", "A full speed needs lines that stand by their speed.")
	case c.FullSpeed != 0 && !(c.FullSpeed > 0 && !math.IsInf(c.FullSpeed, 1)):
		return bad("climb.fullSpeed", "The speed at full height must be above 0 and finite.")
	}
	for _, e := range []struct {
		field string
		at    *float64
	}{{"climb.from", c.From}, {"climb.to", c.To}} {
		if e.at != nil && math.Abs(*e.at) > maxFlowTime {
			return bad(e.field, fmt.Sprintf("Times must stay within ±%s.", grouped(maxFlowTime)))
		}
	}
	return nil
}

// flowed is a request's lines, solved and placed.
type flowed struct {
	run     *engine.FlowRun
	report  *FlowReport
	reading string
	center  complex128
	scale   float64
	lines   []flowedLine
}

type flowedLine struct {
	*engine.FlowLine
	piece  turnPiece
	points []complex128 // the readings drawn, in the study's units
	bulge  float64      // the most a reading lay off the chord it halved, in millimeters
	post   bool
	// The shares of its length left out: along a line drawn before at its height, and
	// under a higher one.
	again, under float64
	// What its own passes leave showing, until every line's are settled.
	runs   []flowRunOn
	length float64
	// Whether the solver stepped over something it did not see.
	unseen bool
}

// flowReading is a place on a line: its time, where it is in millimeters, how far up
// it stands, how far the line has come by then, in millimeters, and the field there.
// A line can need a great many, so they are kept small.
type flowReading struct {
	t, s, run float64
	x, v      complex128
}

// flowRunOn is a run of readings with nothing left out between them, and whether it
// ends where its line does.
type flowRunOn struct {
	all  []flowReading
	last bool
	// first is whether it starts where its line does, or at a break in it.
	first bool
}

// point is the reading as a stretch's end takes it.
func (p flowReading) point() turnPoint {
	v := engine.Vec{X: real(p.v), Y: imag(p.v)}
	return turnPoint{Bend: engine.Bend{T: p.t, Tangent: &v}, x: p.x, s: p.s, known: true}
}

// flowStudy reads the one study of a vector field, for the settings as well.
func flowStudy(raws []json.RawMessage) (engine.Request, error) {
	var st engine.Request
	if err := json.Unmarshal(raws[0], &st); err != nil {
		return st, &FieldError{"source.studies.0", "The study cannot be read: " + err.Error()}
	}
	if st.Curve.Format != "field" {
		return st, &FieldError{"source.studies.0.curve.format", "Only a vector field has streamlines."}
	}
	return st, nil
}

// newFlowed solves the study's field from every seed, settles what stands low and
// high, and reads the lines. rho is the radius lines are clipped at, and margin what
// they keep clear of it.
func newFlowed(q *PlanarSolidRequest, st engine.Request, rho, margin float64) (*flowed, error) {
	bad := func(field, format string, args ...any) error {
		return &FieldError{field, fmt.Sprintf(format, args...)}
	}
	from, to := st.Curve.Min, st.Curve.Max
	if f := q.Climb.From; f != nil {
		if from = *f; from >= to && q.Climb.To == nil {
			return nil, bad("climb.from", "The study ends at t = %.6g: start before it, or enter a later ending time.", to)
		}
	}
	if t := q.Climb.To; t != nil {
		if to = *t; !(to > from) {
			return nil, bad("climb.to", "The ending time must come after the start, t = %.6g.", from)
		}
	}
	if q.Climb.From != nil || q.Climb.To != nil {
		under := "climb.to"
		if q.Climb.To == nil {
			under = "climb.from"
		}
		if d := to - from; d > maxFlowSpan || d < 1e-6 {
			return nil, bad(under, "The times lie %.6g apart; they must be 0.000001–%s apart.", d, grouped(maxFlowSpan))
		}
	}
	run, err := engine.RunFlow(st.Curve, from, to)
	if err != nil {
		var fe *engine.FieldError
		if errors.As(err, &fe) {
			return nil, &FieldError{"source.studies.0.curve." + fe.Field, "The study: " + fe.Message}
		}
		return nil, &FieldError{"source.studies.0", "The study: " + err.Error()}
	}
	c := &flowed{run: run, reading: q.Climb.Flow, lines: make([]flowedLine, len(run.Lines))}
	r := &FlowReport{Reading: q.Climb.Flow, Seed: run.Seed, From: from, To: to, Timed: run.Timed}
	c.report = r

	// The lines that go anywhere, beside which a hair's drift is rest.
	far, none := 0.0, map[string]int{}
	for i, l := range run.Lines {
		c.lines[i].FlowLine = l
		if none[l.None]++; l.None == "" {
			far = math.Max(far, l.Run(l.From, l.To))
		}
	}
	moves := func(l *engine.FlowLine) bool { return l.None == "" && l.Run(l.From, l.To) > 1e-9*far }
	if !(far > 0) {
		if none[""] > 0 {
			return nil, bad("source.studies.0.curve.field.seeds", "Every seed is at rest, where the field is zero, so no line leads from any. Move one.")
		}
		if none[engine.FlowGone] > 0 {
			return nil, bad("climb.from", "No seed's line reaches these times.")
		}
		return nil, bad("source.studies.0.curve.field.seeds", "No seed has a line: each is outside the escape circle, or where the field has no value.")
	}
	if q.Climb.To == nil {
		// The last moment any line is known stands high. One at rest lasts for as
		// long as it is asked to, and does not count.
		r.To = from
		for _, l := range run.Lines {
			if moves(l) {
				r.To = math.Max(r.To, l.To)
			}
		}
		for _, l := range run.Lines {
			l.To = math.Min(l.To, r.To)
		}
	}
	// The full speed is the field's along the whole of the lines, before any disk.
	mean, long, fastest := 0.0, 0.0, 0.0
	r.Lines = make([]FlowLine, len(run.Lines))
	for i, l := range run.Lines {
		o := &r.Lines[i]
		if o.None = l.None; o.None != "" {
			continue
		}
		o.From, o.To, o.Back, o.Ahead = l.From, l.To, l.Back, l.Ahead
		if o.Back == engine.FlowReached {
			if o.Back = FlowCut; l.From == run.Seed {
				o.Back = FlowSeed
			}
		}
		if o.Ahead == engine.FlowReached {
			if o.Ahead = FlowCut; q.Climb.To == nil {
				o.Ahead = FlowDomain
			}
		}
		o.Distance = l.Run(l.From, l.To)
		fast, slow := l.Extremes(l.From, l.To)
		o.Fast, o.Slow = FlowPace(fast), FlowPace(slow)
		if moves(l) {
			fastest = math.Max(fastest, o.Fast.Speed)
			m, d := l.Mean(l.From, l.To)
			mean, long = mean+m*d, long+d
		}
	}
	r.Mean = mean / long
	r.Full, r.Automatic = math.Min(fastest, flowEven*r.Mean), true
	if f := q.Climb.FullSpeed; f > 0 {
		r.Full, r.Automatic = f, false
	}

	disk := q.Disk
	if disk == nil {
		of := make([][]complex128, len(run.Lines))
		for i, l := range run.Lines {
			if l.None != "" {
				continue
			}
			for k := 0; k <= chaseFraming; k++ {
				if p, _, ok := l.At(between(l.From, l.To, k, chaseFraming)); ok {
					of[i] = append(of[i], complex(p.X, p.Y))
				}
			}
		}
		at, wide := smallestDisk(of)
		if !(wide > 0) {
			return nil, bad("climb.to", "Nothing moves between these times.")
		}
		disk = &PlanarDisk{X: real(at), Y: imag(at), Radius: rho / ((rho - margin) / wide)}
	}
	c.center, c.scale = complex(disk.X, disk.Y), rho/disk.Radius
	left := maxFlowReadings
	for i := range c.lines {
		if c.lines[i].None != "" {
			continue
		}
		if err := c.read(q, &c.lines[i], i, rho, &left); err != nil {
			return nil, err
		}
	}
	c.settle(q)
	for k := 0; k <= chaseMoments; k++ {
		t := between(r.From, r.To, k, chaseMoments)
		for _, l := range run.Lines {
			if d := l.Apart(t) * c.scale; d > r.Solver {
				r.Solver = d
			}
		}
	}
	return c, nil
}

// between is step k of n from a to b, both ends exact.
func between(a, b float64, k, n int) float64 {
	if k == n {
		return b
	}
	return a + (b-a)*float64(k)/float64(n)
}

// up is how far up a place stands, 0–1, at time t and speed v.
func (c *flowed) up(t, v float64) float64 {
	r := c.report
	if c.reading == FlowSpeed {
		return math.Min(1, v/r.Full)
	}
	if t == r.To {
		return 1
	}
	return (t - r.From) / (r.To - r.From)
}

func (c *flowed) mm(p engine.Vec) complex128 {
	return (complex(p.X, p.Y) - c.center) * complex(c.scale, 0)
}

// read follows a line from its first time to its last, halving each stretch until
// it is straight enough between its readings, in the plan and in height.
func (c *flowed) read(q *PlanarSolidRequest, a *flowedLine, line int, rho float64, left *int) error {
	l, r := a.FlowLine, c.report
	half, rise := q.Design.Line/2, q.Climb.High-q.Design.Relief
	gap := math.Min(flowGap, q.Tolerance/4)
	at := func(t float64) flowReading {
		*left--
		p, v, _ := l.At(t)
		return flowReading{t: t, s: c.up(t, v.Norm()), run: l.Run(l.From, t) * c.scale, x: c.mm(p), v: complex(v.X, v.Y)}
	}
	// sag is the farthest a path this long can lie from the chord between its ends.
	sag := func(run, long float64) float64 { return math.Sqrt(math.Max(0, run*run-long*long)) / 2 }
	if run := l.Run(l.From, l.To) * c.scale; run <= q.Grid {
		// A line that hardly moves would be a cliff within its own width: the way it
		// ran stands whole, at the last moment's height or its fastest's.
		start, end := at(l.From), at(l.To)
		if end.s = c.up(l.To, 0); c.reading == FlowSpeed {
			fast, _ := l.Extremes(l.From, l.To)
			end.s = c.up(l.To, fast.Speed)
		}
		start.s = end.s
		a.bulge = sag(run, cmplx.Abs(end.x-start.x))
		if least := math.Min(chasePost, q.Tolerance/4); cmplx.Abs(end.x-start.x) < least {
			start.x = end.x - complex(least, 0)
			a.bulge = run + least
		}
		a.post = true
		a.piece.legs = []turnLeg{{points: []turnPoint{start.point(), end.point()}}}
		a.points = []complex128{c.study(end.x)}
		return nil
	}
	var all []flowReading
	var fill func(p, n flowReading, depth int) bool
	fill = func(p, n flowReading, depth int) bool {
		run, long := n.run-p.run, cmplx.Abs(n.x-p.x)
		if run <= gap {
			// Too short for its height to be told apart along it, however long it takes.
			a.bulge = math.Max(a.bulge, run/2)
			// No path is shorter than its chord. One that is has jumped: a step of the
			// solver's passed over a gust too narrow for it, which a shorter one meets.
			a.unseen = a.unseen || long > run+q.Tolerance/4
			return true
		}
		// Only a stretch that cannot reach the disk is left as its chord: it may wind
		// through it with both ends outside.
		if depth == 0 || segmentDistance(0, p.x, n.x)-sag(run, long) > rho+2*half {
			return true
		}
		m := at(p.t + (n.t-p.t)/2)
		if *left < 0 {
			return false
		}
		if m.t <= p.t || m.t >= n.t {
			return true
		}
		off := segmentDistance(m.x, p.x, n.x)
		z := math.Abs(m.s-p.s-(m.run-p.run)/run*(n.s-p.s)) * rise
		if run <= turnStep && off <= q.Tolerance/20 && math.Abs(run-long) <= q.Tolerance/20 && z <= q.Tolerance/4 &&
			math.Abs(cmplx.Phase(n.v/p.v)) <= turnAngle {
			a.bulge = math.Max(a.bulge, off)
			return true
		}
		if !fill(p, m, depth-1) {
			return false
		}
		all = append(all, m)
		return fill(m, n, depth-1)
	}
	all = append(all, at(l.From))
	for k := 1; k <= chaseSpans; k++ {
		p, n := all[len(all)-1], at(between(l.From, l.To, k, chaseSpans))
		if !(n.t > p.t) {
			continue
		}
		if !fill(p, n, chaseDepth) {
			field := "climb.to"
			if q.Climb.To == nil {
				field = "source.studies.0.curve.max"
			}
			return &FieldError{field, fmt.Sprintf("Between t = %.6g and %.6g the lines run too far to follow, over themselves or past one another. Choose a shorter time.", r.From, r.To)}
		}
		all = append(all, n)
	}
	// Its own later passes hide the earlier: only what shows is kept.
	shows := c.drawn(q).draw(all, line, c.reading == FlowTime, a)
	for from := 1; from < len(all); from++ {
		if !shows[from] {
			continue
		}
		to := from
		for to+1 < len(all) && shows[to+1] {
			to++
		}
		a.runs = append(a.runs, flowRunOn{all: slices.Clone(all[from-1 : to+1]), last: to == len(all)-1})
		from = to
	}
	return nil
}

// legs adds a run of readings to a line's piece. Where the line all but stops, time
// goes on: a wall stands there, from the height it came at to the one it leaves at.
// last says that the run ends where the line does.
func (c *flowed) legs(q *PlanarSolidRequest, a *flowedLine, all []flowReading, gap, rise float64, last bool) {
	leg := turnLeg{points: []turnPoint{all[0].point()}}
	stay := all[0].run // how far it had come when its wait began
	for k := 1; k < len(all); k++ {
		p, n := all[k-1], all[k]
		waits := leg.joined && len(leg.points) == 1
		if !waits {
			stay = p.run
		}
		if n.run-stay <= gap && (waits || math.Abs(n.s-p.s)*rise > q.Tolerance/4) {
			here := n.point()
			here.x = leg.points[len(leg.points)-1].x
			a.bulge = math.Max(a.bulge, gap)
			if waits {
				leg.points[0] = here
				continue
			}
			a.piece.legs = append(a.piece.legs, leg)
			leg = turnLeg{joined: true, points: []turnPoint{here}}
			continue
		}
		leg.points = append(leg.points, n.point())
	}
	if len(leg.points) == 1 && leg.joined && last {
		// It never leaves, and still stands there at the last.
		end := leg.points[0]
		before := end
		before.x -= complex(gap, 0)
		leg = turnLeg{points: []turnPoint{before, end}}
	}
	a.piece.legs = append(a.piece.legs, leg)
	for _, p := range all {
		a.points = append(a.points, c.study(p.x))
	}
}

// study is the place in the study of one on the plaque.
func (c *flowed) study(x complex128) complex128 { return x/complex(c.scale, 0) + c.center }

// flowDrawn holds the stretches drawn, by place. A pass beside one drawn before, no
// higher, is not drawn itself: a later turn of an orbit hides the turns before it,
// and speed belongs to the place where the field does not change, so lines that
// settle onto one orbit are one line there.
type flowDrawn struct {
	beside, slack, rise, line float64
	cells                     map[[2]int][]flowStretch
	hidden                    map[int]bool // the lines whose pass now lies under or along another
}

type flowStretch struct {
	a, b   complex128
	s0, s1 float64
	line   int32
	run    float64
}

func (c *flowed) drawn(q *PlanarSolidRequest) *flowDrawn {
	return &flowDrawn{beside: flowBeside * q.Grid, slack: flowSlack, rise: q.Climb.High - q.Design.Relief, line: q.Design.Line, cells: map[[2]int][]flowStretch{}, hidden: map[int]bool{}}
}

func (d *flowDrawn) cell(x complex128) [2]int {
	return [2]int{int(math.Floor(real(x) / turnStep)), int(math.Floor(imag(x) / turnStep))}
}

// covers says whether a stretch drawn before runs beside x, no lower than least above
// height s, and by how much it is higher. What line itself has only just drawn does not
// count.
func (d *flowDrawn) covers(x complex128, s, beside float64, line int32, run, least float64) (above float64, ok bool) {
	in := d.cell(x)
	for i := in[0] - 1; i <= in[0]+1; i++ {
		for j := in[1] - 1; j <= in[1]+1; j++ {
			for _, o := range d.cells[[2]int{i, j}] {
				if o.line == line && math.Abs(run-o.run) < 4*d.line || segmentDistance(x, o.a, o.b) > beside {
					continue
				}
				u := 0.5
				if w := o.b - o.a; w != 0 {
					u = math.Max(0, math.Min(1, dot(x-o.a, w)/dot(w, w)))
				}
				if z := (o.s0 + u*(o.s1-o.s0) - s) * d.rise; z >= least {
					above, ok = math.Max(above, z), true
				}
			}
		}
	}
	return above, ok
}

// put draws the stretch from p to n of a line, unless one drawn before covers it; it
// says whether it did, and otherwise whether that one stands higher.
func (d *flowDrawn) put(p, n flowReading, line int) (drawn, under bool) {
	above, ok := d.along(p, n, line, d.hidden[line], -d.slack)
	if d.hidden[line] = ok; ok {
		return false, above > math.Max(0.03, d.slack)
	}
	d.add(p, n, line)
	return true, false
}

// along is covers for the whole of a stretch from p to n, and the most it is by. held
// says that the stretch next to it was covered.
func (d *flowDrawn) along(p, n flowReading, line int, held bool, least float64) (above float64, ok bool) {
	run, beside := (p.run+n.run)/2, d.beside
	if held {
		beside *= flowHold
	}
	for k := range 3 {
		u := float64(k) / 2
		z, ok := d.covers(p.x+complex(u, 0)*(n.x-p.x), p.s+u*(n.s-p.s), beside, int32(line), run, least)
		if !ok {
			return 0, false
		}
		above = math.Max(above, z)
	}
	return above, true
}

// add puts a stretch down.
func (d *flowDrawn) add(p, n flowReading, line int) {
	// Stretches are no longer than a cell, but for those outside the disk.
	if cmplx.Abs(n.x-p.x) <= 2*turnStep {
		in := d.cell((p.x + n.x) / 2)
		d.cells[in] = append(d.cells[in], flowStretch{p.x, n.x, p.s, n.s, int32(line), (p.run + n.run) / 2})
	}
}

// draw says which of a line's stretches show, each named by the reading it ends at.
// Time is taken from its end, whose turn shows.
func (d *flowDrawn) draw(all []flowReading, line int, backward bool, a *flowedLine) []bool {
	shows := make([]bool, len(all))
	for i := 1; i < len(all); i++ {
		k := i
		if backward {
			k = len(all) - i
		}
		a.length += cmplx.Abs(all[k].x - all[k-1].x)
		shows[k] = a.tally(d, all[k-1], all[k], line)
	}
	return shows
}

// tally puts a stretch of the line down, and adds one left out to its shares.
func (a *flowedLine) tally(d *flowDrawn, p, n flowReading, line int) bool {
	drawn, under := d.put(p, n, line)
	switch long := cmplx.Abs(n.x - p.x); {
	case drawn:
	case under:
		a.under += long
	default:
		a.again += long
	}
	return drawn
}

// settle draws the lines, the highest pass over a place first, whichever line it is
// on, and leaves out the passes it covers.
func (c *flowed) settle(q *PlanarSolidRequest) {
	d := c.drawn(q)
	gap, rise := math.Min(flowGap, q.Tolerance/4), q.Climb.High-q.Design.Relief
	type stretch struct{ line, run, at int }
	var order []stretch
	shows := make([][][]bool, len(c.lines))
	for i := range c.lines {
		shows[i] = make([][]bool, len(c.lines[i].runs))
		for j, r := range c.lines[i].runs {
			shows[i][j] = make([]bool, len(r.all))
			for k := 1; k < len(r.all); k++ {
				order = append(order, stretch{i, j, k})
			}
		}
	}
	if c.reading == FlowTime {
		t := func(o stretch) float64 { return c.lines[o.line].runs[o.run].all[o.at].t }
		slices.SortStableFunc(order, func(a, b stretch) int { return cmp.Compare(t(b), t(a)) })
	}
	for _, o := range order {
		a := &c.lines[o.line]
		all := a.runs[o.run].all
		shows[o.line][o.run][o.at] = a.tally(d, all[o.at-1], all[o.at], o.line)
	}
	if c.reading == FlowSpeed {
		// Speeds come in no order, so what is drawn first can lie lower, beside a pass
		// drawn since. It gives way, the highest kept first. A whirl that quickens inward
		// is all such passes, and the sweep that clears ledges too thin for the grid
		// would lower each in turn to the one before it.
		at := func(o stretch) (a *flowedLine, p, n flowReading, show *bool) {
			a = &c.lines[o.line]
			all := a.runs[o.run].all
			return a, all[o.at-1], all[o.at], &shows[o.line][o.run][o.at]
		}
		var up, left []stretch
		for _, o := range order {
			if _, _, _, show := at(o); *show {
				up = append(up, o)
			} else {
				left = append(left, o)
			}
		}
		slices.SortStableFunc(up, func(a, b stretch) int {
			_, p, n, _ := at(a)
			_, u, v, _ := at(b)
			return cmp.Compare(u.s+v.s, p.s+n.s)
		})
		kept, gone := c.drawn(q), map[stretch]bool{}
		for _, o := range up {
			a, p, n, show := at(o)
			held := gone[stretch{o.line, o.run, o.at - 1}] || gone[stretch{o.line, o.run, o.at + 1}]
			if _, ok := kept.along(p, n, o.line, held, kept.slack); ok {
				gone[o], *show = true, false
				a.under += cmplx.Abs(n.x - p.x)
			} else {
				kept.add(p, n, o.line)
			}
		}
		// What hid behind one that gave way may lie too far from the higher one.
		if len(gone) == 0 {
			left = nil
		}
		for _, o := range left {
			a, p, n, show := at(o)
			if *show, _ = kept.put(p, n, o.line); *show {
				long := cmplx.Abs(n.x - p.x)
				again := math.Min(long, a.again)
				a.again, a.under = a.again-again, math.Max(0, a.under-long+again)
			}
		}
	}
	var parts []flowPart
	for i := range c.lines {
		for j, r := range c.lines[i].runs {
			for from := 1; from < len(r.all); from++ {
				if !shows[i][j][from] {
					continue
				}
				to := from
				for to+1 < len(r.all) && shows[i][j][to+1] {
					to++
				}
				parts = append(parts, flowPart{line: i, all: r.all[from-1 : to+1], ends: [2]bool{from == 1 && (r.first || r.all[0].run == 0), r.last && to == len(r.all)-1}})
				from = to
			}
		}
	}
	c.ease(q, parts)
	for _, p := range parts {
		c.legs(q, &c.lines[p.line], p.all, gap, rise, p.ends[1])
	}
	for i := range c.lines {
		a := &c.lines[i]
		a.runs = nil
		if a.length > 0 {
			a.again, a.under = a.again/a.length, a.under/a.length
		}
	}
}

// flowPart is a part of a line that shows, and whether each of its ends is the
// line's own.
type flowPart struct {
	line int
	all  []flowReading
	ends [2]bool
}

// ease takes the end of each part cut short beside another line over onto that one,
// so that the wall they share runs on where the first stops.
func (c *flowed) ease(q *PlanarSolidRequest, parts []flowPart) {
	type stretch struct{ part, at int32 }
	in := func(x complex128) [2]int {
		return [2]int{int(math.Floor(real(x) / turnStep)), int(math.Floor(imag(x) / turnStep))}
	}
	// Only what lies near such an end is looked through.
	near := map[[2]int][]stretch{}
	about := func(x complex128, visit func([2]int)) {
		at := in(x)
		for k := range 9 {
			visit([2]int{at[0] + k%3 - 1, at[1] + k/3 - 1})
		}
	}
	for _, p := range parts {
		for e, own := range p.ends {
			if !own {
				about(p.all[e*(len(p.all)-1)].x, func(k [2]int) { near[k] = []stretch{} })
			}
		}
	}
	for i, p := range parts {
		for k := 1; k < len(p.all); k++ {
			if at := in((p.all[k-1].x + p.all[k].x) / 2); near[at] != nil {
				near[at] = append(near[at], stretch{int32(i), int32(k)})
			}
		}
	}
	reach, rise := 2*flowHold*flowBeside*q.Grid, q.Climb.High-q.Design.Relief
	// over is how far x lies to the side of the nearest line as high as part i's
	// reading there, that one's way, how far up it stands and which part it is: of
	// one part alone, unless only is less than 0.
	over := func(i int, r flowReading, x complex128, only int32) (off, way complex128, up float64, part int32) {
		least := reach
		about(x, func(k [2]int) {
			for _, o := range near[k] {
				a, b := parts[o.part].all[o.at-1], parts[o.part].all[o.at]
				if only >= 0 && o.part != only || int(o.part) == i && math.Abs(r.run-a.run) < 4*q.Design.Line+flowEase || (math.Max(a.s, b.s)-r.s)*rise < -flowSlack {
					continue
				}
				if d := segmentDistance(x, a.x, b.x); d < least && a.x != b.x {
					way, least = (b.x-a.x)/complex(cmplx.Abs(b.x-a.x), 0), d
					off = way * complex(0, cross(way, a.x-x))
					u := math.Max(0, math.Min(1, dot(x-a.x, way)/cmplx.Abs(b.x-a.x)))
					up, part = a.s+u*(b.s-a.s), o.part
				}
			}
		})
		return off, way, up, part
	}
	more := make([][2][]flowReading, len(parts))
	for i, p := range parts {
		long := p.all[len(p.all)-1].run - p.all[0].run
		if !p.ends[0] && !p.ends[1] {
			long /= 2
		}
		long = math.Min(long, flowEase)
		for e, own := range p.ends {
			if own || long <= 0 {
				continue
			}
			end := p.all[e*(len(p.all)-1)]
			off, way, _, beside := over(i, end, end.x, -1)
			if way == 0 {
				continue
			}
			if end.v != 0 {
				// Square to its own way, unless the other only crosses it.
				own := end.v / complex(cmplx.Abs(end.v), 0)
				if math.Abs(dot(own, way)) < 0.7 {
					continue
				}
				if n := own * 1i; off != 0 {
					off = n * complex(dot(off, off)/dot(n, off), 0)
				}
			}
			c.report.Eased = math.Max(c.report.Eased, cmplx.Abs(off))
			// Aside as the line itself turns: about a tight curl this is most of a turn.
			last, step := e*(len(p.all)-1), 1-2*e
			for k := last; k >= 0 && k < len(p.all); k += step {
				u := 1 - math.Abs(p.all[k].run-end.run)/long
				if u <= 0 {
					break
				}
				side := off * complex(u*u*(3-2*u), 0)
				if p.all[k].v != 0 && end.v != 0 { // not at rest
					side *= p.all[k].v / end.v / complex(cmplx.Abs(p.all[k].v/end.v), 0)
				}
				p.all[k].x += side
			}
			// The other may itself have stopped as far short, and between two round
			// ends the wall would dip: this one runs on along it, just under its top. On a
			// slope down it sinks as the other does as far ahead as its round end reaches,
			// which would stand out as a bump. A lower pass that runs by there is no other.
			if dot(way, end.x-p.all[1+e*(len(p.all)-3)].x) < 0 {
				way = -way
			}
			at := p.all[e*(len(p.all)-1)]
			// low is as far down as the other may have come since it was last found.
			low, half := at, q.Design.Line/2
			low.s -= half / rise
			for n := range 3 {
				at.x += way * complex(reach/6, 0)
				if side, on, _, part := over(i, end, at.x, -1); on != 0 {
					at.x += side
					beside = part
					if way = on; dot(on, at.x-end.x) < 0 {
						way = -on
					}
				}
				if _, on, up, _ := over(i, low, at.x+way*complex(half*float64(n+1)/3, 0), beside); on != 0 {
					at.s, low.s = math.Min(at.s, up), math.Min(at.s, up)-half/rise
				}
				at.run += float64(2*e-1) * reach / 6
				at.s = math.Max(0, at.s-flowSlack/4/rise)
				more[i][e] = append(more[i][e], at)
			}
		}
	}
	for i, m := range more {
		if m[0] != nil {
			slices.Reverse(m[0])
			parts[i].all = append(m[0], parts[i].all...)
		}
		if m[1] != nil {
			parts[i].all = append(slices.Clip(parts[i].all), m[1]...)
		}
	}
}

// paths are the lines as the relief's source paths.
func (c *flowed) paths() []planarPath {
	var out []planarPath
	for i := range c.lines {
		if a := &c.lines[i]; a.None == "" {
			out = append(out, planarPath{id: fmt.Sprintf("s%d", i), label: fmt.Sprintf("seed %d", i+1), role: RoleStreamlines, member: i,
				points: a.points, err: (c.report.Solver + a.bulge) / c.scale, unresolved: a.unseen, turns: &a.piece})
		}
	}
	return out
}

// tell adds the lines to the climb's report, from the field its solid was built of
// and the solid itself.
func (c *flowed) tell(r *ClimbReport, f *climbField, m *Mesh, paths []PlanarPath) {
	h := c.report
	r.Flow = h
	for i := 2; i < len(m.V); i += 3 {
		h.peak = math.Max(h.peak, m.V[i])
	}
	h.Moments = make([]float64, 0, (chaseMoments+1)*(1+FlowValues*len(c.lines)))
	no := math.NaN()
	for k := 0; k <= chaseMoments; k++ {
		t := between(h.From, h.To, k, chaseMoments)
		h.Moments = append(h.Moments, t)
		for _, a := range c.lines {
			p, v, ok := a.At(t)
			if !ok {
				h.Moments = append(h.Moments, no, no, no, no, no, no)
				continue
			}
			x, over, surface := c.mm(p), no, no
			if cmplx.Abs(x) <= f.clip {
				_, over = f.winner(x)
				surface = f.surface(x)
			}
			h.Moments = append(h.Moments, real(x), imag(x), v.Norm(), f.top(c.up(t, v.Norm())), over, surface)
		}
	}
	for _, p := range paths {
		h.Lines[p.Member].Clipped = p.Clipped
	}
	cut, long := 0.0, 0.0
	for i := range c.lines {
		a, l := &c.lines[i], &h.Lines[i]
		if l.None != "" {
			continue
		}
		l.Length, l.Post = l.Distance*c.scale, a.post
		if _, v, ok := a.At(a.To); a.post {
			l.Top = f.top(a.piece.legs[0].points[1].s)
		} else if ok {
			l.Top = f.top(c.up(a.To, v.Norm()))
		}
		l.Repeats = a.again
		shown, all := 0, 0
		for _, p := range a.piece.close(f.clip) {
			all++
			if _, over := f.winner(p.x); over <= f.top(p.s)+flowSlack {
				shown++
			}
		}
		if all > 0 {
			l.Shown = float64(shown) / float64(all)
		} else if a.again > 0 {
			l.Shown = 1 // on the lines it repeats
		}
		l.Shown *= 1 - a.under
		for _, leg := range a.piece.legs {
			for k := 1; k < len(leg.points); k++ {
				p, n := leg.points[k-1], leg.points[k]
				if cmplx.Abs(p.x) > f.clip || cmplx.Abs(n.x) > f.clip {
					continue
				}
				d := cmplx.Abs(n.x - p.x)
				if long += d; math.Min(p.Tangent.Norm(), n.Tangent.Norm()) > h.Full*(1+1e-6) {
					cut += d
				}
			}
		}
		if per := (h.To - h.From) * c.scale / f.rise; c.reading == FlowTime && !a.post {
			r.gentlest = math.Max(r.gentlest, l.Fast.Speed*per)
			if slow := math.Max(l.Slow.Speed*per, 1e-3); r.steepest == 0 || slow < r.steepest {
				r.steepest = slow
			}
		}
	}
	if long > 0 && c.reading == FlowSpeed {
		h.Cut = cut / long
	}
}

// seedList names seeds, counted from 1.
func seedList(at []int) string {
	names := make([]string, len(at))
	for k, i := range at {
		names[k] = fmt.Sprint(i + 1)
	}
	if len(names) == 1 {
		return "seed " + names[0]
	}
	return "seeds " + strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

// checks say where the lines end and why, which seeds have none, and what the
// heights cannot tell.
func (r *FlowReport) checks() []CheckItem {
	var out []CheckItem
	ends := map[string]int{}
	none := map[string][]int{}
	var rest []int
	lines := 0
	for i, l := range r.Lines {
		if l.None != "" {
			none[l.None] = append(none[l.None], i)
			continue
		}
		lines++
		ends[l.Back]++
		ends[l.Ahead]++
		if l.Post {
			rest = append(rest, i)
		}
	}
	end := CheckItem{ID: "flow-ends", Label: "Where the lines end", Evidence: Sampled, Status: StatusPass, Value: float64(ends["escape"] + ends["singular"] + ends["exhausted"])}
	var says []string
	for _, k := range []struct{ why, one, many string }{
		{"escape", "1 leaves the escape circle", "%d leave the escape circle"},
		{"singular", "1 stops where the field stops being finite or changes too fast to follow", "%d stop where the field stops being finite or changes too fast to follow"},
		{"exhausted", "1 runs out of the solver's steps", "%d run out of the solver's steps"},
	} {
		switch n := ends[k.why]; {
		case n == 1:
			says = append(says, k.one)
		case n > 1:
			says = append(says, fmt.Sprintf(k.many, n))
		}
	}
	if len(says) == 0 {
		end.Detail = fmt.Sprintf("every line is drawn from t = %.4g to %.4g", r.From, r.To)
	} else {
		end.Status = StatusWarn
		end.Detail = strings.Join(says, "; ") + "; nothing is drawn beyond"
	}
	out = append(out, end)
	if len(none) > 0 {
		var says []string
		n := 0
		for _, k := range []struct{ why, one, many string }{
			{engine.FlowOutside, "is outside the escape circle", "are outside the escape circle"},
			{engine.FlowUndefined, "is where the field has no value", "are where the field has no value"},
			{engine.FlowGone, "has no line at these times", "have no line at these times"},
		} {
			at := none[k.why]
			if len(at) == 0 {
				continue
			}
			n += len(at)
			verb := k.one
			if len(at) > 1 {
				verb = k.many
			}
			says = append(says, seedList(at)+" "+verb)
		}
		out = append(out, CheckItem{ID: "flow-seeds", Label: "Seeds without a line", Evidence: Exact, Status: StatusWarn, Value: float64(n),
			Detail: strings.Join(says, "; ") + ", so no time or speed is read there"})
	}
	if len(rest) > 0 {
		one := "stays put: every time is at one place, so its post stands at the last"
		if len(rest) > 1 {
			one = "stay put: every time is at one place, so their posts stand at the last"
		}
		if r.Reading == FlowSpeed {
			one = "hardly moves, and is a post"
			if len(rest) > 1 {
				one = "hardly move, and are posts"
			}
		}
		out = append(out, CheckItem{ID: "flow-rest", Label: "Seeds at rest", Evidence: Sampled, Status: StatusWarn, Value: float64(len(rest)), Detail: seedList(rest) + " " + one})
	}
	if r.Cut > 0 {
		out = append(out, CheckItem{ID: "flow-cut", Label: "Speeds past full height", Evidence: Sampled, Status: StatusWarn, Value: r.Cut,
			Detail: fmt.Sprintf("%.2g%% of the lines runs faster than %.4g and is cut off level", 100*r.Cut, r.Full),
			Hint:   "Enter a greater speed at full height to bring it back."})
	}
	return out
}
