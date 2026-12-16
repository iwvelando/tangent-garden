package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
	escapetime "tangentgarden/engine/escape"
)

// Stepped field-contour reliefs (#745). Each level's raised line stands on
// the floor with its top a whole number of layers above the previous
// level's, in the order its field value rises toward the set (or away).
// The expectations are independent of the stepped mesher: heights are
// measured on the finished mesh by a vertical ray through each piece's
// own centerline, the footprint against the unstepped relief's, and the
// volume against the stepped regions' areas.

func stepped(src FractalSource, layers int, away bool) FractalSolidRequest {
	q := fractalRequest(src)
	q.Steps = &LevelSteps{Layers: layers, Away: away}
	return q
}

// topAt is the height of the mesh's highest face over the point p: a
// vertical ray, against every triangle.
func topAt(m *Mesh, p complex128) float64 {
	top := math.Inf(-1)
	x, y := real(p), imag(p)
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := 3*int(m.T[i]), 3*int(m.T[i+1]), 3*int(m.T[i+2])
		ax, ay, bx, by, cx, cy := m.V[a], m.V[a+1], m.V[b], m.V[b+1], m.V[c], m.V[c+1]
		d := (by-cy)*(ax-cx) + (cx-bx)*(ay-cy)
		if d == 0 {
			continue
		}
		l1 := ((by-cy)*(x-cx) + (cx-bx)*(y-cy)) / d
		l2 := ((cy-ay)*(x-cx) + (ax-cx)*(y-cy)) / d
		l3 := 1 - l1 - l2
		if l1 < -1e-12 || l2 < -1e-12 || l3 < -1e-12 {
			continue
		}
		top = math.Max(top, l1*m.V[a+2]+l2*m.V[b+2]+l3*m.V[c+2])
	}
	return top
}

// pieceTops measures, for each level of a contour relief, the tops over
// its pieces' centerline points well inside the frame: the distinct
// heights found, by level.
func pieceTops(t *testing.T, s *FractalSolid, every int) map[int][]float64 {
	t.Helper()
	c0 := complex(s.Disk.X, s.Disk.Y)
	out := map[int][]float64{}
	for k, l := range s.Fractal.Contour.Levels {
		for _, p := range l.Pieces {
			for i := 0; i < len(p.Points); i += every {
				z := (complex(p.Points[i][0], p.Points[i][1]) - c0) * complex(s.Scale, 0)
				if cmplx.Abs(z) > s.Clip-2 {
					continue
				}
				// Rounded off the interpolation's last bits.
				h := math.Round(topAt(s.Solid, z)*1e9) / 1e9
				if !slices.Contains(out[k], h) {
					out[k] = append(out[k], h)
				}
			}
		}
	}
	return out
}

func validMesh(t *testing.T, s *PlanarSolid) {
	t.Helper()
	if !s.Mesh.Valid() || s.Mesh.Degenerate != 0 {
		t.Fatalf("mesh %+v", s.Mesh)
	}
}

// The rabbit's equipotentials ν = 3, 4, 5, stepped by two 0.2 mm layers
// toward the set: ν = 3, outermost, stands Relief above the floor as the
// unstepped relief's lines do, and each deeper level 0.4 mm higher. The
// frame stays at the first level. The footprint is the unstepped
// relief's, and the volume adds each stepped region's rise.
func TestSteppedReliefTops(t *testing.T) {
	flat := buildFractal(t, fractalRequest(juliaSource(3, 4, 5)))
	s := buildFractal(t, stepped(juliaSource(3, 4, 5), 2, false))
	validated(t, s.PlanarSolid)
	validMesh(t, s.PlanarSolid)
	want := []float64{2.8, 3.2, 3.6}
	tops := pieceTops(t, s, 7)
	for k, w := range want {
		if len(tops[k]) != 1 || math.Abs(tops[k][0]-w) > 1e-9 {
			t.Errorf("level %d: tops %v, want %g", k, tops[k], w)
		}
	}
	// The frame, halfway across its band.
	if h := topAt(s.Solid, complex(s.Clip+1, 0)); math.Abs(h-2.8) > 1e-9 {
		t.Errorf("frame top %g", h)
	}
	if h := topAt(s.Solid, complex(0, s.Clip+1)); math.Abs(h-2.8) > 1e-9 {
		t.Errorf("frame top %g", h)
	}
	// The floor, and the footprint: the stepped tops together cover the
	// unstepped plan's top.
	if r, f := s.Mesh.Up[1.6], flat.Mesh.Up[1.6]; math.Abs(r-f) > 1e-6*f {
		t.Errorf("floor area %g, unstepped %g", r, f)
	}
	plan := 0.0
	rise := 0.0
	for z, a := range s.Mesh.Up {
		if z > 1.6 {
			plan += a
			rise += a * (z - 2.8)
		}
	}
	if f := flat.Mesh.Up[2.8]; math.Abs(plan-f) > 1e-6*f {
		t.Errorf("stepped tops cover %g mm², the unstepped plan %g", plan, f)
	}
	if v := flat.Mesh.Volume + rise; math.Abs(s.Mesh.Volume-v) > 1e-6*v {
		t.Errorf("volume %g, want %g", s.Mesh.Volume, v)
	}
	if math.Abs(s.Mesh.Max[2]-3.6) > 1e-9 || s.Top != s.Mesh.Max[2] {
		t.Errorf("height %g, top %g", s.Mesh.Max[2], s.Top)
	}
}

// Away from the set the order reverses; for the distance estimate, which
// grows away from the set, toward the set the smallest level stands
// highest.
func TestSteppedReliefRiseOrder(t *testing.T) {
	away := buildFractal(t, stepped(juliaSource(3, 4, 5), 1, true))
	validMesh(t, away.PlanarSolid)
	tops := pieceTops(t, away, 7)
	for k, w := range []float64{3.2, 3.0, 2.8} {
		if len(tops[k]) != 1 || math.Abs(tops[k][0]-w) > 1e-9 {
			t.Errorf("away, level %d: tops %v, want %g", k, tops[k], w)
		}
	}
	src := juliaSource(0.03, 0.06)
	src.Contour.Field = FieldDistance
	toward := buildFractal(t, stepped(src, 2, false))
	validMesh(t, toward.PlanarSolid)
	tops = pieceTops(t, toward, 7)
	for k, w := range []float64{3.2, 2.8} {
		if len(tops[k]) != 1 || math.Abs(tops[k][0]-w) > 1e-9 {
			t.Errorf("distance, level %d: tops %v, want %g", k, tops[k], w)
		}
	}
	if r := toward.Fractal.Steps; r == nil || r.Levels[0].Rank != 1 || r.Levels[1].Rank != 0 {
		t.Errorf("ranks %+v", r)
	}
}

// Levels that end at the view's edge inside the plaque (c = 0 at 2,048
// samples); arcs of three levels cut by the disk and joined to the frame,
// on a floor and as openwork held by the frame alone; the Mandelbrot
// plane's equipotentials; and crowded levels whose lines fuse across
// levels: each steps as a closed, oriented solid without intersections.
func TestSteppedReliefCases(t *testing.T) {
	nativeOnly(t)
	zero := juliaSource(3, 4, 5)
	zero.Contour.C = engine.Vec{}
	zero.Contour.View = escapetime.View{Span: 4, Width: 2048, Height: 2048}
	// For c = 0, ν = 4, 5 and 6 are circles of radius 1.54, 1.24 and 1.11
	// about 0: each crosses the disk about 1.5 of radius 0.6.
	arcs := juliaSource(4, 5, 6)
	arcs.Contour.C = engine.Vec{}
	arcs.Contour.View = escapetime.View{Span: 3.2, Width: 4096, Height: 4096}
	framed := stepped(arcs, 2, false)
	framed.Disk = &PlanarDisk{X: 1.5, Radius: 0.6}
	open := framed
	open.Design.Floor = 0
	mandel := FractalSource{Kind: FractalContour, Contour: &FieldSource{Plane: escapetime.Parameter, View: escapetime.View{Center: engine.Vec{X: -0.5}, Span: 3.2, Width: 1280, Height: 1280}, Iterations: 256, Field: FieldSmooth, Levels: []float64{5, 6, 7}}}
	cantor := juliaSource(13, 15.5, 16.5)
	cantor.Contour.C = engine.Vec{X: -0.75, Y: 0.25}
	for name, q := range map[string]FractalSolidRequest{
		"c = 0":      stepped(zero, 2, false),
		"frame":      framed,
		"openwork":   open,
		"Mandelbrot": stepped(mandel, 1, false),
		"fused":      stepped(cantor, 3, false),
	} {
		t.Run(name, func(t *testing.T) {
			s := buildFractal(t, q)
			validMesh(t, s.PlanarSolid)
			// The footprint is the unstepped relief's, saddle cells
			// included: the floor's area, and the tops' together.
			fq := q
			fq.Steps = nil
			flat := buildFractal(t, fq)
			rest := q.Design.Floor
			above := func(m Report) (float64, float64) {
				a := 0.0
				for z, v := range m.Up {
					if z > rest {
						a += v
					}
				}
				return m.Up[rest], a
			}
			sf, sp := above(s.Mesh)
			ff, fp := above(flat.Mesh)
			if math.Abs(sf-ff) > 1e-9*math.Max(ff, 1) || math.Abs(sp-fp) > 1e-9*fp {
				t.Errorf("floor %g and tops %g mm², unstepped %g and %g", sf, sp, ff, fp)
			}
			n := len(q.Source.Contour.Levels)
			top := q.Design.Floor + q.Design.Relief + float64((n-1)*q.Steps.Layers)*q.Profile.LayerHeight
			if math.Abs(s.Mesh.Max[2]-top) > 1e-9 {
				t.Errorf("height %g, want %g", s.Mesh.Max[2], top)
			}
			if name == "c = 0" {
				if s.Fractal.Contour.Levels[0].Open == 0 {
					t.Fatal("no open piece")
				}
				validated(t, s.PlanarSolid)
			}
			if name == "frame" || name == "openwork" {
				validated(t, s.PlanarSolid)
				if s.Mesh.Components != 1 || s.Source.Clipped != 3 {
					t.Errorf("%d bodies, %d paths cut at the disk", s.Mesh.Components, s.Source.Clipped)
				}
				// Each arc's top where it meets the frame, just inside the
				// clip radius: three levels at three heights.
				tops := pieceTops(t, s, 3)
				for k := range 3 {
					want := q.Design.Floor + q.Design.Relief + float64(2*k)*0.2
					if len(tops[k]) != 1 || math.Abs(tops[k][0]-want) > 1e-9 {
						t.Errorf("level %d: tops %v, want %g", k, tops[k], want)
					}
				}
			}
			if name == "fused" && planarCheck(t, s.PlanarSolid, "separate").Status != StatusFail {
				t.Errorf("fused levels pass %+v", planarCheck(t, s.PlanarSolid, "separate"))
			}
		})
	}
}

// The report names each level's top and its color band in whole layers:
// X1C's 0.2 mm layers put the floor's top at layer 8 and the first level's
// at 14; the MK3S+'s 0.15 mm layers after a 0.2 mm first layer slice 1.6
// and 2.8 mm to layers 10 and 18. The package's source record carries the
// same bands, and its settings rebuild the same package.
func TestSteppedReliefBands(t *testing.T) {
	type band struct{ rank, top, layer, from int }
	for _, c := range []struct {
		profile int
		want    []band
	}{
		{0, []band{{0, 28, 14, 9}, {1, 32, 16, 15}, {2, 36, 18, 17}}},
		{1, []band{{0, 28, 18, 11}, {1, 31, 20, 19}, {2, 34, 22, 21}}},
	} {
		q := stepped(juliaSource(3, 4, 5), 2, false)
		q.Profile = DefaultProfiles()[c.profile]
		s := buildFractal(t, q)
		r := s.Fractal.Steps
		if r == nil || r.Layers != 2 || math.Abs(r.Step-2*q.Profile.LayerHeight) > 1e-12 || len(r.Levels) != 3 {
			t.Fatalf("%s: %+v", q.Profile.ID, r)
		}
		if want := []int{8, 10}[c.profile]; r.Floor != want {
			t.Errorf("%s: floor ends on layer %d, want %d", q.Profile.ID, r.Floor, want)
		}
		for k, w := range c.want {
			l := r.Levels[k]
			if l.Rank != w.rank || math.Abs(l.Top-float64(w.top)/10) > 1e-9 || l.Layer != w.layer || l.From != w.from || l.Level != q.Source.Contour.Levels[k] {
				t.Errorf("%s: level %d %+v, want %+v", q.Profile.ID, k, l, w)
			}
		}
		check := fractalCheckOf(t, s, "steps")
		if !check.Required || check.Status != StatusPass {
			t.Errorf("%+v", check)
		}
		_, info, err := Read3MF(s.Package)
		if err != nil {
			t.Fatal(err)
		}
		var p struct {
			Steps struct {
				Layers int `json:"layers"`
				Levels []struct {
					Layer int `json:"layer"`
					From  int `json:"from"`
				} `json:"levels"`
			} `json:"steps"`
		}
		if err := json.Unmarshal([]byte(info.Source), &p); err != nil {
			t.Fatal(err)
		}
		if p.Steps.Layers != 2 || len(p.Steps.Levels) != 3 || p.Steps.Levels[2].Layer != c.want[2].layer || p.Steps.Levels[2].From != c.want[2].from {
			t.Errorf("%s: source %s", q.Profile.ID, info.Source)
		}
		again, err := ParseFractalSolidRequest([]byte(info.Settings))
		if err != nil {
			t.Fatal(err)
		}
		if again.Steps == nil || *again.Steps != *q.Steps {
			t.Fatalf("recorded steps %+v", again.Steps)
		}
		if r := buildFractal(t, again); !bytes.Equal(r.Package, s.Package) {
			t.Errorf("%s: the recorded settings build a different package", q.Profile.ID)
		}
	}
}

// Unstepped requests record no steps and report none.
func TestUnsteppedRecordsNoSteps(t *testing.T) {
	s := buildFractal(t, fractalRequest(juliaSource(3, 4)))
	_, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(info.Settings, "steps") || strings.Contains(info.Source, "steps") || s.Fractal.Steps != nil || s.Top != 0 {
		t.Errorf("settings %s; source %s", info.Settings, info.Source)
	}
	for _, c := range s.Checks {
		if c.ID == "steps" {
			t.Errorf("%+v", c)
		}
	}
}

// The build height counts the highest level, and a step under the
// profile's finest height step fails.
func TestSteppedReliefChecks(t *testing.T) {
	q := stepped(juliaSource(3, 4, 5), 2, false)
	q.Profile.Envelope[2] = 3.4
	s := buildFractal(t, q)
	if c := fractalCheckOf(t, s, "envelope"); c.Status != StatusFail {
		t.Errorf("3.6 mm in a 3.4 mm envelope: %+v", c)
	}
	q.Steps.Layers = 1
	q.Profile.Envelope[2] = 250
	q.Profile.ZDetail = 0.3
	s = buildFractal(t, q)
	if c := fractalCheckOf(t, s, "steps"); c.Status != StatusFail || c.Value != 0.2 || c.Limit != 0.3 {
		t.Errorf("a 0.2 mm step against a 0.3 mm finest step: %+v", c)
	}
}

// Each refusal names its own field.
func TestSteppedReliefRefusals(t *testing.T) {
	recursive := fractalRequest(sierpinski(2, 0.5))
	recursive.Steps = &LevelSteps{Layers: 2}
	recessed := stepped(juliaSource(3, 4), 2, false)
	recessed.Design.Treatment = Recessed
	none := stepped(juliaSource(3, 4), 0, false)
	tall := stepped(juliaSource(3, 4), 101, false)
	faceDown := stepped(juliaSource(3, 4), 2, false)
	faceDown.Design.FaceDown = true
	for _, c := range []struct {
		name  string
		q     FractalSolidRequest
		field string
	}{
		{"recursive", recursive, "steps"},
		{"recessed", recessed, "steps.layers"},
		{"no layers", none, "steps.layers"},
		{"past 20 mm", tall, "steps.layers"},
		{"face down", faceDown, "steps.layers"},
	} {
		_, err := BuildFractalSolid(c.q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", c.name, err)
		}
	}
	// 100 layers of 0.2 mm is 20 mm, the most a level may rise.
	ok := stepped(juliaSource(3, 4), 100, false)
	if _, err := BuildFractalSolid(ok, DefaultLimits); err != nil {
		t.Errorf("20 mm: %v", err)
	}
}
