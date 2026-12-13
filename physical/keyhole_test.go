package physical

import (
	"bytes"
	"errors"
	"math"
	"testing"
)

// issueSeat is #757's starting seat on a 200 mm relief: a 9.6 mm entry at
// (0, 66) below the seat at (0, 78), a 4.6 mm throat, a 10 mm chamber,
// lip 2, chamber 3 and skin 1.6 mm, with the given fastener.
func issueSeat(f Fastener) *Mount {
	return &Mount{Kind: MountKeyhole, Seat: [2]float64{0, 78}, Travel: 12,
		Entry: 9.6, Throat: 4.6, Chamber: 10, Lip: 2, Depth: 3, Skin: 1.6, Fastener: f}
}

// The fixtures, nominal from published dimensions (none was measured):
// a #6 pan-head wood screw, a 6d common nail, a roofing nail whose head
// cannot enter and a 6d finishing nail whose head slips through.
var (
	panHead   = Fastener{Name: "#6 pan-head screw", Head: 6.6, HeadHeight: 2.4, Shank: 3.5}
	nail      = Fastener{Name: "6d common nail", Head: 6.8, HeadHeight: 1, Shank: 2.9}
	roofing   = Fastener{Name: "Roofing nail", Head: 11.1, HeadHeight: 1, Shank: 3.1}
	finishing = Fastener{Name: "6d finishing nail", Head: 3.4, HeadHeight: 1.5, Shank: 2.3}
)

// sectionArea is the net area of the mesh's section by the plane z = z0,
// from each crossing triangle's segment, directed so that its outward
// normal lies to the segment's right: outer loops less holes.
func sectionArea(m *Mesh, z0 float64) float64 {
	sum := 0.0
	for t := 0; t < len(m.T); t += 3 {
		p := [3]vec3{m.vertex(m.T[t]), m.vertex(m.T[t+1]), m.vertex(m.T[t+2])}
		var cut []complex128
		for k := range 3 {
			a, b := p[k], p[(k+1)%3]
			if (a[2] < z0) != (b[2] < z0) {
				s := (z0 - a[2]) / (b[2] - a[2])
				cut = append(cut, complex(a[0]+s*(b[0]-a[0]), a[1]+s*(b[1]-a[1])))
			}
		}
		if len(cut) != 2 {
			continue
		}
		n := p[1].sub(p[0]).cross(p[2].sub(p[0]))
		d := cut[1] - cut[0]
		if imag(d)*n[0]-real(d)*n[1] < 0 {
			cut[0], cut[1] = cut[1], cut[0]
		}
		sum += cross(cut[0], cut[1]) / 2
	}
	return sum
}

// polyArea is a flat x, y list's signed area.
func polyArea(xy []float64) float64 {
	s := 0.0
	n := len(xy) / 2
	for k := range n {
		j := (k + 1) % n
		s += xy[2*k]*xy[2*j+1] - xy[2*j]*xy[2*k+1]
	}
	return s / 2
}

func TestKeyholeOutlinesMatchTheirClosedForms(t *testing.T) {
	k := issueSeat(panHead)
	open, chamber, sag := keyholeOutlines(k)
	R, tt := k.Entry/2, k.Throat/2
	// The opening: the entry disk and the throat's strip from the entry's
	// center to the seat with its half disk, less their overlap, the
	// disk's upper part within the strip.
	overlap := tt*math.Sqrt(R*R-tt*tt) + R*R*math.Asin(tt/R)
	wantOpen := math.Pi*R*R + 2*tt*k.Travel + math.Pi*tt*tt/2 - overlap
	wantChamber := k.Chamber*k.Travel + math.Pi*k.Chamber*k.Chamber/4
	if sag <= 0 || sag > keyholeSag {
		t.Fatalf("sag %g, want within (0, %g]", sag, keyholeSag)
	}
	for _, c := range []struct {
		name      string
		pts       []complex128
		want, per float64
	}{
		{"opening", open, wantOpen, 2*math.Pi*R + 2*k.Travel + math.Pi*tt},
		{"chamber", chamber, wantChamber, math.Pi*k.Chamber + 2*k.Travel},
	} {
		a := 0.0
		for i := range c.pts {
			a += cross(c.pts[i], c.pts[(i+1)%len(c.pts)]) / 2
		}
		// Inscribed: never larger, short by at most the sag along the
		// perimeter.
		if a > c.want+1e-9 || a < c.want-c.per*sag {
			t.Errorf("%s area %.6f, want %.6f less at most %.4f", c.name, a, c.want, c.per*sag)
		}
		for _, p := range c.pts {
			if d := math.Abs(real(p) - k.Seat[0]); d > k.Chamber/2+1e-9 {
				t.Errorf("%s point %v outside the chamber's width", c.name, p)
			}
		}
	}
	// Every opening point lies strictly inside the chamber.
	for _, p := range open {
		if !inPolygon(chamber, p) {
			t.Fatalf("opening point %v outside the chamber", p)
		}
	}
}

// keyholeRelief is a raised study relief with the seat, at the given
// diameter and grid.
func keyholeRelief(t *testing.T, d, grid float64, m *Mount) PlanarSolidRequest {
	t.Helper()
	q := planarRequest(t, PlanarCurve, study("40*cos(t)", "25*sin(t)", 0, 2*math.Pi))
	q.Diameter, q.Grid, q.Mount = d, grid, m
	return q
}

func TestKeyholeCutsAValidSolidWithTheSeatsVolume(t *testing.T) {
	k := issueSeat(panHead)
	s := buildPlanar(t, keyholeRelief(t, 200, 0.5, k))
	if !s.Mesh.Valid() {
		t.Fatalf("mesh not valid: %+v", s.Mesh)
	}
	validated(t, s)
	r := s.Keyhole
	if r == nil {
		t.Fatal("no keyhole report")
	}
	if r.Backing.Flat != 1.6 || r.Backing.Required != 6.6 || math.Abs(r.Backing.Growth-5) > 1e-12 {
		t.Errorf("backing %+v, want flat 1.6, required 6.6, growth 5", r.Backing)
	}
	// The same relief thickened by hand, with a flat back.
	flat := keyholeRelief(t, 200, 0.5, nil)
	flat.Design.Floor = 6.6
	f := buildPlanar(t, flat)
	removed := polyArea(r.Opening)*k.Lip + polyArea(r.Chamber)*k.Depth
	if d := f.Mesh.Volume - s.Mesh.Volume; math.Abs(d-removed) > 1e-6*f.Mesh.Volume {
		t.Errorf("removed volume %.6f, want %.6f", d, removed)
	}
	// Sections: the opening through the lip, the chamber above it, the
	// skin whole.
	whole := sectionArea(s.Solid, 6)
	for _, c := range []struct {
		z    float64
		want float64
	}{{1, polyArea(r.Opening)}, {3.5, polyArea(r.Chamber)}, {5.8, 0}} {
		if got := whole - sectionArea(s.Solid, c.z); math.Abs(got-c.want) > 1e-6 {
			t.Errorf("hole at z %g: %.6f mm², want %.6f", c.z, got, c.want)
		}
	}
	if d := sectionArea(f.Solid, 6) - whole; math.Abs(d) > 1e-6 {
		t.Errorf("the skin's section differs from the flat relief's by %g mm²", d)
	}
	// Only the back's triangles near the seat are replaced: the mesh
	// check's pair tests stay near the flat relief's (filling the whole
	// back again had more than doubled them).
	if s.Mesh.PairTests > f.Mesh.PairTests*11/10 {
		t.Errorf("%d pair tests, the flat relief's %d", s.Mesh.PairTests, f.Mesh.PairTests)
	}
}

func TestKeyholeKeepsArtRelativeHeights(t *testing.T) {
	flat := buildPlanar(t, keyholeRelief(t, 120, 0.4, nil))
	k := issueSeat(nail)
	k.Seat = [2]float64{0, 38}
	s := buildPlanar(t, keyholeRelief(t, 120, 0.4, k))
	g := s.Keyhole.Backing.Growth
	if math.Abs(g-5) > 1e-12 {
		t.Fatalf("growth %g, want 5", g)
	}
	// Every upward face above the bed keeps its area, raised by the growth;
	// the mounted relief's only new one is the lip's top.
	for h, a := range flat.Mesh.Up {
		if h == 0 {
			continue
		}
		if b := s.Mesh.Up[h+g]; math.Abs(a-b) > 1e-6 {
			t.Errorf("top at %g: %.6f mm², mounted at %g: %.6f", h, a, h+g, b)
		}
	}
	lip := polyArea(s.Keyhole.Chamber) - polyArea(s.Keyhole.Opening)
	if b := s.Mesh.Up[k.Lip]; math.Abs(b-lip) > 1e-6 {
		t.Errorf("lip top %.6f mm², want %.6f", b, lip)
	}
}

func TestKeyholeEngravedReliefKeepsItsSkin(t *testing.T) {
	// A groove passes over the seat: its floor is the lowest top, and the
	// skin above the roof is the floor less the seat.
	q := keyholeRelief(t, 120, 0.4, issueSeat(panHead))
	q.Mount.Seat = [2]float64{0, 25}
	q.Design.Treatment = Recessed
	s := buildPlanar(t, q)
	if !s.Mesh.Valid() {
		t.Fatalf("mesh not valid: %+v", s.Mesh)
	}
	if got := s.Keyhole.Skin; math.Abs(got-1.6) > 1e-12 || s.Levels.Plan >= s.Levels.Rest {
		t.Errorf("skin under the groove %g, want 1.6 (levels %+v)", got, s.Levels)
	}
	if c := planarCheck(t, s, "mount-skin"); c.Status != StatusPass {
		t.Errorf("skin check %s: %s", c.Status, c.Detail)
	}
}

func TestKeyholeSweep(t *testing.T) {
	for _, c := range []struct {
		f     Fastener
		fails string // the first stage that fails, or none
	}{
		{panHead, ""},
		{nail, ""},
		{roofing, "enter"},
		// Wider than the entry, narrower than the chamber: still refused.
		{Fastener{Name: "between", Head: 9.8, HeadHeight: 1, Shank: 3}, "enter"},
		{finishing, "capture"},
		{Fastener{Name: "thick shank", Head: 8, HeadHeight: 1, Shank: 5}, "slide"},
		{Fastener{Name: "tall head", Head: 8, HeadHeight: 3.2, Shank: 4}, "depth"},
	} {
		k := issueSeat(c.f)
		w := sweepKeyhole(k)
		failed := ""
		for _, st := range w.Stages {
			if !st.OK {
				failed = st.ID
				break
			}
		}
		if failed != c.fails {
			t.Errorf("%s: first failing stage %q, want %q (%+v)", c.f.Name, failed, c.fails, w.Stages)
		}
		last := w.Frames[len(w.Frames)-1]
		switch c.fails {
		case "":
			// Seated flush, and the pull ends with the head under the lip.
			if w.Standoff < k.Lip || w.Standoff+c.f.HeadHeight > k.Lip+k.Depth {
				t.Errorf("%s: standoff %g outside its window", c.f.Name, w.Standoff)
			}
			if math.Abs(last.Z-(w.Standoff-k.Lip)) > 1e-12 || last.Y != 0 {
				t.Errorf("%s: pull ends at %+v, want z %g", c.f.Name, last, w.Standoff-k.Lip)
			}
		case "enter":
			// The back stops on the head's top.
			if math.Abs(last.Z-(w.Standoff+c.f.HeadHeight)) > 1e-12 {
				t.Errorf("%s: stops at %+v", c.f.Name, last)
			}
		case "capture":
			if last.Z <= w.Standoff+c.f.HeadHeight {
				t.Errorf("%s: the pull ends at %+v, still on the fastener", c.f.Name, last)
			}
		}
	}
	// The equations, for the pan head.
	w := sweepKeyhole(issueSeat(panHead))
	cl := w.Clearance
	for _, c := range []struct {
		name      string
		got, want float64
	}{
		{"entry", cl.Entry, (9.6 - 6.6) / 2},
		{"shank", cl.Shank, (4.6 - 3.5) / 2},
		{"capture", cl.Capture, (6.6 - 4.6) / 2},
		{"chamber", cl.Chamber, (10 - 6.6) / 2},
		{"window", cl.Window, 3 - 2.4},
		{"end", cl.End, 5 - 3.3 - (2.3 - 1.75)},
		{"ring", cl.Ring, 12 - (9.6+6.6)/2},
	} {
		if math.Abs(c.got-c.want) > 1e-12 {
			t.Errorf("%s clearance %g, want %g", c.name, c.got, c.want)
		}
	}
	if w.Standoff != 2+0.3 {
		t.Errorf("standoff %g, want the window's middle, 2.3", w.Standoff)
	}
	// A sag allowance comes off the window's top.
	k := issueSeat(panHead)
	k.Sag = 0.2
	w = sweepKeyhole(k)
	if math.Abs(w.Clearance.Window-0.4) > 1e-12 || math.Abs(w.Standoff-2.2) > 1e-12 {
		t.Errorf("with 0.2 mm sag: window %g, standoff %g, want 0.4 and 2.2", w.Clearance.Window, w.Standoff)
	}
	k.Fastener.HeadHeight = 2.9 // fits 3 mm, not 3 less 0.2
	for _, st := range sweepKeyhole(k).Stages {
		if st.ID == "depth" && st.OK {
			t.Error("a 2.9 mm head fits a 3 mm chamber with 0.2 mm of sag")
		}
	}
}

func TestKeyholeBridgeLayer(t *testing.T) {
	k := issueSeat(panHead)
	s := buildPlanar(t, keyholeRelief(t, 120, 0.4, func() *Mount { k.Seat = [2]float64{0, 38}; return k }()))
	b := s.Keyhole.Bridge
	if b.Layer != 26 || math.Abs(b.Z-5.2) > 1e-9 || !b.OnLayer || b.Span != 10 || b.Length != 22 {
		t.Errorf("bridge %+v, want layer 26 at Z 5.2, span 10, length 22, on a layer boundary", b)
	}
}

func TestKeyholeRefusals(t *testing.T) {
	for _, c := range []struct {
		edit  func(q *PlanarSolidRequest)
		field string
	}{
		{func(q *PlanarSolidRequest) { q.Design.Floor = 0 }, "mount"},
		{func(q *PlanarSolidRequest) { q.Mount.Throat = 9.6 }, "mount.throat"},
		{func(q *PlanarSolidRequest) { q.Mount.Chamber = 9.6 }, "mount.chamber"},
		{func(q *PlanarSolidRequest) { q.Mount.Travel = 4 }, "mount.travel"},
		{func(q *PlanarSolidRequest) { q.Mount.Lip = math.NaN() }, "mount.lip"},
		{func(q *PlanarSolidRequest) { q.Mount.Fastener.Head = 0 }, "mount.fastener.head"},
		{func(q *PlanarSolidRequest) { q.Mount.Kind = "hook" }, "mount.kind"},
		{func(q *PlanarSolidRequest) { q.Mount.Seat = [2]float64{0, 58} }, "mount.seat"},
	} {
		q := keyholeRelief(t, 120, 0.4, issueSeat(panHead))
		q.Mount.Seat = [2]float64{0, 38}
		c.edit(&q)
		_, err := BuildPlanarSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("want a refusal of %s, got %v", c.field, err)
		}
	}
	// Near the rim: built, but the rim check fails.
	q := keyholeRelief(t, 120, 0.4, issueSeat(panHead))
	q.Mount.Seat = [2]float64{0, 53.5}
	s := buildPlanar(t, q)
	if c := planarCheck(t, s, "mount-rim"); c.Status != StatusFail {
		t.Errorf("rim check %s at %g mm", c.Status, c.Value)
	}
	if s.Validated {
		t.Error("validated with the chamber within the wall of the rim")
	}
	// A skin under the profile's floor: built, the skin check fails.
	q = keyholeRelief(t, 120, 0.4, issueSeat(panHead))
	q.Mount.Seat = [2]float64{0, 38}
	q.Mount.Skin = 1
	s = buildPlanar(t, q)
	if c := planarCheck(t, s, "mount-skin"); c.Status != StatusFail || c.Value != 1 {
		t.Errorf("skin check %s at %g mm", c.Status, c.Value)
	}
}

func TestKeyholeSettingsKeepTheFloorAsked(t *testing.T) {
	k := issueSeat(nail)
	k.Seat = [2]float64{0, 38}
	s := buildPlanar(t, keyholeRelief(t, 120, 0.4, k))
	q, err := ParsePlanarSolidRequest(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if q.Design.Floor != 1.6 || q.Mount == nil || *q.Mount != *k {
		t.Fatalf("settings floor %g, mount %+v", q.Design.Floor, q.Mount)
	}
	again := buildPlanar(t, q)
	if !bytes.Equal(again.Package, s.Package) {
		t.Error("the settings do not reproduce the package")
	}
}

func TestKeyholeCouponIsTheSameSeat(t *testing.T) {
	k := issueSeat(panHead)
	m, r, err := KeyholeCoupon(k, 30, 40, DefaultProfiles()[0])
	if err != nil {
		t.Fatal(err)
	}
	rep := Check(m, DefaultLimits)
	if !rep.Valid() {
		t.Fatalf("coupon not valid: %+v", rep)
	}
	want := 30*40*6.6 - polyArea(r.Opening)*k.Lip - polyArea(r.Chamber)*k.Depth
	if math.Abs(rep.Volume-want) > 1e-6 {
		t.Errorf("coupon volume %.6f, want %.6f", rep.Volume, want)
	}
	if rep.Min != [3]float64{-15, 78 - 6 - 20, 0} || rep.Max[2] != 6.6 {
		t.Errorf("coupon box %v–%v", rep.Min, rep.Max)
	}
	if math.Abs(r.Skin-1.6) > 1e-12 || r.Backing.Growth != 0 {
		t.Errorf("coupon skin %g, growth %g", r.Skin, r.Backing.Growth)
	}
}

func TestKeyholeCutawayFollowsTheMesh(t *testing.T) {
	k := issueSeat(panHead)
	k.Seat = [2]float64{0, 38}
	s := buildPlanar(t, keyholeRelief(t, 120, 0.4, k))
	cut := s.Keyhole.Cutaway
	if len(cut) != 2 || cut[0].X != 0 || math.Abs(cut[1].X-2.8) > 1e-12 {
		t.Fatalf("cutaway planes %+v, want x 0 and 2.8 (halfway from the throat's edge to the head's)", cut)
	}
	inside := func(loops [][]float64, y, z float64) bool {
		n := 0
		for _, l := range loops {
			pts := make([]complex128, len(l)/2)
			for i := range pts {
				pts[i] = complex(l[2*i], l[2*i+1])
			}
			if inPolygon(pts, complex(y, z)) {
				n++
			}
		}
		return n%2 == 1
	}
	// Through the throat's middle: open from the bed to the roof along
	// the seat; just above the roof, material.
	for _, c := range []struct {
		y, z float64
		want bool
	}{
		{32, 1, false}, {36, 1, false}, {36, 4.9, false}, {36, 5.1, true},
		{20, 1, true}, {43.1, 3, true}, {42.9, 3, false}, {0, 3, true},
	} {
		if got := inside(cut[0].Loops, c.y, c.z); got != c.want {
			t.Errorf("throat section at (%g, %g): material %v, want %v", c.y, c.z, got, c.want)
		}
	}
	// Through the lip: the lip under the seat and along the throat, the
	// entry open through it, the chamber above.
	for _, c := range []struct {
		y, z float64
		want bool
	}{
		{36, 1, true}, {32, 1, true}, {26, 1, false}, {36, 3, false}, {26, 3, false}, {36, 5.1, true},
	} {
		if got := inside(cut[1].Loops, c.y, c.z); got != c.want {
			t.Errorf("lip section at (%g, %g): material %v, want %v", c.y, c.z, got, c.want)
		}
	}
}

func TestKeyholeLeavesFlatReliefsAlone(t *testing.T) {
	// No mount: no report, no checks of it, the same package.
	s := buildPlanar(t, keyholeRelief(t, 120, 0.4, nil))
	if s.Keyhole != nil {
		t.Error("a flat relief reports a keyhole")
	}
	for _, c := range s.Checks {
		if len(c.ID) > 6 && c.ID[:6] == "mount-" {
			t.Errorf("a flat relief has check %s", c.ID)
		}
	}
}
