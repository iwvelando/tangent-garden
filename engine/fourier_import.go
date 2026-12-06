package engine

import (
	"fmt"
	"math"
	"math/cmplx"
)

// #583 research: three named ways to import a direct base curve into Draw a
// loop, each with the parameter it gives the loop's terms. None stands in for
// another; a representation the source cannot take is refused with its reason.
//
//   - ImportArcLength: the production method. The outline is resampled at
//     equal arc length, so a term's frequency counts turns per perimeter.
//   - ImportSource: uniform samples of the source's own parameter, mapped
//     linearly so its entered start is s = 0 and its end s = 2π.
//   - ImportAnalytic: a Fourier, Lissajous or roulette source's exact terms
//     under the same mapping, refused unless every frequency is whole.
const (
	ImportArcLength = "arc-length"
	ImportSource    = "source"
	ImportAnalytic  = "analytic"
)

// ImportPolicy is one experiment setting. Only the listed values are
// admitted, so every request's work and storage are bounded in advance.
type ImportPolicy struct {
	Representation string      `json:"representation"`
	Caps           OutlineCaps `json:"caps"`
	Samples        int         `json:"samples"`
	Band           int         `json:"band"`
}

var (
	importPoints      = []int{4096, 8192, 16384}
	importEvaluations = []int{32768, 65536, 131072}
	importSamples     = []int{1024, 4096, 16384}
	importBands       = []int{64, 256, 1000}
)

// importNoise is rounding beside a fit's scale. A coefficient this small is
// not a term: kept, it would carry an arbitrary frequency into consumers
// whose admission depends on frequency.
const importNoise = 1e-12

func listed(v int, values []int) bool {
	for _, w := range values {
		if v == w {
			return true
		}
	}
	return false
}

func (p ImportPolicy) validate() error {
	switch {
	case p.Representation != ImportArcLength && p.Representation != ImportSource && p.Representation != ImportAnalytic:
		return fmt.Errorf("choose arc-length, source-parameter or analytic import")
	case !listed(p.Caps.Points, importPoints):
		return fmt.Errorf("outline cap must be 4096, 8192 or 16384 points")
	case !listed(p.Caps.Evaluations, importEvaluations):
		return fmt.Errorf("evaluation cap must be 32768, 65536 or 131072")
	case !listed(p.Samples, importSamples):
		return fmt.Errorf("fitting samples must be 1024, 4096 or 16384")
	case !listed(p.Band, importBands):
		return fmt.Errorf("frequency band must be 64, 256 or 1000")
	case 2*p.Band >= p.Samples:
		return fmt.Errorf("a band of ±%d needs more than %d samples", p.Band, 2*p.Band)
	}
	return nil
}

// FourierImport is one admitted source. Fit is nil while an open source waits
// for an explicit close.
type FourierImport struct {
	Outline        FourierOutline
	Fit            *FourierFit
	Representation string
	// SampleEvaluations are the source evaluations the fit took beyond the
	// outline's; together they stay within the policy's evaluation cap.
	SampleEvaluations int
}

// ImportFourierSource admits a source through the outline procedure at the
// policy's caps, then fits it in the policy's representation.
func ImportFourierSource(c Curve, input string, p ImportPolicy) (*FourierImport, error) {
	if err := p.validate(); err != nil {
		return nil, err
	}
	var analytic []Term
	if p.Representation == ImportAnalytic {
		if input != "curve" && input != "" {
			return nil, fmt.Errorf("Use a direct base curve, not a derived input")
		}
		var err error
		if analytic, err = analyticTerms(c); err != nil {
			return nil, err
		}
	}
	o, err := fourierCurveOutline(c, input, p.Caps)
	if err != nil {
		return nil, err
	}
	im := &FourierImport{Outline: o, Representation: p.Representation}
	if o.Open {
		return im, nil
	}
	switch p.Representation {
	case ImportArcLength:
		im.Fit, err = fitFourierPolygon(o.Points, true, p.Caps.Points, p.Samples, p.Band)
		return im, err
	}
	samples, err := sourceSamples(c, p.Samples, p.Caps.Evaluations-o.Evaluations)
	if err != nil {
		return nil, err
	}
	im.SampleEvaluations = len(samples)
	if p.Representation == ImportSource {
		im.Fit = fitFourierBand(samples, p.Band)
	} else {
		im.Fit = analyticFit(analytic, samples)
	}
	im.Fit.length = o.length()
	return im, nil
}

// compileTraversal admits a descending domain as the outline does: checked
// as ascending, evaluated from the entered start to the entered end.
func compileTraversal(c Curve) (curveFunc, error) {
	if c.Min > c.Max {
		c.Min, c.Max = c.Max, c.Min
	}
	return compile(c)
}

// FitFourierResearch fits a closed polygon, such as an edited import, by arc
// length under a research policy's point cap, samples and band.
func FitFourierResearch(points []Vec, closed bool, p ImportPolicy) (*FourierFit, error) {
	if err := p.validate(); err != nil {
		return nil, err
	}
	return fitFourierPolygon(points, closed, p.Caps.Points, p.Samples, p.Band)
}

func (o FourierOutline) length() float64 {
	var l float64
	for j := 1; j < len(o.Points); j++ {
		l += o.Points[j].Sub(o.Points[j-1]).Norm()
	}
	return l
}

// sourceSamples evaluates the source at sⱼ = 2πj/n, its entered start first,
// with the outline's own coordinate checks.
func sourceSamples(c Curve, n, budget int) ([]Vec, error) {
	if n > budget {
		return nil, fmt.Errorf("source approximation could not be resolved within the evaluation cap: %d samples remain after the outline's evaluations", budget)
	}
	at, err := compileTraversal(c)
	if err != nil {
		return nil, err
	}
	out := make([]Vec, n)
	for j := range out {
		u := float64(j) / float64(n)
		p := at(c.Min*(1-u) + c.Max*u)
		if !p.Valid() {
			return nil, fmt.Errorf("source contains a gap or nonfinite interval; choose a continuous curve")
		}
		if math.Abs(p.X) > 1e5 || math.Abs(p.Y) > 1e5 {
			return nil, fmt.Errorf("source coordinates must be within ±100000")
		}
		out[j] = p
	}
	return out, nil
}

// fitFourierBand projects equally spaced samples onto frequencies within
// ±band by one FFT, then keeps translation first and the terms above
// rounding, ranked as production ranks them.
func fitFourierBand(samples []Vec, band int) *FourierFit {
	n := len(samples)
	f := &FourierFit{samples: samples, band: band}
	origin := samples[0]
	a := make([]complex128, n)
	for j, p := range samples {
		q := p.Sub(origin)
		f.scale = math.Max(f.scale, q.Norm())
		a[j] = complex(q.X, q.Y)
	}
	fft(a)
	var moving []Term
	var dc Term
	for k := -band; k <= band; k++ {
		c := a[(k+n)%n] / complex(float64(n), 0)
		if k == 0 {
			c += complex(origin.X, origin.Y)
			dc = Term{Radius: cmplx.Abs(c)}
			if dc.Radius != 0 {
				dc.Phase = cmplx.Phase(c)
			}
			continue
		}
		if r := cmplx.Abs(c); r > importNoise*f.scale {
			moving = append(moving, Term{Frequency: float64(k), Radius: r, Phase: cmplx.Phase(c)})
		}
	}
	rankFourierTerms(moving)
	f.terms = append([]Term{dc}, moving...)
	return f
}

// analyticFit holds exact terms; its samples serve only Select's residuals.
func analyticFit(terms []Term, samples []Vec) *FourierFit {
	f := &FourierFit{samples: samples, terms: terms, band: 1000}
	for _, p := range samples {
		f.scale = math.Max(f.scale, p.Sub(samples[0]).Norm())
	}
	return f
}

// analyticTerms rewrites a source's own terms on s ∈ [0, 2π]: the source's
// parameter is t = min + (max − min)s/2π, so a term r e^{i(ft + φ)} becomes
// r e^{i(f(max − min)/2π · s + fmin + φ)}. Terms of equal frequency merge.
// Translation comes first, then the moving terms ranked by radius.
func analyticTerms(c Curve) ([]Term, error) {
	if _, err := compileTraversal(c); err != nil {
		return nil, err
	}
	var raw []Term
	switch c.Format {
	case "fourier":
		raw = c.Terms
	case "lissajous":
		// A sin(mt + φ) + iB sin(nt), each sine as two turning vectors.
		l := c.Lissajous
		raw = []Term{
			{l.FrequencyX, l.AmplitudeX / 2, l.Phase - math.Pi/2},
			{-l.FrequencyX, l.AmplitudeX / 2, math.Pi/2 - l.Phase},
			{l.FrequencyY, l.AmplitudeY / 2, 0},
			{-l.FrequencyY, l.AmplitudeY / 2, math.Pi},
		}
	case "roulette":
		g := c.Roulette
		switch g.Roll {
		case "inside":
			k := g.FixedRadius - g.Radius
			raw = []Term{{1, k, 0}, {-k / g.Radius, g.Arm, g.Phase}}
		case "outside":
			k := g.FixedRadius + g.Radius
			raw = []Term{{1, k, 0}, {k / g.Radius, g.Arm, math.Pi + g.Phase}}
		default:
			return nil, fmt.Errorf("analytic terms need a closed roulette; one rolling along a line never returns")
		}
	default:
		return nil, fmt.Errorf("analytic terms need a Fourier, Lissajous or roulette source; use source-parameter or arc-length import")
	}
	scale := (c.Max - c.Min) / (2 * math.Pi)
	type merged struct {
		c     complex128
		count int
		term  Term
	}
	byFrequency := map[float64]*merged{}
	var order []float64
	for k, t := range raw {
		f := t.Frequency * scale
		w := math.Round(f)
		if math.Abs(f-w) > 1e-9*math.Max(1, math.Abs(f)) {
			return nil, fmt.Errorf("analytic terms need whole frequencies over the domain: term %d turns %.6g times", k+1, f)
		}
		if math.Abs(w) > maxFrequency {
			return nil, fmt.Errorf("analytic terms need frequencies within ±1000 over the domain: term %d turns %g times", k+1, w)
		}
		phase := t.Phase
		if c.Min != 0 {
			phase = math.Remainder(t.Phase+t.Frequency*c.Min, 2*math.Pi)
		}
		m := byFrequency[w]
		if m == nil {
			m = &merged{}
			byFrequency[w] = m
			order = append(order, w)
		}
		m.c += cmplx.Rect(t.Radius, phase)
		m.count++
		m.term = Term{Frequency: w, Radius: t.Radius, Phase: phase}
	}
	var dc Term
	var moving []Term
	for _, w := range order {
		m := byFrequency[w]
		term := m.term
		if m.count > 1 {
			term = Term{Frequency: w, Radius: cmplx.Abs(m.c)}
			if term.Radius != 0 {
				term.Phase = cmplx.Phase(m.c)
			}
		}
		if w == 0 {
			dc = term
		} else if term.Radius != 0 {
			moving = append(moving, term)
		}
	}
	if len(moving) == 0 {
		return nil, fmt.Errorf("analytic terms need a source that moves")
	}
	if len(moving)+1 > maxTerms {
		return nil, fmt.Errorf("analytic terms need at most 15 moving terms beside translation; this source has %d", len(moving))
	}
	rankFourierTerms(moving)
	return append([]Term{dc}, moving...), nil
}

// ImportFidelity compares an import with its source, evaluated afresh and
// off every sampling grid. Errors are in model units; Extent is the source's
// bounding-box diagonal.
type ImportFidelity struct {
	MaxError float64 `json:"maxError"`
	RMSError float64 `json:"rmsError"`
	Extent   float64 `json:"extent"`
	Samples  int     `json:"samples"`
}

const fidelitySamples = 16381

// MeasureImportFidelity is the independent check. Source-parameter and
// analytic terms share the source's parameter, so it compares points at equal
// parameters. Arc-length terms share none, so it measures the distance from
// each curve to the other, dense polylines both ways.
func MeasureImportFidelity(c Curve, terms []Term, representation string) (ImportFidelity, error) {
	at, err := compileTraversal(c)
	if err != nil {
		return ImportFidelity{}, err
	}
	n := fidelitySamples
	source, fit := make([]Vec, n), make([]Vec, n)
	var low, high Vec
	for j := range source {
		u := (float64(j) + .3819660112501051) / float64(n)
		if representation == ImportArcLength {
			u = float64(j) / float64(n)
		}
		p := at(c.Min*(1-u) + c.Max*u)
		if !p.Valid() {
			return ImportFidelity{}, fmt.Errorf("source is not finite at a check sample")
		}
		source[j], fit[j] = p, fourierAt(terms, 2*math.Pi*u)
		if j == 0 {
			low, high = p, p
		}
		low = Vec{math.Min(low.X, p.X), math.Min(low.Y, p.Y)}
		high = Vec{math.Max(high.X, p.X), math.Max(high.Y, p.Y)}
	}
	q := ImportFidelity{Extent: high.Sub(low).Norm(), Samples: n}
	var sum float64
	add := func(e float64) {
		q.MaxError = math.Max(q.MaxError, e)
		sum += e * e
	}
	if representation != ImportArcLength {
		for j := range source {
			add(fit[j].Sub(source[j]).Norm())
		}
		q.RMSError = math.Sqrt(sum / float64(n))
		return q, nil
	}
	toFit, toSource := newSegmentGrid(fit), newSegmentGrid(source)
	for j := range source {
		add(toFit.distance(source[j]))
		add(toSource.distance(fit[j]))
	}
	q.RMSError = math.Sqrt(sum / float64(2*n))
	return q, nil
}

// segmentGrid finds the distance from a point to a closed polyline, its
// segments indexed by the cells their bounding boxes cover.
type segmentGrid struct {
	points     []Vec
	low        Vec
	cell       float64
	size       int
	cells      [][]int32
	maxSegment int
}

func newSegmentGrid(points []Vec) *segmentGrid {
	g := &segmentGrid{points: points, size: 128}
	low, high := points[0], points[0]
	for _, p := range points {
		low = Vec{math.Min(low.X, p.X), math.Min(low.Y, p.Y)}
		high = Vec{math.Max(high.X, p.X), math.Max(high.Y, p.Y)}
	}
	g.low = low
	g.cell = math.Max(math.Max(high.X-low.X, high.Y-low.Y)/float64(g.size), 1e-12)
	g.cells = make([][]int32, g.size*g.size)
	for j := range points {
		a, b := points[j], points[(j+1)%len(points)]
		x0, y0 := g.index(Vec{math.Min(a.X, b.X), math.Min(a.Y, b.Y)})
		x1, y1 := g.index(Vec{math.Max(a.X, b.X), math.Max(a.Y, b.Y)})
		for x := x0; x <= x1; x++ {
			for y := y0; y <= y1; y++ {
				g.cells[y*g.size+x] = append(g.cells[y*g.size+x], int32(j))
			}
		}
	}
	return g
}

func (g *segmentGrid) index(p Vec) (int, int) {
	clamp := func(v float64) int { return max(0, min(g.size-1, int(math.Floor(v)))) }
	return clamp((p.X - g.low.X) / g.cell), clamp((p.Y - g.low.Y) / g.cell)
}

func (g *segmentGrid) distance(p Vec) float64 {
	cx, cy := g.index(p)
	// A point outside the grid is at least its distance to the box away
	// from every cell; the ring search below still visits them all.
	best := math.Inf(1)
	for ring := 0; ring < 2*g.size; ring++ {
		for x := cx - ring; x <= cx+ring; x++ {
			for y := cy - ring; y <= cy+ring; y++ {
				if x < 0 || y < 0 || x >= g.size || y >= g.size || max(abs(x-cx), abs(y-cy)) != ring {
					continue
				}
				for _, j := range g.cells[y*g.size+x] {
					a, b := g.points[j], g.points[(int(j)+1)%len(g.points)]
					best = math.Min(best, plane.Distance(p, a, b))
				}
			}
		}
		// Cells beyond this ring are at least ring whole cells from p's cell.
		if best <= float64(ring)*g.cell {
			break
		}
	}
	return best
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
