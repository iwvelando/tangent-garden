package physical

// Landings (#769): a climb cut into level terraces that end on the
// printer's own layers.
//
// The levels asked for are places along the climb, s₀ = 0 < … < sₙ₋₁ = 1.
// A point of progress s takes the nearest of them, the higher on a tie:
// its level is the number of thresholds (sₖ + sₖ₊₁)/2 at or below s. The
// thresholds come from the climb and the levels asked, never from the
// printer. Each level's top then moves to the nearest whole layer, at
// least one above the floor's, so the solid stands where a slicer ends its
// layers. Levels that share a layer are one landing.
//
// The step from a height to its landing never decreases, so it can follow
// the climb's own rule: the highest line's landing is the highest landing.
// The terraced solid is therefore the smooth one with every height moved to
// its landing, which is also how between draws the way from one to the
// other. Docs: docs/mathematics.md, Landings.

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"math/cmplx"
	"slices"
	"strings"
)

// climbLevels are the levels a terraced climb asks for, lowest first: each
// one's progress, its height as asked, the layer its top ends on and that
// layer's height, above the bed. Layers count from 1, the first.
type climbLevels struct {
	at, asked, tops []float64
	layer           []int
	floor           int     // the layer the floor's top ends on
	bead            float64 // the printed line's width
}

// equalLevels are n levels an equal rise apart.
func equalLevels(n int) []float64 {
	at := make([]float64, n)
	for k := range at {
		at[k] = float64(k) / float64(n-1)
	}
	return at
}

// newClimbLevels places levels at the given progress, ascending from 0 to
// 1, between the low and high rises over a floor. A half layer goes up,
// a rounding error short of one included.
func newClimbLevels(at []float64, floor, low, high float64, p Profile) *climbLevels {
	onLayer := func(h float64) int { return max(1, int(math.Floor(layers(h, p)+0.5+1e-9))) }
	// To the picometer, so that a file and a report say 4.4, not the sum's
	// 4.3999999999999995.
	plain := func(h float64) float64 { return math.Round(h*1e9) / 1e9 }
	l := &climbLevels{at: at, floor: onLayer(floor), bead: p.ExtrusionWidth}
	if floor == 0 {
		l.floor = 0 // openwork stands on the bed (#779)
	}
	for _, s := range at {
		asked := plain(floor + low + (high-low)*s)
		n := max(l.floor+1, onLayer(asked))
		top := plain(p.FirstLayer + float64(n-1)*p.LayerHeight)
		l.asked, l.tops, l.layer = append(l.asked, asked), append(l.tops, top), append(l.layer, n)
	}
	return l
}

// shellLevels are a bowl's (#780): each stands out from the shell by its height
// alone, since the printer's layers cut across it.
func shellLevels(n int, floor, low, high float64, p Profile) *climbLevels {
	l := &climbLevels{at: equalLevels(n), bead: p.ExtrusionWidth}
	for k, s := range l.at {
		top := math.Round((floor+low+(high-low)*s)*1e9) / 1e9
		l.asked, l.tops, l.layer = append(l.asked, top), append(l.tops, top), append(l.layer, k+1)
	}
	return l
}

// threshold is the progress from which a point takes level k + 1.
func (l *climbLevels) threshold(k int) float64 { return (l.at[k] + l.at[k+1]) / 2 }

// of is the level a point of progress s takes.
func (l *climbLevels) of(s float64) int {
	k := 0
	for k < len(l.at)-1 && s >= l.threshold(k)-1e-12 {
		k++
	}
	return k
}

// ledges clears each ledge too shallow for a printed line: what shows of a
// landing between a step and the wall of a taller line that its own line runs
// on under. The grid's nodes can catch half of one, or all but a
// corner, and it would stand as a rib up the wall. The landing across the step
// runs to the wall instead. A landing between two steps of its line is a tread,
// however narrow, and stays; so does a ledge a printed line fits on anywhere,
// and what the frame cuts off, which the check of thin pieces reports.
// It returns what stood at each node cleared.
func (c *climbField) ledges(g *Grid, lab []int32) map[int]int32 {
	cleared := map[int]int32{}
	n, m := g.NX, g.NY
	node := func(k int) complex128 { return g.At(k%n, k/n) }
	// Nodes catch any strip deeper than a cell's diagonal in one piece.
	bead := math.Max(c.levels.bead, 1.5*g.H)
	around := [8]int{1, n, -1, -n, n + 1, n - 1, 1 - n, -n - 1}
	var disk [16]complex128
	for i := range disk {
		disk[i] = cmplx.Rect(bead/2, 2*math.Pi*float64(i)/16)
	}
	// fits says whether a printed line's circle lies on landing l about x.
	fits := func(x complex128, l int32) bool {
		const per = 4
		for i := range per * per {
			y := x + complex((float64(i%per)-1.5)/per, (float64(i/per)-1.5)/per)*complex(g.H, 0)
			if w, _ := c.winner(y); w != l {
				continue
			}
			if !slices.ContainsFunc(disk[:], func(d complex128) bool { w, _ := c.winner(y + d); return w != l }) {
				return true
			}
		}
		return false
	}
	seen := make([]bool, n*m)
	var piece []int
	for from, l := range lab {
		if l == 0 || seen[from] {
			continue
		}
		piece = append(piece[:0], from)
		seen[from] = true
		under, across, step := false, int32(0), true
		for i := 0; i < len(piece); i++ {
			x := node(piece[i])
			for _, d := range around {
				k := piece[i] + d
				if k < 0 || k >= n*m || lab[k] == 0 {
					continue
				}
				switch o, y := lab[k], node(k); {
				case cmplx.Abs(y) > c.clip:
					step = false // the frame, whatever its label
				case o == l:
					if !seen[k] {
						seen[k] = true
						piece = append(piece, k)
					}
				case c.stands(y, l):
					under = true
				case o == across:
				case c.oneLine(x, y, l, 3*g.H):
					step = step && across == 0
					across = o
				}
			}
		}
		if !under || !step || across == 0 || slices.ContainsFunc(piece, func(k int) bool { return fits(node(k), l) }) {
			continue
		}
		for _, k := range piece {
			lab[k], cleared[k] = across, l
		}
	}
	return cleared
}

// stands says whether a line at x is on the landing labeled l there, whatever
// covers it.
func (c *climbField) stands(x complex128, l int32) bool {
	i, j := c.place(x)
	return slices.ContainsFunc(c.buckets[j*c.n+i], func(s int32) bool {
		u, d := c.on(s, x)
		if d > c.half {
			return false
		}
		if c.strokes[s].chain {
			// A curve's next stretch about a tight bend is no wall.
			var holds bool
			if u, holds = c.strokes[s].between(x); !holds {
				return false
			}
		}
		own, _ := c.face(s, u)
		return own == l
	})
}

// lineEnds is where, on the way from p to q, off the plan, the line that holds
// p ends, when the landing labeled l gives way at t to another of that same
// line; and whether it is so. Else it is t: another line lies beyond, and the
// taller one's side must stay its own.
func (c *climbField) lineEnds(k *climbCell, p, q complex128, l int32, t float64) (float64, bool) {
	at := func(t float64) complex128 { return p + complex(t, 0)*(q-p) }
	lo, hi := t, 1.0
	for range climbHalvings {
		if mid := (lo + hi) / 2; k.label(at(mid)) != 0 {
			lo = mid
		} else {
			hi = mid
		}
	}
	if c.oneLine(at(math.Max(0, t-1e-6)), at(lo), l, 3*k.step) {
		return lo, true
	}
	return t, false
}

// sideOf is where, on the way from p to q, the line that holds p ends its side,
// when its stretch labeled l gives way at t to the next of its own before the lower
// region at q: else it is t. A grid's side can pass one stretch and a sliver of the
// next, and the border between the two regions must not go in after it.
func (c *climbField) sideOf(k *climbCell, p, q complex128, l int32, t float64) float64 {
	at := func(t float64) complex128 { return p + complex(t, 0)*(q-p) }
	from := at(math.Max(0, t-1e-6))
	s, ok := c.lineAt(from, l)
	if !ok || c.runsTo(s, q, 3*k.step) {
		return t
	}
	lo, hi := t, 1.0
	for range climbHalvings {
		if mid := (lo + hi) / 2; c.runsTo(s, at(mid), 3*k.step) {
			lo = mid
		} else {
			hi = mid
		}
	}
	// Another line may stand higher between.
	if w := k.label(at((t + lo) / 2)); lo > t+1e-9 && !c.oneLine(at((t+lo)/2), from, w, 3*k.step) {
		return t
	}
	return lo
}

// levelWith says whether the tops labeled a and b stand level at x, or too nearly so
// for a print to tell.
func (c *climbField) levelWith(a, b int32, x complex128) bool {
	return math.Abs(c.at(a, x)-c.at(b, x)) <= flowSlack
}

// lineAt is a stroke of the line that stands at x with the label l.
func (c *climbField) lineAt(x complex128, l int32) (int32, bool) {
	i, j := c.place(x)
	for _, s := range c.buckets[j*c.n+i] {
		u, d := c.on(s, x)
		if d > c.half {
			continue
		}
		if c.strokes[s].chain {
			var holds bool
			if u, holds = c.strokes[s].between(x); !holds {
				continue
			}
		}
		if own, _ := c.face(s, u); own == l {
			return s, true
		}
	}
	return -1, false
}

// endRim is how far off a line's side, in millimeters, a corner of the plan that
// belongs on it may lie.
const endRim = 0.02

// endAt is a stroke whose line's round end, labeled l, x lies on or no farther than
// off outside, and that end.
func (c *climbField) endAt(x complex128, l int32, off float64) (s int32, e complex128, ok bool) {
	i, j := c.place(x)
	for _, s := range c.buckets[j*c.n+i] {
		for way := range 2 {
			label, _ := c.face(s, float64(way))
			b := &c.strokes[s]
			e, out := b.a, b.a-b.b
			if way == 1 {
				e, out = b.b, -out
			}
			if label == l && b.chain && c.links[s][way] < 0 && dot(x-e, out) > 0 && cmplx.Abs(x-e) <= c.half+off {
				return s, e, true
			}
		}
	}
	return -1, 0, false
}

// strokeOf is a stroke whose stretch, or whose line's end, is labeled l near x.
func (c *climbField) strokeOf(l int32, x complex128) (best int32, ok bool) {
	if k := c.cells[l]; k >= 0 {
		return k, true
	}
	i, j := c.place(x)
	best, least := int32(-1), math.Inf(1)
	for _, s := range c.buckets[j*c.n+i] {
		a, _ := c.face(s, 0)
		b, _ := c.face(s, 1)
		if a == l || b == l {
			if d := c.strokes[s].from(x); d < least {
				best, least = s, d
			}
		}
	}
	return best, best >= 0
}

// beneath says whether another line runs past the end e of the line of stroke s,
// beside it and the same way.
func (c *climbField) beneath(s int32, e complex128) bool {
	w := c.strokes[s].b - c.strokes[s].a
	i, j := c.place(e)
	return slices.ContainsFunc(c.buckets[j*c.n+i], func(o int32) bool {
		b := &c.strokes[o]
		v := b.b - b.a
		_, d := c.on(o, e)
		return b.chain && d <= c.half/2 && math.Abs(cross(v, w)) < 0.3*cmplx.Abs(v)*cmplx.Abs(w) && !c.joined(s, o)
	})
}

// joined says whether strokes s and o are a few apart on one line.
func (c *climbField) joined(s, o int32) bool {
	for _, way := range [2]int{0, 1} {
		for k, n := s, 0; k >= 0 && n < 32; k, n = c.links[k][way], n+1 {
			if k == o {
				return true
			}
		}
	}
	return false
}

// side is the place nearest x on the side of the line labeled l, if x is about there.
func (c *climbField) side(l int32, x complex128) (complex128, bool) {
	s, ok := c.strokeOf(l, x)
	if !ok {
		return 0, false
	}
	middle, d := c.middleOf(s, x)
	if math.Abs(d-c.half) > 0.1 {
		return 0, false // a corner, or another line's
	}
	return middle + (x-middle)*complex(c.half/d, 0), true
}

// middleOf is the nearest point to x of the middle of the line of stroke s, over a few
// line widths either way, and how far it is.
func (c *climbField) middleOf(s int32, x complex128) (at complex128, least float64) {
	least = math.Inf(1)
	for _, way := range [2]int{0, 1} {
		k, run := s, 0.0
		for run < 6*c.half {
			b := &c.strokes[k]
			e := b.b - b.a
			run += cmplx.Abs(e)
			u := math.Max(0, math.Min(1, dot(x-b.a, e)/dot(e, e)))
			if m := b.a + complex(u, 0)*e; cmplx.Abs(x-m) < least {
				at, least = m, cmplx.Abs(x-m)
			}
			if k = c.links[k][way]; k < 0 {
				break
			}
		}
	}
	return at, least
}

// oneLine says whether a line that stands on the landing labeled l at x holds y
// as well, looking this far along it.
func (c *climbField) oneLine(x, y complex128, l int32, far float64) bool {
	i, j := c.place(x)
	for _, s := range c.buckets[j*c.n+i] {
		u, d := c.on(s, x)
		if c.strokes[s].chain {
			u, _ = c.strokes[s].between(x)
		}
		if d > c.half {
			continue
		}
		if own, _ := c.face(s, u); own == l && c.runsTo(s, y, far) {
			return true
		}
	}
	return false
}

// runsTo says whether the line stroke s belongs to holds x, looking this far
// along it.
func (c *climbField) runsTo(s int32, x complex128, far float64) bool {
	const same = 1e-6
	for _, way := range [2]int32{1, -1} {
		run := 0.0 // the length of the strokes gone past
		for i := s; run <= far; {
			if c.strokes[i].within(x, c.half+same) {
				return true
			}
			if i != s {
				run += cmplx.Abs(c.strokes[i].b - c.strokes[i].a)
			}
			next := i + way
			if next < 0 || int(next) >= len(c.strokes) || !c.strokes[i].chain ||
				way > 0 && c.strokes[i].b != c.strokes[next].a || way < 0 && c.strokes[i].a != c.strokes[next].b {
				break
			}
			i = next
		}
	}
	return false
}

// ClimbLanding is one landing: the levels it holds, From to To, counted
// from 1; the heights asked for the first and the last of them; its top as
// built, all in millimeters above the bed; the layers it prints on, First
// just above the landing below, or the floor, and Layer the one its top
// ends on, counted from 1, the first layer; and the area of its top left
// showing, in square millimeters, the frame's with the lowest.
type ClimbLanding struct {
	From  int        `json:"from"`
	To    int        `json:"to"`
	Asked [2]float64 `json:"asked"`
	Top   float64    `json:"top"`
	First int        `json:"first"`
	Layer int        `json:"layer"`
	Area  float64    `json:"area"`
	// Plan is the landing's area before its steps took a profile (risers.go),
	// 0 without one; Area is then what is left level.
	Plan float64 `json:"plan,omitempty"`
}

// landings lists the landings something stands at, lowest first, and the
// levels nothing does; area holds each label's top.
func (c *climbField) landings(r *ClimbReport, area []float64) {
	l := c.levels
	r.Levels, r.FloorLayer = len(l.at), l.floor
	below := l.floor
	for k := 0; k < len(l.at); {
		to := k
		for to+1 < len(l.at) && l.layer[to+1] == l.layer[k] {
			to++
		}
		if a := area[c.tread[k]]; a > 0 {
			r.Landings = append(r.Landings, ClimbLanding{From: k + 1, To: to + 1, Asked: [2]float64{l.asked[k], l.asked[to]},
				Top: l.tops[k], First: below + 1, Layer: l.layer[k], Area: a})
			below = l.layer[k]
		} else {
			for e := k; e <= to; e++ {
				r.Empty = append(r.Empty, e+1)
			}
		}
		k = to + 1
	}
}

// fins are the raised pieces of the plan, above each landing's foot, that
// hold no disk of the finest wall: a line cut by the disk just past a
// threshold leaves one against the frame, too thin to print. They are
// sought on the grid's nodes, or, where those lie farther apart than a
// quarter of the need, on points halfway between them too: at the coarsest
// step the resolution check allows, half the need, the nodes alone would
// see no width at all. A disk counts as held when every point within it,
// less three quarters of their spacing, is, so a wall of exactly the need
// always passes. Each piece is reported once, on its lowest landing.
func (c *climbField) fins(g *Grid, need float64) (at []Cell, level []int) {
	for _, f := range c.thin(g, need) {
		var sum complex128
		for _, k := range f.nodes {
			sum += g.At(k%g.NX, k/g.NX)
		}
		mid := sum / complex(float64(len(f.nodes)), 0)
		at = append(at, Cell{Center: mid, X: real(mid), Y: imag(mid), Radius: need / 2, Nodes: len(f.nodes), Status: CellFail})
		level = append(level, f.level)
	}
	return at, level
}

// fin is one such piece: its nodes and its lowest level, from 1.
type fin struct {
	nodes []int
	level int
}

func (c *climbField) thin(g *Grid, need float64) (out []fin) {
	n := g.NX
	fine := 1 // points to a grid step
	if g.H > need/4+1e-12 {
		fine = 2
	}
	step := g.H / float64(fine)
	// On a bowl a step is worth less the farther from the pole it lies, down to
	// half, so a disk there takes in more of them.
	reach := func(worth float64) float64 { return math.Max(0, need/2-0.75*step*worth) }
	least := 1.0
	if g.Sphere != nil {
		least = 0.5
	}
	type offset struct {
		i, j int
		far  float64
	}
	var disk []offset
	for w, j := int(reach(least)/(step*least)), -int(reach(least)/(step*least)); j <= w; j++ {
		for i := -w; i <= w; i++ {
			if far := math.Hypot(float64(i), float64(j)) * step; far*least <= reach(least) {
				disk = append(disk, offset{i, j, far})
			}
		}
	}
	rank := make([]int, len(c.planes)) // by label; 0 is the floor
	tops := 0
	for k := range c.tread {
		if k == 0 || c.tread[k] != c.tread[k-1] {
			tops++
			rank[c.tread[k]] = tops
			if c.planes[c.rim].z0 == c.planes[c.tread[k]].z0 {
				rank[c.rim] = tops // a label of its own beside a profile's
			}
		}
	}
	first := make([]int, tops+1) // the first level of each rank
	for k := len(c.tread) - 1; k >= 0; k-- {
		first[rank[c.tread[k]]] = k + 1
	}
	// stands says whether landing t or a higher one does at a point, counted
	// in steps from the grid's first node. A point off the grid is outside.
	stands := func(i, j, t int) bool {
		if i < 0 || j < 0 || i > fine*(n-1) || j > fine*(g.NY-1) {
			return false
		}
		k := j/fine*n + i/fine
		if i%fine == 0 && j%fine == 0 {
			return rank[c.lab[k]] >= t
		}
		i0, j0 := min(i/fine, n-2), min(j/fine, g.NY-2)
		k = j0*n + i0
		x := g.At(0, 0) + complex(float64(i)*step, float64(j)*step)
		return rank[c.box(g, [4]int{k, k + 1, k + n + 1, k + n}).label(x)] >= t
	}
	// holds says whether a disk about node k, or a point beside it, lies on
	// landing t and higher.
	holds := func(k, t int) bool {
		worth := g.factor(g.At(k%n, k/n))
		within := reach(worth)
		for v := 1 - fine; v < fine; v++ {
			for u := 1 - fine; u < fine; u++ {
				if !slices.ContainsFunc(disk, func(d offset) bool {
					return d.far*worth <= within && !stands(fine*(k%n)+u+d.i, fine*(k/n)+v+d.j, t)
				}) {
					return true
				}
			}
		}
		return false
	}
	seen := make([]int32, len(c.lab))
	thin := make([]bool, len(c.lab))
	var piece []int
	for t := 2; t <= tops; t++ {
		for from := range c.lab {
			if rank[c.lab[from]] < t || seen[from] == int32(t) || thin[from] {
				continue
			}
			piece = append(piece[:0], from)
			seen[from] = int32(t)
			wide := false
			for q := 0; q < len(piece); q++ {
				k := piece[q]
				wide = wide || holds(k, t)
				// The grid's own edge is outside every plan.
				for _, d := range [4]int{1, n, -1, -n} {
					if l := k + d; rank[c.lab[l]] >= t && seen[l] != int32(t) {
						seen[l] = int32(t)
						piece = append(piece, l)
					}
				}
			}
			if wide {
				continue
			}
			for _, k := range piece {
				thin[k] = true
			}
			out = append(out, fin{slices.Clone(piece), first[t]})
		}
	}
	return out
}

// maxBetween bounds the triangles between makes, against memory: each takes
// 48 bytes on its way to the page and 132 in its drawing, 72 MB together at
// the bound. The reference crown takes 96,000 at six landings and 391,000 at
// 41, one a layer. Past it the view has no way from the climb to its
// landings; the solid is unchanged.
const maxBetween = 400_000

// between is the way from the smooth solid m to its landings, as loose
// triangles of corners x, y, z, z′: the same point on the smooth surface
// and on the landings'. Each face is cut where the climb passes from one
// landing to the next, and a wall of no height on the smooth side opens
// there, so any blend of the two heights is closed. It is a view's: the
// file holds the landings' own solid. Steps with a profile open into its faces
// instead (risenBetween). It is nil past maxBetween.
func (c *climbField) between(m *Mesh, low, high float64) []float32 {
	l := c.levels
	// The heights of the climb where its landing changes, and the landing
	// each interval between them has.
	var cuts []float64
	tops := []float64{l.tops[0]}
	for k := range len(l.at) - 1 {
		if l.tops[k+1] != l.tops[k] {
			cuts = append(cuts, low+(high-low)*l.threshold(k))
			tops = append(tops, l.tops[k+1])
		}
	}
	const eps = 1e-9
	out := make([]float32, 0, 12*len(m.T)/3*2)
	type corner = [3]float64
	put := func(p corner, to float64) {
		out = append(out, float32(p[0]), float32(p[1]), float32(p[2]), float32(to))
	}
	shaped := c.risers != nil
	var way *risenWay
	if shaped {
		way = newRisenWay(c, put)
	}
	face := func(poly []corner, k int) {
		if shaped && slices.ContainsFunc(poly, func(p corner) bool { return p[2] >= low-1e-6 }) {
			way.face(poly, c.landing(tops[k]), low-1e-6)
			return
		}
		on := func(p corner) float64 {
			if p[2] < low-1e-6 {
				return p[2] // the floor and the bed stay
			}
			return tops[k]
		}
		for i := 2; i < len(poly); i++ {
			for _, p := range []corner{poly[0], poly[i-1], poly[i]} {
				put(p, on(p))
			}
		}
	}
	for i := 0; i < len(m.T); i += 3 {
		poly := []corner{m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])}
		a, b, d := poly[0], poly[1], poly[2]
		nx := (b[1]-a[1])*(d[2]-a[2]) - (b[2]-a[2])*(d[1]-a[1])
		ny := (b[2]-a[2])*(d[0]-a[0]) - (b[0]-a[0])*(d[2]-a[2])
		lo, hi := min(a[2], b[2], d[2]), max(a[2], b[2], d[2])
		k := 0
		for k < len(cuts) && cuts[k] <= lo+eps {
			k++
		}
		for ; k < len(cuts) && cuts[k] < hi-eps; k++ {
			// Below and above the cut, and where it runs.
			var under, over, edge []corner
			for q := range poly {
				p, r := poly[q], poly[(q+1)%len(poly)]
				if p[2] <= cuts[k] {
					under = append(under, p)
				}
				if p[2] >= cuts[k] {
					over = append(over, p)
				}
				if (p[2] < cuts[k]) != (r[2] < cuts[k]) && p[2] != cuts[k] && r[2] != cuts[k] {
					u := (cuts[k] - p[2]) / (r[2] - p[2])
					x := corner{p[0] + u*(r[0]-p[0]), p[1] + u*(r[1]-p[1]), cuts[k]}
					under, over, edge = append(under, x), append(over, x), append(edge, x)
				} else if p[2] == cuts[k] {
					edge = append(edge, p)
				}
			}
			face(under, k)
			if len(edge) == 2 {
				// The riser faces downhill, or as its wall does.
				p, r := edge[0], edge[1]
				if (r[1]-p[1])*nx-(r[0]-p[0])*ny < 0 {
					p, r = r, p
				}
				z0, z1 := tops[k], tops[k+1]
				if shaped {
					way.riser(p, r, c.landing(z0), c.landing(z1), math.Abs((b[0]-a[0])*(d[1]-a[1])-(b[1]-a[1])*(d[0]-a[0])) < 1e-9)
					poly = over
					continue
				}
				put(p, z0)
				put(r, z0)
				put(r, z1)
				put(p, z0)
				put(r, z1)
				put(p, z1)
			}
			poly = over
		}
		face(poly, k)
		if len(out) > 12*maxBetween {
			return nil
		}
	}
	return out
}

// slabs are a terraced climb's parts for filaments of their own (#770): the
// floor, and a slab for each run of the landings that print, as a stepped
// solid's are (slabParts), from the solid's own borders. A border bounds the
// plan above each landing past its lower side's, up to its higher side's.
func (c *climbField) slabs(landings []ClimbLanding, runs []stepRun, rest float64, lim Limits) (*steppedParts, error) {
	b := c.borders
	c.borders = nil
	heights := make([]float64, len(landings))
	for i, l := range landings {
		heights[i] = l.Top
	}
	// A label's landing, −1 the floor.
	rank := make([]int32, len(c.planes))
	for l := range rank {
		rank[l] = int32(slices.Index(heights, c.planes[l].z0))
	}
	rank[0] = -1
	segs := make([]stepSeg, 0, len(b.segs))
	for _, s := range b.segs {
		l, r := rank[s.l], rank[s.r]
		switch {
		case l > r:
			segs = append(segs, stepSeg{a: s.a, b: s.b, runs: []stepRun{{r + 1, l}}})
		case r > l:
			segs = append(segs, stepSeg{a: s.b, b: s.a, runs: []stepRun{{l + 1, r}}})
		}
	}
	return slabParts(b.pts, segs, b.edge, rest, heights, runs, lim)
}

// colorLevels are the landings as filaments are assigned to them.
func (r *ClimbReport) colorLevels() []colorLevel {
	levels := make([]colorLevel, len(r.Landings))
	for i, l := range r.Landings {
		levels[i] = colorLevel{l.First, l.Layer, l.Top}
	}
	return levels
}

// coloredClimb assigns the landings their filaments and writes the
// pre-colored package, a part a band or a landing; q is the request the package
// records.
func (s *PlanarSolid) coloredClimb(q PlanarSolidRequest, lim Limits) error {
	r := s.ClimbReport
	levels := r.colorLevels()
	colors, rim := *q.Colors, 0
	if s.framed && r.Turns != nil {
		if rim = slices.IndexFunc(r.Landings, func(l ClimbLanding) bool { return l.Top == r.Turns.Neutral }); rim > 0 {
			// It stands through several landings, each in a filament of its own.
			colors.Frame = FrameLayer
		}
	}
	s.Colors = colors.report(colorLevel{1, r.FloorLayer, s.Levels.Rest}, levels, s.framed, q.Profile)
	if r.Riser != nil {
		for i, z := range r.Riser.Crossed {
			// The change, if any, above this landing.
			if k := slices.IndexFunc(s.Colors.At, func(a ColorChange) bool { return a.Layer == r.Landings[i+1].First }); k >= 0 {
				s.Colors.At[k].Slope = z
			}
		}
	}
	if rim > 0 {
		s.Colors.FrameTo, s.Colors.Frame = rim+1, colors.filament(rim)
	}
	settings, err := json.Marshal(q)
	if err != nil {
		return err
	}
	of := map[string]any{"colors": s.Colors.record()}
	maps.Copy(of, s.sourceRecord)
	record, err := json.Marshal(of)
	if err != nil {
		return err
	}
	s.Project, err = s.colored(s.parts, colors, s.Colors, r.Landings[0].Top, "Landing", q.Mount, q.Profile, settings, record, lim)
	return err
}

// spread writes levels as runs: 2, 5–7.
func spread(levels []int) string {
	var out []string
	for i := 0; i < len(levels); {
		j := i
		for j+1 < len(levels) && levels[j+1] == levels[j]+1 {
			j++
		}
		if j-i > 3 {
			out = append(out, fmt.Sprintf("%d–%d", levels[i], levels[j]))
		} else {
			for _, l := range levels[i : j+1] {
				out = append(out, fmt.Sprint(l))
			}
		}
		i = j + 1
	}
	return strings.Join(out, ", ")
}

// landingChecks are a terraced climb's own checks: each landing's rise and
// every raised piece's width, required, and notes on the levels that merge
// or stand empty, how far the tops moved to end on whole layers, and the
// shortest landing along a line.
func (r *ClimbReport) landingChecks(q PlanarSolidRequest) []CheckItem {
	n := len(r.Landings)
	ends := make([]string, 0, n)
	step, moved, shares := math.Inf(1), 0.0, []string{}
	for i, l := range r.Landings {
		ends = append(ends, fmt.Sprint(l.Layer))
		if i > 0 {
			step = math.Min(step, float64(l.Layer-r.Landings[i-1].Layer)*q.Profile.LayerHeight)
		}
		for _, z := range l.Asked {
			moved = math.Max(moved, math.Abs(z-l.Top))
		}
		if l.To > l.From {
			shares = append(shares, fmt.Sprintf("%d–%d share layer %d", l.From, l.To, l.Layer))
		}
	}
	if n > 12 {
		ends = []string{ends[0] + " to " + ends[n-1]}
	}
	hint := "Ask for fewer landings, or a higher high rise."
	if r.Births != nil {
		hint = "Use more layers per generation."
	}
	if r.History != nil {
		hint = "Ask for fewer outlines, or a higher high rise."
	}
	if r.Field != nil {
		hint = "Choose fewer levels or a higher high rise, or step the heights evenly."
	}
	var out []CheckItem
	// Lines of one height alone have no rise between them to check; levels
	// that all share a layer have none where one was asked for.
	if n > 1 || len(r.Empty) == 0 && r.Levels > 1 {
		if n < 2 {
			step = 0
		}
		out = append(out, CheckItem{ID: "landing-rise", Label: "Rise per landing", Required: true, Evidence: Exact, Status: pass(step >= q.Profile.ZDetail-1e-9),
			Value: step, Limit: q.Profile.ZDetail, Hint: hint, Detail: fmt.Sprintf("the least of %d landings, ending on layers %s", n, strings.Join(ends, ", "))})
	}
	pieces := CheckItem{ID: "landing-pieces", Label: "Raised pieces too thin to print", Required: true, Evidence: Sampled, Status: pass(len(r.fins) == 0),
		Value: float64(len(r.fins)), Detail: fmt.Sprintf("every raised piece holds a disk %.3g mm across, the finest wall", q.Profile.XYDetail),
		Hint: "Change the number of landings, or choose a disk that does not cut a line just past one's edge."}
	if len(r.fins) > 0 {
		pieces.Detail = fmt.Sprintf("thinner than %.3g mm where they stand on landing %s", q.Profile.XYDetail, strings.Join(r.finLandings(), ", "))
	}
	// A filled history's or field's parts are measured for themselves, on every landing.
	if (r.History == nil || r.History.Form != HistoryFilled) && (r.Field == nil || r.Field.Form != HistoryFilled) {
		out = append(out, pieces)
	}
	kept := CheckItem{ID: "landings", Label: "Landings", Evidence: Exact, Status: StatusPass, Value: float64(n), Limit: float64(r.Levels), Detail: "every level asked for has its own"}
	if n < r.Levels {
		kept.Status = StatusWarn
		says := shares
		if len(shares) > 4 {
			says = append(append([]string{}, shares[:4]...), fmt.Sprintf("%d more layers are shared", len(shares)-4))
		}
		if len(r.Empty) > 0 {
			says = append(says, "nothing stands at "+spread(r.Empty))
		}
		kept.Detail = fmt.Sprintf("%d levels asked: %s", r.Levels, strings.Join(says, "; "))
	}
	out = append(out, kept)
	heights := CheckItem{ID: "landing-heights", Label: "Landing heights", Evidence: Exact, Status: StatusPass, Value: moved, Limit: q.Profile.LayerHeight / 2, Detail: "each as asked, on a whole layer"}
	if moved > 1e-6 {
		heights.Status = StatusWarn
		heights.Detail = fmt.Sprintf("moved up to %.3g mm from the heights asked, to end on whole layers", moved)
	}
	out = append(out, heights)
	if r.shortest > 0 {
		c := CheckItem{ID: "landing-length", Label: "Shortest landing along a line", Evidence: Exact, Status: StatusPass, Value: r.shortest, Limit: q.Profile.XYDetail,
			Detail: fmt.Sprintf("%.3g mm on the steepest line, between its two ends", r.shortest)}
		if r.shortest < q.Profile.XYDetail {
			c.Status = StatusWarn
			c.Detail += ": narrower than the finest wall, it reads as a slope"
		}
		out = append(out, c)
	}
	return out
}

// finLandings are the landings the thin pieces stand on, each once, by their
// place among those that print.
func (r *ClimbReport) finLandings() []string {
	var out []string
	for i, l := range r.Landings {
		if slices.ContainsFunc(r.finLevel, func(k int) bool { return l.From <= k && k <= l.To }) {
			out = append(out, fmt.Sprint(i+1))
		}
	}
	return out
}

// shortestLanding is the least length, along a line that climbs the whole
// way in run millimeters, of a landing between the first and the last,
// which run on into the curve and the crest. Levels sharing a layer are one.
func (l *climbLevels) shortestLanding(run float64) float64 {
	least := math.Inf(1)
	from := -1.0
	for k := range len(l.at) - 1 {
		if l.layer[k] == l.layer[k+1] {
			continue
		}
		at := l.threshold(k)
		if from >= 0 {
			least = math.Min(least, (at-from)*run)
		}
		from = at
	}
	if math.IsInf(least, 1) {
		return 0
	}
	return least
}
