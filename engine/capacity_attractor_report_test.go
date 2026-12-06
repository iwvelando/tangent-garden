package engine

import (
	"fmt"
	"math"
	"os"
	"testing"
	"time"
)

// #585's attractor candidates: each preset's map at the 1,024-cell ceiling,
// accumulating its preset count, the 5,000,000 ceiling, and 1.5× and 2× of
// it. Two measures, both from the returned counts:
//   - the density's convergence: the L1 distance of the normalized counts
//     from a reference accumulating 40,000,000 iterates (an estimate's
//     statistical error, which falls like 1/√N);
//   - visible grain: the share of visited cells whose Poisson noise moves
//     the drawn opacity, log(1 + n)/log(1 + max), by a step of 1/255 or
//     more (σ ≈ 1/(√n·ln(1 + max))).
//
// The drawing is not invariant under N: opacity is relative to the
// busiest cell, so more iterates also flatten its contrast. That change of
// look, not only the noise, is for the owner to judge.
//
//	CAPACITY_REPORT=1 go test ./engine -run TestCapacityAttractorCandidates -v -timeout 30m
func TestCapacityAttractorCandidates(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 to print #585's attractor candidates")
	}
	saved := maxIterates
	defer func() { maxIterates = saved }()
	maxIterates = 40_000_000
	presets := loadPresets(t)
	fmt.Println("| Map | Iterates | Visited cells | Grain-visible share | L1 from 40M reference | Native ms (fit: two passes) |")
	fmt.Println("| --- | --- | --- | --- | --- | --- |")
	for _, p := range presets {
		if p.Config.Curve.Format != "attractor" {
			continue
		}
		a := p.Config.Curve.Attractor
		a.Cells = 1024
		run := func(n int) (*AttractorResult, float64) {
			v := a
			v.Iterates = n
			start := time.Now()
			r, err := v.density(p.Config.Lines)
			if err != nil {
				t.Fatal(err)
			}
			return r, millis(start)
		}
		// A fitted window depends on the iterates counted; compare all
		// against the reference's window so the cells coincide.
		ref, _ := run(40_000_000)
		a.Fit, a.Window = false, ref.Window
		ref, _ = run(40_000_000)
		norm := func(r *AttractorResult) []float64 {
			out := make([]float64, len(r.Counts))
			total := 0.0
			for _, c := range r.Counts {
				total += float64(c)
			}
			for i, c := range r.Counts {
				out[i] = float64(c) / total
			}
			return out
		}
		reference := norm(ref)
		for _, n := range []int{p.Config.Curve.Attractor.Iterates, 5_000_000, 7_500_000, 10_000_000} {
			fitted := a
			fitted.Fit, fitted.Iterates = true, n
			start := time.Now()
			if _, err := fitted.density(p.Config.Lines); err != nil {
				t.Fatal(err)
			}
			ms := millis(start)
			r, _ := run(n)
			d := norm(r)
			l1, visited, grainy := 0.0, 0, 0
			top := math.Log1p(float64(r.Max))
			for i := range d {
				l1 += math.Abs(d[i] - reference[i])
				if c := r.Counts[i]; c > 0 {
					visited++
					if 1/(math.Sqrt(float64(c))*top) >= 1.0/255 {
						grainy++
					}
				}
			}
			fmt.Printf("| %s | %d | %d | %.0f%% | %.3f | %.0f |\n", a.Map, n, visited, 100*float64(grainy)/float64(visited), l1, ms)
		}
	}
}
