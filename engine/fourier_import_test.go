package engine

import (
	"math"
	"math/cmplx"
	"sort"
	"strings"
	"testing"
)

// The two reported sources, as their presets open, and their equivalents.
var (
	loopsUponLoops = Curve{Format: "fourier", Max: 2 * math.Pi, Terms: []Term{
		{1, 1, 0}, {4, .35, 0}, {16, .1225, 0}, {64, .042875, 0}, {256, .01500625, 0},
	}}
	ripplesBetweenSamples = Curve{Format: "parametric", X: "cos(t) + 0.03*cos(233*t)", Y: "sin(t) + 0.03*sin(233*t)", Max: 2 * math.Pi}
	loopsExpression       = Curve{Format: "parametric",
		X:   "cos(t) + 0.35*cos(4*t) + 0.1225*cos(16*t) + 0.042875*cos(64*t) + 0.01500625*cos(256*t)",
		Y:   "sin(t) + 0.35*sin(4*t) + 0.1225*sin(16*t) + 0.042875*sin(64*t) + 0.01500625*sin(256*t)",
		Max: 2 * math.Pi}
	ripplesTerms = Curve{Format: "fourier", Max: 2 * math.Pi, Terms: []Term{{1, 1, 0}, {233, .03, 0}}}
)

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

func importSelect(t *testing.T, c Curve, parameter string, count int) (*FourierImport, FourierFitResult) {
	t.Helper()
	im, err := ImportFourierSource(c, "curve", parameter)
	if err != nil {
		t.Fatalf("%s import: %v", parameter, err)
	}
	if im.Fit == nil {
		t.Fatalf("%s import left no fit", parameter)
	}
	r, err := im.Fit.Select(count)
	if err != nil {
		t.Fatal(err)
	}
	return im, r
}

func TestImportNamesItsParameter(t *testing.T) {
	for _, p := range []string{"", "spline", "analytic"} {
		if _, err := ImportFourierSource(loopsUponLoops, "curve", p); err == nil || !strings.Contains(err.Error(), "parameter") {
			t.Errorf("%q: %v", p, err)
		}
	}
}

// Ripples needs exactly 8,193 outline points and Loops 7,145, so 8,192
// would not do; both fit within 16,384. The source over two periods needs
// 16,385 and is refused, never truncated.
func TestOutlineCapsAdmitBothPresetsAndRefuseJustBeyond(t *testing.T) {
	if FourierFitMaxPoints != 16384 || FourierOutlineMaxEvaluations != 131072 {
		t.Fatalf("caps %d, %d", FourierFitMaxPoints, FourierOutlineMaxEvaluations)
	}
	for c, want := range map[*Curve]int{&ripplesBetweenSamples: 8193, &loopsUponLoops: 7145} {
		o, err := FourierCurveOutline(*c, "curve")
		if err != nil {
			t.Fatal(err)
		}
		if len(o.Points) != want || o.Evaluations > FourierOutlineMaxEvaluations {
			t.Fatalf("%s: %d points, %d evaluations; want %d points", c.Format, len(o.Points), o.Evaluations, want)
		}
	}
	doubled := ripplesBetweenSamples
	doubled.Max = 4 * math.Pi
	for _, p := range []string{ImportSource, ImportArcLength} {
		im, err := ImportFourierSource(doubled, "curve", p)
		if err == nil || !strings.Contains(err.Error(), "within 16384 outline points") || im != nil {
			t.Fatalf("%s: doubled Ripples %v", p, err)
		}
	}
}

// Arc length is FitFourier on the outline, bit for bit: the existing
// 1,024 samples and ±64.
func TestArcLengthImportMatchesFitFourier(t *testing.T) {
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
	im, got := importSelect(t, c, ImportArcLength, 16)
	if im.Exact || got.Exact || got.Parameter != ImportArcLength {
		t.Fatalf("arc length labeled %q exact=%v", got.Parameter, got.Exact)
	}
	// Checked against the source itself, not the outline it was fitted to.
	if q, _ := MeasureImportFidelity(c, got.Terms, ImportArcLength); got.Check != q {
		t.Fatalf("check %+v, against the source %+v", got.Check, q)
	}
	if len(got.Terms) != len(want.Terms) || got.SampleCount != 1024 {
		t.Fatalf("terms %d != %d at %d samples", len(got.Terms), len(want.Terms), got.SampleCount)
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

// An eligible source takes its own terms, labeled exact, and the check
// against the source reads rounding.
func TestSourceImportTakesExactTerms(t *testing.T) {
	im, r := importSelect(t, loopsUponLoops, ImportSource, 16)
	if !im.Exact || !r.Exact || r.Parameter != ImportSource {
		t.Fatalf("Loops upon loops: exact=%v/%v parameter %q", im.Exact, r.Exact, r.Parameter)
	}
	if im.Fit.Available() != 6 || len(r.Terms) != 6 {
		t.Fatalf("available %d, selected %d; want translation and five terms", im.Fit.Available(), len(r.Terms))
	}
	if r.Terms[0].Frequency != 0 || r.Terms[0].Radius != 0 {
		t.Fatalf("translation first: %+v", r.Terms[0])
	}
	sameCoefficients(t, r.Terms, loopsUponLoops.Terms, 0)
	if r.Check.MaxError > 1e-13*r.Check.Extent || r.Check.Samples != 16381 {
		t.Fatalf("exact terms disagree with their source: %+v", r.Check)
	}
	// Ranked by radius, so a shorter prefix drops the finest loops first.
	_, four := importSelect(t, loopsUponLoops, ImportSource, 4)
	sameCoefficients(t, four.Terms, loopsUponLoops.Terms[:3], 0)
	if math.Abs(four.Check.MaxError-(.042875+.01500625)) > 1e-9 {
		t.Fatalf("four terms leave the two finest radii: %g", four.Check.MaxError)
	}
}

func TestExactTermsMapTheDomain(t *testing.T) {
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
		im, r := importSelect(t, c, ImportSource, 16)
		if !im.Exact {
			t.Fatalf("%s: not exact", tc.name)
		}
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

func TestExactTermsOfLissajousAndRoulettes(t *testing.T) {
	cases := []Curve{
		{Format: "lissajous", Lissajous: Lissajous{AmplitudeX: 2, AmplitudeY: 1, FrequencyX: 3, FrequencyY: 2, Phase: .4}, Max: 2 * math.Pi},
		{Format: "lissajous", Lissajous: Lissajous{AmplitudeX: 1, AmplitudeY: 1, FrequencyX: 2, FrequencyY: 2, Phase: math.Pi / 2}, Max: 2 * math.Pi},
		{Format: "roulette", Roulette: Roulette{Roll: "inside", FixedRadius: 5, Radius: 1, Arm: 1.4, Phase: .3}, Max: 2 * math.Pi},
		{Format: "roulette", Roulette: Roulette{Roll: "outside", FixedRadius: 3, Radius: 1, Arm: .5, Phase: -.2}, Max: 2 * math.Pi},
		// R/r = 5/2 closes over two turns: frequencies 1·2 and −1.5·2.
		{Format: "roulette", Roulette: Roulette{Roll: "inside", FixedRadius: 5, Radius: 2, Arm: 3}, Max: 4 * math.Pi},
	}
	for _, c := range cases {
		im, r := importSelect(t, c, ImportSource, 16)
		if !im.Exact {
			t.Fatalf("%s %+v: not exact", c.Format, c)
		}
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

// A source whose own terms cannot be taken exactly is sampled in its own
// parameter instead, labeled as an approximation, and its error says how
// close that came. Nothing is refused for being inexact.
func TestIneligibleSourcesAreSampledNotExact(t *testing.T) {
	// Twice over the domain, 501 turns 1,002 times, beyond ±1000.
	far := Curve{Format: "fourier", Max: 4 * math.Pi, Terms: []Term{{1, 1, 0}, {501, .0002, 0}}}
	cases := map[string]struct {
		c       Curve
		closeBy float64 // relative error the sampled terms reach
	}{
		"expression": {ripplesBetweenSamples, 1e-13},
		"polar":      {Curve{Format: "polar", R: "2+cos(3*t)", Max: 2 * math.Pi}, 1e-13},
		"too fast":   {far, 1e-4},
		// More than 15 moving terms.
		"many terms": {Curve{Format: "fourier", Max: 2 * math.Pi, Terms: func() []Term {
			var out []Term
			for k := 1; k <= 16; k++ {
				out = append(out, Term{float64(k), 1 / float64(k*k), 0})
			}
			return out
		}()}, .01},
	}
	for name, tc := range cases {
		im, r := importSelect(t, tc.c, ImportSource, 16)
		if im.Exact || r.Exact || r.Parameter != ImportSource {
			t.Errorf("%s: exact=%v parameter %q", name, im.Exact, r.Parameter)
		}
		if r.SampleCount != 4096 {
			t.Errorf("%s: %d samples", name, r.SampleCount)
		}
		if rel := r.Check.MaxError / r.Check.Extent; rel > tc.closeBy || r.Check.Samples != 16381 {
			t.Errorf("%s: relative error %g, want at most %g", name, rel, tc.closeBy)
		}
	}
	// Whole frequencies are a property of the domain: R/r = 5/2 over one
	// turn of the fixed circle does not close, so it waits to be closed.
	open := Curve{Format: "roulette", Roulette: Roulette{Roll: "inside", FixedRadius: 5, Radius: 2, Arm: 3}, Max: 2 * math.Pi}
	if im, err := ImportFourierSource(open, "curve", ImportSource); err != nil || !im.Outline.Open || im.Fit != nil {
		t.Fatalf("an unclosed roulette: %+v, %v", im, err)
	}
}

func TestSourceParameterRecoversTrigonometricSources(t *testing.T) {
	cases := []struct {
		c    Curve
		want []Term
	}{
		{ripplesBetweenSamples, ripplesTerms.Terms},
		{loopsExpression, loopsUponLoops.Terms},
		{loopsUponLoops, loopsUponLoops.Terms},
		{ripplesTerms, ripplesTerms.Terms},
		{Curve{Format: "parametric", X: "cos(t) + 0.002*cos(1000*t)", Y: "sin(t) + 0.002*sin(1000*t)", Max: 2 * math.Pi},
			[]Term{{1, 1, 0}, {1000, .002, 0}}},
	}
	for _, tc := range cases {
		im, r := importSelect(t, tc.c, ImportSource, 16)
		sameCoefficients(t, r.Terms, tc.want, 1e-12)
		if im.Fit.Available() != len(tc.want)+1 {
			t.Fatalf("%s: %d available, want the source's %d terms and translation", tc.c.X+tc.c.Format, im.Fit.Available(), len(tc.want))
		}
		if r.Check.MaxError > 1e-13*r.Check.Extent {
			t.Fatalf("%s: check %+v", tc.c.X+tc.c.Format, r.Check)
		}
	}
}

func TestSourceParameterKeepsStartAndDirection(t *testing.T) {
	for _, reverse := range []bool{false, true} {
		c := ripplesBetweenSamples
		c.Min, c.Max = .7, .7+2*math.Pi
		if reverse {
			c.Min, c.Max = c.Max, c.Min
		}
		_, r := importSelect(t, c, ImportSource, 16)
		source, _ := compileTraversal(c)
		for _, u := range []float64{0, .001, .25, .5} {
			want := source(c.Min + (c.Max-c.Min)*u)
			if got := fourierAt(r.Terms, 2*math.Pi*u); got.Sub(want).Norm() > 1e-11 {
				t.Fatalf("reverse=%v u=%g: %v != %v", reverse, u, got, want)
			}
		}
	}
}

func TestBothParametersStillRefuseGapsAndJumps(t *testing.T) {
	for _, c := range []Curve{
		{Format: "parametric", X: "1/cos(t)", Y: "sin(t)", Max: 2 * math.Pi},
		{Format: "parametric", X: "cos(t) + 0.1*(abs(t-2)/(t-2) - abs(t-4)/(t-4))", Y: "sin(t)", Max: 2 * math.Pi},
	} {
		for _, p := range []string{ImportSource, ImportArcLength} {
			im, err := ImportFourierSource(c, "curve", p)
			if err == nil || im != nil {
				t.Fatalf("%s %s: admitted a discontinuous source", p, c.X)
			}
		}
	}
}

func TestOpenSourceWaitsForAnExplicitClose(t *testing.T) {
	c := Curve{Format: "parametric", X: "cos(t)", Y: "sin(t)", Max: math.Pi}
	for _, p := range []string{ImportSource, ImportArcLength} {
		im, err := ImportFourierSource(c, "curve", p)
		if err != nil || !im.Outline.Open || im.Fit != nil {
			t.Fatalf("%s: open source %+v, %v", p, im, err)
		}
	}
}

// A band too narrow for the source is visible to the independent check:
// the check evaluates the source, not the samples.
func TestImportCheckIsIndependentOfTheFit(t *testing.T) {
	samples, err := sourceSamples(loopsUponLoops, 4096, 4096)
	if err != nil {
		t.Fatal(err)
	}
	narrow, err := fitFourierBand(samples, 64).Select(16)
	if err != nil {
		t.Fatal(err)
	}
	q, err := MeasureImportFidelity(loopsUponLoops, narrow.Terms, ImportSource)
	if err != nil {
		t.Fatal(err)
	}
	// The one missing term turns at constant radius about the rest.
	if math.Abs(q.MaxError-.01500625) > 1e-9 {
		t.Fatalf("band-limited error %g, want the dropped radius", q.MaxError)
	}
}

// Arc length shares no parameter with the source, so its check is a distance
// between the two curves, both ways.
func TestArcLengthCheckIsATwoSidedDistance(t *testing.T) {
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
	// One way alone would miss a fit that covers only part of the source:
	// half a circle traced twice lies on the circle.
	q, err = MeasureImportFidelity(circle, []Term{{0, 0, 0}, {1, 1.5, 0}, {-1, 1.5, 0}}, ImportArcLength)
	if err != nil {
		t.Fatal(err)
	}
	if q.MaxError < 2.9 {
		t.Fatalf("a segment along the diameter: %g", q.MaxError)
	}
	// The other way alone would miss a fit that strays beyond its source:
	// twenty ripples cross the circle forty times, so every source point is
	// near the fit, while the fit's crests stand 0.5 outside.
	q, err = MeasureImportFidelity(circle, []Term{{0, 0, 0}, {1, 3, 0}, {21, .5, 0}}, ImportArcLength)
	if err != nil {
		t.Fatal(err)
	}
	if q.MaxError < .49 {
		t.Fatalf("ripples beyond the circle: %g", q.MaxError)
	}
}

// The check's distance search widens ring by ring around the point's cell
// and stops once no farther cell can hold a nearer segment. It is exact, and
// each query considers only the cells of the rings it reached: a fit far from
// a dense reference, as with few terms, must not cost the whole square of
// every ring it passes.
func TestFitCheckDistanceIsExactAndBounded(t *testing.T) {
	var flower []Vec
	for j := 0; j < 4096; j++ {
		s := 2 * math.Pi * float64(j) / 4096
		r := 1 + .9*math.Cos(12*s)
		flower = append(flower, Vec{r * math.Cos(s), r * math.Sin(s)})
	}
	g := newSegmentGrid(flower)
	brute := func(p Vec) float64 {
		best := math.Inf(1)
		for j := range flower {
			best = math.Min(best, plane.Distance(p, flower[j], flower[(j+1)%len(flower)]))
		}
		return best
	}
	rings := 0
	for j := 0; j < 400; j++ {
		// Inside, across and beyond the reference's box, the center included.
		a, r := 2*math.Pi*float64(j)*.618034, 3*float64(j)/400
		p := Vec{r * math.Cos(a), r * math.Sin(a)}
		d := g.distance(p)
		if d != brute(p) {
			t.Fatalf("distance at %v: %g, brute force %g", p, d, brute(p))
		}
		// The search ends on the first ring whose inner edge is beyond d.
		reach := int(math.Ceil(d/g.cell)) + 1
		rings += (2*reach + 1) * (2*reach + 1)
	}
	// Every query's last ring is within reach. Observed: 0.43 of this bound,
	// against 9.2 when each ring scanned its whole square.
	if g.visits > rings {
		t.Fatalf("the search considered %d cells, more than the %d of the rings it reached", g.visits, rings)
	}
}

func TestSourceParameterTermsAreRankedAndNoiseFree(t *testing.T) {
	im, _ := importSelect(t, loopsExpression, ImportSource, 2)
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

// Samples share the evaluation cap with the outline that admitted the source.
func TestSourceSamplesStayWithinTheEvaluationCap(t *testing.T) {
	if _, err := sourceSamples(ripplesBetweenSamples, 4096, 4095); err == nil || !strings.Contains(err.Error(), "evaluation") {
		t.Fatalf("a sample beyond the remaining evaluations was taken: %v", err)
	}
	if s, err := sourceSamples(ripplesBetweenSamples, 4096, 4096); err != nil || len(s) != 4096 {
		t.Fatalf("exactly the remaining evaluations: %d, %v", len(s), err)
	}
}

// A frequency beyond the samples' reach aliases into the band, where the
// samples cannot see it but the off-grid check does: 1000 sampled 1024 times
// returns as −24.
func TestImportCheckCatchesAliasingTheSamplesHide(t *testing.T) {
	c := Curve{Format: "fourier", Max: 2 * math.Pi, Terms: []Term{{1, 1, 0}, {1000, .002, 0}}}
	samples, err := sourceSamples(c, 1024, 1024)
	if err != nil {
		t.Fatal(err)
	}
	f := fitFourierBand(samples, 256)
	f.check, err = sourceCheck(c, ImportSource)
	if err != nil {
		t.Fatal(err)
	}
	r, err := f.Select(16)
	if err != nil {
		t.Fatal(err)
	}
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
	if r.Check.MaxError < .002 {
		t.Fatalf("the independent check missed the alias: %g", r.Check.MaxError)
	}
}

// Every selection carries its check, of the selected terms alone; the
// reference is evaluated once, at import.
func TestEverySelectionIsChecked(t *testing.T) {
	im, err := ImportFourierSource(loopsExpression, "curve", ImportSource)
	if err != nil {
		t.Fatal(err)
	}
	var previous float64 = math.Inf(1)
	for n := 2; n <= 6; n++ {
		r, err := im.Fit.Select(n)
		if err != nil {
			t.Fatal(err)
		}
		if r.Check.MaxError >= previous {
			t.Fatalf("%d terms: error %g did not fall from %g", n, r.Check.MaxError, previous)
		}
		previous = r.Check.MaxError
	}
	again, _ := im.Fit.Select(3)
	first, _ := im.Fit.Select(3)
	if again.Check != first.Check {
		t.Fatal("the same selection checked differently")
	}
}

// A polygon, drawn or edited, is its own reference: the check is the
// two-sided distance between the fit and the polygon.
func TestPolygonFitsAreCheckedAgainstThePolygon(t *testing.T) {
	square := []Vec{{-1, -1}, {1, -1}, {1, 1}, {-1, 1}}
	f, err := FitFourier(square, true)
	if err != nil {
		t.Fatal(err)
	}
	r, err := f.Select(16)
	if err != nil {
		t.Fatal(err)
	}
	if r.Parameter != ImportArcLength || r.Exact {
		t.Fatalf("polygon labeled %q exact=%v", r.Parameter, r.Exact)
	}
	if math.Abs(r.Check.Extent-math.Sqrt(8)) > 1e-12 || r.Check.Samples != 16381 {
		t.Fatalf("extent %+v", r.Check)
	}
	// Finite sums round the corners: the distance is largest there, beyond
	// any sample residual, and well short of the side.
	if r.Check.MaxError < r.MaxResidual || r.Check.MaxError > .2 || r.Check.RMSError > r.Check.MaxError {
		t.Fatalf("check %+v, sample maximum %g", r.Check, r.MaxResidual)
	}
	two, _ := f.Select(2)
	if two.Check.MaxError <= r.Check.MaxError {
		t.Fatalf("two terms %g, sixteen %g", two.Check.MaxError, r.Check.MaxError)
	}
}

// How many leading terms Lace, Shortening and the root journey can take:
// every frequency within ±64.
func TestSelectionsReportTheirLoopLimit(t *testing.T) {
	if LoopFrequencyLimit != 64 || LaceLoopMaxFrequency != LoopFrequencyLimit {
		t.Fatalf("limit %d, lace %d", LoopFrequencyLimit, LaceLoopMaxFrequency)
	}
	cases := []struct {
		c         Curve
		parameter string
		want      int
	}{
		{loopsUponLoops, ImportSource, 5},
		{ripplesBetweenSamples, ImportSource, 2},
		{loopsUponLoops, ImportArcLength, 16},
	}
	for _, tc := range cases {
		_, r := importSelect(t, tc.c, tc.parameter, 16)
		if r.WithinLoopLimit != tc.want {
			t.Errorf("%v %s: %d, want %d", tc.c.Terms, tc.parameter, r.WithinLoopLimit, tc.want)
		}
		// The count it names is the largest whose frequencies all stay
		// within the limit.
		for n := 2; n <= len(r.Terms); n++ {
			within := true
			for _, term := range r.Terms[:n] {
				within = within && math.Abs(term.Frequency) <= LoopFrequencyLimit
			}
			if within != (n <= r.WithinLoopLimit) {
				t.Errorf("%v %s: %d terms within=%v, limit %d", tc.c.Terms, tc.parameter, n, within, r.WithinLoopLimit)
			}
		}
	}
	// No count stays within when the largest moving term is beyond.
	f := &FourierFit{terms: []Term{{}, {100, 1, 0}, {1, .5, 0}}, scale: 1, band: 1000}
	if r, err := f.Select(3); err != nil || r.WithinLoopLimit != 0 {
		t.Fatalf("%+v, %v", r, err)
	}
}
