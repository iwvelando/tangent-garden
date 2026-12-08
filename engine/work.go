package engine

import (
	"math"
	"strconv"

	"tangentgarden/engine/expr"
)

// Admission by work (docs/mathematics.md, Admission by work). A sampled
// study's work is its evaluations of the base curve, each weighted by what
// one evaluation of that curve costs, and the work its curve does beside
// them. The estimate is counted from the request, never timed, and made
// before any work: a study whose uniform samples are estimated above
// maxWork is refused by its samples, naming the most it admits. Refinement
// between samples then spends what maxWork leaves, counting the base's
// evaluations, and stops early when they run out.

// MaxWork bounds a study's work, in evaluations of a short expression
// curve (about 16 ns natively): about 2.6 s natively and 11 s in an
// iPhone's WebAssembly, by #585's composed study (the catacaustic of a
// 16-pursuer chase's pedal), whose 2,048 samples estimate 66 million and
// took 3.4 s there. It admits every ordinary study at 32,768 samples
// (TestWorkAdmitsOrdinaryStudies).
const MaxWork = 160_000_000

// MaxFamilyWork bounds an engraving's members' work, summed: eight
// studies', about two minutes on a desktop or an iPhone. An engraving is a
// choice to wait for, whose progress is shown and which can be stopped, so
// it may take far longer than one study, but not without bound.
const MaxFamilyWork = 8 * MaxWork

// maxWork is MaxWork, lowered by tests.
var maxWork float64 = MaxWork

// workOverhead is a study's fixed evaluations, in samples' worth: the
// closure and break searches, and an inversion's or rolling curve's setup,
// at most 218 measured.
const workOverhead = 512

// chainEvaluations is the base's evaluations per uniform sample, by
// construction (an envelope by its family), on the curve itself, on a
// derived input other than the evolute, and on the evolute, the most
// TestWorkBoundsEvaluations measures. The sample loop evaluates the base at
// the sample, its five-point stencil and, for a construction that needs a
// derivative, the half step's stencil: 11 evaluations. A construction on
// the curve adds its own; on a derived input, every evaluation of the
// input evaluates the base and its stencil again, about six times as many
// (eight and a half for the evolute, whose half step shares three points).
// Zero marks an input the construction refuses.
var chainEvaluations = map[string][3]float64{
	"evolute":         {11, 77, 0},
	"pedal":           {11, 77, 106},
	"contrapedal":     {11, 77, 99},
	"orthotomic":      {11, 77, 99},
	"inversion":       {7, 78, 98},
	"offset":          {21, 137, 179},
	"rolling":         {21, 137, 177},
	"envelope angle":  {11, 77, 106},
	"envelope chord":  {22, 143, 185},
	"envelope circle": {21, 137, 181},
	"involute":        {31, 197, 259},
	"catacaustic":     {60, 371, 0},
	"diacaustic":      {95, 581, 0},
}

// perSample is the base evaluations per uniform sample.
func (q Request) perSample() float64 {
	kind := q.Kind
	if kind == "envelope" {
		kind += " " + q.Envelope.Mode
	}
	chain, ok := chainEvaluations[kind]
	if !ok {
		chain = chainEvaluations["diacaustic"]
	}
	switch {
	case !composed(q.Input):
		return chain[0]
	case q.Input == "evolute":
		return math.Max(chain[2], 9*chain[0]+11)
	}
	return chain[1]
}

// evaluations bounds the base evaluations q's uniform samples make.
func (q Request) evaluations() float64 {
	return q.perSample() * float64(q.Samples+workOverhead)
}

// shortClosures is the closures one evaluation of a short expression curve
// may call and still count as one: #587 measured an evaluation's time
// growing with its closures, about 2 ns each natively, and set the weight
// at a twelfth of them, which leaves every preset's curve weighing one
// short evaluation where it did.
const shortClosures = 12

// evaluationCost is one evaluation of the base in evaluations of a short
// expression curve, measured natively: an expression's compiled closures
// over shortClosures (a polar r twice, as the curve evaluates it twice; a
// Cartesian curve's y alone), a Fourier curve's terms, a pursuit's
// Dormand–Prince step over every pursuer (65 ns each), and a field
// trajectory's step (about 95 ns). An expression the parser refuses counts
// as one, for compiling to refuse by name.
func (c Curve) evaluationCost() float64 {
	switch c.Format {
	case "parametric", "cartesian", "polar":
		closures := 0
		count := func(s string) {
			if n, err := expr.CurveClosures(s, c.A); err == nil {
				closures += n
			}
		}
		switch c.Format {
		case "parametric":
			count(c.X)
			count(c.Y)
		case "cartesian":
			count(c.Y)
		case "polar":
			count(c.R)
			closures *= 2
		}
		return math.Max(1, float64(closures)/shortClosures)
	case "fourier":
		return math.Max(1, math.Ceil(float64(len(c.Terms))/4))
	case "pursuit":
		return 4 * float64(len(c.Pursuit.Pursuers))
	case "field":
		return 6
	}
	return 1
}

// generation is the work a curve does beside its own evaluations: at each
// sample, recording every pursuer or every seed's trajectory, and once,
// integrating within its step budget: a pursuit twice, for the base and
// for the paths, and a field once per seed and once for the base.
func (c Curve) generation() (perSample, once float64) {
	cost := c.evaluationCost()
	switch c.Format {
	case "pursuit":
		return cost, 2 * float64(maxChaseSteps) * cost
	case "field":
		seeds := float64(len(c.Field.Seeds))
		return seeds * cost, (seeds + 1) * float64(maxFieldSteps) * cost
	}
	return 0, 0
}

// base is the curve whose evaluations are counted: a given curve counts as
// an expression.
func (q Request) base() Curve {
	curve := q.Curve
	if q.given != nil {
		curve.Format = "parametric"
	}
	return curve
}

// work is the estimated work of q's uniform samples, in evaluations of a
// short expression curve.
func (q Request) work() float64 {
	if q.Curve.Format == "implicit" || q.Curve.Format == "attractor" {
		return 0
	}
	curve := q.base()
	each, once := curve.generation()
	return curve.evaluationCost()*q.evaluations() + each*float64(q.Samples) + once
}

// Work is q's estimated work, in evaluations of a short expression curve:
// what admission weighs against MaxWork, before any refinement. A level set
// or an attractor's density is bounded by its own grid and iterates, and
// counts nothing. Studies drawn together are admitted by the sum of their
// Work: an engraving's members within MaxFamilyWork, and an atlas's
// variants within MaxWork (docs/mathematics.md, Admission by work).
func Work(q Request) float64 {
	return q.work()
}

// counted wraps f to count its evaluations, and gives refinement's stop:
// true once the base's evaluations, weighted with the curve's other work,
// reach maxWork. Refinement asks it between pieces, so it can overrun by a
// piece's evaluations (refine.RefineUntil).
func (q Request) counted(f curveFunc) (curveFunc, func() bool, *float64) {
	curve := q.base()
	each, once := curve.generation()
	allowed := (maxWork - once - each*float64(q.Samples)) / curve.evaluationCost()
	n := new(float64)
	return func(t float64) Vec { *n++; return f(t) }, func() bool { return *n >= allowed }, n
}

// admitWork refuses a study whose estimated work exceeds maxWork, naming
// the most samples it admits: work grows with the samples, so the largest
// count whose work is within maxWork. A curve its own validation refuses
// is left for compiling to refuse by name.
func (q Request) admitWork() error {
	switch c := q.Curve; {
	case q.given != nil:
	case c.Format == "pursuit" && c.Pursuit.validate() != nil,
		c.Format == "field" && c.Field.validate() != nil,
		c.Format == "fourier" && validateTerms(c.Terms) != nil:
		return nil
	}
	if q.work() <= maxWork {
		return nil
	}
	at := func(n int) float64 { r := q; r.Samples = n; return r.work() }
	lo, hi := 0, q.Samples
	for lo+1 < hi {
		mid := (lo + hi) / 2
		if at(mid) <= maxWork {
			lo = mid
		} else {
			hi = mid
		}
	}
	return fieldErr("samples", "this curve, input and construction admit at most %s samples", grouped(lo))
}

// grouped writes a count with thousands separators.
func grouped(n int) string {
	s := strconv.Itoa(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}
