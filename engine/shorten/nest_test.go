package shorten

import (
	"encoding/json"
	"errors"
	"math"
	"math/big"
	"math/rand/v2"
	"testing"

	"tangentgarden/engine"
)

// flowerTerms is a flower's own loop as Fourier terms: r(φ)e^{iφ} is a finite
// Fourier series, so the arclength solver can evolve the same seed with none
// of the radial graph's discretization.
func flowerTerms(b Bloom) []engine.Term {
	c := map[int]complex128{1: complex(b.Radius, 0)}
	add := func(f int, amp, phase float64) {
		if amp != 0 {
			sn, cs := math.Sincos(phase)
			c[1+f] += complex(b.Radius*amp/2*cs, b.Radius*amp/2*sn)
			c[1-f] += complex(b.Radius*amp/2*cs, -b.Radius*amp/2*sn)
		}
	}
	add(b.Petals, b.Depth, 0)
	add(b.Ruffles, b.Ruffle, b.Phase)
	return terms(c)
}

// exactRelation is the oracle: the relation of two polygons decided with
// rational arithmetic on the vertices as returned, every edge against every
// edge, sharing nothing with Nest. Floating point only skips pairs whose
// boxes are apart.
func exactRelation(earlier, later Contour) string {
	type pt struct{ x, y *big.Rat }
	conv := func(c Contour) []pt {
		p := make([]pt, len(c.X))
		for i := range p {
			p[i] = pt{new(big.Rat).SetFloat64(c.X[i]), new(big.Rat).SetFloat64(c.Y[i])}
		}
		return p
	}
	P, Q := conv(earlier), conv(later)
	orient := func(a, b, c pt) int {
		l := new(big.Rat).Mul(new(big.Rat).Sub(b.x, a.x), new(big.Rat).Sub(c.y, a.y))
		r := new(big.Rat).Mul(new(big.Rat).Sub(b.y, a.y), new(big.Rat).Sub(c.x, a.x))
		return l.Cmp(r)
	}
	between := func(a, b, c pt) bool { // c, on the line ab, lies in its box
		lo, hi := a.x, b.x
		if lo.Cmp(hi) > 0 {
			lo, hi = hi, lo
		}
		lo2, hi2 := a.y, b.y
		if lo2.Cmp(hi2) > 0 {
			lo2, hi2 = hi2, lo2
		}
		return lo.Cmp(c.x) <= 0 && c.x.Cmp(hi) <= 0 && lo2.Cmp(c.y) <= 0 && c.y.Cmp(hi2) <= 0
	}
	n, m := len(P), len(Q)
	for i := range n {
		i2 := (i + 1) % n
		x0, x1 := min(earlier.X[i], earlier.X[i2]), max(earlier.X[i], earlier.X[i2])
		y0, y1 := min(earlier.Y[i], earlier.Y[i2]), max(earlier.Y[i], earlier.Y[i2])
		for j := range m {
			j2 := (j + 1) % m
			if max(later.X[j], later.X[j2]) < x0 || min(later.X[j], later.X[j2]) > x1 ||
				max(later.Y[j], later.Y[j2]) < y0 || min(later.Y[j], later.Y[j2]) > y1 {
				continue
			}
			a, b, c, d := P[i], P[i2], Q[j], Q[j2]
			o1, o2, o3, o4 := orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
			if o1*o2 < 0 && o3*o4 < 0 ||
				o1 == 0 && between(a, b, c) || o2 == 0 && between(a, b, d) ||
				o3 == 0 && between(c, d, a) || o4 == 0 && between(c, d, b) {
				return NestCross
			}
		}
	}
	// Disjoint: the winding number of the earlier polygon about one vertex.
	v, wind := Q[0], 0
	for i := range n {
		a, b := P[i], P[(i+1)%n]
		if a.y.Cmp(v.y) <= 0 {
			if b.y.Cmp(v.y) > 0 && orient(a, b, v) > 0 {
				wind++
			}
		} else if b.y.Cmp(v.y) <= 0 && orient(a, b, v) < 0 {
			wind--
		}
	}
	if wind != 0 {
		return NestInside
	}
	return NestOutside
}

func ring(cx, cy, r float64, n int) Contour {
	c := Contour{X: make([]float64, n), Y: make([]float64, n)}
	for i := range n {
		sn, cs := math.Sincos(2 * math.Pi * float64(i) / float64(n))
		c.X[i], c.Y[i] = cx+r*cs, cy+r*sn
	}
	return c
}

func TestNestDecidesBySeparationNotByVerticesOrArea(t *testing.T) {
	square := Contour{X: []float64{-2, 2, 2, -2}, Y: []float64{-2, -2, 2, 2}}
	notched := Contour{X: []float64{-2, 2, 2, 0, -2}, Y: []float64{-2, -2, 2, -0.5, 2}}
	small := Contour{X: []float64{-1, 1, 1, -1}, Y: []float64{-1.5, -1.5, 0, 0}}
	touching := Contour{X: []float64{-1, 2, 0}, Y: []float64{-1, 0, 1}} // one vertex on the square's side
	for _, c := range []struct {
		name           string
		earlier, later Contour
		need           float64
		want           string
		gap            float64
	}{
		{"inside", square, small, 0.1, NestInside, 0.5},
		{"a gap no wider than the need", square, small, 0.5, NestClose, 0.5},
		{"the other way around", small, square, 0, NestOutside, 0.5},
		{"apart", square, ring(9, 0, 1, 64), 0, NestOutside, 6},
		{"a notch's tip between vertices that are all inside", notched, small, 0, NestCross, 0},
		{"a tangency", square, touching, 0, NestCross, 0},
		{"an outline against itself", small, small, 0, NestCross, 0},
	} {
		got := Nest(c.earlier, c.later, c.need)
		if got.Relation != c.want || math.Abs(got.Gap-c.gap) > 1e-12 {
			t.Errorf("%s: %s with gap %g, want %s with %g", c.name, got.Relation, got.Gap, c.want, c.gap)
		}
	}
	for i := range small.X {
		if !insidePolygon(notched.X, notched.Y, small.X[i], small.Y[i]) {
			t.Fatal("the notched case needs every vertex of the later outline inside")
		}
	}
}

// Random stars of every overlap, against rational arithmetic.
func TestNestAgreesWithExactArithmetic(t *testing.T) {
	rnd := rand.New(rand.NewPCG(782, 1))
	star := func(size float64) Contour {
		n := 5 + rnd.IntN(40)
		c := Contour{X: make([]float64, n), Y: make([]float64, n)}
		x, y := rnd.NormFloat64()*0.3, rnd.NormFloat64()*0.3
		for i := range n {
			r := size * (0.4 + rnd.Float64())
			sn, cs := math.Sincos(2 * math.Pi * (float64(i) + 0.8*rnd.Float64()) / float64(n))
			c.X[i], c.Y[i] = x+r*cs, y+r*sn
		}
		return c
	}
	seen := map[string]int{}
	for range 1500 {
		a, b := star(1), star(math.Exp(rnd.NormFloat64()))
		want := exactRelation(a, b)
		seen[want]++
		if got := Nest(a, b, 0).Relation; got != want {
			t.Fatalf("%s, exactly %s", got, want)
		}
	}
	if seen[NestInside] < 50 || seen[NestCross] < 50 || seen[NestOutside] < 50 {
		t.Fatalf("the sample holds too few of a kind: %v", seen)
	}
}

func trace(t *testing.T, q FrameRequest, shares ...float64) *Trace {
	t.Helper()
	tr, err := tracer(t, q).Trace(shares)
	if err != nil {
		t.Fatal(err)
	}
	return tr
}

// tracer follows each loop once for all the tests that read it.
func tracer(t *testing.T, q FrameRequest) *Tracer {
	t.Helper()
	key, err := json.Marshal(q)
	if err != nil {
		t.Fatal(err)
	}
	if x := followed[string(key)]; x != nil {
		return x
	}
	x, err := NewTracer(q, nil)
	if err != nil {
		t.Fatal(err)
	}
	followed[string(key)] = x
	return x
}

var followed = map[string]*Tracer{}

func bloomRequest(petals int, depth float64) FrameRequest {
	return FrameRequest{Bloom: &BloomRequest{Seed: Bloom{Radius: 1, Petals: petals, Depth: depth}, Nodes: 512, Tau: 0.0025, Horizon: 0.999}}
}

func pointRequest(p []engine.Vec) FrameRequest {
	return FrameRequest{Loop: &LoopRequest{Loop: Loop{Points: p}, Horizon: 0.999}}
}

// thickC is a wide C, outer radius 1 and inner 0.6, open half a radian either
// side of +x: it draws back around its hollow and ends inside it.
func thickC() []engine.Vec {
	var out []engine.Vec
	for _, r := range []float64{1, 0.6} {
		for i := range 60 {
			a := 0.5 + (2*math.Pi-1)*float64(i)/59
			if r < 1 {
				a = 2*math.Pi - a
			}
			sn, cs := math.Sincos(a)
			out = append(out, engine.Vec{X: r * cs, Y: r * sn})
		}
	}
	return out
}

// Every solver's circle keeps R² = R₀² − 2t within the uncertainty it states,
// and loses 2π of area per unit of physical time.
func TestTracedCirclesKeepTheirLawsWithinTheirUncertainty(t *testing.T) {
	circle := make([]engine.Vec, 1024)
	for i := range circle {
		sn, cs := math.Sincos(2 * math.Pi * float64(i) / 1024)
		circle[i] = engine.Vec{X: 3 + 2*cs, Y: 2*sn - 1}
	}
	shares := []float64{0, 0.01, 0.3, 0.6, 0.9, 0.99}
	for _, c := range []struct {
		name   string
		q      FrameRequest
		r0     float64
		cx, cy float64
	}{
		{"radial", bloomRequest(0, 0), 1, 0, 0},
		{"support", FrameRequest{Convex: &Request{Seed: Seed{Radius: 1}, Nodes: 256, Tau: 0.005, Horizon: 0.999}}, 1, 0, 0},
		{"arclength", FrameRequest{Loop: &LoopRequest{Loop: Loop{Terms: circleTerms(2, 3-1i)}, Horizon: 0.999}}, 2, 3, -1},
		{"polygon", pointRequest(circle), 2, 3, -1},
	} {
		tr := trace(t, c.q, shares...)
		if !tr.Nested {
			t.Errorf("%s: a circle's outlines nest", c.name)
		}
		for i, o := range tr.Outlines {
			// A drawn circle is its own polygon, a little smaller than r0's.
			R := math.Sqrt(tr.Area0/math.Pi - 2*o.T)
			if want := shares[i] * tr.Extinction; o.T != want {
				t.Errorf("%s: outline %d is at %g, asked for %g", c.name, i, o.T, want)
			}
			for k := range o.X {
				if d := math.Abs(math.Hypot(o.X[k]-c.cx, o.Y[k]-c.cy) - R); d > tr.Errors[i]+2e-5*c.r0 {
					t.Fatalf("%s at %.2f: a vertex is %g from the circle, past the uncertainty %g", c.name, shares[i], d, tr.Errors[i])
				}
			}
			if lost := tr.Area0 - o.Area; math.Abs(lost-2*math.Pi*o.T) > 2e-4*tr.Area0 {
				t.Errorf("%s at %.2f: lost %g of area, want %g", c.name, shares[i], lost, 2*math.Pi*o.T)
			}
		}
	}
}

// The witnesses of #782. Every outline encloses less than the one before.
func TestTracedOutlinesNestOnlyWhereTheyDo(t *testing.T) {
	for _, c := range []struct {
		name   string
		q      FrameRequest
		shares []float64
		steps  []string
	}{
		{"a flower crosses its near future", bloomRequest(5, 0.3), []float64{0, 0.001, 0.05, 0.3, 0.5}, []string{NestCross, NestCross, NestCross, NestInside}},
		{"kept to times that nest", bloomRequest(5, 0.3), []float64{0, 0.56, 0.8}, []string{NestInside, NestInside}},
		{"from where it only moves inward", bloomRequest(5, 0.3), []float64{0.17, 0.2, 0.3, 0.9}, []string{NestInside, NestInside, NestInside}},
		{"tangent at its notches, to within the uncertainty", bloomRequest(5, 0.3), []float64{0, 0.53105}, []string{NestClose}},
		{"the example leaf", pointRequest(exampleLeaf), []float64{0, 0.2, 0.5, 0.9}, []string{NestCross, NestInside, NestInside}},
		{"a C that ends outside itself", pointRequest(thickC()), []float64{0, 0.3, 0.5, 0.8, 0.99}, []string{NestCross, NestCross, NestCross, NestInside}},
		{"the same, end against seed", pointRequest(thickC()), []float64{0, 0.99}, []string{NestOutside}},
		{"a dented seed holds a much later outline", bloomRequest(3, 0.5), []float64{0, 0.8}, []string{NestInside}},
		{"a cleft leaf that ends in its own cleft", pointRequest(ginkgo), []float64{0, 0.99}, []string{NestCross}},
	} {
		tr := trace(t, c.q, c.shares...)
		all := true
		for i, s := range tr.Steps {
			a, b := tr.Outlines[i], tr.Outlines[i+1]
			if !(b.Area < a.Area) {
				t.Errorf("%s: area did not fall", c.name)
			}
			if s.Relation != c.steps[i] {
				t.Errorf("%s: step %d is %s (gap %g, need %g), want %s", c.name, i, s.Relation, s.Gap, tr.Errors[i]+tr.Errors[i+1], c.steps[i])
			}
			exact := exactRelation(a, b)
			if s.Relation == NestInside && exact != NestInside || s.Relation == NestCross && exact == NestInside {
				t.Errorf("%s: step %d is %s, exactly %s", c.name, i, s.Relation, exact)
			}
			all = all && s.Relation == NestInside
		}
		if tr.Nested != all {
			t.Errorf("%s: nested %v", c.name, tr.Nested)
		}
	}
}

func milestones(t *testing.T, q FrameRequest, share, gap float64) (Milestones, error) {
	t.Helper()
	return tracer(t, q).Milestones(share, gap)
}

func TestMilestones(t *testing.T) {
	m, err := milestones(t, bloomRequest(5, 0.3), 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	// The notches lie at 0.7: a round loop fits them at R² = 0.49.
	if round := 1 - 0.49/1.045; math.Abs(m.After-round) > 2e-3 {
		t.Errorf("first inside the seed at %g, want about %g", m.After, round)
	}
	if m.Inward < 0.16 || m.Inward > 0.175 {
		t.Errorf("only inward from %g", m.Inward)
	}
	if m, err = milestones(t, pointRequest(ginkgo), 0, 0); err != nil || m.After != 0 {
		t.Errorf("the cleft leaf's outlines never lie inside it: %v, %v", m, err)
	}
	if m, err = milestones(t, bloomRequest(0, 0), 0.2, 0); err != nil || m.Inward != 0 || m.After < 0.2 || m.After > 0.21 {
		t.Errorf("a circle: %+v, %v", m, err)
	}
}

func TestTraceTimesRefusesByField(t *testing.T) {
	for _, c := range []struct {
		shares []float64
		field  string
	}{{nil, "times"}, {[]float64{0.1, 0.1}, "times.1"}, {[]float64{-0.1}, "times.0"}, {[]float64{0, 0.9999}, "times.1"}, {[]float64{math.NaN()}, "times.0"}} {
		_, err := tracer(t, bloomRequest(5, 0.3)).Trace(c.shares)
		var fe *engine.FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%v: %v, want field %s", c.shares, err, c.field)
		}
	}
}

// A polygon's edges cut inside the curve its vertices lie on, and the stated
// uncertainty covers that even at the first time, where nothing is evolved.
func TestUncertaintyCoversTheSeedsSag(t *testing.T) {
	tr := trace(t, bloomRequest(5, 0.3), 0)
	o := tr.Outlines[0]
	worst := 0.0
	for i := range o.X {
		j := (i + 1) % len(o.X)
		x, y := (o.X[i]+o.X[j])/2, (o.Y[i]+o.Y[j])/2
		// The radial distance is at least the distance; the tangent's lean off
		// the ray takes it down to the distance.
		a := math.Atan2(y, x)
		r, dr := 1+0.3*math.Cos(5*a), -1.5*math.Sin(5*a)
		worst = max(worst, math.Abs(math.Hypot(x, y)-r)*r/math.Hypot(r, dr))
	}
	if !(worst > 1e-5) || worst > tr.Errors[0] || tr.Errors[0] > 5*worst {
		t.Errorf("edges stray %g from the flower, and the uncertainty says %g", worst, tr.Errors[0])
	}
}

// Every outline lies as close to the flow as it says, by solves many times finer.
// Steps alone would miss what a coarse grid adds up over time, and about a sharp
// notch the polygon solver is first order in its nodes, so that a finer solve is
// itself off by as much as it differs from the next.
func TestOutlinesStayWithinTheirUncertainty(t *testing.T) {
	saved := limits
	t.Cleanup(func() { limits = saved })
	for _, c := range []struct {
		name  string
		q     FrameRequest
		share float64
	}{
		{"flower", bloomRequest(5, 0.3), 0.05}, {"deep flower", bloomRequest(5, 0.45), 0.7}, {"trefoil", bloomRequest(3, 0.5), 0.2},
		{"convex", FrameRequest{Convex: &Request{Seed: Seed{Radius: 1, Mode: 3, Epsilon: 1.0 / 16}, Nodes: 256, Tau: 0.005, Horizon: 0.999}}, 0.3},
		{"drawn leaf", pointRequest(exampleLeaf), 0.05}, {"cleft leaf", pointRequest(ginkgo), 0.1},
	} {
		tr := trace(t, c.q, c.share)
		horizon := c.share + 0.01
		limits.Attempts, limits.NodeUpdates = 1<<30, 1<<40
		var fine *solved
		var err error
		switch {
		case c.q.Bloom != nil:
			b := *c.q.Bloom
			b.Nodes, b.Tau, b.Horizon = 4096, b.Tau/4, horizon
			fine, err = solvedBy(solveBloom(b))
		case c.q.Convex != nil:
			b := *c.q.Convex
			b.Nodes, b.Tau, b.Horizon = 2048, b.Tau/4, horizon
			fine, err = solvedBy(solveConvex(b))
		default:
			fine, err = solvedBy(SolveLoop(LoopRequest{Loop: c.q.Loop.Loop, Solver: "bgn", Nodes: 7900, Tau: bgnTau / 2, Horizon: horizon, print: true}))
		}
		limits = saved
		if err != nil {
			t.Fatal(err)
		}
		r, err := timed(fine.film, fine.head, []float64{c.share * tr.Extinction})
		if err != nil {
			t.Fatal(err)
		}
		d := outlineDistance(tr.Outlines[0], r.Contours[0])
		if !(d > 0) || d > 0.8*tr.Errors[0] {
			t.Errorf("%s: the outline lies %g off, and the uncertainty says %g", c.name, d, tr.Errors[0])
		}
		t.Logf("%s: %.2f of the uncertainty, %.2g", c.name, d/tr.Errors[0], tr.Errors[0])
	}
}

// A loop says how its following goes: each solve in turn, with less left to go,
// and one alone where the solver needs no other.
func TestFollowingALoopIsTold(t *testing.T) {
	for _, c := range []struct {
		name string
		q    FrameRequest
		want int
	}{{"flower", bloomRequest(5, 0.3), 3}, {"drawn", pointRequest(exampleLeaf), 3}, {"fitted", FrameRequest{Loop: &LoopRequest{Loop: Loop{Terms: circleTerms(1, 0)}, Horizon: 0.999}}, 1}} {
		var told []Progress
		if _, err := NewTracer(c.q, func(p Progress) { told = append(told, p) }); err != nil {
			t.Fatal(err)
		}
		if len(told) != c.want {
			t.Fatalf("%s: %+v", c.name, told)
		}
		for i, p := range told {
			if p.Step != i+1 || p.Of != c.want || (p.Left > 0) != (i > 0) || i > 1 && !(p.Left < told[i-1].Left) {
				t.Errorf("%s: %+v", c.name, told)
			}
		}
	}
}

// ginkgo is a drawn leaf with a cleft two thirds of its height deep: the
// cleft's end is concave, so it climbs outward as the leaf shrinks.
var ginkgo = []engine.Vec{
	{X: 0, Y: -0.42}, {X: 0.09, Y: -0.38}, {X: 0.13, Y: -0.28}, {X: 0.13, Y: 0.3}, {X: 0.16, Y: 0.85}, {X: 0.28, Y: 1.3}, {X: 0.65, Y: 1.5},
	{X: 1.15, Y: 1.3}, {X: 1.6, Y: 0.85}, {X: 1.85, Y: 0.3}, {X: 1.7, Y: -0.1}, {X: 1.2, Y: -0.25},
	{X: 0.75, Y: -0.55}, {X: 0.35, Y: -1}, {X: 0.1, Y: -1.55}, {X: -0.15, Y: -1.5}, {X: -0.45, Y: -0.95},
	{X: -0.8, Y: -0.5}, {X: -1.2, Y: -0.2}, {X: -1.65, Y: -0.1}, {X: -1.8, Y: 0.25}, {X: -1.6, Y: 0.8},
	{X: -1.2, Y: 1.25}, {X: -0.7, Y: 1.5}, {X: -0.3, Y: 1.35}, {X: -0.17, Y: 0.9}, {X: -0.13, Y: 0.3}, {X: -0.13, Y: -0.28}, {X: -0.09, Y: -0.38},
}
