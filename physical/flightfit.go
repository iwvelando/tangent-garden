package physical

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"sort"
	"strconv"

	"tangentgarden/engine3"
)

// Which intervals of a flight print. Almost no stop chosen at random keeps
// the clearance, so these find the ones that do: how far a start can run,
// the smallest change that opens a close pass, and the longest stretches of
// a whole run. They read only the centerlines, by the same rule as the
// solid's own checks (self and clearance), and build nothing.

// FlightFit is what the clearance allows a requested flight or chase. Run is
// the latest time the interval can end, from its start, at this size, tube and
// tilt, and Whole whether that is where the run itself ends, at Stop. When the
// interval does not keep the clearance, Remedies are the changes that are
// each enough alone; there may be none. Paths joined where they end run as far
// as the chase does.
type FlightFit struct {
	Clear    bool           `json:"clear"`
	Run      float64        `json:"run"`
	Whole    bool           `json:"whole"`
	Stop     float64        `json:"stop"`
	Remedies []FlightRemedy `json:"remedies"`
}

// FlightRemedy is one change that makes the strands keep the clearance: an
// earlier "end", a later "start", a thinner "diameter", a larger "size", a
// seed or pursuer to "omit", which may need an earlier end too, or, for a
// chase, a "join" where its paths end together. Every field holds its value
// after the change.
type FlightRemedy struct {
	Kind     string   `json:"kind"`
	Start    float64  `json:"start"`
	End      float64  `json:"end"`
	Size     float64  `json:"size"`
	Diameter float64  `json:"diameter"`
	Omit     []string `json:"omit"`
	// Meet is a chase's own, and empty for a flight.
	Meet string `json:"meet,omitempty"`
}

// FlightStretch is an interval that keeps the clearance and cannot be
// lengthened, and its tubes' length in millimeters.
type FlightStretch struct {
	Start  float64 `json:"start"`
	End    float64 `json:"end"`
	Length float64 `json:"length"`
}

// apply is the request after the change. Its base and posts stay, thinned
// with the tube.
func (m FlightRemedy) apply(q PathSolidRequest) PathSolidRequest {
	src := q.Sources[0]
	src = src.over(m.Start, m.End)
	src.Omit = m.Omit
	if src.Chase != nil && m.Meet != "" {
		src.Chase.Meet = m.Meet
	}
	q.Sources = []PathSource{src}
	q.Size, q.Diameter = m.Size, m.Diameter
	if q.Base != nil {
		b := *q.Base
		b.Sink = math.Min(b.Sink, q.Diameter)
		q.Base = &b
	}
	q.Tolerance = math.Min(q.Tolerance, q.Diameter/4)
	var posts []PathPost
	for _, p := range q.Posts {
		if p.T >= m.Start && p.T <= m.End && !slices.Contains(m.Omit, p.Member) {
			p.Diameter = math.Min(p.Diameter, m.Diameter)
			posts = append(posts, p)
		}
	}
	q.Posts = posts
	return q
}

// over is a replayed source with another interval.
func (s PathSource) over(start, end float64) PathSource {
	if s.Flight != nil {
		f := *s.Flight
		f.Start, f.End = start, end
		s.Flight = &f
	}
	if s.Chase != nil {
		c := *s.Chase
		c.Start, c.End = start, end
		s.Chase = &c
	}
	return s
}

// interval is a replayed source's interval, and the times its run is asked for.
func (s PathSource) interval() (start, end, min, max float64) {
	if s.Chase != nil {
		return s.Chase.Start, s.Chase.End, s.Chase.Pursuit.Min, s.Chase.Pursuit.Max
	}
	return s.Flight.Start, s.Flight.End, s.Flight.Field.Min, s.Flight.Field.Max
}

// replayed is which kind of source it is, and the ID of its path k.
func (s PathSource) replayed() (kind string, member func(k int) string) {
	if s.Chase != nil {
		return "chase", chaseID
	}
	return "flight", flightID
}

// replay is the kept paths over the interval.
func (s PathSource) replay() ([]engine3.Flight, error) {
	_, id := s.replayed()
	keep := func(k int) bool { return !slices.Contains(s.Omit, id(k)) }
	if s.Chase != nil {
		c, err := s.Chase.Chase(keep)
		if err != nil {
			return nil, err
		}
		return c.Paths, nil
	}
	return s.Flight.Flights(keep)
}

// reach is the last time every kept path has a state.
func (s PathSource) reach() (float64, error) {
	if s.Chase != nil {
		end, err := s.Chase.Reach()
		if err != nil {
			return 0, err
		}
		// Short of the chase's own end by its last digits, for a field to show.
		step := math.Pow(10, math.Floor(math.Log10(end-s.Chase.Pursuit.Min))-6)
		return short(end, step, false), nil
	}
	return s.Flight.Reach(func(k int) bool { return !slices.Contains(s.Omit, flightID(k)) })
}

// leastBow is the least length of a stretch worth printing, in sizes: a
// shorter one is hardly more than a bow.
const leastBow = 1.5

// runLine is one trajectory sampled finely, in world units.
type runLine struct {
	id   string
	t, s []float64
	p    []vec3
}

// at is the line's place at time t.
func (l *runLine) at(t float64) (p vec3, s float64) {
	i := max(1, min(len(l.t)-1, sort.SearchFloat64s(l.t, t)))
	u := math.Max(0, math.Min(1, (t-l.t[i-1])/(l.t[i]-l.t[i-1])))
	return l.p[i-1].add(l.p[i].sub(l.p[i-1]).mul(u)), l.s[i-1] + (l.s[i]-l.s[i-1])*u
}

// flightRuns is a request's trajectories from its start as far as they are
// known, for trying intervals, sizes and tubes.
type flightRuns struct {
	q     PathSolidRequest
	lim   PathLimits
	lines []*runLine
	// from and to are the times the lines cover; stop is where the run ends.
	from, to, stop float64
}

// fitSamples bounds the lines' samples: a run longer than they follow is
// searched as far as they reach.
const fitSamples = 60_000

// newFlightRuns follows the kept seeds from the given time to the run's end
// or the sample bound, within about half the path error once printed.
func newFlightRuns(q PathSolidRequest, lim PathLimits, from float64) (*flightRuns, error) {
	if len(q.Sources) != 1 || q.Sources[0].Flight == nil && q.Sources[0].Chase == nil {
		return nil, &FieldError{"sources", "Only a vector field's trajectories or a pursuit's paths have an interval to fit."}
	}
	src := q.Sources[0]
	kind, id := src.replayed()
	stop, err := src.reach()
	if err != nil {
		return nil, replayError(0, kind, err)
	}
	f := &flightRuns{q: q, lim: lim, from: from, to: stop, stop: stop}
	if !(stop > from) {
		return nil, &FieldError{"sources.0." + kind + ".start", "The run stops before this start."}
	}
	flights, err := src.over(from, stop).replay()
	if err != nil {
		return nil, replayError(0, kind, err)
	}
	if len(flights) == 0 {
		return nil, &FieldError{"sources.0.omit", "Every curve is left out: keep at least one."}
	}
	left := fitSamples / len(flights)
	lo, hi := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}, vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for _, fl := range flights {
		for _, t := range fl.Knots {
			r, _, _, _ := fl.At(t)
			for k, x := range v3(r) {
				lo[k], hi[k] = math.Min(lo[k], x), math.Max(hi[k], x)
			}
		}
	}
	eps := q.Tolerance / (q.Size - q.Diameter) / 2 * math.Max(hi[0]-lo[0], math.Max(hi[1]-lo[1], hi[2]-lo[2]))
	for _, fl := range flights {
		l := &runLine{id: id(fl.Seed)}
		put := func(t float64, p vec3) {
			if n := len(l.p); n > 0 {
				d := p.sub(l.p[n-1]).norm()
				if d == 0 {
					return
				}
				l.s = append(l.s, l.s[n-1]+d)
			} else {
				l.s = append(l.s, 0)
			}
			l.t, l.p = append(l.t, t), append(l.p, p)
		}
		var follow func(a, b float64, pa, pb vec3, depth int)
		follow = func(a, b float64, pa, pb vec3, depth int) {
			dev := 0.
			var mid vec3
			for k := range 3 {
				r, _, _, _ := fl.At(a + (b-a)*float64(k+1)/4)
				dev = math.Max(dev, pointSegment(v3(r), pa, pb))
				if k == 1 {
					mid = v3(r)
				}
			}
			if dev > eps && depth < 30 && len(l.p) < left {
				follow(a, (a+b)/2, pa, mid, depth+1)
				follow((a+b)/2, b, mid, pb, depth+1)
				return
			}
			put(b, pb)
		}
		r, _, _, _ := fl.At(fl.Lo)
		p := v3(r)
		put(fl.Lo, p)
		for i := 1; i < len(fl.Knots); i++ {
			if len(l.p) >= left {
				f.to = math.Min(f.to, fl.Knots[i-1])
				break
			}
			r, _, _, _ := fl.At(fl.Knots[i])
			follow(fl.Knots[i-1], fl.Knots[i], p, v3(r), 0)
			p = v3(r)
		}
		if len(l.p) < 2 {
			return nil, &FieldError{"sources.0.flight.seeds", "A seed never moves over this interval: leave it out."}
		}
		f.lines = append(f.lines, l)
	}
	return f, nil
}

// replayError names the refusal of a replayed source, a "flight" or a "chase",
// by its request path.
func replayError(i int, kind string, err error) error {
	at := fmt.Sprintf("sources.%d.%s", i, kind)
	var fe *engine3.FieldError
	if errors.As(err, &fe) {
		return &FieldError{at + "." + fe.Field, fe.Message}
	}
	return &FieldError{at, err.Error()}
}

// trial is an interval at a size and tube: whether its strands keep the
// clearance, as the solid's checks decide it, and its tubes' length. clash
// names the two curves of a pass that breaks it.
type trial struct {
	ok     bool
	length float64
	ms     []*member
	clash  [2]string
}

func (f *flightRuns) try(lo, hi, size, diameter float64) trial {
	return f.tryPairs(lo, hi, size, diameter, func(nearPair) bool { return true })
}

// tryPairs is try, minding only the pairs of strands that count accepts.
func (f *flightRuns) tryPairs(lo, hi, size, diameter float64, count func(nearPair) bool) trial {
	var ms []*member
	a, b := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}, vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for _, l := range f.lines {
		m := &member{id: l.id}
		put := func(p vec3) {
			for k := range 3 {
				a[k], b[k] = math.Min(a[k], p[k]), math.Max(b[k], p[k])
			}
			if n := len(m.p); n == 0 || p != m.p[n-1] {
				m.p = append(m.p, p)
			}
		}
		p, _ := l.at(lo)
		put(p)
		for i := sort.SearchFloat64s(l.t, lo); i < len(l.t) && l.t[i] < hi; i++ {
			put(l.p[i])
		}
		p, _ = l.at(hi)
		put(p)
		if len(m.p) < 2 {
			return trial{}
		}
		ms = append(ms, m)
	}
	side := math.Max(b[0]-a[0], math.Max(b[1]-a[1], b[2]-a[2]))
	if !(side > 0) {
		return trial{}
	}
	scale, center := (size-diameter)/side, a.add(b).mul(0.5)
	out := trial{ms: ms}
	r, c, e := diameter/2, f.q.Clearance, math.Min(f.q.Tolerance, diameter/4)
	for _, m := range ms {
		m.s = make([]float64, len(m.p))
		for i := range m.p {
			m.p[i] = m.p[i].sub(center).mul(scale)
			if i > 0 {
				m.s[i] = m.s[i-1] + m.p[i].sub(m.p[i-1]).norm()
			}
		}
		m.length = m.s[len(m.s)-1]
		m.err = e
		out.length += m.length
	}
	var pass nearPair
	var broken bool
	var err error
	if f.q.Sources[0].joins() {
		var m meeting
		if m, err = meetAll(ms, r, c, math.Max(f.q.Profile.Strut, f.q.Profile.XYDetail), f.lim); err == nil {
			pass, broken = m.breaks()
		}
	} else {
		pass, broken, err = closePass(ms, r, c, f.lim, count)
	}
	if broken {
		out.clash = [2]string{ms[pass.a].id, ms[pass.b].id}
	}
	out.ok = err == nil && !broken
	return out
}

// short rounds a time toward from, to a whole number of steps, without a
// floating-point tail.
func short(t, step float64, up bool) float64 {
	n := math.Floor(t/step + 1e-9)
	if up {
		n = math.Ceil(t/step - 1e-9)
	}
	v, _ := strconv.ParseFloat(strconv.FormatFloat(n*step, 'g', 12, 64), 64)
	return v
}

// fineStep is a power of ten between a five-hundredth and a five-thousandth
// of a span: the steps times are offered in.
func fineStep(span float64) float64 {
	return math.Pow(10, math.Floor(math.Log10(span/500)))
}

// last bisects whole steps between good, which passes, and bad, which does
// not, for the last that passes.
func last(good, bad int, pass func(int) bool) int {
	for abs(bad-good) > 1 {
		if mid := (good + bad) / 2; pass(mid) {
			good = mid
		} else {
			bad = mid
		}
	}
	return good
}

func abs(n int) int { return max(n, -n) }

// confirmed tries a change on the request's own members, sampled exactly as
// its solid would be.
func confirmed(q PathSolidRequest, m FlightRemedy, lim PathLimits) bool {
	q = m.apply(q)
	ms, _, err := placedMembers(&q, lim)
	if err != nil {
		return false
	}
	if m.Kind == "size" && !fitsBed(ms, q) {
		return false
	}
	return strandsClear(ms, q, lim)
}

// meets is whether every kept path is joined to another after the change.
func (m FlightRemedy) meets(q PathSolidRequest, lim PathLimits) bool {
	q = m.apply(q)
	ms, _, err := placedMembers(&q, lim)
	if err != nil {
		return false
	}
	ends, err := q.endsJoined(ms, lim)
	for k := range ms {
		if err != nil || !slices.ContainsFunc(ends, func(e [2]int) bool { return e[0] == k || e[1] == k }) {
			return false
		}
	}
	return true
}

// closePass finds a pass closer than the clearance c between strands of radius
// r, among the pairs count accepts, by the solid's own rule for one curve's
// strands and for curves kept apart.
func closePass(ms []*member, r, c float64, lim PathLimits, count func(nearPair) bool) (pass nearPair, broken bool, err error) {
	worst := 0.
	for _, m := range ms {
		worst = math.Max(worst, m.err)
	}
	_, err = scanPairsUntil(ms, 2*r+c+2*worst, math.Pi*(r+c/2), lim, func(p nearPair) bool {
		if p.d-2*r-ms[p.a].err-ms[p.b].err < c && count(p) {
			pass, broken = p, true
		}
		return broken
	})
	return pass, broken, err
}

// strandsClear is whether every strand keeps the clearance, apart from a joined
// chase's where its paths end together.
func strandsClear(ms []*member, q PathSolidRequest, lim PathLimits) bool {
	if len(q.Sources) == 1 && q.Sources[0].joins() {
		m, err := meetAll(ms, q.Diameter/2, q.Clearance, math.Max(q.Profile.Strut, q.Profile.XYDetail), lim)
		_, broken := m.breaks()
		return err == nil && !broken
	}
	_, broken, err := closePass(ms, q.Diameter/2, q.Clearance, lim, func(nearPair) bool { return true })
	return err == nil && !broken
}

// fitsBed is whether seated members and their disk fit the profile's volume.
func fitsBed(ms []*member, q PathSolidRequest) bool {
	r := q.Diameter / 2
	lo, hi := vec3{math.Inf(1), math.Inf(1), 0}, vec3{math.Inf(-1), math.Inf(-1), 0}
	for _, m := range ms {
		for _, p := range m.p {
			for k := range 3 {
				lo[k], hi[k] = math.Min(lo[k], p[k]-r), math.Max(hi[k], p[k]+r)
			}
		}
	}
	if q.Base != nil {
		at, R, _ := footing(ms, q)
		for k := range 2 {
			lo[k], hi[k] = math.Min(lo[k], at[k]-R), math.Max(hi[k], at[k]+R)
		}
	}
	for k, room := range q.Profile.Envelope {
		if hi[k]-lo[k] > room {
			return false
		}
	}
	return true
}

// runTo is the latest end from lo, no later than f.to, that keeps the
// clearance, in whole steps, and whether the run itself ends there. It walks
// on from an end known to pass, or known not to, before it bisects, so that a
// long run costs no more than the stretch that fits.
func (f *flightRuns) runTo(lo, hi, step float64) (float64, bool) {
	pass := func(t float64) bool { return f.try(lo, t, f.q.Size, f.q.Diameter).ok }
	good, bad := lo, hi
	if pass(hi) {
		good = hi
		for reach := (hi - lo) / 8; ; reach *= 1.5 {
			if good >= f.to {
				return f.to, f.to == f.stop
			}
			next := math.Min(f.to, good+reach)
			if !pass(next) {
				bad = next
				break
			}
			good = next
		}
	}
	for bad-good > step/4 {
		if mid := (good + bad) / 2; pass(mid) {
			good = mid
		} else {
			bad = mid
		}
	}
	return math.Max(math.Min(short(good, step, false), good), lo), false
}

// FitFlight says how far a request's flight can run and, when its strands
// come closer than the clearance, what would open them.
func FitFlight(q PathSolidRequest, lim PathLimits) (*FlightFit, error) {
	ms, _, err := placedMembers(&q, lim)
	if err != nil {
		return nil, err
	}
	src := q.Sources[0]
	if src.Flight == nil && src.Chase == nil {
		_, err := newFlightRuns(q, lim, 0)
		return nil, err
	}
	lo, hi, from, to := src.interval()
	if lo == 0 && hi == 0 {
		lo, hi = from, to
	}
	f, err := newFlightRuns(q, lim, lo)
	if err != nil {
		return nil, err
	}
	hi = math.Min(hi, f.to)
	step := fineStep(hi - lo)
	out := &FlightFit{Clear: strandsClear(ms, q, lim), Stop: f.stop, Remedies: []FlightRemedy{}}
	now := FlightRemedy{Start: lo, End: hi, Size: q.Size, Diameter: q.Diameter, Omit: slices.Clone(src.Omit)}
	if src.Chase != nil {
		if now.Meet = MeetApart; src.joins() {
			now.Meet = MeetJoin
		}
	}
	// offer confirms a change on the solid's own samples, easing it a few
	// steps where the lines were a hair more generous.
	offer := func(m FlightRemedy, ease func(*FlightRemedy)) (FlightRemedy, bool) {
		for range 6 {
			if m.End > m.Start && confirmed(q, m, lim) {
				return m, true
			}
			ease(&m)
		}
		return m, false
	}
	worth := func(g *flightRuns, m FlightRemedy) bool {
		return g.try(m.Start, m.End, m.Size, m.Diameter).length >= leastBow*m.Size
	}
	earlier := func(m *FlightRemedy) { m.End = short(m.End-step, step, false) }
	end := now
	end.Kind = "end"
	if src.joins() {
		// Joined paths run to the chase's own end, if they can be joined there.
		out.Run, end.End = hi, f.stop
		if confirmed(q, end, lim) {
			out.Run, out.Whole = f.stop, true
			if !out.Clear {
				out.Remedies = append(out.Remedies, end)
			}
		}
	} else if end.End, out.Whole = f.runTo(lo, hi, step); end.End == hi && out.Clear {
		out.Run = hi
	} else if m, ok := offer(end, earlier); ok {
		out.Run, out.Whole = m.End, out.Whole && m.End == end.End
		if !out.Clear && worth(f, m) {
			out.Remedies = append(out.Remedies, m)
		}
	}
	if out.Clear {
		out.Run = math.Max(out.Run, hi)
		return out, nil
	}
	// A chase's paths joined, where the interval ends or where the chase does.
	if src.Chase != nil && !src.joins() {
		for _, t := range []float64{hi, f.stop} {
			m := now
			m.Kind, m.Meet, m.End = "join", MeetJoin, t
			if confirmed(q, m, lim) && m.meets(q, lim) {
				out.Remedies = append(out.Remedies, m)
				break
			}
		}
	}
	// A later start, to the same end.
	if n := int(math.Floor((hi - lo) / step)); n > 1 {
		at := func(i int) float64 { return hi - float64(i)*step }
		i := last(1, n+1, func(i int) bool { return at(i) >= lo && f.try(at(i), hi, q.Size, q.Diameter).ok })
		m := now
		m.Kind, m.Start = "start", short(at(i), step, true)
		if m, ok := offer(m, func(m *FlightRemedy) { m.Start = short(m.Start+step, step, true) }); ok && worth(f, m) {
			out.Remedies = append(out.Remedies, m)
		}
	}
	// A thinner tube, in tenths of a millimeter, no thinner than the profile
	// prints.
	thin := int(math.Ceil(10*math.Max(q.Profile.Strut, q.Profile.XYDetail) - 1e-9))
	if wide := int(math.Ceil(10*q.Diameter - 1e-9)); thin < wide && f.try(lo, hi, q.Size, float64(thin)/10).ok {
		i := last(thin, wide, func(i int) bool { return f.try(lo, hi, q.Size, float64(i)/10).ok })
		m := now
		m.Kind, m.Diameter = "diameter", float64(i)/10
		if m, ok := offer(m, func(m *FlightRemedy) { m.Diameter = math.Round(10*m.Diameter-1) / 10 }); ok && m.Diameter >= float64(thin)/10 {
			out.Remedies = append(out.Remedies, m)
		}
	}
	// A larger size, in whole millimeters, as far as the printer reaches.
	if small := int(math.Floor(q.Size)); small < 300 && f.try(lo, hi, 300, q.Diameter).ok {
		i := last(300, small, func(i int) bool { return f.try(lo, hi, float64(i), q.Diameter).ok })
		m := now
		m.Kind, m.Size = "size", float64(i)
		if m, ok := offer(m, func(m *FlightRemedy) { m.Size++ }); ok && m.Size <= 300 {
			out.Remedies = append(out.Remedies, m)
		}
	}
	// One seed fewer, where two curves clash: whichever of the pair leaves
	// the longer piece, stopped where it must be.
	if t := f.tryPairs(lo, hi, q.Size, q.Diameter, func(p nearPair) bool { return p.a != p.b }); t.clash[0] != t.clash[1] {
		var best FlightRemedy
		length := 0.
		for _, id := range []string{t.clash[1], t.clash[0]} {
			g := *f
			g.lines = slices.DeleteFunc(slices.Clone(f.lines), func(l *runLine) bool { return l.id == id })
			m := now
			m.Kind, m.Omit = "omit", append(slices.Clone(src.Omit), id)
			slices.Sort(m.Omit)
			if !g.try(lo, hi, q.Size, q.Diameter).ok {
				m.End, _ = g.runTo(lo, hi, step)
			}
			if m, ok := offer(m, earlier); ok && worth(&g, m) {
				if l := g.try(m.Start, m.End, m.Size, m.Diameter).length; l > length*1.001 {
					best, length = m, l
				}
			}
		}
		if length > 0 {
			out.Remedies = append(out.Remedies, best)
		}
	}
	return out, nil
}

// stretchStarts is how many starts a search tries along a run.
const stretchStarts = 600

// FlightStretches finds the longest stretches of a request's run that keep
// the clearance at its size, tube and tilt, whatever interval it asks for:
// at most five, longest first, no two sharing more than half of the shorter.
func FlightStretches(q PathSolidRequest, lim PathLimits) ([]FlightStretch, error) {
	if err := q.validate(); err != nil {
		return nil, err
	}
	if len(q.Sources) != 1 || q.Sources[0].Flight == nil {
		return nil, &FieldError{"sources", "Only a vector field's trajectories have stretches to find."}
	}
	field := q.Sources[0].Flight.Field
	f, err := newFlightRuns(q, lim, field.Min)
	if err != nil {
		return nil, err
	}
	// The least of 1, 2 or 5 times a power of ten that tries no more starts.
	step := fineStep(f.to - f.from)
	for _, k := range []float64{2, 2.5, 2} {
		if (f.to-f.from)/step > stretchStarts {
			step *= k
		}
	}
	first := int(math.Ceil(f.from/step - 1e-9))
	at := func(i int) float64 { return math.Max(f.from, math.Min(f.to, short(float64(i)*step, step, false))) }
	final := int(math.Floor(f.to/step + 1e-9))
	var all []FlightStretch
	// The end each start reaches only moves on: a stretch inside one that
	// passes passes too.
	end, was := first+1, first
	for i := first; i < final; i++ {
		end = max(end, i+1)
		length := 0.
		for end <= final {
			t := f.try(at(i), at(end), q.Size, q.Diameter)
			if !t.ok {
				break
			}
			length = t.length
			end++
		}
		// Only one that starts as early as it can.
		if end > was && length >= leastBow*q.Size {
			all = append(all, FlightStretch{Start: at(i), End: at(end - 1), Length: length})
		}
		was = max(was, end)
	}
	slices.SortStableFunc(all, func(a, b FlightStretch) int {
		switch {
		case a.Length > b.Length:
			return -1
		case a.Length < b.Length:
			return 1
		}
		return 0
	})
	out := []FlightStretch{}
	for _, s := range all {
		if len(out) == 5 {
			break
		}
		if slices.ContainsFunc(out, func(o FlightStretch) bool {
			return math.Min(s.End, o.End)-math.Max(s.Start, o.Start) > 0.5*math.Min(s.End-s.Start, o.End-o.Start)
		}) {
			continue
		}
		m := FlightRemedy{Start: s.Start, End: s.End, Size: q.Size, Diameter: q.Diameter, Omit: q.Sources[0].Omit}
		for range 4 {
			if confirmed(q, m, lim) {
				s.End = m.End
				out = append(out, s)
				break
			}
			m.End = short(m.End-step, step, false)
		}
	}
	return out, nil
}
