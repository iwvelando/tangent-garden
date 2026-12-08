package engine3

// #586 research: independent checks of each spatial candidate ceiling,
// observed in the production evaluator's own geometry. Run with
//
//	CAPACITY_REPORT=1 go test ./engine3 -run TestCapacity586Check -v -timeout 30m
//
// Nothing from this branch merges.

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine/expr"
)

func preset586(t *testing.T, name string) Request {
	t.Helper()
	f := loadCapacity586(t)
	var q Request
	if err := json.Unmarshal(f.Spatial[name], &q); err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	return q
}

// withCaps586 runs fn under research caps, then restores production.
func withCaps586(t *testing.T, caps map[string]int, fn func()) {
	t.Helper()
	if err := Research586Caps(caps); err != nil {
		t.Fatal(err)
	}
	defer Research586Caps(nil)
	fn()
}

func report586Check() bool { return os.Getenv("CAPACITY_REPORT") != "" }

// Implicit grid: the drawn mesh's distance from the level set, at its
// vertices and at its triangles' centroids (the chord's sag), estimated
// as |F − c| / |∇F| with F evaluated by the expression parser and its
// gradient by central differences; the mesh's boundary edges and Euler
// characteristic V − E + F, which must not change with the grid.
func TestCapacity586CheckImplicitGrid(t *testing.T) {
	if !report586Check() {
		t.Skip("set CAPACITY_REPORT=1")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n| Study | Grid | Triangles | Vertex distance max | Centroid sag max / p99 | Sag in pixels at 760 px (max / p99) | V − E + F | Boundary edges | Native ms |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n")
	for _, study := range []struct {
		name   string
		levels []float64
	}{{"The tanglecube", []float64{-11.8, -8.8, -5.8}}, {"A gyroid, cut open", []float64{0}}} {
		for _, level := range study.levels {
			for _, grid := range []struct {
				cells int
				caps  map[string]int
			}{{48, nil}, {64, nil}, {73, map[string]int{"implicitGrid": 393216, "triangles": 300000}}, {80, map[string]int{"implicitGrid": 524288, "triangles": 400000}}} {
				q := preset586(t, study.name)
				q.Implicit.Cells, q.Implicit.Level = grid.cells, level
				q.Implicit.Sections.Count = 0
				var res Result
				var err error
				var took time.Duration
				withCaps586(t, grid.caps, func() {
					start := time.Now()
					res, err = Compute(q)
					took = time.Since(start)
				})
				label := fmt.Sprintf("%s, c = %g", study.name, level)
				if err != nil {
					fmt.Fprintf(&b, "| %s | %d³ | refused: %v |\n", label, grid.cells, err)
					continue
				}
				f, _, perr := expr.ParseSpatialFieldUses(q.Implicit.F, q.Implicit.A)
				if perr != nil {
					t.Fatal(perr)
				}
				F := func(p Vec3) float64 { return f(p.X, p.Y, p.Z, 0) - level }
				box := q.Implicit.Box
				size := math.Max(box.XMax-box.XMin, math.Max(box.YMax-box.YMin, box.ZMax-box.ZMin))
				dist := func(p Vec3) float64 {
					h := 1e-6 * size
					g := Vec3{
						(F(Vec3{p.X + h, p.Y, p.Z}) - F(Vec3{p.X - h, p.Y, p.Z})) / (2 * h),
						(F(Vec3{p.X, p.Y + h, p.Z}) - F(Vec3{p.X, p.Y - h, p.Z})) / (2 * h),
						(F(Vec3{p.X, p.Y, p.Z + h}) - F(Vec3{p.X, p.Y, p.Z - h})) / (2 * h),
					}
					return math.Abs(F(p)) / g.norm()
				}
				im := res.Implicit
				pos := func(i int32) Vec3 { return Vec3{im.Positions[3*i], im.Positions[3*i+1], im.Positions[3*i+2]} }
				vmax := 0.
				for i := range int32(len(im.Positions) / 3) {
					vmax = math.Max(vmax, dist(pos(i)))
				}
				var sags []float64
				edges := map[[2]int32]int{}
				for k := 0; k < len(im.Triangles); k += 3 {
					a, bb, c := im.Triangles[k], im.Triangles[k+1], im.Triangles[k+2]
					sags = append(sags, dist(pos(a).add(pos(bb)).add(pos(c)).mul(1.0/3)))
					for _, e := range [][2]int32{{a, bb}, {bb, c}, {c, a}} {
						if e[0] > e[1] {
							e[0], e[1] = e[1], e[0]
						}
						edges[e]++
					}
				}
				sort.Float64s(sags)
				boundary := 0
				for _, n := range edges {
					if n == 1 {
						boundary++
					}
				}
				smax, s99 := sags[len(sags)-1], sags[int(0.99*float64(len(sags)-1))]
				// The drawing fits the box's diagonal into the page's height.
				px := 760 / (size * math.Sqrt(3))
				chi := len(im.Positions)/3 - len(edges) + len(im.Triangles)/3
				fmt.Fprintf(&b, "| %s | %d³ | %d | %.1e | %.2e / %.2e | %.3f / %.3f | %d | %d | %.0f |\n", label, grid.cells, len(im.Triangles)/3, vmax/size, smax/size, s99/size, smax*px, s99*px, chi, boundary, float64(took.Milliseconds()))
			}
		}
	}
	t.Log(b.String())
}

// Integrated paths: Lorenz's trajectories at 2,400, 3,600 and 4,800
// samples against the same study at 9,600: each reference point's
// distance from the coarser polyline, in the drawing's extent and in
// pixels of a 760 px page height.
func TestCapacity586CheckFieldSamples(t *testing.T) {
	if !report586Check() {
		t.Skip("set CAPACITY_REPORT=1")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n| Study | Samples | Largest gap to the 9,600-sample path | in pixels at 760 px | p99 in pixels | Native ms |\n| --- | --- | --- | --- | --- | --- |\n")
	for _, name := range []string{"Lorenz's two wings", "A ribbon along Rössler's band"} {
		run := func(samples int) (Result, time.Duration) {
			q := preset586(t, name)
			q.Samples = samples
			saved := maxCurveSamples586
			maxCurveSamples586 = 9600
			defer func() { maxCurveSamples586 = saved }()
			start := time.Now()
			r, err := Compute(q)
			if err != nil {
				t.Fatalf("%s at %d: %v", name, samples, err)
			}
			return r, time.Since(start)
		}
		ref, _ := run(9600)
		extent := 2 * ref.Radius
		for _, samples := range []int{2400, 3600, 4800} {
			r, took := run(samples)
			var gaps []float64
			for p, path := range ref.Field.Paths {
				coarse := r.Field.Paths[p]
				// Reference sample i lies at time i/9600 of the span; the
				// coarse path's segment around it is j = ⌊i·n/9600⌋.
				for i, x := range path {
					if x == nil {
						continue
					}
					j := min(len(coarse)-2, i*samples/9600)
					a, c := coarse[j], coarse[j+1]
					if a == nil || c == nil {
						continue
					}
					gaps = append(gaps, segmentDistance586(*x, *a, *c))
				}
			}
			sort.Float64s(gaps)
			g, g99 := gaps[len(gaps)-1], gaps[int(0.99*float64(len(gaps)-1))]
			fmt.Fprintf(&b, "| %s | %d | %.2e | %.2f | %.2f | %.0f |\n", name, samples, g/extent, 760*g/extent, 760*g99/extent, float64(took.Milliseconds()))
		}
	}
	t.Log(b.String())
}

func segmentDistance586(x, a, c Vec3) float64 {
	d := c.sub(a)
	s := 0.
	if n := d.dot(d); n > 0 {
		s = math.Max(0, math.Min(1, x.sub(a).dot(d)/n))
	}
	return x.sub(a.add(d.mul(s))).norm()
}

// Geodesics on a torus keep Clairaut's constant ρ cos ψ, ρ the distance
// from the axis and ψ the angle with the parallel. The long fan at each
// step budget: how far its threads reach, and the largest drift of the
// constant along any thread, relative to the major radius.
func TestCapacity586CheckGeodesicSteps(t *testing.T) {
	if !report586Check() {
		t.Skip("set CAPACITY_REPORT=1")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n| Fan | Steps | Threads out of steps | Shortest reach | Clairaut drift / R | Native ms |\n| --- | --- | --- | --- | --- | --- |\n")
	for _, steps := range []int{200000, 300000, 400000} {
		for _, count := range []int{32, 48, 64} {
			if count > 32 && steps > 200000 {
				continue
			}
			q := preset586(t, "A torus woven from one point")
			g := *q.Surface.Geodesics
			label := fmt.Sprintf("%d threads, preset length", count)
			g.Count = count
			if count == 32 {
				g.Samples, g.Length = maxGeodesicPoints/32-1, 20*g.Length
				label = "32 threads, 6,249 samples, 20× length"
			}
			q.Surface.Geodesics = &g
			var res Result
			var err error
			var took time.Duration
			withCaps586(t, map[string]int{"geodesicSteps": steps, "threads": max(32, count)}, func() {
				start := time.Now()
				res, err = Compute(q)
				took = time.Since(start)
			})
			if err != nil {
				fmt.Fprintf(&b, "| %s | %d | refused: %v |\n", label, steps, err)
				continue
			}
			short, reach, drift := 0, math.Inf(1), 0.
			for _, th := range res.Surface.Geodesics.Threads {
				if th.Reason == "exhausted" {
					short++
				}
				reach = math.Min(reach, th.Reached/g.Length)
				c0 := math.NaN()
				for k, p := range th.Points {
					rho := math.Hypot(p.X, p.Y)
					if rho == 0 {
						continue
					}
					tg := th.Tangents[k]
					c := (-p.Y*tg.X + p.X*tg.Y) / tg.norm()
					if math.IsNaN(c0) {
						c0 = c
					}
					drift = math.Max(drift, math.Abs(c-c0)/q.Surface.A)
				}
			}
			fmt.Fprintf(&b, "| %s | %d | %d | %.3f | %.1e | %.0f |\n", label, steps, short, reach, drift, float64(took.Milliseconds()))
		}
	}
	t.Log(b.String())
}

// A receiver's flux: the bins' sum times a bin's area is what it received,
// and what the window receives must not depend on the refinement or its
// budget beyond the exhausted cells' share. Each setting against the
// deltoid's refinement 3 with every cell allowed (2×, not exhausted).
func TestCapacity586CheckReceiver(t *testing.T) {
	if !report586Check() {
		t.Skip("set CAPACITY_REPORT=1")
	}
	type setting struct {
		label  string
		refine int
		caps   map[string]int
	}
	settings := []setting{
		{"refine 2", 2, nil},
		{"refine 3", 3, nil},
		{"refine 3, 1.5×", 3, map[string]int{"receiverCells": 786432, "traceBytes": 24 << 20, "landingBytes": 12 << 20, "queueBytes": 12 << 20}},
		{"refine 3, 2×", 3, map[string]int{"receiverCells": 1 << 20, "traceBytes": 32 << 20, "landingBytes": 16 << 20, "queueBytes": 16 << 20}},
	}
	results := map[string]*Receiver{}
	var b strings.Builder
	fmt.Fprintf(&b, "\n| Setting | Split | Exhausted | Σ bins × area − received (relative) | Received vs 2× | L1 of bins vs 2× (share of received) | Peak vs 2× | First frame ms | Third frame ms (caches read) | Retained traces / landings / queues MiB |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n")
	order := []setting{settings[3], settings[0], settings[1], settings[2]}
	for _, s := range order {
		q := preset586(t, "A deltoid of light beneath a monkey saddle")
		q.Rays.Receiver.Refine = s.refine
		var e Engine
		var first, again time.Duration
		var rc *Receiver
		var peaks Research586Peaks
		withCaps586(t, s.caps, func() {
			start := time.Now()
			if _, err := e.Compute(q); err != nil {
				t.Fatal(err)
			}
			first = time.Since(start)
			// The second frame of the same family fills the caches; the
			// third, its plane moved again, reads them.
			q.Rays.Receiver.At += 1e-3 * q.Rays.Receiver.Size
			if _, err := e.Compute(q); err != nil {
				t.Fatal(err)
			}
			q.Rays.Receiver.At += 1e-3 * q.Rays.Receiver.Size
			Research586Reset()
			start = time.Now()
			res, err := e.Compute(q)
			if err != nil {
				t.Fatal(err)
			}
			again = time.Since(start)
			rc = res.Rays.Receiver
			peaks = Research586Read()
		})
		results[s.label] = rc
		ref := results["refine 3, 2×"]
		area := math.Pow(rc.Size/float64(len(rc.Irradiance)), 2)
		sum, l1 := 0., 0.
		for i := range rc.Irradiance {
			for j, v := range rc.Irradiance[i] {
				sum += v * area
				l1 += math.Abs(v-ref.Irradiance[i][j]) * area
			}
		}
		fmt.Fprintf(&b, "| %s | %d | %v | %.1e | %.2e | %.3f | %.3f | %.0f | %.0f | %.1f / %.1f / %.1f |\n", s.label, rc.Split, rc.Exhausted,
			(sum-rc.Received)/rc.Received, rc.Received/ref.Received-1, l1/ref.Received, rc.Peak/ref.Peak,
			float64(first.Milliseconds()), float64(again.Milliseconds()),
			float64(peaks.TraceBytes)/(1<<20), float64(peaks.LandingBytes)/(1<<20), float64(peaks.QueueBytes)/(1<<20))
	}
	t.Log(b.String())
}

// Sections: every section point lies on its plane and on the level set,
// at each section count.
func TestCapacity586CheckSections(t *testing.T) {
	if !report586Check() {
		t.Skip("set CAPACITY_REPORT=1")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n| Sections | Section points | Plane distance max | Level-set distance max | Truncated | Contour points / crossings used | Native ms |\n| --- | --- | --- | --- | --- | --- | --- |\n")
	for _, n := range []int{24, 36, 48} {
		q := preset586(t, "A Klein bottle in twenty-four slices")
		q.Implicit.Sections.Count = n
		var res Result
		var err error
		var took time.Duration
		var peaks Research586Peaks
		withCaps586(t, map[string]int{"sections": max(24, n)}, func() {
			Research586Reset()
			start := time.Now()
			res, err = Compute(q)
			took = time.Since(start)
			peaks = Research586Read()
		})
		if err != nil {
			fmt.Fprintf(&b, "| %d | refused: %v |\n", n, err)
			continue
		}
		f, _, _ := expr.ParseSpatialFieldUses(q.Implicit.F, q.Implicit.A)
		level := q.Implicit.Level
		F := func(p Vec3) float64 { return f(p.X, p.Y, p.Z, 0) - level }
		normal := q.Implicit.Sections.Normal
		unit := normal.mul(1 / normal.norm())
		box := q.Implicit.Box
		size := math.Max(box.XMax-box.XMin, math.Max(box.YMax-box.YMin, box.ZMax-box.ZMin))
		points, plane, onLevel := 0, 0., 0.
		for _, s := range res.Implicit.Sections {
			for _, path := range s.Paths {
				for _, p := range path.Points {
					points++
					plane = math.Max(plane, math.Abs(p.dot(unit)-s.Offset)/size)
					h := 1e-6 * size
					g := Vec3{
						(F(Vec3{p.X + h, p.Y, p.Z}) - F(Vec3{p.X - h, p.Y, p.Z})) / (2 * h),
						(F(Vec3{p.X, p.Y + h, p.Z}) - F(Vec3{p.X, p.Y - h, p.Z})) / (2 * h),
						(F(Vec3{p.X, p.Y, p.Z + h}) - F(Vec3{p.X, p.Y, p.Z - h})) / (2 * h),
					}
					onLevel = math.Max(onLevel, math.Abs(F(p))/g.norm()/size)
				}
			}
		}
		fmt.Fprintf(&b, "| %d | %d | %.1e | %.1e | %v | %d / %d | %.0f |\n", n, points, plane, onLevel, res.Implicit.Truncated, peaks.SectionPoints, peaks.SectionCrossings, float64(took.Milliseconds()))
	}
	t.Log(b.String())
}

// Surfaces: the ellipsoid's own sheet, sampled at 120², 1.5× and 2× the
// cells: the mesh's centroid distance from the ellipsoid, in pixels.
func TestCapacity586CheckSurfaceCells(t *testing.T) {
	if !report586Check() {
		t.Skip("set CAPACITY_REPORT=1")
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n| Grid | Cells | Triangles | Centroid sag max / p99 in pixels at 760 px | Native ms |\n| --- | --- | --- | --- | --- |\n")
	for _, g := range []struct {
		u, v, cap int
	}{{120, 120, 14400}, {147, 146, 21600}, {170, 169, 28800}} {
		q := preset586(t, "The whole focal surface of an ellipsoid")
		q.Surface.USamples, q.Surface.VSamples = g.u, g.v
		var res Result
		var err error
		var took time.Duration
		withCaps586(t, map[string]int{"surfaceCells": g.cap}, func() {
			start := time.Now()
			res, err = Compute(q)
			took = time.Since(start)
		})
		if err != nil {
			fmt.Fprintf(&b, "| %d × %d | refused: %v |\n", g.u, g.v, err)
			continue
		}
		s := q.Surface
		F := func(p Vec3) float64 {
			return p.X*p.X/(s.A*s.A) + p.Y*p.Y/(s.B*s.B) + p.Z*p.Z/(s.C*s.C) - 1
		}
		grad := func(p Vec3) float64 {
			return Vec3{2 * p.X / (s.A * s.A), 2 * p.Y / (s.B * s.B), 2 * p.Z / (s.C * s.C)}.norm()
		}
		// The drawing splits each face into two triangles along a diagonal.
		sheet := res.Surface.Surface
		var sags []float64
		triangles := 0
		for i := 0; i+1 < len(sheet.Points); i++ {
			for j := 0; j+1 < len(sheet.Points[i]); j++ {
				p00, p10, p11, p01 := sheet.Points[i][j], sheet.Points[i+1][j], sheet.Points[i+1][j+1], sheet.Points[i][j+1]
				if p00 == nil || p10 == nil || p11 == nil || p01 == nil {
					continue
				}
				for _, tri := range [][3]Vec3{{*p00, *p10, *p11}, {*p00, *p11, *p01}} {
					c := tri[0].add(tri[1]).add(tri[2]).mul(1.0 / 3)
					sags = append(sags, math.Abs(F(c))/grad(c))
					triangles++
				}
			}
		}
		sort.Float64s(sags)
		extent := 2 * res.Radius
		fmt.Fprintf(&b, "| %d × %d | %d | %d | %.3f / %.3f | %.0f |\n", g.u, g.v, g.u*g.v, triangles, 760*sags[len(sags)-1]/extent, 760*sags[int(0.99*float64(len(sags)-1))]/extent, float64(took.Milliseconds()))
	}
	t.Log(b.String())
}
