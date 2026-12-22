package physical

import (
	"encoding/json"
	"errors"
	"math"
	"math/cmplx"
	"math/rand/v2"
	"slices"
	"testing"
)

// chordStudy is the notebook's chord study: angle t joined to angle a·t on
// the unit circle, at a parameter x(t), y(t) given in t's place.
func chordStudy(t testing.TB, angle, far string, lines, samples int) json.RawMessage {
	t.Helper()
	b, err := json.Marshal(map[string]any{
		"kind": "envelope", "samples": samples, "lines": lines,
		"curve":    map[string]any{"format": "parametric", "x": "cos(" + angle + ")", "y": "sin(" + angle + ")", "min": 0, "max": 2 * math.Pi, "a": 2},
		"envelope": map[string]any{"mode": "chord", "x": "cos(" + far + ")", "y": "sin(" + far + ")"},
	})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func densityRequest(t testing.TB, lines int, d Density) PlanarSolidRequest {
	return PlanarSolidRequest{
		Source:   PlanarSource{Kind: PlanarCurve, Name: "Chords", Studies: []json.RawMessage{chordStudy(t, "t", "2*t", lines, 2401)}},
		Diameter: 120, Design: Design{Treatment: Raised, Line: 2, Floor: 1.6, Relief: 1.2}, Profile: DefaultProfiles()[0], Density: &d,
	}
}

// kernelAt is the kernel as defined, and quadLine its line integral by
// Simpson's rule, sharing nothing with lineDensity.
func kernelAt(r, h float64) float64 {
	if r >= h {
		return 0
	}
	v := 1 - r*r/(h*h)
	return 3 / (math.Pi * h * h) * v * v
}

func quadLine(x, a, b complex128, h float64, n int) float64 {
	s := 0.0
	for i := 0; i <= n; i++ {
		c := 2.0
		if i%2 == 1 {
			c = 4
		}
		if i == 0 || i == n {
			c = 1
		}
		s += c * kernelAt(cmplx.Abs(x-a-complex(float64(i)/float64(n), 0)*(b-a)), h)
	}
	return s / 3 * cmplx.Abs(b-a) / float64(n)
}

func TestDensityOfASegment(t *testing.T) {
	// The kernel integrates to 1 over the plane.
	mass := 0.0
	for i := range 4000 {
		r := (float64(i) + 0.5) / 4000 * 2.5
		mass += 2 * math.Pi * r * kernelAt(r, 2.5) * 2.5 / 4000
	}
	if math.Abs(mass-1) > 1e-6 {
		t.Fatalf("the kernel holds %g", mass)
	}
	rng := rand.New(rand.NewPCG(7, 73))
	at := func(r float64) complex128 { return complex(r*(2*rng.Float64()-1), r*(2*rng.Float64()-1)) }
	partial := 0
	for range 4000 {
		h := 0.5 + 3*rng.Float64()
		x, a, b := at(3), at(5), at(5)
		got, want := lineDensity(x, a, b, h), quadLine(x, a, b, h, 4000)
		if math.Abs(got-want) > 1e-6/h {
			t.Fatalf("x %v, %v–%v, h %g: %g, by quadrature %g", x, a, b, h, got, want)
		}
		if got > 0 && (cmplx.Abs(a-x) < h || cmplx.Abs(b-x) < h) {
			partial++
		}
		// Cut anywhere, the pieces add up to the whole, and an unmeasured
		// way round changes nothing.
		c := a + complex(rng.Float64(), 0)*(b-a)
		if cut := lineDensity(x, a, c, h) + lineDensity(x, c, b, h); math.Abs(cut-got) > 1e-12/h {
			t.Fatalf("cut at %v: %g, whole %g", c, cut, got)
		}
		if back := lineDensity(x, b, a, h); math.Abs(back-got) > 1e-12/h {
			t.Fatalf("reversed: %g, not %g", back, got)
		}
	}
	if partial < 200 {
		t.Fatalf("only %d segments ended within the kernel", partial)
	}
	// Exactly nothing past the radius, and for a segment without length.
	if v := lineDensity(complex(0, 2), -5, 5, 2); v != 0 {
		t.Fatalf("%g at the kernel's edge", v)
	}
	if v := lineDensity(0, 1i, 1i, 2); v != 0 {
		t.Fatalf("%g from a point", v)
	}
}

// chordTruth is the density of the chords from angle θ to 2θ, for the measure
// dθ, from closed forms alone. The chord θ is the line x·(cos 3θ/2, sin 3θ/2)
// = cos(θ/2) inside the unit circle, so those through z satisfy, with
// W = e^{iθ}, z̄W³ − W² − W + z = 0, |W| = 1, and each adds 1/|∂F/∂θ|. Three
// pass through a point outside the cardioid and one inside.
func chordTruth(z complex128) (rho float64, through int) {
	if cmplx.Abs(z) >= 1 || z == 0 {
		return 0, 0
	}
	a, b, c, d := cmplx.Conj(z), complex(-1, 0), complex(-1, 0), z
	// Cardano's three roots.
	p := (3*a*c - b*b) / (3 * a * a)
	q := (2*b*b*b - 9*a*b*c + 27*a*a*d) / (27 * a * a * a)
	r := cmplx.Sqrt(q*q/4 + p*p*p/27)
	u := cmplx.Pow(-q/2+r, 1.0/3)
	if v := cmplx.Pow(-q/2-r, 1.0/3); cmplx.Abs(v) > cmplx.Abs(u) {
		u = v
	}
	for k := range 3 {
		w := u * cmplx.Rect(1, 2*math.Pi*float64(k)/3)
		root := w - p/(3*w) - b/(3*a)
		if math.Abs(cmplx.Abs(root)-1) > 1e-7 {
			continue
		}
		th := cmplx.Phase(root)
		f := 1.5*imag(z*cmplx.Rect(1, -1.5*th)) + 0.5*math.Sin(th/2)
		rho += 1 / math.Abs(f)
		through++
	}
	return rho, through
}

// blurTruth blurs it by the kernel over a polar grid.
func blurTruth(z complex128, h float64, n int) float64 {
	s := 0.0
	for i := range n {
		r := (float64(i) + 0.5) / float64(n) * h
		for k := range n {
			v, _ := chordTruth(z + cmplx.Rect(r, 2*math.Pi*(float64(k)+0.382)/float64(n)))
			s += v * kernelAt(r, h) * r
		}
	}
	return s * h / float64(n) * 2 * math.Pi / float64(n)
}

func chordLines(t testing.TB, angle, far string, lines int, count string, blur float64) ([]densityLine, *DensityReport) {
	t.Helper()
	q := densityRequest(t, lines, Density{Blur: blur, High: 6, Count: count})
	q.Source.Studies[0] = chordStudy(t, angle, far, lines, 2401)
	ls, r, _, _, err := densitySource(q, 57)
	if err != nil {
		t.Fatal(err)
	}
	return ls, r
}

func TestDensityOfAFamily(t *testing.T) {
	const h, scale = 3.0, 57.0
	places := []complex128{0.2, 0.55i, -0.5, 0.62 + 0.62i, 0.9i, -0.31 + 0.02i}
	lines, r := chordLines(t, "t", "2*t", 121, "", h)
	if !r.Resolved || r.Drawn != 119 {
		t.Fatalf("%+v", r)
	}
	unit := 120 / (2 * math.Pi * scale)
	for _, z := range places {
		got := densityAt(lines, z*scale, h)
		want := unit * blurTruth(z, h/scale, 700)
		if math.Abs(got-want) > 0.01*want {
			t.Errorf("at %v: %g lines/mm, from closed forms %g", z, got, want)
		}
	}
}

// overPlaque are points all over the plaque.
func overPlaque(n int) []complex128 {
	out := make([]complex128, n)
	for k := range out {
		out[k] = cmplx.Rect(58*math.Sqrt((float64(k)+0.5)/float64(n)), 2.399963*float64(k))
	}
	return out
}

// worstShare is the greatest difference of two fields, each over its own unit,
// as a share of the first's crowded density.
func worstShare(a []densityLine, ua float64, b []densityLine, ub, h, crowd float64) float64 {
	worst := 0.0
	for _, x := range overPlaque(1500) {
		worst = math.Max(worst, math.Abs(densityAt(a, x, h)/ua-densityAt(b, x, h)/ub)*ua/crowd)
	}
	return worst
}

// More lines, or lines bunched by the parameter's speed, are the same family;
// as a finite set they are different drawings.
func TestDensityIgnoresResampling(t *testing.T) {
	const h = 2.0
	base, r := chordLines(t, "t", "2*t", 121, "", h)
	uneven := "t+0.8*sin(t)"
	for _, c := range []struct {
		name, angle, far string
		lines            int
	}{{"twice the lines", "t", "2*t", 241}, {"a third", "t", "2*t", 41}, {"uneven", uneven, "2*(" + uneven + ")", 121}, {"backward", "-t", "-2*t", 121}} {
		other, _ := chordLines(t, c.angle, c.far, c.lines, "", h)
		if e := worstShare(base, 120, other, float64(c.lines-1), h, r.Crowded); e > 0.004 {
			t.Errorf("%s moves the field by %.4f of full height", c.name, e)
		}
	}
	// Counted one by one, the same lines crowd where the parameter lingers.
	drawn, _ := chordLines(t, uneven, "2*("+uneven+")", 121, CountLines, h)
	if e := worstShare(base, 120, drawn, 119, h, r.Crowded); e < 0.3 {
		t.Errorf("counting an uneven family's lines moves the field by only %.4f", e)
	}
	// A closed family's first and last lines are one line: halved, not doubled.
	w := familyWeights([]float64{1, 1, 1, 1})
	if want := []float64{0.5, 1, 1, 1, 0.5}; !slices.Equal(w, want) {
		t.Errorf("weights %v, want %v", w, want)
	}
	// Uneven stretches weigh by their length, and none crosses a gap.
	w = familyWeights([]float64{1, 3, math.NaN(), 2})
	if want := []float64{1. / 3, 4. / 3, 1, 2. / 3, 2. / 3}; !close5(w, want) {
		t.Errorf("weights across a gap %v, want %v", w, want)
	}
	// Lines that all start from one point have no way between them.
	if w = familyWeights([]float64{0, 0}); !slices.Equal(w, []float64{1, 1, 1}) {
		t.Errorf("weights from a point %v", w)
	}
}

func close5(a, b []float64) bool {
	return slices.EqualFunc(a, b, func(x, y float64) bool { return math.Abs(x-y) < 1e-12 })
}

func finite(t testing.TB, q PlanarSolidRequest) ([]densityLine, *DensityReport) {
	t.Helper()
	ls, r, _, _, err := densitySource(q, 57)
	if err != nil {
		t.Fatal(err)
	}
	return ls, r
}

// A finite set counts what it lists: a line listed twice is two, cut in pieces
// it is one, and a crossing adds up without raising the scale.
func TestDensityOfAFiniteSet(t *testing.T) {
	cases := densityCases(t)
	single := 16 / (5 * math.Pi * 2.0) // a line's own density at a 2 mm blur
	near := func(what string, got, want float64) {
		t.Helper()
		if math.Abs(got-want) > 1e-9 {
			t.Errorf("%s: %g lines/mm, want %g", what, got, want)
		}
	}
	twice, r := finite(t, cases["duplicate"])
	near("one line", densityAt(twice, 15i, 2), single)
	near("listed twice", densityAt(twice, -15i, 2), 2*single)
	near("between", densityAt(twice, 0, 2), 0)
	if r.Drawn != 3 {
		t.Errorf("%d lines", r.Drawn)
	}

	pieces := cases["duplicate"]
	pieces.Source.Polylines = slices.Clone(pieces.Source.Polylines)
	p := &pieces.Source.Polylines[0]
	p.Points = [][2]float64{{-45, 15}, {-30, 15}, {-29.5, 15}, {7, 15}, {45, 15}}
	cut, _ := finite(t, pieces)
	for _, x := range overPlaque(400) {
		if d := densityAt(cut, x, 2) - densityAt(twice, x, 2); math.Abs(d) > 1e-12 {
			t.Fatalf("cutting a line moves the density by %g at %v", d, x)
		}
	}

	cross, r := finite(t, cases["crossing"])
	near("where two lines cross", densityAt(cross, 0, 2), 2*single)
	if math.Abs(r.Crowded/single-1) > 0.03 {
		t.Errorf("a crossing sets full height at %.3f of one line", r.Crowded/single)
	}

	// A gap narrower than twice the blur closes, partly; a wider one is empty.
	gap, _ := finite(t, cases["gap"])
	near("5 mm apart", densityAt(gap, 22.5i, 2), 0)
	near("3 mm apart", densityAt(gap, -11.5i, 2), 2*single*math.Pow(1-0.75*0.75, 2.5))

	// Nearly parallel lines crowd along their length, not at one place.
	bundle, r := finite(t, cases["bundle"])
	if a, b := densityAt(bundle, -45, 2), densityAt(bundle, 0, 2); a < 7.5*single || b < 3.5*single || b > 4*single || r.Crowded < 5*single {
		t.Errorf("the bundle holds %.2f and %.2f lines, full at %.2f", a/single, b/single, r.Crowded/single)
	}

	// The unit is the line's whatever its direction, and the print's scale is
	// the blur's.
	big := cases["crossing"]
	d := *big.Density
	d.Blur = 4
	big.Density = &d
	wide, _, _, _, err := densitySource(big, 114)
	if err != nil {
		t.Fatal(err)
	}
	for _, x := range overPlaque(400) {
		if d := 2*densityAt(wide, 2*x, 4) - densityAt(cross, x, 2); math.Abs(d) > 1e-12 {
			t.Fatalf("doubling the print and its blur moves the density by %g", d)
		}
	}
}

// The field is the drawing's: a disk showing part of it changes neither the
// field there nor the scale of its heights.
func TestDensityCropped(t *testing.T) {
	whole := densityRequest(t, 121, Density{Blur: 1, High: 6})
	part := whole
	d := *whole.Density
	d.Blur = 2
	part.Density = &d
	a, ra := finite(t, whole)
	own, _, disk, _, err := densitySource(whole, 57)
	if err != nil || len(own) != len(a) {
		t.Fatal(err)
	}
	part.Disk = &PlanarDisk{X: disk.X - 0.35, Y: disk.Y + 0.35, Radius: disk.Radius / 2}
	b, rb := finite(t, part)
	c := complex(-0.35, 0.35) * complex(57/disk.Radius, 0)
	for _, x := range overPlaque(600) {
		// Each is refined for its own blur, so they agree as two samplings do.
		if e := densityAt(a, c+x/2, 1) - 2*densityAt(b, x, 2); math.Abs(e) > 1e-3*ra.Crowded {
			t.Fatalf("cropping moves the density by %g at %v", e, x)
		}
	}
	if math.Abs(rb.Even/ra.Even*2-1) > 1e-4 || math.Abs(rb.Crowded/ra.Crowded*2-1) > 1e-3 {
		t.Errorf("cropping moves the scale: even %g and %g, crowded %g and %g", ra.Even, rb.Even, ra.Crowded, rb.Crowded)
	}
}

// The solid is the field's: it holds the line's length before any height is
// made of it, and its top stands at the height asked everywhere.
func TestDensitySolid(t *testing.T) {
	cases := densityCases(t)
	for _, name := range []string{"envelope", "hub", "crossing", "cut"} {
		for _, transfer := range []string{TransferLinear, TransferLog} {
			q := cases[name]
			d := *q.Density
			d.Transfer = transfer
			q.Density, q.Grid = &d, 0.5
			s, err := BuildPlanarSolid(q, DefaultLimits)
			if err != nil {
				t.Fatal(name, err)
			}
			if !s.Validated || !s.Mesh.Valid() || s.Mesh.Components != 1 {
				t.Fatalf("%s: %+v", name, s.Mesh)
			}
			r := s.DensityReport
			if name != "cut" && math.Abs(r.Mass/r.Length-1) > 2e-4 {
				t.Errorf("%s: the field holds %.6f of the line", name, r.Mass/r.Length)
			}
			ls, _, _, _, err := densitySource(q, 57)
			if err != nil {
				t.Fatal(err)
			}
			tops, volume := 0, 0.0
			for v := 0; v < len(s.Solid.V); v += 3 {
				x, z := complex(s.Solid.V[v], s.Solid.V[v+1]), s.Solid.V[v+2]
				if z == 0 || cmplx.Abs(x) > 59.5 {
					continue
				}
				// The transfer, written out again.
				share := math.Min(1, densityAt(ls, x, d.Blur)/r.Full)
				if transfer == TransferLog {
					share = math.Log10(1+99*share) / 2
				}
				want := 1.6 + 6*share
				if math.Abs(z-want) > 1e-9 {
					t.Fatalf("%s, %s: %g mm at %v, want %g", name, transfer, z, x, want)
				}
				tops++
				volume += want * 0.25
			}
			if tops < 40000 {
				t.Fatalf("%d tops", tops)
			}
			if e := s.Mesh.Volume / (volume + math.Pi*(60*60-59.5*59.5)*1.6); math.Abs(e-1) > 0.02 {
				t.Errorf("%s: volume off by %.4f", name, e-1)
			}
		}
	}
}

// The section shows the ridge a third of the blur inside the study's own
// envelope, on the side three chords reach.
func TestDensitySection(t *testing.T) {
	q := densityRequest(t, 121, Density{Blur: 2, High: 6, Section: 90, Draft: true})
	s, err := BuildPlanarSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	r := s.DensityReport
	n := len(r.Section) - 1
	place := func(i int) float64 { return 60 * (2*float64(i)/float64(n) - 1) }
	outer := 0.0
	for _, c := range r.Contacts {
		outer = math.Max(outer, c)
	}
	// (2e^{it} + e^{2it})/3 crosses the vertical through the disk's center.
	best, truth := math.Inf(1), 0.0
	for k := range 200000 {
		th := math.Pi * float64(k) / 200000
		z := ((2*cmplx.Rect(1, th)+cmplx.Rect(1, 2*th))/3 - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
		if math.Abs(real(z)) < best && imag(z) > 10 {
			best, truth = math.Abs(real(z)), imag(z)
		}
	}
	if math.Abs(outer-truth) > 0.02 {
		t.Fatalf("the envelope crosses at %.3f mm, not %.3f: %v", outer, truth, r.Contacts)
	}
	peak, at := 0.0, 0.0
	for i, v := range r.Section {
		if x := place(i); x > truth-4 && x < truth+4 && v > peak {
			peak, at = v, x
		}
	}
	// The section meets the envelope at a slant, which lengthens the way.
	if d := (at - truth) / 2; d < 0.2 || d > 0.6 {
		t.Errorf("the ridge stands %.2f of the blur from the envelope", d)
	}
}

func TestDensityRefusals(t *testing.T) {
	ask := func(change func(*PlanarSolidRequest)) string {
		q := densityRequest(t, 31, Density{Blur: 2, High: 6})
		change(&q)
		_, err := BuildPlanarSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) {
			return "none"
		}
		return fe.Field
	}
	for want, change := range map[string]func(*PlanarSolidRequest){
		"density.blur":  func(q *PlanarSolidRequest) { q.Density.Blur = math.NaN() },
		"density.high":  func(q *PlanarSolidRequest) { q.Density.High = 0 },
		"density.full":  func(q *PlanarSolidRequest) { q.Density.Full = -1 },
		"density.count": func(q *PlanarSolidRequest) { q.Density.Count = "points" },
		"design.floor":  func(q *PlanarSolidRequest) { q.Design.Floor = 0 },
		// No line in the plaque, and none in the source.
		"source": func(q *PlanarSolidRequest) { q.Disk = &PlanarDisk{X: 40, Radius: 1} },
		"source.polylines": func(q *PlanarSolidRequest) {
			q.Source = PlanarSource{Kind: PlanarPolylineKind}
		},
	} {
		if got := ask(change); got != want {
			t.Errorf("refused %q, want %q", got, want)
		}
	}
}
