package escape

import (
	"fmt"
	"math"
	"math/cmplx"
	"os"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine"
)

// TestEscapeReport prints the research report (#558): the corpus against
// its references, the cost of interior-heavy, boundary-heavy and rapidly
// escaping views, cap and resolution comparisons, still and film-frame
// costs and the precision floor. Run with
//
//	ESCAPE_REPORT=1 go test ./engine/escape -run TestEscapeReport -v -timeout 30m
func TestEscapeReport(t *testing.T) {
	if os.Getenv("ESCAPE_REPORT") == "" {
		t.Skip("set ESCAPE_REPORT=1")
	}
	var b strings.Builder
	p := func(format string, args ...any) { fmt.Fprintf(&b, format+"\n", args...) }
	defer func() { t.Log("\n" + b.String()) }()

	p("## Corpus (cap 2048)")
	p("| case | plane | c | sample | class | iterate | period | attempts | smooth − reference | estimate / distance |")
	p("|---|---|---|---|---|---|---|---|---|---|")
	lnRs := math.Log(SmoothRadius)
	type row struct {
		name     string
		plane    Plane
		c, z     complex128
		exact    func() (nu, dist float64)
		distance float64
	}
	unit := func(z complex128) func() (float64, float64) {
		return func() (float64, float64) {
			a := cmplx.Abs(z)
			return math.Log2(lnRs) - math.Log2(math.Log(a)), a - 1
		}
	}
	rows := []row{
		{name: "c = 0 inside", plane: Dynamical, c: 0, z: 0.7 + 0.3i},
		{name: "c = 0 on (1)", plane: Dynamical, c: 0, z: 1},
		{name: "c = 0 on (e^{0.3i})", plane: Dynamical, c: 0, z: cmplx.Rect(1, 0.3)},
		{name: "c = 0 outside", plane: Dynamical, c: 0, z: 1.5, exact: unit(1.5)},
		{name: "c = 0 just outside", plane: Dynamical, c: 0, z: 1.0001, exact: unit(1.0001)},
		{name: "c = −2 on the interval", plane: Dynamical, c: -2, z: 0.3},
		{name: "c = −2 off the interval", plane: Dynamical, c: -2, z: 0.5i},
		{name: "c = −3 fixed point (|z| > 2)", plane: Dynamical, c: -3, z: complex((1+math.Sqrt(13))/2, 0)},
		{name: "rabbit basin", plane: Dynamical, c: -0.1226 + 0.7449i, z: 0.2 + 0.1i},
		{name: "conjugate pair a", plane: Dynamical, c: -0.8 + 0.156i, z: 0.3 + 0.4i},
		{name: "conjugate pair b", plane: Dynamical, c: -0.8 - 0.156i, z: 0.3 - 0.4i},
		{name: "cardioid", plane: Parameter, c: -0.1 + 0.1i},
		{name: "period-2 disk", plane: Parameter, c: -1},
		{name: "period-3 window", plane: Parameter, c: -1.755},
		{name: "rabbit center", plane: Parameter, c: -0.1226 + 0.7449i},
		{name: "cusp ¼ (parabolic)", plane: Parameter, c: 0.25},
		{name: "¼ + 10⁻⁴", plane: Parameter, c: 0.2501},
		{name: "c = i (Misiurewicz)", plane: Parameter, c: 1i},
		{name: "c = −2 (tip)", plane: Parameter, c: -2},
		{name: "2 + 2i (rapid)", plane: Parameter, c: 2 + 2i},
	}
	for _, r := range rows {
		cx, cy := real(r.c), imag(r.c)
		x, y := real(r.z), imag(r.z)
		zx, zy := x, y
		if r.plane == Parameter {
			x, y, zx, zy = cx, cy, 0, 0
		}
		s := NewEvaluator(r.plane, engine.Vec{X: cx, Y: cy}, MaxIterations).Sample(x, y, MaxIterations)
		ref := reference(zx, zy, cx, cy, EscapeRadius(cx, cy), SmoothRadius, MaxIterations)
		smooth, ratio := "—", "—"
		if s.Class == Escaped {
			nu := float64(ref.smoothAt) - math.Log2(ref.smoothLogAb/lnRs)
			smooth = fmt.Sprintf("%.1e", s.Smooth-nu)
			if r.exact != nil {
				_, d := r.exact()
				ratio = fmt.Sprintf("%.4f", s.Distance/d)
			}
		}
		refNote := ""
		if s.Class == Escaped && ref.escape != int(s.Iterate) {
			refNote = fmt.Sprintf(" (reference %d)", ref.escape)
		}
		p("| %s | %s | %v | %v | %v | %d%s | %d | %d | %s | %s |", r.name, r.plane, r.c, r.z, s.Class, s.Iterate, refNote, s.Period, s.Attempts, smooth, ratio)
	}

	p("\n## Views at 1024 × 768, cap 2048, budget 50,000,000 (native, one core)")
	p("| view | plane | samples done | attempts | setup per step | time | escaped | interior | undecided | precision |")
	p("|---|---|---|---|---|---|---|---|---|---|")
	views := []struct {
		name string
		q    Request
	}{
		{"interior-heavy: main cardioid", Request{Plane: Parameter, View: View{Center: engine.Vec{X: -0.2}, Span: 0.6, Width: 1024, Height: 768}}},
		{"interior-heavy: rabbit", Request{Plane: Dynamical, C: engine.Vec{X: -0.1226, Y: 0.7449}, View: View{Span: 3, Width: 1024, Height: 768}}},
		{"overview: Mandelbrot set", Request{Plane: Parameter, View: View{Center: engine.Vec{X: -0.65}, Span: 3.3, Width: 1024, Height: 768}}},
		{"boundary-heavy: seahorse valley", Request{Plane: Parameter, View: View{Center: engine.Vec{X: -0.745, Y: 0.11}, Span: 0.02, Width: 1024, Height: 768}}},
		{"boundary-heavy: spirals ×4", Request{Plane: Dynamical, C: engine.Vec{X: -0.7269, Y: 0.1889}, View: View{Center: engine.Vec{}, Span: 1.0, Width: 1024, Height: 768}}},
		{"boundary-heavy: parabolic ¼", Request{Plane: Dynamical, C: engine.Vec{X: 0.25}, View: View{Span: 3, Width: 1024, Height: 768}}},
		{"rapidly escaping: far field", Request{Plane: Parameter, View: View{Center: engine.Vec{X: 2.5, Y: 2.5}, Span: 2, Width: 1024, Height: 768}}},
		{"rapidly escaping: dust c = −3", Request{Plane: Dynamical, C: engine.Vec{X: -3}, View: View{Span: 6, Width: 1024, Height: 768}}},
	}
	for _, v := range views {
		q := v.q
		q.Iterations, q.Remaining = MaxIterations, DefaultBudget
		start := time.Now()
		f, total, _ := render(t, q, 1<<20)
		elapsed := time.Since(start)
		counts := map[Class]int{}
		for _, c := range f.class {
			counts[Class(c)]++
		}
		n := q.View.Width * q.View.Height
		setup := 0
		if q.Plane == Dynamical {
			setup = NewEvaluator(Dynamical, q.C, MaxIterations).Setup()
		}
		p("| %s | %s | %.1f%% | %d | %d | %v | %d | %d | %d | %d |", v.name, q.Plane, 100*float64(n-counts[Pending])/float64(n), total, setup, elapsed.Round(time.Millisecond),
			counts[Escaped], counts[Interior], counts[Undecided], counts[Precision])
	}

	p("\n## Caps: a decision within 256 iterations is unchanged at 2048")
	for _, v := range views[:6] {
		q := v.q
		lo, hi := NewEvaluator(q.Plane, q.C, 256), NewEvaluator(q.Plane, q.C, 2048)
		w, h := 256, 192
		view := q.View
		view.Width, view.Height = w, h
		same, changed, undecided, resolved := 0, 0, 0, 0
		for j := 0; j < h; j++ {
			for i := 0; i < w; i++ {
				x, y := view.Point(i, j)
				a, c := lo.Sample(x, y, 256), hi.Sample(x, y, 2048)
				switch {
				case a.Class == Undecided:
					undecided++
					if c.Class != Undecided {
						resolved++
					}
				case a.Class == c.Class:
					same++
				default:
					changed++
				}
			}
		}
		p("- %s: %d decided alike, %d changed, %d undecided at 256 of which %d decided at 2048", v.name, same, changed, undecided, resolved)
	}

	p("\n## Resolution: coarse pixel centers against the nested centers of a 3× finer view")
	for _, v := range views[:6] {
		q := v.q
		e := NewEvaluator(q.Plane, q.C, 1024)
		coarse := q.View
		coarse.Width, coarse.Height = 128, 96
		fine := coarse
		fine.Width, fine.Height = 384, 288
		agree, differ, maxStart := 0, 0, 0.0
		for j := 0; j < coarse.Height; j++ {
			for i := 0; i < coarse.Width; i++ {
				x0, y0 := coarse.Point(i, j)
				x1, y1 := fine.Point(3*i+1, 3*j+1)
				maxStart = math.Max(maxStart, math.Hypot(x1-x0, y1-y0))
				if e.Sample(x0, y0, 1024).Class == e.Sample(x1, y1, 1024).Class {
					agree++
				} else {
					differ++
				}
			}
		}
		p("- %s: %d agree, %d differ; nested centers differ by at most %.1e", v.name, agree, differ, maxStart)
	}

	p("\n## Target-resolution stills and film frames (native, one core, no aggregate budget)")
	for _, s := range []struct {
		name string
		q    Request
	}{
		{"still 4096 × 3072, Mandelbrot overview, cap 1024", Request{Plane: Parameter, View: View{Center: engine.Vec{X: -0.65}, Span: 3.3, Width: 4096, Height: 3072}, Iterations: 1024}},
		{"still 4096 × 3072, rabbit, cap 1024", Request{Plane: Dynamical, C: engine.Vec{X: -0.1226, Y: 0.7449}, View: View{Span: 3, Width: 4096, Height: 3072}, Iterations: 1024}},
		{"film frame 1920 × 1080, spirals, cap 1024", Request{Plane: Dynamical, C: engine.Vec{X: -0.7269, Y: 0.1889}, View: View{Span: 4.1, Width: 1920, Height: 1080}, Iterations: 1024}},
		{"film frame 1920 × 1080, seahorse valley, cap 2048", Request{Plane: Parameter, View: View{Center: engine.Vec{X: -0.745, Y: 0.11}, Span: 0.02, Width: 1920, Height: 1080}, Iterations: 2048}},
	} {
		e := NewEvaluator(s.q.Plane, s.q.C, s.q.Iterations)
		start := time.Now()
		attempts := 0
		for j := 0; j < s.q.View.Height; j++ {
			for i := 0; i < s.q.View.Width; i++ {
				x, y := s.q.View.Point(i, j)
				attempts += int(e.Sample(x, y, s.q.Iterations).Attempts)
			}
		}
		n := s.q.View.Width * s.q.View.Height
		p("- %s: %d samples, %d attempts (%.0f per sample), %v; fields %.0f MiB", s.name, n, attempts, float64(attempts)/float64(n),
			time.Since(start).Round(time.Millisecond), float64(25*n)/(1<<20))
	}

	p("\n## Precision floor (pixel spacing at 1024 samples across)")
	for _, m := range []float64{0, 0.5, 1.5, 3.9} {
		v := View{Center: engine.Vec{X: m}, Width: 1024, Height: 768}
		f := v.Floor()
		p("- center %.1f: spacing ≥ %.2e, span ≥ %.2e (zoom %.1e on a span of 4)", m, f, f*1024, 4/(f*1024))
	}
}
