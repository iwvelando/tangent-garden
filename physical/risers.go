package physical

// Riser profiles (#948): the shape of the step between two landings of a
// terraced climb (landings.go), in place of an upright wall.
//
// The step edges are the borders the partition traces between landings, and
// each profile is a height at every point of a landing, read from its
// distance to them:
//
//   - foot: z = T + d − a, a the distance to the nearest step that rises from
//     this landing, where that is above the landing's own top T;
//   - both: the same foot, over a top cut to T − (d − b) within b < d of a
//     step that falls from this landing. Where the landing is too narrow for
//     both, the foot's face runs on down past T, so what is left is one face
//     at 45 degrees, not a notch;
//   - slope: z = max(T, Tₖ − aₖ) over every step, Tₖ its higher landing's top
//     and aₖ its distance.
//
// Distances run through the plan alone, never over a gap: straight where the
// lines allow it, and otherwise round the corners of the openings between
// them (bend). So a line rises only by a step it joins, and no face is steeper
// than 45 degrees. The frame stands as it does without a
// profile, and so does every wall down to the floor. Every face is a plane at
// 45 degrees, or a cone's where an edge turns, flat to riserFlat.
//
// The landings are then filled by triangles through the places where those
// faces meet (patch, triangles.go), so the solid, its parts by filament and
// every height read along it are one surface. Docs: docs/mathematics.md,
// Riser profiles.

import (
	"cmp"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
)

// The shapes a step between two landings may take in place of an upright
// wall.
const (
	RiserFoot  = "foot"
	RiserBoth  = "both"
	RiserSlope = "slope"
)

const (
	// riserFlat is the most, in millimeters, a face may stray from its
	// height between corners: a tenth of a 0.2 mm layer.
	riserFlat = 0.02
	// riserTurn is how far an edge may turn, in radians, and stay one face.
	riserTurn = math.Pi / 18
	// riserApart keeps a face's corners this far apart, in millimeters, and
	// a border's this far along it.
	riserApart = 0.01
	riserAlong = 1e-3
	// riserPasses bounds how often a landing's triangles are looked over
	// for a face they miss. The reference crown settles in three.
	riserPasses = 12
)

// stepEdge is a border between two landings, from a to b, by their labels and
// their tops. Its faces are the smooth runs of borders it belongs to: rising
// from the lower landing, and falling from the higher.
type stepEdge struct {
	a, b       complex128
	p, q       int32 // the ends' points
	lo, hi     int32
	zlo, zhi   float64
	rise, fall int32
	// A corner a way to the step bends at stands for it past there: a and b
	// are the corner, off the way behind it, and way whether it leads to
	// rising steps or, with falls, falling ones.
	off float64
	way int8
}

// The two uses of a step: by the landing it rises from, and by the one it
// falls from.
const (
	eitherWay = iota
	rises
	falls
)

// far is how far x lies from the step, straight to it or to the corner that
// stands for it.
func (e *stepEdge) far(x complex128) float64 { return e.off + segmentDistance(x, e.a, e.b) }

// risers is a terraced climb's profile over its landings.
type risers struct {
	c     *climbField
	g     *Grid
	kind  string
	d     float64
	edges []stepEdge
	// The edges that may shape the surface near each node: node's place in
	// lists, 0 for none.
	node  []int32
	lists [][]int32
	// The edges at each border point.
	at map[int32][]int32
}

// The faces of a point's surface: its landing's flat, or a run of edges'.
const riserLevel = int32(-1)

// validateRiser refuses a profile a climb cannot take; how much the drawn
// steps hold is known once they are traced (fits).
func (c *Climb) validateRiser() error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	switch {
	case c.Riser == "" && c.Chamfer == 0:
		return nil
	case c.Riser == "":
		return bad("climb.chamfer", "A square riser has no size.")
	case c.Riser != RiserFoot && c.Riser != RiserBoth && c.Riser != RiserSlope:
		return bad("climb.riser", "A riser is square, foot, both or slope.")
	case c.Levels == 0:
		return bad("climb.riser", "Only landings have risers to shape: cut the climb into terraces.")
	case c.Riser == RiserSlope && c.Chamfer != 0:
		return bad("climb.chamfer", "A full slope takes its size from each rise.")
	case c.Riser != RiserSlope && c.Chamfer < 1:
		return bad("climb.chamfer", "The chamfer must be a whole number of layers, 1 or more.")
	}
	return nil
}

// shape gives a terraced climb's steps a profile. The frame then has a label
// of its own, so that a step ends at it.
func (c *climbField) shape(riser string, chamfer int, p Profile) {
	c.riser, c.chamfer, c.profile = riser, float64(chamfer)*p.LayerHeight, p
	c.rim = c.add(c.planes[c.rim], -1)
}

// flats makes each landing's area what its profile leaves level.
func (c *climbField) flats(rep *ClimbReport, pts []complex128) {
	level := map[float64]float64{}
	for _, t := range c.built.tris {
		if top := c.planes[t.l].z0; t.z == [3]float64{top, top, top} {
			level[top] += cross(pts[t.p[1]]-pts[t.p[0]], pts[t.p[2]]-pts[t.p[0]]) / 2
		}
	}
	for i := range rep.Landings {
		l := &rep.Landings[i]
		l.Plan, l.Area = l.Area, level[l.Top]
	}
}

// RiserReport is what a profile did to a terraced climb's steps: its kind and
// its size in millimeters, 0 for a full slope's, which is each rise; how many
// millimeters of steps took it, and the layers the least of them rises; and
// each landing's piece whose flat held the finest wall before and does not
// now, with their area.
type RiserReport struct {
	Kind     string      `json:"kind"`
	Size     float64     `json:"size,omitempty"`
	Length   float64     `json:"length"`
	Least    int         `json:"least"`
	Lost     []LostPlace `json:"lost,omitempty"`
	LostArea float64     `json:"lostArea,omitempty"`
	// Crossed is, for each landing that prints but the last, how far the plane
	// of its top runs across sloped faces, in millimeters: a filament that
	// changes there leaves those faces in two. Absent where none is crossed.
	Crossed []float64 `json:"crossed,omitempty"`
	// What it was asked for on.
	finest float64
}

// LostPlace is about the middle of a flat a profile took, and its landing's
// top.
type LostPlace struct {
	X   float64 `json:"x"`
	Y   float64 `json:"y"`
	Top float64 `json:"top"`
}

// shaped reports the profile.
func (c *climbField) shaped(g *Grid, finest float64, landings []ClimbLanding) *RiserReport {
	r := c.risers
	rep := &RiserReport{Kind: r.kind, Size: math.Round(r.d*1e9) / 1e9, Least: int(math.Round(r.least() / c.profile.LayerHeight)), finest: finest}
	for _, e := range r.edges {
		if e.way == eitherWay {
			rep.Length += cmplx.Abs(e.b - e.a)
		}
	}
	// A flat's pieces, on the grid's nodes: a disk of the finest wall about
	// one, less half their spacing, lies on its landing, and on what is left
	// level of it.
	n := g.NX
	reach := math.Max(0, finest/2-g.H/2)
	var disk []complex128
	for k := range 16 {
		disk = append(disk, cmplx.Rect(reach, 2*math.Pi*float64(k)/16))
	}
	seen := make([]bool, len(c.lab))
	var piece []int
	for from, l := range c.lab {
		if l == 0 || l == c.rim || seen[from] {
			continue
		}
		piece = append(piece[:0], from)
		seen[from] = true
		was, is := false, false
		var sum complex128
		for q := 0; q < len(piece); q++ {
			k := piece[q]
			x := g.At(k%n, k/n)
			sum += x
			if !is {
				lies, level := true, true
				for _, d := range append(disk, 0) {
					if r.landingAt(x+d) != l {
						lies = false
						break
					}
					if _, face, _ := r.over(l, x+d); face != riserLevel {
						level = false
					}
				}
				was, is = was || lies, is || lies && level
			}
			for _, o := range [4]int{1, n, -1, -n} {
				if m := k + o; c.lab[m] == l && !seen[m] {
					seen[m] = true
					piece = append(piece, m)
				}
			}
		}
		if was && !is {
			mid := sum / complex(float64(len(piece)), 0)
			// The node nearest the middle lies on it, however it bends.
			at := piece[0]
			for _, k := range piece {
				if cmplx.Abs(g.At(k%n, k/n)-mid) < cmplx.Abs(g.At(at%n, at/n)-mid) {
					at = k
				}
			}
			mid = g.At(at%n, at/n)
			rep.Lost = append(rep.Lost, LostPlace{real(mid), imag(mid), c.planes[l].z0})
			rep.LostArea += float64(len(piece)) * g.H * g.H
		}
	}
	tops := make([]float64, len(landings))
	for i, l := range landings {
		tops[i] = l.Top
	}
	rep.Crossed = c.built.crossed(tops[:len(tops)-1])
	return rep
}

// crossed measures how far each plane at these heights, ascending, runs across
// the faces that pass it.
func (t *risenTop) crossed(tops []float64) []float64 {
	out := make([]float64, len(tops))
	type sides struct{ above, below bool }
	along := map[[2]int32]sides{} // sides that lie on a plane
	any := false
	for _, f := range t.tris {
		lo, hi := min(f.z[0], f.z[1], f.z[2]), max(f.z[0], f.z[1], f.z[2])
		if lo == hi {
			continue
		}
		i, _ := slices.BinarySearch(tops, lo)
		for ; i < len(tops) && tops[i] <= hi; i++ {
			z := tops[i]
			var on []complex128
			for k := range 3 {
				p, q := f.z[k], f.z[(k+1)%3]
				a, b, c := f.p[k], f.p[(k+1)%3], f.z[(k+2)%3]
				if p == z && q == z {
					s := along[sideKey(a, b)]
					was := s
					s.above, s.below = s.above || c > z, s.below || c < z
					if along[sideKey(a, b)] = s; s != was && s.above && s.below {
						out[i] += cmplx.Abs(t.pts[a] - t.pts[b])
						any = true
					}
				}
				if p == z {
					on = append(on, t.pts[a])
				} else if (p < z) != (q < z) && q != z {
					on = append(on, t.pts[a]+complex((z-p)/(q-p), 0)*(t.pts[b]-t.pts[a]))
				}
			}
			if lo < z && z < hi && len(on) == 2 {
				out[i] += cmplx.Abs(on[0] - on[1])
				any = true
			}
		}
	}
	if !any {
		return nil
	}
	for i := range out {
		out[i] = math.Round(out[i]*1e6) / 1e6
	}
	return out
}

// riserNames are the profiles as checks and refusals name them.
var riserNames = map[string]string{RiserFoot: "foot chamfer", RiserBoth: "foot and upper chamfer", RiserSlope: "full slope"}

// checks are a profile's notes.
func (r *RiserReport) checks() []CheckItem {
	what := riserNames[r.Kind]
	if r.Size > 0 {
		what = fmt.Sprintf("%.3g mm %s", r.Size, what)
	}
	flats := CheckItem{ID: "riser-flats", Label: "Flats the profile takes", Evidence: Sampled, Status: StatusPass, Value: float64(len(r.Lost)),
		Detail: fmt.Sprintf("a %s on %.0f mm of steps leaves every flat at least %.3g mm across, the finest wall", what, r.Length, r.finest)}
	if n := len(r.Lost); n > 0 {
		flats.Status = StatusWarn
		flats.Detail = fmt.Sprintf("a %s on %.0f mm of steps leaves %d of the flats, %.3g mm² in all, thinner than %.3g mm, the finest wall", what, r.Length, n, r.LostArea, r.finest)
	}
	return []CheckItem{flats}
}

// newRisers gathers the steps between landings from the borders.
func newRisers(c *climbField, g *Grid, pts []complex128, segs []climbSeg) *risers {
	r := &risers{c: c, g: g, kind: c.riser, d: c.chamfer, at: map[int32][]int32{}}
	for _, s := range segs {
		if s.l == 0 || s.r == 0 || s.l == c.rim || s.r == c.rim {
			continue
		}
		e := stepEdge{a: pts[s.a], b: pts[s.b], p: s.a, q: s.b, lo: s.l, hi: s.r}
		if e.zlo, e.zhi = c.planes[e.lo].z0, c.planes[e.hi].z0; e.zlo > e.zhi {
			e.lo, e.hi, e.zlo, e.zhi = e.hi, e.lo, e.zhi, e.zlo
		}
		i := int32(len(r.edges))
		r.edges = append(r.edges, e)
		r.at[s.a], r.at[s.b] = append(r.at[s.a], i), append(r.at[s.b], i)
	}
	return r
}

// least is the least rise between two landings that meet, 0 with none.
func (r *risers) least() float64 {
	least := math.Inf(1)
	for _, e := range r.edges {
		least = math.Min(least, e.zhi-e.zlo)
	}
	if math.IsInf(least, 1) {
		return 0
	}
	return least
}

// RiserFit is a refusal of a profile's size, with the layers the least step
// that was drawn rises, from which the workshop offers those that fit.
type RiserFit struct {
	*FieldError
	Least int
}

func (e *RiserFit) Unwrap() error { return e.FieldError }

// fits refuses a size the least rise does not hold: a foot must leave some
// upright wall above it, and a foot and a cut some between them.
func (r *risers) fits(p Profile) error {
	least := r.least()
	if r.kind == RiserSlope || least == 0 {
		return nil
	}
	n, each := int(math.Round(least/p.LayerHeight)), 1
	what := "a foot"
	if r.kind == RiserBoth {
		each, what = 2, "a foot and an equal cut"
	}
	most := (n - 1) / each
	if d := int(math.Round(r.d / p.LayerHeight)); d <= most {
		return nil
	}
	msg := fmt.Sprintf("The least step here rises %s, %s mm", layersOf(n), plainNumber(least))
	if most < 1 {
		return &RiserFit{&FieldError{"climb.riser", msg + ", too little for " + what + " with upright wall left. Choose another profile, or fewer landings."}, n}
	}
	return &RiserFit{&FieldError{"climb.chamfer", fmt.Sprintf("%s: %s fits at most %s.", msg, what, layersOf(most))}, n}
}

func layersOf(n int) string {
	if n == 1 {
		return "1 layer"
	}
	return fmt.Sprintf("%d layers", n)
}

// runs joins edges that meet at a slight turn into one face: rising ones that
// leave the same landing, or, for a full slope, reach the same one, and
// falling ones from the same landing.
func (r *risers) runs() {
	join := func(key func(*stepEdge) int32, run func(*stepEdge) *int32) {
		root := make([]int32, len(r.edges))
		for i := range root {
			root[i] = int32(i)
		}
		find := func(i int32) int32 {
			for root[i] != i {
				root[i] = root[root[i]]
				i = root[i]
			}
			return i
		}
		for i := range r.edges {
			e := &r.edges[i]
			for _, p := range [2]int32{e.p, e.q} {
				for _, j := range r.at[p] {
					if f := &r.edges[j]; j > int32(i) && key(e) == key(f) && math.Abs(cmplx.Phase(e.leaving(p)/-f.leaving(p))) < riserTurn {
						root[find(j)] = find(int32(i))
					}
				}
			}
		}
		for i := range r.edges {
			*run(&r.edges[i]) = find(int32(i))
		}
	}
	rises := func(e *stepEdge) int32 { return e.lo }
	if r.kind == RiserSlope {
		rises = func(e *stepEdge) int32 { return e.hi }
	}
	join(rises, func(e *stepEdge) *int32 { return &e.rise })
	join(func(e *stepEdge) int32 { return e.hi }, func(e *stepEdge) *int32 { return &e.fall })
}

// leaving is the edge's direction away from its end at point p.
func (e *stepEdge) leaving(p int32) complex128 {
	if p == e.p {
		return e.b - e.a
	}
	return e.a - e.b
}

// clear says whether the straight way from x to y stays on the plan, to a
// grazing touch of its outline, or else where it first leaves.
func (r *risers) clear(x, y complex128) (bool, complex128) {
	const graze = 0.03
	g := r.g
	long := cmplx.Abs(y - x)
	for s := g.H / 2; s < long; {
		at := x + complex(s/long, 0)*(y-x)
		f := g.value(at)
		if f > graze {
			return false, at
		}
		s += math.Max(g.H/2, -0.8*f)
	}
	return true, 0
}

// nearest is the place on the step, or the corner, nearest x.
func (e *stepEdge) nearest(x complex128) complex128 {
	d := e.b - e.a
	l := dot(d, d)
	if l == 0 {
		return e.a
	}
	return e.a + complex(math.Max(0, math.Min(1, dot(x-e.a, d)/l)), 0)*d
}

// bend is an outline's corner a way to a step may turn at: the way behind it,
// and that way's worth, the less the better.
type bend struct {
	p, step    int32
	off, worth float64
}

// reach spreads each step over the nodes it may shape, from neighbor to
// neighbor in the plan while the straight way back to it is clear, and on from
// the outline's corners where it is not. A node keeps the steps within a
// margin of its best: anywhere in a cell beside it, the best is among its
// corners'.
func (r *risers) reach(pts []complex128, segs []climbSeg) {
	c, g := r.c, r.g
	n := g.NX
	margin := 3 * g.H
	top := func(k int32) float64 { return c.planes[c.lab[k]].z0 }
	corners := map[[2]int][]int32{} // the outline's, by millimeter
	room := func(x complex128) [2]int { return [2]int{int(math.Floor(real(x))), int(math.Floor(imag(x)))} }
	known := map[int32]bool{}
	for _, s := range segs {
		if (s.l == 0) == (s.r == 0) {
			continue
		}
		for _, p := range [2]int32{s.a, s.b} {
			if !known[p] {
				known[p] = true
				corners[room(pts[p])] = append(corners[room(pts[p])], p)
			}
		}
	}
	r.node = make([]int32, len(c.lab))
	r.lists = [][]int32{nil}
	seen := make([]int32, len(c.lab))
	stamp := int32(0)
	best := make([]float32, len(c.lab))
	mine := make([]int32, len(c.lab)) // the spread best is of
	spreads := int32(0)
	type held struct {
		k, step int32
		worth   float32
	}
	// Steps that compete, for one landing's points or for any: the least of
	// their distances less base is the best, as far as shapes says one does.
	spread := func(way int8, steps []int32, base func(e *stepEdge) float64, shapes func(k int32, worth float64) bool) {
		spreads++
		of := func(k int32) *float32 {
			if mine[k] != spreads {
				mine[k], best[k] = spreads, float32(math.Inf(1))
			}
			return &best[k]
		}
		least := map[int32]float64{} // the best way to each corner
		var bends []bend
		var all []held
		var queue []int32
		var turns []bend
		from := func(i int32) {
			e := r.edges[i] // a copy: corners join the list
			stamp++
			queue = queue[:0]
			take := func(k int32, seed bool) {
				if seen[k] == stamp || c.lab[k] == 0 || c.lab[k] == c.rim {
					return
				}
				seen[k] = stamp
				x := g.At(int(k)%n, int(k)/n)
				worth, was := e.far(x)-base(&e), of(k)
				if worth > float64(*was)+margin {
					return
				}
				if ok, left := r.clear(x, e.nearest(x)); !seed && !ok {
					// Round the corner that hides it, about where the way left.
					turns = turns[:0]
					at := room(left)
					for y := -1; y <= 1; y++ {
						for u := -1; u <= 1; u++ {
							for _, p := range corners[[2]int{at[0] + u, at[1] + y}] {
								behind := e.far(pts[p])
								turns = append(turns, bend{p, i, behind, behind + cmplx.Abs(x-pts[p])})
							}
						}
					}
					slices.SortFunc(turns, func(a, b bend) int { return cmp.Or(cmp.Compare(a.worth, b.worth), cmp.Compare(a.p, b.p)) })
					by := bend{p: -1}
					for _, t := range turns {
						if from, _ := r.clear(x, pts[t.p]); from {
							if on, _ := r.clear(pts[t.p], e.nearest(pts[t.p])); on {
								by = t
								break
							}
						}
					}
					if by.p >= 0 {
						by.worth = by.off - base(&e)
						if was, ok := least[by.p]; !ok || by.worth < was-1e-9 {
							least[by.p] = by.worth
							bends = append(bends, by)
						}
					}
					return
				}
				if shapes(k, worth) {
					*was = float32(math.Min(float64(*was), worth))
					queue = append(queue, k)
				}
				all = append(all, held{k, i, float32(worth)})
			}
			parts := int(cmplx.Abs(e.b-e.a)/(g.H/2)) + 1
			for s := range parts + 1 {
				i0, j0 := g.index(e.a + complex(float64(s)/float64(parts), 0)*(e.b-e.a))
				for _, o := range [4]int{0, 1, n, n + 1} {
					take(int32(j0*n+i0+o), true)
				}
			}
			for q := 0; q < len(queue); q++ {
				for _, o := range [4]int32{1, int32(n), -1, int32(-n)} {
					take(queue[q]+o, false)
				}
			}
		}
		for _, i := range steps {
			from(i)
		}
		for len(bends) > 0 {
			// The best first, so that few are followed twice.
			b := 0
			for i := range bends {
				if bends[i].worth < bends[b].worth {
					b = i
				}
			}
			by := bends[b]
			bends[b] = bends[len(bends)-1]
			bends = bends[:len(bends)-1]
			e := r.edges[by.step]
			if by.worth > least[by.p]+1e-9 {
				continue
			}
			e.a, e.b, e.p, e.q, e.off, e.way = pts[by.p], pts[by.p], -1, -1, by.off, way
			r.edges = append(r.edges, e)
			from(int32(len(r.edges) - 1))
		}
		for _, h := range all {
			if float64(h.worth) > float64(*of(h.k))+margin {
				continue
			}
			if r.node[h.k] == 0 {
				r.node[h.k] = int32(len(r.lists))
				r.lists = append(r.lists, nil)
			}
			l := &r.lists[r.node[h.k]]
			if !slices.Contains(*l, h.step) {
				*l = append(*l, h.step)
			}
		}
	}
	all := make([]int32, len(r.edges))
	for i := range all {
		all[i] = int32(i)
	}
	if r.kind == RiserSlope {
		spread(rises, all, func(e *stepEdge) float64 { return e.zhi }, func(k int32, worth float64) bool { return -worth > top(k)-margin })
		return
	}
	// One landing's steps at a time: a lower one's may lie nearer.
	each := func(way int8, landing func(e *stepEdge) int32, far float64) {
		by := map[int32][]int32{}
		for _, i := range all {
			l := landing(&r.edges[i])
			by[l] = append(by[l], i)
		}
		for _, l := range sortedKeys(by) {
			spread(way, by[l], func(*stepEdge) float64 { return 0 }, func(_ int32, d float64) bool { return d < far+margin })
		}
	}
	if r.kind == RiserFoot {
		each(rises, func(e *stepEdge) int32 { return e.lo }, r.d)
		return
	}
	// Over a cut a foot runs on below its landing's flat.
	each(rises, func(e *stepEdge) int32 { return e.lo }, 2*r.d)
	each(falls, func(e *stepEdge) int32 { return e.hi }, r.d)
}

// over is the surface's height at x, a point of landing l, the face that
// stands there, and the distance to the edge it runs from.
func (r *risers) over(l int32, x complex128) (z float64, face int32, from float64) {
	c := r.c
	top := c.planes[l].z0
	if l == c.rim {
		return top, riserLevel, 0
	}
	i, j := r.g.index(x)
	n := r.g.NX
	near, nearFace := math.Inf(1), riserLevel // a rising edge's distance, or a slope's height below nothing
	cut, cutFace := math.Inf(1), riserLevel
	better := func(v float64, f int32, best float64, was int32) bool {
		return v < best-1e-12 || v <= best+1e-12 && (was == riserLevel || f < was)
	}
	for _, o := range [4]int{0, 1, n, n + 1} {
		for _, k := range r.lists[r.node[j*n+i+o]] {
			e := &r.edges[k]
			d := e.far(x)
			if r.kind == RiserSlope {
				if v := d - e.zhi; e.zhi > top && better(v, e.rise, near, nearFace) {
					near, nearFace, from = v, e.rise, d
				}
				continue
			}
			if e.lo == l && e.way != falls && better(d, e.rise, near, nearFace) {
				near, nearFace = d, e.rise
			}
			if e.hi == l && e.way != rises && better(d, e.fall, cut, cutFace) {
				cut, cutFace = d, e.fall
			}
		}
	}
	const same = climbSame
	if r.kind == RiserSlope {
		if z = -near; z > top+same {
			if from < same {
				z = math.Round(z*1e9) / 1e9
			}
			return z, 2 * nearFace, from
		}
		return top, riserLevel, 0
	}
	z, face = top, riserLevel
	if r.kind == RiserBoth && cut < r.d-same {
		z, face, from = top-r.d+cut, 2*cutFace+1, cut
	}
	if foot := top + r.d - near; foot > z+same {
		z, face, from = foot, 2*nearFace, near
	}
	return z, face, from
}

// surface is the height of the top at any point of the footprint.
func (c *climbField) surface(x complex128) float64 {
	l, z := c.winner(x)
	if c.risers != nil {
		z, _, _ = c.risers.over(l, x)
	}
	return z
}

// height is the surface's at a corner x of landing l: its flat's exactly where
// a face runs out on it, or falls short by less than a border's corners may be
// apart.
func (r *risers) height(l int32, x complex128) float64 {
	z, _, _ := r.over(l, x)
	if top := r.c.planes[l].z0; math.Abs(z-top) < 2*riserAlong {
		return top
	}
	return z
}

// breaks are the places along a border from p to q, as shares of it, where
// the surface of landing l turns from one face to another, and as many more as
// keep it within half of riserFlat of straight between them.
func (r *risers) breaks(l int32, p, q complex128) []float64 {
	long := cmplx.Abs(q - p)
	if l == 0 || l == r.c.rim || long < 2*riserAlong {
		return nil
	}
	type mark struct {
		t, z float64
		face int32
		kept bool
	}
	at := func(t float64) mark {
		z, f, _ := r.over(l, p+complex(t, 0)*(q-p))
		return mark{t: t, z: z, face: f}
	}
	step := math.Max(0.05, r.g.H/2)
	if r.kind != RiserSlope {
		step = math.Min(step, r.d/2)
	}
	n := int(math.Ceil(long / step))
	marks := []mark{at(0)}
	for i := 1; i <= n; i++ {
		next := at(float64(i) / float64(n))
		// Every change of face on the way, each found from the last.
		for last := marks[len(marks)-1]; last.face != next.face && (next.t-last.t)*long > riserAlong; {
			lo, hi := last, next
			for range climbHalvings {
				if mid := at((lo.t + hi.t) / 2); mid.face == last.face {
					lo = mid
				} else {
					hi = mid
				}
			}
			hi.kept = true
			marks = append(marks, hi)
			last = hi
		}
		marks = append(marks, next)
	}
	marks[0].kept, marks[len(marks)-1].kept = true, true
	var bend func(i, j int)
	bend = func(i, j int) {
		worst, at := riserFlat/2, -1
		for k := i + 1; k < j; k++ {
			a, b := marks[i], marks[j]
			if e := math.Abs(marks[k].z - a.z - (b.z-a.z)*(marks[k].t-a.t)/(b.t-a.t)); e > worst {
				worst, at = e, k
			}
		}
		if at >= 0 {
			marks[at].kept = true
			bend(i, at)
			bend(at, j)
		}
	}
	for i, j := 0, 1; j < len(marks); j++ {
		if marks[j].kept {
			bend(i, j)
			i = j
		}
	}
	var out []float64
	for _, m := range marks[1 : len(marks)-1] {
		if m.kept {
			out = append(out, m.t)
		}
	}
	return out
}

// split cuts every border where either side's surface turns.
func (r *risers) split(pts []complex128, segs []climbSeg) ([]complex128, []climbSeg) {
	out := make([]climbSeg, 0, len(segs))
	for _, s := range segs {
		p, q := pts[s.a], pts[s.b]
		ts := []float64{0, 1}
		add := func(more []float64) {
			least := riserAlong / math.Max(cmplx.Abs(q-p), riserAlong)
			for _, t := range more {
				i, _ := slices.BinarySearch(ts, t)
				if i > 0 && i < len(ts) && t-ts[i-1] > least && ts[i]-t > least {
					ts = slices.Insert(ts, i, t)
				}
			}
		}
		add(r.breaks(s.l, p, q))
		add(r.breaks(s.r, p, q))
		last := s.a
		for _, t := range ts[1 : len(ts)-1] {
			pts = append(pts, p+complex(t, 0)*(q-p))
			x := int32(len(pts) - 1)
			out = append(out, climbSeg{last, x, s.l, s.r})
			last = x
		}
		out = append(out, climbSeg{last, s.b, s.l, s.r})
	}
	return pts, out
}

// riserEnd is where a face ends, straight out from its edge, and whether
// it ends on its landing's flat.
type riserEnd struct {
	x     complex128
	l     int32
	level bool
	ok    bool
}

// landingAt is the landing at x, 0 off the plan.
func (r *risers) landingAt(x complex128) int32 {
	i, j := r.g.index(x)
	k, n := j*r.g.NX+i, r.g.NX
	return r.c.box(r.g, [4]int{k, k + 1, k + n + 1, k + n}).label(x)
}

// ray follows the surface from v, on a step's edge or a corner off from it, in
// the unit direction to, for as long as the way to the nearest step runs back
// along it, and says where that ends. Falling, it follows a cut's face.
func (r *risers) ray(v, to complex128, off float64, falling bool) riserEnd {
	at := func(s float64) (l int32, face int32, own bool) {
		x := v + complex(s, 0)*to
		if l = r.landingAt(x); l == 0 || l == r.c.rim {
			return 0, riserLevel, false
		}
		_, face, from := r.over(l, x)
		return l, face, face != riserLevel && (face&1 == 1) == falling && math.Abs(from-off-s) < 1e-7*(1+s)
	}
	step := r.g.H / 2
	if r.kind != RiserSlope {
		step = math.Min(step, r.d/4)
	}
	s := math.Min(riserApart/4, step/8)
	l, _, own := at(s)
	if !own {
		return riserEnd{}
	}
	for {
		next := s + step
		l2, _, own := at(next)
		if own {
			s, l = next, l2
			continue
		}
		lo, hi := s, next
		for range climbHalvings {
			mid := (lo + hi) / 2
			if m, _, own := at(mid); own {
				lo, l = mid, m
			} else {
				hi = mid
			}
		}
		here, face, _ := at(hi)
		return riserEnd{x: v + complex(lo, 0)*to, l: l, level: here == l && face == riserLevel, ok: true}
	}
}

// ends are the corners the faces need inside each landing: where each ends,
// straight out from its edges and fanned about their ends, and the pairs of
// them that lie along one side of a face.
func (r *risers) ends() (corners map[int32][]complex128, sides map[int32][][2]complex128) {
	corners, sides = map[int32][]complex128{}, map[int32][][2]complex128{}
	put := func(e riserEnd) {
		if e.ok {
			corners[e.l] = append(corners[e.l], e.x)
		}
	}
	far := r.d
	if r.kind == RiserSlope {
		far = 0
		for _, e := range r.edges {
			far = math.Max(far, e.zhi-e.zlo)
		}
	}
	// A fan's corners stay within half of riserFlat of its cone.
	turn := math.Min(math.Pi/12, 2*math.Acos(math.Max(0, 1-riserFlat/2/math.Max(far, riserFlat))))
	ways := []bool{false}
	if r.kind == RiserBoth {
		ways = append(ways, true)
	}
	for i := range r.edges {
		e := &r.edges[i]
		if e.way != eitherWay {
			continue
		}
		d := e.b - e.a
		long := cmplx.Abs(d)
		// The lower landing lies to one side.
		down := complex(-imag(d), real(d)) / complex(long, 0)
		mid := (e.a + e.b) / 2
		if r.landingAt(mid+down*complex(math.Min(riserApart/2, r.g.H/8), 0)) == e.hi {
			down = -down
		}
		n := max(1, int(math.Ceil(long/1)))
		for _, falling := range ways {
			to := down
			if falling {
				to = -down
			}
			var last riserEnd
			for k := range n + 1 {
				// Just inside the edge's ends, so that the ray has one
				// nearest place there.
				t := float64(k) / float64(n)
				now := r.ray(e.a+complex(t, 0)*d, to, 0, falling)
				put(now)
				if last.ok && now.ok && last.l == now.l && last.level && now.level {
					sides[now.l] = append(sides[now.l], [2]complex128{last.x, now.x})
				}
				last = now
			}
		}
	}
	fan := func(v complex128, off float64, falling bool) {
		n := int(math.Ceil(2 * math.Pi / turn))
		ends := make([]riserEnd, n)
		for k := range ends {
			ends[k] = r.ray(v, cmplx.Rect(1, 2*math.Pi*float64(k)/float64(n)), off, falling)
			put(ends[k])
		}
		for k, now := range ends {
			if last := ends[(k+n-1)%n]; last.ok && now.ok && last.l == now.l && last.level && now.level {
				sides[now.l] = append(sides[now.l], [2]complex128{last.x, now.x})
			}
		}
	}
	for _, p := range sortedKeys(r.at) {
		es := r.at[p]
		e := &r.edges[es[0]]
		if len(es) == 2 {
			// A slight turn needs no fan.
			if f := &r.edges[es[1]]; e.lo == f.lo && e.hi == f.hi && math.Abs(cmplx.Phase(e.leaving(p)/-f.leaving(p))) < riserTurn/4 {
				continue
			}
		}
		v := e.a
		if e.p != p {
			v = e.b
		}
		for _, falling := range ways {
			fan(v, 0, falling)
		}
	}
	for _, e := range r.edges {
		if e.way != eitherWay {
			fan(e.a, e.off, e.way == falls)
		}
	}
	return corners, sides
}

func sortedKeys[V any](m map[int32]V) []int32 {
	out := make([]int32, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

// apart is how near a face's corners may stand.
func (r *risers) apart() float64 {
	if r.kind == RiserSlope {
		return riserApart
	}
	return math.Min(riserApart, r.d/8)
}

// fill triangulates a piece of landing l with its faces' corners and sides,
// then adds corners wherever a triangle still strays from the surface. It
// returns the triangles and the points it added.
func (r *risers) fill(pts []complex128, p Polygon, l int32, corners []complex128, sides [][2]complex128) ([]complex128, [][3]int32, error) {
	tris, err := Triangulate(pts, p)
	if err != nil || l == r.c.rim {
		return pts, tris, err
	}
	box := loopBox(pts, p.Outer)
	within := func(x complex128) bool {
		return real(x) >= real(box.lo) && real(x) <= real(box.hi) && imag(x) >= imag(box.lo) && imag(x) <= imag(box.hi)
	}
	var mine []complex128
	for _, x := range corners {
		if within(x) {
			mine = append(mine, x)
		}
	}
	m := newPatch(pts, tris, r.apart())
	for _, x := range mine {
		m.add(x)
	}
	for _, s := range sides {
		if !within(s[0]) || !within(s[1]) {
			continue
		}
		if a, b := m.add(s[0]), m.add(s[1]); a >= 0 && b >= 0 && a != b {
			m.hold(a, b)
		}
	}
	height := func(x complex128) (float64, int32) { z, f, _ := r.over(l, x); return z, f }
	type known struct {
		z    float64
		face int32
	}
	corner := map[int32]known{}
	of := func(v int32) known {
		k, ok := corner[v]
		if !ok {
			k.z, k.face = height(m.pts[v])
			corner[v] = k
		}
		return k
	}
	sound := map[[3]int32]bool{} // triangles already looked over
	for range riserPasses {
		var more []complex128
		for _, t := range m.tris {
			if sound[t] {
				continue
			}
			sound[t] = true
			var k [3]known
			for i, v := range t {
				k[i] = of(v)
			}
			a, b, c := m.pts[t[0]], m.pts[t[1]], m.pts[t[2]]
			worst, at := riserFlat, complex128(0)
			try := func(x complex128, z float64) {
				if h, _ := height(x); math.Abs(h-z) > worst {
					worst, at = math.Abs(h-z), x
				}
			}
			try((a+b+c)/3, (k[0].z+k[1].z+k[2].z)/3)
			for i := range 3 {
				j := (i + 1) % 3
				p, q := m.pts[t[i]], m.pts[t[j]]
				for _, u := range [3]float64{0.25, 0.5, 0.75} {
					x, z := p+complex(u, 0)*(q-p), k[i].z+u*(k[j].z-k[i].z)
					h, f := height(x)
					if math.Abs(h-z) <= worst {
						continue
					}
					// Where the side leaves its first face, if it does.
					worst, at = math.Abs(h-z), x
					if from, _ := height(p + complex(1e-6, 0)*(q-p)); f != k[i].face && !math.IsNaN(from) {
						_, f0 := height(p + complex(1e-6, 0)*(q-p))
						lo, hi := 1e-6, u
						if f0 != f {
							for range climbHalvings {
								mid := (lo + hi) / 2
								if _, g := height(p + complex(mid, 0)*(q-p)); g == f0 {
									lo = mid
								} else {
									hi = mid
								}
							}
							at = p + complex(hi, 0)*(q-p)
						}
					}
				}
			}
			if worst > riserFlat {
				more = append(more, at)
			}
		}
		if len(more) == 0 {
			break
		}
		for _, x := range more {
			m.add(x)
		}
	}
	return m.pts, m.tris, nil
}
