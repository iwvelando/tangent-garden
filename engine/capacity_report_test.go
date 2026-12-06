package engine

import (
	"fmt"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine/refine"
)

// #585's utilization report: every shipped planar preset through Compute,
// as the preset opens and with refinement between samples on (a reader can
// turn it on for any preset), recording how close each one comes to the
// ceilings CAP3 owns and which it reaches. A ceiling that no artwork
// reaches is evidence about the art, not a proof of the largest safe value.
//
//	CAPACITY_REPORT=1 go test ./engine -run TestCapacityUtilizationReport -v
func TestCapacityUtilizationReport(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 to print #585's utilization report")
	}
	type row struct {
		title, refine                      string
		kind, format                       string
		samples, lines                     int
		inserted, unresolved, paths        int
		exhausted                          bool
		contourPoints, attractorIterations int
		cells, stack                       int
		ends                               string
		warnings                           []string
		ms                                 float64
	}
	var rows []row
	reached := map[string][]string{}
	for _, p := range loadPresets(t) {
		modes := []bool{p.Config.Adaptive}
		if !p.Config.Adaptive && refines(p.Config.Curve.Format) {
			modes = append(modes, true)
		}
		for _, adaptive := range modes {
			q := p.Config
			q.Adaptive = adaptive
			start := time.Now()
			r, err := Compute(q)
			ms := float64(time.Since(start).Microseconds()) / 1000
			if err != nil {
				t.Errorf("%s: %v", p.Title, err)
				continue
			}
			x := row{title: p.Title, kind: q.Kind, format: q.Curve.Format, samples: q.Samples, lines: q.Lines, warnings: r.Warnings, ms: ms}
			if adaptive != p.Config.Adaptive {
				x.refine = "on (reader)"
			} else if adaptive {
				x.refine = "on"
			} else {
				x.refine = "off"
			}
			if a := r.Adaptive; a != nil {
				all := append([]*RefinedPath{a.Base, a.Input, a.Derived}, a.Family...)
				for _, path := range all {
					if path == nil {
						continue
					}
					x.paths++
					x.inserted = max(x.inserted, path.Inserted)
					x.unresolved += path.Unresolved
					x.exhausted = x.exhausted || path.Exhausted
				}
			}
			if c := r.Contours; c != nil {
				count := func(s LevelSet) {
					for _, k := range s.Contours {
						x.contourPoints += len(k.Points)
					}
				}
				count(c.Curve)
				for _, s := range c.Family {
					count(s)
				}
				x.cells = max(c.Columns, c.Rows)
			}
			if a := r.Attractor; a != nil {
				x.attractorIterations = a.Accumulated
				x.cells = max(a.Columns, a.Rows)
			}
			if q.Stack.Enabled {
				x.stack = q.Stack.Count * q.Samples
			}
			if f := r.Field; f != nil {
				var reasons []string
				for _, e := range f.Ends {
					reasons = append(reasons, e.Reason)
				}
				x.ends = strings.Join(reasons, ",")
			}
			if c := r.Pursuit; c != nil && c.Exhausted {
				x.ends = "pursuit exhausted"
			}
			rows = append(rows, x)
			// Which ceilings this study reaches.
			hit := func(name string) {
				reached[name] = append(reached[name], fmt.Sprintf("%s [refine %s]", p.Title, x.refine))
			}
			if x.exhausted {
				hit(fmt.Sprintf("refinement budget %d", refine.Budget))
			}
			if x.unresolved > 0 && !x.exhausted {
				hit(fmt.Sprintf("refinement depth %d (unresolved, not exhausted)", refine.Depth))
			}
			if q.Samples == 32768 {
				hit("samples 32,768")
			}
			if q.Lines == 2048 {
				hit("lines 2,048")
			}
			if strings.Contains(x.ends, "exhausted") {
				hit("integration step budget")
			}
			for _, w := range r.Warnings {
				switch {
				case strings.Contains(w, "grid edges"):
					hit("contour crossings 65,536")
				case strings.Contains(w, "stopped being refined"):
					hit("contour points 131,072")
				}
			}
		}
	}
	fmt.Println("| Preset | Refine | Kind/format | Samples | Lines | Max inserted/path | Unresolved | Exhausted | Contour pts | Cells | Attractor iterates | Stack pts | Ends | Native ms |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
	for _, x := range rows {
		fmt.Printf("| %s | %s | %s/%s | %d | %d | %d | %d | %v | %d | %d | %d | %d | %s | %.1f |\n",
			x.title, x.refine, x.kind, x.format, x.samples, x.lines, x.inserted, x.unresolved, x.exhausted,
			x.contourPoints, x.cells, x.attractorIterations, x.stack, x.ends, x.ms)
	}
	fmt.Println()
	fmt.Println("Ceilings reached:")
	names := make([]string, 0, len(reached))
	for k := range reached {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		fmt.Printf("- %s: %d — %s\n", k, len(reached[k]), strings.Join(reached[k], "; "))
	}
	// Largest settings among the presets, against each ceiling.
	most := map[string]int{}
	for _, x := range rows {
		most["samples (32,768)"] = max(most["samples (32,768)"], x.samples)
		most["lines (2,048)"] = max(most["lines (2,048)"], x.lines)
		most["inserted per path (16,384)"] = max(most["inserted per path (16,384)"], x.inserted)
		most["contour points (131,072)"] = max(most["contour points (131,072)"], x.contourPoints)
		most["attractor iterates (5,000,000)"] = max(most["attractor iterates (5,000,000)"], x.attractorIterations)
		most["stack points (131,072)"] = max(most["stack points (131,072)"], x.stack)
		if x.kind != "" && x.contourPoints > 0 || x.attractorIterations > 0 {
			most["grid cells (1,024)"] = max(most["grid cells (1,024)"], x.cells)
		}
	}
	keys := make([]string, 0, len(most))
	for k := range most {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	fmt.Println()
	fmt.Println("Largest preset use:")
	for _, k := range keys {
		fmt.Printf("- %s: %d\n", k, most[k])
	}
}

// #585's adversarial refinement cases: ordinary edits that ask refinement
// for the most, at 1×, and refined to a 1,000× view of a dense stretch.
//
//	CAPACITY_REPORT=1 go test ./engine -run TestCapacityRefinementCases -v
func TestCapacityRefinementCases(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 to print #585's refinement cases")
	}
	var loops Request
	for _, p := range loadPresets(t) {
		if p.Title == "Loops upon loops" {
			loops = p.Config
		}
	}
	fast := loops
	fast.Curve.Terms = append([]Term(nil), loops.Curve.Terms...)
	fast.Curve.Terms = append(fast.Curve.Terms, Term{Frequency: 1000, Radius: 0.02}, Term{Frequency: -997, Radius: 0.02})
	fmt.Println("| Case | Samples | View | Max inserted/path | Unresolved | Exhausted | Native ms |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- |")
	for _, c := range []struct {
		name string
		q    Request
	}{
		{"Loops upon loops", loops},
		{"Loops plus frequencies 1,000 and −997", fast},
	} {
		for _, samples := range []int{1025, 8193, 32768} {
			for _, zoom := range []float64{0, 20, 1000} {
				q := c.q
				q.Samples, q.Adaptive = samples, true
				label := "1×"
				if zoom > 0 {
					// A view of width 4/zoom about the curve's start.
					p := Vec{X: 0, Y: 0}
					if r, err := Compute(Request{Kind: q.Kind, Curve: q.Curve, Samples: 64, Lines: 2, Pole: q.Pole, Inversion: q.Inversion}); err == nil && r.Base[0] != nil {
						p = *r.Base[0]
					}
					h := 2 / zoom
					q.View = &View{X0: p.X - h, Y0: p.Y - h, X1: p.X + h, Y1: p.Y + h}
					label = fmt.Sprintf("%.0f× at the start", zoom)
				}
				start := time.Now()
				r, err := Compute(q)
				ms := float64(time.Since(start).Microseconds()) / 1000
				if err != nil {
					fmt.Printf("| %s | %d | %s | refused: %v |\n", c.name, samples, label, err)
					continue
				}
				inserted, unresolved, exhausted := 0, 0, false
				if a := r.Adaptive; a != nil {
					for _, path := range append([]*RefinedPath{a.Base, a.Input, a.Derived}, a.Family...) {
						if path != nil {
							inserted = max(inserted, path.Inserted)
							unresolved += path.Unresolved
							exhausted = exhausted || path.Exhausted
						}
					}
				}
				fmt.Printf("| %s | %d | %s | %d | %d | %v | %.0f |\n", c.name, samples, label, inserted, unresolved, exhausted, ms)
			}
		}
	}
}
