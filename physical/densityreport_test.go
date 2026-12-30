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

// densityCases are the sources a ridge must come from, and those it must not
// (#773): studies and finite sets on one 120 mm plaque.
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
		s, err := BuildPlanarSolid(cases[n], DensityLimits)
		if err != nil {
			fmt.Println(n, err)
			continue
		}
		r, ms := s.DensityReport, s.Stats.Millis
		fmt.Printf("%-10s %4d %5d  %.2f  %.3f  %.3f  %.3f  %5.2f  %.3f  %.3f  %.5f  %v  %d  %.0f %.0f %.0f %.0f\n", n, r.Drawn, r.Lines, r.Pitch, r.Even, r.Crowded, r.Peak, r.Peak/r.Even, r.Clipped, r.Empty,
			r.mass/r.length, s.Validated, s.Stats.Triangles, ms["field"], ms["solid"], ms["check"], ms["package"])
		if dir := os.Getenv("DENSITY_OUT"); dir != "" {
			if err := os.WriteFile(filepath.Join(dir, n+".3mf"), s.Package, 0o644); err != nil {
				t.Fatal(err)
			}
			// The section across x = 0, for scripts/density-slices.mjs.
			d := cases[n].Density
			tall := make([]float64, densityAcross)
			for i, v := range r.Sections[90*densityAcross:][:densityAcross] {
				tall[i] = 1.6 + d.High*d.share(float64(v)/r.Full)
			}
			// Where the envelope crosses it.
			contacts := []float64{}
			for i := 2; i < len(r.Envelope); i += 2 {
				x0, y0, x1, y1 := float64(r.Envelope[i-2]), float64(r.Envelope[i-1]), float64(r.Envelope[i]), float64(r.Envelope[i+1])
				if x0 < 0 != (x1 < 0) && math.Hypot(x1-x0, y1-y0) < s.Radius/2 {
					contacts = append(contacts, y0+(y1-y0)*x0/(x0-x1))
				}
			}
			b, _ := json.Marshal(map[string]any{"radius": s.Radius, "heights": tall, "contacts": contacts})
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
			ls, r := gather(t, q)
			g := sampleDensity(ls, h, 0.3, 60, 401, 0)
			fmt.Fprintf(&b, "  %.0f: %.2f", h, slices.Max(g.rho)/r.Even)
		}
		fmt.Printf("%-9s%s\n", n, b.String())
	}

	fmt.Println("\nheights against a 0.05 mm-grid truth along random points, by grid step, envelope")
	ls, _ := gather(t, cases["envelope"])
	peak := slices.Max(sampleDensity(ls, 2, 0.3, 60, 401, 0).rho)
	for _, step := range []float64{0.8, 0.6, 0.4, 0.3, 0.2} {
		g := sampleDensity(ls, 2, step, 60, 2*int(math.Ceil(60/step))+1, 0)
		worst, sum, count := 0.0, 0.0, 0
		for k := range 20000 {
			x := cmplx.Rect(56*math.Sqrt(float64(k)/20000), 2.399963*float64(k))
			e := math.Abs(g.between(x)-densityAt(ls, x, 2)) / peak * 6
			worst, sum, count = math.Max(worst, e), sum+e*e, count+1
		}
		fmt.Printf("step %.1f  worst %.4f mm  rms %.4f mm of 6\n", step, worst, math.Sqrt(sum/float64(count)))
	}

	fmt.Println("\nleast blur the lines resolve, by study and plaque: lines used at 0.2 mm")
	for _, n := range []string{"envelope", "three", "uneven"} {
		for _, d := range []float64{60, 120, 200, 300} {
			q := cases[n]
			den := *q.Density
			q.Density = &den
			den.Blur = 0.2
			src, err := densitySource(q, d/2-3)
			if err != nil {
				t.Fatal(err)
			}
			fmt.Printf("%s at %.0f mm: %d lines, pitch %.3f, resolved %v\n", n, d, src.report.Lines, src.report.Pitch, src.report.Resolved)
		}
	}

	fmt.Println("\ncost by diameter, blur and rise")
	for _, c := range [][3]float64{{60, 2, 6}, {120, 2, 6}, {200, 2, 6}, {300, 2, 6}, {120, 1, 6}, {120, 0.5, 6}, {120, 0.2, 6}, {300, 0.5, 6}, {300, 0.2, 6}, {120, 20, 6}, {120, 300, 6}, {120, 2, 60}, {120, 2, 250}, {120, 2, 2000}} {
		q := cases["envelope"]
		d := *q.Density
		q.Diameter, d.Blur, d.High, q.Density = c[0], c[1], c[2], &d
		runtime.GC()
		at := time.Now()
		s, err := BuildPlanarSolid(q, DensityLimits)
		if err != nil {
			fmt.Println(c, err)
			continue
		}
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)
		failed := []string{}
		for _, k := range s.Checks {
			if k.Required && k.Status != StatusPass {
				failed = append(failed, k.ID)
			}
		}
		fmt.Printf("%.0f mm blur %.1f rise %.0f  grid %.3f  nodes %d  lines %d  %d triangles %d vertices %d pairs  package %.1f MB  %v  %v fails %v\n", c[0], c[1], c[2], s.Grid, s.Stats.Nodes, s.DensityReport.Lines, s.Stats.Triangles, s.Stats.Vertices, s.Stats.PairTests, float64(len(s.Package))/1e6, time.Since(at).Round(time.Millisecond), s.Stats.Millis, failed)
	}
}
