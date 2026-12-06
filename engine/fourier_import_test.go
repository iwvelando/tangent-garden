package engine

import (
	"math"
	"math/cmplx"
	"sort"
	"strings"
	"testing"
)

// #583 research: the corpus's two reported sources, as their presets open.
var (
	loopsUponLoops = Curve{Format: "fourier", Max: 2 * math.Pi, Terms: []Term{
		{1, 1, 0}, {4, .35, 0}, {16, .1225, 0}, {64, .042875, 0}, {256, .01500625, 0},
	}}
	ripplesBetweenSamples = Curve{Format: "parametric", X: "cos(t) + 0.03*cos(233*t)", Y: "sin(t) + 0.03*sin(233*t)", Max: 2 * math.Pi}
	// The equivalent direct expression of each.
	loopsExpression = Curve{Format: "parametric",
		X:   "cos(t) + 0.35*cos(4*t) + 0.1225*cos(16*t) + 0.042875*cos(64*t) + 0.01500625*cos(256*t)",
		Y:   "sin(t) + 0.35*sin(4*t) + 0.1225*sin(16*t) + 0.042875*sin(64*t) + 0.01500625*sin(256*t)",
		Max: 2 * math.Pi}
	ripplesTerms = Curve{Format: "fourier", Max: 2 * math.Pi, Terms: []Term{{1, 1, 0}, {233, .03, 0}}}
)

func researchPolicy(representation string) ImportPolicy {
	return ImportPolicy{Representation: representation, Caps: OutlineCaps{16384, 131072}, Samples: 4096, Band: 1000}
}

// coefficients sums terms by frequency, so two representations compare as
// functions rather than as term lists.
func coefficients(terms []Term) map[float64]complex128 {
	out := map[float64]complex128{}
	for _, t := range terms {
		out[t.Frequency] += cmplx.Rect(t.Radius, t.Phase)
	}
	return out
}

func sameCoefficients(t *testing.T, got, want []Term, tolerance float64) {
	t.Helper()
	g, w := coefficients(got), coefficients(want)
	for f, c := range w {
		if cmplx.Abs(g[f]-c) > tolerance {
			t.Fatalf("frequency %g: got %v, want %v (terms %+v)", f, g[f], c, got)
		}
	}
	for f, c := range g {
		if _, ok := w[f]; !ok && cmplx.Abs(c) > tolerance {
			t.Fatalf("unexpected frequency %g radius %g (terms %+v)", f, cmplx.Abs(c), got)
		}
	}
}

func importSelect(t *testing.T, c Curve, p ImportPolicy, count int) (*FourierImport, FourierFitResult) {
	t.Helper()
	im, err := ImportFourierSource(c, "curve", p)
	if err != nil {
		t.Fatalf("%s import: %v", p.Representation, err)
	}
	if im.Fit == nil {
		t.Fatalf("%s import left no fit", p.Representation)
	}
	r, err := im.Fit.Select(count)
	if err != nil {
		t.Fatal(err)
	}
	return im, r
}

func TestImportPolicyIsABoundedExperiment(t *testing.T) {
	good := researchPolicy(ImportSource)
	if err := good.validate(); err != nil {
		t.Fatal(err)
	}
	for name, mutate := range map[string]func(*ImportPolicy){
		"representation":  func(p *ImportPolicy) { p.Representation = "spline" },
		"points":          func(p *ImportPolicy) { p.Caps.Points = 32768 },
		"evaluations":     func(p *ImportPolicy) { p.Caps.Evaluations = 262144 },
		"samples":         func(p *ImportPolicy) { p.Samples = 2048 },
		"band":            func(p *ImportPolicy) { p.Band = 500 },
		"band vs samples": func(p *ImportPolicy) { p.Samples, p.Band = 1024, 1000 },
	} {
		p := good
		mutate(&p)
		if err := p.validate(); err == nil {
			t.Errorf("%s: an unlisted policy was admitted: %+v", name, p)
		}
	}
}

// The production outline is unchanged by the caps it now takes.
func TestProductionOutlineKeepsItsCaps(t *testing.T) {
	for _, c := range []Curve{loopsUponLoops, ripplesBetweenSamples} {
		_, err := FourierCurveOutline(c, "curve")
		if err == nil || !strings.Contains(err.Error(), "within 4096 outline points") {
			t.Fatalf("production outline changed: %v", err)
		}
	}
	p := ImportPolicy{Representation: ImportArcLength, Caps: OutlineCaps{4096, 32768}, Samples: 1024, Band: 64}
	if _, err := ImportFourierSource(loopsUponLoops, "curve", p); err == nil || !strings.Contains(err.Error(), "within 4096 outline points") {
		t.Fatalf("production policy must refuse as main does: %v", err)
	}
}

// Under the production policy an import is FitFourier on the outline, bit for bit.
func TestArcLengthImportUnderProductionPolicyMatchesFitFourier(t *testing.T) {
	c := Curve{Format: "fourier", Max: 2 * math.Pi, Terms: []Term{{1, 1, 0}, {-4, .45, 0}, {6, .2, 0}}}
	o, err := FourierCurveOutline(c, "curve")
	if err != nil {
		t.Fatal(err)
	}
	f, err := FitFourier(o.Points, true)
	if err != nil {
		t.Fatal(err)
	}
	want, _ := f.Select(16)
	p := ImportPolicy{Representation: ImportArcLength, Caps: OutlineCaps{4096, 32768}, Samples: 1024, Band: 64}
	_, got := importSelect(t, c, p, 16)
	if len(got.Terms) != len(want.Terms) {
		t.Fatalf("terms %d != %d", len(got.Terms), len(want.Terms))
	}
	for k := range want.Terms {
		if got.Terms[k] != want.Terms[k] {
			t.Fatalf("term %d: %+v != %+v", k, got.Terms[k], want.Terms[k])
		}
	}
	if got.RMS != want.RMS || got.MaxResidual != want.MaxResidual {
		t.Fatal("residuals changed")
	}
}

func TestAnalyticImportKeepsFourierTerms(t *testing.T) {
	im, r := importSelect(t, loopsUponLoops, researchPolicy(ImportAnalytic), 16)
	if im.Fit.Available() != 6 || len(r.Terms) != 6 {
		t.Fatalf("available %d, selected %d; want translation and five terms", im.Fit.Available(), len(r.Terms))
	}
	if r.Terms[0].Frequency != 0 || r.Terms[0].Radius != 0 {
		t.Fatalf("translation first: %+v", r.Terms[0])
	}
	sameCoefficients(t, r.Terms, loopsUponLoops.Terms, 0)
	if r.MaxResidual > 1e-13 {
		t.Fatalf("exact terms disagree with their own source at samples: %g", r.MaxResidual)
	}
	// Ranked by radius, so a shorter prefix drops the finest loops first.
	_, four := importSelect(t, loopsUponLoops, researchPolicy(ImportAnalytic), 4)
	sameCoefficients(t, four.Terms, loopsUponLoops.Terms[:3], 0)
}

func TestAnalyticImportMapsTheDomain(t *testing.T) {
	cases := []struct {
		name       string
		min, max   float64
		frequency  float64 // of the source's frequency-1 term
		startPhase float64
	}{
		{"reversed", 2 * math.Pi, 0, -1, 2 * math.Pi},
		{"doubled", 0, 4 * math.Pi, 2, 0},
		{"shifted", 1, 1 + 2*math.Pi, 1, 1},
	}
	for _, tc := range cases {
		c := loopsUponLoops
		c.Min, c.Max = tc.min, tc.max
		_, r := importSelect(t, c, researchPolicy(ImportAnalytic), 16)
		source, _ := compileTraversal(c)
		for j := 0; j <= 64; j++ {
			u := float64(j) / 64
			want := source(tc.min + (tc.max-tc.min)*u)
			if got := fourierAt(r.Terms, 2*math.Pi*u); got.Sub(want).Norm() > 1e-12 {
				t.Fatalf("%s at u=%g: %v != %v", tc.name, u, got, want)
			}
		}
		var top float64
		for _, term := range r.Terms {
			if math.Abs(term.Frequency) > math.Abs(top) {
				top = term.Frequency
			}
		}
		if top != 256*tc.frequency {
			t.Fatalf("%s: top frequency %g", tc.name, top)
		}
	}
}

func TestAnalyticImportOfLissajousAndRoulettes(t *testing.T) {
	cases := []Curve{
		{Format: "lissajous", Lissajous: Lissajous{AmplitudeX: 2, AmplitudeY: 1, FrequencyX: 3, FrequencyY: 2, Phase: .4}, Max: 2 * math.Pi},
		{Format: "lissajous", Lissajous: Lissajous{AmplitudeX: 1, AmplitudeY: 1, FrequencyX: 2, FrequencyY: 2, Phase: math.Pi / 2}, Max: 2 * math.Pi},
		{Format: "roulette", Roulette: Roulette{Roll: "inside", FixedRadius: 5, Radius: 1, Arm: 1.4, Phase: .3}, Max: 2 * math.Pi},
		{Format: "roulette", Roulette: Roulette{Roll: "outside", FixedRadius: 3, Radius: 1, Arm: .5, Phase: -.2}, Max: 2 * math.Pi},
		// R/r = 5/2 closes over two turns: frequencies 1·2 and −1.5·2.
		{Format: "roulette", Roulette: Roulette{Roll: "inside", FixedRadius: 5, Radius: 2, Arm: 3}, Max: 4 * math.Pi},
	}
	for _, c := range cases {
		_, r := importSelect(t, c, researchPolicy(ImportAnalytic), 16)
		source, _ := compileTraversal(c)
		for j := 0; j <= 200; j++ {
			u := float64(j) / 200
			want := source(c.Min + (c.Max-c.Min)*u)
			if got := fourierAt(r.Terms, 2*math.Pi*u); got.Sub(want).Norm() > 1e-12 {
				t.Fatalf("%s %+v at u=%g: %v != %v", c.Format, c, u, got, want)
			}
		}
		for _, term := range r.Terms {
			if term.Frequency != math.Trunc(term.Frequency) {
				t.Fatalf("fractional frequency %+v", term)
			}
		}
	}
}

func TestAnalyticImportRefusesWithoutSubstituting(t *testing.T) {
	far := loopsUponLoops
	far.Max = 8 * math.Pi // 256 turns four times: 1024
	cases := map[string]struct {
		c    Curve
		want string
	}{
		"expression":  {ripplesBetweenSamples, "analytic terms need a Fourier, Lissajous or roulette source"},
		"polar":       {Curve{Format: "polar", R: "2+cos(3*t)", Max: 2 * math.Pi}, "analytic terms need a Fourier, Lissajous or roulette source"},
		"not whole":   {Curve{Format: "roulette", Roulette: Roulette{Roll: "inside", FixedRadius: 5, Radius: 2, Arm: 3}, Max: 2 * math.Pi}, "whole"},
		"too fast":    {far, "±1000"},
		"on the line": {Curve{Format: "roulette", Roulette: Roulette{Roll: "line", Radius: 1, Arm: 1}, Max: 2 * math.Pi}, "analytic terms"},
	}
	for name, tc := range cases {
		im, err := ImportFourierSource(tc.c, "curve", researchPolicy(ImportAnalytic))
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v, want %q", name, err, tc.want)
		}
		if im != nil && im.Fit != nil {
			t.Errorf("%s: a refused representation left a fit", name)
		}
	}
}

func TestSourceParameterImportRecoversTrigonometricSources(t *testing.T) {
	cases := []struct {
		c    Curve
		want []Term
	}{
		{ripplesBetweenSamples, ripplesTerms.Terms},
		{loopsExpression, loopsUponLoops.Terms},
		{loopsUponLoops, loopsUponLoops.Terms},
		{ripplesTerms, ripplesTerms.Terms},
	}
	for _, tc := range cases {
		im, r := importSelect(t, tc.c, researchPolicy(ImportSource), 16)
		sameCoefficients(t, r.Terms, tc.want, 1e-12)
		if im.Fit.Available() != len(tc.want)+1 {
			t.Fatalf("%s: %d available, want the source's %d terms and translation", tc.c.X+tc.c.Format, im.Fit.Available(), len(tc.want))
		}
	}
}

func TestSourceParameterImportKeepsStartAndDirection(t *testing.T) {
	for _, reverse := range []bool{false, true} {
		c := ripplesBetweenSamples
		c.Min, c.Max = .7, .7+2*math.Pi
		if reverse {
			c.Min, c.Max = c.Max, c.Min
		}
		_, r := importSelect(t, c, researchPolicy(ImportSource), 16)
		source, _ := compileTraversal(c)
		for _, u := range []float64{0, .001, .25, .5} {
			want := source(c.Min + (c.Max-c.Min)*u)
			if got := fourierAt(r.Terms, 2*math.Pi*u); got.Sub(want).Norm() > 1e-11 {
				t.Fatalf("reverse=%v u=%g: %v != %v", reverse, u, got, want)
			}
		}
	}
}

func TestSourceParameterImportStillRefusesGapsAndJumps(t *testing.T) {
	for _, c := range []Curve{
		{Format: "parametric", X: "1/cos(t)", Y: "sin(t)", Max: 2 * math.Pi},
		{Format: "parametric", X: "cos(t) + 0.1*(abs(t-2)/(t-2) - abs(t-4)/(t-4))", Y: "sin(t)", Max: 2 * math.Pi},
	} {
		for _, rep := range []string{ImportSource, ImportArcLength} {
			im, err := ImportFourierSource(c, "curve", researchPolicy(rep))
			if err == nil || (im != nil && im.Fit != nil) {
				t.Fatalf("%s %s: admitted a discontinuous source", rep, c.X)
			}
		}
	}
}

func TestOpenSourceWaitsForAnExplicitClose(t *testing.T) {
	c := Curve{Format: "parametric", X: "cos(t)", Y: "sin(t)", Max: math.Pi}
	for _, rep := range []string{ImportSource, ImportArcLength} {
		im, err := ImportFourierSource(c, "curve", researchPolicy(rep))
		if err != nil || !im.Outline.Open || im.Fit != nil {
			t.Fatalf("%s: open source %+v, %v", rep, im, err)
		}
	}
}

// A band too narrow for the source is visible to the independent check, and
// a complete import is not: the check evaluates the source, not the samples.
func TestImportFidelityIsIndependentOfTheFit(t *testing.T) {
	narrow := researchPolicy(ImportSource)
	narrow.Band = 64
	_, r := importSelect(t, loopsUponLoops, narrow, 16)
	q, err := MeasureImportFidelity(loopsUponLoops, r.Terms, ImportSource)
	if err != nil {
		t.Fatal(err)
	}
	// The one missing term turns at constant radius about the rest.
	if math.Abs(q.MaxError-.01500625) > 1e-9 {
		t.Fatalf("band-limited error %g, want the dropped radius", q.MaxError)
	}
	_, full := importSelect(t, loopsUponLoops, researchPolicy(ImportSource), 16)
	q, err = MeasureImportFidelity(loopsUponLoops, full.Terms, ImportSource)
	if err != nil {
		t.Fatal(err)
	}
	if q.MaxError > 1e-12 || q.Extent <= 0 || q.Samples < 8000 {
		t.Fatalf("complete import: %+v", q)
	}
}

// Arc length shares no parameter with the source, so its check is a distance
// between the two curves, both ways.
func TestArcLengthFidelityIsATwoSidedDistance(t *testing.T) {
	circle := Curve{Format: "parametric", X: "3*cos(t)", Y: "3*sin(t)", Max: 2 * math.Pi}
	terms := []Term{{0, 0, 0}, {1, 3, 1.1}} // the same circle, another start
	q, err := MeasureImportFidelity(circle, terms, ImportArcLength)
	if err != nil {
		t.Fatal(err)
	}
	if q.MaxError > 1e-3 {
		t.Fatalf("the same circle from another start: %g", q.MaxError)
	}
	q, err = MeasureImportFidelity(circle, []Term{{0, .2, 0}, {1, 3, 0}}, ImportArcLength)
	if err != nil {
		t.Fatal(err)
	}
	if math.Abs(q.MaxError-.2) > 1e-3 {
		t.Fatalf("a circle moved 0.2: %g", q.MaxError)
	}
}

func TestSourceParameterTermsAreRankedAndNoiseFree(t *testing.T) {
	im, _ := importSelect(t, loopsExpression, researchPolicy(ImportSource), 2)
	terms := im.Fit.terms[1:]
	if !sort.SliceIsSorted(terms, func(i, j int) bool { return terms[i].Radius > terms[j].Radius }) {
		t.Fatal("terms not ranked by radius")
	}
	for _, term := range terms {
		if term.Radius < 1e-6 {
			t.Fatalf("rounding kept as a term: %+v", term)
		}
	}
}

// Samples share the policy's evaluation cap with the outline that admitted
// the source.
func TestSourceSamplesStayWithinTheEvaluationCap(t *testing.T) {
	if _, err := sourceSamples(ripplesBetweenSamples, 4096, 4095); err == nil || !strings.Contains(err.Error(), "evaluation cap") {
		t.Fatalf("a sample beyond the remaining evaluations was taken: %v", err)
	}
	if s, err := sourceSamples(ripplesBetweenSamples, 4096, 4096); err != nil || len(s) != 4096 {
		t.Fatalf("exactly the remaining evaluations: %d, %v", len(s), err)
	}
}

// A frequency beyond the samples' reach aliases into the band, where the
// samples cannot see it but the off-grid check does: 1000 sampled 1024 times
// returns as −24.
func TestImportFidelityCatchesAliasingTheSamplesHide(t *testing.T) {
	c := Curve{Format: "fourier", Max: 2 * math.Pi, Terms: []Term{{1, 1, 0}, {1000, .002, 0}}}
	p := ImportPolicy{Representation: ImportSource, Caps: OutlineCaps{16384, 131072}, Samples: 1024, Band: 256}
	_, r := importSelect(t, c, p, 16)
	if r.MaxResidual > 1e-12 {
		t.Fatalf("the samples should see an exact fit: %g", r.MaxResidual)
	}
	aliased := false
	for _, term := range r.Terms {
		aliased = aliased || term.Frequency == -24 && math.Abs(term.Radius-.002) < 1e-12
	}
	if !aliased {
		t.Fatalf("expected the alias at −24: %+v", r.Terms)
	}
	q, err := MeasureImportFidelity(c, r.Terms, ImportSource)
	if err != nil {
		t.Fatal(err)
	}
	if q.MaxError < .002 {
		t.Fatalf("the independent check missed the alias: %g", q.MaxError)
	}
}
