package engine3

import (
	"errors"
	"math"
	"slices"
	"testing"
)

// The patch handed to a printable shell is the study's own: its points are
// the sheet's, and the chart facts follow the kind and the domain.
func TestPatchEvaluatorIsTheStudysPatch(t *testing.T) {
	c := surfaceStudy("helicoid-catenoid", 1.5, 0.4, 0, -2, 2.5, -1, 1.2, 16, 14)
	s := surfaced(t, c)
	p, err := PatchEvaluator(c.Surface)
	if err != nil {
		t.Fatal(err)
	}
	if p.UMin != -2 || p.UMax != 2.5 || p.VMin != -1 || p.VMax != 1.2 {
		t.Fatalf("domain %v %v %v %v", p.UMin, p.UMax, p.VMin, p.VMax)
	}
	for _, ij := range [][2]int{{0, 0}, {5, 7}, {16, 14}} {
		u, v := c.Surface.at(ij[0], ij[1])
		x, _, _, _, _, _ := p.At(u, v)
		want := s.Surface.Points[ij[0]][ij[1]]
		if want == nil || *want != x {
			t.Fatalf("at %v: %v, the sheet has %v", ij, x, want)
		}
	}
	if p.PeriodicU || p.PeriodicV || p.PoleMin || p.PoleMax || p.Flip {
		t.Fatalf("an open helicoid–catenoid patch has no seam or pole: %+v", p)
	}
	c.Surface.Reverse = true
	if p, _ = PatchEvaluator(c.Surface); !p.Flip {
		t.Fatal("reverse flips the normal")
	}
}

func TestPatchChartFacts(t *testing.T) {
	for _, tc := range []struct {
		name                         string
		q                            SurfaceRequest
		periodicU, periodicV, lo, hi bool
	}{
		{"sphere", sphere(2, 12, 12).Surface, true, false, true, true},
		{"sphere from −π", surfaceStudy("ellipsoid", 2, 2, 2, -math.Pi, math.Pi, -math.Pi/2, math.Pi/2, 12, 12).Surface, true, false, true, true},
		{"bowl", surfaceStudy("ellipsoid", 2, 2, 2, 0, 2*math.Pi, -math.Pi/2, -0.3, 12, 12).Surface, true, false, true, false},
		{"lune", surfaceStudy("ellipsoid", 2, 2, 2, 0, math.Pi, -math.Pi/2, math.Pi/2, 12, 12).Surface, false, false, true, true},
		{"torus", torusPatch(3, 1, 12, 12).Surface, true, true, false, false},
		{"torus band", surfaceStudy("torus", 3, 1, 0, 0, 2*math.Pi, 0, 2, 12, 12).Surface, true, false, false, false},
		{"cylinder", surfaceStudy("cylinder", 1, 2, 0, 0, 2*math.Pi, -1, 1, 12, 12).Surface, true, false, false, false},
		{"catenoid", surfaceStudy("helicoid-catenoid", 1, math.Pi/2, 0, -math.Pi, math.Pi, -1, 1, 12, 12).Surface, true, false, false, false},
		{"nearly a catenoid", surfaceStudy("helicoid-catenoid", 1, math.Pi/2-1e-9, 0, -math.Pi, math.Pi, -1, 1, 12, 12).Surface, false, false, false, false},
		{"monkey saddle", surfaceStudy("monkey", 1, 0, 0, -1, 1, -1, 1, 12, 12).Surface, false, false, false, false},
		{"paraboloid over a period", surfaceStudy("paraboloid", 1, 1, 0, 0, 2*math.Pi, 0, 2*math.Pi, 12, 12).Surface, false, false, false, false},
	} {
		p, err := PatchEvaluator(tc.q)
		if err != nil {
			t.Fatalf("%s: %v", tc.name, err)
		}
		if p.PeriodicU != tc.periodicU || p.PeriodicV != tc.periodicV || p.PoleMin != tc.lo || p.PoleMax != tc.hi {
			t.Errorf("%s: periodic %v %v, poles %v %v", tc.name, p.PeriodicU, p.PeriodicV, p.PoleMin, p.PoleMax)
		}
	}
}

func TestPatchEvaluatorRefusesByField(t *testing.T) {
	q := sphere(2, 12, 12).Surface
	q.A = -1
	_, err := PatchEvaluator(q)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "surface.a" {
		t.Fatalf("a negative semi-axis is refused under surface.a: %v", err)
	}
}

// The level set handed to a printable solid is the notebook's own mesh,
// without sections, and F − c is the field it was meshed from.
func TestImplicitMeshIsTheStudysMesh(t *testing.T) {
	q := implicitStudy("((x^2 + y^2)^2 - x^2 + y^2)^2 + z^2", 0.01, Box{-1.3, 1.3, -0.8, 0.8, -0.3, 0.3}, 48)
	q.Sections = SectionRequest{Normal: Vec3{0, 0, 1}, From: -0.1, To: 0.1, Count: 3}
	want := levelSet(t, q)
	got, f, err := ImplicitMesh(q)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got.Positions, want.Positions) || !slices.Equal(got.Triangles, want.Triangles) || len(got.Sections) != 0 {
		t.Fatal("the printable mesh is the study's, without its sections")
	}
	if len(got.Components) != 1 || got.Components[0].Euler != -2 {
		t.Fatalf("the double torus has genus two: %+v", got.Components)
	}
	p := Vec3{0.3, -0.2, 0.1}
	x2y2 := p.X*p.X + p.Y*p.Y
	exact := (x2y2*x2y2-p.X*p.X+p.Y*p.Y)*(x2y2*x2y2-p.X*p.X+p.Y*p.Y) + p.Z*p.Z - 0.01
	if math.Abs(f(p)-exact) > 1e-15 {
		t.Fatalf("F − c = %v, want %v", f(p), exact)
	}
	q.F = "x +"
	if _, _, err := ImplicitMesh(q); err == nil {
		t.Fatal("an unreadable F is refused")
	}
}
