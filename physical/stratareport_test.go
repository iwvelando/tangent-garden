package physical

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine"
	"tangentgarden/engine/shorten"
)

func bloomSource(petals int, depth float64) shorten.FrameRequest {
	return shorten.FrameRequest{Bloom: &shorten.BloomRequest{Seed: shorten.Bloom{Radius: 1, Petals: petals, Depth: depth}, Nodes: 512, Tau: 0.0025, Horizon: 0.999}}
}

func circleSource() shorten.FrameRequest {
	return shorten.FrameRequest{Bloom: &shorten.BloomRequest{Seed: shorten.Bloom{Radius: 1}, Nodes: 512, Tau: 0.0025, Horizon: 0.999}}
}

func outlineSource(p [][2]float64) shorten.FrameRequest {
	pts := make([]engine.Vec, len(p))
	for i, v := range p {
		pts[i] = engine.Vec{X: v[0], Y: v[1]}
	}
	return shorten.FrameRequest{Loop: &shorten.LoopRequest{Loop: shorten.Loop{Points: pts}, Horizon: 0.999}}
}

// strataLeaf is Draw a loop's example leaf (web/example-leaf.ts); strataCleft
// a drawn leaf cleft two thirds of the way down.
var strataLeaf = [][2]float64{{-1.9, -1.35}, {-1.65, -0.65}, {-1.7, -0.3}, {-1.35, -0.18}, {-1.4, 0.2}, {-0.98, 0.27}, {-1.02, 0.65}, {-0.57, 0.66}, {-0.55, 1.02}, {-0.12, 0.97}, {0.05, 1.34}, {0.4, 1.19}, {0.74, 1.49}, {1, 1.3}, {1.8, 1.55}, {1.55, 0.8}, {1.69, 0.5}, {1.37, 0.26}, {1.5, -0.05}, {1.12, -0.18}, {1.16, -0.53}, {0.74, -0.53}, {0.65, -0.87}, {0.22, -0.71}, {0.03, -1.03}, {-0.4, -0.81}, {-0.62, -1.07}, {-1.1, -0.85}, {-1.64, -1.48}}
var strataCleft = [][2]float64{{0, -0.42}, {0.09, -0.38}, {0.13, -0.28}, {0.13, 0.3}, {0.16, 0.85}, {0.28, 1.3}, {0.65, 1.5}, {1.15, 1.3}, {1.6, 0.85}, {1.85, 0.3}, {1.7, -0.1}, {1.2, -0.25}, {0.75, -0.55}, {0.35, -1}, {0.1, -1.55}, {-0.15, -1.5}, {-0.45, -0.95}, {-0.8, -0.5}, {-1.2, -0.2}, {-1.65, -0.1}, {-1.8, 0.25}, {-1.6, 0.8}, {-1.2, 1.25}, {-0.7, 1.5}, {-0.3, 1.35}, {-0.17, 0.9}, {-0.13, 0.3}, {-0.13, -0.28}, {-0.09, -0.38}}

// strataC is a C whose last outlines lie wholly outside the first.
func strataC() [][2]float64 {
	var out [][2]float64
	for _, r := range []float64{1, 0.6} {
		for i := range 60 {
			a := 0.5 + (2*math.Pi-1)*float64(i)/59
			if r < 1 {
				a = 2*math.Pi - a
			}
			out = append(out, [2]float64{r * math.Cos(a), r * math.Sin(a)})
		}
	}
	return out
}

func strataRequest(src shorten.FrameRequest, form string, line float64, times []float64) StrataRequest {
	return StrataRequest{Version: 1, Source: src, Times: times, Form: form, Order: OrderUp, Heights: StrataSteps, High: 10, Diameter: 200,
		Design: Design{Treatment: Raised, Line: line, Floor: 1.6, Relief: 1.2}, Profile: DefaultProfiles()[0]}
}

// between are n shares from a to b, evenly spaced in a round loop's radius.
func between(a, b float64, n int) []float64 {
	r0, r1 := math.Sqrt(1-a), math.Sqrt(1-b)
	out := make([]float64, n)
	for i := range out {
		r := r0 + (r1-r0)*float64(i)/float64(n-1)
		out[i] = 1 - r*r
	}
	out[0], out[n-1] = a, b
	return out
}

func early(end float64, n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		f := float64(i) / float64(n)
		out[i] = end * f * f * f
	}
	return out
}

// STRATA_REPORT=1 STRATA_OUT=<dir> builds #782's cases.
func TestStrataReport(t *testing.T) {
	if os.Getenv("STRATA_REPORT") == "" {
		t.Skip("set STRATA_REPORT=1")
	}
	out := os.Getenv("STRATA_OUT")
	flower, leaf, cleft := bloomSource(5, 0.3), outlineSource(strataLeaf), outlineSource(strataCleft)
	type kase struct {
		name string
		q    StrataRequest
		edit func(*StrataRequest)
	}
	ridge := func(src shorten.FrameRequest, line float64, ts []float64) StrataRequest {
		return strataRequest(src, StrataRidges, line, ts)
	}
	fill := func(src shorten.FrameRequest, ts []float64) StrataRequest {
		return strataRequest(src, StrataFilled, 2, ts)
	}
	plain := func(q *StrataRequest) { q.Design.Simplify = true }
	overlap := func(q *StrataRequest) { q.Overlap = true }
	six := between(0, 0.96, 6)
	cases := []kase{
		{name: "circle-filled", q: fill(circleSource(), between(0, 0.96, 8))},
		{name: "circle-filled-time", q: fill(circleSource(), []float64{0, 0.2, 0.4, 0.6, 0.8, 0.95}), edit: func(q *StrataRequest) { q.Heights = StrataTime }},
		{name: "flower-as-shipped", q: fill(flower, early(0.9975, 24))},
		{name: "flower-crossing-filled", q: fill(flower, six), edit: overlap},
		{name: "flower-ridges", q: ridge(flower, 2, six), edit: plain},
		{name: "flower-ridges-down", q: ridge(flower, 2, six), edit: func(q *StrataRequest) { q.Order = OrderDown; plain(q) }},
		{name: "flower-inward", q: fill(flower, between(0.168, 0.96, 8))},
		{name: "flower-seed-then-inside", q: fill(flower, append([]float64{0}, between(0.56, 0.96, 6)...))},
		{name: "leaf-filled", q: fill(leaf, append([]float64{0}, between(0.52, 0.97, 7)...))},
		{name: "flower-bowl", q: fill(flower, append([]float64{0}, between(0.56, 0.96, 6)...)), edit: func(q *StrataRequest) { q.Order = OrderDown }},
		{name: "leaf-bowl", q: fill(leaf, append([]float64{0}, between(0.52, 0.97, 7)...)), edit: func(q *StrataRequest) { q.Order = OrderDown }},
		{name: "leaf-ridges", q: ridge(leaf, 2, six), edit: plain},
		{name: "cleft-crossing-filled", q: fill(cleft, six), edit: overlap},
		{name: "cleft-ridges", q: ridge(cleft, 2, six), edit: plain},
		{name: "c-ridges", q: ridge(outlineSource(strataC()), 2, six), edit: plain},
		{name: "c-crossing-filled", q: fill(outlineSource(strataC()), six), edit: overlap},
		{name: "c-inside", q: fill(outlineSource(strataC()), nil), edit: func(q *StrataRequest) { q.Schedule, q.Count = FromInside, 6 }},
		{name: "c-inward", q: fill(outlineSource(strataC()), nil), edit: func(q *StrataRequest) { q.Schedule, q.Count = FromInward, 6 }},
		{name: "flower-ridges-24-as-shipped", q: ridge(flower, 2, early(0.9975, 24)), edit: plain},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			var w strings.Builder
			defer func() { fmt.Print(w.String()) }()
			if c.edit != nil {
				c.edit(&c.q)
			}
			start := time.Now()
			s, err := BuildStrata(c.q, DefaultLimits)
			fmt.Fprintf(&w, "== %s (%.1fs)\n", c.name, time.Since(start).Seconds())
			if err != nil {
				fmt.Fprintln(&w, "   refused:", err)
				return
			}
			r := s.Strata
			fmt.Fprintf(&w, "   filled channels %.0f mm², removed %.0f mm²\n", s.Simplified.FilledArea, s.Simplified.RemovedArea)
			fmt.Fprintf(&w, "   nested %v; %s\n   validated %v, triangles %d, volume %.1f cm³\n", r.Nested, r.Reason, s.Validated, s.Stats.Triangles, s.Mesh.Volume/1000)
			for _, k := range s.Checks {
				if k.Status != StatusPass {
					fmt.Fprintf(&w, "   check %s %s (required %v): %s\n", k.ID, k.Status, k.Required, k.Detail)
				}
			}
			for k, v := range r.Strata {
				line := fmt.Sprintf("   t=%.3fT %6.0f mm²  r=%5.1f mm  top %.1f (layer %d)  shown %3.0f%%  ±%.3f mm", v.Share, v.Square, v.Radius, v.Top, v.Layer, 100*v.Shown, v.Error)
				if k > 0 {
					p := r.Steps[k-1]
					line += fmt.Sprintf("  %s gap %.2f beyond %.2f outside %.0f%%", p.Relation, p.Gap, p.Beyond, 100*p.Outside)
				}
				fmt.Fprintln(&w, line)
			}
			if out != "" {
				if err := os.WriteFile(filepath.Join(out, c.name+".3mf"), s.Package, 0o644); err != nil {
					t.Fatal(err)
				}
				b, _ := json.MarshalIndent(map[string]any{"strata": r, "scale": s.Scale, "disk": s.Disk, "form": c.q.Form, "order": c.q.Order, "radius": s.Radius}, "", " ")
				if err := os.WriteFile(filepath.Join(out, c.name+".json"), b, 0o644); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}
