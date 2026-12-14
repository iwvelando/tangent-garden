package physical

import (
	"bytes"
	"errors"
	"math"
	"math/cmplx"
	"reflect"
	"testing"
)

// issueSeat is #757's starting seat on a 200 mm relief: a 9.6 mm entry at
// (0, 66) below the seat at (0, 78), a 4.6 mm throat, a 10 mm chamber,
// lip 2, chamber 3 and skin 1.6 mm, with the given fastener, the back
// allowed to thicken.
func issueSeat(f Fastener) *Mount {
	return &Mount{Kind: MountKeyhole, Seat: at(0, 78), Travel: 12,
		Entry: 9.6, Throat: 4.6, Chamber: 10, Lip: 2, Depth: 3, Skin: 1.6, Thicken: true, Fastener: f}
}

// at is a seat's position.
func at(x, y float64) *[2]float64 { return &[2]float64{x, y} }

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
	removed := polyArea(r.Seats[0].Opening)*k.Lip + polyArea(r.Seats[0].Chamber)*k.Depth
	if d := f.Mesh.Volume - s.Mesh.Volume; math.Abs(d-removed) > 1e-6*f.Mesh.Volume {
		t.Errorf("removed volume %.6f, want %.6f", d, removed)
	}
	// Sections: the opening through the lip, the chamber above it, the
	// skin whole.
	whole := sectionArea(s.Solid, 6)
	for _, c := range []struct {
		z    float64
		want float64
	}{{1, polyArea(r.Seats[0].Opening)}, {3.5, polyArea(r.Seats[0].Chamber)}, {5.8, 0}} {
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

// cutsCleanly builds q, whose mount has a seat, and the same relief
// thickened by hand with a flat back: the seat's solid must be valid and
// short of the flat one by exactly the seat's volume.
func cutsCleanly(t *testing.T, q PlanarSolidRequest) *PlanarSolid {
	t.Helper()
	s, err := BuildPlanarSolid(q, DefaultLimits)
	if err != nil {
		t.Fatalf("seat at %v turned %g: %v", q.Mount.Seat, q.Mount.Turn, err)
	}
	if !s.Mesh.Valid() {
		t.Fatalf("seat at %v turned %g: mesh not valid: %+v", q.Mount.Seat, q.Mount.Turn, s.Mesh)
	}
	flat := q
	flat.Mount = nil
	flat.Design.Floor = s.Keyhole.Backing.Total
	f := buildPlanar(t, flat)
	k, r := q.Mount, s.Keyhole
	removed := polyArea(r.Seats[0].Opening)*k.Lip + polyArea(r.Seats[0].Chamber)*k.Depth
	if d := f.Mesh.Volume - s.Mesh.Volume; math.Abs(d-removed) > 1e-6*f.Mesh.Volume {
		t.Errorf("seat at %v turned %g: removed volume %.6f, want %.6f", q.Mount.Seat, q.Mount.Turn, d, removed)
	}
	return s
}

func TestKeyholeCutsBesideAnyEdge(t *testing.T) {
	// The chamber 1.5 to 5 mm inside a 120 mm disk's edge, beside it as
	// well as above: the seat is cut wherever the chamber lies inside the
	// back, and the rim check judges the wall.
	wall := WallNeed(keyholeRelief(t, 120, 0.4, nil).Profile)
	for _, c := range []struct {
		x, y, turn float64
	}{
		{0, 53.5, 0}, {50, 0, 0}, {52, 0, 0}, {53.5, 0, 0}, {-53.5, 0, 0},
		{0, 52, 90}, {53.5, 0, 90}, {30, 40, -30},
	} {
		q := keyholeRelief(t, 120, 0.4, issueSeat(panHead))
		q.Mount.Seat, q.Mount.Turn = at(c.x, c.y), c.turn
		s := cutsCleanly(t, q)
		rim := s.Keyhole.Clearance.Rim
		if ch := planarCheck(t, s, "mount-rim"); ch.Status != pass(rim >= wall) {
			t.Errorf("(%g, %g) turned %g: rim check %s at %g mm", c.x, c.y, c.turn, ch.Status, rim)
		}
	}
}

func TestKeyholeChamberBarelyWiderThanTheEntry(t *testing.T) {
	// A lip narrower than the outlines' sag: a fit of a few thousandths
	// of a millimeter. The chamber's polygon must still surround the
	// opening, and the seat be cut.
	for _, w := range []float64{9.61, 9.605, 9.601} {
		k := issueSeat(panHead)
		k.Chamber = w
		open, chamber, _ := keyholeOutlines(k)
		for _, p := range open {
			if !inPolygon(chamber, p) {
				t.Fatalf("chamber %g: opening point %v outside the chamber", w, p)
			}
		}
		q := keyholeRelief(t, 120, 0.4, k)
		q.Mount.Seat = at(0, 30)
		cutsCleanly(t, q)
	}
}

func TestKeyholeKeepsArtRelativeHeights(t *testing.T) {
	flat := buildPlanar(t, keyholeRelief(t, 120, 0.4, nil))
	for _, turn := range []float64{0, 90} {
		k := issueSeat(nail)
		k.Seat, k.Turn = at(0, 38), turn
		if turn == 90 {
			k.Seat = at(38, 0)
		}
		keepsHeights(t, flat, buildPlanar(t, keyholeRelief(t, 120, 0.4, k)), k)
	}
}

// keepsHeights compares a mounted relief's tops with the flat relief's.
func keepsHeights(t *testing.T, flat, s *PlanarSolid, k *Mount) {
	t.Helper()
	// The bed orientation is the art's, whatever the turn on the wall.
	if s.Mesh.Min[0] != flat.Mesh.Min[0] || s.Mesh.Max[1] != flat.Mesh.Max[1] {
		t.Errorf("turn %g: the mounted relief's footprint %v–%v, the flat one's %v–%v", k.Turn, s.Mesh.Min, s.Mesh.Max, flat.Mesh.Min, flat.Mesh.Max)
	}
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
	lip := polyArea(s.Keyhole.Seats[0].Chamber) - polyArea(s.Keyhole.Seats[0].Opening)
	if b := s.Mesh.Up[k.Lip]; math.Abs(b-lip) > 1e-6 {
		t.Errorf("lip top %.6f mm², want %.6f", b, lip)
	}
}

func TestKeyholeEngravedReliefKeepsItsSkin(t *testing.T) {
	// A groove passes over the seat: its floor is the lowest top, and the
	// skin above the roof is the floor less the seat. The seat lies on the
	// ellipse's top, where the flat relief's centerline crosses x = 0.
	q := keyholeRelief(t, 120, 0.4, nil)
	q.Design.Treatment = Recessed
	top := math.Inf(-1)
	for _, l := range buildPlanar(t, q).Centerlines {
		for _, p := range l {
			if math.Abs(real(p)) < 1 {
				top = math.Max(top, imag(p))
			}
		}
	}
	q.Mount = issueSeat(panHead)
	q.Mount.Seat = at(0, top)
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
	s := buildPlanar(t, keyholeRelief(t, 120, 0.4, func() *Mount { k.Seat = at(0, 38); return k }()))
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
		{func(q *PlanarSolidRequest) { q.Mount.Seat = at(0, 58) }, "mount.seat"},
		{func(q *PlanarSolidRequest) { q.Mount.Thicken = false }, "mount.thicken"},
		{func(q *PlanarSolidRequest) { q.Design.FaceDown = true }, "mount"},
		{func(q *PlanarSolidRequest) { q.Mount.Turn = math.Inf(1) }, "mount.turn"},
	} {
		q := keyholeRelief(t, 120, 0.4, issueSeat(panHead))
		q.Mount.Seat = at(0, 38)
		c.edit(&q)
		_, err := BuildPlanarSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("want a refusal of %s, got %v", c.field, err)
		}
	}
	// A plaque too small for the suggested seat.
	q := keyholeRelief(t, 20, 0.2, issueSeat(panHead))
	q.Mount.Seat = nil
	_, err := BuildPlanarSolid(q, DefaultLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "mount" || fe.Message != "The plaque is too small for this seat: a larger plaque, a shorter slide or a smaller fastener fits." {
		t.Errorf("a 20 mm plaque with a suggested seat: %v", err)
	}
	// Near the rim: built, but the rim check fails.
	q = keyholeRelief(t, 120, 0.4, issueSeat(panHead))
	q.Mount.Seat = at(0, 53.5)
	s := buildPlanar(t, q)
	if c := planarCheck(t, s, "mount-rim"); c.Status != StatusFail {
		t.Errorf("rim check %s at %g mm", c.Status, c.Value)
	}
	if s.Validated {
		t.Error("validated with the chamber within the wall of the rim")
	}
	// A skin under the profile's floor: built, the skin check fails.
	q = keyholeRelief(t, 120, 0.4, issueSeat(panHead))
	q.Mount.Seat = at(0, 38)
	q.Mount.Skin = 1
	s = buildPlanar(t, q)
	if c := planarCheck(t, s, "mount-skin"); c.Status != StatusFail || c.Value != 1 {
		t.Errorf("skin check %s at %g mm", c.Status, c.Value)
	}
}

func TestKeyholeSettingsKeepTheFloorAsked(t *testing.T) {
	k := issueSeat(nail)
	k.Seat = at(0, 38)
	s := buildPlanar(t, keyholeRelief(t, 120, 0.4, k))
	q, err := ParsePlanarSolidRequest(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if q.Design.Floor != 1.6 || q.Mount == nil || !reflect.DeepEqual(*q.Mount, *k) {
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
	want := 30*40*6.6 - polyArea(r.Seats[0].Opening)*k.Lip - polyArea(r.Seats[0].Chamber)*k.Depth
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
	// Upright and turned a quarter on the wall, the seat at the same
	// place in the wall's frame: (along, z) about the seat are the same.
	for _, turn := range []float64{0, 90} {
		k := issueSeat(panHead)
		k.Seat, k.Turn = at(0, 38), turn
		if turn == 90 {
			k.Seat = at(38, 0)
		}
		cutawayAt(t, turn, buildPlanar(t, keyholeRelief(t, 120, 0.4, k)).Keyhole.Seats[0].Cutaway)
	}
}

func cutawayAt(t *testing.T, turn float64, cut []KeyholeSection) {
	t.Helper()
	if len(cut) != 2 || cut[0].Offset != 0 || math.Abs(cut[1].Offset-2.8) > 1e-12 {
		t.Fatalf("turn %g: cutaway planes %+v, want offsets 0 and 2.8 (halfway from the throat's edge to the head's)", turn, cut)
	}
	// Clipped to the seat's neighborhood.
	for _, c := range cut {
		for _, l := range c.Loops {
			for i := 0; i < len(l); i += 2 {
				if math.Abs(l[i]) > keyholeWindow+1e-9 {
					t.Fatalf("turn %g: section point %g mm along, outside ±%g", turn, l[i], float64(keyholeWindow))
				}
			}
		}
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
		{-6, 1, false}, {-2, 1, false}, {-2, 4.9, false}, {-2, 5.1, true},
		{-18, 1, true}, {5.1, 3, true}, {4.9, 3, false}, {-38, 3, true},
	} {
		if got := inside(cut[0].Loops, c.y, c.z); got != c.want {
			t.Errorf("turn %g: throat section at (%g, %g): material %v, want %v", turn, c.y, c.z, got, c.want)
		}
	}
	// Through the lip: the lip under the seat and along the throat, the
	// entry open through it, the chamber above.
	for _, c := range []struct {
		y, z float64
		want bool
	}{
		{-2, 1, true}, {-6, 1, true}, {-12, 1, false}, {-2, 3, false}, {-12, 3, false}, {-2, 5.1, true},
	} {
		if got := inside(cut[1].Loops, c.y, c.z); got != c.want {
			t.Errorf("turn %g: lip section at (%g, %g): material %v, want %v", turn, c.y, c.z, got, c.want)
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

// polyCentroid is a flat x, y list's centroid, by the shoelace formula.
func polyCentroid(xy []float64) complex128 {
	var cx, cy float64
	n := len(xy) / 2
	for k := range n {
		j := (k + 1) % n
		c := xy[2*k]*xy[2*j+1] - xy[2*j]*xy[2*k+1]
		cx += (xy[2*k] + xy[2*j]) * c
		cy += (xy[2*k+1] + xy[2*j+1]) * c
	}
	a := 6 * polyArea(xy)
	return complex(cx/a, cy/a)
}

func TestCenterOfMassOfTheCoupon(t *testing.T) {
	// The box less the opening's prism up to the lip and the chamber's
	// above it, each about its own centroid.
	k := issueSeat(panHead)
	m, r, err := KeyholeCoupon(k, 30, 40, DefaultProfiles()[0])
	if err != nil {
		t.Fatal(err)
	}
	c, v := centerOfMass(m)
	B := k.Lip + k.Depth + k.Skin
	vo, vc := polyArea(r.Seats[0].Opening)*k.Lip, polyArea(r.Seats[0].Chamber)*k.Depth
	go_, gc := polyCentroid(r.Seats[0].Opening), polyCentroid(r.Seats[0].Chamber)
	box := 30 * 40 * B
	want := [3]float64{
		(box*0 - vo*real(go_) - vc*real(gc)) / (box - vo - vc),
		(box*72 - vo*imag(go_) - vc*imag(gc)) / (box - vo - vc),
		(box*B/2 - vo*k.Lip/2 - vc*(k.Lip+k.Depth/2)) / (box - vo - vc),
	}
	if math.Abs(v-(box-vo-vc)) > 1e-9*box {
		t.Errorf("volume %.9g, want %.9g", v, box-vo-vc)
	}
	for i := range 3 {
		if math.Abs(c[i]-want[i]) > 1e-9 {
			t.Errorf("center %v, want %v", c, want)
		}
	}
}

func TestKeyholeSuggestsASeatAboveTheCenterOfMass(t *testing.T) {
	// The ellipse drawn off the plaque's center, so that its lines pull
	// the center of mass aside; hung upright, turned a quarter and turned
	// back a twelfth.
	for _, turn := range []float64{0, 90, -30} {
		k := issueSeat(panHead)
		k.Seat, k.Turn = nil, turn
		q := keyholeRelief(t, 120, 0.4, k)
		q.Disk = &PlanarDisk{X: -15, Y: 10, Radius: 70}
		s := buildPlanar(t, q)
		validated(t, s)
		r := s.Keyhole
		th := turn * math.Pi / 180
		u := complex(math.Sin(th), math.Cos(th))
		if math.Abs(r.Up[0]-real(u)) > 1e-12 || math.Abs(r.Up[1]-imag(u)) > 1e-12 {
			t.Errorf("turn %g: up %v, want %v", turn, r.Up, u)
		}
		if !r.Suggested || r.Seat != r.Suggestion {
			t.Errorf("turn %g: seat %v not the suggestion %v", turn, r.Seat, r.Suggestion)
		}
		seat := complex(r.Seat[0], r.Seat[1])
		// The anchor: the shank's axis resting at the throat's end.
		anchor := seat + complex((k.Throat-k.Fastener.Shank)/2, 0)*u
		if cmplxAbs(complex(r.Anchor[0], r.Anchor[1])-anchor) > 1e-12 {
			t.Errorf("turn %g: anchor %v, want %v", turn, r.Anchor, anchor)
		}
		// The entry Travel below the seat, down the wall.
		if e := complex(r.Seats[0].Entry[0], r.Seats[0].Entry[1]); cmplxAbs(e-(seat-complex(k.Travel, 0)*u)) > 1e-12 {
			t.Errorf("turn %g: entry %v", turn, e)
		}
		// Hung from the anchor, the final solid's center of mass lies below
		// it: the seat's own void turns it by far less than a degree.
		c := complex(r.Center[0], r.Center[1])
		v := c - anchor
		along := real(v)*real(u) + imag(v)*imag(u)
		side := real(v)*imag(u) - imag(v)*real(u)
		if along >= 0 || math.Abs(r.Drop+along) > 1e-9 {
			t.Errorf("turn %g: the center of mass %g mm along the wall from the anchor, drop %g", turn, along, r.Drop)
		}
		if tilt := math.Atan2(side, -along) * 180 / math.Pi; math.Abs(r.Tilt-tilt) > 1e-9 || math.Abs(tilt) > 0.05 {
			t.Errorf("turn %g: tilt %g°, want %g° and under 0.05°", turn, r.Tilt, tilt)
		}
		// Off-center art: the center of mass is not the plaque's.
		if cmplxAbs(c) < 0.1 {
			t.Errorf("turn %g: center of mass %v at the plaque's center", turn, c)
		}
		// The chamber's far end lies the suggestion's margin inside the
		// edge: the larger of the wall and a tenth of the diameter.
		margin := math.Max(WallNeed(q.Profile), q.Diameter/10)
		if rim := r.Clearance.Rim; rim < margin-1e-9 || rim > margin+0.5 {
			t.Errorf("turn %g: rim %g mm, want %g to %g", turn, rim, margin, margin+0.5)
		}
		if b := planarCheck(t, s, "mount-balance"); b.Status != StatusPass {
			t.Errorf("turn %g: balance %s", turn, b.Status)
		}
	}
}

func cmplxAbs(z complex128) float64 { return math.Hypot(real(z), imag(z)) }

func TestKeyholeExplainsTiltAndBalance(t *testing.T) {
	// The ellipse centered: its center of mass lies at the plaque's
	// center, but for the seat's own void.
	for _, c := range []struct {
		x, y    float64
		tilt    float64 // degrees, clockwise from the front
		balance Status
		level   Status
	}{
		// 20 mm right of the center line, 38.55 mm above it: the relief
		// turns counterclockwise until the center of mass hangs below.
		{20, 38, -math.Atan2(20, 38.55) * 180 / math.Pi, StatusPass, StatusWarn},
		{-20, 38, math.Atan2(20, 38.55) * 180 / math.Pi, StatusPass, StatusWarn},
		// Below the center of mass: it turns over.
		{0, -38, 180, StatusFail, StatusWarn},
	} {
		k := issueSeat(panHead)
		k.Seat = at(c.x, c.y)
		s := buildPlanar(t, keyholeRelief(t, 120, 0.4, k))
		r := s.Keyhole
		if r.Suggested {
			t.Errorf("(%g, %g): an entered seat reported as suggested", c.x, c.y)
		}
		if math.Abs(math.Abs(r.Tilt)-math.Abs(c.tilt)) > 0.2 || c.tilt != 180 && r.Tilt*c.tilt <= 0 {
			t.Errorf("(%g, %g): tilt %g°, want about %g°", c.x, c.y, r.Tilt, c.tilt)
		}
		if b := planarCheck(t, s, "mount-balance"); b.Status != c.balance {
			t.Errorf("(%g, %g): balance %s, want %s", c.x, c.y, b.Status, c.balance)
		}
		if l := planarCheck(t, s, "mount-tilt"); l.Status != c.level || l.Required {
			t.Errorf("(%g, %g): tilt check %s (required %v), want a %s note", c.x, c.y, l.Status, l.Required, c.level)
		}
		if s.Validated != (c.balance == StatusPass) {
			t.Errorf("(%g, %g): validated %v", c.x, c.y, s.Validated)
		}
		// The suggestion is reported beside an entered seat.
		if r.Suggestion[0] == 0 && r.Suggestion[1] == 0 {
			t.Errorf("(%g, %g): no suggestion", c.x, c.y)
		}
	}
}

func TestKeyholeThickensOnlyWithConsent(t *testing.T) {
	// Without consent a floor thinner than the seat's backing is refused,
	// naming the numbers; a floor already thick enough needs none.
	q := keyholeRelief(t, 120, 0.4, issueSeat(panHead))
	q.Mount.Seat, q.Mount.Thicken = at(0, 38), false
	_, err := BuildPlanarSolid(q, DefaultLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "mount.thicken" || fe.Message != "The seat needs a 6.6 mm back, 5 mm more than the floor: allow the back to thicken, or lower the lip, depth or skin." {
		t.Fatalf("got %v", err)
	}
	q.Design.Floor = 6.6
	s := buildPlanar(t, q)
	if s.Keyhole.Backing.Growth != 0 || s.Keyhole.Backing.Added != -s.Keyhole.Removed {
		t.Errorf("backing %+v, removed %g", s.Keyhole.Backing, s.Keyhole.Removed)
	}
	// Thickened: the added material is the back's area times the growth,
	// less the seat.
	q.Design.Floor, q.Mount.Thicken = 1.6, true
	s = buildPlanar(t, q)
	flat := buildPlanar(t, keyholeRelief(t, 120, 0.4, nil))
	if d := s.Mesh.Volume - flat.Mesh.Volume; math.Abs(d-s.Keyhole.Backing.Added) > 1e-6*flat.Mesh.Volume {
		t.Errorf("added %g mm³, the meshes differ by %g", s.Keyhole.Backing.Added, d)
	}
}

func TestKeyholeOnAFractalRelief(t *testing.T) {
	// A recursive figure's relief takes a seat as a study's does, and so
	// does a stepped one, pre-colored or not.
	q := fractalRequest(sierpinski(3, 0.5))
	k := issueSeat(nail)
	k.Seat = nil
	q.Mount = k
	s := buildFractal(t, q)
	if s.Keyhole == nil || !s.Mesh.Valid() {
		t.Fatalf("keyhole %v, mesh %+v", s.Keyhole, s.Mesh)
	}
	validated(t, s.PlanarSolid)
	// A stepped contour relief: the seat's skin lies under the floor's top,
	// the lowest of its tops.
	q = stepped(juliaSource(3, 4, 5), 2, false)
	q.Mount = k
	s = buildFractal(t, q)
	validated(t, s.PlanarSolid)
	if math.Abs(s.Keyhole.Skin-k.Skin) > 1e-12 {
		t.Errorf("stepped relief's skin %g, want %g", s.Keyhole.Skin, k.Skin)
	}
	// Pre-colored, the same seat (TestColoredReliefCarriesTheSameSeat).
	c := buildFractal(t, colored(q, 2, false))
	validated(t, c.PlanarSolid)
	if c.Keyhole == nil || c.Keyhole.Seat != s.Keyhole.Seat {
		t.Errorf("pre-colored seat %v, plain %v", c.Keyhole, s.Keyhole)
	}
}

func TestSuggestSeatStepsDownUntilTheMarginHolds(t *testing.T) {
	// A round back, its center of mass off to the right: the line up the
	// wall leaves the back where the edge slopes, so the chamber's side
	// nears the edge before its end does, and the seat must step down.
	var edge []complex128
	for i := range 720 {
		edge = append(edge, cmplx.Rect(60, 2*math.Pi*float64(i)/720))
	}
	k := issueSeat(panHead)
	k.Seat = nil
	for _, c := range []struct {
		at     complex128
		turn   float64
		margin float64
	}{{30, 0, 12}, {complex(-20, 25), 30, 6}, {complex(0, -35), -90, 2}} {
		k.Turn = c.turn
		s := suggestSeat(k, edge, c.at, c.margin, chamberOf, k.Chamber/2)
		placed := *k
		placed.Seat = at(real(s), imag(s))
		_, chamber, _ := keyholeOutlines(&placed)
		if rim := rimOf(chamber, edge); rim < c.margin-1e-9 || rim > c.margin+1e-3 {
			t.Errorf("%v turned %g: rim %g, want %g to %g more", c.at, c.turn, rim, c.margin, 1e-3)
		}
		// Up the wall from the center of mass.
		v := (s - c.at) * cmplx.Conj(cmplx.Rect(1, -c.turn*math.Pi/180))
		if math.Abs(real(v)) > 1e-9 || imag(v) <= 0 {
			t.Errorf("%v turned %g: seat %v lies %v from the center of mass in the wall's frame", c.at, c.turn, s, v)
		}
	}
}
