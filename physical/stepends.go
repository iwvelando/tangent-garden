package physical

import (
	"cmp"
	"math"
	"math/cmplx"
	"slices"
)

// Where a terraced line's steps end (#948). The tracing (partition) reads the
// grid's nodes, so it ends a step up to a cell from its place: along the line,
// where it leaves the outline, and across it, where a taller line's wall runs
// so near that the ledge between them slips past the nodes. Each end goes along
// that outline or wall to where the line passes from one landing to the other.
//
// A curve that climbs smoothly is cut into stretches whose tops run on, and where
// two of them meet on the outline the tracing left a notch in the same way (#949).

// stepEnds is the traced plan as its steps' ends move.
type stepEnds struct {
	c    *climbField
	h    float64 // the grid's step
	pts  []complex128
	segs []climbSeg
	at   [][]int32 // the borders at each point
	// near lists the borders about each square of two steps' side.
	near map[[2]int][]int32
}

// squareSteps puts the steps' ends in their places. Ends are the points of the
// outline put where a line ends past a step on it.
func (c *climbField) squareSteps(points []complex128, borders []climbSeg, ends []int32, g *Grid) (pts []complex128, segs []climbSeg) {
	pts, segs = points, borders
	e := &stepEnds{c: c, h: g.H, pts: pts, segs: segs, at: make([][]int32, len(pts)), near: map[[2]int][]int32{}}
	for i, s := range segs {
		e.at[s.a], e.at[s.b] = append(e.at[s.a], int32(i)), append(e.at[s.b], int32(i))
	}
	for i := range int32(len(segs)) {
		e.list(i)
	}
	if c.shares {
		defer func() {
			for p := range int32(len(e.pts)) {
				e.taper(p)
			}
			if c.tapers {
				for p := range int32(len(e.pts)) {
					e.ledge(p)
				}
			}
			e.iron()
			pts, segs = e.pts, e.segs
		}()
	}
	if c.levels == nil {
		// One joint can wait for its neighbor to go first.
		for moved, round := true, 0; moved && round < 4; round++ {
			moved = false
			for p := range int32(len(e.pts)) {
				moved = e.joint(g, p) || c.tapers && e.ledge(p) || moved
			}
		}
		return e.pts, e.segs
	}
	done := map[int32]bool{}
	for _, from := range ends {
		for _, p := range e.along(from) {
			if !done[p] {
				done[p] = true
				e.outline(p)
			}
		}
	}
	for p := range int32(len(e.pts)) {
		e.wall(p)
	}
	return e.pts, e.segs
}

func (e *stepEnds) other(i, p int32) int32 { return e.segs[i].a + e.segs[i].b - p }

// has says whether border i is one of label l's.
func (e *stepEnds) has(i, l int32) bool { return (e.segs[i].l == l) != (e.segs[i].r == l) }

// along lists the outline's points about one, a few either way.
func (e *stepEnds) along(from int32) []int32 {
	near := []int32{from}
	for _, first := range e.at[from] {
		p, i := from, first
		for range 6 {
			if !e.has(i, 0) {
				break
			}
			p = e.other(i, p)
			near = append(near, p)
			next := slices.IndexFunc(e.at[p], func(j int32) bool { return j != i && e.has(j, 0) })
			if next < 0 {
				break
			}
			i = e.at[p][next]
		}
	}
	return near
}

// outline moves the end of the step that leaves the outline at p. The tracing
// left it where the higher landing gave way, inside the line: it goes on the
// line's side, if one line runs through and nothing is crossed on the way.
func (e *stepEnds) outline(p int32) {
	if len(e.at[p]) != 3 {
		return
	}
	step := slices.IndexFunc(e.at[p], func(i int32) bool { return e.segs[i].l != 0 && e.segs[i].r != 0 })
	if step < 0 {
		return
	}
	riser := e.at[p][step]
	var beside []int32
	for _, i := range e.at[p] {
		if i != riser && e.has(i, 0) {
			beside = append(beside, i)
		}
	}
	if len(beside) != 2 {
		return
	}
	a, b := e.pts[e.other(beside[0], p)], e.pts[e.other(beside[1], p)]
	d := b - a
	in := complex(-imag(d), real(d)) / complex(math.Max(cmplx.Abs(d), 1e-300), 0)
	if dot(e.pts[e.other(riser, p)]-a, in) < 0 {
		in = -in
	}
	x, y := a+in*1e-3+d*complex(1e-3, 0), b+in*1e-3-d*complex(1e-3, 0)
	if l, _ := e.c.winner(x); !e.c.oneLine(x, y, l, 3*e.h) {
		return
	}
	// Anywhere between its neighbors: from there it finds its place.
	was := e.pts[p]
	u := dot(was-a, d) / math.Max(dot(d, d), 1e-300)
	e.pts[p] = a + complex(math.Max(0.25, math.Min(0.75, u)), 0)*d
	for _, i := range beside {
		e.list(i)
	}
	// Its neighbors may all but meet: their sides need only cross nothing.
	if e.free(e.other(beside[0], p), e.pts[p], p, 0, riser) && e.free(e.other(beside[1], p), e.pts[p], p, 0, riser) {
		stays := true
		for _, i := range beside {
			if m := e.reach(riser, p, i, 0, 0, 3*e.h); m != nil {
				if e.clear(riser, p, m) {
					e.move(riser, p, m)
					return
				}
				stays = false
			}
		}
		if stays && e.free(e.other(riser, p), e.pts[p], p, 1e-3*e.h, riser) {
			e.list(riser)
			return
		}
	}
	e.pts[p] = was
}

// joint moves the end of a joint between two stretches of one smooth line, their
// tops all but level there, out to that line's own edge (#949). The tracing left
// it on the taller stretch's border, inside the line. It stays where removal
// changed the plan, where another line holds the place, where another border runs
// through it, and where a border would then cross another.
func (e *stepEnds) joint(g *Grid, p int32) bool {
	if len(e.at[p]) != 3 {
		return false
	}
	// The outline's nearest points on the line's edge either way, and how many
	// other joints wait between: a tight turn can leave several in one notch.
	middle := e.c.middle
	if e.c.shares {
		// Another line may run along just under this one's side, a little farther out.
		for _, i := range e.at[p] {
			if b := e.segs[i]; b.l != 0 && b.r != 0 {
				if s, ok := e.c.strokeOf(b.l, e.pts[p]); ok {
					middle = func(x complex128) (complex128, float64) { return e.c.middleOf(s, x) }
				}
			}
		}
	}
	inside := func(q int32) bool { _, d := middle(e.pts[q]); return d <= e.c.half-1e-6 }
	var beside []complex128
	var waiting []float64
	for _, i := range e.at[p] {
		if !e.has(i, 0) {
			continue
		}
		q, n := e.other(i, p), 0.0
		for n < 6 && len(e.at[q]) == 3 && inside(q) {
			k := slices.IndexFunc(e.at[q], func(j int32) bool { return j != i && e.has(j, 0) })
			if k < 0 {
				break
			}
			i = e.at[q][k]
			q, n = e.other(i, q), n+1
		}
		beside, waiting = append(beside, e.pts[q]), append(waiting, n)
	}
	was := e.pts[p]
	// Two lines that meet on the outline have a corner there, each on its own side,
	// unless one runs on where the other stops.
	corner := false
	for _, i := range e.at[p] {
		if b := e.segs[i]; e.c.tapers && b.l != 0 && b.r != 0 {
			s, one := e.c.strokeOf(b.l, was)
			o, other := e.c.strokeOf(b.r, was)
			corner = math.Abs(e.c.at(b.l, was)-e.c.at(b.r, was)) > chainWeld || one && other && !e.c.joined(s, o)
		}
	}
	if corner {
		middle = e.c.middle
	}
	i, j := g.index(was)
	k := j*g.NX + i
	// A node on the line's very edge may read either way.
	kept := func(k int) bool {
		return e.c.drawn[k] || math.Abs(g.F[k]) <= 1.01*snap*g.H || e.c.tapers && g.F[k] < 0 && e.c.lab[k] == 0
	}
	if len(beside) != 2 || cmplx.Abs(was) > e.c.clip-e.h || !kept(k) || !kept(k+1) || !kept(k+g.NX) || !kept(k+g.NX+1) {
		return false
	}
	if !inside(p) {
		return false
	}
	// Clear of both neighbors: anywhere between them the tops agree.
	a, along := beside[0], beside[1]-beside[0]
	u := dot(was-a, along) / math.Max(dot(along, along), 1e-300)
	least, most := (waiting[0]+0.5)/(waiting[0]+waiting[1]+2), (waiting[0]+1.5)/(waiting[0]+waiting[1]+2)
	x := a + complex(math.Max(least, math.Min(most, u)), 0)*along
	// Beside a node on the very edge the two crossings all but meet, each pushed
	// off it (climbClear): the slit between them closes on its chord.
	if cmplx.Abs(along) > 1e-2*e.h {
		from, d := middle(x)
		if d < e.c.half/2 {
			return false
		}
		out := (x - from) / complex(d, 0)
		x = from + out*complex(e.c.half, 0)
		if corner && math.Abs(d-e.c.half) > endRim {
			return false
		}
		if !e.c.shares && e.c.banded(x+out*1e-6) {
			return false
		}
	}
	room := math.Min(1e-3*e.h, cmplx.Abs(along)/10)
	if e.crowds(p, x, room) {
		return false
	}
	for _, i := range e.at[p] {
		if !e.free(e.other(i, p), x, p, room, i) {
			return false
		}
	}
	e.pts[p] = x
	for _, i := range e.at[p] {
		e.list(i)
	}
	return true
}

// ledge puts a place where three regions meet on the wall that runs through it, off
// the outline. That is the side of the two higher ones over the lowest, whether they
// are stretches of one line or one line that runs on where another stops; or else the
// side of the highest, over a border between the lower two.
func (e *stepEnds) ledge(p int32) bool {
	if len(e.at[p]) != 3 || cmplx.Abs(e.pts[p]) > e.c.clip-e.h {
		return false
	}
	was := e.pts[p]
	var l []int32
	for _, i := range e.at[p] {
		for _, k := range [2]int32{e.segs[i].l, e.segs[i].r} {
			if !slices.Contains(l, k) {
				l = append(l, k)
			}
		}
	}
	if len(l) != 3 || slices.Contains(l, 0) {
		return false
	}
	slices.SortFunc(l, func(a, b int32) int { return cmp.Compare(e.c.height(a, was), e.c.height(b, was)) })
	low, mid, high := l[0], l[1], l[2]
	return e.c.height(mid, was) > e.c.height(low, was)+chainWeld && e.onWall(p, low, mid, high) ||
		e.c.height(high, was) > e.c.height(mid, was)+chainWeld && e.onWall(p, high, high, high)
}

// onWall moves p onto the side of the line labeled a or b, the nearer, between its
// neighbors on the borders of the region of, which lie there already.
func (e *stepEnds) onWall(p, of, a, b int32) bool {
	was := e.pts[p]
	var beside []complex128
	for _, i := range e.at[p] {
		if e.has(i, of) {
			beside = append(beside, e.pts[e.other(i, p)])
		}
	}
	if len(beside) != 2 {
		return false
	}
	along := beside[1] - beside[0]
	u := dot(was-beside[0], along) / math.Max(dot(along, along), 1e-300)
	on := beside[0] + complex(math.Max(.25, math.Min(.75, u)), 0)*along
	x, ok := e.c.side(a, on)
	if y, also := e.c.side(b, on); also && (!ok || cmplx.Abs(y-on) < cmplx.Abs(x-on)) {
		x, ok = y, true
	}
	if !ok || cmplx.Abs(x-was) < 1e-5 || cmplx.Abs(x-was) > 2*e.h || cmplx.Abs(x-on) > cmplx.Abs(along)/4 {
		return false
	}
	return e.put(p, x)
}

// put moves point p to x if none of its borders then crosses another, or passes one on
// the way.
func (e *stepEnds) put(p int32, x complex128) bool {
	room := 1e-3 * e.h
	for _, i := range e.at[p] {
		room = math.Min(room, cmplx.Abs(e.pts[e.other(i, p)]-x)/10)
	}
	if e.crowds(p, x, e.h/1000) {
		return false
	}
	for _, i := range e.at[p] {
		if !e.free(e.other(i, p), x, p, room, i) {
			return false
		}
	}
	if e.passes(p, x) {
		return false
	}
	e.pts[p] = x
	for _, i := range e.at[p] {
		e.list(i)
	}
	return true
}

// crowds says whether point p, moved to x, would lie closer than near to a border it is
// no end of.
func (e *stepEnds) crowds(p int32, x complex128, near float64) (hit bool) {
	r := complex(near, near)
	e.squares(x-r, x+r, func(k [2]int) {
		for _, j := range e.near[k] {
			s := e.segs[j]
			hit = hit || s.a != p && s.b != p && segmentDistance(x, e.pts[s.a], e.pts[s.b]) < near
		}
	})
	return hit
}

// passes says whether point p, moved to x, or a border it draws along, would go past
// another border or take in another point. Nothing need cross once it is there: past
// the far side of a small region that one is inside out, and a whole one swept over
// lies in what was beside it.
func (e *stepEnds) passes(p int32, x complex128) (hit bool) {
	was := e.pts[p]
	e.squares(was, x, func(k [2]int) {
		for _, j := range e.near[k] {
			s := e.segs[j]
			hit = hit || s.a != p && s.b != p && linesCross(was, x, e.pts[s.a], e.pts[s.b])
		}
	})
	// The place it goes to, for as long as this takes.
	to := int32(len(e.pts))
	e.pts = append(e.pts, x)
	for _, i := range e.at[p] {
		hit = hit || e.holds([]int32{p, to, e.other(i, p)})
	}
	e.pts = e.pts[:to]
	return hit
}

// middle is the nearest point of any line's middle to x, and how far it is.
func (c *climbField) middle(x complex128) (at complex128, least float64) {
	least = math.Inf(1)
	i, j := c.place(x)
	for _, s := range c.buckets[j*c.n+i] {
		if u, d := c.on(s, x); d < least {
			b := &c.strokes[s]
			at, least = b.a+complex(math.Max(0, math.Min(1, u)), 0)*(b.b-b.a), d
		}
	}
	return at, least
}

// wall moves the end of the step that meets the tallest region at p along that
// one's wall, where it lies more than a quarter of a cell from its place and
// the step's own border then crosses nothing.
func (e *stepEnds) wall(p int32) {
	if len(e.at[p]) != 3 || cmplx.Abs(e.pts[p]) > e.c.clip-e.h {
		return // nor at the frame, whose label may be a landing's
	}
	top := int32(0)
	for _, i := range e.at[p] {
		for _, l := range [2]int32{e.segs[i].l, e.segs[i].r} {
			if l != 0 && (top == 0 || e.c.taller(l, top, e.pts[p])) {
				top = l
			}
		}
	}
	step := slices.IndexFunc(e.at[p], func(i int32) bool { return e.segs[i].l != top && e.segs[i].r != top })
	if step < 0 {
		return
	}
	riser := e.at[p][step]
	s := e.segs[riser]
	if s.l == 0 || s.r == 0 {
		return
	}
	for _, i := range slices.Clone(e.at[p]) {
		if i == riser {
			continue
		}
		m := e.reach(riser, p, i, top, e.h/4, 2*e.c.half+3*e.h)
		if m == nil || !e.steps(riser, p, m) || !e.clear(riser, p, m) {
			continue
		}
		e.move(riser, p, m)
		return
	}
}

// stepMove is a step's end's way along a wall or the outline: the borders gone
// past, whole, then a stretch of the last one up to x, none where last is
// negative, and to, the point it ends at otherwise.
type stepMove struct {
	of, over int32
	whole    []int32
	last     int32
	from, to int32
	x        complex128
}

// reach follows border i of the region labeled of, 0 outside the plan, from p
// for as long as the landing on the step's other side stands there, up to most,
// or is nil where that is less than least.
func (e *stepEnds) reach(riser, p, i, of int32, least, most float64) *stepMove {
	own := e.segs[i].l + e.segs[i].r - of
	m := &stepMove{of: of, over: e.segs[riser].l + e.segs[riser].r - own, last: -1, to: p}
	// stands says whether that landing is just inside border j, at t from q.
	stands := func(j, q int32, t float64) bool {
		s := e.segs[j]
		x, d := e.pts[q], e.pts[e.other(j, q)]-e.pts[q]
		in := complex(-imag(d), real(d)) / complex(math.Max(cmplx.Abs(d), 1e-300), 0)
		if (s.a == q) != (s.l != of) {
			in = -in
		}
		l, _ := e.c.winner(x + complex(t, 0)*d + in*1e-3)
		return l == m.over
	}
	for run := 0.0; run < most; {
		q, far := m.to, e.other(i, m.to)
		long := cmplx.Abs(e.pts[far] - e.pts[q])
		first := math.Min(0.5, 1e-3/math.Max(long, 1e-300))
		if run == 0 && least > 0 {
			first = math.Min(0.5, least/math.Max(long, 1e-300))
		}
		if !e.has(i, own) || !stands(i, q, first) {
			break
		}
		if !stands(i, q, 1-first) {
			lo, hi := first, 1-first
			for range climbHalvings {
				if mid := (lo + hi) / 2; stands(i, q, mid) {
					lo = mid
				} else {
					hi = mid
				}
			}
			m.last, m.from, m.x = i, q, e.pts[q]+complex(lo, 0)*(e.pts[far]-e.pts[q])
			return m
		}
		if len(e.at[far]) != 2 {
			break
		}
		m.whole, m.to = append(m.whole, i), far
		run += long
		i = e.at[far][0] + e.at[far][1] - i
	}
	if len(m.whole) == 0 {
		return nil
	}
	m.x = e.pts[m.to]
	return m
}

// steps says whether the border, its end moved, lies between two landings of
// one line, a tenth of a cell to either side.
func (e *stepEnds) steps(riser, p int32, m *stepMove) bool {
	s := e.segs[riser]
	a, b := e.pts[e.other(riser, p)], m.x
	d := b - a
	in := complex(-imag(d), real(d)) / complex(math.Max(cmplx.Abs(d), 1e-300), 0) * complex(e.h/10, 0)
	x := (a + b) / 2
	l, _ := e.c.winner(x + in)
	r, _ := e.c.winner(x - in)
	return l != r && (l == s.l || l == s.r) && (r == s.l || r == s.r) && e.c.oneLine(x+in, x-in, l, 3*e.h)
}

// square is the one x lies in.
func (e *stepEnds) square(x complex128) [2]int {
	return [2]int{int(math.Floor(real(x) / (2 * e.h))), int(math.Floor(imag(x) / (2 * e.h)))}
}

// squares are those a border from a to b can cross.
func (e *stepEnds) squares(a, b complex128, visit func([2]int)) {
	lo := e.square(complex(math.Min(real(a), real(b)), math.Min(imag(a), imag(b))))
	hi := e.square(complex(math.Max(real(a), real(b)), math.Max(imag(a), imag(b))))
	for i := lo[0]; i <= hi[0]; i++ {
		for j := lo[1]; j <= hi[1]; j++ {
			visit([2]int{i, j})
		}
	}
}

func (e *stepEnds) list(i int32) {
	e.squares(e.pts[e.segs[i].a], e.pts[e.segs[i].b], func(k [2]int) { e.near[k] = append(e.near[k], i) })
}

// clear says whether the step's border, its end moved, crosses no other, and
// keeps off their points.
func (e *stepEnds) clear(riser, p int32, m *stepMove) bool {
	if m.last < 0 {
		return e.free(e.other(riser, p), m.x, m.to, 1e-3*e.h, riser)
	}
	return e.free(e.other(riser, p), m.x, -1, 1e-3*e.h, riser, m.last)
}

// free says whether a border from point root to b crosses none but those to
// leave out and those at the point there, to, if any; and is this long at least
// and as far from the ends of the rest. Of another border from root it keeps b as
// far too: one laid back along it would fold the outline over itself.
func (e *stepEnds) free(root int32, b complex128, to int32, room float64, but ...int32) bool {
	a := e.pts[root]
	ok := cmplx.Abs(b-a) >= room
	e.squares(a, b, func(k [2]int) {
		for _, j := range e.near[k] {
			s := e.segs[j]
			if !ok || slices.Contains(but, j) || to >= 0 && (s.a == to || s.b == to) {
				continue
			}
			u, v := e.pts[s.a], e.pts[s.b]
			switch root {
			case s.a:
				ok = segmentDistance(v, a, b) >= room && segmentDistance(b, u, v) >= room
			case s.b:
				ok = segmentDistance(u, a, b) >= room && segmentDistance(b, u, v) >= room
			default:
				ok = !linesCross(a, b, u, v) && math.Min(segmentDistance(u, a, b), segmentDistance(v, a, b)) >= room
			}
		}
	})
	return ok
}

// move makes it.
func (e *stepEnds) move(riser, p int32, m *stepMove) {
	give := func(j int32) {
		if e.segs[j].l == m.of {
			e.segs[j].r = m.over
		} else {
			e.segs[j].l = m.over
		}
	}
	for _, i := range m.whole {
		give(i)
	}
	to := m.to
	if i := m.last; i >= 0 {
		far := e.other(i, m.from)
		to = int32(len(e.pts))
		e.pts = append(e.pts, m.x)
		// i keeps the stretch gone past; the rest is a border of its own.
		rest, j := e.segs[i], int32(len(e.segs))
		if e.segs[i].a == m.from {
			e.segs[i].b, rest.a = to, to
		} else {
			e.segs[i].a, rest.b = to, to
		}
		give(i)
		e.segs = append(e.segs, rest)
		e.at[far][slices.Index(e.at[far], i)] = j
		e.at = append(e.at, []int32{i, j})
		e.list(j)
	}
	if e.segs[riser].a == p {
		e.segs[riser].a = to
	} else {
		e.segs[riser].b = to
	}
	e.at[p] = slices.DeleteFunc(e.at[p], func(j int32) bool { return j == riser })
	e.at[to] = append(e.at[to], riser)
	e.list(riser)
}

// taperRun is the longest way, in millimeters, along which what stands out of a line
// that ends beside another narrows to nothing.
const taperRun = 6.0

// taperAlong is the cosine of the widest angle at which a ledge still runs along a wall.
const taperAlong = 0.94

// taper draws out the end of a line that stops beside a higher one's wall, where it
// has run into it: the blunt end left across the ledge goes on along that wall for as
// far as the straight way there stays clear of it. The wall itself does not move, and the
// way goes no farther off the lines than iron moves a place: a line that starts beside
// another keeps its round end, and a bend its own shape.
func (e *stepEnds) taper(p int32) {
	if len(e.at[p]) != 3 || cmplx.Abs(e.pts[p]) > e.c.clip-taperRun {
		return
	}
	was := e.pts[p]
	// The ledge is the middle of the three: on one side of it the wall, on the other
	// what lies lower.
	order := []int32{}
	for _, i := range e.at[p] {
		for _, l := range [2]int32{e.segs[i].l, e.segs[i].r} {
			if !slices.Contains(order, l) {
				order = append(order, l)
			}
		}
	}
	if len(order) != 3 {
		return
	}
	for _, low := range order {
		for _, over := range order {
			own := order[0] + order[1] + order[2] - low - over
			if low == over || own == low || own == 0 || over == 0 || e.c.height(low, was) > e.c.height(own, was) || e.c.height(own, was) > e.c.height(over, was) {
				continue
			}
			if e.drawOut(p, low, over, own) {
				return
			}
		}
	}
}

// drawOut moves the end p of the border between low and own, the ledge, along the wall
// of over, if the ledge runs along that wall up to its blunt end.
func (e *stepEnds) drawOut(p, low, over, own int32) bool {
	between := func(i, a, b int32) bool { return e.has(i, a) && e.has(i, b) }
	riser := slices.IndexFunc(e.at[p], func(i int32) bool { return between(i, low, own) })
	wall := slices.IndexFunc(e.at[p], func(i int32) bool { return between(i, low, over) })
	if riser < 0 || wall < 0 {
		return false
	}
	// The wall ahead, over its line's own joints: the lower region's border.
	var way, stops []int32
	first := e.at[p][riser]
	for j, to, run := e.at[p][wall], p, 0.0; run < taperRun; {
		far := e.other(j, to)
		run += cmplx.Abs(e.pts[far] - e.pts[to])
		way, stops, to = append(way, j), append(stops, far), far
		next := slices.IndexFunc(e.at[far], func(k int32) bool { return k != j && e.has(k, low) })
		if len(e.at[far]) > 3 || next < 0 {
			break
		}
		j = e.at[far][next]
		if o := e.segs[j].l + e.segs[j].r - low; o == 0 || o == own || e.c.height(o, e.pts[far]) < e.c.height(own, e.pts[far]) {
			break
		}
	}
	ahead := func(a, b complex128) bool {
		w := e.pts[stops[0]] - e.pts[p]
		for _, k := range stops {
			if w = e.pts[k] - e.pts[p]; cmplx.Abs(w) > 2*e.h {
				break
			}
		}
		return dot(b-a, w) > taperAlong*cmplx.Abs(b-a)*cmplx.Abs(w)
	}
	// The ledge's edge back to where it runs along the wall.
	var turned []int32
	i, q := first, e.other(first, p)
	if ahead(e.pts[q], e.pts[p]) {
		return false // it narrows away already
	}
	for back := cmplx.Abs(e.pts[q] - e.pts[p]); ; {
		if len(e.at[q]) != 2 {
			return false
		}
		next := e.at[q][0] + e.at[q][1] - i
		if !between(next, low, own) {
			return false
		}
		r := e.other(next, q)
		if cmplx.Abs(e.pts[r]-e.pts[q]) > e.h/4 && ahead(e.pts[r], e.pts[q]) {
			break
		}
		if back += cmplx.Abs(e.pts[r] - e.pts[q]); back > 2*e.c.half {
			return false // another line's side, not an end
		}
		turned = append(turned, q)
		i, q = next, r
	}
	but := []int32{first}
	for _, r := range turned {
		but = append(but, e.at[r]...)
	}
	for k := len(stops) - 1; k >= 0; k-- {
		to := stops[k]
		// Three borders meet at a joint already.
		if len(e.at[to]) != 2 || to == q || !e.free(q, e.pts[to], to, 1e-3*e.h, but...) {
			continue
		}
		// All of the strip counts, not its far side alone: the wall can come round to where
		// the strip began, about a whirl's eye or a hollow where a lower line shows.
		if slices.ContainsFunc(stops[:k+1], func(r int32) bool { return e.strays(own, e.pts[q], e.pts[r]) > ironWithin }) {
			continue
		}
		// What lies lower at p can climb past the ledge farther on, whose top would then be
		// cut into it.
		if slices.ContainsFunc(append([]int32{q}, stops[:k+1]...), func(r int32) bool { return e.c.height(low, e.pts[r]) > e.c.height(own, e.pts[r])+chainWeld }) {
			continue
		}
		// The strip that becomes the ledge's, all round.
		strip := append(append([]int32{q}, turned...), p)
		slices.Reverse(strip[1 : 1+len(turned)])
		if e.holds(append(strip, stops[:k+1]...)) {
			continue
		}
		for _, j := range way[:k+1] {
			if e.segs[j].l == low {
				e.segs[j].l = own
			} else {
				e.segs[j].r = own
			}
		}
		if e.segs[first].a == p {
			e.segs[first].a = to
		} else {
			e.segs[first].b = to
		}
		e.at[p] = slices.DeleteFunc(e.at[p], func(j int32) bool { return j == first })
		e.at[to] = append(e.at[to], first)
		// The round end's points go onto the straight way.
		a, d := e.pts[q], e.pts[to]-e.pts[q]
		for n, r := range turned {
			e.pts[r] = a + d*complex(float64(len(turned)-n)/float64(len(turned)+1), 0)
		}
		for _, j := range but {
			e.list(j)
		}
		return true
	}
	return false
}

// strays is how far the straight way from a to b goes, at most, from the sides of the
// lines that stand there as high as label l.
func (e *stepEnds) strays(l int32, a, b complex128) (most float64) {
	steps := math.Ceil(cmplx.Abs(b-a)/e.h) + 1
	for n := range int(steps) + 1 {
		x := a + complex(float64(n)/steps, 0)*(b-a)
		least := math.Inf(1)
		i, j := e.c.place(x)
		for _, s := range e.c.buckets[j*e.c.n+i] {
			u, _ := e.c.strokes[s].between(x)
			if _, z := e.c.face(s, u); z > e.c.height(l, x)-chainWeld {
				least = math.Min(least, e.c.strokes[s].from(x))
			}
		}
		most = math.Max(most, least-e.c.half)
	}
	return most
}

// ironWithin is how far, in millimeters, a place on a wall may be moved to take a jog
// out of it, jogTurn the least turn, in radians, that makes one, and jogRun how far on,
// in millimeters, it turns back. Over 120 fields whose lines run together these leave 8
// stripes on walls over 8 mm high, of 314.
const (
	ironWithin = 0.12
	jogTurn    = 0.1
	jogRun     = 0.4
)

// iron spreads the jogs left in walls. Two lines that run into each other share a wall
// to within some hundredths of a millimeter, less than the grid can follow, and where
// the tracing goes from one's side to the other's within a fraction of a cell the
// wall shows a stripe from top to bottom. The same step over a millimeter does not.
func (e *stepEnds) iron() {
	first := slices.Clone(e.pts)
	// on lists where a wall that comes to p from a may go on: two ways, where three
	// regions meet.
	on := func(a, p int32) (next []int32) {
		if len(e.at[p]) > 3 || cmplx.Abs(e.pts[p]) > e.c.clip-e.h {
			return nil
		}
		for _, i := range e.at[p] {
			if b := e.other(i, p); b != a && e.drops(i) && math.Abs(turnAt(e.pts[a], e.pts[p], e.pts[b])) < 2.4 {
				next = append(next, b)
			}
		}
		return next
	}
	// flatten takes out the jog that starts at way's second place: the wall turns
	// there, and within jogRun back again. It says whether it moved anything.
	var flatten func(way []int32, turned, most, run float64) bool
	flatten = func(way []int32, turned, most, run float64) (moved bool) {
		a, at := way[len(way)-2], way[len(way)-1]
		for _, b := range on(a, at) {
			t := turnAt(e.pts[a], e.pts[at], e.pts[b])
			if len(way) == 2 && math.Abs(t) < jogTurn {
				continue
			}
			sum, top := turned+t, math.Max(most, math.Abs(t))
			if len(way) == 2 || math.Abs(sum) > top/2 {
				if far := run + cmplx.Abs(e.pts[b]-e.pts[at]); len(way) < 9 && far < jogRun && flatten(append(slices.Clip(way), b), sum, top, far) {
					return true
				}
				continue
			}
			from, jog := e.pts[way[0]], way[1:]
			along := e.pts[b] - from
			flat, fits, before := make([]complex128, len(jog)), true, 0.0
			for n, k := range jog {
				w := dot(e.pts[k]-from, along) / dot(along, along)
				// Where another wall ends on this one, to go along it would drag
				// that wall's corner.
				if len(e.at[k]) > 2 {
					fits = fits && w > before && w < 1
					before, flat[n] = w, from+complex(w, 0)*along
					fits = fits && cmplx.Abs(flat[n]-first[k]) <= ironWithin && e.may(first[k], flat[n])
					continue
				}
				// In their order, whatever way they went.
				w = math.Max(float64(n+1)/float64(len(jog)+1)/3, math.Min(1-float64(len(jog)-n)/float64(len(jog)+1)/3, w))
				w = math.Max(w, before+1/float64(len(jog)+1)/3)
				before = w
				flat[n] = from + complex(w, 0)*along
				fits = fits && w < 1 && cmplx.Abs(flat[n]-first[k]) <= ironWithin && e.may(first[k], flat[n])
			}
			if !fits {
				continue
			}
			for n, k := range jog {
				if cmplx.Abs(flat[n]-e.pts[k]) > 1e-4 && e.put(k, flat[n]) {
					moved = true
				}
			}
			if moved {
				return true
			}
		}
		return false
	}
	for range 12 {
		moved := false
		for _, s := range e.segs {
			moved = flatten([]int32{s.a, s.b}, 0, 0, 0) || moved
			moved = flatten([]int32{s.b, s.a}, 0, 0, 0) || moved
		}
		if !moved {
			return
		}
	}
}

// may says whether iron may move a place on a wall from x to y. Where lines keep
// their own sides, one that no other shares moves only along it.
func (e *stepEnds) may(x, y complex128) bool {
	if !e.c.keeps || e.shared(x) {
		return true
	}
	off := func(x complex128) float64 { _, d := e.c.middle(x); return math.Abs(d - e.c.half) }
	return off(y) <= math.Max(endRim, off(x))
}

// shared says whether a wall at x is more than one line's: two of them, or two passes
// of one, have their sides there.
func (e *stepEnds) shared(x complex128) bool {
	i, j := e.c.place(x)
	near := e.c.buckets[j*e.c.n+i]
	reaches := func(s int32) bool { return e.c.strokes[s].from(x) <= e.c.half+endRim }
	first := slices.IndexFunc(near, reaches)
	if first < 0 {
		return true // no line's side
	}
	// The stretches of one pass follow each other, round and round where it closes.
	pass := []int32{near[first]}
	for way := range 2 {
		for s := e.c.links[near[first]][way]; s >= 0 && !slices.Contains(pass, s) && reaches(s); s = e.c.links[s][way] {
			pass = append(pass, s)
		}
	}
	return slices.ContainsFunc(near, func(s int32) bool { return reaches(s) && !slices.Contains(pass, s) })
}

// turnAt is how far the way from a to b to c turns at b.
func turnAt(a, b, c complex128) float64 {
	u, v := b-a, c-b
	return math.Atan2(cross(u, v), dot(u, v))
}

// drops says whether border i is a wall's, and not one between two tops that meet.
func (e *stepEnds) drops(i int32) bool {
	s := e.segs[i]
	x := (e.pts[s.a] + e.pts[s.b]) / 2
	return math.Abs(e.c.height(s.l, x)-e.c.height(s.r, x)) > 0.5
}

// holds says whether any other point lies within the loop of these.
func (e *stepEnds) holds(loop []int32) bool {
	lo, hi := e.pts[loop[0]], e.pts[loop[0]]
	for _, p := range loop {
		x := e.pts[p]
		lo = complex(math.Min(real(lo), real(x)), math.Min(imag(lo), imag(x)))
		hi = complex(math.Max(real(hi), real(x)), math.Max(imag(hi), imag(x)))
	}
	within := func(p int32) bool { return !slices.Contains(loop, p) && inLoop(e.pts, loop, e.pts[p]) }
	found := false
	e.squares(lo, hi, func(k [2]int) {
		for _, j := range e.near[k] {
			found = found || within(e.segs[j].a) || within(e.segs[j].b)
		}
	})
	return found
}
