package engine

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"testing"
	"time"
)

// Admission by work (docs/mathematics.md, Admission by work). The
// expectations are measured: every evaluation of the base curve a computed
// study makes is counted by computing it on the base as given, so the
// count includes the input's stencils, the construction's, refinement and
// the study's fixed overhead.

// workPreset is a preset's request by title.
func workPreset(t *testing.T, title string) Request {
	t.Helper()
	for _, p := range loadPresets(t) {
		if p.Title == title {
			return p.Config
		}
	}
	t.Fatalf("no preset %q", title)
	return Request{}
}

// workChase is "Seven pursuers & an evolute" with 16 pursuers on the unit
// circle, the costliest pursuit the engine admits.
func workChase(t *testing.T) Request {
	t.Helper()
	q := workPreset(t, "Seven pursuers & an evolute")
	q.Curve.Pursuit.Pursuers = nil
	for k := range maxPursuers {
		a := 2 * math.Pi * float64(k) / maxPursuers
		q.Curve.Pursuit.Pursuers = append(q.Curve.Pursuit.Pursuers, Pursuer{math.Cos(a), math.Sin(a), 1})
	}
	return q
}

// workComposed is #585's composed study: the catacaustic, under a point
// light, of the pedal of the 16-pursuer chase.
func workComposed(t *testing.T, samples int) Request {
	t.Helper()
	q := workChase(t)
	q.Kind, q.Input, q.Source, q.Samples = "catacaustic", "pedal", workPreset(t, "Light inside a circle").Source, samples
	return q
}

// countEvaluations computes q on its own base curve, counting every
// evaluation of it.
func countEvaluations(t *testing.T, q Request) (int, Result, error) {
	t.Helper()
	f, err := q.compiled()
	if err != nil {
		return 0, Result{}, err
	}
	calls := 0
	r, err := ComputeOn(q, func(u float64) Vec { calls++; return f(u) })
	return calls, r, err
}

var workInputs = []string{"curve", "evolute", "pedal", "contrapedal", "orthotomic", "offset"}

// The estimate bounds the evaluations of the base each study's uniform
// samples make, and is not loose: within twice the count plus its fixed
// allowance where every sample has a construction (a degenerate input,
// such as a circle's evolute, skips the construction). Every preset's curve
// under every input its construction admits, at 64 and 512 samples, with
// the first of each construction and curve format at 4,096 too, and the
// costliest pursuit under every construction and input. More would count
// the same chains again: under race detection this is already one of the
// suite's longest tests.
func TestWorkBoundsEvaluations(t *testing.T) {
	type study struct {
		name    string
		q       Request
		samples []int
	}
	var corpus []study
	chase := workChase(t)
	// The pursuit under each preset's construction, once per kind of
	// construction and stack, at fewer samples: each evaluation is costly.
	kinds, large := map[string]bool{}, map[string]bool{}
	for _, p := range loadPresets(t) {
		if p.Config.Curve.Format == "implicit" || p.Config.Curve.Format == "attractor" {
			continue
		}
		kind := fmt.Sprint(p.Config.Kind, p.Config.Stack.Enabled, p.Config.Envelope.Mode, p.Config.Rolling.Shape)
		samples := []int{64, 512}
		if chain := kind + p.Config.Curve.Format; !large[chain] {
			large[chain] = true
			samples = append(samples, 4096)
		}
		corpus = append(corpus, study{p.Title, p.Config, samples})
		if kinds[kind] {
			continue
		}
		kinds[kind] = true
		q := chase
		q.Kind, q.Source, q.NIncident, q.NTransmitted = p.Config.Kind, p.Config.Source, p.Config.NIncident, p.Config.NTransmitted
		q.Envelope, q.Rolling, q.Inversion, q.Stack, q.Distance, q.Pole, q.Circles = p.Config.Envelope, p.Config.Rolling, p.Config.Inversion, p.Config.Stack, p.Config.Distance, p.Config.Pole, p.Config.Circles
		corpus = append(corpus, study{"16 pursuers, " + p.Title + "'s construction", q, []int{64, 256}})
	}
	checked := 0
	for _, s := range corpus {
		for _, input := range workInputs {
			for _, n := range s.samples {
				{
					q := s.q
					q.Input, q.Adaptive, q.View, q.Samples = input, false, nil, n
					q.Lines = min(s.q.Lines, n)
					if validateInput(q.Input, q.Kind, q.Pole) != nil || q.Kind == "offset" && q.Stack.Enabled && q.Stack.validate(q.Samples) != nil {
						continue
					}
					calls, r, err := countEvaluations(t, q)
					if err != nil {
						continue
					}
					checked++
					bound := q.evaluations()
					if float64(calls) > bound {
						t.Errorf("%s, %s input, %d samples: %d evaluations, estimated %.0f", s.name, input, q.Samples, calls, bound)
					}
					if r.Invalid == 0 && bound > 2*float64(calls)+workOverhead*q.perSample() {
						t.Errorf("%s, %s input, %d samples: estimated %.0f for %d evaluations", s.name, input, q.Samples, bound, calls)
					}
				}
			}
		}
	}
	if checked < 500 {
		t.Errorf("only %d studies checked", checked)
	}
}

// A ray's reason for having no contact costs no evaluation of its own: a flat
// glass face, whose every ray has one, stays within the estimate with a ray
// at every sample (#772).
func TestWorkBoundsRaysWithoutAContact(t *testing.T) {
	q := request("diacaustic", "t", "t/3+4", -1, 1)
	q.Source = Source{Kind: "parallel", Angle: -90}
	q.NIncident, q.NTransmitted = 1, 1.5
	q.Distance = 0.2
	for _, input := range []string{"curve", "offset"} {
		q.Input, q.Samples, q.Lines = input, 2048, 2048
		calls, r, err := countEvaluations(t, q)
		if err != nil {
			t.Fatal(err)
		}
		parallel := 0
		for _, ray := range r.Rays {
			if ray.Contact == ContactParallel {
				parallel++
			}
		}
		if parallel < 2000 {
			t.Errorf("%s: only %d of %d rays are parallel", input, parallel, len(r.Rays))
		}
		if bound := q.evaluations(); float64(calls) > bound {
			t.Errorf("%s: %d evaluations, estimated %.0f", input, calls, bound)
		}
	}
}

var admitsAtMost = regexp.MustCompile(`at most ([0-9,]+) samples`)

// The composed study #585 measured past the client's limit is refused
// before any work, by samples, naming the most it admits, which is admitted
// while one more is not. Refusal takes no time against computing even the
// admitted maximum's smallest part.
func TestWorkRefusesComposedStudies(t *testing.T) {
	start := time.Now()
	if _, err := Compute(workComposed(t, 2048)); err != nil {
		t.Fatalf("2,048 samples refused: %v", err)
	}
	admitted := time.Since(start)
	for _, n := range []int{8192, 32768} {
		start := time.Now()
		_, err := Compute(workComposed(t, n))
		refused := time.Since(start)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "samples" {
			t.Fatalf("%d samples: %v, want a samples error", n, err)
		}
		m := admitsAtMost.FindStringSubmatch(err.Error())
		if m == nil {
			t.Fatalf("%d samples: %q names no maximum", n, err)
		}
		most, _ := strconv.Atoi(regexp.MustCompile(`,`).ReplaceAllString(m[1], ""))
		if refused > admitted/20 {
			t.Errorf("%d samples: refused after %v, against %v to compute 2,048", n, refused, admitted)
		}
		if most < 2048 || most >= 8192 {
			t.Errorf("%d samples: admits at most %d", n, most)
		}
		if w := workComposed(t, most).work(); w > MaxWork {
			t.Errorf("the named maximum, %d, estimates %.0f", most, w)
		}
		if w := workComposed(t, most+1).work(); w <= MaxWork {
			t.Errorf("one more than the named maximum, %d, estimates %.0f", most+1, w)
		}
	}
}

// Ordinary studies stay admitted: every preset as it opens, with
// refinement off and on, and at the sample ceiling the costliest pursuit
// under its own construction, refinement off and on, Loops upon loops
// refined, and the pendulum's 16 seeds. Every construction under every
// input on the costliest pursuit, refined, admits at least the 64-sample
// floor, so a refusal always names a usable maximum.
func TestWorkAdmitsOrdinaryStudies(t *testing.T) {
	for _, p := range loadPresets(t) {
		for _, adaptive := range []bool{false, true} {
			q := p.Config
			q.Adaptive = adaptive
			if w := q.work(); w > MaxWork {
				t.Errorf("%s (refined %v): estimated %.0f", p.Title, adaptive, w)
			}
		}
	}
	loops := workPreset(t, "Loops upon loops")
	loops.Samples, loops.Adaptive = 32768, true
	pendulum := workPreset(t, "Pendulum phase portrait")
	pendulum.Samples = 32768
	for k := len(pendulum.Curve.Field.Seeds); k < maxSeeds; k++ {
		pendulum.Curve.Field.Seeds = append(pendulum.Curve.Field.Seeds, Seed{X: 2.5 * math.Cos(float64(k)), Y: 2.5 * math.Sin(float64(k))})
	}
	ordinary := map[string]Request{"Loops upon loops, refined": loops, "the pendulum with 16 seeds": pendulum}
	for _, adaptive := range []bool{false, true} {
		q := workChase(t)
		q.Samples, q.Adaptive = 32768, adaptive
		ordinary[fmt.Sprintf("16 pursuers and an evolute, refined %v", adaptive)] = q
	}
	for name, q := range ordinary {
		if _, err := Compute(q); err != nil {
			t.Errorf("%s at 32,768 samples: %v", name, err)
		}
	}
	for _, p := range loadPresets(t) {
		for _, input := range workInputs {
			q := workChase(t)
			q.Kind, q.Input, q.Pole, q.Adaptive, q.Samples = p.Config.Kind, input, p.Config.Pole, true, 64
			q.Stack, q.Envelope = p.Config.Stack, p.Config.Envelope
			if validateInput(q.Input, q.Kind, q.Pole) != nil {
				continue
			}
			if w := q.work(); w > MaxWork {
				t.Errorf("%s under %s input, refined, at 64 samples: estimated %.0f", q.Kind, input, w)
			}
		}
	}
}

// Refinement spends what the work leaves and stops there. Under a budget
// lowered to two million, the parabola's diacaustic on its offset, refined
// at 512 samples (595,968 estimated for its samples, and about 2.2 million
// with refinement), is admitted, and its refinement stops early, says so,
// and spends the budget and at most one scanned piece more. Every preset
// refined under the real budget is never stopped.
func TestWorkStopsRefinement(t *testing.T) {
	q := workPreset(t, "Through a parabola")
	q.Input, q.Samples, q.Adaptive = "offset", 512, true
	saved := maxWork
	maxWork = 2_000_000
	r, err := Compute(q)
	maxWork = saved
	if err != nil {
		t.Fatal(err)
	}
	if !r.Adaptive.Derived.Stopped || r.Adaptive.Base.Stopped {
		t.Errorf("stopped: derived %v, base %v", r.Adaptive.Derived.Stopped, r.Adaptive.Base.Stopped)
	}
	if overrun := 1024 * q.perSample(); r.evaluations < 2_000_000 || r.evaluations > 2_000_000+overrun {
		t.Errorf("refinement spent %.0f base evaluations, against 2,000,000", r.evaluations)
	}
	// Each evaluation of a 16-term Fourier curve counts four, so a quarter
	// as many spend the same budget.
	q = workPreset(t, "Through a parabola")
	q.Input, q.Samples, q.Adaptive = "offset", 512, true
	q.Curve = Curve{Format: "fourier", Min: 0, Max: 2 * math.Pi, A: 1}
	for k := range maxTerms {
		q.Curve.Terms = append(q.Curve.Terms, Term{Frequency: float64(k + 1), Radius: 1 / float64((k+1)*(k+1))})
	}
	maxWork = 4_000_000
	r, err = Compute(q)
	maxWork = saved
	if err != nil {
		t.Fatal(err)
	}
	if overrun := 1024 * q.perSample(); !r.Adaptive.Derived.Stopped || r.evaluations < 1_000_000 || r.evaluations > 1_000_000+overrun {
		t.Errorf("the Fourier curve: stopped %v after %.0f base evaluations, against 1,000,000", r.Adaptive.Derived.Stopped, r.evaluations)
	}
	for _, p := range loadPresets(t) {
		q := p.Config
		q.Adaptive = true
		r, err := Compute(q)
		if err != nil || r.Adaptive == nil {
			continue
		}
		for _, path := range append([]*RefinedPath{r.Adaptive.Base, r.Adaptive.Input, r.Adaptive.Derived}, r.Adaptive.Family...) {
			if path != nil && path.Stopped {
				t.Errorf("%s: refinement stopped", p.Title)
			}
		}
	}
}

// A pursuit's base curve is evaluated millions of times by a composed
// study, one Dormand–Prince step each, and allocates nothing: before #588
// it built every pursuer's position to return one, 256 bytes for 16
// pursuers, 580 MB at the composed study's 5,994 samples, which an iPhone's
// WebAssembly held as 1 GB of engine memory. The point is the chase's own.
func TestPursuitBaseAllocatesNothing(t *testing.T) {
	q := workChase(t)
	f, err := q.compiled()
	if err != nil {
		t.Fatal(err)
	}
	c := newChase(q.Curve.Pursuit, q.Curve.Min, q.Curve.Max, chaseTolerance)
	for _, u := range []float64{q.Curve.Min, 0.37 * q.Curve.Max, q.Curve.Max} {
		if ps, ok := c.at(u); ok && f(u) != ps[0] {
			t.Errorf("t = %v: base %v, the chase's first pursuer %v", u, f(u), ps[0])
		}
	}
	u := 0.0
	if n := testing.AllocsPerRun(100, func() { u += 1e-3; f(u) }); n != 0 {
		t.Errorf("an evaluation allocates %v times", n)
	}
}

// harmonicSum is a sum of terms one sine or cosine each,
// 1/k·fn(k·t + k·shift) for k from 1 to terms.
func harmonicSum(fn string, terms int, shift float64) string {
	s := ""
	for k := 1; k <= terms; k++ {
		if k > 1 {
			s += "+"
		}
		s += fmt.Sprintf("%.3f*%s(%d*t+%.2f)", 1/float64(k), fn, k, shift*float64(k))
	}
	return s
}

// workHarmonic is #587's long formula: the diacaustic of the pedal of a
// 40-term harmonic sum in each coordinate (1,660 characters), in "Through a
// parabola"'s light, unrefined.
func workHarmonic(t *testing.T, samples int) Request {
	t.Helper()
	q := workPreset(t, "Through a parabola")
	q.Curve.X, q.Curve.Y, q.Curve.A = harmonicSum("cos", 40, 0.1), harmonicSum("sin", 40, 0.2), 1
	q.Input, q.Kind, q.Samples, q.Lines, q.Adaptive, q.View = "pedal", "diacaustic", samples, min(q.Lines, 64), false, nil
	return q
}

// A long formula costs its length (#587): an expression curve's evaluation
// weighs its compiled closures over twelve, at least one. #587 timed this
// study at 1.5 s natively and 5.2 s on an iPhone at 4,096 samples, and
// the weight refuses it above 7,791 samples (about 9 s there) where the
// unweighted estimate admitted 32,768 (about 38 s). Its coordinates
// compile to 398 closures, a weight of 33⅙. The refusal names the most it
// admits.
func TestWorkWeighsFormulaLength(t *testing.T) {
	if n := len(workHarmonic(t, 64).Curve.X) + len(workHarmonic(t, 64).Curve.Y); n != 1660 {
		t.Fatalf("the harmonic sum has %d characters, want 1,660", n)
	}
	_, err := Compute(workHarmonic(t, 32768))
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "samples" {
		t.Fatalf("32,768 samples: %v, want a samples error", err)
	}
	if m := admitsAtMost.FindStringSubmatch(err.Error()); m == nil || m[1] != "7,791" {
		t.Errorf("32,768 samples: %q, want it to admit at most 7,791", err)
	}
	if err := workHarmonic(t, 7791).admitWork(); err != nil {
		t.Errorf("7,791 samples refused: %v", err)
	}
	if err := workHarmonic(t, 7792).admitWork(); err == nil {
		t.Error("7,792 samples admitted")
	}
	// The weight counts what an evaluation calls: a polar r twice, as the
	// curve evaluates it twice; a Cartesian curve y alone, where its
	// parametric twin also evaluates x = t (one closure).
	long := harmonicSum("cos", 30, 0.1)
	cost := func(c Curve) float64 { c.A = 1; return c.evaluationCost() }
	polar, twice := cost(Curve{Format: "polar", R: long}), cost(Curve{Format: "parametric", X: long, Y: long})
	if polar <= 1 || polar != twice {
		t.Errorf("polar r costs %v, x = y = r costs %v", polar, twice)
	}
	cartesian, parametric := cost(Curve{Format: "cartesian", Y: long}), cost(Curve{Format: "parametric", X: "t", Y: long})
	if cartesian <= 1 || math.Abs(12*(parametric-cartesian)-1) > 1e-12 {
		t.Errorf("Cartesian y costs %v, x = t with that y %v", cartesian, parametric)
	}
	if c := cost(Curve{Format: "parametric", X: "cos(t)", Y: "sin(t)"}); c != 1 {
		t.Errorf("the unit circle costs %v", c)
	}
	// A formula the parser refuses is left for compiling to name.
	if c := cost(Curve{Format: "parametric", X: "cos(", Y: "t"}); c != 1 {
		t.Errorf("an unparsed formula costs %v", c)
	}
}

// Every preset's own curve, under every input its construction admits,
// still admits 32,768 samples, with three times the headroom: at three
// times its weight, at least closures over four.
func TestWorkWeightAdmitsPresetFormulas(t *testing.T) {
	for _, p := range loadPresets(t) {
		q := p.Config
		if f := q.Curve.Format; f != "parametric" && f != "polar" && f != "cartesian" {
			continue
		}
		heavier := math.Max(1, 3*q.Curve.evaluationCost())
		for _, input := range workInputs {
			r := q
			r.Input, r.Samples = input, 32768
			if validateInput(r.Input, r.Kind, r.Pole) != nil {
				continue
			}
			if w := heavier * r.evaluations(); w > MaxWork {
				t.Errorf("%s on %s at 32,768 samples: %.0f at three times its weight", p.Title, input, w)
			}
		}
	}
}

// An inversion's image runs off to infinity where the curve passes the
// center between samples. Refinement decides those passages in place of the
// uniform test; refinement stopped before it reaches one leaves it open, as
// the unrefined image is, never joined across infinity.
func TestStoppedInversionStaysOpen(t *testing.T) {
	q := workPreset(t, "Through a parabola")
	q.Kind, q.Input, q.Samples, q.Lines, q.Adaptive, q.View = "inversion", "curve", 200, 20, false, nil
	q.Curve = Curve{Format: "parametric", X: "t", Y: "sin(t)", Min: -10, Max: 10, A: 1}
	q.Inversion = Inversion{Center: Vec{math.Pi + 1e-9, 0}, Radius: 1}
	uniform, err := Compute(q)
	if err != nil || len(uniform.Inversion.Breaks) != 1 {
		t.Fatalf("uniform: %v, breaks %v", err, uniform.Inversion.Breaks)
	}
	at := uniform.Inversion.Breaks[0]
	q.Adaptive = true
	free, err := Compute(q)
	if err != nil || free.Adaptive.Derived.Stopped {
		t.Fatalf("refined: %v", err)
	}
	// Stopped before the passage, after it is decided, and in between.
	saved, stopped := maxWork, 0
	defer func() { maxWork = saved }()
	for k := 0; k < 40; k++ {
		limit := q.work() + (free.evaluations-q.work())*float64(k)/40
		for _, framed := range []bool{false, true} {
			q.AdaptiveFrame, maxWork = framed, limit
			r, err := Compute(q)
			if err != nil {
				t.Fatal(err)
			}
			if r.Adaptive.Derived.Stopped {
				stopped++
			}
			if !slices.Contains(r.Inversion.Breaks, at) {
				t.Errorf("limit %v: breaks %v, want %d among them", limit, r.Inversion.Breaks, at)
			}
			open := 0
			for k, u := range r.Adaptive.Derived.At {
				if u > float64(at-1) && u < float64(at) && r.Adaptive.Derived.Points[k] == nil {
					open++
				}
			}
			if open == 0 {
				t.Errorf("limit %v: the refined image is joined across the passage", limit)
			}
			if d := r.Adaptive.Derived; d.Breaks != len(r.Inversion.Breaks) || len(d.Points) != len(d.At) || !slices.IsSorted(d.At) {
				t.Errorf("limit %v: %d breaks, %d in the image, %d points at %d", limit, d.Breaks, len(r.Inversion.Breaks), len(d.Points), len(d.At))
			}
		}
	}
	if stopped == 0 {
		t.Error("refinement never stopped")
	}
}

// A near miss of the center is a loop, which the uniform test opens and
// refinement joins. Refinement stopped after drawing the loop, while it
// checks the rest, keeps it.
func TestStoppedInversionKeepsAResolvedNearMiss(t *testing.T) {
	q := inversionRequest("t", "0.02", -3, 3, Vec{}, 1)
	q.Samples = 64
	if u := compute(t, q); len(u.Inversion.Breaks) == 0 {
		t.Fatal("the uniform test joins the near miss")
	}
	q.Adaptive = true
	free := compute(t, q)
	saved, kept := maxWork, 0
	defer func() { maxWork = saved }()
	for k := 0; k < 40; k++ {
		maxWork = q.work() + (free.evaluations-q.work())*float64(k)/40
		r := compute(t, q)
		d := r.Adaptive.Derived
		// Before the first probes, nothing is unresolved either.
		if !d.Stopped || d.Unresolved > 0 || k < 4 {
			continue
		}
		kept++
		if len(r.Inversion.Breaks) != 0 || d.Breaks != 0 || d.Inserted != free.Adaptive.Derived.Inserted {
			t.Errorf("stopped at %d of 40: breaks %v, %d of %d points", k, r.Inversion.Breaks, d.Inserted, free.Adaptive.Derived.Inserted)
		}
	}
	if kept == 0 {
		t.Error("refinement never stopped with the loop drawn")
	}
}

// The same where the point budget runs out first: a rose whose image passes
// through infinity 1,799 times, more than refinement's points can decide.
func TestExhaustedInversionStaysOpen(t *testing.T) {
	q := workPreset(t, "Through a parabola")
	q.Kind, q.Input, q.Samples, q.Lines, q.Adaptive, q.View = "inversion", "curve", 8001, 20, false, nil
	q.Curve = Curve{Format: "parametric", X: "cos(900*t)*cos(t)", Y: "cos(900*t)*sin(t)", Min: 0, Max: 6.28, A: 1}
	q.Inversion = Inversion{Center: Vec{}, Radius: 1}
	uniform, err := Compute(q)
	if err != nil {
		t.Fatal(err)
	}
	q.Adaptive = true
	r, err := Compute(q)
	if err != nil {
		t.Fatal(err)
	}
	d := r.Adaptive.Derived
	if !d.Exhausted || d.Stopped {
		t.Fatalf("exhausted %v, stopped %v", d.Exhausted, d.Stopped)
	}
	open := map[int]bool{}
	for k, u := range d.At {
		if d.Points[k] == nil {
			open[int(math.Floor(u))] = true
		}
	}
	joined := 0
	for _, j := range uniform.Inversion.Breaks {
		if !open[j-1] || !slices.Contains(r.Inversion.Breaks, j) {
			joined++
		}
	}
	if joined > 0 || len(uniform.Inversion.Breaks) < 1700 {
		t.Errorf("%d of %d passages joined across infinity", joined, len(uniform.Inversion.Breaks))
	}
	if d.Breaks != len(r.Inversion.Breaks) || len(d.Points) != len(d.At) || !slices.IsSorted(d.At) {
		t.Errorf("%d breaks, %d in the image, %d points at %d", d.Breaks, len(r.Inversion.Breaks), len(d.Points), len(d.At))
	}
}
