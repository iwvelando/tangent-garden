package physical

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strconv"
	"testing"
	"time"

	"tangentgarden/engine"
	escapetime "tangentgarden/engine/escape"
	"tangentgarden/engine/recursive"
)

// The #562 research measurements, reproducible with
//
//	FRACTAL_REPORT=1 go test ./physical -run TestFractalReport -v
//
// and, with FRACTAL_OUT=<dir>, the corpus's 3MF packages for slicing.

func TestFractalReport(t *testing.T) {
	if os.Getenv("FRACTAL_REPORT") == "" {
		t.Skip("set FRACTAL_REPORT=1")
	}
	fmt.Println("== Displacement from the exact level set, c = 0 (span 4), against the declared √2·d")
	for _, side := range []int{101, 201, 401, 801, 1601} {
		f := zeroField(t, side, 4, 256, FieldSmooth)
		d := f.View.Spacing()
		line := fmt.Sprintf("  %5d across, d %.2e:", side, d)
		for _, k := range []float64{4, 6, 8} {
			lc := ContourLevel(f, k)
			worst := 0.0
			for _, p := range lc.Pieces {
				for _, q := range p.Points {
					worst = math.Max(worst, math.Abs(math.Hypot(q[0], q[1])-zeroRadius(k)))
				}
			}
			line += fmt.Sprintf("  ν=%g loops %d max %.2e (%.4f of declared)", k, lc.Loops, worst, worst/(math.Sqrt2*d))
		}
		fmt.Println(line)
	}

	fmt.Println("== Topology against 2^⌈k − ν₀⌉ components, Julia c outside M")
	type tally struct{ truePass, falsePass, flaggedRight, flaggedWrong, open int }
	var all tally
	byWidth := map[int]*tally{}
	cs := []engine.Vec{}
	for i := range 16 {
		a := 2 * math.Pi * float64(i) / 16
		// Points just outside the set: the cardioid's boundary pushed out.
		z := complex(math.Cos(a), math.Sin(a)) / 2
		b := z - z*z
		cs = append(cs, engine.Vec{X: real(b) * 1.06, Y: imag(b) * 1.06})
		cs = append(cs, engine.Vec{X: real(b)*1.25 + 0.02, Y: imag(b) * 1.25})
	}
	cs = append(cs, engine.Vec{X: -0.75, Y: 0.25}, engine.Vec{X: 0.5}, engine.Vec{X: -1.1, Y: 0.35}, engine.Vec{X: 0.4, Y: 0.3})
	widths := []int{256, 512, 1024, 2048}
	for _, c := range cs {
		s := escapetime.NewEvaluator(escapetime.Dynamical, c, 2048).Sample(0, 0, 2048)
		if s.Class != escapetime.Escaped || math.IsNaN(s.Smooth) {
			continue
		}
		nu0 := s.Smooth
		for _, w := range widths {
			if byWidth[w] == nil {
				byWidth[w] = &tally{}
			}
			f, err := SampleField(FieldSource{Plane: escapetime.Dynamical, C: c, View: escapetime.View{Span: 4, Width: w, Height: w}, Iterations: 2048, Field: FieldSmooth, Levels: []float64{1}})
			if err != nil {
				t.Fatal(err)
			}
			for _, dk := range []float64{-0.5, 0.25, 0.5, 0.75, 1.5, 2.5, 3.5} {
				k := nu0 + dk
				lc := ContourLevel(f, k)
				want := 1
				if k > nu0 {
					want = 1 << int(math.Ceil(k-nu0))
				}
				tl := byWidth[w]
				right := lc.Loops == want && lc.Open == 0
				pass := fractalCheck(FractalReport{Contour: &ContourReport{Levels: []LevelContour{lc}}}).Status == StatusPass
				switch {
				case lc.Open > 0 && lc.EdgeEnds > 0:
					tl.open++
					all.open++
				case pass && right:
					tl.truePass++
					all.truePass++
				case pass && !right:
					tl.falsePass++
					all.falsePass++
					fmt.Printf("  FALSE PASS c=%v w=%d level ν₀%+.2f: %d loops, want %d\n", c, w, dk, lc.Loops, want)
				case right:
					tl.flaggedRight++
					all.flaggedRight++
				default:
					tl.flaggedWrong++
					all.flaggedWrong++
				}
			}
		}
	}
	for _, w := range widths {
		fmt.Printf("  %5d across: %+v\n", w, *byWidth[w])
	}
	fmt.Printf("  all: %+v\n", all)
	if all.falsePass > 0 {
		t.Errorf("%d cases passed with the wrong topology", all.falsePass)
	}

	fmt.Println("== Equipotential crowding, Douady's rabbit (span 3.2, 2,048 across): least distance between successive levels")
	{
		src := FieldSource{Plane: escapetime.Dynamical, C: engine.Vec{X: -0.1226, Y: 0.7449}, View: escapetime.View{Span: 3.2, Width: 2048, Height: 2048}, Iterations: 1024, Field: FieldSmooth, Levels: []float64{1}}
		f, _ := SampleField(src)
		prev := ContourLevel(f, 3)
		for k := 4.0; k <= 9; k++ {
			lc := ContourLevel(f, k)
			fmt.Printf("  ν %g→%g: %.2e plane units (%.2f mm at 38 mm per unit); level %g: %d loops, %d unresolved\n", k-1, k, leastGap(prev, lc), leastGap(prev, lc)*38, k, lc.Loops, lc.Unresolved)
			prev = lc
		}
	}

	fmt.Println("== Native source work")
	for _, w := range []int{1024, 2048, 4096} {
		for _, x := range []struct {
			name  string
			plane escapetime.Plane
			c     engine.Vec
			ctr   engine.Vec
			span  float64
		}{{"rabbit", escapetime.Dynamical, engine.Vec{X: -0.1226, Y: 0.7449}, engine.Vec{}, rabbitSpan}, {"mandelbrot", escapetime.Parameter, engine.Vec{}, engine.Vec{X: -0.65}, 3.3}} {
			start := time.Now()
			f, _ := SampleField(FieldSource{Plane: x.plane, C: x.c, View: escapetime.View{Center: x.ctr, Span: x.span, Width: w, Height: w}, Iterations: 2048, Field: FieldDistance, Levels: []float64{1}})
			sampled := time.Since(start)
			lc := ContourLevel(f, 0.02)
			fmt.Printf("  %s %d across: %d attempts, sampled %v, contoured %v, %d points\n", x.name, w, f.Attempts, sampled.Round(time.Millisecond), (time.Since(start) - sampled).Round(time.Millisecond), lc.Points)
		}
	}

	out := os.Getenv("FRACTAL_OUT")
	fmt.Println("== Corpus")
	corpus := []struct {
		name string
		q    FractalSolidRequest
	}{
		{"sierpinski-3-half", fractalRequest(sierpinski(3, 0.5))},
		{"sierpinski-5-half", fractalRequest(sierpinski(5, 0.5))},
		{"sierpinski-2-049", fractalRequest(sierpinski(2, 0.49))},
		{"koch-3", fractalRequest(FractalSource{Kind: FractalRecursive, Recursive: &recursive.Request{Family: recursive.Koch, Generation: 3}})},
		{"koch-5", fractalRequest(FractalSource{Kind: FractalRecursive, Recursive: &recursive.Request{Family: recursive.Koch, Generation: 5}})},
		{"rabbit-nu-3-5", fractalRequest(juliaSource(3, 4, 5))},
		{"rabbit-nu-5-7", fractalRequest(juliaSource(5, 6, 7))},
		{"mandelbrot-E-002", fractalRequest(FractalSource{Kind: FractalContour, Contour: &FieldSource{Plane: escapetime.Parameter, View: escapetime.View{Center: engine.Vec{X: -0.65}, Span: 3.3, Width: 4096, Height: 4096}, Iterations: 1024, Field: FieldDistance, Levels: []float64{0.02}}})},
		{"rabbit-E-0025", fractalRequest(FractalSource{Kind: FractalContour, Contour: &FieldSource{Plane: escapetime.Dynamical, C: engine.Vec{X: -0.1226, Y: 0.7449}, View: escapetime.View{Span: rabbitSpan, Width: 4096, Height: 4096}, Iterations: 1024, Field: FieldDistance, Levels: []float64{0.025}}})},
		{"zero-nu-3-5-edge", fractalRequest(FractalSource{Kind: FractalContour, Contour: &FieldSource{Plane: escapetime.Dynamical, View: escapetime.View{Span: 4, Width: 2048, Height: 2048}, Iterations: 256, Field: FieldSmooth, Levels: []float64{3, 4, 5}}})},
	}
	for _, x := range corpus {
		start := time.Now()
		s, err := BuildFractalSolid(x.q, DefaultLimits)
		if err != nil {
			fmt.Printf("  %s: %v\n", x.name, err)
			continue
		}
		failed := ""
		for _, c := range s.Checks {
			if c.Required && c.Status != StatusPass {
				failed += fmt.Sprintf(" %s:%s", c.ID, c.Status)
			}
		}
		for _, c := range s.Checks {
			if c.ID == "fractal-detail" && c.Status != StatusPass {
				failed += " (detail note: " + c.Detail + ")"
			}
		}
		fmt.Printf("  %s: validated %v%s; pieces %d, cells %d, %d triangles, %s, %v\n", x.name, s.Validated, failed, s.Source.Pieces, s.Cells.Count, s.Stats.Triangles, grouped(float64(len(s.Package)))+" bytes", time.Since(start).Round(time.Millisecond))
		if out != "" {
			if err := os.WriteFile(filepath.Join(out, x.name+".3mf"), s.Package, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}
}

// rabbitSpan is the rabbit's Julia pane as it opens (dynamicalHome in
// web/escape/study.ts): 2.75 times the filled set's bound.
var rabbitSpan = 2.75 * (1 + math.Sqrt(1+4*math.Hypot(-0.1226, 0.7449))) / 2

// leastGap is the least distance between two levels' points.
func leastGap(a, b LevelContour) float64 {
	best := math.Inf(1)
	for _, p := range a.Pieces {
		for _, q := range b.Pieces {
			for _, u := range p.Points {
				for _, v := range q.Points {
					best = math.Min(best, math.Hypot(u[0]-v[0], u[1]-v[1]))
				}
			}
		}
	}
	return best
}

// The #563 limit measurements (docs/contributing.md, Choosing a limit),
// one case a process so each footprint is its own:
//
//	FRACTAL_LIMITS=<case> go test ./physical -run TestFractalLimits -v
//
// under WebAssembly too, as the browser runs it
// (GOOS=js GOARCH=wasm go test -exec="$(go env GOROOT)/lib/wasm/go_js_wasm_exec").
// Cases past a limit need it lifted locally: the samples across are
// engine/escape's maxSide, the levels MaxFractalLevels; the strokes and
// the relief's other ceilings are lifted here (Limits) for the cases
// named "lifted".
func TestFractalLimits(t *testing.T) {
	which := os.Getenv("FRACTAL_LIMITS")
	if which == "" {
		t.Skip("set FRACTAL_LIMITS=<case>")
	}
	rabbit := engine.Vec{X: -0.12, Y: 0.75}
	span := 2.75 * (1 + math.Sqrt(1+4*math.Hypot(rabbit.X, rabbit.Y))) / 2
	contour := func(across, levels int) FractalSolidRequest {
		first := 0.006 * span
		ls := make([]float64, levels)
		for k := range ls {
			ls[k] = first * float64(k+1)
		}
		return fractalRequest(FractalSource{Kind: FractalContour, Contour: &FieldSource{Plane: escapetime.Dynamical, C: rabbit,
			View: escapetime.View{Span: span, Width: across, Height: across}, Iterations: 256, Field: FieldDistance, Levels: ls}})
	}
	lifted := DefaultLimits
	lifted.Strokes, lifted.PairTests, lifted.Vertices, lifted.Triangles, lifted.Evaluations = 50_000_000, 2_000_000_000, 50_000_000, 50_000_000, 20_000_000_000
	cases := map[string]func() (FractalSolidRequest, Limits){
		"samples-4096":  func() (FractalSolidRequest, Limits) { return contour(4096, 1), DefaultLimits },
		"samples-8192":  func() (FractalSolidRequest, Limits) { return contour(8192, 1), DefaultLimits },
		"samples-40960": func() (FractalSolidRequest, Limits) { return contour(40960, 1), DefaultLimits },
		"levels-64":     func() (FractalSolidRequest, Limits) { return contour(4096, 64), lifted },
		"levels-128":    func() (FractalSolidRequest, Limits) { return contour(4096, 128), lifted },
		"levels-640":    func() (FractalSolidRequest, Limits) { return contour(4096, 640), lifted },
		"levels-256":    func() (FractalSolidRequest, Limits) { return contour(4096, 256), lifted },
		"samples-16384": func() (FractalSolidRequest, Limits) { return contour(16384, 1), DefaultLimits },
		"triangle-10":   func() (FractalSolidRequest, Limits) { return fractalRequest(sierpinski(10, 0.5)), DefaultLimits },
		"triangle-11-lifted": func() (FractalSolidRequest, Limits) {
			return fractalRequest(sierpinski(11, 0.5)), lifted
		},
		"triangle-12-lifted": func() (FractalSolidRequest, Limits) {
			return fractalRequest(sierpinski(12, 0.5)), lifted
		},
		"triangle-12": func() (FractalSolidRequest, Limits) {
			return fractalRequest(sierpinski(12, 0.5)), FractalLimits
		},
		"triangle-12-300-lifted": func() (FractalSolidRequest, Limits) {
			q := fractalRequest(sierpinski(12, 0.5))
			q.Diameter = 300
			return q, lifted
		},
		"triangle-13-lifted": func() (FractalSolidRequest, Limits) {
			return fractalRequest(sierpinski(13, 0.5)), lifted
		},
		"koch-10": func() (FractalSolidRequest, Limits) {
			return fractalRequest(FractalSource{Kind: FractalRecursive, Recursive: &recursive.Request{Family: recursive.Koch, Generation: 10}}), DefaultLimits
		},
	}
	build, ok := cases[which]
	if !ok {
		t.Fatalf("no case %q", which)
	}
	q, lim := build()
	if d := os.Getenv("FRACTAL_DIAMETER"); d != "" {
		q.Diameter, _ = strconv.ParseFloat(d, 64)
	}
	// As the bridge builds (cmd/wasm/fractalsolid.go).
	defer debug.SetMemoryLimit(debug.SetMemoryLimit(MemoryBudget))
	start := time.Now()
	s, err := BuildFractalSolid(q, lim)
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	took := time.Since(start).Seconds()
	if err != nil {
		fmt.Printf("%s %s: refused after %.1f s, %d MiB obtained: %v\n", which, runtime.GOARCH, took, ms.Sys>>20, err)
		return
	}
	fmt.Printf("%s %s: %.1f s, %d MiB obtained; validated %v, %d strokes, %d pieces, %d triangles, %d evaluations, %d pair tests, package %d KiB; source %d ms\n",
		which, runtime.GOARCH, took, ms.Sys>>20, s.Validated, s.Source.Strokes, s.Source.Pieces, s.Stats.Triangles, s.Stats.Evaluations, s.Stats.PairTests, len(s.Package)>>10, s.Fractal.Work.Millis)
}
