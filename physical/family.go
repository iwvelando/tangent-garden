package physical

import (
	"cmp"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"tangentgarden/engine3"
)

// A family of curves, one per value of a shape parameter: the spatial
// notebook's finite engraving, printed (docs/mathematics.md, Printed
// families). Each slot is a member, in the family's own order, whether or not
// it prints. All share one scale, the whole family's, so a member printed
// alone is the size it has among the others.

// How a family's members meet.
const (
	MeetApart = "apart"
	MeetJoin  = "join"
)

// FamilySource is a curve and the values one of its shape parameters takes:
// a torus knot's "radius" or "tube", or a parametric curve's "a". Values are
// the members' own, in order, as the notebook sampled them. Meet is whether
// tubes that overlap are joined or must keep the clearance, the default.
type FamilySource struct {
	Spatial engine3.Request `json:"spatial"`
	Target  string          `json:"target"`
	Values  []float64       `json:"values"`
	Meet    string          `json:"meet,omitempty"`
	Ties    *FamilyTies     `json:"ties,omitempty"`
}

// FamilyTies are Count rods' places, evenly spaced along the curve's
// parameter from Start. At each, a rod of Diameter runs from every printed
// member to the next, through the points that share the parameter. Without
// Start, the lowest places that clear every other strand are found.
type FamilyTies struct {
	Count    int      `json:"count"`
	Start    *float64 `json:"start,omitempty"`
	Diameter float64  `json:"diameter"`
}

// maxFamilyTies bounds the places a link can ask for before any is tried: one
// a degree round a closed curve, far more than a sculpture wants. What a build
// has room for is the triangle ceiling's to say, which counts the rods.
const maxFamilyTies = 360

// What became of a family's member.
const (
	SlotPrinted = "printed"
	SlotOmitted = "omitted"
	SlotMissing = "missing"
	SlotRepeat  = "repeat"
)

// FamilySlot is one member of the family, printed or not: a missing one has
// its Reason, and a repeat the ID of the member it equals.
type FamilySlot struct {
	ID     string  `json:"id"`
	Label  string  `json:"label"`
	Value  float64 `json:"value"`
	Status string  `json:"status"`
	Reason string  `json:"reason,omitempty"`
	Of     string  `json:"of,omitempty"`
}

// FamilyGap is where two printed members next to each other come closest: the
// centerlines' Distance, the Gap their tubes leave, less both path errors,
// its two ends, and the direction from there to look through it. Linking is
// how often two closed members are linked, absent where either is open or
// they touch.
type FamilyGap struct {
	Members  [2]int     `json:"members"`
	IDs      [2]string  `json:"ids"`
	Distance float64    `json:"distance"`
	Gap      float64    `json:"gap"`
	Ends     [2]vec3    `json:"ends"`
	View     [3]float64 `json:"view"`
	Linking  *int       `json:"linking,omitempty"`
}

// FamilyJoin is a pair of members joined where their tubes overlap.
type FamilyJoin struct {
	IDs      [2]string  `json:"ids"`
	Distance float64    `json:"distance"`
	Neck     float64    `json:"neck"`
	At       [3]float64 `json:"at"`
}

// FamilyTie is one place tied: its parameter and how many rods it took.
// Where two tubes already overlap there is none.
type FamilyTie struct {
	T    float64 `json:"t"`
	Rods int     `json:"rods"`
}

// FamilyRemedy is one change that keeps the members apart: members to
// "omit", every Step-th kept where Step is more than 1, a thinner "diameter"
// or a larger "size". Every field holds its value after the change.
type FamilyRemedy struct {
	Kind     string   `json:"kind"`
	Step     int      `json:"step"`
	Omit     []string `json:"omit"`
	Size     float64  `json:"size"`
	Diameter float64  `json:"diameter"`
}

// FamilyReport is what the family became.
type FamilyReport struct {
	Source    int            `json:"source"`
	Target    string         `json:"target"`
	Slots     []FamilySlot   `json:"slots"`
	Neighbors []FamilyGap    `json:"neighbors"`
	Joined    []FamilyJoin   `json:"joined"`
	Ties      []FamilyTie    `json:"ties"`
	Remedies  []FamilyRemedy `json:"remedies"`
}

// familyBox is the whole family's world box, which every member is scaled by.
type familyBox struct{ lo, hi vec3 }

func familyID(k int) string { return fmt.Sprintf("family/%d", k+1) }

// familyTargets name each parameter as the notebook does.
var familyTargets = map[string]string{"radius": "torus radius", "tube": "tube radius", "a": "a"}

func (f *FamilySource) noun() string {
	if f.Target == "a" {
		return "Curve"
	}
	return "Knot"
}

func (f *FamilySource) validate(prefix string, lim PathLimits) error {
	torus := f.Spatial.Format == "" || f.Spatial.Format == "torus"
	switch {
	case torus && (f.Target == "radius" || f.Target == "tube"), f.Spatial.Format == "parametric" && f.Target == "a":
	default:
		return &FieldError{prefix + ".target", "A family varies a torus knot's radius or tube, or a parametric curve's a."}
	}
	if len(f.Values) == 0 {
		return &FieldError{prefix + ".values", "A family needs at least one member."}
	}
	if len(f.Values) > lim.Members {
		return limitError{"members"}
	}
	if f.Meet != "" && f.Meet != MeetApart && f.Meet != MeetJoin {
		return &FieldError{prefix + ".meet", "Members keep apart or join where their tubes overlap."}
	}
	if t := f.Ties; t != nil && (t.Count < 1 || t.Count > maxFamilyTies) {
		return &FieldError{prefix + ".ties.count", fmt.Sprintf("Ties must be a whole number from 0 to %d.", maxFamilyTies)}
	}
	return nil
}

// member is the family's request at one value.
func (f *FamilySource) member(value float64) engine3.Request {
	q := f.Spatial
	switch f.Target {
	case "radius":
		q.Radius = value
	case "tube":
		q.Tube = value
	default:
		q.Curve.A = value
	}
	return q
}

// familyPaths are a family's members in world units, one per slot, the
// missing and repeated ones marked so. Every member that can print counts in
// the box, left out or not.
func familyPaths(i int, src PathSource, lim PathLimits) ([]worldPath, []FamilySlot, error) {
	f := src.Family
	prefix := fmt.Sprintf("sources.%d.family", i)
	if err := f.validate(prefix, lim); err != nil {
		return nil, nil, err
	}
	box := &familyBox{vec3{math.Inf(1), math.Inf(1), math.Inf(1)}, vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}}
	paths := make([]worldPath, len(f.Values))
	slots := make([]FamilySlot, len(f.Values))
	first := map[float64]string{}
	valid := 0
	for k, v := range f.Values {
		id, label := familyID(k), fmt.Sprintf("%s %d", f.noun(), k+1)
		slots[k] = FamilySlot{ID: id, Label: label, Value: v, Status: SlotPrinted}
		w, err := curvePath(f.member(v))
		if err == nil {
			var lo, hi vec3
			if lo, hi, err = w.extent(); err == nil && !(hi.sub(lo).norm() > 0) {
				err = fmt.Errorf("it shrinks to a point")
			} else if err == nil {
				valid++
				for c := range 3 {
					box.lo[c], box.hi[c] = math.Min(box.lo[c], lo[c]), math.Max(box.hi[c], hi[c])
				}
			}
		}
		w.id, w.label, w.source, w.box = id, label, i, box
		out := slices.Contains(src.Omit, id)
		switch of, again := first[v]; {
		case err != nil:
			w.skip = true
			slots[k].Status, slots[k].Reason = SlotMissing, err.Error()
		case out:
			slots[k].Status = SlotOmitted
		case again:
			w.skip = true
			slots[k].Status, slots[k].Of = SlotRepeat, of
		default:
			first[v] = id
		}
		paths[k] = w
	}
	if valid == 0 {
		return nil, slots, &FieldError{prefix + ".values", fmt.Sprintf("No member of this family can print. %s: %s.", slots[0].Label, strings.TrimSuffix(slots[0].Reason, "."))}
	}
	return paths, slots, nil
}

// partName is a printed part's name in the file: the members it holds, and a
// lone one's value.
func (f *FamilyReport) partName(ms []*member, held []int) string {
	if len(held) == 0 {
		return "Piece"
	}
	if len(held) == 1 {
		m := ms[held[0]]
		for _, s := range f.Slots {
			if s.ID == m.id {
				return fmt.Sprintf("%s, %s %s", m.label, familyTargets[f.Target], strconv.FormatFloat(s.Value, 'g', 6, 64))
			}
		}
		return m.label
	}
	names := make([]string, len(held))
	for i, k := range held {
		names[i] = ms[k].label
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

// boxTree is a member's chords in a binary tree of bounding boxes, halved
// along the curve.
type boxTree struct {
	m      *member
	lo, hi []vec3
}

func newBoxTree(m *member) *boxTree {
	n := m.segments()
	t := &boxTree{m: m, lo: make([]vec3, 4*n), hi: make([]vec3, 4*n)}
	var fill func(at, from, to int)
	fill = func(at, from, to int) {
		if to-from == 1 {
			a, b := m.segment(from)
			for k := range 3 {
				t.lo[at][k], t.hi[at][k] = math.Min(a[k], b[k]), math.Max(a[k], b[k])
			}
			return
		}
		mid := (from + to) / 2
		fill(2*at+1, from, mid)
		fill(2*at+2, mid, to)
		for k := range 3 {
			t.lo[at][k] = math.Min(t.lo[2*at+1][k], t.lo[2*at+2][k])
			t.hi[at][k] = math.Max(t.hi[2*at+1][k], t.hi[2*at+2][k])
		}
	}
	fill(0, 0, n)
	return t
}

// segment is the chord pq's nearest approach to the member nearer than within:
// the distance, infinite where there is none, and its ends on pq and on the
// member.
func (t *boxTree) segment(p, q vec3, within float64) (best float64, at, on vec3) {
	best = math.Inf(1)
	limit := within
	var lo, hi vec3
	for k := range 3 {
		lo[k], hi[k] = math.Min(p[k], q[k]), math.Max(p[k], q[k])
	}
	apart := func(i int) float64 {
		var d vec3
		for k := range 3 {
			d[k] = math.Max(0, math.Max(t.lo[i][k]-hi[k], lo[k]-t.hi[i][k]))
		}
		return d.norm()
	}
	var look func(i, from, to int)
	look = func(i, from, to int) {
		if apart(i) >= limit {
			return
		}
		if to-from == 1 {
			a, b := t.m.segment(from)
			if d, x, y := segmentDistance3(p, q, a, b); d < limit {
				limit, best, at, on = d, d, x, y
			}
			return
		}
		mid := (from + to) / 2
		near, far := 2*i+1, 2*i+2
		if apart(far) < apart(near) {
			look(far, mid, to)
			look(near, from, mid)
			return
		}
		look(near, from, mid)
		look(far, mid, to)
	}
	look(0, 0, t.m.segments())
	return best, at, on
}

// linkedTimes is the linking number of two closed members: half the signed
// crossings of their shadows along a direction no symmetric curve is likely
// to be degenerate in.
func linkedTimes(a, b *member) int {
	z := vec3{0.3141, 0.2718, 0.9097}.unit()
	x := vec3{0.8, -0.1, 0.3}
	x = x.sub(z.mul(x.dot(z))).unit()
	y := z.cross(x)
	shadow := func(m *member) *member {
		s := &member{closed: true, p: make([]vec3, len(m.p))}
		for i, p := range m.p {
			s.p[i] = vec3{p.dot(x), p.dot(y), p.dot(z)}
		}
		return s
	}
	sa, tb := shadow(a), newBoxTree(shadow(b))
	side := func(p, q, r vec3) bool {
		return (q[0]-p[0])*(r[1]-p[1]) > (q[1]-p[1])*(r[0]-p[0])
	}
	sum := 0
	for i := range sa.segments() {
		p, q := sa.segment(i)
		var look func(at, from, to int)
		look = func(at, from, to int) {
			for k := range 2 {
				if tb.lo[at][k] > math.Max(p[k], q[k]) || tb.hi[at][k] < math.Min(p[k], q[k]) {
					return
				}
			}
			if to-from > 1 {
				mid := (from + to) / 2
				look(2*at+1, from, mid)
				look(2*at+2, mid, to)
				return
			}
			u, v := tb.m.segment(from)
			pq, pv := side(u, v, p), side(u, v, q)
			if pq == pv || side(p, q, u) == side(p, q, v) {
				return
			}
			d, e, w := q.sub(p), v.sub(u), u.sub(p)
			den := d[0]*e[1] - d[1]*e[0]
			s, t := (w[0]*e[1]-w[1]*e[0])/den, (w[0]*d[1]-w[1]*d[0])/den
			if (p[2]+s*d[2] > u[2]+t*e[2]) == (den > 0) {
				sum++
			} else {
				sum--
			}
		}
		look(0, 0, tb.m.segments())
	}
	return sum / 2
}

// neighborGaps measures each printed member against the next.
func neighborGaps(ms []*member, trees []*boxTree, of []int, r float64) []FamilyGap {
	out := []FamilyGap{}
	for i := 1; i < len(of); i++ {
		a, b := ms[of[i-1]], ms[of[i]]
		g := FamilyGap{Members: [2]int{of[i-1], of[i]}, IDs: [2]string{a.id, b.id}, Distance: math.Inf(1)}
		for k := range a.segments() {
			p, q := a.segment(k)
			if d, x, y := trees[of[i]].segment(p, q, g.Distance); d < g.Distance {
				g.Distance, g.Ends = d, [2]vec3{x, y}
			}
		}
		// Nested members keep one distance all along: of the places within 2%
		// of the least, the one shown is the nearest the viewer with no tube in
		// front of it, or the least covered.
		const places = 48
		clear, front := -1., 0.
		look := func(x, y vec3, along vec3) {
			across := y.sub(x)
			v := across.cross(along)
			if !(v.norm() > 1e-9*across.norm()) {
				// They touch, or run on from each other: from above.
				v = vec3{0, 0, 1}
			}
			v = v.unit()
			mid := x.add(y).mul(0.5)
			// Either way, but never up through the bed.
			for _, v := range []vec3{v, v.mul(-1)} {
				if v[2] < -0.05 {
					continue
				}
				far := mid.add(v.mul(1000))
				open := r
				for _, t := range trees {
					if d, _, _ := t.segment(mid, far, open); d < open {
						open = d
					}
				}
				if depth := mid.dot(v); open > clear+1e-9 || open > clear-1e-9 && depth > front {
					clear, front, g.View, g.Ends = open, depth, v, [2]vec3{x, y}
				}
			}
		}
		step := max(1, a.segments()/places)
		least := g.Ends
		look(least[0], least[1], a.tan[0])
		for k := 0; k < a.segments(); k += step {
			p, q := a.segment(k)
			if d, x, y := trees[of[i]].segment(p, q, 1.02*g.Distance+1e-3); !math.IsInf(d, 1) && d > 0 {
				look(x, y, q.sub(p))
			}
		}
		g.Gap = g.Distance - 2*r - a.err - b.err
		if a.closed && b.closed && g.Distance > a.err+b.err {
			n := linkedTimes(a, b)
			g.Linking = &n
		}
		out = append(out, g)
	}
	return out
}

// familyNear says whether two members of a joined family come within the
// clearance without meeting. Each stretch of either where they do must hold a
// joint with a neck of need, when the pair is joined, or be filled all along by
// other members' tubes, to within half the clearance: what that leaves is a
// groove in tubes already fused. It returns the worst place that is neither;
// pairs come nearest first.
func familyNear(ms []*member, trees []*boxTree, pairs []nearPair, joined bool, r, c, need float64) (worst nearPair, found bool) {
	worst.d = math.Inf(1)
	short := func(p nearPair) bool { return p.d-2*r-ms[p.a].err-ms[p.b].err < c }
	filled := func(p nearPair) bool {
		for k, t := range trees {
			if k != p.a && k != p.b {
				if d, _, _ := t.segment(p.at, p.at, r+c/2); !math.IsInf(d, 1) {
					return true
				}
			}
		}
		return false
	}
	for side := range 2 {
		var m *member
		near := map[int]nearPair{}
		for i, p := range pairs {
			if side == 1 {
				// Seen from the other member.
				p.a, p.b, p.ai, p.bi = p.b, p.a, p.bi, p.ai
				pairs[i] = p
			}
			m = ms[p.a]
			if _, ok := near[p.ai]; short(p) && !ok {
				near[p.ai] = p
			}
		}
		if m == nil {
			return worst, false
		}
		// Each stretch in turn, from a chord outside them on a closed member, so
		// that none is cut in two.
		n, from := m.segments(), 0
		for m.closed && from < n {
			if _, ok := near[from]; !ok {
				break
			}
			from++
		}
		// The chords of the stretches that hold a joint.
		held := map[int]bool{}
		var stretch []int
		least := math.Inf(1)
		end := func() {
			if joined && least < 2*r && 2*math.Sqrt(r*r-least*least/4) >= need {
				for _, k := range stretch {
					held[k] = true
				}
			}
			stretch, least = stretch[:0], math.Inf(1)
		}
		for i := range n {
			k := (from + i) % n
			p, ok := near[k]
			if !ok {
				end()
				continue
			}
			stretch, least = append(stretch, k), math.Min(least, p.d+ms[p.a].err+ms[p.b].err)
		}
		end()
		for _, p := range pairs {
			if p.d >= worst.d || !short(p) {
				break
			}
			if !held[p.ai] && !filled(p) {
				worst, found = p, true
				break
			}
		}
	}
	return worst, found
}

// tieRod is a rod between two members' centerlines, ends inside their tubes as
// a post's top is: a hemisphere nine tenths as wide round each center.
type tieRod struct {
	a, b   vec3
	from   [2]int
	sa, sb float64 // arc lengths of its ends
}

// tieRods are the rods of one place: from each printed member to the next,
// but none where their tubes already overlap.
func tieRods(ms []*member, of []int, t, r float64) []tieRod {
	var out []tieRod
	for i := 1; i < len(of); i++ {
		a, b := ms[of[i-1]], ms[of[i]]
		sa, _ := a.place(t)
		sb, _ := b.place(t)
		rod := tieRod{a.along(sa), b.along(sb), [2]int{of[i-1], of[i]}, sa, sb}
		if rod.b.sub(rod.a).norm() > 2*r {
			out = append(out, rod)
		}
	}
	return out
}

// tieGap is the least gap a rod of radius rt leaves to the strands it does not
// hold, where it is, and the member there.
func tieGap(ms []*member, rod tieRod, rt, r, c, within float64) (float64, vec3, int) {
	best, at, who := within, rod.a, -1
	d := rod.b.sub(rod.a)
	reach := vec3{math.Abs(d[0]) / 2, math.Abs(d[1]) / 2, math.Abs(d[2]) / 2}
	mid := rod.a.add(rod.b).mul(0.5)
	for j, m := range ms {
		for k := range m.segments() {
			a, b := m.segment(k)
			out := false
			for x := range 3 {
				far := reach[x] + best + r + rt + m.err
				if math.Min(a[x], b[x])-mid[x] > far || mid[x]-math.Max(a[x], b[x]) > far {
					out = true
				}
			}
			if out {
				continue
			}
			own := -1.
			if j == rod.from[0] {
				own = rod.sa
			} else if j == rod.from[1] {
				own = rod.sb
			}
			if own >= 0 {
				along := math.Abs(m.s[k] + b.sub(a).norm()/2 - own)
				if m.closed {
					along = math.Min(along, m.length-along)
				}
				if along < math.Pi*(r+c/2) {
					continue
				}
			}
			if d, x, _ := segmentDistance3(a, b, rod.a, rod.b); d-r-rt-m.err < best {
				best, at, who = d-r-rt-m.err, x, j
			}
		}
	}
	return best, at, who
}

// tiePlaces is how many places along the curve an unplaced set of ties tries.
const tiePlaces = maxFamilyTies

// triangles bounds the rods' triangles before any is built.
func (t FamilyTies) triangles(members int, eps float64) int {
	n := sweepSides(t.Diameter/2, eps)
	return t.Count * max(0, members-1) * n * n
}

// tieFamily places a family's ties and checks them: every rod keeps the
// clearance from the strands it does not hold and from the other ties' rods.
func tieFamily(prefix string, t FamilyTies, ms []*member, of []int, r, c, need float64) (ties []FamilyTie, rods []tieRod, item CheckItem, marks []PathMarker, err error) {
	item = CheckItem{ID: "ties", Label: "Ties", Required: true, Evidence: Conservative, Limit: c, Value: 2 * c, Status: StatusPass,
		Detail: fmt.Sprintf("no strand a tie does not hold lies within %s mm of it", mm(2*c))}
	rt := t.Diameter / 2
	if !within(t.Diameter, need, 2*r) {
		return nil, nil, item, nil, &FieldError{prefix + ".diameter", fmt.Sprintf("A tie must be %s–%s mm wide: from the thinnest tube the profile allows to the tube's own width.", mm(need), mm(2*r))}
	}
	lo, hi := ms[of[0]].t[0], ms[of[0]].end
	span := hi - lo
	at := func(start float64, k int) float64 {
		x := start + span*float64(k)/float64(t.Count)
		if x > hi {
			x -= span
		}
		return math.Max(lo, math.Min(hi, x))
	}
	type place struct {
		rods   []tieRod
		gap    float64
		height float64
	}
	look := func(x float64) place {
		p := place{rods: tieRods(ms, of, x, r), gap: 2 * c}
		for _, rod := range p.rods {
			p.gap, _, _ = tieGap(ms, rod, rt, r, c, p.gap)
			p.height += rod.a[2] + rod.b[2]
		}
		return p
	}
	between := func(a, b []tieRod) (float64, vec3) {
		best, at := 2*c, vec3{}
		for _, x := range a {
			for _, y := range b {
				if d, p, _ := segmentDistance3(x.a, x.b, y.a, y.b); d-2*rt < best {
					best, at = d-2*rt, p
				}
			}
		}
		return best, at
	}
	start := lo
	if t.Start != nil {
		start = *t.Start
		if !within(start, lo, hi) {
			return nil, nil, item, nil, &FieldError{prefix + ".start", fmt.Sprintf("The first tie must stand between t = %s and %s.", engine3.TimeWithin(lo, 6, true), engine3.TimeWithin(hi, 6, false))}
		}
	} else {
		n := max(1, tiePlaces/t.Count)
		bestGap, low := math.Inf(-1), math.Inf(1)
		for j := range n {
			s := lo + span*float64(j)/float64(n*t.Count)
			gap, height := 2*c, 0.
			placed := make([]place, t.Count)
			for k := range placed {
				placed[k] = look(at(s, k))
				gap, height = math.Min(gap, placed[k].gap), height+placed[k].height
				if gap < math.Min(c, bestGap) {
					break
				}
				for _, o := range placed[:k] {
					g, _ := between(placed[k].rods, o.rods)
					gap = math.Min(gap, g)
				}
			}
			// Enough room is enough: then the lowest, which needs the least
			// support.
			gap = math.Min(gap, c)
			if gap > bestGap+1e-9 || gap > bestGap-1e-9 && height < low-1e-6 {
				bestGap, low, start = gap, height, s
			}
		}
	}
	note := func(g float64, p vec3, who []int, what string) {
		if g < item.Value {
			item.Value, item.Detail = g, what
		}
		if g < c {
			marks = append(marks, PathMarker{Kind: "tie", At: p, Members: who, Detail: fmt.Sprintf("%s mm from a tie", mm(math.Max(g, 0)))})
		}
	}
	var placed [][]tieRod
	for k := range t.Count {
		x := at(start, k)
		own := tieRods(ms, of, x, r)
		for _, rod := range own {
			if g, p, who := tieGap(ms, rod, rt, r, c, 2*c); who >= 0 {
				note(g, p, []int{who, who}, fmt.Sprintf("tie %d comes within %s mm of a strand of %s it does not hold", k+1, mm(math.Max(g, 0)), strings.ToLower(ms[who].label)))
			}
		}
		for j, o := range placed {
			if g, p := between(own, o); g < 2*c {
				note(g, p, []int{of[0], of[0]}, fmt.Sprintf("ties %d and %d stand %s mm apart", j+1, k+1, mm(math.Max(g, 0))))
			}
		}
		placed = append(placed, own)
		rods = append(rods, own...)
		ties = append(ties, FamilyTie{T: x, Rods: len(own)})
	}
	if item.Value < c {
		item.Status = StatusFail
		item.Hint = "Move the first tie, thin the ties or use fewer."
	}
	return ties, rods, item, marks, nil
}

// mesh is the rod as a closed solid: a cylinder with a hemisphere, nine tenths
// as wide, round each end's center.
func (t tieRod) mesh(rt, eps float64) *Mesh {
	axis := t.b.sub(t.a)
	l := axis.norm()
	axis = axis.mul(1 / l)
	n := sweepSides(rt, eps)
	lat := n / 4
	k := 0
	for j := 1; j < 3; j++ {
		if math.Abs(axis[j]) < math.Abs(axis[k]) {
			k = j
		}
	}
	var u vec3
	u[k] = 1
	u = u.sub(axis.mul(u.dot(axis))).unit()
	v := axis.cross(u)
	m := &Mesh{}
	var rings []int32
	ring := func(along, radius float64) {
		rings = append(rings, int32(len(m.V)/3))
		for j := range n {
			s, c := math.Sincos(2 * math.Pi * float64(j) / float64(n))
			p := t.a.add(axis.mul(along)).add(u.mul(radius * c)).add(v.mul(radius * s))
			m.V = append(m.V, p[0], p[1], p[2])
		}
	}
	point := func(along float64) int32 {
		p := t.a.add(axis.mul(along))
		m.V = append(m.V, p[0], p[1], p[2])
		return int32(len(m.V)/3 - 1)
	}
	const inside = 0.9
	foot := point(-inside * rt)
	for j := lat - 1; j > 0; j-- {
		s, c := math.Sincos(math.Pi / 2 * float64(j) / float64(lat))
		ring(-inside*rt*s, inside*rt*c)
	}
	ring(0.5*rt, rt)
	ring(l-0.5*rt, rt)
	for j := 1; j < lat; j++ {
		s, c := math.Sincos(math.Pi / 2 * float64(j) / float64(lat))
		ring(l+inside*rt*s, inside*rt*c)
	}
	tip := point(l + inside*rt)
	for j := range int32(n) {
		i := (j + 1) % int32(n)
		m.T = append(m.T, foot, rings[0]+i, rings[0]+j)
		for q := 0; q+1 < len(rings); q++ {
			a, b := rings[q], rings[q+1]
			m.T = append(m.T, a+j, a+i, b+i, a+j, b+i, b+j)
		}
		last := rings[len(rings)-1]
		m.T = append(m.T, last+j, last+i, tip)
	}
	return m
}

// familyRemedies are the changes that are each enough to keep a family's
// members, and each one's own strands, the clearance apart. Scaling moves the
// sampled centerlines alike, so each is tried on them, at the whole path error.
func familyRemedies(ms []*member, scan *pairScan, slots []FamilySlot, omit []string, q PathSolidRequest, lim PathLimits) []FamilyRemedy {
	out := []FamilyRemedy{}
	r, c := q.Diameter/2, q.Clearance
	now := FamilyRemedy{Omit: slices.Clone(omit), Size: q.Size, Diameter: q.Diameter}
	if now.Omit == nil {
		now.Omit = []string{}
	}
	tooClose := func(a, b int) bool {
		p := scan.between[[2]int{min(a, b), max(a, b)}]
		return p != nil && p.found && p.d-2*r-ms[p.a].err-ms[p.b].err < c
	}
	var alone []int
	for i, p := range scan.self {
		if !p.found || p.d-2*r-2*ms[i].err >= c {
			alone = append(alone, i)
		}
	}
	for step := 1; (len(alone)+step-1)/step >= 2 || step == 1 && len(alone) == 1; step++ {
		var kept []int
		for i := 0; i < len(alone); i += step {
			kept = append(kept, alone[i])
		}
		ok := len(kept) < len(ms)
		for i := range kept {
			for _, j := range kept[:i] {
				ok = ok && !tooClose(kept[i], j)
			}
		}
		if ok {
			m := now
			m.Kind, m.Step, m.Omit = "omit", step, slices.Clone(now.Omit)
			for i, x := range ms {
				if slices.Contains(kept, i) {
					continue
				}
				m.Omit = append(m.Omit, x.id)
				// One equal to it would print in its place.
				for _, slot := range slots {
					if slot.Of == x.id {
						m.Omit = append(m.Omit, slot.ID)
					}
				}
			}
			slices.Sort(m.Omit)
			out = append(out, m)
			break
		}
	}
	try := func(size, diameter float64) bool {
		f := (size - diameter) / (q.Size - q.Diameter)
		scaled := make([]*member, len(ms))
		for i, m := range ms {
			s := &member{id: m.id, closed: m.closed, p: make([]vec3, len(m.p)), s: make([]float64, len(m.s)), length: f * m.length, err: math.Min(q.Tolerance, diameter/4)}
			for k := range m.p {
				s.p[k], s.s[k] = m.p[k].mul(f), f*m.s[k]
			}
			scaled[i] = s
		}
		to := q
		to.Size, to.Diameter = size, diameter
		if q.Base != nil {
			b := *q.Base
			b.Sink = math.Min(b.Sink, diameter)
			to.Base = &b
		}
		return strandsClear(scaled, to, lim) && (size == q.Size || fitsBed(scaled, to))
	}
	thin := int(math.Ceil(10*math.Max(0.4, math.Max(q.Profile.Strut, q.Profile.XYDetail)) - 1e-9))
	if wide := int(math.Ceil(10*q.Diameter - 1e-9)); thin < wide && try(q.Size, float64(thin)/10) {
		m := now
		m.Kind, m.Diameter = "diameter", float64(last(thin, wide, func(i int) bool { return try(q.Size, float64(i)/10) }))/10
		out = append(out, m)
	}
	// The bed stops a size that is otherwise enough, so the largest it holds is
	// tried first.
	small, large := int(math.Floor(q.Size)), 300
	for large > small && !try(float64(large), q.Diameter) {
		large -= 5
	}
	if large > small {
		m := now
		m.Kind, m.Size = "size", float64(last(large, small, func(i int) bool { return try(float64(i), q.Diameter) }))
		out = append(out, m)
	}
	return out
}

// familyParts splits a family's tubes into named parts in the members' order,
// for the file.
func (f *FamilyReport) familyParts(mesh *Mesh, label []int32, ms []*member, components []ComponentReport) []modelPart {
	order := make([]int, len(components))
	for i := range order {
		order[i] = i
	}
	first := func(k int) int {
		if len(components[k].Members) == 0 {
			return len(ms)
		}
		return components[k].Members[0]
	}
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(first(a), first(b)) })
	parts := make([]modelPart, len(components))
	at := make([]int, len(components))
	for i, k := range order {
		at[k] = i
		parts[i] = modelPart{mesh: &Mesh{}, name: f.partName(ms, components[k].Members)}
	}
	moved := make([]int32, len(mesh.V)/3)
	for i := range moved {
		moved[i] = -1
	}
	for t := range len(mesh.T) / 3 {
		m := parts[at[label[t]]].mesh
		for k := range 3 {
			v := mesh.T[3*t+k]
			if moved[v] < 0 {
				moved[v] = int32(len(m.V) / 3)
				m.V = append(m.V, mesh.V[3*v], mesh.V[3*v+1], mesh.V[3*v+2])
			}
			m.T = append(m.T, moved[v])
		}
	}
	return parts
}
