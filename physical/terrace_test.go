package physical

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"runtime"
	"strings"
	"testing"

	"tangentgarden/engine"
	escapetime "tangentgarden/engine/escape"
)

// Filled terraces (#747). A field-contour relief can fill the bands
// between its levels as flat terraces: band 0, outside every level in the
// rise order, is the floor, and the band past the level of rank r stands
// at that level's stepped top. The expectations are independent of the
// mesher: heights are measured on the finished mesh by vertical rays just
// either side of each piece's own centerline, and the terraces' areas
// against the areas the pieces enclose.

// cutArcs is c = 0's ν = 4, 5 and 6, circles of radius 1.54, 1.24 and
// 1.11 about 0, cut by a disk about 1.5 of radius 0.6 that reaches past
// the view's right edge, where no level leaves the view.
func cutArcs() FractalSolidRequest {
	src := juliaSource(4, 5, 6)
	src.Contour.C = engine.Vec{}
	src.Contour.View = escapetime.View{Span: 3.2, Width: 4096, Height: 4096}
	q := stepped(src, 2, false)
	q.Disk = &PlanarDisk{X: 1.5, Radius: 0.6}
	return q
}

// Representative contour reliefs whose packages terraces must leave
// alone: the rabbit's equipotentials flat and stepped, and arcs cut by the
// disk, stepped.
func contourFingerprintRequests() []FractalSolidRequest {
	return []FractalSolidRequest{
		fractalRequest(juliaSource(3, 4, 5)),
		stepped(juliaSource(3, 4, 5), 2, false),
		cutArcs(),
	}
}

// The packages' bits on each architecture, recorded before terraces
// (#747). WebAssembly, as the browser runs it, matches amd64; arm64 fuses
// multiply-adds. A change that moves any of them changes saved files.
var contourGolden = map[string][]string{
	"amd64": {"14211a8fd1ce500b", "2bae7b7962e8b73f", "79e4337711cbdcc7"},
	"wasm":  {"14211a8fd1ce500b", "2bae7b7962e8b73f", "79e4337711cbdcc7"},
	"arm64": {"646719ffc9ca3499", "f4179c6d448e52cb", "71773a116e2ee207"},
}

func TestContourPackageFingerprints(t *testing.T) {
	var got []string
	for _, q := range contourFingerprintRequests() {
		got = append(got, fmt.Sprintf("%x", sha256.Sum256(buildFractal(t, q).Package))[:16])
	}
	want, ok := contourGolden[runtime.GOARCH]
	if !ok {
		t.Skipf("no fingerprints recorded for %s: %q", runtime.GOARCH, got)
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("%s fingerprints %q, recorded %q", runtime.GOARCH, got, want)
	}
}

func terraced(q FractalSolidRequest) FractalSolidRequest {
	st := *q.Steps
	st.Terraces = true
	q.Steps = &st
	return q
}

// terraceSides measures the mesh's top just either side of each level's
// pieces, δ millimeters off the centerline, where no other level's piece
// comes within 2δ and the plaque's edge is farther than 1 mm. The band
// past a level of rank r, on the side its field rises, stands at that
// level's stepped top; the other side stands at the level below it, the
// floor for rank 0, or is open in openwork. It returns the points
// measured.
func terraceSides(t *testing.T, q FractalSolidRequest, s *FractalSolid, delta float64, every int) int {
	t.Helper()
	c := s.Fractal.Contour
	c0 := complex(s.Disk.X, s.Disk.Y)
	mm := func(p [2]float64) complex128 { return (complex(p[0], p[1]) - c0) * complex(s.Scale, 0) }
	pieces := make([][][]complex128, len(c.Levels))
	for k, l := range c.Levels {
		for _, p := range l.Pieces {
			pts := make([]complex128, len(p.Points))
			for i, v := range p.Points {
				pts[i] = mm(v)
			}
			if p.Closed {
				pts = append(pts, pts[0])
			}
			pieces[k] = append(pieces[k], pts)
		}
	}
	near := func(x complex128, polys [][]complex128) float64 {
		d := math.Inf(1)
		for _, pts := range polys {
			for i := 1; i < len(pts); i++ {
				d = math.Min(d, Stroke{A: pts[i-1], B: pts[i], Straight: true}.Distance(x))
			}
		}
		return d
	}
	up := (c.Field == FieldSmooth) != q.Steps.Away
	step := float64(q.Steps.Layers) * q.Profile.LayerHeight
	first := q.Design.Floor + q.Design.Relief
	top := func(rank int) float64 {
		if rank < 0 {
			return q.Design.Floor
		}
		return first + float64(rank)*step
	}
	measured := 0
	for k := range c.Levels {
		rank := s.Fractal.Steps.Levels[k].Rank
		var others [][]complex128
		for j := range c.Levels {
			if j != k {
				others = append(others, pieces[j]...)
			}
		}
		for _, pts := range pieces[k] {
			for i := 1; i+1 < len(pts); i += every {
				tan := pts[i+1] - pts[i-1]
				if cmplx.Abs(tan) == 0 {
					continue
				}
				left := complex(0, delta) * tan / complex(cmplx.Abs(tan), 0)
				for _, side := range []struct {
					x    complex128
					past bool
				}{{pts[i] + left, up}, {pts[i] - left, !up}} {
					if cmplx.Abs(side.x) > s.Clip-1 || near(side.x, others) < 2*delta || near(side.x, pieces[k]) < 0.7*delta {
						continue
					}
					want := top(rank - 1)
					if side.past {
						want = top(rank)
					}
					got := topAt(s.Solid, side.x)
					if want == 0 {
						if !math.IsInf(got, -1) {
							t.Errorf("level %d at %v: top %g, want open", k, side.x, got)
						}
					} else if math.Abs(got-want) > 1e-9 {
						t.Errorf("level %d at %v (past %v): top %g, want %g", k, side.x, side.past, got, want)
					}
					measured++
				}
			}
		}
	}
	return measured
}

// The rabbit's equipotentials ν = 3, 4, 5 as terraces two layers apart,
// rising toward the set: outside ν = 3 is the floor, 1.6 mm; past ν = 3
// stands at 2.8 mm, where its line would, past ν = 4 at 3.2 and past ν = 5
// at 3.6. The frame stands at 2.8. Each level's terraces together cover
// exactly what its pieces enclose.
func TestTerraceTops(t *testing.T) {
	q := terraced(stepped(juliaSource(3, 4, 5), 2, false))
	s := buildFractal(t, q)
	validated(t, s.PlanarSolid)
	validMesh(t, s.PlanarSolid)
	if n := terraceSides(t, q, s, 0.4, 9); n < 200 {
		t.Errorf("measured %d points", n)
	}
	if h := topAt(s.Solid, complex(s.Clip+1, 0)); math.Abs(h-2.8) > 1e-9 {
		t.Errorf("frame top %g", h)
	}
	if math.Abs(s.Mesh.Max[2]-3.6) > 1e-9 || s.Top != s.Mesh.Max[2] {
		t.Errorf("height %g, top %g", s.Mesh.Max[2], s.Top)
	}
	if r := s.Fractal.Steps; r == nil || !r.Terraces {
		t.Errorf("steps %+v", r)
	}
	for _, id := range []string{"cells", "separate", "narrow"} {
		for _, c := range s.Checks {
			if c.ID == id {
				t.Errorf("a terraced relief has no lines to check: %+v", c)
			}
		}
	}

	// Without the frame, the terraces at or above each level's top cover
	// the area its pieces enclose, signed by the side its field rises:
	// ν = 4, 5 and 6, closed loops inside a view 4.4 across.
	closed := juliaSource(4, 5, 6)
	closed.Contour.View = escapetime.View{Span: 4.4, Width: 1760, Height: 1760}
	q = terraced(stepped(closed, 2, false))
	q.Rim = RimOpen
	s = buildFractal(t, q)
	validated(t, s.PlanarSolid)
	c0 := complex(s.Disk.X, s.Disk.Y)
	for k, l := range s.Fractal.Contour.Levels {
		enclosed := 0.0
		for _, p := range l.Pieces {
			if !p.Closed {
				t.Fatalf("level %d has an open piece", k)
			}
			for i := range p.Points {
				a, b := p.Points[i], p.Points[(i+1)%len(p.Points)]
				enclosed += cross((complex(a[0], a[1])-c0)*complex(s.Scale, 0), (complex(b[0], b[1])-c0)*complex(s.Scale, 0)) / 2
			}
		}
		h := s.Fractal.Steps.Levels[k].Top
		covered := 0.0
		for z, a := range s.Mesh.Up {
			if z >= h-1e-9 {
				covered += a
			}
		}
		if math.Abs(covered-enclosed) > 2e-3*enclosed {
			t.Errorf("level %d: terraces at or above %g mm cover %g mm², its pieces enclose %g", k, h, covered, enclosed)
		}
	}
	volume := 0.0
	for z, a := range s.Mesh.Up {
		volume += z * a
	}
	if math.Abs(s.Mesh.Volume-volume) > 1e-6*volume {
		t.Errorf("volume %g, tops times heights %g", s.Mesh.Volume, volume)
	}
}

// Arcs cut by the disk and closed along its edge, framed and as openwork;
// the Mandelbrot plane, whose set's inside carries no value; terraces
// rising outward; and the distance estimate, which grows away from the
// set. Each is a closed, oriented solid without intersections, with every
// band at its stated top.
func TestTerraceCases(t *testing.T) {
	arcs := terraced(cutArcs())
	open := arcs
	open.Design.Floor = 0
	mandel := FractalSource{Kind: FractalContour, Contour: &FieldSource{Plane: escapetime.Parameter, View: escapetime.View{Center: engine.Vec{X: -0.5}, Span: 3.2, Width: 1280, Height: 1280}, Iterations: 256, Field: FieldSmooth, Levels: []float64{5, 6, 7}}}
	distance := juliaSource(0.03, 0.06)
	distance.Contour.Field = FieldDistance
	for name, q := range map[string]FractalSolidRequest{
		"frame":      arcs,
		"openwork":   open,
		"Mandelbrot": terraced(stepped(mandel, 1, false)),
		"outward":    terraced(stepped(juliaSource(3, 4, 5), 1, true)),
		"distance":   terraced(stepped(distance, 2, false)),
	} {
		t.Run(name, func(t *testing.T) {
			s := buildFractal(t, q)
			validMesh(t, s.PlanarSolid)
			if name == "outward" {
				// The rabbit's ears reach near the frame, and the terraces around
				// them thin to less than a line there: the one check that fails.
				for _, c := range s.Checks {
					if c.Required && (c.Status != StatusPass) != (c.ID == "terrace-widths") {
						t.Errorf("%s: %s %s", c.ID, c.Status, c.Detail)
					}
				}
			} else {
				validated(t, s.PlanarSolid)
			}
			if n := terraceSides(t, q, s, 0.3, 7); n < 50 {
				t.Errorf("measured %d points", n)
			}
			// The highest level's top, which the band past it reaches
			// unless that band lies outside the disk.
			n := len(q.Source.Contour.Levels)
			top := q.Design.Floor + q.Design.Relief + float64((n-1)*q.Steps.Layers)*q.Profile.LayerHeight
			if math.Abs(s.Top-top) > 1e-9 || s.Mesh.Max[2] > s.Top+1e-9 {
				t.Errorf("height %g, top %g, want %g", s.Mesh.Max[2], s.Top, top)
			}
			if !s.Fractal.Terraces.Available {
				t.Errorf("%+v", s.Fractal.Terraces)
			}
			if name == "frame" || name == "openwork" {
				if s.Mesh.Components != 1 || s.Source.Clipped != 3 {
					t.Errorf("%d bodies, %d paths cut at the disk", s.Mesh.Components, s.Source.Clipped)
				}
				// Past the view's right edge, inside the disk, the band is
				// the edge's own: outside ν = 4, the floor or nothing.
				x := complex((1.65-1.5)*s.Scale, 0)
				if h := topAt(s.Solid, x); !(name == "frame" && h == q.Design.Floor || name == "openwork" && math.IsInf(h, -1)) {
					t.Errorf("past the view: top %g", h)
				}
			}
		})
	}
}

// Every contour relief says whether its levels can fill as terraces, and
// why not; asked anyway, a relief is refused under steps.terraces.
func TestTerraceAvailability(t *testing.T) {
	if s := buildFractal(t, fractalRequest(juliaSource(3, 4, 5))); s.Fractal.Terraces == nil || !s.Fractal.Terraces.Available || s.Fractal.Terraces.Reason != "" {
		t.Errorf("the rabbit: %+v", s.Fractal.Terraces)
	}
	if s := buildFractal(t, fractalRequest(sierpinski(2, 0.5))); s.Fractal.Terraces != nil {
		t.Errorf("a recursive generation: %+v", s.Fractal.Terraces)
	}

	// c = 0 at 2,048 across: ν = 3, a circle of radius 2.38, leaves the
	// view at (±2, ±1.29), inside a disk of radius 2.5. The automatic
	// disk, about every piece, would hold those ends too: terraces fall
	// back on the view's own disk, which cuts the circle.
	edge := juliaSource(3, 4, 5)
	edge.Contour.C = engine.Vec{}
	edge.Contour.View = escapetime.View{Span: 4, Width: 2048, Height: 2048}
	s := buildFractal(t, terraced(stepped(edge, 2, false)))
	validMesh(t, s.PlanarSolid)
	if d := (PlanarDisk{Radius: (1024 - 1) * 4.0 / 2048}); !s.Automatic || s.Disk != d || s.Source.Clipped == 0 {
		t.Errorf("disk %+v, automatic %v, %d paths cut", s.Disk, s.Automatic, s.Source.Clipped)
	}
	if s := buildFractal(t, stepped(edge, 2, false)); !s.Fractal.Terraces.Available || s.Disk.Radius <= 2 {
		t.Errorf("the lines' own disk %+v: %+v", s.Disk, s.Fractal.Terraces)
	}
	edgeQ := stepped(edge, 2, false)
	edgeQ.Disk = &PlanarDisk{Radius: 2.5}
	// A disk past the view's right edge, though ν = 3 leaves the view
	// outside it: the field past the edge is unknown.
	past := juliaSource(3, 4)
	past.Contour.C = engine.Vec{}
	past.Contour.View = escapetime.View{Span: 4, Width: 1024, Height: 1024}
	pastQ := stepped(past, 2, false)
	pastQ.Disk = &PlanarDisk{X: 1.75, Radius: 0.5}
	// The rabbit at 16 iterations: ν = 8 meets samples without a value.
	unresolved := juliaSource(4, 8)
	unresolved.Contour.Iterations = 16
	unresolved.Contour.View.Width, unresolved.Contour.View.Height = 320, 320
	for _, c := range []struct {
		name, reason string
		q            FractalSolidRequest
	}{
		{"view's edge", "Level ν = 3 leaves the view inside the plaque", edgeQ},
		{"past the view", "The plaque reaches past the view, which level ν = 3 leaves", pastQ},
		{"unresolved", "Level ν = 8 meets samples without a value", stepped(unresolved, 2, false)},
	} {
		s := buildFractal(t, c.q)
		if r := s.Fractal.Terraces; r == nil || r.Available || !strings.HasPrefix(r.Reason, c.reason) {
			t.Errorf("%s: %+v", c.name, r)
		}
		_, err := BuildFractalSolid(terraced(c.q), DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "steps.terraces" || !strings.HasPrefix(fe.Message, c.reason) {
			t.Errorf("%s: %v", c.name, err)
		}
	}
}

// The settings record the terraces and rebuild the same package; the
// source record names the fill.
func TestTerraceRecord(t *testing.T) {
	q := terraced(stepped(juliaSource(3, 4, 5), 2, false))
	s := buildFractal(t, q)
	_, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	var p struct {
		Steps struct {
			Fill   string `json:"fill"`
			Policy string `json:"policy"`
		} `json:"steps"`
	}
	if err := json.Unmarshal([]byte(info.Source), &p); err != nil {
		t.Fatal(err)
	}
	if p.Steps.Fill != "terraces" || !strings.Contains(p.Steps.Policy, "terrace") {
		t.Errorf("source %s", info.Source)
	}
	again, err := ParseFractalSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	if again.Steps == nil || *again.Steps != *q.Steps {
		t.Fatalf("recorded steps %+v", again.Steps)
	}
	if r := buildFractal(t, again); !bytes.Equal(r.Package, s.Package) {
		t.Error("the recorded settings build a different package")
	}
	// Stepped lines record no fill.
	_, info, err = Read3MF(buildFractal(t, stepped(juliaSource(3, 4), 2, false)).Package)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(info.Settings, "terraces") || strings.Contains(info.Source, "fill") {
		t.Errorf("settings %s; source %s", info.Settings, info.Source)
	}
}

// syntheticTerraces is a terrace source over a field f sampled on a view
// of w samples a side and span s about 0, with the given levels.
func syntheticTerraces(f func(x, y float64) float64, w int, s float64, levels ...float64) *terraceSource {
	v := escapetime.View{Span: s, Width: w, Height: w}
	fs := &FieldSamples{View: v, Values: make([]float64, w*w)}
	for j := range w {
		for i := range w {
			x, y := v.Point(i, j)
			fs.Values[j*w+i] = f(x, y)
		}
	}
	c := &ContourReport{View: v, Field: FieldSmooth}
	for _, l := range levels {
		c.Levels = append(c.Levels, LevelContour{Level: l})
	}
	return newTerraceSource(c, fs, false, true)
}

// A saddle cell joins the band past its level through the cell when its
// center lies in it, and parts it otherwise: f = (x − a)(y − a) − ε, its
// saddle at the center of the grid cell from 0 to 0.2 mm (0.02 in the
// plane at 10 mm to a unit), whose corners alternate about 0 while the
// center's value is −ε. The bilinear interpolant reproduces f exactly.
func TestTerraceSaddle(t *testing.T) {
	const a = 0.01
	for _, c := range []struct {
		eps   float64
		loops int
	}{{-2e-5, 1}, {2e-5, 2}} {
		ts := syntheticTerraces(func(x, y float64) float64 { return (x-a)*(y-a) - c.eps }, 200, 2, 0)
		plan := Plan{Clip: 8, Outer: 8, Plaque: 9}
		g, tier, err := ts.grid(plan, 0.2, 1, DefaultLimits, 0, 10)
		if err != nil {
			t.Fatal(err)
		}
		pts, segs, err := g.tierSegments(tier, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		var outline [][2]int32
		for _, s := range segs {
			if !s.dead && s.runs[0].lo == 0 {
				outline = append(outline, [2]int32{s.a, s.b})
			}
		}
		loops, err := chainLoops(pts, outline)
		if err != nil {
			t.Fatal(err)
		}
		if len(loops) != c.loops {
			t.Errorf("ε = %g: %d loops, want %d", c.eps, len(loops), c.loops)
		}
		m, err := steppedSolid(g, tier, Base{Radius: 9, Segments: 64}, 1.6, []float64{2.8}, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		if r := Check(m, DefaultLimits); !r.Valid() || r.Degenerate != 0 {
			t.Errorf("ε = %g: mesh %+v", c.eps, r)
		}
	}
}

// A value at a level lies past it; a point past the view's samples takes
// the band at the view's nearest edge, not the field extrapolated; and a
// region without values takes the band around it.
func TestTerraceBandRules(t *testing.T) {
	ts := syntheticTerraces(func(x, y float64) float64 {
		if x*x+y*y < 0.04 {
			return math.NaN()
		}
		return x
	}, 200, 2, 0.5, 0.999)
	if b := ts.bandOf(0.5); b != 1 {
		t.Errorf("at the level: band %d", b)
	}
	ts.fillBands()
	// At the edge's samples the field is 0.995: band 1. Past them, f = x
	// would reach the next level.
	if b, ok := ts.bandAt(complex(1.2, 0)); !ok || b != 1 {
		t.Errorf("past the view: band %d, %v", b, ok)
	}
	// The hole about 0 lies where x < 0.5: band 0, as around it.
	if b, ok := ts.bandAt(0); !ok || b != 0 {
		t.Errorf("without values: band %d, %v", b, ok)
	}
	// Away from the set, the order and the bands reverse.
	away := newTerraceSource(ts.contour, ts.samples, true, true)
	if b := away.bandOf(0.7); b != 1 {
		t.Errorf("away: band %d", b)
	}
}
