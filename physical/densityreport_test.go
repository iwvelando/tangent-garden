package physical

import (
	"encoding/json"
	"fmt"
	"math"
	"math/cmplx"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

// densityCases are the research's sources (#773), as the preview's
// (web/relief/density-research.ts): studies and finite sets on one 120 mm
// plaque.
func densityCases(t testing.TB) map[string]PlanarSolidRequest {
	set := func(blur float64, lines ...[4]float64) PlanarSolidRequest {
		q := densityRequest(t, 121, Density{Blur: blur, High: 6})
		q.Source = PlanarSource{Kind: PlanarPolylineKind, Name: "Lines"}
		for i, l := range lines {
			q.Source.Polylines = append(q.Source.Polylines, PlanarPolyline{ID: fmt.Sprint(i), Points: [][2]float64{{l[0], l[1]}, {l[2], l[3]}}})
		}
		q.Disk = &PlanarDisk{Radius: 57}
		return q
	}
	study := func(x, y, fx, fy string, lines int) PlanarSolidRequest {
		q := densityRequest(t, lines, Density{Blur: 2, High: 6})
		b, err := json.Marshal(map[string]any{
			"kind": "envelope", "samples": 2401, "lines": lines,
			"curve":    map[string]any{"format": "parametric", "x": x, "y": y, "min": 0, "max": 2 * math.Pi, "a": 2},
			"envelope": map[string]any{"mode": "chord", "x": fx, "y": fy},
		})
		if err != nil {
			t.Fatal(err)
		}
		q.Source.Studies[0] = b
		return q
	}
	out := map[string]PlanarSolidRequest{
		"envelope":  study("cos(t)", "sin(t)", "cos(2*t)", "sin(2*t)", 121),
		"three":     study("cos(t)", "sin(t)", "cos(4*t)", "sin(4*t)", 201),
		"uneven":    study("cos(t+0.8*sin(t))", "sin(t+0.8*sin(t))", "cos(2*t+1.6*sin(t))", "sin(2*t+1.6*sin(t))", 121),
		"hatch":     study("t/pi-1", "-1", "t/pi-1", "1", 61),
		"fan":       study("(t/pi-1)*0.5", "-1", "t/pi-1", "1", 61),
		"hub":       study("cos(t/2)", "sin(t/2)", "-cos(t/2)", "-sin(t/2)", 61),
		"crossing":  set(2, [4]float64{-45, -20, 45, 20}, [4]float64{-45, 20, 45, -20}),
		"duplicate": set(2, [4]float64{-45, 15, 45, 15}, [4]float64{-45, -15, 45, -15}, [4]float64{-45, -15, 45, -15}),
		"gap":       set(2, [4]float64{-45, 20, 45, 20}, [4]float64{-45, 25, 45, 25}, [4]float64{-45, -10, 45, -10}, [4]float64{-45, -13, 45, -13}, [4]float64{-45, -30, 45, -30}, [4]float64{-45, -31.5, 45, -31.5}),
	}
	var bundle [][4]float64
	for i := range 9 {
		v := float64(i - 4)
		bundle = append(bundle, [4]float64{-50, v * 0.15, 50, v * 0.9})
	}
	out["bundle"] = set(2, bundle...)
	cut := out["envelope"]
	cut.Disk = &PlanarDisk{X: -0.35, Y: 0.35, Radius: 0.5}
	out["cut"] = cut
	// The small prototype: 60 mm across, a 1.5 mm blur, 4 mm high.
	small := out["envelope"]
	small.Diameter = 60
	small.Density = &Density{Blur: 1.5, High: 4}
	out["small"] = small
	return out
}

// TestDensityReport prints what docs and issue #773 quote. DENSITY_REPORT=1
// runs it, and DENSITY_OUT=<dir> saves the packages it slices.
func TestDensityReport(t *testing.T) {
	if os.Getenv("DENSITY_REPORT") == "" {
		t.Skip("set DENSITY_REPORT=1")
	}
	cases := densityCases(t)
	names := make([]string, 0, len(cases))
	for n := range cases {
		names = append(names, n)
	}
	slices.Sort(names)
	fmt.Println("case       lines  used  pitch  even  crowded  peak  peak/even  >full  empty  mass/length  valid  tri  ms(field solid check package)")
	for _, n := range names {
		s, err := BuildPlanarSolid(cases[n], DefaultLimits)
		if err != nil {
			fmt.Println(n, err)
			continue
		}
		r, ms := s.DensityReport, s.Stats.Millis
		fmt.Printf("%-10s %4d %5d  %.2f  %.3f  %.3f  %.3f  %5.2f  %.3f  %.3f  %.5f  %v  %d  %.0f %.0f %.0f %.0f\n", n, r.Drawn, r.Lines, r.Pitch, r.Even, r.Crowded, r.Peak, r.Peak/r.Even, r.Clipped, r.Empty,
			r.Mass/r.Length, s.Validated, s.Stats.Triangles, ms["field"], ms["solid"], ms["check"], ms["package"])
		if dir := os.Getenv("DENSITY_OUT"); dir != "" {
			if err := os.WriteFile(filepath.Join(dir, n+".3mf"), s.Package, 0o644); err != nil {
				t.Fatal(err)
			}
			// The section across x = 0, for scripts/density-slices.mjs.
			q := cases[n]
			d := *q.Density
			d.Section, d.Draft, q.Density = 90, true, &d
			w, err := BuildPlanarSolid(q, DefaultLimits)
			if err != nil {
				t.Fatal(err)
			}
			tall := make([]float64, len(w.DensityReport.Section))
			for i, v := range w.DensityReport.Section {
				tall[i] = 1.6 + d.High*d.share(v/w.DensityReport.Full)
			}
			b, _ := json.Marshal(map[string]any{"radius": w.Radius, "heights": tall, "contacts": w.DensityReport.Contacts})
			if err := os.WriteFile(filepath.Join(dir, n+".section.json"), b, 0o644); err != nil {
				t.Fatal(err)
			}
		}
	}

	fmt.Println("\nridge beside the cardioid, away from its cusp: offset/blur, height over 3 blurs further out, half-height width/blur")
	for _, h := range []float64{1, 1.5, 2, 3, 4, 6} {
		ls, r := chordLines(t, "t", "2*t", 121, "", h)
		var off, over, wide, peaks []float64
		for k := range 24 {
			th := -1.8 + 3.6*float64(k)/23
			c := (2*cmplx.Rect(1, th) + cmplx.Rect(1, 2*th)) / 3 * 57
			d := cmplx.Rect(1, th) + cmplx.Rect(1, 2*th)
			// Three chords pass through a point outside, one inside.
			nrm := d / complex(cmplx.Abs(d), 0)
			at := func(x float64) float64 { return densityAt(ls, c+nrm*complex(x*h, 0), h) }
			best, where := 0.0, 0.0
			for x := -1.0; x <= 1.5; x += 0.01 {
				if v := at(x); v > best {
					best, where = v, x
				}
			}
			lo, hi := where, where
			for at(lo) > best/2 && lo > -5 {
				lo -= 0.02
			}
			for at(hi) > best/2 && hi < 8 {
				hi += 0.02
			}
			off, over, wide, peaks = append(off, where), append(over, best/at(3)), append(wide, hi-lo), append(peaks, best)
		}
		med := func(v []float64) float64 { v = slices.Clone(v); slices.Sort(v); return v[len(v)/2] }
		fmt.Printf("blur %.1f lines %d  offset %.2f (%.2f to %.2f)  over %.2f  width %.2f  peak %.3f  peak·sqrt(blur) %.3f\n",
			h, r.Lines, med(off), slices.Min(off), slices.Max(off), med(over), med(wide), med(peaks), med(peaks)*math.Sqrt(h))
	}

	fmt.Println("\npeak over even by blur and case")
	for _, n := range []string{"envelope", "three", "uneven", "hatch", "fan", "hub"} {
		var b strings.Builder
		for _, h := range []float64{1, 2, 3, 4, 6} {
			q := cases[n]
			d := *q.Density
			d.Blur, q.Density = h, &d
			_, r, _, _, err := densitySource(q, 57)
			if err != nil {
				t.Fatal(err)
			}
			ls, _, _, _, _ := densitySource(q, 57)
			g := sampleDensity(ls, h, 0.3, 60, "")
			fmt.Fprintf(&b, "  %.0f: %.2f", h, slices.Max(g.rho)/r.Even)
		}
		fmt.Printf("%-9s%s\n", n, b.String())
	}

	fmt.Println("\nheights against a 0.05 mm-grid truth along random points, by grid step, envelope")
	ls, _, _, _, _ := densitySource(cases["envelope"], 57)
	peak := slices.Max(sampleDensity(ls, 2, 0.3, 60, "").rho)
	for _, step := range []float64{0.8, 0.6, 0.4, 0.3, 0.2} {
		g := sampleDensity(ls, 2, step, 60, "")
		worst, sum, count := 0.0, 0.0, 0
		mid := float64(g.n-1) / 2
		for k := range 20000 {
			x := cmplx.Rect(56*math.Sqrt(float64(k)/20000), 2.399963*float64(k))
			u, v := real(x)/step+mid, imag(x)/step+mid
			i, j := int(u), int(v)
			u, v = u-float64(i), v-float64(j)
			a := (1-v)*((1-u)*g.rho[j*g.n+i]+u*g.rho[j*g.n+i+1]) + v*((1-u)*g.rho[(j+1)*g.n+i]+u*g.rho[(j+1)*g.n+i+1])
			e := math.Abs(a-densityAt(ls, x, 2)) / peak * 6
			worst, sum, count = math.Max(worst, e), sum+e*e, count+1
		}
		fmt.Printf("step %.1f  worst %.4f mm  rms %.4f mm of 6\n", step, worst, math.Sqrt(sum/float64(count)))
	}

	fmt.Println("\nkernels: middle of a 5 mm gap and beside a line at 1.1 blurs, over one line; moved by cutting each line in 20; steepest step over 0.05 mm, of the peak")
	for _, k := range []string{KernelCompact, KernelGaussian, KernelStrokes} {
		at := func(ls []densityLine, x complex128) float64 {
			v := 0.0
			for _, l := range ls {
				v += l.w * kernelOf(k)(x, l.a, l.b, 2)
			}
			return v
		}
		gap, _, _, _, _ := densitySource(cases["gap"], 57)
		one := at(gap[:1], gap[0].a/2+gap[0].b/2)
		var cut []densityLine
		for _, l := range gap {
			for i := range 20 {
				p := func(u int) complex128 { return l.a + complex(float64(u)/20, 0)*(l.b-l.a) }
				cut = append(cut, densityLine{p(i), p(i + 1), l.w, 0})
			}
		}
		moved := 0.0
		for _, x := range overPlaque(20000) {
			moved = math.Max(moved, math.Abs(at(cut, x)-at(gap, x)))
		}
		steep, last, peak := 0.0, 0.0, 0.0
		for i := range 2400 {
			v := at(ls, complex(float64(i)*0.05-60, 11))
			steep, last, peak = math.Max(steep, math.Abs(v-last)), v, math.Max(peak, v)
		}
		fmt.Printf("%-8s  gap %.4f  beside %.4f  cut %.4f  step %.4f\n", k, at(gap, 22.5i)/one, at(gap[:1], complex(0, 20-2.2))/one, moved/one, steep/peak)
	}

	fmt.Println("\nleast blur the engine's 2,048 lines resolve, by study and plaque")
	for _, n := range []string{"envelope", "three", "uneven"} {
		for _, d := range []float64{60, 120, 200} {
			q := cases[n]
			den := *q.Density
			q.Density = &den
			for den.Blur = 0.2; den.Blur < 10; den.Blur += 0.1 {
				if _, r, _, _, err := densitySource(q, d/2-3); err == nil && r.Resolved {
					break
				}
			}
			fmt.Printf("%s at %.0f mm: %.1f mm\n", n, d, den.Blur)
		}
	}

	fmt.Println("\ncost by diameter")
	for _, d := range []float64{60, 120, 200, 256} {
		q := cases["envelope"]
		q.Diameter = d
		runtime.GC()
		at := time.Now()
		s, err := BuildPlanarSolid(q, DefaultLimits)
		if err != nil {
			fmt.Println(d, err)
			continue
		}
		fmt.Printf("%.0f mm  grid %.2f  lines %d  %d triangles  package %.1f MB  %v  valid %v\n", d, s.Grid, s.DensityReport.Lines, s.Stats.Triangles, float64(len(s.Package))/1e6, time.Since(at).Round(time.Millisecond), s.Validated)
	}
}
