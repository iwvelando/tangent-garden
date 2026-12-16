package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"math/cmplx"
	"strings"
	"testing"

	"tangentgarden/engine"
)

// openLace is a raised openwork disk of the star lace, 120 mm across with
// 2 mm lines, under the given rim policy.
func openLace(rim string) LaceSolidRequest {
	q := solidRequest(starLace(5, 1000), 120, 2, Raised, rim)
	q.Design.Floor = 0
	if rim == RimCrop {
		q.Clip = 0.7
	}
	return q
}

func buildEye(t *testing.T, q LaceSolidRequest) *LaceSolid {
	t.Helper()
	s, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if s.Eye == nil {
		t.Fatal("no eye report")
	}
	return s
}

// along is the greatest projection of the mesh's vertices on a direction
// in the plane.
func along(m *Mesh, u complex128) float64 {
	best := math.Inf(-1)
	for i := 0; i < len(m.V); i += 3 {
		best = math.Max(best, m.V[i]*real(u)+m.V[i+1]*imag(u))
	}
	return best
}

// A tab grows above a clean rim: a round opening goes through it, with at
// least the material asked for all around, joined to the rim along its
// root, and the piece stays one valid body that adds only the tab to its
// footprint.
func TestEyeTabGrowsAboveTheRim(t *testing.T) {
	plain := openLace(RimClean)
	base, err := BuildLaceSolid(plain, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	q := plain
	q.Eye = &Eye{Style: EyeTab, Opening: 4, Material: 2.5}
	s := buildEye(t, q)
	required(t, s)
	e := s.Eye
	up := complex(0, 1)
	if cmplx.Abs(pt(e.Up)-up) > 1e-12 {
		t.Fatalf("up %v, want the drawing's +y", e.Up)
	}
	c := pt(e.Center)
	// The opening sits above the rim it grew from, the material asked for
	// between them.
	rimTop := along(base.Solid, up)
	if got := imag(c) - 2; math.Abs(got-(rimTop+2.5)) > 2*s.Grid {
		t.Errorf("opening's bottom at %.3f, want the rim's top %.3f plus 2.5 mm", got, rimTop)
	}
	if !e.Through || math.Abs(e.Hole-math.Pi*4) > 0.03*math.Pi*4 {
		t.Errorf("opening through %v, area %.3f mm², want π·2²", e.Through, e.Hole)
	}
	if e.Least < 2.5-s.Grid || e.Least > 2.5+s.Grid {
		t.Errorf("least material %.3f mm around the opening, want 2.5", e.Least)
	}
	for i, r := range e.Roots {
		if !(r >= 2.5-s.Grid) {
			t.Errorf("root %d holds %.3f mm, want at least the material", i, r)
		}
	}
	// By default the tab tapers to a rounded point, filleted three
	// quarters of the material into the frame, where it is wider than the
	// wall and narrower than the eye.
	if e.Fillet != 1.875 || e.Root != 3.75 || !(e.Joint > 2*e.Fillet) || !(e.Joint < 9) || !(e.Closed > 0) {
		t.Errorf("fillet %g, root %g, joint %.3f, filleted %.3f mm²", e.Fillet, e.Root, e.Joint, e.Closed)
	}
	if e.Filled != 0 {
		t.Errorf("a tab above a frame filled %.3f mm² of lace", e.Filled)
	}
	// The footprint grows above, by the eye, and nowhere else.
	top := along(s.Solid, up)
	if math.Abs(top-(imag(c)+4.5)) > s.Grid || math.Abs(e.Added-(top-rimTop)) > s.Grid {
		t.Errorf("top %.3f, eye's %.3f, added %.3f", top, imag(c)+4.5, e.Added)
	}
	for _, d := range []complex128{1, -1, -up} {
		if a, b := along(s.Solid, d), along(base.Solid, d); math.Abs(a-b) > 1e-9 {
			t.Errorf("extent toward %v moved from %.6f to %.6f", d, b, a)
		}
	}
	if s.Mesh.Max[2] != base.Mesh.Max[2] || s.Mesh.Min[2] != 0 {
		t.Errorf("heights %v–%v, want the lines' %v from the bed", s.Mesh.Min[2], s.Mesh.Max[2], base.Mesh.Max[2])
	}
	for _, id := range []string{"eye-opening", "eye-material", "eye-joint"} {
		if c := laceCheck(t, s, id); !c.Required || c.Status != StatusPass {
			t.Errorf("%s: %+v", id, c)
		}
	}
	// A symmetric lace hangs as turned.
	if c := laceCheck(t, s, "eye-tilt"); c.Status != StatusPass || math.Abs(e.Tilt) > 0.05 {
		t.Errorf("tilt %.4f°: %+v", e.Tilt, c)
	}
}

// The turn moves the eye to the wall's top, whichever way the art is
// turned, and face down the report keeps the art's coordinates while the
// file is turned over.
func TestEyeFollowsTheTurn(t *testing.T) {
	q := openLace(RimClean)
	q.Eye = &Eye{Style: EyeTab, Opening: 4, Turn: 90}
	s := buildEye(t, q)
	required(t, s)
	// Turned 90° counterclockwise on the wall, the wall's up is the art's
	// +x.
	if c := pt(s.Eye.Center); !(real(c) > 40) || math.Abs(imag(c)) > 0.05 {
		t.Errorf("eye at %v, want on +x", c)
	}
	q.Design.FaceDown = true
	down := buildEye(t, q)
	required(t, down)
	if cmplx.Abs(pt(down.Eye.Center)-pt(s.Eye.Center)) > 1e-9 {
		t.Errorf("face down moved the reported eye from %v to %v", s.Eye.Center, down.Eye.Center)
	}
	if math.Abs(down.Eye.Tilt-s.Eye.Tilt) > 1e-6 {
		t.Errorf("face down tilt %.6f, face up %.6f", down.Eye.Tilt, s.Eye.Tilt)
	}
}

// A hole in the rim widens the frame to hold it and adds nothing above:
// on a clean rim the frame grows outward and the lace keeps its cut; on a
// crop the lace is drawn smaller inside it.
func TestEyeInTheRim(t *testing.T) {
	nativeOnly(t)
	for _, rim := range []string{RimClean, RimCrop} {
		t.Run(rim, func(t *testing.T) {
			plain := openLace(rim)
			base, err := BuildLaceSolid(plain, DefaultLimits)
			if err != nil {
				t.Fatal(err)
			}
			q := plain
			q.Eye = &Eye{Style: EyeRim, Opening: 3}
			s := buildEye(t, q)
			required(t, s)
			e := s.Eye
			wall := WallNeed(q.Profile)
			if e.Material != wall || e.Band != 3+2*wall || e.Frame != 2 {
				t.Fatalf("material %g band %g frame %g", e.Material, e.Band, e.Frame)
			}
			if !e.Through || e.Least < wall-s.Grid {
				t.Errorf("through %v, least %.3f", e.Through, e.Least)
			}
			r := cmplx.Abs(pt(e.Center))
			if rim == RimClean {
				if s.Clip != base.Clip {
					t.Errorf("clip %g moved from %g", s.Clip, base.Clip)
				}
				inner := base.Clip * base.Scale
				if math.Abs(r-(inner+e.Band/2)) > 1e-9 {
					t.Errorf("opening at radius %.4f, want the frame's middle %.4f", r, inner+e.Band/2)
				}
				if got := along(s.Solid, 1); math.Abs(got-(inner+e.Band)) > s.Grid {
					t.Errorf("outside at %.3f, want %.3f", got, inner+e.Band)
				}
			} else {
				if want := 1 - (60-e.Band)/(60-2); math.Abs(e.Shrink-want) > 1e-12 {
					t.Errorf("shrink %g, want %g", e.Shrink, want)
				}
				if want := (60 - e.Band) / 0.7; math.Abs(s.Scale-want) > 1e-9 {
					t.Errorf("crop scale %.4f, want %.4f", s.Scale, want)
				}
				if math.Abs(r-(60-e.Band/2)) > 1e-9 {
					t.Errorf("opening at radius %.4f", r)
				}
				if got := along(s.Solid, 1); math.Abs(got-60) > s.Grid {
					t.Errorf("crop's outside at %.3f, want the plaque's 60", got)
				}
			}
			if e.Added != 0 || e.Root != 0 {
				t.Errorf("a hole in the rim added %.3f mm, root %g", e.Added, e.Root)
			}
		})
	}
}

// The eye sits on the line through the center of mass, so a lace moved
// off center still hangs as turned; placed through the disk's center it
// would hang visibly askew.
func TestEyeHangsAboveTheCenterOfMass(t *testing.T) {
	q := openLace(RimMotif)
	q.Lace.Isometry = &engine.LaceIsometry{Offset: 0.35, Direction: 0.4}
	q.Eye = &Eye{Style: EyeTab, Opening: 4}
	s := buildEye(t, q)
	required(t, s)
	e := s.Eye
	g, c := pt(e.Mass), pt(e.Center)
	if !(math.Abs(real(g)) > 0.5) {
		t.Fatalf("center of mass %v is not off the axis: the test shows nothing", g)
	}
	if math.Abs(real(c)-real(g)) > 0.05 {
		t.Errorf("eye at x %.3f, center of mass at %.3f", real(c), real(g))
	}
	radial := math.Atan2(math.Abs(real(g)), imag(c)-imag(g)) * 180 / math.Pi
	if radial < 1 {
		t.Fatalf("through the center it would tilt only %.2f°: the test shows nothing", radial)
	}
	if math.Abs(e.Tilt) > 0.1 || laceCheck(t, s, "eye-tilt").Status != StatusPass {
		t.Errorf("hangs %.3f° off the turn", e.Tilt)
	}
	if math.Abs(e.Drop-cmplx.Abs(pt(e.Pivot)-g)) > 1e-6*e.Drop || !(e.Drop > 0) {
		t.Errorf("drop %.3f", e.Drop)
	}
}

// Whole tiles have no frame: the tab grows from the outermost lace in its
// width, half a line into it, and reports what of the lace's openings it
// covers. Another motif moves it to that motif's edge.
func TestEyeOnWholeTilesFollowsTheMotif(t *testing.T) {
	nativeOnly(t)
	var rims []float64
	for _, lines := range []string{LinesMotif, LinesSides} {
		q := openLace(RimMotif)
		q.Lines = lines
		base, err := BuildLaceSolid(q, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		q.Eye = &Eye{Style: EyeTab, Opening: 4}
		s := buildEye(t, q)
		required(t, s)
		e := s.Eye
		top := along(base.Solid, complex(0, 1))
		if math.Abs(e.Rim-top) > 2*s.Grid && e.Rim > top {
			t.Errorf("%s: rim at %.3f, above the lace's top %.3f", lines, e.Rim, top)
		}
		if !e.Through || !(e.Joint >= WallNeed(q.Profile)) || !(e.Filled >= 0) || !(e.Closed >= 0) {
			t.Errorf("%s: through %v joint %.3f filled %.3f", lines, e.Through, e.Joint, e.Filled)
		}
		rims = append(rims, e.Rim)
	}
	if math.Abs(rims[0]-rims[1]) < 0.1 {
		t.Errorf("both motifs put the rim at %.3f", rims[0])
	}
	// Turned half a sector, the eye settles in a notch between tiles: it
	// adds only what reaches above the piece's top.
	q := openLace(RimMotif)
	q.Lace.StarPoint = 0.2
	base, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	q.Eye = &Eye{Style: EyeTab, Opening: 4, Turn: 180.0 / 7}
	s := buildEye(t, q)
	e := s.Eye
	if !(e.Rim < e.Top-1) {
		t.Fatalf("rim %.3f, top %.3f: not a notch, the test shows nothing", e.Rim, e.Top)
	}
	up := pt(e.Up)
	if want := along(s.Solid, up) - along(base.Solid, up); math.Abs(e.Added-want) > 2*s.Grid {
		t.Errorf("added %.3f, the solid grew %.3f", e.Added, want)
	}
}

// The joint is measured on the lace that survives, never assumed: a tab
// on a line thinner than the wall, or on a point, fails its check and
// never validates.
func TestEyeJointMustHoldTheWall(t *testing.T) {
	nativeOnly(t)
	// The snowflake ornament's own 2 mm arm holds its default bail: the
	// neck is the arm, exactly the wall, read within its two sides'
	// sampling.
	flake := openLace(RimMotif)
	flake.Lace.StarPoint = 0.2
	flake.Eye = &Eye{Style: EyeTab, Opening: 4}
	required(t, buildEye(t, flake))

	// The snowflake drawn with 1 mm lines, which its profile allows: the
	// eye's own material holds, but its neck onto the top arm is thinner
	// than the 2 mm wall.
	q := openLace(RimMotif)
	q.Lace.StarPoint = 0.2
	q.Design.Line, q.Profile.Strut = 1, 1
	q.Eye = &Eye{Style: EyeTab, Opening: 4}
	s := buildEye(t, q)
	if c := laceCheck(t, s, "eye-joint"); c.Status != StatusFail || s.Validated {
		t.Errorf("a 1 mm arm: %+v, validated %v", c, s.Validated)
	}
	if c := laceCheck(t, s, "eye-material"); c.Status != StatusPass {
		t.Errorf("the eye's own material: %+v", c)
	}

	// A line 0.6 mm wide under the tab: the neck reads its width, not the
	// fillets beside the tab.
	g := syntheticGrid(40, 0.1, func(x complex128) float64 {
		return math.Max(math.Abs(real(x))-0.3, math.Max(imag(x)-5, -15-imag(x)))
	})
	shape := eyeShape{up: complex(0, 1), opening: 4, material: 2, root: 3, overlap: 1, fillet: 1.5}
	p, err := placeEye(g, shape, 0)
	if err != nil {
		t.Fatal(err)
	}
	ro := complex(shape.outer(), shape.outer())
	g.cutEye(tabField(shape, p), p.center, shape.opening, p.root[0]-ro, p.center+ro, shape.fillet, nil)
	if joint, _ := g.neck(shape, p, 0); !(joint < 1) {
		t.Errorf("a 0.6 mm line joined across %.3f mm", joint)
	}

	// A wedge whose apex is the only material in the strip: half a line
	// below its point, it is far narrower than any wall.
	g = syntheticGrid(40, 0.1, func(x complex128) float64 {
		// A 10° wedge pointing up to y = 5.
		y := imag(x)
		half := (5 - y) * math.Tan(5*math.Pi/180)
		return math.Max(math.Abs(real(x))-half, math.Max(y-5, -15-y))
	})
	if p, err = placeEye(g, shape, 0); err != nil {
		t.Fatal(err)
	}
	g.cutEye(tabField(shape, p), p.center, shape.opening, p.root[0]-ro, p.center+ro, shape.fillet, nil)
	if joint, _ := g.neck(shape, p, 0); !(joint < 1) {
		t.Errorf("a wedge's point joined across %.3f mm", joint)
	}

	// A root wider than its rounded corners has a flat foot, which spans
	// the line or the point it sits on at the root line: the joint is the
	// lace under it, never the foot's own width.
	// The levels reach as far below the root line as the fillets do: a
	// 1.7 mm line reads 1.7, not the wall, even under a wider knob. Thin
	// lace that runs out past one side only, an L's branch, is no band.
	wide := shape
	wide.root = 6
	line := func(w float64) func(complex128) float64 {
		return func(x complex128) float64 {
			return math.Max(math.Abs(real(x))-w/2, math.Max(imag(x)-5, -15-imag(x)))
		}
	}
	for _, c := range []struct {
		name string
		f    func(complex128) float64
		most float64
	}{
		{"a 0.6 mm line", line(0.6), 1},
		{"a 1.7 mm line", line(1.7), 1.8},
		{"a knob on a 1.7 mm line", func(x complex128) float64 {
			return math.Min(line(1.7)(x), math.Max(math.Abs(real(x))-1.5, math.Max(imag(x)-5, 2.9-imag(x))))
		}, 1.8},
		{"a wedge's point", func(x complex128) float64 {
			y := imag(x)
			half := (5 - y) * math.Tan(5*math.Pi/180)
			return math.Max(math.Abs(real(x))-half, math.Max(y-5, -15-y))
		}, 1},
		{"an L of 0.6 mm lines", func(x complex128) float64 {
			branch := math.Max(math.Abs(imag(x)-4)-0.3, math.Max(real(x)-0.3, -20-real(x)))
			return math.Min(line(0.6)(x), branch)
		}, 1},
	} {
		g = syntheticGrid(40, 0.1, c.f)
		if p, err = placeEye(g, wide, 0); err != nil {
			t.Fatal(err)
		}
		g.cutEye(tabField(wide, p), p.center, wide.opening, p.root[0]-ro, p.center+ro, wide.fillet, nil)
		if joint, _ := g.neck(wide, p, 0); !(joint < c.most) {
			t.Errorf("%s under a 6 mm root joined across %.3f mm", c.name, joint)
		}
	}
	// A band 2 mm deep running past the eye's width carries the tab
	// whatever its root: the levels stop at the band rather than reading
	// the opening below it.
	for _, root := range []float64{3, 6} {
		band := shape
		band.root = root
		g = syntheticGrid(40, 0.1, func(x complex128) float64 {
			return math.Max(math.Abs(imag(x)-4)-1, math.Abs(real(x))-20)
		})
		if p, err = placeEye(g, band, 0); err != nil {
			t.Fatal(err)
		}
		g.cutEye(tabField(band, p), p.center, band.opening, p.root[0]-ro, p.center+ro, band.fillet, nil)
		if joint, _ := g.neck(band, p, 0); !(joint >= 2) {
			t.Errorf("a band under a %g mm root joined across %.3f mm", root, joint)
		}
	}
	q.Eye.Root = 6
	s = buildEye(t, q)
	if c := laceCheck(t, s, "eye-joint"); c.Status != StatusFail || s.Validated {
		t.Errorf("a 1 mm arm under a 6 mm root: %+v, validated %v", c, s.Validated)
	}
	// The same root on the 2 mm arm, and wide roots on a clean rim's
	// curved frame, still hold.
	flake.Eye.Root = 6
	required(t, buildEye(t, flake))
	for _, root := range []float64{6, 20} {
		q := openLace(RimClean)
		q.Eye = &Eye{Style: EyeTab, Opening: 4, Root: root}
		required(t, buildEye(t, q))
	}

	// Lace beside a narrow root, within the eye's width, sets the footing:
	// the eye's disk never lands on it.
	g = syntheticGrid(40, 0.1, func(x complex128) float64 {
		return math.Min(cmplx.Abs(x-complex(0, -2))-2, cmplx.Abs(x-complex(3, 0))-2)
	})
	narrow := eyeShape{up: complex(0, 1), opening: 4, material: 2, root: 2, overlap: 1}
	if p, err := placeEye(g, narrow, 0); err != nil || math.Abs(p.rim-2) > 0.05 {
		t.Errorf("a lobe beside the root: rim %.3f, %v", p.rim, err)
	}

	// Nothing in the strip: no rim to grow from.
	g = syntheticGrid(40, 0.1, func(x complex128) float64 { return cmplx.Abs(x-complex(-15, 0)) - 3 })
	if _, err := placeEye(g, shape, 0); err == nil || !strings.Contains(err.Error(), "rim") {
		t.Errorf("an empty strip: %v", err)
	}
}

// Material asked below the minimum wall fails its check, sampled within
// a quarter step: 1.9 mm against a 2 mm wall on a 0.2 mm grid.
func TestEyeMaterialMustHoldTheWall(t *testing.T) {
	q := openLace(RimClean)
	q.Eye = &Eye{Style: EyeTab, Opening: 4, Material: 1.9}
	s := buildEye(t, q)
	if c := laceCheck(t, s, "eye-material"); c.Status != StatusFail || math.Abs(c.Value-1.9) > 0.02 || s.Validated {
		t.Errorf("1.9 mm around the opening: %+v, validated %v", c, s.Validated)
	}
}

// Fillets join the tab to the lace from outside: an opening of the lace
// beside the root, narrower than a fillet, keeps its shape.
func TestEyeFilletsKeepTheLaceOpenings(t *testing.T) {
	// A frame band 3 mm deep under the tab, with a closed slot 0.4 mm wide
	// a millimeter beneath its top.
	g := syntheticGrid(30, 0.05, func(x complex128) float64 {
		band := math.Max(imag(x)-0, -3-imag(x))
		slot := math.Max(math.Abs(real(x)-3)-2, math.Abs(imag(x)+1.2)-0.2)
		return math.Max(band, -slot)
	})
	shape := eyeShape{up: complex(0, 1), opening: 4, material: 2, root: 3, overlap: 1, fillet: 1.5}
	p, err := placeEye(g, shape, 0)
	if err != nil {
		t.Fatal(err)
	}
	ro := complex(shape.outer(), shape.outer())
	closed, filled := g.cutEye(tabField(shape, p), p.center, shape.opening, p.root[0]-ro, p.center+ro, shape.fillet, nil)
	at := func(x complex128) float64 { i, j := g.index(x); return g.F[j*g.NX+i] }
	if v := at(complex(2.5, -1.2)); !(v > 0) {
		t.Errorf("the slot under the fillet reads %g, want open", v)
	}
	if !(closed > 0) || filled > 0.5 {
		t.Errorf("fillets %.3f mm², lace filled %.3f mm²", closed, filled)
	}
	// The fillet beside the bail's tip, just above the band's top.
	if v := at(complex(1.3, 0.1)); !(v < 0) {
		t.Errorf("beside the tip reads %g, want filleted", v)
	}
}

// syntheticGrid samples a field on a square grid of n·h each way about the
// origin.
func syntheticGrid(half, h float64, f func(complex128) float64) *Grid {
	n := int(2*half/h) + 1
	g := &Grid{X0: -half, Y0: -half, H: h, NX: n, NY: n, Cap: 100}
	g.F = make([]float64, n*n)
	g.Near = make([]int32, n*n)
	for j := range n {
		for i := range n {
			v := f(g.At(i, j))
			if math.Abs(v) < snap*h {
				v = math.Copysign(snap*h, v)
			}
			g.F[j*n+i] = v
			g.Near[j*n+i] = -1
		}
	}
	return g
}

// Simplifying and scaling never close the opening into the lace: it stays
// its own hole, apart from the lace's openings.
func TestEyeStaysClearOfTheLace(t *testing.T) {
	nativeOnly(t)
	for _, d := range []float64{80, 200} {
		q := openLace(RimMotif)
		q.Diameter = d
		q.Design.Simplify = true
		q.Eye = &Eye{Style: EyeTab, Opening: 3}
		s := buildEye(t, q)
		e := s.Eye
		if !e.Through || math.Abs(e.Hole-math.Pi*2.25) > 0.05*math.Pi*2.25 {
			t.Errorf("%g mm: through %v, area %.3f", d, e.Through, e.Hole)
		}
		if s.Mesh.Components != 1 {
			t.Errorf("%g mm: %d components", d, s.Mesh.Components)
		}
	}
}

// The eye belongs to open lace on a flat disk; every other request is
// refused by its field.
func TestEyeRefusals(t *testing.T) {
	ok := func() LaceSolidRequest {
		q := openLace(RimClean)
		q.Eye = &Eye{Style: EyeTab, Opening: 4}
		return q
	}
	cases := []struct {
		name, field string
		edit        func(*LaceSolidRequest)
	}{
		{"floor", "eye", func(q *LaceSolidRequest) { q.Design.Floor = 1.6 }},
		{"recessed", "eye", func(q *LaceSolidRequest) { q.Design.Treatment = Recessed }},
		{"bowl", "eye", func(q *LaceSolidRequest) { q.Shape = ShapeBowl }},
		{"seat", "eye", func(q *LaceSolidRequest) { q.Mount = issueSeat(Fastener{}) }},
		{"style", "eye.style", func(q *LaceSolidRequest) { q.Eye.Style = "hook" }},
		{"no frame", "eye.style", func(q *LaceSolidRequest) { q.Rim = RimMotif; q.Eye.Style = EyeRim }},
		{"opening", "eye.opening", func(q *LaceSolidRequest) { q.Eye.Opening = 0 }},
		{"huge opening", "eye.opening", func(q *LaceSolidRequest) { q.Eye.Opening = 301 }},
		{"material", "eye.material", func(q *LaceSolidRequest) { q.Eye.Material = -1 }},
		{"root", "eye.root", func(q *LaceSolidRequest) { q.Eye.Root = math.Inf(1) }},
		{"turn", "eye.turn", func(q *LaceSolidRequest) { q.Eye.Turn = math.NaN() }},
		{"band on a tab", "eye.band", func(q *LaceSolidRequest) { q.Eye.Band = 8 }},
		{"root on a hole", "eye.root", func(q *LaceSolidRequest) { q.Eye.Style = EyeRim; q.Eye.Root = 8 }},
		{"band too narrow", "eye.band", func(q *LaceSolidRequest) { q.Eye.Style = EyeRim; q.Eye.Band = 4 }},
		{"band leaves the plaque", "eye.band", func(q *LaceSolidRequest) { q.Eye.Style = EyeRim; q.Clip = 0.9; q.Eye.Band = 12 }},
	}
	for _, c := range cases {
		q := ok()
		c.edit(&q)
		_, err := BuildLaceSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v, want a refusal of %s", c.name, err, c.field)
		}
	}
}

// Off is the plaque as it was: the request records no eye, and building
// one first leaves nothing behind.
func TestEyeOffIsThePlaqueAsItWas(t *testing.T) {
	nativeOnly(t)
	q := openLace(RimClean)
	before, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(before.Settings), "eye") || before.Eye != nil {
		t.Fatalf("settings without an eye mention one: %s", before.Settings)
	}
	withEye := q
	withEye.Eye = &Eye{Style: EyeTab, Opening: 4}
	if _, err := BuildLaceSolid(withEye, DefaultLimits); err != nil {
		t.Fatal(err)
	}
	after, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before.Package, after.Package) {
		t.Error("the plaque changed after building it with an eye")
	}
}

// The package records the eye in its settings, which read back as the
// request, and holds the tab and its opening in its one object.
func TestEyePackage(t *testing.T) {
	q := openLace(RimClean)
	q.Eye = &Eye{Style: EyeTab, Opening: 4, Turn: -30}
	s := buildEye(t, q)
	back, err := ParseLaceSolidRequest(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if back.Eye == nil || *back.Eye != *q.Eye {
		t.Errorf("settings read back %+v", back.Eye)
	}
	var settings map[string]json.RawMessage
	if err := json.Unmarshal(s.Settings, &settings); err != nil {
		t.Fatal(err)
	}
	if string(settings["eye"]) != `{"style":"tab","turn":-30,"opening":4}` {
		t.Errorf("eye settings %s", settings["eye"])
	}
	m, _, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	r := Check(m, DefaultLimits)
	if !r.Valid() || r.Components != 1 {
		t.Errorf("reopened: %+v", r)
	}
	// Reopened, its volume is the solid's: the opening is cut, the tab
	// kept.
	if math.Abs(r.Volume-s.Mesh.Volume) > 1e-6*s.Mesh.Volume {
		t.Errorf("reopened volume %.3f, solid %.3f", r.Volume, s.Mesh.Volume)
	}
}

// A tab's root closes the slits it leaves against the lace, narrower than
// the minimum gap, which would print as a hairline or fuse unevenly; a
// gap of the minimum or wider beside it stays open, and nothing away from
// the tab changes.
func TestEyeClosesSlitsAtItsRoot(t *testing.T) {
	// Two lobes under the tab, one 0.3 mm below its root line and one 3 mm
	// below it, and a narrow notch far to the side.
	lobe := func(x, c complex128, r float64) float64 { return cmplx.Abs(x-c) - r }
	body := func(x complex128) float64 {
		far := math.Min(lobe(x, complex(-20, -2), 2), lobe(x, complex(-15.3, -2), 2))
		// A narrow notch 4 mm from the tab, beyond the gap's reach.
		near := math.Min(lobe(x, complex(-12, -3), 2), lobe(x, complex(-7.3, -3), 2))
		return math.Min(math.Min(lobe(x, complex(-3, -2.3), 2), lobe(x, complex(3, -5), 2)), math.Min(far, near))
	}
	g := syntheticGrid(30, 0.05, body)
	shape := eyeShape{up: complex(0, 1), opening: 4, material: 2, root: 12, overlap: 0, fillet: 0.5}
	p := eyePlacement{center: complex(0, 4), rim: 0, root: [2]complex128{complex(-6, 0), complex(6, 0)}}
	changed := make([]bool, len(g.F))
	closed, _ := g.cutEye(tabField(shape, p), p.center, shape.opening, complex(-6, 0), complex(6, 8), shape.fillet, changed)
	at := func(x complex128) float64 { i, j := g.index(x); return g.F[j*g.NX+i] }
	if v := at(complex(-3, -0.15)); !(v < 0) {
		t.Errorf("the 0.3 mm slit under the tab reads %g, want filled", v)
	}
	if v := at(complex(3, -1.5)); !(v > 0) {
		t.Errorf("the 3 mm gap under the tab reads %g, want open", v)
	}
	for _, x := range []complex128{complex(-17.65, -2), complex(-9.65, -3)} {
		if v := at(x); !(v > 0) {
			t.Errorf("a notch away from the tab at %v reads %g, want untouched", x, v)
		}
	}
	if !(closed > 0) || closed > 3 {
		t.Errorf("closed %.3f mm²", closed)
	}
	if v := at(p.center); !(v > 0) {
		t.Errorf("the opening reads %g", v)
	}
}

// An eye never makes the bed check more lenient: a plaque judged too wide
// for the bed by its diameter stays too wide with an eye, though its
// clean rim's solid is narrower.
func TestEyeEnvelopeIsNeverLaxer(t *testing.T) {
	q := openLace(RimClean)
	q.Diameter = 110
	q.Profile.Envelope = [3]float64{100, 100, 250}
	plain, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if c := laceCheck(t, plain, "envelope"); c.Status != StatusFail {
		t.Fatalf("plain: %+v", c)
	}
	q.Eye = &Eye{Style: EyeTab, Opening: 4}
	s := buildEye(t, q)
	if width := s.Mesh.Max[0] - s.Mesh.Min[0]; !(width < 100) {
		t.Fatalf("the solid is %.1f mm across: the test shows nothing", width)
	}
	if c := laceCheck(t, s, "envelope"); c.Status != StatusFail || c.Value != 110 {
		t.Errorf("with an eye: %+v", c)
	}
}

// The opening goes through only as a hole of its own: one that runs into
// a lace opening is no eye.
func TestEyeOpeningMustBeItsOwnHole(t *testing.T) {
	circle := func(c complex128, r float64, n int, cw bool) []complex128 {
		var p []complex128
		for k := range n {
			a := 2 * math.Pi * float64(k) / float64(n)
			if cw {
				a = -a
			}
			p = append(p, c+cmplx.Rect(r, a))
		}
		return p
	}
	build := func(loops ...[]complex128) *Contours {
		cs := &Contours{}
		for _, l := range loops {
			var idx []int32
			for _, p := range l {
				idx = append(idx, int32(len(cs.Points)))
				cs.Points = append(cs.Points, p)
			}
			cs.Loops = append(cs.Loops, idx)
		}
		return cs
	}
	outer := circle(0, 10, 256, false)
	through, hole, least, roots := measureEye(build(outer, circle(0, 2, 256, true)), 0, 4, 1)
	if !through || math.Abs(hole-math.Pi*4) > 0.01 || math.Abs(least-8) > 0.01 || math.Abs(roots[0]-8) > 0.01 || math.Abs(roots[1]-8) > 0.01 {
		t.Errorf("its own hole: through %v hole %.3f least %.3f roots %v", through, hole, least, roots)
	}
	// Joined with a lace opening beside it: a hole twice its area.
	merged := circle(0, 2*math.Sqrt2, 256, true)
	if through, _, _, _ := measureEye(build(outer, merged), 0, 4, 1); through {
		t.Error("a hole that ran into the lace goes through")
	}
	// No hole at all.
	if through, _, _, _ := measureEye(build(outer), 0, 4, 1); through {
		t.Error("a closed opening goes through")
	}
}

// A piece hangs with its center of mass under the cord: a center to the
// wall's right turns it clockwise, as the seat's tilt reads.
func TestEyeHangsClockwiseTowardItsWeight(t *testing.T) {
	up := complex(0, 1)
	drop, tilt := hang(complex(1, -10), 0, up)
	if math.Abs(drop-10) > 1e-12 || math.Abs(tilt-math.Atan(0.1)*180/math.Pi) > 1e-9 {
		t.Errorf("drop %g tilt %g", drop, tilt)
	}
	// Turned 90° counterclockwise on the wall, the wall's right is the
	// art's −y.
	th := math.Pi / 2
	if _, tilt := hang(complex(-10, -1), 0, complex(math.Sin(th), math.Cos(th))); !(tilt > 5) {
		t.Errorf("turned: tilt %g, want clockwise", tilt)
	}
}

// A tab is the hull of its root and the eye's disk: with the root as wide
// as the eye, its sides run straight up from the root's ends.
func TestEyeTabIsTheHull(t *testing.T) {
	e := eyeShape{up: complex(0, 1), opening: 4, material: 2, root: 8, overlap: 1}
	p := eyePlacement{center: complex(0, 10), root: [2]complex128{complex(-4, 5), complex(4, 5)}}
	f := tabField(e, p)
	for _, c := range []struct {
		x  complex128
		in bool
	}{
		{complex(3.9, 7), true}, {complex(-3.9, 7), true}, {complex(4.1, 7), false}, {complex(-4.1, 7), false},
		{complex(0, 5.1), true}, {complex(0, 4.9), false}, {complex(0, 13.9), true}, {complex(0, 14.1), false},
		{complex(3.9, 5.1), true}, {complex(3, 13), false},
	} {
		if v := f(c.x); (v < 0) != c.in {
			t.Errorf("%v reads %.3f, want inside %v", c.x, v, c.in)
		}
	}
	// A narrower root slants its sides in toward it.
	e.root = 2
	p.root = [2]complex128{complex(-1, 5), complex(1, 5)}
	f = tabField(e, p)
	if f(complex(2, 6)) < 0 || f(complex(3.9, 10)) > 0 {
		t.Errorf("slanted sides: %.3f at (2, 6), %.3f at (3.9, 10)", f(complex(2, 6)), f(complex(3.9, 10)))
	}
	// Rounded, the root's corners turn on the fillet's radius: the root
	// keeps its line, and its width between the corners.
	e.root, e.fillet = 8, 1.5
	p.root = [2]complex128{complex(-4, 5), complex(4, 5)}
	f = tabField(e, p)
	for _, c := range []struct {
		x  complex128
		in bool
	}{
		{complex(2.4, 5.1), true}, {complex(3.9, 5.1), false}, {complex(3.9, 7), true}, {complex(0, 4.9), false}, {complex(0, 13.9), true},
	} {
		if v := f(c.x); (v < 0) != c.in {
			t.Errorf("rounded: %v reads %.3f, want inside %v", c.x, v, c.in)
		}
	}
	// A root no wider than two radii tapers the tab to a rounded point on
	// the root line.
	e.root = 2
	p.root = [2]complex128{complex(-1, 5), complex(1, 5)}
	f = tabField(e, p)
	if f(complex(0, 5.1)) > 0 || f(complex(1, 5.3)) < 0 || math.Abs(f(complex(0, 5))) > 1e-9 {
		t.Errorf("a rounded point: %.3f at (0, 5.1), %.3f at (1, 5.3), %.3g at its tip", f(complex(0, 5.1)), f(complex(1, 5.3)), f(complex(0, 5)))
	}
}
