package engine

import (
	"fmt"
	"math"
	"math/cmplx"
)

// Use current curve fits a closed source in one of two named parameters.
// Neither stands in for the other.
//
//   - ImportSource, the default: the source's own parameter, mapped linearly
//     so its entered start is s = 0 and its end s = 2π. A Fourier, Lissajous
//     or roulette source whose terms map to whole frequencies within ±1000,
//     at most 15 of them moving, keeps those terms exactly. Any other source
//     is sampled importSamples times and projected onto ±importBand.
//   - ImportArcLength: the outline resampled at equal arc length, as a drawn
//     outline is (FitFourier), so a term's frequency counts turns per
//     perimeter.
const (
	ImportSource    = "source"
	ImportArcLength = "arc-length"
)

const (
	importSamples = 4096
	importBand    = maxFrequency
)

// importNoise is rounding beside a fit's scale. A coefficient this small is
// not a term: kept, it would carry an arbitrary frequency into consumers
// whose admission depends on frequency.
const importNoise = 1e-12

// LoopFrequencyLimit is the fastest term Lace, Shortening and the root
// journey admit. Each still applies its own admission; a selection reports
// how many of its leading terms stay within it.
const LoopFrequencyLimit = 64

// FourierImport is one admitted source. Fit is nil while an open source waits
// for an explicit close.
type FourierImport struct {
	Outline FourierOutline
	Fit     *FourierFit
	// Exact reports the source's own terms, rewritten on the fitted
	// parameter, rather than sampled ones.
	Exact bool
}

// ImportFourierSource admits a source through the outline procedure, then
// fits it in the named parameter.
func ImportFourierSource(c Curve, input, parameter string) (*FourierImport, error) {
	if parameter != ImportSource && parameter != ImportArcLength {
		return nil, fmt.Errorf("choose the source's own parameter or arc length")
	}
	o, err := FourierCurveOutline(c, input)
	if err != nil {
		return nil, err
	}
	im := &FourierImport{Outline: o}
	if o.Open {
		return im, nil
	}
	check, err := sourceCheck(c, parameter)
	if err != nil {
		return nil, err
	}
	if parameter == ImportArcLength {
		if im.Fit, err = FitFourier(o.Points, true); err != nil {
			return nil, err
		}
		im.Fit.check = check
		return im, nil
	}
	samples, err := sourceSamples(c, importSamples, FourierOutlineMaxEvaluations-o.Evaluations)
	if err != nil {
		return nil, err
	}
	if exact, err := analyticTerms(c); err == nil {
		im.Fit, im.Exact = analyticFit(exact, samples), true
	} else {
		im.Fit = fitFourierBand(samples, importBand)
	}
	im.Fit.parameter, im.Fit.check, im.Fit.length = ImportSource, check, o.length()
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

func (o FourierOutline) length() float64 {
	var l float64
	for j := 1; j < len(o.Points); j++ {
		l += o.Points[j].Sub(o.Points[j-1]).Norm()
	}
	return l
}

// sourceSamples evaluates the source at sⱼ = 2πj/n, its entered start first,
// with the outline's own coordinate checks, within the evaluations the
// outline left.
func sourceSamples(c Curve, n, budget int) ([]Vec, error) {
	if n > budget {
		return nil, fmt.Errorf("source approximation could not be resolved within %d evaluations", FourierOutlineMaxEvaluations)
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
			return nil, fmt.Errorf(fourierOutlineDiscontinuity)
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
// rounding, ranked as FitFourier ranks them.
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
	f := &FourierFit{samples: samples, terms: terms, band: importBand, exact: true}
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
			return nil, fmt.Errorf("exact terms need a closed roulette; one rolling along a line never returns")
		}
	default:
		return nil, fmt.Errorf("exact terms need a Fourier, Lissajous or roulette source")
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
			return nil, fmt.Errorf("exact terms need whole frequencies over the domain: term %d turns %.6g times", k+1, f)
		}
		if math.Abs(w) > maxFrequency {
			return nil, fmt.Errorf("exact terms need frequencies within ±1000 over the domain: term %d turns %g times", k+1, w)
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
		return nil, fmt.Errorf("exact terms need a source that moves")
	}
	if len(moving)+1 > maxTerms {
		return nil, fmt.Errorf("exact terms need at most 15 moving terms beside translation; this source has %d", len(moving))
	}
	rankFourierTerms(moving)
	return append([]Term{dc}, moving...), nil
}

// ImportFidelity compares a selection with what it was fitted to, evaluated
// afresh and off every fitting grid. Errors are in model units; Extent is the
// reference's bounding-box diagonal.
type ImportFidelity struct {
	MaxError float64 `json:"maxError"`
	RMSError float64 `json:"rmsError"`
	Extent   float64 `json:"extent"`
	Samples  int     `json:"samples"`
}

// fidelitySamples is prime, so its grid meets no power-of-two fitting grid
// but at zero, and the source-parameter check is offset from that too.
const (
	fidelitySamples = 16381
	fidelityOffset  = .3819660112501051
)

// fitCheck is a fit's reference, evaluated once when the fit is made. Terms
// fitted in the source's own parameter are compared at equal parameters.
// Arc-length terms share no parameter with what they fit, so they are
// compared by distance, from each curve to the other.
type fitCheck struct {
	points []Vec
	extent float64
	// grid holds the reference for distances; nil compares parameters.
	grid *segmentGrid
}

// sourceCheck evaluates the source at the check's parameters.
func sourceCheck(c Curve, parameter string) (*fitCheck, error) {
	at, err := compileTraversal(c)
	if err != nil {
		return nil, err
	}
	points := make([]Vec, fidelitySamples)
	for j := range points {
		p := at(c.Min*(1-checkAt(j, parameter)) + c.Max*checkAt(j, parameter))
		if !p.Valid() {
			return nil, fmt.Errorf(fourierOutlineDiscontinuity)
		}
		points[j] = p
	}
	return newFitCheck(points, parameter == ImportArcLength), nil
}

// polygonCheck is a closed polygon's own reference, fitted by arc length.
func polygonCheck(points []Vec) *fitCheck {
	return newFitCheck(points, true)
}

func newFitCheck(points []Vec, distance bool) *fitCheck {
	low, high := points[0], points[0]
	for _, p := range points {
		low = Vec{math.Min(low.X, p.X), math.Min(low.Y, p.Y)}
		high = Vec{math.Max(high.X, p.X), math.Max(high.Y, p.Y)}
	}
	q := &fitCheck{points: points, extent: high.Sub(low).Norm()}
	if distance {
		q.grid = newSegmentGrid(points)
	}
	return q
}

// checkAt is the normalized parameter of check point j.
func checkAt(j int, parameter string) float64 {
	if parameter == ImportArcLength {
		return float64(j) / fidelitySamples
	}
	return (float64(j) + fidelityOffset) / fidelitySamples
}

func (q *fitCheck) measure(terms []Term) ImportFidelity {
	n := fidelitySamples
	r := ImportFidelity{Extent: q.extent, Samples: n}
	var sum float64
	add := func(e float64) {
		r.MaxError = math.Max(r.MaxError, e)
		sum += e * e
	}
	if q.grid == nil {
		for j, p := range q.points {
			add(fourierAt(terms, 2*math.Pi*checkAt(j, ImportSource)).Sub(p).Norm())
		}
		r.RMSError = math.Sqrt(sum / float64(len(q.points)))
		return r
	}
	fit := make([]Vec, n)
	for j := range fit {
		fit[j] = fourierAt(terms, 2*math.Pi*checkAt(j, ImportArcLength))
	}
	toFit := newSegmentGrid(fit)
	for _, p := range q.points {
		add(toFit.distance(p))
	}
	for _, p := range fit {
		add(q.grid.distance(p))
	}
	r.RMSError = math.Sqrt(sum / float64(len(q.points)+n))
	return r
}

// MeasureImportFidelity is the independent check of terms imported from a
// source in the named parameter.
func MeasureImportFidelity(c Curve, terms []Term, parameter string) (ImportFidelity, error) {
	q, err := sourceCheck(c, parameter)
	if err != nil {
		return ImportFidelity{}, err
	}
	return q.measure(terms), nil
}

// segmentGrid finds the distance from a point to a closed polyline, its
// segments indexed by the cells their bounding boxes cover.
type segmentGrid struct {
	points []Vec
	low    Vec
	cell   float64
	size   int
	cells  [][]int32
	// visits counts the cells distance has considered, for its work bound.
	visits int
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
	best := math.Inf(1)
	visit := func(x, y int) {
		g.visits++
		cell := g.cells[y*g.size+x]
		if len(cell) == 0 {
			return
		}
		// A cell wholly farther than the nearest segment yet can hold none
		// nearer: any part of a segment within it is no nearer than that.
		// The slack keeps rounding of the cell's edges from skipping one.
		dx := max(0, g.low.X+float64(x)*g.cell-p.X, p.X-g.low.X-float64(x+1)*g.cell)
		dy := max(0, g.low.Y+float64(y)*g.cell-p.Y, p.Y-g.low.Y-float64(y+1)*g.cell)
		if reach := best + 1e-9*g.cell; dx*dx+dy*dy > reach*reach {
			return
		}
		for _, j := range cell {
			a, b := g.points[j], g.points[(int(j)+1)%len(g.points)]
			best = math.Min(best, plane.Distance(p, a, b))
		}
	}
	// Ring r is the edge of the square of cells within r of p's cell, clipped
	// to the grid; a point outside the grid starts from the nearest cell.
	for ring := 0; ring < g.size; ring++ {
		x0, x1 := max(0, cx-ring), min(g.size-1, cx+ring)
		y0, y1 := max(0, cy-ring), min(g.size-1, cy+ring)
		if ring == 0 {
			visit(cx, cy)
		}
		for x := x0; ring > 0 && x <= x1; x++ {
			if cy-ring >= 0 {
				visit(x, cy-ring)
			}
			if cy+ring < g.size {
				visit(x, cy+ring)
			}
		}
		for y := max(y0, cy-ring+1); ring > 0 && y <= min(y1, cy+ring-1); y++ {
			if cx-ring >= 0 {
				visit(cx-ring, y)
			}
			if cx+ring < g.size {
				visit(cx+ring, y)
			}
		}
		// Cells beyond this ring are at least ring whole cells from p's cell.
		if best <= float64(ring)*g.cell {
			break
		}
	}
	return best
}
