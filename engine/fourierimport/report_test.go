// Package fourierimport holds #583's evidence report: the corpus imported
// under each research policy, checked independently and offered to every
// onward consumer through its own admission. It ships no code.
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

type policy struct {
	name string
	p    engine.ImportPolicy
}

func caps(points, evaluations int) engine.OutlineCaps {
	return engine.OutlineCaps{Points: points, Evaluations: evaluations}
}

var (
	small, middle, large = caps(4096, 32768), caps(8192, 65536), caps(16384, 131072)
)

var policies = []policy{
	{"production", engine.ImportPolicy{Representation: engine.ImportArcLength, Caps: small, Samples: 1024, Band: 64}},
	{"arc, caps only", engine.ImportPolicy{Representation: engine.ImportArcLength, Caps: large, Samples: 1024, Band: 64}},
	{"arc 4096 ±1000", engine.ImportPolicy{Representation: engine.ImportArcLength, Caps: large, Samples: 4096, Band: 1000}},
	{"arc 16384 ±1000", engine.ImportPolicy{Representation: engine.ImportArcLength, Caps: large, Samples: 16384, Band: 1000}},
	{"source 1024 ±256", engine.ImportPolicy{Representation: engine.ImportSource, Caps: large, Samples: 1024, Band: 256}},
	{"source 4096 ±1000", engine.ImportPolicy{Representation: engine.ImportSource, Caps: large, Samples: 4096, Band: 1000}},
	{"analytic", engine.ImportPolicy{Representation: engine.ImportAnalytic, Caps: large, Samples: 4096, Band: 1000}},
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
		if len(s) > 48 {
			s = s[:48] + "…"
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

// TestImportReport prints, for each corpus case and policy: the outline's
// points and all evaluations, the native preparation time (median of three),
// the terms available, the sample residual and the independent error of a
// 16-term selection relative to the extent, its top frequency, and what
// Lace, Shortening and Follow its roots say of it.
func TestImportReport(t *testing.T) {
	if os.Getenv("IMPORT_REPORT") == "" {
		t.Skip("set IMPORT_REPORT=1")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n%-28s %-18s %6s %7s %8s %4s %9s %9s %5s | %s\n", "case", "policy", "points", "evals", "native", "terms", "sample", "indep.", "top", "lace · shortening · roots")
	for _, cc := range corpus {
		for _, pp := range policies {
			var im *engine.FourierImport
			ms, err := median(func() error {
				var e error
				im, e = engine.ImportFourierSource(cc.c, "curve", pp.p)
				return e
			})
			row := fmt.Sprintf("%-28s %-18s", cc.name, pp.name)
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
			q, err := engine.MeasureImportFidelity(cc.c, r.Terms, pp.p.Representation)
			if err != nil {
				t.Fatal(err)
			}
			top := 0.0
			for _, term := range r.Terms {
				top = math.Max(top, math.Abs(term.Frequency))
			}
			lace, smooth, roots := consumers(r.Terms)
			fmt.Fprintf(&b, "%s %6d %7d %6.1fms %4d %9.2e %9.2e %5g | %s · %s · %s\n", row,
				len(im.Outline.Points), im.Outline.Evaluations+im.SampleEvaluations, ms,
				im.Fit.Available(), r.MaxResidual/q.Extent, q.MaxError/q.Extent, top, lace, smooth, roots)
		}
	}
	t.Log(b.String())
}

// TestImportTermLadder shows how the independent error of the two reported
// sources falls with the number of terms in each representation: the source
// parameter needs their own few, arc length many more than 16.
func TestImportTermLadder(t *testing.T) {
	if os.Getenv("IMPORT_REPORT") == "" {
		t.Skip("set IMPORT_REPORT=1")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n%-24s %-18s %s\n", "case", "policy", "independent error / extent at 2, 4, 6, 8, 12, 16 terms")
	for _, cc := range corpus[:4] {
		for _, pp := range policies[2:] {
			im, err := engine.ImportFourierSource(cc.c, "curve", pp.p)
			if err != nil {
				fmt.Fprintf(&b, "%-24s %-18s refused: %s\n", cc.name, pp.name, err)
				continue
			}
			fmt.Fprintf(&b, "%-24s %-18s", cc.name, pp.name)
			for _, n := range []int{2, 4, 6, 8, 12, 16} {
				r, err := im.Fit.Select(n)
				if err != nil {
					t.Fatal(err)
				}
				q, err := engine.MeasureImportFidelity(cc.c, r.Terms, pp.p.Representation)
				if err != nil {
					t.Fatal(err)
				}
				fmt.Fprintf(&b, " %9.2e", q.MaxError/q.Extent)
			}
			b.WriteString("\n")
		}
	}
	t.Log(b.String())
}

// TestImportCapLadder finds the least listed cap pair at which each corpus
// case's outline is admitted.
func TestImportCapLadder(t *testing.T) {
	if os.Getenv("IMPORT_REPORT") == "" {
		t.Skip("set IMPORT_REPORT=1")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n%-28s %s\n", "case", "4096/32768 · 8192/65536 · 16384/131072: points/evaluations, ms")
	for _, cc := range corpus {
		fmt.Fprintf(&b, "%-28s", cc.name)
		for _, c := range []engine.OutlineCaps{small, middle, large} {
			var im *engine.FourierImport
			ms, err := median(func() error {
				var e error
				im, e = engine.ImportFourierSource(cc.c, "curve", engine.ImportPolicy{Representation: engine.ImportArcLength, Caps: c, Samples: 1024, Band: 64})
				return e
			})
			switch {
			case err != nil && (strings.Contains(err.Error(), "outline points") || strings.Contains(err.Error(), "evaluations")):
				fmt.Fprintf(&b, " %-22s", "exhausted")
			case err != nil:
				fmt.Fprintf(&b, " %-22s", "refused")
			default:
				fmt.Fprintf(&b, " %-22s", fmt.Sprintf("%d/%d %.1fms", len(im.Outline.Points), im.Outline.Evaluations, ms))
			}
		}
		b.WriteString("\n")
	}
	t.Log(b.String())
}
