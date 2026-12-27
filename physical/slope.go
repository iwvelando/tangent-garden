package physical

import (
	"math"
	"math/cmplx"
	"runtime"
)

// Slope is how a two-level relief's sides lean so that none faces down
// more steeply than a slicer prints without support (docs/mathematics.md,
// Sloped relief). The plan keeps its outline at the relief's top; the
// foot of each side facing down as the solid stands reaches out from it,
// adding material: a raised line widens into the gap beside it, and a
// groove narrows toward its floor. The shell beneath is never thinner.
//
// The solid is planar until it is placed, so its frame says where it
// stands: Frame gives, at planar point p, the unit normal n of the surface
// the relief stands on and the unit image t on it of a planar direction
// d; Up is the print's up in that same space. A bowl's frame is its design
// sphere's (Sphere.Frame), a flat plaque's the plane's (FlatFrame).
//
//   - Limit is the steepest overhang allowed, in radians from vertical.
//   - Raised: the plan is the material (lines); otherwise the plan is cut
//     (grooves) and the rest is material.
//   - Rise is the relief's height, which every side spans.
//   - Gap is the least width the slope leaves beside it, in the gap or
//     the groove's floor, as the field measures it.
//   - Least is the inset every side takes, so that the two outlines never
//     touch; Most the greatest.
//   - Clamp, when positive, is a radius, as the field measures it, that
//     the foot never passes: within a plaque's edge, or on it exactly
//     where the plan's own edge lies there. Each level of the slope is
//     bounded by the radius moved from ClampFrom (at the top) to Clamp
//     (at the foot) by its share of the way down.
type Slope struct {
	Limit     float64
	Up        vec3
	Raised    bool
	Rise      float64
	Gap       float64
	Least     float64
	Most      float64
	Clamp     float64
	ClampFrom float64
	Frame     func(p, d complex128) (n, t vec3)
	// Rises, when set, is the height a side at p facing d spans, where lines
	// stand at different heights (#780), Rise being the greatest. A side's run
	// then ends at slopeMost times its own.
	Rises func(p, d complex128) float64
}

// spans is the height a side spans, and the greatest inset it may take.
func (sl *Slope) spans(p, d complex128) (rise, most float64) {
	if sl.Rises == nil {
		return sl.Rise, sl.Most
	}
	rise = sl.Rises(p, d)
	return rise, math.Min(sl.Most, slopeMost*rise)
}

// slopeRun is the least run k ≥ 0, per unit of rise, that a side must
// lean back so that its outward normal (m + k·n)/√(1 + k²) faces down by
// no more than the limit, where a = m·up and b = n·up are the up
// components of the upright side's outward normal m and the surface's
// normal n, and s the sine of the limit. With k = tan β the condition is
// a·cos β + b·sin β ≥ −s, a cosine of amplitude c = |(a, b)| about the
// angle γ of (a, b): it holds on the arc within acos(−s/c) of γ, and the
// least β is that arc's start. ok is false when the arc starts at or past
// a right angle: the surface itself faces down past the limit there, and
// no lean suffices.
func slopeRun(a, b, s float64) (k float64, ok bool) {
	if a >= -s {
		return 0, true
	}
	c := math.Hypot(a, b)
	beta := math.Mod(math.Atan2(b, a)-math.Acos(-s/c)+4*math.Pi, 2*math.Pi)
	if beta >= math.Pi/2 {
		return 0, false
	}
	return math.Tan(beta), true
}

// Frame is the design sphere's frame for a planar point p and direction
// d: the sphere's outward normal at p's image, and d's image there, the
// map's derivative along d made a unit vector (the map is conformal, so
// directions keep their angles).
func (s Sphere) Frame(p, d complex128) (n, t vec3) {
	u := p / complex(2*s.R, 0)
	q := real(u)*real(u) + imag(u)*imag(u)
	ud := real(u)*real(d) + imag(u)*imag(d)
	t = vec3{2*real(d)*(1+q) - 4*real(u)*ud, 2*imag(d)*(1+q) - 4*imag(u)*ud, -4 * ud}
	return s.Unit(p), t.mul(1 / t.norm())
}

// FlatFrame is a flat plaque's frame: the plane's normal is z, and a
// direction is itself.
func FlatFrame(_, d complex128) (n, t vec3) {
	return vec3{0, 0, 1}, vec3{real(d), imag(d), 0}.mul(1 / cmplx.Abs(d))
}

// Feet are a slope's plan on the field's grid, for the top's outline (the
// grid's own contours): each side's inset and the caps that keep the void
// open. Write Φ = σF for the field as the material sees it (σ = 1 raised,
// −1 recessed): negative in the material, the distance to it in the void.
// The material at a share t of the way down the relief, from 0 at its top
// to 1 at its foot, is where
//
//	Φ_t(x) = max(min(Φ(x) − t·Least, min_q |x − q| − t·δ_q), Φ(x) − t·c(x)) < 0:
//
// the material widened by t·Least everywhere and by a disk of radius t·δ_q
// about each vertex q of the top's outline whose side needs a slope, but
// by no more than t·c(x) where a cap c holds the void open (rarely: see
// SlopeFoot). δ_q is the run the side's outward normal needs (slopeRun)
// times the rise, taken where its foot lies, where the surface beneath
// tilts most; at most Most; at most what leaves Gap and a grid step of the
// void ahead of it, along that normal, less the inset the side across
// needs; and smooth along its loop (smoothInsets). Disks, rather than
// offsets along each normal, round the foot where sides meet or turn, so
// that a corner is covered from both its sides.
type Feet struct {
	g     *Grid
	sl    Slope
	sigma float64
	// Every vertex of the top's outline, loop by loop: loops index sides.
	sides []footSide
	loops [][]int
	cap   []float32
	// The void's cells at the top, labeled, and each one's inscribed
	// radius.
	cells []int32
	r     []float64
}

type footSide struct {
	q, n        complex128
	need, inset float64
	most        float64 // the greatest inset its height allows
	// s is the arc length along its loop, in finished millimeters.
	s float64
}

// slopeEase is the most a side's inset may change, in millimeters per
// millimeter along its loop, so that the foot's outline stays smooth: a
// side with room does not bulge past its neighbors, and one held back
// leads its neighbors down gradually.
const slopeEase = 0.5

// slopeRounds is how many times the slope's insets are held back side by
// side, where the foot would narrow a gap or close one, before a cap of
// the field itself does it.
const slopeRounds = 3

// SlopeFoot plans the slope for the top's outline (Feet) and returns the
// field of the plan at its foot (Feet.Field at 1), and what the slope
// achieves there. Where the foot would leave a cell of the void without a
// disk of the minimum gap, or close a gap or groove (which would fill it
// level with the top), the sides facing it are held back to the band
// within r − Gap/2 − a step of its sides (r its inscribed radius), smoothed
// along their loops again, and the foot painted again, for slopeRounds
// rounds; whatever then remains is capped in the field itself.
func (g *Grid) SlopeFoot(top *Contours, sl Slope) ([]float64, SlopeStats) {
	f := &Feet{g: g, sl: sl, sigma: 1}
	if !sl.Raised {
		f.sigma = -1
	}
	sigma := f.sigma
	sinL := math.Sin(sl.Limit)
	// need is the inset a side at q facing nq needs, taken where its foot
	// lies: infinite where no lean suffices.
	need := func(q, nq complex128) float64 {
		k, want := g.factor(q), 0.0
		rise, most := sl.spans(q, nq)
		for range 3 {
			nrm, tan := sl.Frame(q+nq*complex(math.Min(want, most)/k, 0), nq)
			run, ok := slopeRun(tan.dot(sl.Up), nrm.dot(sl.Up), sinL)
			want = math.Inf(1)
			if ok {
				want = run * rise
			}
		}
		return want
	}
	across := func(q, nq complex128) float64 { _, most := sl.spans(q, nq); return math.Min(need(q, nq), most) }
	for _, l := range top.Loops {
		var loop []int
		s := 0.0
		for i, v := range l {
			q := top.Points[v]
			if i > 0 {
				s += cmplx.Abs(q-top.Points[l[i-1]]) * g.factor(q)
			}
			prev, next := top.Points[l[(i+len(l)-1)%len(l)]], top.Points[l[(i+1)%len(l)]]
			sd := footSide{q: q, s: s}
			// The plan lies on each loop's left; the material's outward
			// normal is to the right raised, to the left recessed.
			out := func(d complex128) complex128 {
				o := complex(imag(d), -real(d)) / complex(cmplx.Abs(d), 0)
				if !sl.Raised {
					o = -o
				}
				return o
			}
			if d := next - prev; d != 0 && next != q && q != prev {
				sd.n = out(d)
				// A corner's own normal can face down more steeply than
				// either side meeting there, and its disk would stand out
				// past both their feet: it needs what its sides need, the
				// less of the two.
				sd.need = math.Min(need(q, out(q-prev)), need(q, out(next-q)))
			}
			if sd.need > sl.Least {
				_, sd.most = sl.spans(q, sd.n)
				sd.inset = math.Min(sd.need, sd.most)
				// The room ahead, along the normal to the material across,
				// less the inset the side there needs.
				k := g.factor(q)
				if m := g.march(q+sd.n*complex(g.H/4, 0), sd.n, sigma, sl.Most+sl.Gap+g.H); m.hit {
					sd.inset = math.Min(sd.inset, m.dist+g.H/4*k-sl.Gap-g.H-math.Max(sl.Least, across(m.at, -sd.n)))
				}
			}
			sd.inset = math.Max(sd.inset, 0)
			loop = append(loop, len(f.sides))
			f.sides = append(f.sides, sd)
		}
		f.loops = append(f.loops, loop)
	}
	// The void's cells at the top, and the cell each side faces.
	lab, count := label(g, func(k int) bool { return sigma*g.F[k] > 0 }, func(k int) float64 { return g.F[k] }, sigma < 0)
	f.cells, f.r = lab, make([]float64, count+1)
	for k, l := range lab {
		if l != 0 {
			f.r[l] = math.Max(f.r[l], sigma*g.F[k])
		}
	}
	facing := make([]int32, len(f.sides))
	for i, sd := range f.sides {
		facing[i] = -1
		if sd.inset > sl.Least {
			if a, b := g.index(sd.q + sd.n*complex(g.H, 0)); a >= 0 && b >= 0 && a < g.NX && b < g.NY {
				facing[i] = lab[b*g.NX+a]
			}
			// A cell already narrower than the gap has none to give.
			if l := facing[i]; l > 0 && f.narrowAtTop(l) {
				f.sides[i].inset = 0
			}
		}
	}
	// The sides by place, to find those beside a closing gap.
	type cell struct{ i, j int }
	bucket := 4 * g.H
	near := map[cell][]int{}
	for i, sd := range f.sides {
		if sd.inset > sl.Least {
			c := cell{int(math.Floor(real(sd.q) / bucket)), int(math.Floor(imag(sd.q) / bucket))}
			near[c] = append(near[c], i)
		}
	}
	n := g.NX * g.NY
	f.cap = make([]float32, n)
	for k := range f.cap {
		f.cap[k] = float32(math.Inf(1))
	}
	foot := make([]float64, n)
	for round := 0; ; round++ {
		f.smoothInsets()
		f.paint(1, foot)
		narrow := f.narrowCells(foot)
		closed := f.closures(foot)
		if len(narrow) == 0 && len(closed) == 0 {
			break
		}
		if round == slopeRounds {
			// What the sides could not keep, the field's caps do.
			for k, l := range lab {
				if band, ok := narrow[l]; ok && l != 0 {
					f.cap[k] = min(f.cap[k], float32(band))
				}
			}
			for _, c := range closed {
				c.each(g, func(q int) { f.cap[q] = min(f.cap[q], float32(c.band)) })
			}
			break
		}
		for i := range f.sides {
			if band, ok := narrow[facing[i]]; ok && facing[i] > 0 {
				f.sides[i].inset = math.Min(f.sides[i].inset, band)
			}
		}
		for _, c := range closed {
			reach := c.r + 2*g.H
			pr := reach/g.factor(c.x) + bucket
			i0, j0 := int(math.Floor((real(c.x)-pr)/bucket)), int(math.Floor((imag(c.x)-pr)/bucket))
			i1, j1 := int(math.Floor((real(c.x)+pr)/bucket)), int(math.Floor((imag(c.x)+pr)/bucket))
			for bj := j0; bj <= j1; bj++ {
				for bi := i0; bi <= i1; bi++ {
					for _, i := range near[cell{bi, bj}] {
						if cmplx.Abs(f.sides[i].q-c.x)*g.factor(c.x) <= reach {
							f.sides[i].inset = math.Min(f.sides[i].inset, c.band)
						}
					}
				}
			}
		}
	}
	foot = nil
	runtime.GC()
	// What the slope achieved: each side's foot along its normal, as built,
	// and the gaps its foot leaves.
	built := *g
	built.F = f.Field(1, nil)
	var st SlopeStats
	holds := f.holds(func(k int) bool { return f.sigma*built.F[k] > 0 })
	for l := 1; l < len(f.r); l++ {
		// A cell is judged when the top's own check passes it.
		if f.r[l] < f.sl.Gap/2 || f.r[l] >= g.Cap-g.H {
			continue
		}
		st.Cells++
		// The distance to the nearest node of material is at least the
		// distance to the material itself, so a cell short of the gap by
		// it is narrowed for certain.
		if holds[l] < f.sl.Gap/2 {
			st.Narrowed++
		}
	}
	for _, sd := range f.sides {
		// The plaque's own edge, where the plan runs out to it, is a bowl's lip:
		// it rests on the bed.
		if sd.need <= sl.Least || sl.Clamp > 0 && sl.Clamp == sl.ClampFrom && g.radial(sd.q) > sl.Clamp-g.H/2 {
			continue
		}
		st.Sides++
		st.Greatest = math.Max(st.Greatest, sd.inset)
		got, step := 0.0, g.H/4
		for s := step; got < math.Min(sd.need, sd.most); s += step {
			y := sd.q + sd.n*complex(s, 0)
			if f.sigma*built.value(y) >= 0 {
				break
			}
			got = s * g.factor(y)
		}
		if got < sd.need-math.Max(slopeShort, 0.1*math.Min(sd.need, sd.most)) {
			rise, _ := sl.spans(sd.q, sd.n)
			st.Limited, st.Spans = append(st.Limited, sd.q), append(st.Spans, rise)
		}
	}
	return built.F, st
}

// smoothInsets eases each loop's insets: no inset exceeds another's by
// more than slopeEase times the arc between them, around the loop. Only
// lowering insets, it never lets a side pass what its room allows.
func (f *Feet) smoothInsets() {
	for _, loop := range f.loops {
		m := len(loop)
		if m < 2 {
			continue
		}
		total := f.sides[loop[m-1]].s + cmplx.Abs(f.sides[loop[m-1]].q-f.sides[loop[0]].q)*f.g.factor(f.sides[loop[0]].q)
		arc := func(a, b int) float64 { // from loop position a to the next, b
			d := f.sides[loop[b]].s - f.sides[loop[a]].s
			if d < 0 {
				d += total
			}
			return d
		}
		// Twice around each way reaches every side from every other.
		for range 2 {
			for k := range m {
				a, b := loop[k], loop[(k+1)%m]
				f.sides[b].inset = math.Min(f.sides[b].inset, f.sides[a].inset+slopeEase*arc(k, (k+1)%m))
			}
			for k := m - 1; k >= 0; k-- {
				a, b := loop[(k+1)%m], loop[k]
				f.sides[b].inset = math.Min(f.sides[b].inset, f.sides[a].inset+slopeEase*arc(k, (k+1)%m))
			}
		}
	}
}

// paint fills out with Φ_t before the caps: min(Φ − t·Least, the disks).
func (f *Feet) paint(t float64, out []float64) []float64 {
	g, sl := f.g, f.sl
	for k := range out {
		out[k] = f.sigma*g.F[k] - t*sl.Least
	}
	for _, sd := range f.sides {
		if sd.inset <= sl.Least {
			continue
		}
		r := t * sd.inset
		pr := r/g.factor(sd.q) + g.H
		i0, j0 := g.index(sd.q - complex(pr, pr))
		i1, j1 := g.index(sd.q + complex(pr, pr))
		for j := max(j0, 0); j <= min(j1+1, g.NY-1); j++ {
			for i := max(i0, 0); i <= min(i1+1, g.NX-1); i++ {
				x := g.At(i, j)
				c := cmplx.Abs(x-sd.q)*g.factor((x+sd.q)/2) - r
				if k := j*g.NX + i; c < out[k] {
					out[k] = c
				}
			}
		}
	}
	return out
}

// Field is the field whose negative region is the plan at the share t of
// the way down the relief, in the grid's own sign (the plan negative),
// snapped as Sample snaps; above, the field of the level above it, which
// it lies strictly within, or nil. Its specks are filled as the top's are
// (Clean). With a clamp, Φ_t is at least the radius less the clamp moved
// out from ClampFrom by t, so the plaque's edge bounds every level.
func (f *Feet) Field(t float64, above []float64) []float64 {
	g, sl := f.g, f.sl
	out := f.paint(t, make([]float64, g.NX*g.NY))
	for k := range out {
		if c := float64(f.cap[k]); !math.IsInf(c, 1) {
			out[k] = math.Max(out[k], f.sigma*g.F[k]-t*c)
		}
		out[k] *= f.sigma
	}
	speck := *g
	speck.F = out
	speck.Clean()
	clamp := sl.ClampFrom + t*(sl.Clamp-sl.ClampFrom)
	for j := range g.NY {
		for i := range g.NX {
			k := j*g.NX + i
			// Within the top, and within the level above, strictly.
			v := f.sigma * out[k]
			v = math.Min(v, f.sigma*g.F[k]-t*sl.Least)
			if above != nil {
				v = math.Min(v, f.sigma*above[k]-g.H*snap)
			}
			v *= f.sigma
			if sl.Clamp > 0 {
				v = math.Max(v, g.radial(g.At(i, j))-clamp)
			}
			if math.Abs(v) < snap*g.H {
				v = math.Copysign(snap*g.H, v)
				if v == 0 {
					v = snap * g.H
				}
			}
			out[k] = v
		}
	}
	return out
}

// SlopeStats is what a slope did: how many of the top's outline vertices
// had a side needing it, the greatest inset given, and the vertices whose
// foot, as built, falls short of the inset needed (by slopeShort or a
// tenth, whichever is more): where a gap, the greatest run or the
// plaque's edge left no room, so the side still overhangs. Cells counts
// the void's cells at the top that hold a disk of the gap, and Narrowed
// those whose void at the foot no longer does, for certain.
type SlopeStats struct {
	Sides    int
	Greatest float64
	Limited  []complex128
	Spans    []float64 // the height each of those spans
	Cells    int
	Narrowed int
}

// slopeShort is how far, in millimeters, a foot may fall short of its
// inset before its side counts as limited: the contour's own sampling.
const slopeShort = 0.1

// closure is a place where the feet meet across a gap or groove: a disk of
// the void at the top, about x of radius r, whose foot holds no void, and
// the band its sides must keep within to reopen its core.
type closure struct {
	x       complex128
	i, j    int
	r, band float64
}

// each visits the grid's nodes within the closure's disk.
func (c closure) each(g *Grid, visit func(k int)) {
	reach := int(math.Ceil(c.r / g.factor(c.x) / g.H))
	for dj := -reach; dj <= reach; dj++ {
		for di := -reach; di <= reach; di++ {
			a, b := c.i+di, c.j+dj
			if a < 0 || b < 0 || a >= g.NX || b >= g.NY || di*di+dj*dj > reach*reach {
				continue
			}
			visit(b*g.NX + a)
		}
	}
}

// closures finds where the feet close the void, foot holding Φ_1 before
// the caps. A node of the void more than a step from its sides, where the
// field's gradient falls well short of its length, lies midway between
// sides, at the center of a disk of radius r = Φ in the void. Where the
// foot's void misses that whole disk, the feet have closed the gap or
// groove there; a gap whose foot lies to one side, still within the disk,
// is open. Each closure's band is r − Gap/2 − a step (at least Least).
func (f *Feet) closures(foot []float64) []closure {
	g, sigma := f.g, f.sigma
	var out []closure
	covered := make([]bool, g.NX*g.NY)
	for j := 1; j < g.NY-1; j++ {
		for i := 1; i < g.NX-1; i++ {
			k := j*g.NX + i
			r := sigma * g.F[k]
			if covered[k] || r <= g.H || r >= g.Cap-g.H || foot[k] > 0 {
				continue
			}
			x := g.At(i, j)
			gx := (g.F[k+1] - g.F[k-1]) / (2 * g.H)
			gy := (g.F[k+g.NX] - g.F[k-g.NX]) / (2 * g.H)
			if math.Hypot(gx, gy) >= 0.5*g.factor(x) {
				continue
			}
			c := closure{x: x, i: i, j: j, r: r, band: math.Max(f.sl.Least, r-f.sl.Gap/2-g.H)}
			open := false
			c.each(g, func(q int) { open = open || foot[q] > 0 })
			if open {
				continue
			}
			c.each(g, func(q int) { covered[q] = true })
			out = append(out, c)
		}
	}
	return out
}

// narrowAtTop says whether a cell of the void is narrower than the gap
// already at the top, by the top's own sampled measure and its allowance.
func (f *Feet) narrowAtTop(l int32) bool {
	return f.r[l]+f.g.H/math.Sqrt2 < f.sl.Gap/2
}

// narrowCells are the cells of the void, by label, wide enough at the top,
// whose void at the foot
// (foot holding Φ_1) no longer holds a disk of the gap's diameter, by the
// exact distance from its nodes to the foot's material less a step's
// allowance, each with the band its sides must keep within: r − Gap/2 − a
// step (at least Least), r its inscribed radius, so that every node at
// least that far from its sides, a core holding the disk, stays void.
func (f *Feet) narrowCells(foot []float64) map[int32]float64 {
	g, gap := f.g, f.sl.Gap
	holds := f.holds(func(k int) bool { return foot[k] > 0 })
	out := map[int32]float64{}
	for l := 1; l < len(f.r); l++ {
		if !f.narrowAtTop(int32(l)) && holds[l]-g.H/math.Sqrt2 < gap/2 {
			out[int32(l)] = math.Max(f.sl.Least, f.r[l]-gap/2-g.H)
		}
	}
	return out
}

// holds is, for each cell, the radius of the largest disk its void at
// the foot holds (void says which nodes are void there): the greatest
// exact distance, in finished millimeters, from a node of the cell's void
// to the nearest node of the foot's material.
func (f *Feet) holds(void func(k int) bool) []float64 {
	g := f.g
	n := g.NX * g.NY
	seed := make([]float32, n)
	for k := range n {
		seed[k] = float32(math.Inf(1))
		if !void(k) {
			seed[k] = 0
		}
	}
	d2 := distanceTransform32(seed, g.NX, g.NY)
	holds := make([]float64, len(f.r))
	for k, l := range f.cells {
		if l != 0 && void(k) {
			holds[l] = math.Max(holds[l], math.Sqrt(float64(d2[k]))*g.H*g.factor(g.At(k%g.NX, k/g.NX)))
		}
	}
	return holds
}

// ahead is what lies ahead of a point along a direction out of the
// material: whether the material was met again, where, and how far away
// as the field measures it.
type ahead struct {
	hit  bool
	at   complex128
	dist float64
}

// march walks from x along dir in half steps, as far as limit finished
// millimeters, until it meets the material again: Φ falling to zero
// after it has been positive. The field's cap, or the grid's edge, ends
// the walk unmet.
func (g *Grid) march(x, dir complex128, sigma, limit float64) ahead {
	step := g.H / 2
	prev, dist := sigma*g.value(x), 0.0
	for s := step; dist <= limit; s += step {
		y := x + dir*complex(s, 0)
		v := sigma * g.value(y)
		if v >= g.Cap-g.H/2 {
			return ahead{}
		}
		d := step * g.factor(y)
		if prev > 0 && v <= 0 {
			t := prev / (prev - v)
			return ahead{hit: true, at: y - dir*complex(step*(1-t), 0), dist: dist + d*t}
		}
		dist += d
		prev = v
	}
	return ahead{}
}

// factor is the finished length of a planar millimeter at x.
func (g *Grid) factor(x complex128) float64 {
	if g.Sphere == nil {
		return 1
	}
	return g.Sphere.Factor(x)
}

// value is the field at x, interpolated bilinearly; off the grid, the cap.
func (g *Grid) value(x complex128) float64 {
	fx, fy := (real(x)-g.X0)/g.H, (imag(x)-g.Y0)/g.H
	i, j := int(math.Floor(fx)), int(math.Floor(fy))
	if i < 0 || j < 0 || i >= g.NX-1 || j >= g.NY-1 {
		return g.Cap
	}
	s, t := fx-float64(i), fy-float64(j)
	k := j*g.NX + i
	return (1-t)*((1-s)*g.F[k]+s*g.F[k+1]) + t*((1-s)*g.F[k+g.NX]+s*g.F[k+g.NX+1])
}

// distanceTransform32 is distanceTransform in single precision, for a
// slope's measures of a bowl's large grid: squared distances in node
// steps stay exact to 2²⁴, past any grid's diagonal.
func distanceTransform32(f []float32, nx, ny int) []float32 {
	out := f
	m := max(nx, ny)
	col, res := make([]float32, m), make([]float32, m)
	v, z := make([]int, m), make([]float32, m+1)
	inf := float32(math.Inf(1))
	pass := func(n int) {
		first := -1
		for q := range n {
			if col[q] != inf {
				first = q
				break
			}
		}
		if first < 0 {
			for q := range n {
				res[q] = inf
			}
			return
		}
		k := 0
		v[0] = first
		z[0], z[1] = float32(math.Inf(-1)), inf
		at := func(q int) float32 { return col[q] + float32(q*q) }
		for q := first + 1; q < n; q++ {
			if col[q] == inf {
				continue
			}
			s := (at(q) - at(v[k])) / float32(2*q-2*v[k])
			for s <= z[k] {
				k--
				s = (at(q) - at(v[k])) / float32(2*q-2*v[k])
			}
			k++
			v[k] = q
			z[k] = s
			z[k+1] = inf
		}
		k = 0
		for q := range n {
			for z[k+1] < float32(q) {
				k++
			}
			d := float32(q - v[k])
			res[q] = d*d + col[v[k]]
		}
	}
	tmp := make([]float32, len(f))
	for i := range nx {
		for j := range ny {
			col[j] = f[j*nx+i]
		}
		pass(ny)
		for j := range ny {
			tmp[j*nx+i] = res[j]
		}
	}
	for j := range ny {
		copy(col[:nx], tmp[j*nx:(j+1)*nx])
		pass(nx)
		copy(out[j*nx:(j+1)*nx], res[:nx])
	}
	return out
}
