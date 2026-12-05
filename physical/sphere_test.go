package physical

import (
	"math"
	"math/cmplx"
	"testing"
)

// The map's center is the pole, the planar circle of radius 2R the
// equator, and it commutes with turns about the pole and with mirror
// images, independently of how Unit computes it.
func TestSphereMapLandmarks(t *testing.T) {
	s := Sphere{R: 57.3}
	if p := s.Unit(0); p != (vec3{0, 0, 1}) {
		t.Fatalf("center maps to %v", p)
	}
	for k := range 12 {
		edge := cmplx.Rect(2*s.R, 2*math.Pi*float64(k)/12)
		p := s.Unit(edge)
		if math.Abs(p[2]) > 1e-15 || math.Abs(p.norm()-1) > 1e-15 {
			t.Fatalf("rim point %v maps to %v, off the equator", edge, p)
		}
	}
	x := complex(31.2, -17.9)
	a := s.Unit(x)
	if math.Abs(a.norm()-1) > 1e-15 {
		t.Fatalf("%v off the unit sphere", a)
	}
	turn := cmplx.Rect(1, 0.7)
	b := s.Unit(x * turn)
	if got := complex(b[0], b[1]); cmplx.Abs(got-complex(a[0], a[1])*turn) > 1e-15 || math.Abs(b[2]-a[2]) > 1e-15 {
		t.Errorf("a turn about the pole is not a turn of the sphere: %v, %v", a, b)
	}
	c := s.Unit(cmplx.Conj(x))
	if math.Abs(c[0]-a[0]) > 1e-15 || math.Abs(c[1]+a[1]) > 1e-15 || math.Abs(c[2]-a[2]) > 1e-15 {
		t.Errorf("a mirror image is not mirrored: %v, %v", a, c)
	}
	// Polar angle 2·atan(|x|/2R): a point at planar radius 2R·tan(π/8)
	// lies 45° from the pole.
	d := s.Unit(complex(2*s.R*math.Tan(math.Pi/8), 0))
	if math.Abs(d[2]-math.Cos(math.Pi/4)) > 1e-15 {
		t.Errorf("polar angle: z = %v", d[2])
	}
	for _, r := range []float64{0, 1, 40, 2 * s.R, 300} {
		if got := s.Planar(s.Radial(r)); math.Abs(got-r) > 1e-12*(1+r) {
			t.Errorf("Planar(Radial(%g)) = %g", r, got)
		}
	}
	if got := s.Radial(2 * s.R); math.Abs(got-s.R*math.Pi/2) > 1e-12 {
		t.Errorf("the equator lies %g from the pole, not a quarter meridian", got)
	}
}

// The local scale is 1/(1+|u|²) finished millimeters per planar
// millimeter: measured by finite differences of the map itself.
func TestSphereLocalScale(t *testing.T) {
	s := Sphere{R: 40}
	for _, x := range []complex128{0, complex(10, 3), complex(-50, 44), complex(0, 79.9)} {
		for _, dir := range []complex128{1, 1i, cmplx.Rect(1, 0.3)} {
			const h = 1e-5
			a, b := s.Unit(x-complex(h, 0)*dir), s.Unit(x+complex(h, 0)*dir)
			got := s.R * b.sub(a).norm() / (2 * h)
			if want := s.Factor(x); math.Abs(got-want) > 1e-8 {
				t.Errorf("scale at %v toward %v: %g, want %g", x, dir, got, want)
			}
		}
	}
}

// A stroke's distance on the sphere matches the least geodesic distance
// to many of its own points, each mapped by Unit: arcs, segments,
// meridians and strokes crossing the pole.
func TestSphereStrokeDistance(t *testing.T) {
	s := Sphere{R: 60}
	strokes := []Stroke{
		{A: complex(10, 5), B: complex(40, -3), Straight: true},
		{A: complex(-60, 0), B: complex(60, 0), Straight: true}, // a meridian through the pole
		{A: complex(30, 0), B: complex(0, 30), C: 0, R: 30},     // a circle about the pole
		{A: complex(90, 10), B: complex(100, 40), C: complex(130, 0), R: 41.231056256176606},
		{A: complex(5, 5), B: complex(5.002, 5.001), Straight: true}, // micrometers long
	}
	// Mirror the fourth arc's ends onto its circle exactly.
	st := &strokes[3]
	st.A = st.C + complex(st.R, 0)*cmplx.Rect(1, cmplx.Phase(st.A-st.C))
	st.B = st.C + complex(st.R, 0)*cmplx.Rect(1, cmplx.Phase(st.B-st.C))
	angle := func(a, b vec3) float64 { return math.Atan2(a.cross(b).norm(), a.dot(b)) }
	for i, st := range strokes {
		arc := s.arc(st)
		var pts []vec3
		const n = 20000
		for k := 0; k <= n; k++ {
			f := float64(k) / n
			var p complex128
			if st.Straight {
				p = st.A + complex(f, 0)*(st.B-st.A)
			} else {
				turn := cmplx.Phase((st.B - st.C) / (st.A - st.C))
				p = st.C + (st.A-st.C)*cmplx.Rect(1, f*turn)
			}
			pts = append(pts, s.Unit(p))
		}
		for _, x := range []complex128{0, complex(20, 20), complex(-30, 10), complex(110, 30), complex(5.001, 5.2), complex(119, -2)} {
			u := s.Unit(x)
			want := math.Inf(1)
			for _, p := range pts {
				want = math.Min(want, s.R*angle(u, p))
			}
			got := s.R * arc.distance(u)
			// The samples are dense: the least sampled distance exceeds the
			// true one by at most a sixth of a sample's spacing here.
			if got > want+1e-9 || got < want-0.01 {
				t.Errorf("stroke %d at %v: %g, sampled %g", i, x, got, want)
			}
		}
	}
}

// On a design sphere the field's boundary lies half a width from each
// stroke along the sphere, and a gap's sampled radius is the geodesic
// gap's half, not the planar one: two circles about the pole, whose
// images are parallels.
func TestSpherePlanMeasuresOnTheSphere(t *testing.T) {
	s := &Sphere{R: 50}
	const half, h = 1.0, 0.12
	r1, r2 := 60.0, 72.0 // planar; on the sphere their gap is narrower
	strokes := append(Circle(0, r1, half), Circle(0, r2, half)...)
	edge := s.Radial(2 * s.R)
	p := Plan{Strokes: strokes, Outer: edge, Plaque: edge, Sphere: s}
	g, err := Sample(p, h, 4, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	cs, err := g.Contour(DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	pole := vec3{0, 0, 1}
	for _, x := range cs.Points {
		rho := s.R * angle(s.Unit(x), pole)
		d := math.Min(math.Abs(rho-s.Radial(r1)), math.Abs(rho-s.Radial(r2)))
		if math.Abs(d-half) > 0.01 {
			t.Fatalf("contour vertex %v lies %g mm from its parallel, want %g", x, d, half)
		}
	}
	cells := AnalyzeCells(g, p, nil, 2)
	gap := (s.Radial(r2) - s.Radial(r1)) / 2
	found := false
	for _, c := range cells.Cells {
		rho := s.Radial(cmplx.Abs(c.Center))
		if rho > s.Radial(r1) && rho < s.Radial(r2) {
			found = true
			if c.Radius > gap-half+1e-9 || c.Radius < gap-half-cells.Allowance {
				t.Errorf("gap cell radius %g, want %g (planar would be %g)", c.Radius, gap-half, (r2-r1)/2-half)
			}
		}
	}
	if !found {
		t.Fatal("no cell between the circles")
	}
}
