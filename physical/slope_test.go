package physical

import (
	"bytes"
	"errors"
	"math"
	"math/cmplx"
	"math/rand"
	"testing"
)

// slopeRun is the least run per unit of rise that keeps a side's normal
// within the limit: (a + k·b)/√(1 + k²) ≥ −sin(limit), where a and b are
// the up components of the side's outward normal and of the surface's
// normal. Checked against a brute-force search, and at known points.
func TestSlopeRun(t *testing.T) {
	s45 := math.Sin(math.Pi / 4)
	deg := math.Pi / 180
	for _, c := range []struct {
		name    string
		a, b, s float64
		k       float64
		ok      bool
	}{
		{"facing up", 0.3, 0.2, s45, 0, true},
		{"within the limit", -0.6, 0.1, s45, 0, true},
		{"a level ledge at the lip, mouth down", -1, 0, s45, 1, true},
		{"a ledge at 80° from the crown, mouth up", -math.Sin(80 * deg), -math.Cos(80 * deg), s45, math.Tan(55 * deg), true},
		{"a ledge at 80° from the crown, mouth down", -math.Sin(80 * deg), math.Cos(80 * deg), s45, math.Tan(35 * deg), true},
		{"beyond the shell's own limit", -0.8, -0.6, 0.5, 0, false},
	} {
		k, ok := slopeRun(c.a, c.b, c.s)
		if ok != c.ok || ok && math.Abs(k-c.k) > 1e-9 {
			t.Errorf("%s: %g %v, want %g %v", c.name, k, ok, c.k, c.ok)
		}
	}
	up := func(a, b, k float64) float64 { return (a + k*b) / math.Hypot(1, k) }
	rng := rand.New(rand.NewSource(7))
	for range 20000 {
		// A side's normal m and the surface's normal n are orthogonal unit
		// vectors; their up components lie in the unit disk.
		th, r := rng.Float64()*2*math.Pi, math.Sqrt(rng.Float64())
		a, b := r*math.Cos(th), r*math.Sin(th)
		s := math.Sin((20 + 60*rng.Float64()) * deg)
		k, ok := slopeRun(a, b, s)
		// Brute force: the least k on a fine grid of angles that holds.
		want, found := 0.0, false
		for i := 0; i < 90000; i++ {
			kk := math.Tan(float64(i) / 90000 * math.Pi / 2)
			if up(a, b, kk) >= -s {
				want, found = kk, true
				break
			}
		}
		if ok != found {
			t.Fatalf("a %g b %g s %g: ok %v, brute force %v", a, b, s, ok, found)
		}
		if !ok {
			continue
		}
		if up(a, b, k) < -s-1e-9 {
			t.Fatalf("a %g b %g s %g: k %g leaves the normal at %g", a, b, s, k, up(a, b, k))
		}
		if math.Atan(k) < math.Atan(want)-math.Pi/2/90000-1e-12 {
			t.Fatalf("a %g b %g s %g: k %g below the least %g", a, b, s, k, want)
		}
	}
}

// ringPlan is a plan of whole rings about the pole on a bowl's design
// sphere: each at a geodesic radius, a line w wide.
func ringPlan(sp *Sphere, w float64, rho ...float64) Plan {
	p := Plan{Outer: sp.R * math.Pi / 2, Sphere: sp}
	p.Plaque = p.Outer
	for _, r := range rho {
		pr := sp.Planar(r)
		for k := range 8 {
			a, b := cmplx.Rect(pr, float64(k)*math.Pi/4), cmplx.Rect(pr, float64(k+1)*math.Pi/4)
			p.Strokes = append(p.Strokes, Stroke{A: a, B: b, C: 0, R: pr, Half: w / 2, Tile: -1})
		}
	}
	return p
}

// edges are the geodesic radii of a contour's loops, each loop's least
// and greatest, in loop order sorted by their mean.
func edges(sp *Sphere, c *Contours) [][2]float64 {
	var out [][2]float64
	for _, l := range c.Loops {
		lo, hi := math.Inf(1), math.Inf(-1)
		for _, v := range l {
			r := sp.Radial(cmplx.Abs(c.Points[v]))
			lo, hi = math.Min(lo, r), math.Max(hi, r)
		}
		out = append(out, [2]float64{lo, hi})
	}
	for i := range out {
		for j := i + 1; j < len(out); j++ {
			if out[j][0]+out[j][1] < out[i][0]+out[i][1] {
				out[i], out[j] = out[j], out[i]
			}
		}
	}
	return out
}

// bowlSlope is the slope of a bowl's relief on the design sphere sp,
// standing on its lip (crown up) or its foot.
func bowlSlope(sp Sphere, raised bool, stand string, limit, rise, gap float64) Slope {
	up := vec3{0, 0, 1}
	if stand == StandFoot {
		up = vec3{0, 0, -1}
	}
	return Slope{Limit: limit, Up: up, Raised: raised, Rise: rise, Gap: gap, Least: 0.02, Most: 3 * rise, Frame: sp.Frame}
}

// The foot of a sloped ring, on a sphere of 40 mm, its ring 80° from the
// crown: on the side facing down as the bowl stands, the foot reaches out
// by the run its normal needs; elsewhere by the least inset. Raised, the
// foot widens the line; recessed, it narrows the groove's floor.
func TestSlopeFootOfARing(t *testing.T) {
	nativeOnly(t)
	sp := Sphere{R: 40}
	const w, rise, h = 2.0, 1.2, 0.1
	limit := math.Pi / 4
	ring := sp.R * 80 * math.Pi / 180
	// The run along the meridian, from the geometry alone: a side along a
	// latitude at polar angle θ, facing down as the bowl stands, must
	// lean back by θ − α mouth down (from the radial, which leans θ from
	// up) or π − θ − α mouth up, a fixed point of δ = rise·k((edge ± δ)/R)
	// since the foot's own angle sets it.
	run := func(edge, dir float64, stand string) float64 {
		d := 0.0
		for range 60 {
			th := (edge + dir*d) / sp.R
			lean := th - limit
			if stand == StandFoot {
				lean = math.Pi - th - limit
			}
			d = rise * math.Tan(math.Max(lean, 0))
		}
		return math.Max(d, 0.02)
	}
	for _, c := range []struct {
		raised bool
		stand  string
		// The foot's inner and outer edges, from the crown.
		in, out float64
	}{
		{true, StandLip, ring - w/2 - 0.02, ring + w/2 + run(ring+w/2, 1, StandLip)},
		{true, StandFoot, ring - w/2 - run(ring-w/2, -1, StandFoot), ring + w/2 + 0.02},
		// Recessed: the slab's side facing into the groove. Mouth down the
		// slab on the crown's side faces down into it.
		{false, StandLip, ring - w/2 + run(ring-w/2, 1, StandLip), ring + w/2 - 0.02},
		{false, StandFoot, ring - w/2 + 0.02, ring + w/2 - run(ring+w/2, -1, StandFoot)},
	} {
		p := ringPlan(&sp, w, ring)
		g, err := Sample(p, h, 4, BowlLimits)
		if err != nil {
			t.Fatal(err)
		}
		top, err := g.Contour(BowlLimits)
		if err != nil {
			t.Fatal(err)
		}
		fb, _ := g.SlopeFoot(top, bowlSlope(sp, c.raised, c.stand, limit, rise, 0.01))
		gb := *g
		gb.F = fb
		base, err := gb.Contour(BowlLimits)
		if err != nil {
			t.Fatal(err)
		}
		te, be := edges(&sp, top), edges(&sp, base)
		if len(te) != 2 || len(be) != 2 {
			t.Fatalf("raised %v %s: %d top and %d foot loops", c.raised, c.stand, len(te), len(be))
		}
		// The top is the plan's own outline.
		if math.Abs(te[0][0]-(ring-w/2)) > 0.01 || math.Abs(te[1][1]-(ring+w/2)) > 0.01 {
			t.Errorf("raised %v %s: top edges %v", c.raised, c.stand, te)
		}
		in, out := be[0], be[1]
		// Every vertex of a ring's loop lies at the same radius, within the
		// contour's own deviation; the expected edges within a step's share.
		tol := 0.03 + 0.03*math.Abs(c.out-c.in)
		if math.Abs(in[0]-c.in) > tol || math.Abs(in[1]-c.in) > tol || math.Abs(out[0]-c.out) > tol || math.Abs(out[1]-c.out) > tol {
			t.Errorf("raised %v %s: foot edges %v %v, want %.3f and %.3f", c.raised, c.stand, in, out, c.in, c.out)
		}
	}
}

// Two rings 1.4 mm apart, 75° from the crown, mouth down: the inner
// ring's side facing the lip wants a run of about 0.7 mm, which would
// leave 0.7 mm; the slope stops where the gap at its foot keeps the 1 mm
// minimum.
func TestSlopeLeavesTheGap(t *testing.T) {
	sp := Sphere{R: 40}
	const w, rise, h, gap = 2.0, 1.2, 0.1, 1.0
	ring := sp.R * 75 * math.Pi / 180
	p := ringPlan(&sp, w, ring, ring+w+1.4)
	g, err := Sample(p, h, 4, BowlLimits)
	if err != nil {
		t.Fatal(err)
	}
	top, err := g.Contour(BowlLimits)
	if err != nil {
		t.Fatal(err)
	}
	gb := *g
	gb.F, _ = g.SlopeFoot(top, bowlSlope(sp, true, StandLip, math.Pi/4, rise, gap))
	base, err := gb.Contour(BowlLimits)
	if err != nil {
		t.Fatal(err)
	}
	be := edges(&sp, base)
	if len(be) != 4 {
		t.Fatalf("%d foot loops", len(be))
	}
	// The loops by mean radius: the inner ring's inside and outside, then
	// the outer ring's.
	left := be[2][0] - be[1][1]
	if left < gap || left > 1.4-0.1 {
		t.Errorf("the gap at the slope's foot is %g mm, want at least %g and the slope taken as far as that allows", left, gap)
	}
}

// sides measures a prepared bowl's relief sides from its mesh alone: the
// triangles whose centroids lie strictly between the design sphere and
// the relief's top, above the band and off the bed, as the bowl stands.
// It returns their area; the area facing down past limit by more than a
// degree; the area facing down past far that lies farther from every
// side the report marks as limited than such a side's slope reaches, its
// greatest run and the rise; and the area of the tops, the faces at the
// relief's full height.
func sides(t *testing.T, s *LaceSolid, q LaceSolidRequest, limit, far float64) (all, steep, unexplained, tops float64) {
	t.Helper()
	b := s.Bowl
	center, crown := vec3{0, 0, 0}, vec3{0, 0, 1}
	if b.Stand == StandFoot {
		center, crown = vec3{0, 0, b.turn}, vec3{0, 0, -1}
	}
	rd, rise := b.Design, q.Design.Relief
	band := math.Pi/2 - b.Band/rd
	reach := slopeMost*rise + rise
	var marks []vec3
	for i := 0; i+2 < len(b.Limited); i += 3 {
		marks = append(marks, vec3{b.Limited[i], b.Limited[i+1], b.Limited[i+2]})
	}
	m := s.Solid
	for i := 0; i < len(m.T); i += 3 {
		a, c, d := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		if a[2] == 0 && c[2] == 0 && d[2] == 0 {
			continue
		}
		g := vec3{(a[0] + c[0] + d[0]) / 3, (a[1] + c[1] + d[1]) / 3, (a[2] + c[2] + d[2]) / 3}
		p := g.sub(center)
		r := p.norm()
		if angle(p.mul(1/r), crown) > band {
			continue
		}
		n := c.sub(a).cross(d.sub(a))
		area := n.norm() / 2
		down := -n[2] / n.norm()
		switch {
		case r > rd+rise-0.03:
			tops += area
		case r > rd+0.05 && r < rd+rise-0.05:
			all += area
			if down > math.Sin(limit+math.Pi/180) {
				steep += area
			}
			if down > math.Sin(far) {
				near := false
				for _, k := range marks {
					if k.sub(g).norm() < reach {
						near = true
						break
					}
				}
				if !near {
					unexplained += area
				}
			}
		}
	}
	return all, steep, unexplained, tops
}

// A sloped bowl, raised, recessed, openwork and framed, on its lip and on
// a foot:
// validated (the gaps beside the slopes kept), one closed body, no point
// inside the cavity, its tops where the upright bowl has them, and no less
// material. Its relief's sides face down past the slicer's own threshold
// (60°) only beside the sides it marks as limited, where no gap leaves
// room; on the lip, sides past the 45° limit are fewer than the upright
// bowl's by a quarter at least (the feet, eased along each line, give up
// some of the slope where a gap holds them back). The report's own measure of those
// sides agrees with this one.
func TestLaceBowlSlope(t *testing.T) {
	nativeOnly(t)
	deg := math.Pi / 180
	for _, c := range []struct {
		name      string
		treatment string
		floor     float64
		foot      float64
		stand     string
		rim       string
		diameter  float64
	}{
		{"raised on the lip", Raised, 1.6, 0, StandLip, RimMotif, 0},
		{"recessed on the lip", Recessed, 1.6, 0, StandLip, RimMotif, 0},
		{"openwork on the lip", Raised, 0, 0, StandLip, RimClean, 0},
		// The frame's outer side slopes onto the plain band, past the
		// plan's own outer radius, in one long, thin band around the rim.
		{"framed on the lip", Raised, 1.6, 0, StandLip, RimClean, 120},
		{"raised on a foot", Raised, 1.6, 30, StandFoot, RimMotif, 0},
		{"recessed on a foot", Recessed, 1.6, 30, StandFoot, RimMotif, 0},
		{"openwork on a foot", Raised, 0, 30, StandFoot, RimClean, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			q := bowlRequest(c.treatment, c.rim, c.floor)
			if c.diameter > 0 {
				// One goroutine: a larger bowl teaches the race pass
				// nothing and costs it the most.
				if raceDetector {
					t.Skip("a larger bowl, left to the coverage pass")
				}
				q.Diameter = c.diameter
			}
			q.Foot, q.Stand = c.foot, c.stand
			upright, err := BuildLaceSolid(q, DefaultLimits)
			if err != nil {
				t.Fatal(err)
			}
			q.Slope = 45
			s, err := BuildLaceSolid(q, DefaultLimits)
			if err != nil {
				t.Fatal(err)
			}
			required(t, s)
			if c.stand == StandLip {
				bowlInvariants(t, s, q)
			}
			if !s.Mesh.Valid() || s.Mesh.Components != 1 {
				t.Fatalf("mesh %+v", s.Mesh)
			}
			all0, steep0, _, tops0 := sides(t, upright, q, 45*deg, 60*deg)
			all, steep, unexplained, tops := sides(t, s, q, 45*deg, 60*deg)
			t.Logf("upright: sides %.0f mm², %.0f steep; sloped: sides %.0f mm², %.1f steep, %.1f past 60° unmarked; tops %.0f and %.0f mm²; volume %.0f and %.0f; %d sides limited",
				all0, steep0, all, steep, unexplained, tops0, tops, upright.Mesh.Volume, s.Mesh.Volume, len(s.Bowl.Limited)/3)
			if math.Abs(tops-tops0) > 0.01*tops0 {
				t.Errorf("the tops are %g mm², upright %g", tops, tops0)
			}
			if s.Mesh.Volume <= upright.Mesh.Volume {
				t.Errorf("volume %g, upright %g: the slope took material away", s.Mesh.Volume, upright.Mesh.Volume)
			}
			if unexplained > 0.01*all {
				t.Errorf("%g of %g mm² of sides face down past 60° away from every limited side", unexplained, all)
			}
			if c.stand == StandLip && c.floor > 0 && steep > 0.75*steep0 {
				t.Errorf("%g mm² of sides face down past the limit, upright %g", steep, steep0)
			}
			if b := s.Bowl; b.Slope != 45 || math.Abs(b.Overhang-steep) > 0.01*steep+1 {
				t.Errorf("report: slope %g, overhang %g mm² against %g measured here", b.Slope, b.Overhang, steep)
			}
		})
	}
}

// An overhang limit belongs to a bowl, 20–80°, each refusal under its own
// field; a package records it only when it is set, so a bowl or disk
// without one keeps its settings, and its file, as they were.
func TestLaceSlopeRequest(t *testing.T) {
	nativeOnly(t)
	disk := solidRequest(starLace(3, 1000), 80, 2, Raised, RimMotif)
	disk.Slope = 45
	for _, c := range []struct {
		name string
		q    LaceSolidRequest
		ok   bool
	}{
		{"a disk", disk, false},
		{"below 20°", func() LaceSolidRequest { q := bowlRequest(Raised, RimMotif, 1.6); q.Slope = 19.9; return q }(), false},
		{"past 80°", func() LaceSolidRequest { q := bowlRequest(Raised, RimMotif, 1.6); q.Slope = 80.1; return q }(), false},
		{"20°", func() LaceSolidRequest { q := bowlRequest(Raised, RimMotif, 1.6); q.Slope = 20; return q }(), true},
		{"80°", func() LaceSolidRequest { q := bowlRequest(Raised, RimMotif, 1.6); q.Slope = 80; return q }(), true},
	} {
		err := c.q.validate()
		var fe *FieldError
		switch {
		case c.ok && err != nil:
			t.Errorf("%s: refused: %v", c.name, err)
		case !c.ok && (!errors.As(err, &fe) || fe.Field != "slope"):
			t.Errorf("%s: %v, want a refusal of slope", c.name, err)
		}
	}
	q := bowlRequest(Raised, RimMotif, 1.6)
	s, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(s.Settings, []byte(`"slope"`)) || s.Bowl.Slope != 0 || s.Bowl.Limited != nil {
		t.Errorf("an upright bowl records a slope: %s; %+v", s.Settings, s.Bowl)
	}
	for _, c := range s.Checks {
		if c.ID == "slope" || c.ID == "slope-gaps" {
			t.Errorf("an upright bowl reports %s", c.ID)
		}
	}
	q.Slope = 45
	s, err = BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	back, err := ParseLaceSolidRequest(s.Settings)
	if err != nil || back.Slope != 45 {
		t.Errorf("settings %s read back as %g, %v", s.Settings, back.Slope, err)
	}
}
