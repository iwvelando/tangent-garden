package engine3

import (
	"fmt"
	"math"
	"os"
	"strings"
	"testing"
	"time"
)

// TestHarmonicImportReport is #583's spatial half: the two reported planar
// sources lifted into space, and a knot rippled the same way, fitted under
// the shared outline caps. A source-parameter fit is compared with the source
// at off-grid parameters; an arc-length fit only by its sample residual.
func TestHarmonicImportReport(t *testing.T) {
	if os.Getenv("IMPORT_REPORT") == "" {
		t.Skip("set IMPORT_REPORT=1")
	}
	loopsX := "cos(t) + 0.35*cos(4*t) + 0.1225*cos(16*t) + 0.042875*cos(64*t) + 0.01500625*cos(256*t)"
	loopsY := "sin(t) + 0.35*sin(4*t) + 0.1225*sin(16*t) + 0.042875*sin(64*t) + 0.01500625*sin(256*t)"
	cases := []struct {
		name string
		q    Request
	}{
		{"Loops upon loops, z = 0", Request{Format: "parametric", Curve: Curve{X: loopsX, Y: loopsY, Z: "0", Max: 2 * math.Pi}}},
		{"Loops, z = 0.3 sin 3t", Request{Format: "parametric", Curve: Curve{X: loopsX, Y: loopsY, Z: "0.3*sin(3*t)", Max: 2 * math.Pi}}},
		{"Ripples, z = 0", Request{Format: "parametric", Curve: Curve{X: "cos(t) + 0.03*cos(233*t)", Y: "sin(t) + 0.03*sin(233*t)", Z: "0", Max: 2 * math.Pi}}},
		{"Ripples, z = 0.03 sin 233t", Request{Format: "parametric", Curve: Curve{X: "cos(t)", Y: "sin(t)", Z: "0.03*sin(233*t)", Max: 2 * math.Pi}}},
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n%-28s %-12s %-14s %6s %7s %7s %5s %9s %9s\n", "case", "parameter", "caps", "points", "evals", "native", "terms", "sample", "indep.")
	for _, c := range cases {
		for _, parameter := range []string{HarmonicFitArcLength, HarmonicFitSource} {
			for _, caps := range []harmonicCaps{{4096, 32768}, {8192, 65536}, {16384, 131072}} {
				start := time.Now()
				f, err := fitHarmonicSource(c.q, parameter, false, caps)
				ms := float64(time.Since(start).Microseconds()) / 1000
				row := fmt.Sprintf("%-28s %-12s %-14s", c.name, parameter, fmt.Sprintf("%d/%d", caps.points, caps.evaluations))
				if err != nil {
					fmt.Fprintf(&b, "%s refused: %s\n", row, err)
					continue
				}
				r, err := f.Select(8)
				if err != nil {
					t.Fatal(err)
				}
				indep := math.NaN()
				if parameter == HarmonicFitSource {
					base, lo, hi, _, err := compile(c.q, nil)
					if err != nil {
						t.Fatal(err)
					}
					at := c.q.position(base)
					indep = 0
					for j := 0; j < 16381; j++ {
						u := (float64(j) + .3819660112501051) / 16381
						s := 2 * math.Pi * u
						p := r.Curve.Center
						for _, term := range r.Curve.Terms {
							p = p.add(term.Cosine.mul(math.Cos(term.Frequency * s))).add(term.Sine.mul(math.Sin(term.Frequency * s)))
						}
						indep = math.Max(indep, p.sub(at(lo+(hi-lo)*u)).norm())
					}
				}
				fmt.Fprintf(&b, "%s %6d %7d %5.1fms %5d %9.2e %9.2e\n", row, len(f.outline.Points), f.outline.Evaluations, ms, f.Available(),
					r.MaxResidual/r.Extent, indep/r.Extent)
			}
		}
	}
	t.Log(b.String())
}
