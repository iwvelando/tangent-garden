package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"math/cmplx"
	"strconv"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine"
	escapetime "tangentgarden/engine/escape"
	"tangentgarden/engine/recursive"
)

// The research adapters of #562. Every expectation is built independently
// of the contouring and of the generator's child-from-parent construction:
// for c = 0 the smoothed escape's level sets are exact circles; the
// Mandelbrot set is connected, so each of its equipotentials in view is one
// Jordan curve around it; outside the set, a Julia equipotential's
// component count follows from the critical point's own level; and a
// Sierpiński piece is its address's composite map applied to the seed.

// zeroRadius is the exact radius of the level set ν = k for c = 0: there
// ν = log₂ ln 2¹⁰ − log₂ ln|z|, so ln r = ln 2¹⁰ · 2⁻ᵏ.
func zeroRadius(k float64) float64 { return math.Exp(10 * math.Ln2 * math.Pow(2, -k)) }

func zeroField(t *testing.T, side int, span float64, cap int, field string) *FieldSamples {
	t.Helper()
	f, err := SampleField(FieldSource{Plane: escapetime.Dynamical, View: escapetime.View{Span: span, Width: side, Height: side}, Iterations: cap, Field: field, Levels: []float64{1}})
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func signedArea(pts [][2]float64) float64 {
	a := 0.0
	for i := range pts {
		p, q := pts[i], pts[(i+1)%len(pts)]
		a += p[0]*q[1] - q[0]*p[1]
	}
	return a / 2
}

// For c = 0 each level in view is one counterclockwise loop (the larger ν,
// inside, on its left) whose points lie on the exact circle within the
// declared √2·d, and the displacement falls about fourfold per halving of
// the spacing: the contour converges to the level set, not to a pixel
// boundary.
func TestContourExactCircles(t *testing.T) {
	prevErr := map[float64]float64{}
	for _, side := range []int{101, 201, 401} {
		f := zeroField(t, side, 4, 256, FieldSmooth)
		d := f.View.Spacing()
		for _, k := range []float64{4, 5, 6} {
			lc := ContourLevel(f, k)
			if lc.Loops != 1 || lc.Open != 0 || lc.Unresolved != 0 || lc.Ambiguous != 0 {
				t.Fatalf("side %d level %g: %+v", side, k, lc)
			}
			pts := lc.Pieces[0].Points
			if signedArea(pts) <= 0 {
				t.Fatalf("side %d level %g: clockwise", side, k)
			}
			r := zeroRadius(k)
			worst := 0.0
			for _, p := range pts {
				worst = math.Max(worst, math.Abs(math.Hypot(p[0], p[1])-r))
			}
			if worst > math.Sqrt2*d {
				t.Fatalf("side %d level %g: displacement %g over the declared %g", side, k, worst, math.Sqrt2*d)
			}
			if prev, ok := prevErr[k]; ok && worst > prev/2.5 {
				t.Errorf("level %g: displacement %g after %g; refinement should cut it about fourfold", k, worst, prev)
			}
			prevErr[k] = worst
		}
	}
}

// The distance estimate's level E = δ for c = 0 is the circle |z| ln|z| = δ.
func TestContourDistanceCircle(t *testing.T) {
	f := zeroField(t, 301, 4, 256, FieldDistance)
	for _, delta := range []float64{0.05, 0.2, 0.6} {
		lc := ContourLevel(f, delta)
		if lc.Loops != 1 || lc.Open != 0 || lc.Unresolved != 0 {
			t.Fatalf("level %g: %+v", delta, lc)
		}
		lo, hi := 1.0, 3.0
		for range 200 {
			m := (lo + hi) / 2
			if m*math.Log(m) < delta {
				lo = m
			} else {
				hi = m
			}
		}
		for _, p := range lc.Pieces[0].Points {
			if e := math.Abs(math.Hypot(p[0], p[1]) - lo); e > math.Sqrt2*f.View.Spacing() {
				t.Fatalf("level %g: point %v is %g from the circle of radius %g", delta, p, e, lo)
			}
		}
	}
}

// A level whose circle leaves the view is never closed along the view's
// edge: it stays as open pieces whose ends both name the edge.
func TestContourStaysOpenAtTheViewEdge(t *testing.T) {
	f := zeroField(t, 201, 4, 256, FieldSmooth)
	r := zeroRadius(3)
	if r < 2 || r > 2*math.Sqrt2 {
		t.Fatalf("radius %g does not cross the view", r)
	}
	lc := ContourLevel(f, 3)
	if lc.Loops != 0 || lc.Open != 4 || lc.EdgeEnds != 8 {
		t.Fatalf("%+v", lc)
	}
	for _, p := range lc.Pieces {
		if p.Start != EndEdge || p.End != EndEdge {
			t.Fatalf("ends %q, %q", p.Start, p.End)
		}
		for _, q := range p.Points {
			if e := math.Abs(math.Hypot(q[0], q[1]) - r); e > math.Sqrt2*f.View.Spacing() {
				t.Fatalf("point %v off the circle by %g", q, e)
			}
		}
	}
}

// Where the samples beside the level carry no value (the cap ended them),
// the level's crossings are unresolved, its pieces end there, and the
// relief's required check fails rather than close them.
func TestContourUnresolvedIsNeverClosed(t *testing.T) {
	f := zeroField(t, 201, 4, 12, FieldSmooth)
	if f.Classes.Undecided == 0 {
		t.Fatal("no undecided samples at cap 12")
	}
	lc := ContourLevel(f, 10.5)
	if lc.Unresolved == 0 {
		t.Fatalf("%+v", lc)
	}
	for _, p := range lc.Pieces {
		if p.Closed {
			t.Fatalf("a piece closed through unresolved cells: %+v", lc)
		}
		if p.Start != EndUnresolved || p.End != EndUnresolved {
			t.Fatalf("ends %q, %q", p.Start, p.End)
		}
	}
	item := fractalCheck(FractalReport{Contour: &ContourReport{Levels: []LevelContour{lc}}})
	if item.Status != StatusFail || !item.Required {
		t.Fatalf("%+v", item)
	}
}

// The Mandelbrot set is connected, so each equipotential fully in view is
// one Jordan curve around it: one closed loop per level, enclosing points
// of the set, each deeper level inside the one before.
func TestContourMandelbrotEquipotentials(t *testing.T) {
	src := FieldSource{Plane: escapetime.Parameter, View: escapetime.View{Center: engine.Vec{X: -0.6}, Span: 4, Width: 401, Height: 401}, Iterations: 256, Field: FieldSmooth, Levels: []float64{5, 6, 7}}
	f, err := SampleField(src)
	if err != nil {
		t.Fatal(err)
	}
	var levels []LevelContour
	for _, k := range src.Levels {
		lc := ContourLevel(f, k)
		if lc.Loops != 1 || lc.Open != 0 || lc.Unresolved != 0 {
			t.Fatalf("level %g: %+v", k, lc)
		}
		for _, c := range [][2]float64{{0, 0}, {-1, 0}, {-1.75, 0}, {0.25, 0}, {-0.1, 0.65}} {
			if !insidePolygon(lc.Pieces[0].Points, c) {
				t.Fatalf("level %g leaves out %v, a point of the set", k, c)
			}
		}
		levels = append(levels, lc)
	}
	nestLoops(levels)
	for k, lc := range levels {
		if lc.Pieces[0].Depth != k {
			t.Fatalf("level %d depth %d", k, lc.Pieces[0].Depth)
		}
	}
	// Level 8 passes within a pixel of the tip at −2, where the samples
	// (points of the set, not interior) stay undecided at any cap: it is
	// left open there, not closed.
	if lc := ContourLevel(f, 8); lc.Loops != 0 || lc.Unresolved == 0 {
		t.Fatalf("level 8 at cap 256: %+v", lc)
	}
}

// Outside the Mandelbrot set the Julia equipotential ν = k has
// 2^⌈k − ν₀⌉ components (one above the critical point's ν₀), each inside
// one component of the level before.
func TestContourJuliaComponents(t *testing.T) {
	c := engine.Vec{X: 0.5}
	nu0 := escapetime.NewEvaluator(escapetime.Dynamical, c, 2048).Sample(0, 0, 2048).Smooth
	if math.IsNaN(nu0) {
		t.Fatal("the critical point did not escape")
	}
	levels := []float64{nu0 - 0.5, nu0 + 0.5, nu0 + 1.5, nu0 + 2.5}
	src := FieldSource{Plane: escapetime.Dynamical, C: c, View: escapetime.View{Span: 3.2, Width: 641, Height: 641}, Iterations: 2048, Field: FieldSmooth, Levels: levels}
	f, err := SampleField(src)
	if err != nil {
		t.Fatal(err)
	}
	var got []LevelContour
	for _, k := range levels {
		lc := ContourLevel(f, k)
		want := 1
		if k > nu0 {
			want = 1 << int(math.Ceil(k-nu0))
		}
		if lc.Loops != want || lc.Open != 0 || lc.Unresolved != 0 || lc.Ambiguous != 0 {
			t.Fatalf("level %.3f (ν₀ %.3f): %d loops, want %d: %+v", k, nu0, lc.Loops, want, lc)
		}
		got = append(got, lc)
	}
	nestLoops(got)
	for k, lc := range got {
		for _, p := range lc.Pieces {
			if p.Depth != k {
				t.Fatalf("level %d: a loop at depth %d", k, p.Depth)
			}
		}
	}
}

// At the critical level the equipotential is a figure eight through the
// critical point: its cell is a saddle, which the relief does not settle.
// (For a real c the saddle's axes can meet the cell's corners on its
// asymptotes, where four samples cannot see it; this c is not real.)
func TestContourSaddleIsAmbiguous(t *testing.T) {
	c := engine.Vec{X: -0.75, Y: 0.25}
	nu0 := escapetime.NewEvaluator(escapetime.Dynamical, c, 2048).Sample(0, 0, 2048).Smooth
	f, err := SampleField(FieldSource{Plane: escapetime.Dynamical, C: c, View: escapetime.View{Span: 3.2, Width: 640, Height: 640}, Iterations: 2048, Field: FieldSmooth, Levels: []float64{nu0}})
	if err != nil {
		t.Fatal(err)
	}
	lc := ContourLevel(f, nu0)
	if lc.Ambiguous == 0 {
		t.Fatalf("%+v", lc)
	}
	item := fractalCheck(FractalReport{Contour: &ContourReport{Levels: []LevelContour{lc}}})
	if item.Status != StatusUnresolved {
		t.Fatalf("%+v", item)
	}
}

// The bilinear decider settles a saddle cell: with the interpolant's
// saddle value below the level the above corners stay apart, each cut off
// by its own piece; above it they join and the below corners are cut off.
func TestContourSaddleDecider(t *testing.T) {
	cell := func(a [4]float64) LevelContour {
		// p0 top-left, p1 top-right, p2 bottom-right, p3 bottom-left.
		f := &FieldSamples{View: escapetime.View{Span: 2, Width: 2, Height: 2}, Values: []float64{a[0], a[1], a[3], a[2]}}
		return ContourLevel(f, 0.5)
	}
	corner := func(lc LevelContour) []int {
		var out []int
		v := escapetime.View{Span: 2, Width: 2, Height: 2}
		for _, p := range lc.Pieces {
			m := [2]float64{(p.Points[0][0] + p.Points[len(p.Points)-1][0]) / 2, (p.Points[0][1] + p.Points[len(p.Points)-1][1]) / 2}
			best, at := math.Inf(1), -1
			for k, ij := range [][2]int{{0, 0}, {1, 0}, {1, 1}, {0, 1}} {
				x, y := v.Point(ij[0], ij[1])
				if d := math.Hypot(m[0]-x, m[1]-y); d < best {
					best, at = d, k
				}
			}
			out = append(out, at)
		}
		return out
	}
	// Saddle value (0.8 − 0)/(1.8 − 0.1) ≈ 0.47: separated.
	apart := cell([4]float64{1, 0, 0.8, 0.1})
	// (0.9 − 0)/(1.9 − 0.2) ≈ 0.53: joined.
	joined := cell([4]float64{1, 0.2, 0.9, 0})
	for name, c := range map[string]struct {
		lc   LevelContour
		want map[int]bool
	}{"apart": {apart, map[int]bool{0: true, 2: true}}, "joined": {joined, map[int]bool{1: true, 3: true}}} {
		got := corner(c.lc)
		if c.lc.Ambiguous != 1 || len(got) != 2 || !c.want[got[0]] || !c.want[got[1]] || got[0] == got[1] {
			t.Errorf("%s: pieces cut off corners %v; %+v", name, got, c.lc)
		}
	}
}

// Sierpiński outlines are the generation's pieces: each ID's address,
// applied as composite maps to the seed, gives its points exactly.
func TestRecursiveOutlines(t *testing.T) {
	for _, ratio := range []float64{0.25, 0.4, 0.5} {
		r, err := recursive.Compute(recursive.Request{Family: recursive.Sierpinski, Generation: 4, Ratio: ratio})
		if err != nil {
			t.Fatal(err)
		}
		lines := RecursivePolylines(&r)
		if len(lines) != 81 {
			t.Fatalf("%d outlines", len(lines))
		}
		seed := [3][2]float64{{0, 1}, {-math.Sqrt(3) / 2, -0.5}, {math.Sqrt(3) / 2, -0.5}}
		ids := map[string]bool{}
		for _, l := range lines {
			if !l.Closed || len(l.Points) != 3 || l.Error != 0 || ids[l.ID] {
				t.Fatalf("%+v", l)
			}
			ids[l.ID] = true
			addr := strings.TrimPrefix(l.ID, "t/")
			for v := range 3 {
				p := seed[v]
				for i := len(addr) - 1; i >= 0; i-- {
					a, _ := strconv.Atoi(addr[i : i+1])
					p = [2]float64{seed[a][0] + ratio*(p[0]-seed[a][0]), seed[a][1] + ratio*(p[1]-seed[a][1])}
				}
				if math.Hypot(p[0]-l.Points[v][0], p[1]-l.Points[v][1]) > 1e-14 {
					t.Fatalf("ratio %g %s vertex %d: %v, want %v", ratio, l.ID, v, l.Points[v], p)
				}
			}
		}
	}
	k, err := recursive.Compute(recursive.Request{Family: recursive.Koch, Generation: 3})
	if err != nil {
		t.Fatal(err)
	}
	lines := RecursivePolylines(&k)
	if len(lines) != 1 || !lines[0].Closed || len(lines[0].Points) != 3*64 {
		t.Fatalf("%d lines", len(lines))
	}
	a0 := 3 * math.Sqrt(3) / 4
	if want := a0 * (1.6 - 0.6*math.Pow(4.0/9, 3)); math.Abs(signedArea(lines[0].Points)-want) > 1e-12 {
		t.Fatalf("area %g, want %g", signedArea(lines[0].Points), want)
	}
}

func fractalRequest(src FractalSource) FractalSolidRequest {
	prof := DefaultProfiles()[0]
	return FractalSolidRequest{Source: src, Diameter: 120, Design: Design{Treatment: Raised, Line: 2, Floor: 1.6, Relief: 1.2}, Rim: RimFrame, Tolerance: 0.2, Profile: prof}
}

func sierpinski(n int, r float64) FractalSource {
	return FractalSource{Kind: FractalRecursive, Recursive: &recursive.Request{Family: recursive.Sierpinski, Generation: n, Ratio: r}}
}

func buildFractal(t *testing.T, q FractalSolidRequest) *FractalSolid {
	t.Helper()
	s, err := BuildFractalSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func fractalCheckOf(t *testing.T, s *FractalSolid, id string) CheckItem {
	t.Helper()
	return planarCheck(t, s.PlanarSolid, id)
}

// A Sierpiński generation at ratio 1/2 is one piece (its outlines meet at
// shared vertices) with holes nested at every scale: each piece's inside,
// and the triangle removed at each generation. Generation 3 at 120 mm
// validates; generation 5 is physically undersized and fails its cells.
func TestFractalSierpinskiRelief(t *testing.T) {
	s := buildFractal(t, fractalRequest(sierpinski(3, 0.5)))
	validated(t, s.PlanarSolid)
	if !s.Validated || s.Source.Pieces != 1 || s.Fractal.Recursive.Primitives != 27 {
		t.Fatalf("validated %v, pieces %d, %+v", s.Validated, s.Source.Pieces, s.Fractal.Recursive)
	}
	// 27 piece insides and 1 + 3 + 9 removed triangles, and the plaque
	// around the seed.
	if s.Cells.Count != 27+13+1 {
		t.Fatalf("%d cells", s.Cells.Count)
	}
	small := buildFractal(t, fractalRequest(sierpinski(5, 0.5)))
	if small.Validated || fractalCheckOf(t, small, "cells").Status != StatusFail {
		t.Fatalf("generation 5 at 120 mm: %+v", fractalCheckOf(t, small, "cells"))
	}
}

// Below ratio 1/2 the siblings are separate pieces; at 0.49 their gaps are
// physically far narrower than the gap needed, which the relief reports
// rather than joining them.
func TestFractalNearTouching(t *testing.T) {
	apart := buildFractal(t, fractalRequest(sierpinski(2, 0.4)))
	validated(t, apart.PlanarSolid)
	if apart.Source.Pieces != 9 {
		t.Fatalf("pieces %d", apart.Source.Pieces)
	}
	near := buildFractal(t, fractalRequest(sierpinski(2, 0.49)))
	if near.Source.Pieces != 9 || near.Validated || fractalCheckOf(t, near, "separate").Status == StatusPass {
		t.Fatalf("pieces %d, %+v", near.Source.Pieces, fractalCheckOf(t, near, "separate"))
	}
}

func juliaSource(levels ...float64) FractalSource {
	return FractalSource{Kind: FractalContour, Contour: &FieldSource{Plane: escapetime.Dynamical, C: engine.Vec{X: -0.12, Y: 0.75}, View: escapetime.View{Span: 3.2, Width: 1280, Height: 1280}, Iterations: 256, Field: FieldSmooth, Levels: levels}}
}

// A contour relief carries its field's definition into the package, and
// the contour is admitted only with every crossing resolved.
func TestFractalContourRelief(t *testing.T) {
	s := buildFractal(t, fractalRequest(juliaSource(3, 4, 5)))
	validated(t, s.PlanarSolid)
	c := s.Fractal.Contour
	if c.Version != escapetime.Version || c.Declared != math.Sqrt2*c.View.Spacing() || len(c.Levels) != 3 {
		t.Fatalf("%+v", c)
	}
	_, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	// The settings are the request; the source record is the adapter's
	// provenance beside it.
	q, err := ParseFractalSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	if q.Source.Contour == nil || len(q.Source.Contour.Levels) != 3 || q.Source.Contour.Iterations != 256 {
		t.Fatalf("settings %+v", q.Source)
	}
	var p struct {
		Adapter string `json:"adapter"`
		Source  any    `json:"source"`
		Contour struct {
			Version string `json:"version"`
			Levels  []struct {
				Loops int `json:"loops"`
			} `json:"levels"`
		} `json:"contour"`
	}
	if err := json.Unmarshal([]byte(info.Source), &p); err != nil {
		t.Fatal(err)
	}
	if p.Adapter != FractalVersion || p.Source != nil || p.Contour.Version != escapetime.Version || len(p.Contour.Levels) != 3 {
		t.Fatalf("provenance %+v", p)
	}
}

// Near a Cantor Julia set successive equipotentials crowd within a
// micrometer of each other on the plaque. Level sets never meet, so they
// stay separate pieces and fail to keep apart, rather than being joined
// as crossing curves are.
func TestFractalCrowdedLevelsStaySeparate(t *testing.T) {
	src := juliaSource(13, 15.5, 16.5)
	src.Contour.C = engine.Vec{X: -0.75, Y: 0.25}
	s := buildFractal(t, fractalRequest(src))
	if s.Source.Pieces != 4 || s.Validated || fractalCheckOf(t, s, "separate").Status != StatusFail {
		t.Fatalf("pieces %d, %+v", s.Source.Pieces, fractalCheckOf(t, s, "separate"))
	}
	if fractalCheckOf(t, s, "fractal").Status != StatusPass {
		t.Fatalf("%+v", fractalCheckOf(t, s, "fractal"))
	}
}

// Linework swallows detail finer than its line without failing a check, so
// the relief notes it: Koch generation 5's segments (0.39 mm at 120 mm)
// against generation 3's (3.5 mm), with 2 mm lines.
func TestFractalDetailNote(t *testing.T) {
	koch := func(n int) FractalSource {
		return FractalSource{Kind: FractalRecursive, Recursive: &recursive.Request{Family: recursive.Koch, Generation: n}}
	}
	for n, want := range map[int]Status{3: StatusPass, 5: StatusWarn} {
		s := buildFractal(t, fractalRequest(koch(n)))
		c := fractalCheckOf(t, s, "fractal-detail")
		if c.Status != want || c.Required {
			t.Errorf("generation %d: %+v", n, c)
		}
		if seg := math.Sqrt(3) * math.Pow(3, -float64(n)) * s.Scale; math.Abs(c.Value-seg) > 1e-9 {
			t.Errorf("generation %d: segment %g, want %g", n, c.Value, seg)
		}
	}
}

// A relief whose planar checks all pass is still not validated when its
// level set reaches samples without a value: the Mandelbrot equipotential
// ν = 8 passes within a pixel of the tip at −2.
func TestFractalUnresolvedReliefIsNotValidated(t *testing.T) {
	src := FractalSource{Kind: FractalContour, Contour: &FieldSource{Plane: escapetime.Parameter, View: escapetime.View{Center: engine.Vec{X: -0.6}, Span: 4, Width: 501, Height: 501}, Iterations: 256, Field: FieldSmooth, Levels: []float64{8}}}
	q := fractalRequest(src)
	// The coarse view's declared error needs the widest tolerance.
	q.Tolerance = 1
	s := buildFractal(t, q)
	if s.Validated || fractalCheckOf(t, s, "fractal").Status != StatusFail {
		t.Fatalf("validated %v, %+v", s.Validated, fractalCheckOf(t, s, "fractal"))
	}
	for _, c := range s.Checks {
		if c.Required && c.ID != "fractal" && c.Status != StatusPass {
			t.Fatalf("another check fails: %+v", c)
		}
	}
}

// Refusals name the fractal source's fields.
func TestFractalRefusals(t *testing.T) {
	field := func(name string, src FractalSource, want string) {
		t.Helper()
		_, err := BuildFractalSolid(fractalRequest(src), DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != want {
			t.Errorf("%s: %v, want a refusal of %q", name, err, want)
		}
	}
	field("kind", FractalSource{Kind: "image"}, "source.kind")
	field("generation", sierpinski(14, 0.5), "source.recursive.generation")
	field("ratio", sierpinski(2, 0.6), "source.recursive.ratio")
	q := juliaSource(4)
	q.Contour.Field = "palette"
	field("field", q, "source.contour.field")
	q = juliaSource()
	field("no levels", q, "source.contour.levels")
	field("empty level", juliaSource(4, 0.1), "source.contour.levels.1")
	field("repeated level", juliaSource(4, 4), "source.contour.levels.1")
	q = juliaSource(4)
	q.Contour.View.Width = escapetime.MaxContourSide + 1
	field("width", q, "source.contour.view.width")
	q = juliaSource(4)
	q.Contour.Iterations = 4096
	field("iterations", q, "source.contour.iterations")
	q = juliaSource(4)
	q.Contour.Field = FieldDistance
	q.Contour.Levels = []float64{-0.1}
	field("distance level", q, "source.contour.levels.0")
	q.Contour.Levels = []float64{0}
	field("distance level 0", q, "source.contour.levels.0")
	if _, err := BuildFractalSolid(fractalRequest(q), DefaultLimits); err == nil || !strings.Contains(err.Error(), "above 0") {
		t.Errorf("distance level 0: %v", err)
	}
	many := make([]float64, MaxFractalLevels+1)
	for k := range many {
		many[k] = float64(k) + 2
	}
	field("too many levels", juliaSource(many...), "source.contour.levels")
	if MaxFractalLevels != 128 {
		t.Errorf("levels ceiling %d", MaxFractalLevels)
	}
}

// A triangle generation past the relief's points is refused under its
// own control, with the real reason, before any work (#563): generation
// 13's 4,782,969 corners ran WebAssembly out of memory. The snowflake's
// deepest generation, 3,145,728 points, stays inside.
func TestFractalGenerationCeiling(t *testing.T) {
	start := time.Now()
	_, err := BuildFractalSolid(fractalRequest(sierpinski(13, 0.5)), FractalLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "source.recursive.generation" ||
		!strings.Contains(fe.Message, "4,782,969") || !strings.Contains(fe.Message, "12 or lower") {
		t.Fatalf("generation 13: %v", err)
	}
	if time.Since(start) > time.Second {
		t.Errorf("refused after %v", time.Since(start))
	}
	if FractalLimits.Strokes < MaxPlanarPoints || FractalLimits.Evaluations < 1_100_000_000 {
		t.Errorf("fractal limits %+v", FractalLimits)
	}
}

// Generation 12 builds at 120 mm (about 15 s natively); at 10 mm its
// pieces lie within the incidence distance of each other, and the
// incidence ceiling refuses it under the generation, with advice that
// applies, before the field (#563).
func TestFractalSmallDeepTriangle(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if testing.Short() || raceDetector {
		t.Skip("deep generation")
	}
	q := fractalRequest(sierpinski(12, 0.5))
	q.Diameter = 10
	_, err := BuildFractalSolid(q, FractalLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "source.recursive.generation" || !strings.Contains(fe.Message, "larger plaque") {
		t.Fatalf("generation 12 at 10 mm: %v", err)
	}
	q.Diameter = 120
	s, err := BuildFractalSolid(q, FractalLimits)
	if err != nil || s.Source.Strokes != 1594323 {
		t.Fatalf("generation 12 at 120 mm: %v", err)
	}
}

// Generation 11 has 531,441 triangle sides, past the planar sources'
// 200,000 strokes; it builds under the fractal relief's own ceilings
// (about 20 s and 974 MiB in WebAssembly).
func TestFractalDeepTriangleBuilds(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if testing.Short() || raceDetector {
		t.Skip("deep generation")
	}
	s, err := BuildFractalSolid(fractalRequest(sierpinski(11, 0.5)), FractalLimits)
	if err != nil {
		t.Fatal(err)
	}
	if s.Source.Strokes != 3*177147 {
		t.Fatalf("%d strokes", s.Source.Strokes)
	}
}

// A recursive figure is centered on its seed's center, the origin of its
// model units (#563): the triangle's bounding box is not, so the automatic
// disk is the circle about the origin through the farthest point, with the
// margin an automatic disk keeps.
func TestFractalRecursiveIsCentered(t *testing.T) {
	for _, src := range []FractalSource{sierpinski(3, 0.5), sierpinski(2, 0.3),
		{Kind: FractalRecursive, Recursive: &recursive.Request{Family: recursive.Koch, Generation: 2}}} {
		s := buildFractal(t, fractalRequest(src))
		if !s.Automatic || s.Disk.X != 0 || s.Disk.Y != 0 {
			t.Errorf("%s: disk %+v", src.Recursive.Family, s.Disk)
		}
		// The farthest point, a seed vertex at radius 1 (the snowflake's
		// tips too), lies the frame's margin inside the clip.
		far := 0.0
		for _, l := range s.Centerlines {
			for _, p := range l {
				far = math.Max(far, cmplx.Abs(p))
			}
		}
		margin := s.Clip - far
		frame := fractalRequest(src).Design.Line
		if math.Abs(far-s.Scale) > 1e-9*s.Scale || margin < frame/2 || margin > 3*frame+1 {
			t.Errorf("%s: farthest %g mm of scale %g, margin %g", src.Recursive.Family, far, s.Scale, margin)
		}
	}
}

// The package records the fractal request, not the polylines it expands
// to, and those settings rebuild the very same package (#563).
func TestFractalSettingsReproduceThePackage(t *testing.T) {
	nativeOnly(t)
	koch := fractalRequest(FractalSource{Kind: FractalRecursive, Name: "Koch snowflake generation 4",
		Recursive: &recursive.Request{Family: recursive.Koch, Generation: 4}})
	julia := fractalRequest(juliaSource(3, 4))
	julia.Source.Name = "Julia equipotentials"
	julia.Design.Treatment = Recessed
	for _, q := range []FractalSolidRequest{fractalRequest(sierpinski(3, 0.5)), koch, julia} {
		s := buildFractal(t, q)
		_, info, err := Read3MF(s.Package)
		if err != nil {
			t.Fatal(err)
		}
		if len(info.Settings) > 4096 || strings.Contains(info.Settings, "polylines") || strings.Contains(info.Settings, "points") {
			t.Fatalf("%s: settings of %d bytes: %.200s", info.Title, len(info.Settings), info.Settings)
		}
		if !strings.Contains(info.Source, `"adapter":"fractal-relief/1"`) {
			t.Errorf("%s: source %.300s", info.Title, info.Source)
		}
		again, err := ParseFractalSolidRequest([]byte(info.Settings))
		if err != nil {
			t.Fatalf("recorded settings: %v", err)
		}
		if again.Version != SettingsVersion || again.Grid == 0 || again.Tolerance != q.Tolerance || again.Rim != q.Rim {
			t.Errorf("recorded %+v", again)
		}
		r := buildFractal(t, again)
		if !bytes.Equal(r.Package, s.Package) {
			t.Errorf("%s: the recorded settings build a different package", info.Title)
		}
	}
}

// The snowflake's deepest generation has 3,145,728 points; its package
// records the request, so it stays far under the package ceiling.
func TestFractalDeepKochPackage(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if testing.Short() || raceDetector {
		t.Skip("deep generation")
	}
	q := fractalRequest(FractalSource{Kind: FractalRecursive, Recursive: &recursive.Request{Family: recursive.Koch, Generation: 10}})
	s := buildFractal(t, q)
	if s.Fractal.Recursive.Points != 3*(1<<20) || len(s.Package) > 8<<20 {
		t.Fatalf("%d points, package %d bytes", s.Fractal.Recursive.Points, len(s.Package))
	}
}

// A triangle generation whose pieces are smaller than half the tolerance
// keeps every piece, rather than being refused as drawing nothing (#563);
// its detail merges into the lines, which the detail note says.
func TestFractalDeepTriangleKeepsItsPieces(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if testing.Short() || raceDetector {
		t.Skip("deep generation")
	}
	// At 120 mm each generation-10 triangle is about 0.09 mm across.
	s := buildFractal(t, fractalRequest(sierpinski(10, 0.5)))
	if s.Source.Paths != 59049 || s.Source.Strokes != 3*59049 {
		t.Fatalf("%d paths, %d strokes", s.Source.Paths, s.Source.Strokes)
	}
	if d := fractalCheckOf(t, s, "fractal-detail"); d.Status != StatusWarn {
		t.Fatalf("detail %+v", d)
	}
}

// Settings are read strictly, as a worker sends them or a package records
// them: within MaxFractalRequestBytes, one value of known fields, at a
// version this build reads, with a complete profile.
func TestParseFractalSolidRequest(t *testing.T) {
	good, err := json.Marshal(fractalRequest(sierpinski(3, 0.5)))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ParseFractalSolidRequest(good); err != nil {
		t.Fatal(err)
	}
	// Valid settings padded past the bound are refused for their size alone.
	pad := append(append([]byte(nil), good...), []byte(strings.Repeat(" ", MaxFractalRequestBytes-len(good)+1))...)
	if _, err := ParseFractalSolidRequest(pad[:MaxFractalRequestBytes]); err != nil {
		t.Fatalf("at the bound: %v", err)
	}
	for name, data := range map[string][]byte{
		"too large": pad,
		"unknown":   []byte(strings.Replace(string(good), `"diameter"`, `"radius":1,"diameter"`, 1)),
		"two":       append(append([]byte(nil), good...), good...),
	} {
		if _, err := ParseFractalSolidRequest(data); err == nil {
			t.Errorf("%s: read", name)
		}
	}
	future := fractalRequest(sierpinski(3, 0.5))
	future.Version = SettingsVersion + 1
	b, _ := json.Marshal(future)
	var fe *FieldError
	if _, err := ParseFractalSolidRequest(b); !errors.As(err, &fe) || fe.Field != "version" {
		t.Errorf("future version: %v", err)
	}
	if _, err := BuildFractalSolid(future, FractalLimits); !errors.As(err, &fe) || fe.Field != "version" || !strings.Contains(fe.Message, "reads version 1") {
		t.Errorf("future version built: %v", err)
	}
	future.Version = 0
	future.Profile.Wall = 0
	b, _ = json.Marshal(future)
	if _, err := ParseFractalSolidRequest(b); !errors.As(err, &fe) || !strings.HasPrefix(fe.Field, "profile.") {
		t.Errorf("profile: %v", err)
	}
}
