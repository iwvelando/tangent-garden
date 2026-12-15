package oloid

import (
	"math"
	"testing"
)

// circleLow is the closed-form lowest point of a posed circle: center c,
// unit normal n, radius 1. It reads only the pose, never a ruling.
func circleLow(c, n Vec) (float64, Vec) {
	// The lowest direction in the circle's plane is −z projected onto it.
	d := Vec{n[0] * n[2], n[1] * n[2], -1 + n[2]*n[2]}
	l := math.Sqrt(dot(d, d))
	if l < 1e-15 {
		return c[2], c
	}
	p := add(c, scale(d, 1/l))
	return p[2], p
}

// posedCircles returns each circle's posed center and normal.
func posedCircles(p Pose) (c1, n1, c2, n2 Vec) {
	return p.Apply(Center1), p.Turn(Normal1), p.Apply(Center2), p.Turn(Normal2)
}

// testPhis spans the cycle, its seams and points just beside them.
func testPhis() []float64 {
	var out []float64
	for i := 0; i <= 400; i++ {
		out = append(out, 4*float64(i)/400)
	}
	for k := 0.0; k <= 4; k++ {
		for _, e := range []float64{1e-9, 1e-6, 1e-3} {
			out = append(out, k-e, k+e)
		}
	}
	return out
}

func TestRulingsAreSupportingSegmentsOfConstantLength(t *testing.T) {
	for _, phi := range testPhis() {
		r := RulingAt(phi)
		if l := norm(sub(r.P2, r.P1)); math.Abs(l-math.Sqrt(3)) > 1e-13 {
			t.Fatalf("φ=%v: ruling length %v, want √3", phi, l)
		}
		h := dot(r.Normal, r.P1)
		if d := math.Abs(dot(r.Normal, r.P2) - h); d > 1e-13 {
			t.Fatalf("φ=%v: ends off one plane by %v", phi, d)
		}
		// The closed-form support function of the two circles: the plane
		// is a supporting plane of the whole body, touching both circles.
		if s := Support(r.Normal); math.Abs(s-h) > 1e-13 {
			t.Fatalf("φ=%v: plane offset %v, support %v", phi, h, s)
		}
		if math.Abs(norm(r.Normal)-1) > 1e-14 {
			t.Fatalf("φ=%v: normal not unit", phi)
		}
	}
}

func TestPoseRestsBothCirclesOnTheFloor(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	worst := 0.0
	for _, phi := range append(testPhis(), -2.7, 5.3, 9.99) {
		p := roll.PoseAt(phi)
		c1, n1, c2, n2 := posedCircles(p)
		z1, low1 := circleLow(c1, n1)
		z2, low2 := circleLow(c2, n2)
		worst = math.Max(worst, math.Max(math.Abs(z1), math.Abs(z2)))
		// The lowest points are the contact segment's ends, as posed.
		r := RulingAt(phi)
		e1, e2 := p.Apply(r.P1), p.Apply(r.P2)
		if d := math.Max(norm(sub(e1, low1)), norm(sub(e2, low2))); d > 2e-6 {
			// Near a seam a circle is tangent to the floor along the
			// ruling, so its lowest point is ill-conditioned; the height
			// test above still holds there.
			if math.Abs(phi-math.Round(phi)) > 1e-3 {
				t.Fatalf("φ=%v: contact ends %v from the circles' lowest points", phi, d)
			}
		}
		if math.Abs(e1[2]) > 1e-12 || math.Abs(e2[2]) > 1e-12 {
			t.Fatalf("φ=%v: contact ends at heights %v, %v", phi, e1[2], e2[2])
		}
	}
	if worst > 1e-12 {
		t.Fatalf("a circle's lowest point is %v off the floor", worst)
	}
}

// slip measures the velocity of the material points at both ends of the
// contact from the pose alone, by second-order differences that stay on
// one sheet: φ's rate jumps at a seam, so a seam is measured from each
// side (side −1 or +1; 0 for a central difference).
func slip(roll *Roll, phi, h float64, side int) (float64, float64) {
	r := RulingAt(phi)
	at := func(d float64, x Vec) Vec { return roll.PoseAt(phi + d).Apply(x) }
	v := func(x Vec) Vec {
		switch side {
		case 0:
			return scale(sub(at(h, x), at(-h, x)), 1/(2*h))
		default:
			s := float64(side)
			// (−3f(0) + 4f(sh) − f(2sh)) / (2sh)
			return scale(add(add(scale(at(0, x), -3), scale(at(s*h, x), 4)), scale(at(2*s*h, x), -1)), 1/(2*s*h))
		}
	}
	return norm(v(r.P1)), norm(v(r.P2))
}

func TestContactEndsDoNotSlip(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	// A rigid point's speed is O(1) per unit φ; at the contact it must
	// vanish to the finite difference's O(h²).
	for _, phi := range testPhis() {
		// Within 0.03 of a seam the stencil stays on φ's own sheet; at a
		// seam, both sheets' one-sided velocities must vanish.
		near := phi - math.Round(phi)
		sides := []int{0}
		switch {
		case near == 0:
			sides = []int{-1, 1}
		case near > 0 && near < 0.03:
			sides = []int{1}
		case near < 0 && near > -0.03:
			sides = []int{-1}
		}
		for _, side := range sides {
			var prev float64
			for i, h := range []float64{1e-2, 5e-3, 2.5e-3} {
				s1, s2 := slip(roll, phi, h, side)
				s := math.Max(s1, s2)
				if s > 40*h*h {
					t.Fatalf("φ=%v side %d h=%v: slip %v", phi, side, h, s)
				}
				if i > 0 && s > 1e-9 && s > 0.3*prev {
					t.Fatalf("φ=%v side %d: slip %v does not shrink as h² (was %v)", phi, side, s, prev)
				}
				prev = s
			}
		}
	}
	// Rolling, not standing still: away from contact, points move.
	p := RulingAt(0.5)
	far := add(p.P1, scale(p.Normal, -1))
	a, b := roll.PoseAt(0.5-1e-3), roll.PoseAt(0.5+1e-3)
	if v := norm(sub(b.Apply(far), a.Apply(far))) / 2e-3; v < 0.1 {
		t.Fatalf("a point off the floor moves only %v", v)
	}
}

func TestOrientationClosesAndTheCycleTravels(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	a, b := roll.PoseAt(0), roll.PoseAt(4)
	for i := range 9 {
		if math.Abs(a.R[i]-b.R[i]) > 1e-13 {
			t.Fatalf("orientation after a cycle differs: %v vs %v", a.R, b.R)
		}
	}
	shift := sub(b.T, a.T)
	if math.Abs(shift[1]) > 1e-13 || math.Abs(shift[2]) > 1e-13 || shift[0] <= 0 {
		t.Fatalf("a cycle moves the body by %v, want along +x", shift)
	}
	if math.Abs(shift[0]-roll.Travel) > 1e-13 {
		t.Fatalf("travel %v, reported %v", shift[0], roll.Travel)
	}
	// Periodic with translation: pose(φ + 4) is pose(φ) moved by Travel.
	for _, phi := range []float64{0.3, 1.7, 3.2} {
		p, q := roll.PoseAt(phi), roll.PoseAt(phi+4)
		if d := norm(sub(sub(q.T, p.T), Vec{roll.Travel, 0, 0})); d > 1e-12 {
			t.Fatalf("φ=%v: cycle shift off by %v", phi, d)
		}
	}
	// Refinement converges to the same travel.
	coarse := NewRoll(2).Travel
	if d := math.Abs(coarse - roll.Travel); d > 1e-6 {
		t.Fatalf("2 panels give %v, %d give %v", coarse, DefaultPanels, roll.Travel)
	}
}

// trace is the floor polyline of a contact end over [from, to].
func trace(roll *Roll, from, to float64, n int, end func(Ruling) Vec) float64 {
	total := 0.0
	var prev Vec
	for i := 0; i <= n; i++ {
		phi := from + (to-from)*float64(i)/float64(n)
		x := roll.PoseAt(phi).Apply(end(RulingAt(phi)))
		if i > 0 {
			total += norm(sub(x, prev))
		}
		prev = x
	}
	return total
}

func TestFloorTracesHaveTheRolledArcLengths(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	// Without slip, the floor trace of each contact end is as long as the
	// arc it rolled over: each circle's 240° arc, there and back.
	want := 2 * (4 * math.Pi / 3)
	for _, e := range []struct {
		name string
		end  func(Ruling) Vec
	}{{"C1", func(r Ruling) Vec { return r.P1 }}, {"C2", func(r Ruling) Vec { return r.P2 }}} {
		var errs []float64
		for _, n := range []int{400, 1600, 6400} {
			errs = append(errs, math.Abs(trace(roll, 0, 4, n, e.end)-want))
		}
		if errs[2] > 1e-5 || errs[2] > errs[0]/8 {
			t.Fatalf("%s trace length errors %v, want convergence to %v", e.name, errs, want)
		}
	}
}

func TestStripAreaIsTheSurfaceArea(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	// The strip the contact segments sweep in one cycle, measured on the
	// floor from posed contact segments only: area 4π (the oloid's surface
	// area equals its circles' sphere).
	area := func(n int) float64 {
		a := 0.0
		var q1, q2 Vec
		for i := 0; i <= n; i++ {
			phi := 4 * float64(i) / float64(n)
			r, p := RulingAt(phi), roll.PoseAt(phi)
			e1, e2 := p.Apply(r.P1), p.Apply(r.P2)
			if i > 0 {
				a += quadArea(q1, q2, e2, e1)
			}
			q1, q2 = e1, e2
		}
		return a
	}
	e1, e2 := math.Abs(area(1000)-4*math.Pi), math.Abs(area(4000)-4*math.Pi)
	if e2 > 2e-5 || e2 > e1/8 {
		t.Fatalf("strip area errors %v, %v from 4π", e1, e2)
	}
	f := roll.Strip()
	if math.Abs(f.Area-4*math.Pi) > 1e-10 {
		t.Fatalf("reported strip area %v", f.Area)
	}
	// Sheet by sheet, so that a term whose integral vanishes over a whole
	// cycle (the turning) still counts.
	for k, a := range f.Sheets {
		if math.Abs(a-math.Pi) > 1e-11 {
			t.Fatalf("sheet %d's strip area %v, want π", k, a)
		}
	}
}

// quadArea is the area of a planar quadrilateral a, b, c, d by its
// diagonals, for points in the floor.
func quadArea(a, b, c, d Vec) float64 {
	p, q := sub(c, a), sub(d, b)
	return math.Abs(p[0]*q[1]-p[1]*q[0]) / 2
}

func TestDevelopedEdgeFollowsItsGeodesicCurvature(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	// Develop C1 separately: a planar curve turning at C1's geodesic
	// curvature on the sheet, κg = (dT/ds)·(n̂ × T), read from the body
	// alone. Seen from above, the floor's outward normal points down, so
	// the developed tangent turns clockwise at κg.
	from, to := 0.5, 1.5
	r := RulingAt(from)
	p := roll.PoseAt(from)
	x := p.Apply(r.P1)
	dir := p.Turn(r.T1)
	ang := math.Atan2(dir[1], dir[0])
	n := 20000
	h := (to - from) / float64(n)
	for i := range n {
		ri := RulingAt(from + (float64(i)+0.5)*h)
		// Moving forward along C1 (t increases on this stretch); on a unit
		// circle dT/ds points to the center.
		kg := dot(sub(Center1, ri.P1), cross(ri.Normal, ri.T1))
		ds := ri.DT * h
		ang -= kg * ds / 2
		x = add(x, Vec{math.Cos(ang) * ds, math.Sin(ang) * ds, 0})
		ang -= kg * ds / 2
	}
	end := roll.PoseAt(to).Apply(RulingAt(to).P1)
	if d := norm(sub(end, x)); d > 1e-6 {
		t.Fatalf("separately developed C1 ends %v from the pose's trace", d)
	}
}

func TestEachQuarterMirrorsTheLast(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	// The oloid's rotoreflection S carries each sheet's rulings onto the
	// next sheet's, in the same direction. Rolling, the body after a
	// quarter cycle is the mirror image of the body before it, moved on:
	// a glide reflection along the travel, about the x axis. After a half
	// cycle the body stands as it did (S² is a half turn about x), moved by
	// half the travel; its material returns after a whole cycle.
	for _, phi := range []float64{0.1, 0.5, 0.9, 2.3, 3.7} {
		a, b := roll.PoseAt(phi), roll.PoseAt(phi+1)
		for _, x := range sampleBody() {
			p := a.Apply(x)
			want := Vec{p[0] + roll.Travel/4, -p[1], p[2]}
			got := b.Apply(Symmetry.Apply(x))
			if d := norm(sub(want, got)); d > 1e-11 {
				t.Fatalf("φ=%v: quarter glide off by %v", phi, d)
			}
		}
	}
	if s := Symmetry; math.Abs(det(s.R)+1) > 1e-15 {
		t.Fatalf("S is not a rotoreflection: det %v", det(s.R))
	}
}

func det(m [9]float64) float64 {
	return m[0]*(m[4]*m[8]-m[5]*m[7]) - m[1]*(m[3]*m[8]-m[5]*m[6]) + m[2]*(m[3]*m[7]-m[4]*m[6])
}

func sampleBody() []Vec {
	var out []Vec
	for i := range 12 {
		a := 2 * math.Pi * float64(i) / 12
		out = append(out, Vec{-0.5 + math.Cos(a), math.Sin(a), 0}, Vec{0.5 + math.Cos(a), 0, math.Sin(a)})
	}
	return out
}

func TestContactLinesEnvelopeOutsideTheStrip(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	// Where consecutive contact lines meet (the developed edge of
	// regression), as a fraction along the segment from C1's end: outside
	// [0, 1], so consecutive segments never cross and the strip does not
	// fold over itself.
	for _, phi := range testPhis() {
		if math.Abs(phi-math.Round(phi)) < 1e-6 {
			continue
		}
		// At a seam the line pivots about the corner end (0 or 1).
		f := roll.Regression(phi)
		if f > 1e-9 && f < 1-1e-9 {
			t.Fatalf("φ=%v: contact lines meet inside the segment at %v", phi, f)
		}
	}
}

// The oloid's literature constants: area 4π r², volume
// (2/3)(2E(3/4) + K(3/4)) r³ with the parameter m = k² = 3/4.
func literatureVolume() float64 {
	k, e := ellipticKE(0.75)
	return 2.0 / 3 * (2*e + k)
}

// ellipticKE gives K(m) and E(m) by the arithmetic-geometric mean:
// E = K(1 − Σ_{n≥0} 2^{n−1} c_n²), c_0² = m, c_{n+1} = (a_n − b_n)/2.
func ellipticKE(m float64) (float64, float64) {
	a, b := 1.0, math.Sqrt(1-m)
	sum, p := m/2, 0.5
	for range 40 {
		c := (a - b) / 2
		a, b = (a+b)/2, math.Sqrt(a*b)
		p *= 2
		sum += p * c * c
	}
	k := math.Pi / (2 * a)
	return k, k * (1 - sum)
}

func TestAnalyticMeasuresMatchTheLiterature(t *testing.T) {
	m := Measures(DefaultPanels)
	if math.Abs(m.Area-4*math.Pi) > 1e-11 {
		t.Fatalf("area %v, want 4π", m.Area)
	}
	if v := literatureVolume(); math.Abs(m.Volume-v) > 1e-11 {
		t.Fatalf("volume %v, literature %v", m.Volume, v)
	}
}

func TestIndependentHullConvergesToTheRuledSurface(t *testing.T) {
	v := literatureVolume()
	var gaps, verr, aerr []float64
	for _, n := range []int{32, 64, 128, 256} {
		h, err := CircleHull(n)
		if err != nil {
			t.Fatal(err)
		}
		gap := 0.0
		for _, f := range h.Faces {
			// A face's plane offset against the body's closed-form
			// support in its normal: the hull lies inside, so the gap is
			// how far the analytic surface stands beyond the face.
			g := Support(f.Normal) - f.Offset
			if g < -1e-12 {
				t.Fatalf("n=%d: hull face beyond the body by %v", n, -g)
			}
			gap = math.Max(gap, g)
		}
		gaps = append(gaps, gap)
		verr = append(verr, v-h.Volume)
		aerr = append(aerr, 4*math.Pi-h.Area)
		// Every hull face spans both circles, as the rulings do.
		for _, f := range h.Faces {
			on1, on2 := 0, 0
			for _, i := range f.V {
				if h.OnFirst[i] {
					on1++
				} else {
					on2++
				}
			}
			if on1 == 0 || on2 == 0 {
				t.Fatalf("n=%d: a hull face lies on one circle", n)
			}
		}
	}
	for i := 1; i < len(gaps); i++ {
		// Second order: halving the spacing quarters each error.
		if r := gaps[i-1] / gaps[i]; r < 3.5 {
			t.Fatalf("support gaps %v do not converge as n⁻²", gaps)
		}
		if r := verr[i-1] / verr[i]; r < 3.5 || verr[i] < 0 {
			t.Fatalf("volume errors %v do not converge as n⁻²", verr)
		}
		if r := aerr[i-1] / aerr[i]; r < 3.5 || aerr[i] < 0 {
			t.Fatalf("area errors %v do not converge as n⁻²", aerr)
		}
	}
}

func TestPosedHullTouchesTheFloorAlongTheContact(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	h, err := CircleHull(256)
	if err != nil {
		t.Fatal(err)
	}
	gap := 0.0
	for _, f := range h.Faces {
		gap = math.Max(gap, Support(f.Normal)-f.Offset)
	}
	for _, phi := range []float64{0.2, 0.77, 1.5, 2.01, 3.6} {
		p := roll.PoseAt(phi)
		r := RulingAt(phi)
		e1, e2 := p.Apply(r.P1), p.Apply(r.P2)
		low := math.Inf(1)
		for i := 0; i < len(h.Points); i++ {
			low = math.Min(low, p.Apply(h.Points[i])[2])
		}
		// The independently built hull rests on the floor, no deeper.
		if low < -1e-12 || low > 4*gap {
			t.Fatalf("φ=%v: posed hull's lowest vertex at %v (gap %v)", phi, low, gap)
		}
		// Its vertices near the floor lie near the contact segment.
		for i := 0; i < len(h.Points); i++ {
			x := p.Apply(h.Points[i])
			if x[2] < gap {
				if d := segmentDistance(x, e1, e2); d > 0.2 {
					t.Fatalf("φ=%v: a vertex at height %v is %v from the contact", phi, x[2], d)
				}
			}
		}
	}
}

func segmentDistance(x, a, b Vec) float64 {
	d := sub(b, a)
	s := math.Max(0, math.Min(1, dot(sub(x, a), d)/dot(d, d)))
	return norm(sub(x, add(a, scale(d, s))))
}
