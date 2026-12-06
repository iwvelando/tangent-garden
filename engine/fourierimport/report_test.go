// Package fourierimport checks Use current curve against a corpus of
// difficult sources: each imported in both parameters through the production
// import, checked independently, and offered to every onward consumer
// through its own admission. It ships no code.
package fourierimport

import (
	"fmt"
	"math"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine"
	"tangentgarden/engine/shorten"
	"tangentgarden/engine4"
)

type corpusCase struct {
	name string
	c    engine.Curve
}

var twoPi = 2 * math.Pi

func fourier(max float64, terms ...engine.Term) engine.Curve {
	return engine.Curve{Format: "fourier", Max: max, Terms: terms}
}

func expression(x, y string, min, max float64) engine.Curve {
	return engine.Curve{Format: "parametric", X: x, Y: y, Min: min, Max: max}
}

var loops = []engine.Term{{Frequency: 1, Radius: 1}, {Frequency: 4, Radius: .35}, {Frequency: 16, Radius: .1225}, {Frequency: 64, Radius: .042875}, {Frequency: 256, Radius: .01500625}}

var corpus = []corpusCase{
	{"Loops upon loops", fourier(twoPi, loops...)},
	{"Loops as an expression", expression(
		"cos(t) + 0.35*cos(4*t) + 0.1225*cos(16*t) + 0.042875*cos(64*t) + 0.01500625*cos(256*t)",
		"sin(t) + 0.35*sin(4*t) + 0.1225*sin(16*t) + 0.042875*sin(64*t) + 0.01500625*sin(256*t)", 0, twoPi)},
	{"Ripples between samples", expression("cos(t) + 0.03*cos(233*t)", "sin(t) + 0.03*sin(233*t)", 0, twoPi)},
	{"Ripples as Fourier terms", fourier(twoPi, engine.Term{Frequency: 1, Radius: 1, Phase: 0}, engine.Term{Frequency: 233, Radius: .03, Phase: 0})},
	{"Low: default Fourier", fourier(twoPi, engine.Term{Frequency: 1, Radius: 1, Phase: 0}, engine.Term{Frequency: -4, Radius: .45, Phase: 0}, engine.Term{Frequency: 6, Radius: .2, Phase: 0})},
	{"Low: ellipse", expression("2*cos(t)", "3*sin(t)", 0, twoPi)},
	{"Corners: astroid", expression("cos(t)^3", "sin(t)^3", 0, twoPi)},
	{"Corners: square", expression("abs(cos(t))*cos(t)", "abs(sin(t))*sin(t)", 0, twoPi)},
	{"Open: half circle", expression("cos(t)", "sin(t)", 0, math.Pi)},
	{"Reversed: Loops 2π→0", func() engine.Curve { c := fourier(0, loops...); c.Min = twoPi; return c }()},
	{"Doubled: Ripples 0→4π", expression("cos(t) + 0.03*cos(233*t)", "sin(t) + 0.03*sin(233*t)", 0, 2*twoPi)},
	{"Shifted: Ripples 1→1+2π", expression("cos(t) + 0.03*cos(233*t)", "sin(t) + 0.03*sin(233*t)", 1, 1+twoPi)},
	{"Gap: 1/cos", expression("1/cos(t)", "sin(t)", 0, twoPi)},
	{"Jump: two steps", expression("cos(t) + 0.1*(abs(t-2)/(t-2) - abs(t-4)/(t-4))", "sin(t)", 0, twoPi)},
	{"Edited: Ripples 0.05 at 377", expression("cos(t) + 0.05*cos(377*t)", "sin(t) + 0.05*sin(377*t)", 0, twoPi)},
	{"Edited: Loops ×5 to 625", fourier(twoPi, engine.Term{Frequency: 1, Radius: 1, Phase: 0}, engine.Term{Frequency: -5, Radius: .3, Phase: 0}, engine.Term{Frequency: 25, Radius: .09, Phase: 0}, engine.Term{Frequency: -125, Radius: .027, Phase: 0}, engine.Term{Frequency: 625, Radius: .0081, Phase: 0})},
	{"Edge: frequency 1000", fourier(twoPi, engine.Term{Frequency: 1, Radius: 1, Phase: 0}, engine.Term{Frequency: 1000, Radius: .002, Phase: 0})},
}

// consumers offers the selected terms to each onward action through its own
// admission: "ok", or the field and reason it refuses.
func consumers(terms []engine.Term) (lace, smooth, roots string) {
	short := func(err error) string {
		if err == nil {
			return "ok"
		}
		s := err.Error()
		if f, ok := err.(*engine.FieldError); ok {
			s = f.Field + ": " + f.Message
		}
		return s
	}
	_, err := engine.ComputeLace(engine.LaceRequest{Tiling: engine.LaceTiling, Depth: 0, MaxTiles: 1, StarPoint: .5, Motif: engine.LaceLoop, Size: 1, Loop: terms})
	lace = short(err)
	_, err = shorten.SolveLoop(shorten.LoopRequest{Loop: shorten.Loop{Terms: terms}, Horizon: .01})
	smooth = short(err)
	rt := make([]engine4.RootTerm, len(terms))
	for k, t := range terms {
		rt[k] = engine4.RootTerm{Frequency: t.Frequency, Radius: t.Radius, Phase: t.Phase}
	}
	_, err = engine4.Compute(engine4.Request{Object: "root", Mode: "paired", Samples: 1024,
		Angles: [6]float64{.2, .35, .1, .6, .45, .3},
		Root:   &engine4.RootParameters{Path: "fourier", Radius: 1, Terms: rt, Degree: 2, Sheet: "plus", From: 0, To: 4 * math.Pi}})
	roots = short(err)
	return
}

// outcome is what a case's import should give at 16 terms: refused naming
// refused, open, or admitted, exact or not, with an independent error at
// most below and at least above, relative to the extent.
type outcome struct {
	refused      string
	open         bool
	exact        bool
	below, above float64
}

var rounding = outcome{below: 1e-13}

func exact() outcome { o := rounding; o.exact = true; return o }

// Each case's outcome by source parameter, then by arc length. Arc length is
// not faithful to either reported source at 16 terms; the source's own
// parameter recovers every trigonometric source to rounding.
var expected = map[string][2]outcome{
	"Loops upon loops":            {exact(), {below: .02, above: 5e-3}},
	"Loops as an expression":      {rounding, {below: .02, above: 5e-3}},
	"Ripples between samples":     {rounding, {below: .02, above: 5e-3}},
	"Ripples as Fourier terms":    {exact(), {below: .02, above: 5e-3}},
	"Low: default Fourier":        {exact(), {below: 1e-2}},
	"Low: ellipse":                {rounding, {below: 1e-4}},
	"Corners: astroid":            {rounding, {below: 1e-2}},
	"Corners: square":             {{below: 3e-4, above: 1e-4}, {below: 1e-2}},
	"Open: half circle":           {{open: true}, {open: true}},
	"Reversed: Loops 2π→0":        {exact(), {below: .02}},
	"Doubled: Ripples 0→4π":       {{refused: "16384 outline points"}, {refused: "16384 outline points"}},
	"Shifted: Ripples 1→1+2π":     {rounding, {below: .02}},
	"Gap: 1/cos":                  {{refused: "within ±100000"}, {refused: "within ±100000"}},
	"Jump: two steps":             {{refused: "discontinuity"}, {refused: "discontinuity"}},
	"Edited: Ripples 0.05 at 377": {{refused: "16384 outline points"}, {refused: "16384 outline points"}},
	"Edited: Loops ×5 to 625":     {exact(), {below: .02}},
	"Edge: frequency 1000":        {exact(), {below: 1e-2}},
}

func TestImportCorpus(t *testing.T) {
	for _, cc := range corpus {
		want, ok := expected[cc.name]
		if !ok {
			t.Fatalf("%s has no expected outcome", cc.name)
		}
		for i, parameter := range []string{engine.ImportSource, engine.ImportArcLength} {
			w := want[i]
			im, err := engine.ImportFourierSource(cc.c, "curve", parameter)
			if w.refused != "" {
				if err == nil || !strings.Contains(err.Error(), w.refused) {
					t.Errorf("%s by %s: %v, want a refusal naming %q", cc.name, parameter, err, w.refused)
				}
				continue
			}
			if err != nil {
				t.Errorf("%s by %s: %v", cc.name, parameter, err)
				continue
			}
			if w.open != (im.Fit == nil) || w.open != im.Outline.Open {
				t.Errorf("%s by %s: open %v, fit %v", cc.name, parameter, im.Outline.Open, im.Fit != nil)
				continue
			}
			if w.open {
				continue
			}
			r, err := im.Fit.Select(16)
			if err != nil {
				t.Fatalf("%s by %s: %v", cc.name, parameter, err)
			}
			rel := r.Check.MaxError / r.Check.Extent
			if r.Exact != w.exact || rel > w.below || rel < w.above || r.Parameter != parameter {
				t.Errorf("%s by %s: exact %v, relative error %.3g, want exact %v within [%g, %g]", cc.name, parameter, r.Exact, rel, w.exact, w.above, w.below)
			}
		}
	}
}

// Every consumer takes a loop whose fastest term is 64 and refuses one at
// 65, so the limit the workspace states is each one's own.
func TestConsumersShareTheLoopLimit(t *testing.T) {
	for _, k := range []float64{engine.LoopFrequencyLimit, engine.LoopFrequencyLimit + 1} {
		terms := []engine.Term{{}, {Frequency: 1, Radius: 1}, {Frequency: k, Radius: .001}}
		lace, smooth, roots := consumers(terms)
		within := k <= engine.LoopFrequencyLimit
		for name, got := range map[string]string{"lace": lace, "shortening": smooth, "roots": roots} {
			if (got == "ok") != within {
				t.Errorf("%s with frequency %g: %s", name, k, got)
			}
		}
	}
}

// The reported sources through every consumer: refused whole, admitted at
// the count the selection names, except where a consumer's own admission
// refuses the loop for another reason.
func TestReportedSourcesThroughTheConsumers(t *testing.T) {
	loops, err := engine.ImportFourierSource(corpus[0].c, "curve", engine.ImportSource)
	if err != nil {
		t.Fatal(err)
	}
	all, _ := loops.Fit.Select(16)
	if all.WithinLoopLimit != 5 {
		t.Fatalf("Loops within ±64 at %d terms", all.WithinLoopLimit)
	}
	for name, got := range consumerMap(all.Terms) {
		if !strings.Contains(got, "64") {
			t.Errorf("Loops, every term, %s: %s", name, got)
		}
	}
	five, _ := loops.Fit.Select(all.WithinLoopLimit)
	got := consumerMap(five.Terms)
	if got["lace"] != "ok" || got["roots"] != "ok" || !strings.Contains(got["shortening"], "cross") {
		t.Errorf("Loops at five terms: %v", got)
	}
	ripples, err := engine.ImportFourierSource(corpus[2].c, "curve", engine.ImportSource)
	if err != nil {
		t.Fatal(err)
	}
	two, _ := ripples.Fit.Select(16)
	if two.WithinLoopLimit != 2 {
		t.Fatalf("Ripples within ±64 at %d terms", two.WithinLoopLimit)
	}
	circle, _ := ripples.Fit.Select(2)
	for name, got := range consumerMap(circle.Terms) {
		if got != "ok" {
			t.Errorf("Ripples' circle, %s: %s", name, got)
		}
	}
}

func consumerMap(terms []engine.Term) map[string]string {
	lace, smooth, roots := consumers(terms)
	return map[string]string{"lace": lace, "shortening": smooth, "roots": roots}
}

func median(f func() error) (float64, error) {
	var times []float64
	var err error
	for i := 0; i < 3; i++ {
		start := time.Now()
		err = f()
		times = append(times, float64(time.Since(start).Microseconds())/1000)
	}
	sort.Float64s(times)
	return times[1], err
}

// TestImportReport prints, for each corpus case and parameter: the
// outline's points and evaluations, the native import time (median of
// three), the terms available, the independent error of 16 terms relative
// to the extent, the fastest term, and what each consumer says of it.
func TestImportReport(t *testing.T) {
	if os.Getenv("IMPORT_REPORT") == "" {
		t.Skip("set IMPORT_REPORT=1")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n%-28s %-10s %6s %7s %8s %5s %9s %5s | %s\n", "case", "parameter", "points", "evals", "native", "terms", "error", "top", "lace · shortening · roots")
	for _, cc := range corpus {
		for _, parameter := range []string{engine.ImportSource, engine.ImportArcLength} {
			var im *engine.FourierImport
			ms, err := median(func() error {
				var e error
				im, e = engine.ImportFourierSource(cc.c, "curve", parameter)
				return e
			})
			row := fmt.Sprintf("%-28s %-10s", cc.name, parameter)
			if err != nil {
				fmt.Fprintf(&b, "%s refused: %s\n", row, err)
				continue
			}
			if im.Fit == nil {
				fmt.Fprintf(&b, "%s %6d %7d %6.1fms open: waits for Close outline\n", row, len(im.Outline.Points), im.Outline.Evaluations, ms)
				continue
			}
			r, err := im.Fit.Select(16)
			if err != nil {
				fmt.Fprintf(&b, "%s select refused: %s\n", row, err)
				continue
			}
			top := 0.0
			for _, term := range r.Terms {
				top = math.Max(top, math.Abs(term.Frequency))
			}
			lace, smooth, roots := consumers(r.Terms)
			cut := func(s string) string {
				if r := []rune(s); len(r) > 48 {
					return string(r[:48]) + "…"
				}
				return s
			}
			lace, smooth, roots = cut(lace), cut(smooth), cut(roots)
			fmt.Fprintf(&b, "%s %6d %7d %6.1fms %5d %9.2e %5g | %s · %s · %s\n", row,
				len(im.Outline.Points), im.Outline.Evaluations, ms, im.Fit.Available(), r.Check.MaxError/r.Check.Extent, top, lace, smooth, roots)
		}
	}
	t.Log(b.String())
}
