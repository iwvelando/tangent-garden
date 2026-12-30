package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"math/rand/v2"
	"os"
	"slices"
	"testing"
	"time"

	"tangentgarden/engine"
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
	return gather(t, q)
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

func gather(t testing.TB, q PlanarSolidRequest) ([]densityLine, *DensityReport) {
	t.Helper()
	s, err := densitySource(q, 57)
	if err != nil {
		t.Fatal(err)
	}
	return s.lines, s.report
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
	twice, r := gather(t, cases["duplicate"])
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
	cut, _ := gather(t, pieces)
	for _, x := range overPlaque(400) {
		if d := densityAt(cut, x, 2) - densityAt(twice, x, 2); math.Abs(d) > 1e-12 {
			t.Fatalf("cutting a line moves the density by %g at %v", d, x)
		}
	}

	cross, r := gather(t, cases["crossing"])
	near("where two lines cross", densityAt(cross, 0, 2), 2*single)
	if math.Abs(r.Crowded/single-1) > 0.03 {
		t.Errorf("a crossing sets full height at %.3f of one line", r.Crowded/single)
	}

	// A gap narrower than twice the blur closes, partly; a wider one is empty.
	gap, _ := gather(t, cases["gap"])
	near("5 mm apart", densityAt(gap, 22.5i, 2), 0)
	near("3 mm apart", densityAt(gap, -11.5i, 2), 2*single*math.Pow(1-0.75*0.75, 2.5))

	// Nearly parallel lines crowd along their length, not at one place.
	bundle, r := gather(t, cases["bundle"])
	if a, b := densityAt(bundle, -45, 2), densityAt(bundle, 0, 2); a < 7.5*single || b < 3.5*single || b > 4*single || r.Crowded < 5*single {
		t.Errorf("the bundle holds %.2f and %.2f lines, full at %.2f", a/single, b/single, r.Crowded/single)
	}

	// The unit is the line's whatever its direction, and the print's scale is
	// the blur's.
	big := cases["crossing"]
	d := *big.Density
	d.Blur = 4
	big.Density = &d
	doubled, err := densitySource(big, 114)
	if err != nil {
		t.Fatal(err)
	}
	wide := doubled.lines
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
	a, ra := gather(t, whole)
	own, err := densitySource(whole, 57)
	if err != nil {
		t.Fatal(err)
	}
	disk := own.disk
	part.Disk = &PlanarDisk{X: disk.X - 0.35, Y: disk.Y + 0.35, Radius: disk.Radius / 2}
	b, rb := gather(t, part)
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

// However small the part of the drawing, the family is refined there: a disk
// that falls between two of the lines drawn holds the lines between them, as the
// closed forms say.
func TestDensityBetweenTheDrawnLines(t *testing.T) {
	q := densityRequest(t, 31, Density{Blur: 2, High: 6})
	between := 0
	for _, part := range []float64{0.3, 0.1, 0.02} {
		unit := 30 * part / (2 * math.Pi * 57)
		for k := range 12 {
			z := cmplx.Rect(0.85*math.Sqrt((float64(k)+0.5)/12), 2.399963*float64(k))
			q.Disk = &PlanarDisk{X: real(z), Y: imag(z), Radius: part}
			drawn, _, _, _, err := studyLines(decodedStudy(t, q))
			if err != nil {
				t.Fatal(err)
			}
			if !slices.ContainsFunc(drawn, func(l densityLine) bool {
				_, _, ok := inDisk(l.a-z, l.b-z, part)
				return ok
			}) {
				between++
			}
			s, err := densitySource(q, 57)
			if err != nil {
				t.Fatal(err)
			}
			got, want := densityAt(s.lines, 0, 2), unit*blurTruth(z, 2*part/57, 100)
			if !s.report.Resolved || !(s.report.Pitch > 0) || math.Abs(got-want) > 0.03*want {
				t.Errorf("a part %g wide at %.3v: %g lines/mm, from closed forms %g: %d lines, neighbors %g mm apart", part, z, got, want, s.report.Lines, s.report.Pitch)
			}
		}
	}
	if between < 6 {
		t.Errorf("only %d parts fell between the lines drawn", between)
	}
	// Few lines of a curved family: straight from one to the next, they pass by
	// what those between them reach.
	raw, err := os.ReadFile("../engine/testdata/presets.json")
	if err != nil {
		t.Fatal(err)
	}
	var presets []struct {
		Title  string
		Config json.RawMessage
	}
	if err := json.Unmarshal(raw, &presets); err != nil {
		t.Fatal(err)
	}
	found := 0
	for _, p := range presets {
		// Parts, of 24 over the drawing, that its lines or their neighbors miss.
		parts, ok := map[string][]int{
			"A coin rolled round a three-pointed star": {17},
			"A sea urchin turned inside out":           {2, 5},
			"Petals that miss the center":              {15},
		}[p.Title]
		if !ok {
			continue
		}
		found++
		q := densityRequest(t, 60, Density{Blur: 0.25, High: 6})
		q.Source.Studies[0] = p.Config
		// The whole drawing at an eighth of the blur is the same field, an
		// eighth as wide.
		whole, err := densitySource(q, 57)
		if err != nil {
			t.Fatal(err)
		}
		q.Density = &Density{Blur: 2, High: 6}
		for _, k := range parts {
			at := cmplx.Rect(0.8*57*math.Sqrt((float64(k)+0.5)/24), 2.399963*float64(k))
			q.Disk = &PlanarDisk{X: whole.disk.X + real(at)/whole.scale, Y: whole.disk.Y + imag(at)/whole.scale, Radius: whole.disk.Radius / 8}
			part, err := densitySource(q, 57)
			if err != nil {
				t.Fatal(err)
			}
			for _, x := range overPlaque(20) {
				a, b := densityAt(part.lines, x, 2)/part.report.Crowded, densityAt(whole.lines, at+x/8, 0.25)/whole.report.Crowded
				if math.Abs(math.Min(1, a)-math.Min(1, b)) > 0.03 {
					t.Errorf("%s, part %d: %.3f of full height at %.3v, %.3f in the whole drawing: %d lines, neighbors %g mm apart", p.Title, k, a, x, b, part.report.Lines, part.report.Pitch)
					break
				}
			}
		}
	}
	if found != 3 {
		t.Fatalf("%d of the three examples", found)
	}
}

func decodedStudy(t testing.TB, q PlanarSolidRequest) engine.Request {
	t.Helper()
	studies, err := decodeStudies(q.Source.Studies)
	if err != nil {
		t.Fatal(err)
	}
	return studies[0]
}

// Where every line starts from one point, each stands for the way its far end
// moves: the same pencil at another pace is the same family.
func TestDensityOfAPencil(t *testing.T) {
	pencil := func(far string, lines int) ([]densityLine, *DensityReport) {
		q := densityRequest(t, lines, Density{Blur: 2, High: 6})
		b, err := json.Marshal(map[string]any{
			"kind": "envelope", "samples": 2401, "lines": lines,
			"curve":    map[string]any{"format": "parametric", "x": "1", "y": "0", "min": -2 * math.Pi / 3, "max": 2 * math.Pi / 3},
			"envelope": map[string]any{"mode": "chord", "x": "cos(" + far + ")", "y": "sin(" + far + ")"},
		})
		if err != nil {
			t.Fatal(err)
		}
		q.Source.Studies[0] = b
		return gather(t, q)
	}
	even, r := pencil("t", 81)
	uneven, _ := pencil("t+0.3*sin(3*t)", 81)
	// The density grows without bound at the point; heights stop at full.
	for _, x := range overPlaque(1500) {
		a, b := math.Min(1, densityAt(even, x, 2)/r.Crowded), math.Min(1, densityAt(uneven, x, 2)/r.Crowded)
		if math.Abs(a-b) > 0.01 {
			t.Fatalf("the pencil's pace moves the field by %.4f of full height at %v", b-a, x)
		}
	}
	total := 0.0
	for _, l := range uneven {
		total += l.w
	}
	if math.Abs(total-80) > 1e-6 || uneven[len(uneven)/2].w == uneven[len(uneven)/4].w {
		t.Errorf("weights hold %g lines", total)
	}
}

// A blur finer than the notebook's 2,048 lines resolve takes more of the
// family, and agrees with the closed forms there.
func TestDensityPastTheNotebooksLines(t *testing.T) {
	q := densityRequest(t, 121, Density{Blur: 0.4, High: 6})
	s, err := densitySource(q, 97)
	if err != nil {
		t.Fatal(err)
	}
	if !s.report.Resolved || s.report.Lines <= 2048 || s.report.Drawn != 119 {
		t.Fatalf("%+v", s.report)
	}
	unit := 120 / (2 * math.Pi * 97)
	for _, z := range []complex128{0.2, 0.55i, -0.5, 0.62 + 0.62i} {
		got, want := densityAt(s.lines, (z-complex(s.disk.X, s.disk.Y))*complex(s.scale, 0), 0.4), unit*blurTruth(z, 0.4/97, 300)
		if math.Abs(got-want) > 0.01*want {
			t.Errorf("at %v: %g lines/mm, from closed forms %g", z, got, want)
		}
	}
}

// Every construction with straight lines is resolved where the blur says it
// is: eight times as fine a family gives the same field. A sine's normals grow
// without bound beside an inflection, and a pedal's end on a cusp.
func TestDensityConverges(t *testing.T) {
	ellipse := map[string]any{"format": "parametric", "x": "1.5*cos(t)", "y": "sin(t)", "min": 0, "max": 2 * math.Pi}
	circle := map[string]any{"format": "parametric", "x": "cos(t)", "y": "sin(t)", "min": 0, "max": 2 * math.Pi}
	for name, study := range map[string]map[string]any{
		"evolute":   {"kind": "evolute", "curve": map[string]any{"format": "cartesian", "y": "sin(x)", "min": -6, "max": 6}},
		"caustic":   {"kind": "catacaustic", "curve": circle, "source": map[string]any{"kind": "point", "position": map[string]any{"x": 0.5, "y": 0}}},
		"pedal":     {"kind": "pedal", "pole": map[string]any{"x": 0.5, "y": 0}, "curve": ellipse},
		"involute":  {"kind": "involute", "curve": map[string]any{"format": "parametric", "x": "cos(t)", "y": "sin(t)", "min": 0, "max": 6}},
		"inversion": {"kind": "inversion", "inversion": map[string]any{"center": map[string]any{"x": 2, "y": 0}, "radius": 1}, "curve": ellipse},
	} {
		study["samples"], study["lines"], study["nIncident"], study["nTransmitted"] = 801, 60, 1, 1.5
		b, err := json.Marshal(study)
		if err != nil {
			t.Fatal(err)
		}
		q := densityRequest(t, 60, Density{Blur: 2, High: 6})
		q.Source.Studies[0] = b
		coarse, r := gather(t, q)
		q.Density = &Density{Blur: 0.25, High: 6}
		fine, f := gather(t, q)
		if !r.Resolved || f.Lines < 3*r.Lines {
			t.Errorf("%s: %d lines, then %d", name, r.Lines, f.Lines)
		}
		for _, x := range overPlaque(700) {
			a, b := math.Min(1, densityAt(coarse, x, 2)/r.Crowded), math.Min(1, densityAt(fine, x, 2)/r.Crowded)
			if math.Abs(a-b) > 0.01 {
				t.Errorf("%s: a finer family moves the relief by %.4f of full height at %v", name, b-a, x)
				break
			}
		}
	}
}

// Where a family breaks, at a cusp or a corner, no number of lines brings its
// neighbors together, and the few beside the break weigh too little to show. A
// circle family draws two radii at each center, which are two families. A
// stack of offsets holds fewer samples than one.
func TestDensityWhereFamiliesBreak(t *testing.T) {
	star := map[string]any{"format": "parametric", "x": "2*cos(t)+cos(2*t)", "y": "2*sin(t)-sin(2*t)", "min": 0, "max": 6}
	circle := map[string]any{"format": "parametric", "x": "cos(t)", "y": "sin(t)", "min": 0, "max": 2 * math.Pi}
	for name, study := range map[string]map[string]any{
		"involute of a cusped curve": {"kind": "involute", "curve": star},
		"pedal of a cusped curve":    {"kind": "pedal", "pole": map[string]any{"x": 0.3, "y": 0.2}, "curve": star},
		"circles":                    {"kind": "envelope", "curve": circle, "envelope": map[string]any{"mode": "circle", "radius": "0.4+0.1*cos(2*t)"}},
		"stack":                      {"kind": "offset", "distance": 0.1, "stack": map[string]any{"enabled": true, "from": 0.1, "to": 0.9, "count": 40}, "curve": circle},
	} {
		study["samples"], study["lines"] = 1201, 61
		b, err := json.Marshal(study)
		if err != nil {
			t.Fatal(err)
		}
		q := densityRequest(t, 61, Density{Blur: 1, High: 6})
		q.Source.Studies[0] = b
		at := time.Now()
		coarse, r := gather(t, q)
		took := time.Since(at)
		if !r.Resolved || r.Pitch > 0.5 || r.Stray > 0.01 {
			t.Errorf("%s: %d lines, neighbors %.3g mm apart, straying %.3g", name, r.Lines, r.Pitch, r.Stray)
		}
		if r.Lines > 10_000 {
			t.Errorf("%s took %d lines and %v", name, r.Lines, took)
		}
		q.Density = &Density{Blur: 0.25, High: 6}
		fine, _ := gather(t, q)
		for _, x := range overPlaque(500) {
			a, b := math.Min(1, densityAt(coarse, x, 1)/r.Crowded), math.Min(1, densityAt(fine, x, 1)/r.Crowded)
			if math.Abs(a-b) > 0.02 {
				t.Errorf("%s: a finer family moves the relief by %.4f of full height at %v", name, b-a, x)
				break
			}
		}
	}
	// Strings unwound from a star's points swing round at each one, however
	// many are drawn.
	raw, err := os.ReadFile("../engine/testdata/presets.json")
	if err != nil {
		t.Fatal(err)
	}
	var presets []struct {
		Title  string
		Config json.RawMessage
	}
	if err := json.Unmarshal(raw, &presets); err != nil {
		t.Fatal(err)
	}
	found := 0
	for _, p := range presets {
		if p.Title == "Petals that miss the center" {
			// A few breaks whose lines are still too heavy are not passed over.
			found++
			q := densityRequest(t, 60, Density{Blur: 1, High: 6})
			q.Source.Studies[0] = p.Config
			if _, r := gather(t, q); r.Resolved || r.Stray <= 0.01 || r.Stray > 0.1 || r.Pitch <= 0.5 {
				t.Errorf("%s passes, straying %.3g: %+v", p.Title, r.Stray, r)
			}
		}
		if p.Title != "A string unwound from a three-pointed star" && p.Title != "A string wound back onto a four-pointed star" {
			continue
		}
		found++
		q := densityRequest(t, 60, Density{Blur: 2, High: 6})
		q.Source.Studies[0] = p.Config
		lines, r := gather(t, q)
		widest, _, loose := neighborSteps(lines, 57, 1)
		if !r.Resolved || r.Lines > 10_000 || widest < 10 || len(loose) == 0 || !(r.Stray > 0) || r.Pitch > 1 {
			t.Errorf("%s: %d lines, the widest step %.3g mm: %+v", p.Title, r.Lines, widest, r)
		}
	}
	if found != 3 {
		t.Fatalf("%d of the three examples", found)
	}
	// What a break may move is a share of the rise: twice it for half the full
	// density, and up the logarithm's steepest, 99/log 100.
	wide := []densityLine{{a: -50, b: 50, w: 0.01}}
	base := (&Density{Blur: 2}).strayShare(wide, 57, 0.5)
	if want := 0.01 * 16 / (5 * math.Pi * 2) / 0.5; math.Abs(base-want) > 0.02*want {
		t.Errorf("a line's share is %g, want %g", base, want)
	}
	if v := (&Density{Blur: 2, Full: 0.5}).strayShare(wide, 57, 0.5); math.Abs(v-2*base) > 1e-12 {
		t.Errorf("at half the full density %g, want %g", v, 2*base)
	}
	if v := (&Density{Blur: 2, Transfer: TransferLog}).strayShare(wide, 57, 0.5); math.Abs(v-base*99/math.Log(100)) > 1e-12 {
		t.Errorf("by the logarithm %g, want %g", v, base*99/math.Log(100))
	}
	// Only a few steps are breaks. A smooth family just too coarse everywhere
	// would barely move if filled, but its neighbors are not close.
	q := densityRequest(t, 201, Density{Blur: 0.2, High: 6})
	q.Source.Studies[0] = chordStudy(t, "t", "4*t", 201, 2401)
	lines, r := gather(t, q)
	if _, pitch, loose := neighborSteps(lines, 57, 0.1); !r.Resolved || !(pitch > 0.05) || r.Pitch != pitch || len(loose)/3 > len(lines)/10 {
		t.Errorf("chords of four pass with %d of %d steps loose, neighbors %.3g mm apart", len(loose)/3, len(lines), r.Pitch)
	}
	// A family too coarse for its blur everywhere still fails.
	q = densityRequest(t, 121, Density{Blur: 0.2, High: 6})
	q.Diameter = 300
	q.Source.Studies[0] = chordStudy(t, "t", "9*t", 121, 2401)
	s, err := densitySource(q, 147)
	if err != nil {
		t.Fatal(err)
	}
	if s.report.Resolved || s.report.Pitch <= 0.1 {
		t.Errorf("%d lines pass at %.3g mm", s.report.Lines, s.report.Pitch)
	}
}

// A construction on a derived curve starts there, and its lines stand for the
// way along that curve: an ellipse's offset, taken as input or written out, has
// the same normals.
func TestDensityOfADerivedInput(t *testing.T) {
	field := func(study map[string]any) ([]densityLine, *DensityReport) {
		study["samples"], study["lines"] = 1601, 81
		b, err := json.Marshal(study)
		if err != nil {
			t.Fatal(err)
		}
		q := densityRequest(t, 81, Density{Blur: 2, High: 6})
		q.Source.Studies[0] = b
		// One disk for both, whose drawings frame differently.
		q.Disk = &PlanarDisk{Radius: 2.6}
		return gather(t, q)
	}
	unit := "/sqrt(4*sin(t)^2+cos(t)^2)"
	written, r := field(map[string]any{"kind": "evolute",
		"curve": map[string]any{"format": "parametric", "x": "2*cos(t)+0.5*cos(t)" + unit, "y": "sin(t)+sin(t)" + unit, "min": 0, "max": 2 * math.Pi}})
	derived, _ := field(map[string]any{"kind": "evolute", "input": "offset", "distance": -0.5,
		"curve": map[string]any{"format": "parametric", "x": "2*cos(t)", "y": "sin(t)", "min": 0, "max": 2 * math.Pi}})
	for _, x := range overPlaque(700) {
		if e := math.Abs(densityAt(written, x, 2)-densityAt(derived, x, 2)) / r.Crowded; e > 0.01 {
			t.Fatalf("the offset as input moves the field by %.4f of full height at %v", e, x)
		}
	}
}

// Members of an engraving add up, each a family of its own, and only those
// whose lines are drawn count.
func TestDensityOfAnEngraving(t *testing.T) {
	one := densityRequest(t, 121, Density{Blur: 2, High: 6})
	both := one
	both.Source = PlanarSource{Kind: PlanarEngraving, Labels: []string{"two", "again"},
		Studies: []json.RawMessage{one.Source.Studies[0], one.Source.Studies[0]}}
	a, ra := gather(t, one)
	b, rb := gather(t, both)
	for _, x := range overPlaque(300) {
		if v, w := densityAt(a, x, 2), densityAt(b, x, 2); math.Abs(w-2*v) > 1e-12 {
			t.Fatalf("two members hold %g, one %g", w, v)
		}
	}
	if rb.Drawn != 2*ra.Drawn {
		t.Errorf("%d lines drawn", rb.Drawn)
	}
	both.Source.Lines = []int{1}
	c, rc := gather(t, both)
	if len(c) != len(a) || rc.Drawn != ra.Drawn {
		t.Errorf("one member's lines are %d of %d", len(c), len(a))
	}
	// A member with nothing straight to crowd fails its check by name.
	circles, err := json.Marshal(map[string]any{"kind": "offset", "samples": 400, "lines": 20, "distance": 0.1,
		"curve": map[string]any{"format": "parametric", "x": "1/0", "y": "t", "min": 0, "max": 1}})
	if err != nil {
		t.Fatal(err)
	}
	both.Source.Lines, both.Source.Studies[1] = nil, circles
	both.Grid = 1
	s, err := BuildPlanarSolid(both, DensityLimits)
	if err != nil {
		t.Fatal(err)
	}
	if c := planarCheck(t, s, "members"); s.Validated || c.Status == StatusPass || s.Members[1].Status != MemberUnavailable {
		t.Errorf("%+v %+v", c, s.Members)
	}
}

// The solid is the field's: it holds the line's length before any height is
// made of it, and its top stands at the height asked at every vertex.
func TestDensitySolid(t *testing.T) {
	cases := densityCases(t)
	for _, name := range []string{"envelope", "hub", "crossing", "cut"} {
		for _, transfer := range []string{TransferLinear, TransferLog} {
			q := cases[name]
			d := *q.Density
			d.Transfer = transfer
			q.Density, q.Grid = &d, 0.5
			s, err := BuildPlanarSolid(q, DensityLimits)
			if err != nil {
				t.Fatal(name, err)
			}
			validated(t, s)
			if !s.Validated || !s.Mesh.Valid() || s.Mesh.Components != 1 {
				t.Fatalf("%s: %+v", name, s.Mesh)
			}
			// Every vertex belongs to the surface.
			used := make([]bool, len(s.Solid.V)/3)
			for _, v := range s.Solid.T {
				used[v] = true
			}
			if slices.Contains(used, false) {
				t.Errorf("%s: a vertex no triangle uses", name)
			}
			r := s.DensityReport
			if name != "cut" && math.Abs(r.mass/r.length-1) > 2e-4 {
				t.Errorf("%s: the field holds %.6f of the line", name, r.mass/r.length)
			}
			ls, _ := gather(t, q)
			// The transfer, written out again.
			height := func(x complex128) float64 {
				share := math.Min(1, densityAt(ls, x, d.Blur)/r.Full)
				if transfer == TransferLog {
					share = math.Log10(1+99*share) / 2
				}
				return 1.6 + 6*share
			}
			tops := 0
			for v := 0; v < len(s.Solid.V); v += 3 {
				x, z := complex(s.Solid.V[v], s.Solid.V[v+1]), s.Solid.V[v+2]
				if z == 0 || cmplx.Abs(x) > 59.9 {
					continue
				}
				if want := height(x); math.Abs(z-want) > 1e-9 {
					t.Fatalf("%s, %s: %g mm at %v, want %g", name, transfer, z, x, want)
				}
				tops++
			}
			// Merged, and nowhere farther from the grid's own heights than
			// it says.
			if tops > 45000 || tops < 500 {
				t.Errorf("%s, %s: %d tops", name, transfer, tops)
			}
			if name != "hub" && tops > 30000 {
				t.Errorf("%s, %s: %d tops, barely merged", name, transfer, tops)
			}
			worst := 0.0
			for f := 0; f < len(s.Solid.T); f += 3 {
				a, b, c := s.Solid.vertex(s.Solid.T[f]), s.Solid.vertex(s.Solid.T[f+1]), s.Solid.vertex(s.Solid.T[f+2])
				p, u, v := complex(a[0], a[1]), complex(b[0]-a[0], b[1]-a[1]), complex(c[0]-a[0], c[1]-a[1])
				area := cross(u, v)
				if area <= 1e-9 || math.Max(cmplx.Abs(p), math.Max(cmplx.Abs(p+u), cmplx.Abs(p+v))) > 59 {
					continue
				}
				// The grid's nodes inside it.
				x0, x1 := math.Min(a[0], math.Min(b[0], c[0])), math.Max(a[0], math.Max(b[0], c[0]))
				y0, y1 := math.Min(a[1], math.Min(b[1], c[1])), math.Max(a[1], math.Max(b[1], c[1]))
				for y := y0; y <= y1+1e-9; y += 0.5 {
					for x := x0; x <= x1+1e-9; x += 0.5 {
						g := complex(x, y) - p
						s1, s2 := cross(g, v)/area, cross(u, g)/area
						if s1 < 0 || s2 < 0 || s1+s2 > 1 {
							continue
						}
						worst = math.Max(worst, math.Abs(a[2]+s1*(b[2]-a[2])+s2*(c[2]-a[2])-height(complex(x, y))))
					}
				}
			}
			if worst > 6.0/densityFine+1e-6 || worst == 0 {
				t.Errorf("%s, %s: the triangles stray %.4f mm from the grid's heights", name, transfer, worst)
			}
		}
	}
}

// The grid follows the blur, and the finished relief stands where the field
// does between its nodes too.
func TestDensityGrid(t *testing.T) {
	at := func(blur, diameter float64) float64 {
		return densityStep(&Density{Blur: blur}, diameter, DensityLimits)
	}
	if a, b, c := at(2, 120), at(1.2, 120), at(8, 120); math.Abs(a-0.334) > 1e-9 || math.Abs(b-0.2) > 1e-9 || c != 0.5 {
		t.Errorf("steps %g, %g and %g", a, b, c)
	}
	for _, d := range []float64{10, 60, 120, 300} {
		if n := densityNodes(d, at(0.2, d)); n*n > DensityLimits.Nodes {
			t.Errorf("%g mm takes %d nodes", d, n*n)
		}
	}
	q := densityRequest(t, 121, Density{Blur: 2, High: 6})
	s, err := BuildPlanarSolid(q, DensityLimits)
	if err != nil {
		t.Fatal(err)
	}
	validated(t, s)
	// The back's rings are shallow, so the mesh check has little to compare:
	// deeper ones cost a third more here, and pass its ceiling at 300 mm.
	if s.Stats.PairTests > 470_000 {
		t.Errorf("%d triangle pairs tested", s.Stats.PairTests)
	}
	// Its surface passes within the way to the nearest node of the
	// field's, and a quarter of a layer in height.
	ls, _ := gather(t, q)
	height := func(x complex128) float64 {
		return 1.6 + 6*math.Min(1, densityAt(ls, x, 2)/s.DensityReport.Full)
	}
	for _, x := range overPlaque(3000) {
		z := topAt(s.Solid, x)
		lo, hi := height(x), height(x)
		for k := range 8 {
			v := height(x + cmplx.Rect(s.Grid/math.Sqrt2, float64(k)*math.Pi/4))
			lo, hi = math.Min(lo, v), math.Max(hi, v)
		}
		if z < lo-0.05 || z > hi+0.05 {
			t.Fatalf("the relief stands at %.3f mm at %v, the field at %.3f–%.3f", z, x, lo, hi)
		}
	}
}

// A drawing's own symmetry brings no seam there either: these mirror in an axis.
func TestDensityKeepsSeamsOffTheMiddle(t *testing.T) {
	cases := densityCases(t)
	for _, c := range []struct {
		name     string
		diameter float64
	}{{"envelope", 60}, {"envelope", 120}, {"envelope", 200}, {"hub", 90}, {"crossing", 120}, {"fan", 120}} {
		t.Run(fmt.Sprint(c.name, c.diameter), func(t *testing.T) {
			q := cases[c.name]
			q.Diameter = c.diameter
			s, err := BuildPlanarSolid(q, DensityLimits)
			if err != nil {
				t.Fatal(err)
			}
			keepsSeamsOffTheMiddle(t, s)
		})
	}
}

// Down a steep side the cells are cut along the slope, never across it, which
// would leave teeth on a ridge.
func TestDensityCutsAlongTheSlope(t *testing.T) {
	n := densityNodes(20, 0.25)
	g := &densityGrid{n: n, step: 0.25, rho: make([]float64, n*n)}
	for k := range g.rho {
		x := g.at(k%n, k/n)
		g.rho[k] = 2 + 2*math.Tanh(2*(real(x)+0.8*imag(x)))
	}
	m, err := fieldSolid(g, 10, 1, 0.005, DensityLimits)
	if err != nil {
		t.Fatal(err)
	}
	if r := Check(m, DensityLimits); !r.Valid() {
		t.Fatalf("%+v", r)
	}
	type corner struct{ i, j int }
	mid := float64(n-1) / 2
	at := func(v int32) corner {
		return corner{int(math.Round(m.V[3*v]/0.25 + mid)), int(math.Round(m.V[3*v+1]/0.25 + mid))}
	}
	// Each cell's halves, by its lower left corner and which way it is cut.
	halves := map[[3]int]int{}
	for f := 0; f < len(m.T); f += 3 {
		if m.V[3*m.T[f]+2] == 0 {
			continue
		}
		var on [3]corner
		whole := true
		for k := range on {
			v := m.T[f+k]
			on[k] = at(v)
			whole = whole && cmplx.Abs(complex(m.V[3*v], m.V[3*v+1])-g.at(on[k].i, on[k].j)) < 1e-9 && cmplx.Abs(g.at(on[k].i, on[k].j)) < 9.5
		}
		i, j := min(on[0].i, on[1].i, on[2].i), min(on[0].j, on[1].j, on[2].j)
		if !whole || max(on[0].i, on[1].i, on[2].i) != i+1 || max(on[0].j, on[1].j, on[2].j) != j+1 {
			continue
		}
		up := 0
		if slices.Contains(on[:], corner{i, j}) && slices.Contains(on[:], corner{i + 1, j + 1}) {
			up = 1
		}
		halves[[3]int{i, j, up}]++
	}
	checked := 0
	for c, count := range halves {
		if count < 2 {
			continue
		}
		k := c[1]*n + c[0]
		rise, fall := math.Abs(g.rho[k]-g.rho[k+n+1]), math.Abs(g.rho[k+1]-g.rho[k+n])
		if (c[2] == 1) != (rise <= fall) {
			t.Fatalf("the cell at %v is cut across the slope: %g against %g", c, rise, fall)
		}
		checked++
	}
	if checked < 300 {
		t.Errorf("only %d cells were whole", checked)
	}
}

// The section shows the ridge a third of the blur inside the study's own
// envelope, on the side three chords reach.
func TestDensitySection(t *testing.T) {
	q := densityRequest(t, 121, Density{Blur: 2, High: 6, Draft: true})
	s, err := BuildPlanarSolid(q, DensityLimits)
	if err != nil {
		t.Fatal(err)
	}
	r := s.DensityReport
	if len(r.Sections) != densitySections*densityAcross || s.Package != nil || s.Validated {
		t.Fatalf("%d section points", len(r.Sections))
	}
	section := r.Sections[90*densityAcross:][:densityAcross]
	place := func(i int) float64 { return 60 * (2*float64(i)/(densityAcross-1) - 1) }
	// (2e^{it} + e^{2it})/3 crosses the vertical through the disk's center.
	best, truth := math.Inf(1), 0.0
	for k := range 200000 {
		th := math.Pi * float64(k) / 200000
		z := ((2*cmplx.Rect(1, th)+cmplx.Rect(1, 2*th))/3 - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
		if math.Abs(real(z)) < best && imag(z) > 10 {
			best, truth = math.Abs(real(z)), imag(z)
		}
	}
	near := math.Inf(1)
	for i := 0; i < len(r.Envelope); i += 2 {
		if z := complex(float64(r.Envelope[i]), float64(r.Envelope[i+1])); !cmplx.IsNaN(z) {
			near = math.Min(near, cmplx.Abs(z-complex(0, truth)))
		}
	}
	if near > 0.1 {
		t.Fatalf("the envelope passes %.3f mm from its true crossing", near)
	}
	peak, at := 0.0, 0.0
	for i, v := range section {
		if x := place(i); x > truth-4 && x < truth+4 && float64(v) > peak {
			peak, at = float64(v), x
		}
	}
	// The section meets the envelope at a slant, which lengthens the way.
	if d := (at - truth) / 2; d < 0.1 || d > 0.7 {
		t.Errorf("the ridge stands %.2f of the blur from the envelope", d)
	}
}

// A hidden seat grows the floor under the same field, and the file records
// the request that makes it again.
func TestDensityWithASeat(t *testing.T) {
	q := densityRequest(t, 121, Density{Blur: 3, High: 5, Full: 4, Count: CountLines, Transfer: TransferLog})
	mount := *issueSeat(panHead)
	mount.Seat, mount.Thicken = nil, true
	q.Mount = &mount
	s, err := BuildPlanarSolid(q, DensityLimits)
	if err != nil {
		t.Fatal(err)
	}
	validated(t, s)
	if s.Keyhole == nil || !(s.Levels.Rest > 1.6) || math.Abs(s.DensityReport.Full/s.DensityReport.Even-4) > 1e-12 {
		t.Fatalf("%+v %+v", s.Keyhole, s.Levels)
	}
	again, err := ParsePlanarSolidRequest(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if again.Design.Floor != 1.6 || again.Density == nil || *again.Density != *q.Density {
		t.Errorf("recorded %+v", again.Density)
	}
	b, err := BuildPlanarSolid(again, DensityLimits)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(b.Solid.V, s.Solid.V) || !slices.Equal(b.Solid.T, s.Solid.T) {
		t.Error("the recorded request makes another solid")
	}
}

func TestDensityRefusals(t *testing.T) {
	ask := func(change func(*PlanarSolidRequest)) string {
		q := densityRequest(t, 31, Density{Blur: 2, High: 6})
		change(&q)
		_, err := BuildPlanarSolid(q, DensityLimits)
		var fe *FieldError
		if !errors.As(err, &fe) {
			return "none"
		}
		return fe.Field
	}
	for _, c := range []struct {
		want   string
		change func(*PlanarSolidRequest)
	}{
		{"density.blur", func(q *PlanarSolidRequest) { q.Density.Blur = math.NaN() }},
		{"density.blur", func(q *PlanarSolidRequest) { q.Density.Blur = 0.19 }},
		{"density.blur", func(q *PlanarSolidRequest) { q.Density.Blur = 301 }},
		{"density.high", func(q *PlanarSolidRequest) { q.Density.High = 0 }},
		{"density.full", func(q *PlanarSolidRequest) { q.Density.Full = -1 }},
		{"density.count", func(q *PlanarSolidRequest) { q.Density.Count = "points" }},
		{"density.transfer", func(q *PlanarSolidRequest) { q.Density.Transfer = "square" }},
		{"density", func(q *PlanarSolidRequest) { q.Climb = &Climb{High: 9} }},
		{"colors", func(q *PlanarSolidRequest) { q.Colors = &StepColors{Filaments: 2} }},
		{"design.treatment", func(q *PlanarSolidRequest) { q.Design.Treatment = Recessed }},
		{"design.floor", func(q *PlanarSolidRequest) { q.Design.Floor = 0 }},
		{"design.faceDown", func(q *PlanarSolidRequest) { q.Design.FaceDown = true }},
		{"rim", func(q *PlanarSolidRequest) { q.Rim = RimFrame }},
		{"grid", func(q *PlanarSolidRequest) { q.Diameter, q.Grid = 300, 0.05 }},
		// No line in the plaque, and none in the source.
		{"disk", func(q *PlanarSolidRequest) { q.Disk = &PlanarDisk{X: 40, Radius: 1} }},
		{"source.polylines", func(q *PlanarSolidRequest) { q.Source = PlanarSource{Kind: PlanarPolylineKind} }},
		{"density", func(q *PlanarSolidRequest) {
			q.Source.Studies[0] = json.RawMessage(`{"kind":"offset","samples":400,"lines":20,"distance":0.1,"curve":{"format":"parametric","x":"1/0","y":"t","min":0,"max":1}}`)
		}},
	} {
		if got := ask(c.change); got != c.want {
			t.Errorf("refused %q, want %q", got, c.want)
		}
	}
}
