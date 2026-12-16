package physical

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"runtime"
	"testing"

	"tangentgarden/engine3"
)

func patchSource(kind string, a, b, c, u0, u1, v0, v1 float64) SurfaceSource {
	return SurfaceSource{Kind: "patch", Patch: &engine3.SurfaceRequest{Kind: kind, A: a, B: b, C: c,
		UMin: u0, UMax: u1, VMin: v0, VMax: v1, USamples: 24, VSamples: 24, Curves: 6}}
}

func sphereSource(r float64) SurfaceSource {
	return patchSource("ellipsoid", r, r, r, 0, 2*math.Pi, -math.Pi/2, math.Pi/2)
}

func torusSource(R, r float64) SurfaceSource {
	return patchSource("torus", R, r, 0, 0, 2*math.Pi, 0, 2*math.Pi)
}

func implicitSource(f string, level float64, box engine3.Box, cells int) SurfaceSource {
	return SurfaceSource{Kind: "implicit", Implicit: &engine3.ImplicitRequest{F: f, Level: level, Box: box, Cells: cells}}
}

func surfaceRequest(src SurfaceSource, treatment, side string, thickness, size float64) SurfaceSolidRequest {
	return SurfaceSolidRequest{Version: 1, Source: src, Treatment: treatment, Side: side, Thickness: thickness,
		Size: size, Tolerance: 0.05, Profile: DefaultProfiles()[0]}
}

func buildSurface(t *testing.T, q SurfaceSolidRequest) *SurfaceSolid {
	t.Helper()
	s, err := BuildSurfaceSolid(q, DefaultSurfaceLimits)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func scheck(s *SurfaceSolid, id string) *CheckItem {
	for i := range s.Checks {
		if s.Checks[i].ID == id {
			return &s.Checks[i]
		}
	}
	return nil
}

func within1(got, want, rel float64) bool { return math.Abs(got/want-1) <= rel }

// A sphere's solid is the ball: an inscribed polyhedron, so its volume
// is just below 4πR³/3, short by at most the area times the sampled chord
// error, and closer as the error shrinks. The poles collapse to single
// vertices and the seam welds: one closed, outward piece.
func TestSurfaceSphereSolid(t *testing.T) {
	R := 30.0
	want := 4 * math.Pi * R * R * R / 3
	lastErr, lastChord := 0.0, 0.0
	for _, tol := range []float64{0.2, 0.05, 0.0125} {
		q := surfaceRequest(sphereSource(1.7), TreatmentSolid, "", 0, 60)
		q.Tolerance = tol
		s := buildSurface(t, q)
		if !s.Validated {
			t.Fatalf("tolerance %v: not validated: %+v", tol, s.Checks)
		}
		chord := s.Source.ChordError
		err := want - s.Mesh.Volume
		if chord > tol || err <= 0 || err > 4*math.Pi*R*R*chord {
			t.Fatalf("tolerance %v: chord %v, volume %v short of %v", tol, chord, err, want)
		}
		if lastChord != 0 && (chord >= lastChord || err > lastErr*1.5*chord/lastChord) {
			t.Fatalf("tolerance %v: error %v at chord %v after %v at %v", tol, err, chord, lastErr, lastChord)
		}
		lastErr, lastChord = err, chord
		if s.Mesh.Components != 1 || !s.Source.Closed || s.Source.Poles != 2 || len(s.Source.Seams) != 1 {
			t.Fatalf("one closed piece with two poles and a seam: %+v %+v", s.Mesh, s.Source)
		}
		for k := range 3 {
			if math.Abs(s.Dimensions[k]-60) > 2*tol {
				t.Fatalf("dimensions %v", s.Dimensions)
			}
		}
		if s.Mesh.Min[2] != 0 {
			t.Fatalf("stands on the bed: %v", s.Mesh.Min)
		}
	}
}

// A sealed spherical shell holds one declared void; its wall is measured
// at the thickness after meshing and its volume is 4π(R³ − (R − t)³)/3.
// Outward and inward name the side of the enclosed region, whatever the
// chart's normal, so reverse changes nothing.
func TestSurfaceSphereShell(t *testing.T) {
	nativeOnly(t)
	for _, reverse := range []bool{false, true} {
		for _, side := range []string{SideInward, SideOutward, SideSymmetric} {
			src := sphereSource(1)
			src.Patch.Reverse = reverse
			q := surfaceRequest(src, TreatmentShell, side, 3, 80)
			q.Tolerance = 0.02
			s := buildSurface(t, q)
			if !s.Validated {
				t.Fatalf("%s reverse %v: %+v", side, reverse, s.Checks)
			}
			R, r := 40.0, 37.0
			switch side {
			case SideOutward:
				R, r = 43, 40
			case SideSymmetric:
				R, r = 41.5, 38.5
			}
			want := 4 * math.Pi * (R*R*R - r*r*r) / 3
			if !within1(s.Mesh.Volume, want, 0.003) {
				t.Fatalf("%s reverse %v: volume %v, want %v", side, reverse, s.Mesh.Volume, want)
			}
			if s.Mesh.Components != 2 || s.Voids != 1 {
				t.Fatalf("an outer wall and one void: %d components, %d voids", s.Mesh.Components, s.Voids)
			}
			if w := s.Wall.Min; math.Abs(w-3) > 2*q.Tolerance {
				t.Fatalf("%s: measured wall %v, built 3", side, w)
			}
			if math.Abs(s.Dimensions[0]-2*R) > 0.1 {
				t.Fatalf("%s: outer diameter %v, want %v", side, s.Dimensions[0], 2*R)
			}
		}
	}
}

// A torus solid has volume 2π²Rr² and genus one; its shells 2π²R(r₁² − r₀²).
func TestSurfaceTorusSolidAndShells(t *testing.T) {
	nativeOnly(t)
	// R = 3, r = 1 in world units; the extent is 2(R + r) = 8 → 80 mm, so
	// R = 30 mm and r = 10 mm.
	tight := func(q SurfaceSolidRequest) SurfaceSolidRequest { q.Tolerance = 0.01; return q }
	s := buildSurface(t, tight(surfaceRequest(torusSource(3, 1), TreatmentSolid, "", 0, 80)))
	if !s.Validated || !within1(s.Mesh.Volume, 2*math.Pi*math.Pi*30*100, 0.002) {
		t.Fatalf("solid torus %v, %+v", s.Mesh.Volume, s.Checks)
	}
	if len(s.Source.Seams) != 2 || s.Source.Poles != 0 {
		t.Fatalf("two seams: %+v", s.Source)
	}
	for _, tc := range []struct {
		side   string
		r0, r1 float64
	}{{SideInward, 8, 10}, {SideOutward, 10, 12}, {SideSymmetric, 9, 11}} {
		s := buildSurface(t, tight(surfaceRequest(torusSource(3, 1), TreatmentShell, tc.side, 2, 80)))
		want := 2 * math.Pi * math.Pi * 30 * (tc.r1*tc.r1 - tc.r0*tc.r0)
		if !s.Validated || !within1(s.Mesh.Volume, want, 0.003) {
			t.Fatalf("%s shell: %v, want %v; %+v", tc.side, s.Mesh.Volume, want, s.Checks)
		}
	}
}

// A flat patch thickened is a slab: exact dimensions and volume, edge
// walls closing it.
func TestSurfaceSlab(t *testing.T) {
	for _, side := range []string{SideOutward, SideInward, SideSymmetric} {
		s := buildSurface(t, surfaceRequest(patchSource("paraboloid", 0, 0, 0, -1, 1, -0.5, 0.5), TreatmentShell, side, 2.5, 60))
		if !s.Validated || s.Mesh.Components != 1 || s.Voids != 0 {
			t.Fatalf("%s: %+v", side, s.Checks)
		}
		if !within1(s.Mesh.Volume, 60*30*2.5, 1e-9) || math.Abs(s.Dimensions[0]-60) > 1e-9 || math.Abs(s.Dimensions[1]-30) > 1e-9 || math.Abs(s.Dimensions[2]-2.5) > 1e-9 {
			t.Fatalf("%s: volume %v, dimensions %v", side, s.Mesh.Volume, s.Dimensions)
		}
		if math.Abs(s.Wall.Min-2.5) > 1e-9 {
			t.Fatalf("%s: wall %v", side, s.Wall.Min)
		}
	}
	// An open patch encloses nothing: a solid is refused by field.
	_, err := BuildSurfaceSolid(surfaceRequest(patchSource("paraboloid", 0, 0, 0, -1, 1, -1, 1), TreatmentSolid, "", 0, 60), DefaultSurfaceLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "treatment" {
		t.Fatalf("an open sheet has no solid: %v", err)
	}
}

// Over an open sheet, outward follows the chart's normal, so reverse
// moves the band to the other side; Steiner's formula predicts each.
func TestSurfaceOpenSheetSidesAndSteiner(t *testing.T) {
	// A spherical cap (a bowl with its pole) of radius 1, up to the
	// latitude −0.4; 80 mm across its rim, so R = 40/cos 0.4 mm.
	src := patchSource("ellipsoid", 1, 1, 1, 0, 2*math.Pi, -math.Pi/2, -0.4)
	q := surfaceRequest(src, TreatmentShell, SideOutward, 2, 80)
	a := buildSurface(t, q)
	src.Patch.Reverse = true
	q.Source = src
	b := buildSurface(t, q)
	if !a.Validated || !b.Validated {
		t.Fatalf("bowls: %+v %+v", a.Checks, b.Checks)
	}
	if a.Source.Closed || a.Source.Poles != 1 || len(a.Source.Seams) != 1 {
		t.Fatalf("a bowl has one pole, a seam and an open edge: %+v", a.Source)
	}
	// The ellipsoid's chart normal points out of the sphere: outward grows
	// the bowl to R + 2, and reversed, inward to R − 2. The band over the
	// cap's solid angle Ω = 2π(1 − sin 0.4) holds Ω(r₁³ − r₀³)/3.
	R := 40 / math.Cos(0.4)
	band := func(r0, r1 float64) float64 { return 2 * math.Pi * (1 - math.Sin(0.4)) * (r1*r1*r1 - r0*r0*r0) / 3 }
	if !within1(a.Mesh.Volume, band(R, R+2), 0.003) || !within1(b.Mesh.Volume, band(R-2, R), 0.003) {
		t.Fatalf("volumes %v and %v, want %v and %v", a.Mesh.Volume, b.Mesh.Volume, band(R, R+2), band(R-2, R))
	}
	for _, s := range []*SurfaceSolid{a, b} {
		if !within1(s.Mesh.Volume, s.Volume.Expected, 0.003) || s.Volume.Formula != "steiner" {
			t.Fatalf("Steiner's formula by quadrature: %+v against %v", s.Volume, s.Mesh.Volume)
		}
	}
}

// An offset past the focal distance folds: the band is refused as
// curvature-limited rather than trimmed. A torus's hole has radius
// R − r; growing it outward by more than that folds there.
func TestSurfaceCurvatureLimitedOffset(t *testing.T) {
	// R = 3, r = 1 → R − r = 2 world = 20 mm at 80 mm.
	ok := buildSurface(t, surfaceRequest(torusSource(3, 1), TreatmentShell, SideOutward, 9, 80))
	if c := scheck(ok, "offset"); c == nil || c.Status != StatusPass {
		t.Fatalf("9 mm keeps inside the 20 mm bend: %+v", c)
	}
	bad := buildSurface(t, surfaceRequest(torusSource(3, 1), TreatmentShell, SideOutward, 21, 80))
	if c := scheck(bad, "offset"); bad.Validated || c == nil || c.Status != StatusFail || math.Abs(c.Value-20) > 0.5 {
		t.Fatalf("21 mm folds at the 20 mm bend: %+v", c)
	}
	if len(bad.Markers) == 0 {
		t.Fatal("the fold is marked")
	}
}

// A spindle torus passes through itself: the mesh check finds it.
func TestSurfaceSpindleTorusCrosses(t *testing.T) {
	s := buildSurface(t, surfaceRequest(torusSource(0.6, 1), TreatmentSolid, "", 0, 60))
	if c := scheck(s, "mesh"); s.Validated || c.Status != StatusFail || s.Mesh.SelfIntersections == 0 {
		t.Fatalf("a spindle torus is not a solid: %+v", c)
	}
}

// A horn torus's chart is singular at its center: refused by name.
func TestSurfaceHornTorusRefused(t *testing.T) {
	// As a shell it has no offset at the center: refused by the source.
	_, err := BuildSurfaceSolid(surfaceRequest(torusSource(1, 1), TreatmentShell, SideOutward, 2, 60), DefaultSurfaceLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "source" {
		t.Fatalf("a horn torus's singular chart is refused: %v", err)
	}
	// As a solid its chart pinches to a point: never validated.
	s := buildSurface(t, surfaceRequest(torusSource(1, 1), TreatmentSolid, "", 0, 60))
	if s.Validated || scheck(s, "chart").Status != StatusFail {
		t.Fatalf("a horn torus is not a solid: %+v", s.Checks)
	}
}

// A torus within rounding of a horn torus has an area element of rounding
// size at its center: singular, so its shell is refused by the source.
func TestSurfaceNumericallyHornTorusRefused(t *testing.T) {
	_, err := BuildSurfaceSolid(surfaceRequest(torusSource(1+1e-14, 1), TreatmentShell, SideOutward, 2, 60), DefaultSurfaceLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "source" {
		t.Fatalf("a numerically horn torus has no offset at its center: %v", err)
	}
}

// octahedron is a closed outward octahedron of radius r about c, or
// inward when inverted.
func octahedron(c vec3, r float64, inverted bool) *Mesh {
	m := &Mesh{}
	for _, p := range []vec3{{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}} {
		q := c.add(p.mul(r))
		m.V = append(m.V, q[0], q[1], q[2])
	}
	for _, f := range [][3]int32{{0, 2, 4}, {2, 1, 4}, {1, 3, 4}, {3, 0, 4}, {2, 0, 5}, {1, 2, 5}, {3, 1, 5}, {0, 3, 5}} {
		if inverted {
			f[1], f[2] = f[2], f[1]
		}
		m.T = append(m.T, f[0], f[1], f[2])
	}
	return m
}

func joined(ms ...*Mesh) *Mesh {
	out := &Mesh{}
	for _, m := range ms {
		base := int32(len(out.V) / 3)
		out.V = append(out.V, m.V...)
		for _, t := range m.T {
			out.T = append(out.T, t+base)
		}
	}
	return out
}

// A void is valid only nested inside the solid, and only as many as the
// treatment declares (a level set declares its own, −1).
func TestSurfaceVoidsDeclaredAndNested(t *testing.T) {
	hollow := joined(octahedron(vec3{}, 10, false), octahedron(vec3{}, 5, true))
	apart := joined(octahedron(vec3{}, 10, false), octahedron(vec3{30, 0, 0}, 5, true))
	for _, tc := range []struct {
		name  string
		m     *Mesh
		voids int
		ok    bool
	}{
		{"declared void", hollow, 1, true},
		{"undeclared void", hollow, 0, false},
		{"a level set's own void", hollow, -1, true},
		{"an inside-out piece outside the solid", apart, -1, false},
		{"an inside-out piece, declared", apart, 1, false},
	} {
		b := &surfaceBuild{q: surfaceRequest(sphereSource(1), TreatmentSolid, "", 0, 60), lim: DefaultSurfaceLimits, out: &SurfaceSolid{}, mesh: tc.m, voids: tc.voids}
		b.validate()
		if got := b.checks[0].Status == StatusPass; got != tc.ok {
			t.Errorf("%s: %+v", tc.name, b.checks[0])
		}
	}
}

// A torus whose hole nearly closes keeps a gap narrower than the
// printer's across it: measured on the mesh and named.
func TestSurfaceNarrowHoleGap(t *testing.T) {
	// R − r = 0.02 world; at 60 mm (scale 60/4.04) the hole is 2(R − r)·scale ≈ 0.59 mm across.
	s := buildSurface(t, surfaceRequest(torusSource(1.02, 1), TreatmentSolid, "", 0, 60))
	c := scheck(s, "gap")
	if s.Validated || c == nil || c.Status != StatusFail || c.Value < 0.55 || c.Value > 0.7 {
		t.Fatalf("the hole is narrower than the gap: %+v", c)
	}
	if wide := buildSurface(t, surfaceRequest(torusSource(1.6, 1), TreatmentSolid, "", 0, 60)); scheck(wide, "gap").Status != StatusPass {
		t.Fatalf("a wide hole passes: %+v", scheck(wide, "gap"))
	}
}

// A member of the helicoid–catenoid family near the catenoid winds past
// its seam: the lap above is the lap below raised by 2πs·cos θ. Over
// v ∈ [−a, a] the laps' rims face each other 2πs·cos θ − 2s·sin θ·a apart
// (world), and cross beyond. The rims' gap is measured along the edge
// walls' normals.
func TestSurfaceLapsSelfContact(t *testing.T) {
	laps := func(a float64) SurfaceSolidRequest {
		return surfaceRequest(patchSource("helicoid-catenoid", 1, 1.35, 0, -math.Pi-0.6, math.Pi+0.6, -a, a), TreatmentShell, SideSymmetric, 2, 80)
	}
	gapAt := func(a float64) float64 {
		D := 2 * math.Pi * math.Cos(1.35)
		zExtent := 2*math.Cos(1.35)*(math.Pi+0.6) + 2*math.Sin(1.35)*a
		return (D - 2*math.Sin(1.35)*a) * 80 / zExtent
	}
	far := buildSurface(t, laps(0.5))
	if !far.Validated || far.Gap.Found {
		t.Fatalf("laps %.3g mm apart: %+v", gapAt(0.5), far.Checks)
	}
	// The rims' corners, tilted with the normal, come closer than the
	// mid-surfaces' rims; only the rim fans see them. As a widens the
	// measured gap closes steadily, then the laps cross.
	last := math.Inf(1)
	for _, a := range []float64{0.62, 0.63, 0.64, 0.65} {
		s := buildSurface(t, laps(a))
		c := scheck(s, "gap")
		if !s.Gap.Found || c.Value >= last || c.Value > gapAt(a) || scheck(s, "mesh").Status != StatusPass {
			t.Fatalf("a = %v: gap %+v after %v", a, c, last)
		}
		if (c.Status == StatusPass) != (c.Value-2*s.Source.ChordError >= 1) {
			t.Fatalf("a = %v: the gap passes exactly when it is at least 1 mm: %+v", a, c)
		}
		last = c.Value
	}
	if last > 0.5 {
		t.Fatalf("at a = 0.65 the laps are nearly touching: %v", last)
	}
	through := buildSurface(t, laps(0.7))
	if c := scheck(through, "mesh"); through.Validated || c.Status != StatusFail {
		t.Fatalf("laps through each other: %+v", c)
	}
}

// The catenoid's u is periodic: the seam welds and the band is one
// closed piece with two rims.
func TestSurfaceCatenoidSeam(t *testing.T) {
	s := buildSurface(t, surfaceRequest(patchSource("helicoid-catenoid", 1, math.Pi/2, 0, -math.Pi, math.Pi, -1.2, 1.2), TreatmentShell, SideSymmetric, 2, 80))
	if !s.Validated || len(s.Source.Seams) != 1 || s.Mesh.Components != 1 || s.Source.Closed {
		t.Fatalf("catenoid: %+v %+v", s.Source, s.Checks)
	}
	if c := scheck(s, "seam"); c == nil || c.Status != StatusPass || c.Value > 1e-9 {
		t.Fatalf("the seam's ends agree: %+v", c)
	}
}

// A regular closed implicit surface is filled: the double torus has
// genus two; two drops far apart are two balls of known volume.
func TestSurfaceImplicitSolids(t *testing.T) {
	nativeOnly(t)
	// The notebook's double torus on its most cells: the mesher's grid,
	// not the tolerance, sets the accuracy, about 0.12 mm at 100 mm.
	dt := surfaceRequest(implicitSource("((x^2 + y^2)^2 - x^2 + y^2)^2 + z^2", 0.02, engine3.Box{XMin: -1.3, XMax: 1.3, YMin: -0.7, YMax: 0.7, ZMin: -0.15, ZMax: 0.15}, 128), TreatmentSolid, "", 0, 100)
	dt.Tolerance = 0.15
	s := buildSurface(t, dt)
	if !s.Validated || len(s.Source.Components) != 1 || s.Source.Components[0].Genus != 2 || s.Source.ChordError > 0.15 {
		t.Fatalf("double torus: %+v %+v", s.Source, s.Checks)
	}
	dt.Tolerance = 0.05
	if s := buildSurface(t, dt); s.Validated || scheck(s, "accuracy").Status != StatusFail {
		t.Fatalf("the mesher's grid cannot reach 0.05 mm: %+v", scheck(s, "accuracy"))
	}
	// Spheres of radius 1 about (±2, 0, 0): x extent 6 → 60 mm, r = 10 mm.
	drops := implicitSource("", 1, engine3.Box{XMin: -3.4, XMax: 3.4, YMin: -1.4, YMax: 1.4, ZMin: -1.4, ZMax: 1.4}, 96)
	drops.Implicit.F = "((x - 2)^2 + y^2 + z^2 - 1) * ((x + 2)^2 + y^2 + z^2 - 1)"
	drops.Implicit.Level = 0
	// The product is positive outside both and between them? It is
	// negative inside exactly one ball and positive elsewhere.
	d := buildSurface(t, surfaceRequest(drops, TreatmentSolid, "", 0, 60))
	if !d.Validated || d.Mesh.Components != 2 || !within1(d.Mesh.Volume, 2*4*math.Pi*1000/3, 0.01) {
		t.Fatalf("two balls: %v components, volume %v; %+v", d.Mesh.Components, d.Mesh.Volume, d.Checks)
	}
	if d.Gap.Found {
		t.Fatalf("the balls are 20 mm apart: %v", d.Gap.Min)
	}
	// Balls 2(a − 1) apart: at a = 1.03, 60 mm across, 0.887 mm.
	drops.Implicit.F = "((x - a)^2 + y^2 + z^2 - 1) * ((x + a)^2 + y^2 + z^2 - 1)"
	drops.Implicit.A, drops.Implicit.Cells = 1.03, 96
	drops.Implicit.Box = engine3.Box{XMin: -2.2, XMax: 2.2, YMin: -1.1, YMax: 1.1, ZMin: -1.1, ZMax: 1.1}
	n := buildSurface(t, surfaceRequest(drops, TreatmentSolid, "", 0, 60))
	want := 0.06 * 60 / 4.06
	if c := scheck(n, "gap"); n.Validated || c.Status != StatusFail || math.Abs(c.Value-want) > 0.1 {
		t.Fatalf("balls %.3g mm apart: %+v", want, c)
	}
}

// The solid is the side of the level away from the box, whichever that
// is, and a level set's nested pieces bound its sealed voids: a ball
// where F > c, and a hollow ball between two spheres.
func TestSurfaceImplicitSidesAndVoids(t *testing.T) {
	box := engine3.Box{XMin: -2.5, XMax: 2.5, YMin: -2.5, YMax: 2.5, ZMin: -2.5, ZMax: 2.5}
	solid := func(src SurfaceSource, size float64) *SurfaceSolid {
		q := surfaceRequest(src, TreatmentSolid, "", 0, size)
		q.Tolerance = 0.15
		return buildSurface(t, q)
	}
	// 4 − r² > 3 inside the unit ball: 60 mm across, so r = 30 mm.
	above := solid(implicitSource("4 - (x^2 + y^2 + z^2)", 3, box, 64), 60)
	if !above.Validated || above.Source.Inside != "above" || !within1(above.Mesh.Volume, 4*math.Pi*27000/3, 0.01) {
		t.Fatalf("a ball above its level: inside %q, volume %v; %+v", above.Source.Inside, above.Mesh.Volume, above.Checks)
	}
	// (r² − 1)(r² − 4) < 0 between radii 1 and 2: 80 mm across, so the
	// wall runs from 20 to 40 mm.
	hollow := solid(implicitSource("(x^2 + y^2 + z^2 - 1)*(x^2 + y^2 + z^2 - 4)", 0, box, 64), 80)
	want := 4 * math.Pi * (64000 - 8000) / 3
	if !hollow.Validated || hollow.Voids != 1 || !within1(hollow.Mesh.Volume, want, 0.01) {
		t.Fatalf("a hollow ball: %d voids, volume %v of %v; %+v", hollow.Voids, hollow.Mesh.Volume, want, hollow.Checks)
	}
}

// A field with a pole meets the mesher's jump test: the level set is not
// settled, so the solid is unresolved, never validated, whatever the mesh
// beside the jump looks like.
func TestSurfaceImplicitPoleUnresolved(t *testing.T) {
	q := surfaceRequest(implicitSource("x^2 + y^2 + z^2 + 0.5*(x - 0.05)/((x - 0.05)^2 + y^2 + z^2)", 1, engine3.Box{XMin: -1.5, XMax: 1.5, YMin: -1.5, YMax: 1.5, ZMin: -1.5, ZMax: 1.5}, 32), TreatmentSolid, "", 0, 60)
	q.Tolerance = 0.5
	s := buildSurface(t, q)
	c := scheck(s, "level")
	if s.Source.Discontinuities == 0 || s.Validated || c.Status != StatusUnresolved {
		t.Fatalf("a pole: %d discontinuities, %+v", s.Source.Discontinuities, c)
	}
}

// A level set that is not a regular closed surface is not printed as a
// solid: the Klein bottle crosses itself, the gyroid leaves the box, and
// a level the mesher reads as crossing a pole (#504) is unresolved.
func TestSurfaceImplicitRefusals(t *testing.T) {
	klein := implicitSource("(x^2 + y^2 + z^2 + 2*x - 1)*((x^2 + y^2 + z^2 - 2*x - 1)^2 - 8*z^2) + 16*y*z*(x^2 + y^2 + z^2 - 2*x - 1)", 0, engine3.Box{XMin: -3.2, XMax: 3.2, YMin: -3.2, YMax: 3.2, ZMin: -3.2, ZMax: 3.2}, 64)
	k := buildSurface(t, surfaceRequest(klein, TreatmentSolid, "", 0, 80))
	if c := scheck(k, "level"); k.Validated || c.Status != StatusFail {
		t.Fatalf("the Klein bottle: %+v", c)
	}
	gyroid := implicitSource("sin(x)*cos(y) + sin(y)*cos(z) + sin(z)*cos(x)", 0, engine3.Box{XMin: -3, XMax: 3, YMin: -3, YMax: 3, ZMin: -3, ZMax: 3}, 48)
	g := buildSurface(t, surfaceRequest(gyroid, TreatmentSolid, "", 0, 80))
	if c := scheck(g, "level"); g.Validated || c.Status != StatusFail || g.Mesh.Closed {
		t.Fatalf("the box-cut gyroid: %+v", c)
	}
	// #504's repro: Two drops meeting at the level 1.25 on 56 cells.
	drops := implicitSource("((x - a)^2 + y^2 + z^2) * ((x + a)^2 + y^2 + z^2)", 1.25, engine3.Box{XMin: -1.6, XMax: 1.6, YMin: -0.8, YMax: 0.8, ZMin: -0.8, ZMax: 0.8}, 56)
	drops.Implicit.A = 1
	r504 := buildSurface(t, surfaceRequest(drops, TreatmentSolid, "", 0, 60))
	if c := scheck(r504, "level"); r504.Source.Discontinuities > 0 && (r504.Validated || c.Status != StatusUnresolved) {
		t.Fatalf("a level read as crossing a pole is unresolved, never passed: %+v", c)
	}
	// A shell of a level set has no exact offset: refused by field.
	_, err := BuildSurfaceSolid(surfaceRequest(gyroid, TreatmentShell, SideSymmetric, 2, 80), DefaultSurfaceLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "treatment" {
		t.Fatalf("an implicit shell is refused: %v", err)
	}
}

func TestSurfaceRefusalsByField(t *testing.T) {
	base := surfaceRequest(torusSource(3, 1), TreatmentShell, SideOutward, 2, 80)
	for _, tc := range []struct {
		field string
		edit  func(*SurfaceSolidRequest)
	}{
		{"size", func(q *SurfaceSolidRequest) { q.Size = 5 }},
		{"thickness", func(q *SurfaceSolidRequest) { q.Thickness = 0 }},
		{"thickness", func(q *SurfaceSolidRequest) { q.Thickness = 45 }},
		{"tolerance", func(q *SurfaceSolidRequest) { q.Tolerance = 0.0001 }},
		{"side", func(q *SurfaceSolidRequest) { q.Side = "up" }},
		{"treatment", func(q *SurfaceSolidRequest) { q.Treatment = "lattice" }},
		{"source.kind", func(q *SurfaceSolidRequest) { q.Source.Kind = "mesh" }},
		{"source.patch.a", func(q *SurfaceSolidRequest) { q.Source.Patch.A = -1 }},
		{"source.patch", func(q *SurfaceSolidRequest) { q.Source.Patch = nil }},
		{"profile.wall", func(q *SurfaceSolidRequest) { q.Profile.Wall = -1 }},
	} {
		q := base
		p := *base.Source.Patch
		q.Source.Patch = &p
		tc.edit(&q)
		_, err := BuildSurfaceSolid(q, DefaultSurfaceLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != tc.field {
			t.Errorf("want a refusal under %s, got %v", tc.field, err)
		}
	}
	q := surfaceRequest(implicitSource("x^2 + y^2 + z^2", 1, engine3.Box{XMin: -2, XMax: 2, YMin: -2, YMax: 2, ZMin: -2, ZMax: 2}, 2), TreatmentSolid, "", 0, 50)
	var fe *FieldError
	if _, err := BuildSurfaceSolid(q, DefaultSurfaceLimits); !errors.As(err, &fe) || fe.Field != "source.implicit.cells" {
		t.Fatalf("the mesher's own refusal names its field: %v", err)
	}
}

// Work is bounded before it is done: a tolerance that needs more samples
// than the ceiling is refused, and a mesh check that would exceed its
// pair tests is unresolved, never valid.
func TestSurfaceCeilings(t *testing.T) {
	q := surfaceRequest(torusSource(3, 1), TreatmentShell, SideOutward, 2, 300)
	q.Tolerance = 0.002
	lim := DefaultSurfaceLimits
	lim.Samples = 20_000
	if _, err := BuildSurfaceSolid(q, lim); !errors.Is(err, ErrLimit) {
		t.Fatalf("too many samples: %v", err)
	}
	lim = DefaultSurfaceLimits
	lim.PairTests = 100
	s, err := BuildSurfaceSolid(surfaceRequest(torusSource(3, 1), TreatmentSolid, "", 0, 60), lim)
	if err != nil {
		t.Fatal(err)
	}
	if c := scheck(s, "mesh"); s.Validated || c.Status != StatusUnresolved {
		t.Fatalf("a stopped check is unresolved: %+v", c)
	}
	lim = DefaultSurfaceLimits
	lim.RayTests = 100
	s, err = BuildSurfaceSolid(surfaceRequest(torusSource(3, 1), TreatmentSolid, "", 0, 60), lim)
	if err != nil {
		t.Fatal(err)
	}
	if c := scheck(s, "wall"); s.Validated || c.Status != StatusUnresolved {
		t.Fatalf("stopped rays are unresolved: %+v", c)
	}
}

// The report's lists are arrays even when empty, as the page reads them.
func TestSurfaceReportListsAreArrays(t *testing.T) {
	s := buildSurface(t, surfaceRequest(torusSource(3, 1), TreatmentSolid, "", 0, 60))
	text, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(text, []byte(":null")) {
		t.Fatalf("a list is null: %s", text)
	}
}

// The package reads back as the solid, and its settings rebuild the same
// bytes.
func TestSurfacePackageReadsBackAndReproduces(t *testing.T) {
	q := surfaceRequest(torusSource(3, 1), TreatmentShell, SideSymmetric, 2, 80)
	s := buildSurface(t, q)
	m, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.T) != len(s.Solid.T) || info.Unit != "millimeter" {
		t.Fatalf("readback %d triangles, unit %q", len(m.T)/3, info.Unit)
	}
	again, err := ParseSurfaceSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	s2 := buildSurface(t, again)
	if !bytes.Equal(s.Package, s2.Package) {
		t.Fatal("the settings rebuild the same bytes")
	}
}

// Representative surface prints for the pinned fingerprints: a filled
// sphere, a sealed toroidal shell, a slab, and the monkey saddle turned
// onto a disk. None goes through math.Exp or math.Pow, whose amd64 paths
// depend on FMA; the helicoid-catenoid family's catalog prints are pinned
// in WebAssembly by scripts/test-wasm.mjs.
func surfaceFingerprintRequests() []SurfaceSolidRequest {
	monkey := surfaceRequest(patchSource("monkey", 0.5, 0, 0, -1, 1, -1, 1), TreatmentShell, SideSymmetric, 2.4, 100)
	monkey.Orientation = OrientAuto
	monkey.Base = &SurfaceBase{Kind: BaseDisk, Thickness: 2.4, Sink: 1.5, Margin: 4}
	return []SurfaceSolidRequest{
		surfaceRequest(sphereSource(1), TreatmentSolid, "", 0, 60),
		surfaceRequest(torusSource(3, 1), TreatmentShell, SideOutward, 2, 80),
		surfaceRequest(patchSource("paraboloid", 0, 0, 0, -1, 1, -0.5, 0.5), TreatmentShell, SideSymmetric, 2.5, 60),
		monkey,
	}
}

// The packages' bits on each architecture. WebAssembly, as the browser
// runs it, matches amd64; arm64 fuses multiply-adds. A change that moves
// any of them changes saved files.
var surfaceGolden = map[string][]string{
	"amd64": {"9c3549a5428bf39d", "b97648132dde3d98", "2b64d9432c46f780", "9cf81c2fb93f9638"},
	"wasm":  {"9c3549a5428bf39d", "b97648132dde3d98", "2b64d9432c46f780", "9cf81c2fb93f9638"},
	"arm64": {"72d1f8f0ffeea97a", "85bc85727ef0179f", "2b64d9432c46f780", "090e1075c8272df6"},
}

func TestSurfacePackageFingerprints(t *testing.T) {
	var got []string
	for _, q := range surfaceFingerprintRequests() {
		got = append(got, fmt.Sprintf("%x", sha256.Sum256(buildSurface(t, q).Package))[:16])
	}
	want, ok := surfaceGolden[runtime.GOARCH]
	if !ok {
		t.Skipf("no fingerprints recorded for %s: %q", runtime.GOARCH, got)
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("%s fingerprints %q, recorded %q", runtime.GOARCH, got, want)
	}
}
