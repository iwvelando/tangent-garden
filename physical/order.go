package physical

// A climb in order (#775): an engraving's members, each at one height by its
// value of the parameter that changes, from the first's at the low rise to the
// last's at the high one, or the other way around.
//
// A member of value v stands v − v₀ over vₙ₋₁ − v₀ of the way up, so members
// spaced unevenly step unevenly, a descending interval climbs as an ascending
// one does, and a member that draws nothing leaves its step empty. The value
// is the source's own: neither the members drawn, the part of them inside the
// disk nor an engraving's playback changes it.
//
// Everything a member draws takes its height, except a line that every member
// draws alike, as a fixed mirror under a moving lamp. That line would have
// every height at once. It is no member's, and stays low with the frame
// whichever way the climb runs. Where lines cross, the highest wins over its
// own width (climb.go), so turning the climb around changes what shows and
// never the plan. Docs: docs/mathematics.md, Members that rise in order.

import (
	"cmp"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strconv"
	"strings"
)

// The orders a climb may take an engraving's members in.
const (
	// OrderUp stands the first member low and the last high.
	OrderUp = "up"
	// OrderDown stands the first member high and the last low.
	OrderDown = "down"
)

const (
	// traceStep is how far apart a member's trace reads the surface, in
	// millimeters: a quarter of the narrowest line a 0.4 mm nozzle makes would
	// show no more of it at the size a plaque is drawn.
	traceStep = 0.5
	// maxTrace is about how many points the traces take between them, 2.4 MB:
	// longer engravings are read farther apart.
	maxTrace = 200_000
)

// ClimbMember is one member's place in a climb in order: its value of the
// parameter, the top its lines stand at, or would if it drew any, in
// millimeters above the bed, whether a line of its own lies in the disk, the
// share of those lines that no higher one covers, and its part of the report's
// Trace, from one point to before another.
type ClimbMember struct {
	Index int     `json:"index"`
	Value float64 `json:"value"`
	Top   float64 `json:"top"`
	Drawn bool    `json:"drawn"`
	Shown float64 `json:"shown"`
	Trace [2]int  `json:"trace"`
}

func plainNumber(v float64) string { return strconv.FormatFloat(v, 'g', 6, 64) }

// validateValues checks the members' values, which the source may give whether
// or not they climb.
func (src *PlanarSource) validateValues() error {
	if len(src.Values) == 0 {
		return nil
	}
	if src.Kind != PlanarEngraving {
		return &FieldError{"source.values", "Only an engraving's members have values."}
	}
	if len(src.Values) != len(src.Studies) {
		return &FieldError{"source.values", "Give every member its value, or none."}
	}
	for i, v := range src.Values {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return &FieldError{fmt.Sprintf("source.values.%d", i), "A member's value must be finite."}
		}
	}
	return nil
}

// validateOrder checks that there is an order to climb in.
func (c *Climb) validateOrder(src *PlanarSource) error {
	if c.Order == "" {
		return nil
	}
	if c.Order != OrderUp && c.Order != OrderDown {
		return &FieldError{"climb.order", "Choose which end stands low: up from the first member, or down from it."}
	}
	if src.Kind != PlanarEngraving {
		return &FieldError{"climb.order", "Only an engraving's members have an order to climb in."}
	}
	if len(src.Values) == 0 {
		return &FieldError{"source.values", "A climb in order needs every member's value."}
	}
	if err := src.validateValues(); err != nil {
		return err
	}
	first, last := src.Values[0], src.Values[len(src.Values)-1]
	if slices.Min(src.Values) == slices.Max(src.Values) {
		return &FieldError{"climb", fmt.Sprintf("Nothing climbs here: every member's value is %s. Give the engraving two different ends, or choose another height.", plainNumber(first))}
	}
	for i, v := range src.Values {
		if v < min(first, last) || v > max(first, last) {
			return &FieldError{fmt.Sprintf("source.values.%d", i), fmt.Sprintf("Member %d's value, %s, lies outside the first and last members', %s to %s.", i+1, plainNumber(v), plainNumber(first), plainNumber(last))}
		}
	}
	return nil
}

// orderPlaces are how far up each member stands, 0–1, exact at both ends.
func orderPlaces(values []float64, order string) []float64 {
	first, last := values[0], values[len(values)-1]
	out := make([]float64, len(values))
	for i, v := range values {
		// Halved, so that two ends of opposite signs cannot overflow.
		out[i] = (v/2 - first/2) / (last/2 - first/2)
		if order == OrderDown {
			out[i] = 1 - out[i]
		}
	}
	return out
}

// orderPaths stands every path at its member's place, and those that every
// member draws alike at 0. Circles become polylines within eps, in source
// units, since a climb's lines are straight. It returns how many lines of each
// role are shared.
func orderPaths(paths []planarPath, places []float64, eps float64) (map[string]int, error) {
	points := 0
	for i := range paths {
		p := &paths[i]
		p.climb = [2]float64{places[p.member], places[p.member]}
		p.contact, p.behind = "", 0
		if p.circle {
			n := max(12, math.Ceil(math.Pi/math.Acos(math.Max(0, 1-eps/p.radius))))
			if points += int(math.Min(n, MaxPlanarPoints)); points > MaxPlanarPoints {
				return nil, limitError{"number of source points"}
			}
			for k := range int(n) + 1 {
				p.points = append(p.points, p.center+cmplx.Rect(p.radius, 2*math.Pi*float64(k%int(n))/n))
			}
			p.circle, p.closed, p.err = false, true, p.radius*(1-math.Cos(math.Pi/n))
		}
	}
	// A line's name within its member, which the same line has in every other.
	name := func(p planarPath) string { return p.id[strings.IndexByte(p.id, '/')+1:] }
	members := map[int]bool{}
	alike := map[string][]int{}
	for i, p := range paths {
		members[p.member] = true
		if at := alike[name(p)]; len(at) == 0 || slices.Equal(paths[at[0]].points, p.points) {
			alike[name(p)] = append(at, i)
		}
	}
	shared := map[string]int{}
	left := len(paths)
	for _, at := range alike {
		if len(members) < 2 || len(at) != len(members) {
			continue
		}
		shared[paths[at[0]].role]++
		left -= len(at)
		for k, i := range at {
			paths[i].shared, paths[i].again, paths[i].climb = true, k > 0, [2]float64{}
		}
	}
	if left == 0 && len(paths) > 0 {
		return nil, &FieldError{"climb", "Nothing climbs here: every member draws the same lines. Draw the lines its value changes, or choose another height."}
	}
	return shared, nil
}

// orderLine is a line of a member's own, clipped to the disk, in millimeters.
type orderLine struct {
	member int
	role   string
	points []complex128
}

// inOrder reports each member's height and what shows of it, along its curves
// or, where the disk holds none of its own, its construction lines.
func (r *ClimbReport) inOrder(c *climbField, values, places []float64, lines []orderLine, paths []planarPath, shared map[string]int) {
	for k, v := range values {
		r.Members = append(r.Members, ClimbMember{Index: k, Value: v, Top: c.top(places[k])})
	}
	r.sharedLines = shared
	for _, role := range []string{RoleCurve, RoleConstruction, RoleConstructionLines} {
		if shared[role] > 0 && !slices.ContainsFunc(paths, func(p planarPath) bool { return p.role == role && !p.shared }) {
			r.Shared = append(r.Shared, role)
		}
	}
	for _, l := range lines {
		r.Members[l.member].Drawn = true
	}
	curved := make([]bool, len(r.Members))
	for _, l := range lines {
		curved[l.member] = curved[l.member] || l.role != RoleConstructionLines
	}
	lines = slices.DeleteFunc(lines, func(l orderLine) bool { return curved[l.member] && l.role == RoleConstructionLines })
	total := 0.0
	for _, l := range lines {
		for i := 1; i < len(l.points); i++ {
			total += cmplx.Abs(l.points[i] - l.points[i-1])
		}
	}
	step := math.Max(traceStep, total/maxTrace)
	gap := float32(math.NaN())
	for k := range r.Members {
		m := &r.Members[k]
		m.Trace[0] = len(r.Trace) / 3
		length, shown := 0.0, 0.0
		for _, l := range lines {
			if l.member != k {
				continue
			}
			if len(r.Trace)/3 > m.Trace[0] {
				r.Trace = append(r.Trace, gap, gap, gap)
			}
			read := func(x complex128) bool {
				_, z := c.winner(x)
				r.Trace = append(r.Trace, float32(real(x)), float32(imag(x)), float32(c.surface(x)))
				return z <= m.Top+climbSame
			}
			before := read(l.points[0])
			for i := 1; i < len(l.points); i++ {
				a, b := l.points[i-1], l.points[i]
				n := math.Ceil(cmplx.Abs(b-a) / step)
				for j := 1.0; j <= n; j++ {
					here := read(a + complex(j/n, 0)*(b-a))
					part := cmplx.Abs(b-a) / n
					length += part
					for _, on := range []bool{before, here} {
						if on {
							shown += part / 2
						}
					}
					before = here
				}
			}
		}
		if length > 0 {
			// A rounding error short of all of it is all of it.
			m.Shown = math.Round(shown/length*1e9) / 1e9
		}
		m.Trace[1] = len(r.Trace) / 3
	}
}

// peak is the highest top anything stands at.
func (r *ClimbReport) peak() float64 {
	if r.Turns != nil {
		return r.Turns.peak
	}
	if r.Chase != nil {
		return r.Chase.peak
	}
	if r.Flow != nil {
		return r.Flow.peak
	}
	if r.Loom != nil {
		return r.Loom.peak
	}
	if r.Order == "" {
		return r.High
	}
	top := r.Low
	for _, m := range r.Members {
		if m.Drawn {
			top = math.Max(top, m.Top)
		}
	}
	return top
}

// memberNames lists members by their places, counted from 1.
func memberNames(at []int) string {
	if len(at) == 1 {
		return fmt.Sprintf("member %d", at[0]+1)
	}
	return "members " + spreadPlaces(at)
}

func spreadPlaces(at []int) string {
	places := make([]int, len(at))
	for i, k := range at {
		places[i] = k + 1
	}
	return spread(places)
}

// orderChecks are the notes of a climb in order: how far apart in layers its
// members stand, unless landings say so, the members nothing shows of, and the
// lines that are no member's.
func (r *ClimbReport) orderChecks(q PlanarSolidRequest) []CheckItem {
	var out []CheckItem
	var tops []float64
	var hidden []int
	for _, m := range r.Members {
		if m.Drawn {
			tops = append(tops, m.Top)
			if m.Shown == 0 {
				hidden = append(hidden, m.Index)
			}
		}
	}
	slices.Sort(tops)
	step := math.Inf(1)
	for i := 1; i < len(tops); i++ {
		if d := tops[i] - tops[i-1]; d > climbSame {
			step = math.Min(step, d)
		}
	}
	if h := q.Profile.LayerHeight; q.Climb.Levels == 0 && !math.IsInf(step, 1) {
		k := CheckItem{ID: "climb-members", Label: "Members in layers", Evidence: Exact, Status: StatusPass, Value: step, Limit: h,
			Detail: fmt.Sprintf("neighbors in the climb stand at least %.3g mm apart, %.3g layers; a slicer ends each on a whole layer", step, step/h)}
		if step < h-1e-9 {
			k.Status = StatusWarn
			k.Detail = fmt.Sprintf("some neighbors stand only %.3g mm apart, less than a layer, and may print alike; raise the high rise", step)
		}
		out = append(out, k)
	}
	if len(hidden) > 0 {
		lies := "lies"
		if len(hidden) > 1 {
			lies = "lie"
		}
		out = append(out, CheckItem{ID: "climb-hidden", Label: "Members under higher ones", Evidence: Sampled, Status: StatusWarn, Value: float64(len(hidden)),
			Detail: fmt.Sprintf("%s %s wholly under higher members", memberNames(hidden), lies)})
	}
	n, stay := 0, "stays"
	var says []string
	for _, role := range []struct{ role, one, many string }{
		{RoleCurve, "the curve", "the curve's pieces"},
		{RoleConstruction, "the construction", "%d pieces of the construction"},
		{RoleConstructionLines, "1 construction line", "%d construction lines"},
	} {
		k := r.sharedLines[role.role]
		if k == 0 {
			continue
		}
		n += k
		name := role.one
		if k > 1 {
			stay = "stay"
			if name = role.many; strings.Contains(name, "%d") {
				name = fmt.Sprintf(name, k)
			}
		}
		if says = append(says, name); len(says) > 1 {
			stay = "stay"
		}
	}
	if n > 0 {
		out = append(out, CheckItem{ID: "climb-shared", Label: "Lines every member shares", Evidence: Exact, Status: StatusWarn, Value: float64(n),
			Detail: strings.Join(says, " and ") + ", the same for every member, " + stay + " low"})
	}
	return out
}

// flatStrokes finds the highest of a climb's strokes at a point when each
// stands level. Its buckets are narrow, since they hold only the strokes whose
// own bands reach them, highest first: the first that covers the point is the
// answer. Crowded members would otherwise be measured at every point of every
// border, dozens at a time.
type flatStrokes struct {
	half2, x0, cell float64
	n               int
	strokes         []flatStroke
	buckets         [][]int32
	sphere          *Sphere
}

// flatStroke runs from (ax, ay) by (ex, ey), inv being one over its length
// squared, or is a whole circle of radius ring about (ax, ay), or a lace's arc,
// on a bowl its image there.
type flatStroke struct {
	ax, ay, ex, ey, inv, top, ring float64
	label                          int32
	arc                            *Stroke
	image                          *sphereArc
}

func newFlatStrokes(c *climbField) *flatStrokes {
	f := &flatStrokes{half2: c.half * c.half, sphere: c.sphere, cell: math.Max(c.half/2, c.radius/300)}
	f.x0 = -c.radius - f.cell
	f.n = int(math.Ceil(2*(c.radius+f.cell)/f.cell)) + 1
	f.buckets = make([][]int32, f.n*f.n)
	f.strokes = make([]flatStroke, len(c.strokes))
	order := make([]int32, len(c.strokes))
	for i, s := range c.strokes {
		e := s.b - s.a
		z := c.top(s.s0)
		f.strokes[i] = flatStroke{real(s.a), imag(s.a), real(e), imag(e), 1 / dot(e, e), z, s.ring, c.label(plane{z0: z}), s.arc, s.image}
		order[i] = int32(i)
	}
	slices.SortStableFunc(order, func(i, j int32) int { return cmp.Compare(f.strokes[j].top, f.strokes[i].top) })
	at := func(v float64) int { return min(max(int((v-f.x0)/f.cell), 0), f.n-1) }
	reach := c.half + f.cell*math.Sqrt2/2
	for _, k := range order {
		s := c.strokes[k]
		lo, hi := s.box()
		wide := c.wide(c.half)
		i0, i1 := at(real(lo)-wide), at(real(hi)+wide)
		j0, j1 := at(imag(lo)-wide), at(imag(hi)+wide)
		for j := j0; j <= j1; j++ {
			for i := i0; i <= i1; i++ {
				mid := complex(f.x0+(float64(i)+0.5)*f.cell, f.x0+(float64(j)+0.5)*f.cell)
				if s.from(mid) <= reach+1e-9 {
					f.buckets[j*f.n+i] = append(f.buckets[j*f.n+i], k)
				}
			}
		}
	}
	return f
}

// over is the highest stroke whose band holds x, nil for none.
func (f *flatStrokes) over(x complex128) *flatStroke {
	px, py := real(x), imag(x)
	i, j := int((px-f.x0)/f.cell), int((py-f.x0)/f.cell)
	if i < 0 || j < 0 || i >= f.n || j >= f.n {
		return nil
	}
	var unit vec3
	if f.sphere != nil {
		unit = f.sphere.Unit(x)
	}
	for _, k := range f.buckets[j*f.n+i] {
		s := &f.strokes[k]
		dx, dy := px-s.ax, py-s.ay
		if s.image != nil {
			if d := f.sphere.R * s.image.distance(unit); d*d <= f.half2 {
				return s
			}
			continue
		}
		if s.ring > 0 {
			if d := math.Sqrt(dx*dx+dy*dy) - s.ring; d*d <= f.half2 {
				return s
			}
			continue
		}
		if s.arc != nil {
			if d := s.arc.Distance(x); d*d <= f.half2 {
				return s
			}
			continue
		}
		u := max(0, min(1, (dx*s.ex+dy*s.ey)*s.inv))
		dx, dy = dx-u*s.ex, dy-u*s.ey
		if dx*dx+dy*dy <= f.half2 {
			return s
		}
	}
	return nil
}
