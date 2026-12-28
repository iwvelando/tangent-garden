package physical

// A shrinking loop's history as a relief (#783): the outlines a loop has at
// chosen real times as it evolves by curve shortening (engine/shorten), each at
// a height of its own, all in the one frame of the loop they start from.
//
//   - As ridges, each outline is a raised line. Where lines cross, the highest
//     stands over its whole width (climb.go), as an engraving's members in order
//     do, so the times need not nest.
//   - Filled, each outline's whole inside stands at its height, and every point
//     takes the last outline that holds it: later ones rise in steps where the
//     first stands low, and sink into a bowl where it stands high. The terraces
//     are the loop's history only where every outline lies strictly inside the
//     one before it. Where two cross, whichever stands higher covers the other's
//     edge, and the solid shows an outline no time had. So filling is refused
//     unless the outlines are shown to nest by more than either is uncertain
//     (engine/shorten, Trace).
//
// Each outline is a landing (landings.go): its top ends on a whole layer, an
// equal rise past the one before, or in proportion to the time gone by, and so
// to the area lost, which falls at exactly 2π per unit of time.
// Docs: docs/mathematics.md, A loop's history in relief.

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"sort"
	"sync"

	"tangentgarden/engine"
	"tangentgarden/engine/shorten"
)

const (
	// HistoryRidges and HistoryFilled are the forms.
	HistoryRidges = "ridges"
	HistoryFilled = "filled"
	// Where the times start: with the loop itself; with it, and then from the
	// first time whose outline lies inside it; from when it only moves inward;
	// or at a share of its extinction time.
	HistoryFromLoop   = "loop"
	HistoryFromInside = "inside"
	HistoryFromInward = "inward"
	HistoryFromShare  = "share"
	// Heights step evenly, or follow time.
	HistorySteps = "steps"
	HistoryTime  = "time"

	// lastShare ends a history by default while a round loop still has a fifth
	// of its radius.
	lastShare = 0.96
	// maxHistory bounds an untrusted link's count. The tracer takes as many
	// times at once, and a plaque crowds long before.
	maxHistory = 64
)

// History asks for a loop's outlines at Count times, an even step of a round
// loop's radius apart, from Start to Until, a share of the extinction time
// T = A₀/2π (0 for 0.96). From is Start's share where it is one. Order stands
// the first outline low, OrderUp, or high, OrderDown. The design's relief is the
// lowest one's rise and High the highest's. Riser and Chamfer shape the steps
// between ridges, as a climb's (risers.go).
type History struct {
	Form    string  `json:"form"`
	Count   int     `json:"count"`
	Start   string  `json:"start"`
	From    float64 `json:"from,omitempty"`
	Until   float64 `json:"until,omitempty"`
	Order   string  `json:"order"`
	Heights string  `json:"heights"`
	High    float64 `json:"high"`
	Riser   string  `json:"riser,omitempty"`
	Chamfer int     `json:"chamfer,omitempty"`
}

// HistoryReport is what a history is: the loop's extinction time in its own
// units, the share of it the solver followed, and each outline in the order of
// time, with each one against the one before it.
type HistoryReport struct {
	Form       string  `json:"form"`
	Order      string  `json:"order"`
	Heights    string  `json:"heights"`
	Extinction float64 `json:"extinction"`
	End        float64 `json:"end"`
	Nested     bool    `json:"nested"`
	// Reason says why not, of the first pair that does not nest.
	Reason   string           `json:"reason,omitempty"`
	Outlines []HistoryOutline `json:"outlines"`
	Steps    []HistoryStep    `json:"steps"`
}

// HistoryOutline is one outline: its time in the source's units, as a share of
// the extinction time and in square millimeters at the plaque's scale; the area
// it encloses and the radius of a circle as large, in millimeters; how far it
// may lie from the flow's own, estimated; its top; and the layer that ends there.
type HistoryOutline struct {
	T      float64 `json:"t"`
	Share  float64 `json:"share"`
	Square float64 `json:"square"`
	Area   float64 `json:"area"`
	Radius float64 `json:"radius"`
	Error  float64 `json:"error"`
	Top    float64 `json:"top"`
	Layer  int     `json:"layer"`
}

// HistoryStep is an outline against the one before it (shorten.Nesting), in
// millimeters. Need is their uncertainty together.
type HistoryStep struct {
	Relation string  `json:"relation"`
	Gap      float64 `json:"gap"`
	Need     float64 `json:"need"`
	Beyond   float64 `json:"beyond,omitempty"`
	Outside  float64 `json:"outside,omitempty"`
}

// HistoryRefusal says that a history's outlines cannot be filled: the pair, its
// places counted from 1, and what would work for this loop.
type HistoryRefusal struct {
	*FieldError `json:"-"`
	Pair        [2]int         `json:"pair"`
	Step        HistoryStep    `json:"step"`
	Offers      []HistoryOffer `json:"offers"`
}

// HistoryOffer is a start whose outlines nest, and the share it comes at.
type HistoryOffer struct {
	Start string  `json:"start"`
	From  float64 `json:"from"`
}

func (e *HistoryRefusal) Unwrap() error { return e.FieldError }

func (o *History) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	share := func(v float64) bool { return v >= 0 && v < 1 }
	switch {
	case o.Form != HistoryRidges && o.Form != HistoryFilled:
		return bad("history.form", "Choose ridges or filled terraces.")
	case o.Count < 2 || o.Count > maxHistory:
		return bad("history.count", fmt.Sprintf("Outlines must be a whole number, 2–%d.", maxHistory))
	case o.Start != HistoryFromLoop && o.Start != HistoryFromInside && o.Start != HistoryFromInward && o.Start != HistoryFromShare:
		return bad("history.start", "Choose where the times start.")
	case o.Start == HistoryFromInside && o.Count < 3:
		return bad("history.count", "The loop and the times inside it take 3 outlines or more.")
	case !share(o.From) || o.From != 0 && o.Start != HistoryFromShare:
		return bad("history.from", "The start must be a share of the extinction time, from 0 to below 1.")
	case !share(o.Until):
		return bad("history.until", "The end must be a share of the extinction time, above the start and below 1.")
	case o.Order != OrderUp && o.Order != OrderDown:
		return bad("history.order", "Choose which outline stands low: the first, or the last.")
	case o.Heights != HistorySteps && o.Heights != HistoryTime:
		return bad("history.heights", "Heights step evenly, or follow time.")
	case !(o.High > 0) || o.High > maxClimbHigh:
		return bad("history.high", fmt.Sprintf("The high rise must be above 0 and at most %s mm.", grouped(maxClimbHigh)))
	case o.High <= q.Design.Relief:
		return bad("history.high", "The high rise must be above the low rise.")
	case q.Design.Treatment != Raised:
		return bad("design.treatment", "A loop's history stands in raised lines.")
	case q.Design.Floor == 0:
		return bad("design.floor", "A loop's history needs a floor.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "A loop's history prints face up.")
	case q.Climb != nil || q.Births != nil || q.Density != nil:
		return bad("history", "A loop's outlines rise in the order of time alone.")
	case q.Disk != nil:
		return bad("disk", "A loop's history fills the plaque with the loop it starts from.")
	case o.Form == HistoryFilled && (o.Riser != "" || o.Chamfer != 0):
		return bad("history.riser", "Filled terraces keep upright steps.")
	}
	return historyField((&Climb{Levels: o.Count, Riser: o.Riser, Chamfer: o.Chamfer}).validateRiser())
}

// historyField names a climb's field as this request has it.
func historyField(err error) error { return renamedClimb(err, "history.", "fewer outlines") }

// history is a request's outlines, solved and placed.
type history struct {
	*History
	trace  *shorten.Trace
	shares []float64
	center complex128
	scale  float64 // millimeters to a unit of the source
	levels *climbLevels
	places []float64 // each outline's, up the climb
	stand  []int     // and its landing, from 0, the lowest
	report *HistoryReport
}

// traced is the last loop followed, so that a relief of the same loop in another
// form, size or color need not follow it again. Whoever uses it takes it out.
var traced struct {
	sync.Mutex
	key    string
	tracer *shorten.Tracer
}

func takeTracer(q shorten.FrameRequest, tell func(Stage)) (x *shorten.Tracer, back func(), err error) {
	b, err := json.Marshal(q)
	if err != nil {
		return nil, nil, err
	}
	key := string(b)
	report := func(s shorten.Progress) {
		if tell != nil {
			tell(Stage{Name: "follow", Progress: s})
		}
	}
	traced.Lock()
	if traced.key == key {
		x, traced.tracer, traced.key = traced.tracer, nil, ""
	}
	traced.Unlock()
	if x == nil {
		if x, err = shorten.NewTracer(q, report); err != nil {
			return nil, nil, err
		}
	}
	x.Report = report
	return x, func() {
		x.Report = nil
		traced.Lock()
		traced.key, traced.tracer = key, x
		traced.Unlock()
	}, nil
}

// Stage is what a relief that takes a while is about to do.
type Stage struct {
	Name string `json:"name"`
	shorten.Progress
}

// newHistory follows the request's loop, chooses its times and places them
// between the rises above rest. rho is the radius lines are clipped at, and
// margin what the loop keeps clear of it, in millimeters.
func newHistory(q *PlanarSolidRequest, rest, rho, margin float64, tell func(Stage)) (_ *history, err error) {
	o := q.History
	x, back, err := takeTracer(*q.Source.Loop, tell)
	if err != nil {
		return nil, loopField(err)
	}
	defer back()
	seed, err := x.Trace([]float64{0})
	if err != nil {
		return nil, loopField(err)
	}
	past := &history{History: o}
	first := seed.Outlines[0]
	z := make([]complex128, len(first.X))
	for i := range z {
		z[i] = complex(first.X[i], first.Y[i])
	}
	// The flow keeps every later outline in the first one's convex hull, and so
	// in this disk.
	c, r := smallestDisk([][]complex128{z})
	past.center, past.scale = c, (rho-margin)/r
	if !(past.scale > 0) {
		return nil, &FieldError{"diameter", "The plaque leaves no room for the loop."}
	}
	// A step's flat must show. Where the first outline stands high, what lies
	// between it and the next is the rim's own wall, as wide as a line.
	tread := q.Profile.XYDetail
	if o.Order == OrderDown {
		tread = math.Max(tread, q.Design.LineNeed(q.Profile))
	}
	if past.shares, err = o.times(x, tread/past.scale, tell); err != nil {
		return nil, loopField(err)
	}
	if past.trace, err = x.Trace(past.shares); err != nil {
		return nil, loopField(err)
	}
	if err := past.place(q, rest); err != nil {
		return nil, err
	}
	past.tell(q, x)
	if o.Form == HistoryFilled && !past.report.Nested {
		return nil, past.refuse(x, tread, tell)
	}
	return past, nil
}

// loopField names a field of the loop's own request as this one has it, and
// the times' as the settings that chose them.
func loopField(err error) error {
	var fe *engine.FieldError
	if !errors.As(err, &fe) {
		return err
	}
	if len(fe.Field) >= 5 && fe.Field[:5] == "times" {
		return &FieldError{"history.until", fe.Message}
	}
	return &FieldError{"source.loop." + fe.Field, fe.Message}
}

// evenly are n shares of the extinction time from a to b, an even step of a
// round loop's radius apart.
func evenly(a, b float64, n int) []float64 {
	out := make([]float64, n)
	from, to := math.Sqrt(1-a), math.Sqrt(1-b)
	for i := range out {
		r := from + (to-from)*float64(i)/float64(n-1)
		out[i] = 1 - r*r
	}
	out[0], out[n-1] = a, b
	return out
}

// times chooses the outlines' shares of the extinction time. tread is the least
// step between nested ones, in the loop's units.
func (o *History) times(x *shorten.Tracer, tread float64, tell func(Stage)) ([]float64, error) {
	until := o.Until
	if until == 0 {
		until = lastShare
	}
	bad := func(field, format string, args ...any) error {
		return &FieldError{field, fmt.Sprintf(format, args...)}
	}
	from, n := 0.0, o.Count
	switch o.Start {
	case HistoryFromShare:
		from = o.From
	case HistoryFromInside, HistoryFromInward:
		m, err := milestones(x, tread, tell)
		if err != nil {
			return nil, err
		}
		cut := func(what string) error {
			return bad("history.start", "This loop can be followed only to %.2g of its extinction time, %s, and by then %s.", m.End, shorten.StopSays(m.Stop), what)
		}
		if o.Start == HistoryFromInward {
			if m.Inward == 0 && !m.Whole && !x.StartsInward() {
				return nil, cut("some of it still moved outward")
			}
			from = m.Inward
			break
		}
		if m.After == 0 && !m.Whole {
			return nil, cut("no outline lay inside the first")
		}
		if m.After == 0 {
			return nil, bad("history.start", "No later outline of this loop ever lies inside the first.")
		}
		from, n = m.After, n-1
	}
	if !(from < until) {
		return nil, bad("history.until", "The times start at %.3g of the extinction time: end them later.", from)
	}
	out := evenly(from, until, n)
	if o.Start == HistoryFromInside {
		out = append([]float64{0}, out...)
	}
	return out, nil
}

func milestones(x *shorten.Tracer, tread float64, tell func(Stage)) (shorten.Milestones, error) {
	if tell != nil {
		tell(Stage{Name: "nesting"})
	}
	// A little wider, so that rounding to a thousandth of the time keeps it.
	return x.Milestones(0, 1.05*tread)
}

// place gives each outline its landing.
func (past *history) place(q *PlanarSolidRequest, rest float64) error {
	n := len(past.shares)
	first, last := past.shares[0], past.shares[n-1]
	past.places, past.stand = make([]float64, n), make([]int, n)
	at := make([]float64, n)
	for k := range n {
		up := float64(k) / float64(n-1)
		if past.Heights == HistoryTime {
			up = (past.shares[k] - first) / (last - first)
		}
		if k == n-1 {
			up = 1
		}
		past.stand[k] = k
		if past.Order == OrderDown {
			up, past.stand[k] = 1-up, n-1-k
		}
		past.places[k], at[past.stand[k]] = up, up
	}
	past.levels = newClimbLevels(at, rest, q.Design.Relief, past.High, q.Profile)
	for i := 1; i < n; i++ {
		if past.levels.layer[i] > past.levels.layer[i-1] {
			continue
		}
		if past.Heights == HistoryTime {
			a, b := slices.Index(past.stand, i-1), slices.Index(past.stand, i)
			return &FieldError{"history.high", fmt.Sprintf("Outlines %d and %d would end on one layer when height follows time. Raise the high rise, or step the heights evenly.", min(a, b)+1, max(a, b)+1)}
		}
		return &FieldError{"history.high", fmt.Sprintf("%d outlines need a layer each between the low and high rises. Raise the high rise, or ask for fewer.", n)}
	}
	return nil
}

// tell fills in the report.
func (past *history) tell(q *PlanarSolidRequest, x *shorten.Tracer) {
	end, _ := x.Followed()
	tr, S := past.trace, past.scale
	r := &HistoryReport{Form: past.Form, Order: past.Order, Heights: past.Heights, Extinction: tr.Extinction, End: end, Nested: tr.Nested}
	for k, o := range tr.Outlines {
		l := past.stand[k]
		r.Outlines = append(r.Outlines, HistoryOutline{T: o.T, Share: past.shares[k], Square: o.T * S * S, Area: o.Area * S * S,
			Radius: math.Sqrt(o.Area/math.Pi) * S, Error: tr.Errors[k] * S, Top: past.levels.tops[l], Layer: past.levels.layer[l]})
	}
	for k, s := range tr.Steps {
		r.Steps = append(r.Steps, HistoryStep{Relation: s.Relation, Gap: s.Gap * S, Need: (tr.Errors[k] + tr.Errors[k+1]) * S, Beyond: s.Beyond * S, Outside: s.Outside})
	}
	if k := r.apart(); k >= 0 {
		r.Reason = r.Steps[k].says(k)
	}
	past.report = r
}

// apart is the first step that does not nest, from 0, or −1.
func (r *HistoryReport) apart() int {
	return slices.IndexFunc(r.Steps, func(s HistoryStep) bool { return s.Relation != shorten.NestInside })
}

// says is why outline k + 2 cannot stand on the one before it, "" when it can.
func (s HistoryStep) says(k int) string {
	switch s.Relation {
	case shorten.NestCross:
		return fmt.Sprintf("Outlines %d and %d cross: %s of the later one lies outside the earlier, by up to %.2f mm.", k+1, k+2, percentOf(s.Outside), s.Beyond)
	case shorten.NestOutside:
		return fmt.Sprintf("Outline %d lies outside outline %d.", k+2, k+1)
	case shorten.NestClose:
		return fmt.Sprintf("Outlines %d and %d come within %.3f mm, too close to tell apart: they are certain to within %.3f mm together.", k+1, k+2, s.Gap, s.Need)
	}
	return ""
}

func percentOf(v float64) string {
	if v < 0.01 {
		return "under 1%"
	}
	return fmt.Sprintf("%.0f%%", 100*v)
}

// refuse names the first pair that does not nest, and the starts that do for
// this loop.
func (past *history) refuse(x *shorten.Tracer, tread float64, tell func(Stage)) error {
	k := past.report.apart()
	s := past.report.Steps[k]
	e := &HistoryRefusal{FieldError: &FieldError{"history.form", past.report.Reason + " Filled, they would show an outline no time had."}, Pair: [2]int{k + 1, k + 2}, Step: s, Offers: []HistoryOffer{}}
	m, err := milestones(x, tread/past.scale, tell)
	if err != nil {
		return e
	}
	until := past.shares[len(past.shares)-1]
	if m.After > 0 && m.After < until && past.Start != HistoryFromInside {
		e.Offers = append(e.Offers, HistoryOffer{HistoryFromInside, m.After})
	}
	if (m.Inward > 0 || x.StartsInward()) && m.Inward < until && past.Start != HistoryFromInward {
		e.Offers = append(e.Offers, HistoryOffer{HistoryFromInward, m.Inward})
	}
	return e
}

// paths are the outlines as the relief's source paths.
func (past *history) paths() []planarPath {
	out := make([]planarPath, len(past.trace.Outlines))
	for k, o := range past.trace.Outlines {
		pts := make([]complex128, len(o.X)+1)
		for i := range o.X {
			pts[i] = complex(o.X[i], o.Y[i])
		}
		pts[len(o.X)] = pts[0]
		out[k] = planarPath{id: fmt.Sprintf("t%d", k), label: fmt.Sprintf("t = %.4g T", past.shares[k]), role: RoleOutlines, member: k,
			points: pts, closed: true, err: past.trace.Errors[k], climb: [2]float64{past.places[k], past.places[k]}}
	}
	return out
}

// budget is how far an outline may be simplified, in millimeters: what of the
// tolerance its own uncertainty leaves, up to the half every relief's lines have,
// and at least a tenth.
func (past *history) budget(tolerance, err float64) float64 {
	return math.Max(tolerance/10, math.Min(tolerance/2, tolerance-err))
}

// uncertain is the most any outline is, in millimeters.
func (past *history) uncertain() float64 { return slices.Max(past.trace.Errors) * past.scale }

// record is the package's record of the outlines, which the settings choose and
// do not list.
func (past *history) record() map[string]any {
	return map[string]any{"history": past.report}
}

// grid is a filled history's plan: the frame's own field, with each node inside
// the clip taking the last outline that holds it. The outlines meet the grid's
// lines at their own polygons' crossings.
func (past *history) grid(p Plan, h, cap float64, lim Limits) (*Grid, []int16, error) {
	p.Strokes = nil
	g, err := Sample(p, h, cap, lim)
	if err != nil {
		return nil, nil, err
	}
	outlines, c0, scale := past.trace.Outlines, past.center, complex(past.scale, 0)
	nx, ny := g.NX, g.NY
	// cuts[a][k][l] are where line l of axis a crosses outline k.
	n := len(outlines)
	o := g.At(0, 0)
	var cuts [2][][][]float64
	for a, lines := range [2]int{ny, nx} {
		cuts[a] = make([][][]float64, n)
		for k, c := range outlines {
			cuts[a][k] = make([][]float64, lines)
			at := func(i int) (u, v float64) { // along the line, across it
				z := (complex(c.X[i], c.Y[i]) - c0) * scale
				if a == 0 {
					return (real(z) - real(o)) / g.H, (imag(z) - imag(o)) / g.H
				}
				return (imag(z) - imag(o)) / g.H, (real(z) - real(o)) / g.H
			}
			for i := range c.X {
				u0, v0 := at(i)
				u1, v1 := at((i + 1) % len(c.X))
				for l := int(math.Ceil(math.Min(v0, v1))); float64(l) < math.Max(v0, v1); l++ {
					if l >= 0 && l < lines {
						cuts[a][k][l] = append(cuts[a][k][l], u0+(u1-u0)*(float64(l)-v0)/(v1-v0))
					}
				}
			}
			for l := range cuts[a][k] {
				sort.Float64s(cuts[a][k][l])
			}
		}
	}
	band := make([]int16, nx*ny) // the last outline that holds a node, from 1; 0 the floor
	for j := range ny {
		for k := range n {
			row := cuts[0][k][j]
			for m := 0; m+1 < len(row); m += 2 {
				for i := max(0, int(math.Ceil(row[m]))); i < nx && float64(i) < row[m+1]; i++ {
					band[j*nx+i] = max(band[j*nx+i], int16(k+1))
				}
			}
		}
	}
	tier := make([]int16, nx*ny)
	inside := func(k int) bool { return cmplx.Abs(g.At(k%nx, k/nx)) < p.Clip }
	for k, b := range band {
		if b == 0 || !inside(k) {
			continue
		}
		v := cmplx.Abs(g.At(k%nx, k/nx)) - p.Clip
		if math.Abs(v) < snap*h {
			v = -snap * h
		}
		g.F[k], tier[k] = v, int16(past.stand[b-1])
	}
	var failed bool
	g.terrace = &terraceEdges{
		cross: func(k, l int) (float64, bool) {
			if !inside(k) || !inside(l) || band[k] == band[l] {
				return 0, false
			}
			lo, hi := min(band[k], band[l]), max(band[k], band[l])
			// The outermost place past which every outline after lo is left, or,
			// where several are, that of the middle one.
			target := lo + (hi-lo+1)/2
			a, line, from, to := 0, k/nx, k%nx, l%nx
			if l == k+nx || k == l+nx {
				a, line, from, to = 1, k%nx, k/nx, l/nx
			}
			best, found := 0.0, false
			for b := target; b <= int16(n); b++ {
				for _, u := range cuts[a][b-1][line] {
					w := (u - float64(from)) / float64(to-from)
					if w < 0 || w > 1 {
						continue
					}
					// The farthest from the higher end.
					if !found || band[k] > band[l] && w > best || band[k] < band[l] && w < best {
						best, found = w, true
					}
				}
			}
			if !found {
				return 0.5, true
			}
			return math.Min(math.Max(best, snap), 1-snap), true
		},
		inside: func(x complex128, tr int16) bool {
			r := cmplx.Abs(x)
			if r < p.Clip {
				z := c0 + x/scale
				for k := n - 1; k >= 0; k-- {
					if shorten.Inside(outlines[k], real(z), imag(z)) {
						return past.stand[k] >= int(tr)
					}
				}
				return false
			}
			return tr == 0 && p.Frame > 0 && math.Abs(r-(p.Clip+p.Frame/2)) < p.Frame/2 && r < p.Outer
		},
		failed: &failed,
	}
	return g, tier, nil
}

// filled reports a filled history as the climb it is, from the solid's own
// faces: a landing each outline, and the upright walls between them.
func (past *history) filled(m *Mesh, framed bool) *ClimbReport {
	l := past.levels
	n := len(l.tops)
	r := &ClimbReport{Low: l.tops[0], High: l.tops[n-1], Regions: n, Levels: n, FloorLayer: l.floor}
	if framed {
		r.Regions++
		r.Roles = append(r.Roles, ClimbRole{"frame", l.tops[0], l.tops[0]})
	}
	area := make([]float64, n)
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		nx := (b[1]-a[1])*(c[2]-a[2]) - (b[2]-a[2])*(c[1]-a[1])
		ny := (b[2]-a[2])*(c[0]-a[0]) - (b[0]-a[0])*(c[2]-a[2])
		nz := (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
		if nx == 0 && ny == 0 {
			if k := slices.Index(l.tops, a[2]); k >= 0 && nz > 0 {
				area[k] += nz / 2
			}
		} else if min(a[2], b[2], c[2]) >= l.tops[0] {
			r.Walls += math.Hypot(nx, ny) / 2
		}
	}
	below := l.floor
	for k, z := range l.tops {
		r.Landings = append(r.Landings, ClimbLanding{From: k + 1, To: k + 1, Asked: [2]float64{l.asked[k], l.asked[k]}, Top: z, First: below + 1, Layer: l.layer[k], Area: area[k]})
		below = l.layer[k]
	}
	// Every outline is a wall's whole top edge.
	gap := float32(math.NaN())
	for k, o := range past.trace.Outlines {
		mem := ClimbMember{Index: k, Value: past.shares[k], Top: l.tops[past.stand[k]], Drawn: true, Shown: 1}
		mem.Trace[0] = len(r.Trace) / 3
		for i := range len(o.X) + 1 {
			z := (complex(o.X[i%len(o.X)], o.Y[i%len(o.X)]) - past.center) * complex(past.scale, 0)
			r.Trace = append(r.Trace, float32(real(z)), float32(imag(z)), float32(mem.Top))
		}
		r.Trace = append(r.Trace, gap, gap, gap)
		mem.Trace[1] = len(r.Trace) / 3
		r.Members = append(r.Members, mem)
	}
	return r
}

// historyChecks are a history's own: that filled outlines nest and leave treads
// a printer can show, and which ridges lie wholly under higher ones.
func (r *ClimbReport) historyChecks(q PlanarSolidRequest) []CheckItem {
	h := r.History
	var out []CheckItem
	if h.Form == HistoryFilled {
		gap, need, at := math.Inf(1), 0.0, 0
		for k, s := range h.Steps {
			if s.Gap < gap {
				gap, at = s.Gap, k
			}
			need = math.Max(need, s.Need)
		}
		return append(out,
			CheckItem{ID: "nested", Label: "Each outline inside the one before", Required: true, Evidence: Sampled, Status: pass(h.Nested), Value: gap, Limit: need,
				Detail: fmt.Sprintf("by %.3g mm or more, where two outlines are uncertain by at most %.2g mm together", gap, need)},
			CheckItem{ID: "tread", Label: "Narrowest tread", Required: true, Evidence: Sampled, Status: pass(gap >= q.Profile.XYDetail), Value: gap, Limit: q.Profile.XYDetail,
				Detail: fmt.Sprintf("the least of the step's flats, between outlines %d and %d", at+1, at+2),
				Hint:   "Ask for fewer outlines, or enlarge the plaque."})
	}
	var hidden []int
	for _, m := range r.Members {
		if m.Shown == 0 {
			hidden = append(hidden, m.Index)
		}
	}
	if len(hidden) > 0 {
		names, lies := fmt.Sprintf("outline %d", hidden[0]+1), "lies"
		if len(hidden) > 1 {
			names, lies = "outlines "+spreadPlaces(hidden), "lie"
		}
		out = append(out, CheckItem{ID: "climb-hidden", Label: "Outlines under higher ones", Evidence: Sampled, Status: StatusWarn, Value: float64(len(hidden)),
			Detail: fmt.Sprintf("%s %s wholly under higher ones", names, lies)})
	}
	return out
}
