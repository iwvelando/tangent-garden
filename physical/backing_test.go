package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"testing"
)

// The seat across every backing (#759): the skin measured from the
// finished solid over the chamber's whole footprint, a backed lace disk,
// a pre-colored relief's Floor part, and the matrix of reliefs the
// assignment names. Expectations are independent of the cut: heights come
// from the request's design and the steps report, volumes from the
// outlines' areas, and the skin from vertical rays through the mesh.

// laceSeat is a backed lace disk with a seat: the {7,3} star at 120 mm,
// raised 2 mm lines on a 1.6 mm floor.
func laceSeat(k *Mount) LaceSolidRequest {
	q := solidRequest(starLace(4, 400), 120, 2, Raised, RimClean)
	q.Mount = k
	return q
}

func buildLace(t *testing.T, q LaceSolidRequest) *LaceSolid {
	t.Helper()
	s, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func laceCheck(t *testing.T, s *LaceSolid, id string) CheckItem {
	t.Helper()
	for _, c := range s.Checks {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no check %s", id)
	return CheckItem{}
}

// lowestOver is the lowest material top above z0 over the ring's inside,
// from vertical rays through a grid of points inside it: an independent
// reading of the skin at those points.
func lowestOver(m *Mesh, ring []float64, z0 float64) float64 {
	lo, hi := complex(math.Inf(1), math.Inf(1)), complex(math.Inf(-1), math.Inf(-1))
	pts := make([]complex128, len(ring)/2)
	for i := range pts {
		pts[i] = complex(ring[2*i], ring[2*i+1])
		lo = complex(math.Min(real(lo), ring[2*i]), math.Min(imag(lo), ring[2*i+1]))
		hi = complex(math.Max(real(hi), ring[2*i]), math.Max(imag(hi), ring[2*i+1]))
	}
	least := math.Inf(1)
	const n = 24
	for i := 1; i < n; i++ {
		for j := 1; j < n; j++ {
			p := complex(real(lo)+(real(hi)-real(lo))*float64(i)/n, imag(lo)+(imag(hi)-imag(lo))*float64(j)/n)
			if !inPolygon(pts, p) {
				continue
			}
			// The first surface above z0 on the ray up through p.
			first := math.Inf(1)
			for t := 0; t < len(m.T); t += 3 {
				a, b, c := m.vertex(m.T[t]), m.vertex(m.T[t+1]), m.vertex(m.T[t+2])
				d := (b[1]-c[1])*(a[0]-c[0]) + (c[0]-b[0])*(a[1]-c[1])
				if d == 0 {
					continue
				}
				x, y := real(p), imag(p)
				l1 := ((b[1]-c[1])*(x-c[0]) + (c[0]-b[0])*(y-c[1])) / d
				l2 := ((c[1]-a[1])*(x-c[0]) + (a[0]-c[0])*(y-c[1])) / d
				l3 := 1 - l1 - l2
				if l1 < 0 || l2 < 0 || l3 < 0 {
					continue
				}
				if z := l1*a[2] + l2*b[2] + l3*c[2]; z > z0+1e-9 && z < first {
					first = z
				}
			}
			least = math.Min(least, first)
		}
	}
	return least
}

func TestSkinIsMeasuredOverTheWholeChamber(t *testing.T) {
	k := issueSeat(panHead)
	k.Seat = at(0, 0)
	roof := k.Lip + k.Depth
	// The coupon: a block exactly as thick as the backing, so the skin is
	// the seat's own.
	_, r, err := KeyholeCoupon(k, 30, 40, DefaultProfiles()[0])
	if err != nil {
		t.Fatal(err)
	}
	if math.Abs(r.Skin-k.Skin) > 1e-12 {
		t.Errorf("coupon skin %g, want %g", r.Skin, k.Skin)
	}
	// The same block, cut here so the seat's own triangles are known: the
	// skin is the seat's, and a hole through to the back over the chamber,
	// a wall from the bed to the top inside its footprint, leaves none.
	m := couponBlock(k, 30, 40)
	cut, err := cutKeyhole(m, k, DefaultLimits, seatAsk{})
	if err != nil {
		t.Fatal(err)
	}
	if got := skinOver(m, k, cut.seat); math.Abs(got-k.Skin) > 1e-12 {
		t.Errorf("block skin %g, want %g", got, k.Skin)
	}
	// Nothing over the chamber but the seat: no skin at all.
	if got := skinOver(m, k, [2]int{0, len(m.T)}); got != 0 {
		t.Errorf("with only the seat's faces, skin %g, want 0", got)
	}
	// A low face in the corner of the chamber's bounding box, outside its
	// rounded end (the seat's end circle has radius 5 about the seat), is
	// not over the chamber.
	n := int32(len(m.V) / 3)
	m.V = append(m.V, 4.6, 4.6, 1, 4.9, 4.6, 1, 4.9, 4.9, 1)
	m.T = append(m.T, n, n+1, n+2)
	if got := skinOver(m, k, cut.seat); math.Abs(got-k.Skin) > 1e-12 {
		t.Errorf("a face beside the chamber's end changes the skin to %g", got)
	}
	n = int32(len(m.V) / 3)
	m.V = append(m.V, -1, -2, 0, 1, -2, 0, 0, -2, k.backing())
	m.T = append(m.T, n, n+1, n+2)
	if got := skinOver(m, k, cut.seat); math.Abs(got+roof) > 1e-12 {
		t.Errorf("a hole's wall over the chamber leaves skin %g, want %g", got, -roof)
	}

	// A line wider than the chamber, wholly over it: the skin is the
	// line's top above the roof, more than the floor's.
	q := planarRequest(t, PlanarCurve, study("0", "t", -50, 50))
	q.Diameter, q.Grid, q.Design.Line = 120, 0.4, 16
	k = issueSeat(panHead)
	k.Seat = at(0, 0)
	q.Mount = k
	s := buildPlanar(t, q)
	validated(t, s)
	want := s.Levels.Plan - roof
	if math.Abs(s.Keyhole.Skin-want) > 1e-9 || want <= k.Skin {
		t.Errorf("skin under the line %g, want its top %g above the roof", s.Keyhole.Skin, want)
	}
	if rays := lowestOver(s.Solid, s.Keyhole.Seats[0].Chamber, roof) - roof; math.Abs(rays-want) > 1e-9 {
		t.Errorf("rays read the skin as %g, want %g", rays, want)
	}
	if c := planarCheck(t, s, "mount-skin"); c.Value != s.Keyhole.Skin || c.Status != StatusPass {
		t.Errorf("skin check %+v", c)
	}

	// A groove passing half a millimeter beyond the chamber's far end is
	// not over it: the skin is the slab's top above the roof, though the
	// groove's faces lie within the chamber's bounding box. The ellipse's
	// top dips across the chamber's width: the seat clears its lowest
	// point there.
	eq := keyholeRelief(t, 120, 0.4, nil)
	eq.Design.Treatment = Recessed
	k = issueSeat(panHead)
	low := math.Inf(1)
	for _, l := range buildPlanar(t, eq).Centerlines {
		for _, p := range l {
			if math.Abs(real(p)) <= k.Chamber/2+eq.Design.Line && imag(p) > 0 {
				low = math.Min(low, imag(p))
			}
		}
	}
	k.Seat = at(0, low-eq.Design.Line/2-k.Chamber/2-0.5)
	eq.Mount = k
	s = buildPlanar(t, eq)
	want = s.Levels.Rest - roof
	if math.Abs(s.Keyhole.Skin-want) > 1e-9 || s.Levels.Plan >= s.Levels.Rest {
		t.Errorf("skin beside the groove %g, want the slab's %g", s.Keyhole.Skin, want)
	}
	if rays := lowestOver(s.Solid, s.Keyhole.Seats[0].Chamber, roof) - roof; math.Abs(rays-want) > 1e-9 {
		t.Errorf("rays read the skin beside the groove as %g, want %g", rays, want)
	}
}

func TestLaceDiskTakesASeat(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if raceDetector {
		t.Skip("a lace disk build")
	}
	k := issueSeat(nail)
	k.Seat = nil
	q := laceSeat(k)
	s := buildLace(t, q)
	required(t, s)
	r := s.Keyhole
	if r == nil || !s.Mesh.Valid() {
		t.Fatalf("keyhole %v, mesh %+v", r, s.Mesh)
	}
	if r.Backing.Flat != 1.6 || math.Abs(r.Backing.Growth-(k.backing()-1.6)) > 1e-12 {
		t.Errorf("backing %+v", r.Backing)
	}
	// The star is symmetric about the plaque's center: the seat lies on the
	// line up through it, its chamber the suggestion's margin from the rim.
	if math.Abs(r.Seat[0]) > 0.05 || r.Seat[1] <= 0 || !r.Suggested {
		t.Errorf("seat %v, suggested %v", r.Seat, r.Suggested)
	}
	margin := math.Max(WallNeed(q.Profile), q.Diameter/10)
	if r.Clearance.Rim < margin-1e-9 || r.Clearance.Rim > margin+0.5 {
		t.Errorf("rim %g, want %g", r.Clearance.Rim, margin)
	}
	for _, id := range []string{"mount-enter", "mount-depth", "mount-slide", "mount-capture", "mount-rim", "mount-skin", "mount-balance"} {
		if c := laceCheck(t, s, id); !c.Required || c.Status != StatusPass {
			t.Errorf("%s: %+v", id, c)
		}
	}
	// The seat removes exactly its own volume from the relief grown by
	// hand.
	flat := laceSeat(nil)
	flat.Design.Floor = k.backing()
	f := buildLace(t, flat)
	removed := polyArea(r.Seats[0].Opening)*k.Lip + polyArea(r.Seats[0].Chamber)*k.Depth
	if d := f.Mesh.Volume - s.Mesh.Volume; math.Abs(d-removed) > 1e-6*f.Mesh.Volume {
		t.Errorf("removed %g, want %g", d, removed)
	}
	// The settings keep the floor asked for and the seat, and rebuild the
	// same package.
	var back LaceSolidRequest
	if err := json.Unmarshal(s.Settings, &back); err != nil {
		t.Fatal(err)
	}
	if back.Design.Floor != 1.6 || back.Mount == nil || back.Mount.Seat != nil {
		t.Errorf("settings floor %g, mount %+v", back.Design.Floor, back.Mount)
	}
	again := buildLace(t, back)
	if !bytes.Equal(again.Package, s.Package) {
		t.Error("the settings rebuild a different package")
	}
	// Without a seat, the disk is byte for byte what it was.
	plain := buildLace(t, laceSeat(nil))
	var none LaceSolidRequest
	if err := json.Unmarshal(plain.Settings, &none); err != nil || none.Mount != nil || plain.Keyhole != nil {
		t.Errorf("flat settings carry a mount: %s", plain.Settings)
	}
}

func TestLaceSeatUnderAGroove(t *testing.T) {
	// Engraved lace: a groove crosses the chamber, so its floor is the
	// lowest top there, and the skin over the roof is the seat's own.
	k := issueSeat(panHead)
	k.Seat = nil
	q := laceSeat(k)
	q.Design.Treatment = Recessed
	s := buildLace(t, q)
	required(t, s)
	roof := k.Lip + k.Depth
	if math.Abs(s.Keyhole.Skin-k.Skin) > 1e-9 {
		t.Errorf("skin %g, want %g", s.Keyhole.Skin, k.Skin)
	}
	if rays := lowestOver(s.Solid, s.Keyhole.Seats[0].Chamber, roof) - roof; math.Abs(rays-k.Skin) > 1e-9 {
		t.Errorf("rays read the skin as %g, want %g: is a groove over the chamber?", rays, k.Skin)
	}
}

func TestLaceSeatRefusals(t *testing.T) {
	for _, c := range []struct {
		name  string
		edit  func(q *LaceSolidRequest)
		field string
	}{
		{"openwork", func(q *LaceSolidRequest) { q.Design.Floor = 0 }, "mount"},
		{"face down", func(q *LaceSolidRequest) { q.Design.FaceDown = true }, "mount"},
		{"bowl", func(q *LaceSolidRequest) { q.Shape = ShapeBowl }, "mount"},
		{"no consent", func(q *LaceSolidRequest) { q.Mount.Thicken = false }, "mount.thicken"},
		{"bad throat", func(q *LaceSolidRequest) { q.Mount.Throat = 9.6 }, "mount.throat"},
		// The lace's rim conflict: a seat entered where its chamber leaves
		// the disk.
		{"off the rim", func(q *LaceSolidRequest) { q.Mount.Seat = at(0, 58) }, "mount.seat"},
	} {
		k := issueSeat(panHead)
		k.Seat = at(0, 30)
		q := laceSeat(k)
		c.edit(&q)
		_, err := BuildLaceSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: want a refusal of %s, got %v", c.name, c.field, err)
		}
		if c.name == "bowl" && fe != nil && !strings.Contains(fe.Message, "A bowl keeps its curved wall") {
			t.Errorf("bowl refused as %q", fe.Message)
		}
	}
	// Inside the disk, but closer to the rim than the wall: built, and the
	// rim check fails.
	k := issueSeat(panHead)
	k.Seat = at(0, 53.5)
	s := buildLace(t, laceSeat(k))
	if c := laceCheck(t, s, "mount-rim"); c.Status != StatusFail || s.Validated {
		t.Errorf("rim check %s at %g mm, validated %v", c.Status, c.Value, s.Validated)
	}
}

func TestLaceSeatFollowsEveryChange(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if raceDetector {
		t.Skip("six lace disk builds")
	}
	// The suggestion is computed again from each solid: the diameter, the
	// rim, simplification, the chamber's depth and the tiling's family
	// each give the seat their own place or backing.
	k := issueSeat(nail)
	k.Seat = nil
	base := buildLace(t, laceSeat(k))
	for _, c := range []struct {
		name string
		edit func(q *LaceSolidRequest)
		want func(s *LaceSolid) bool
	}{
		{"diameter", func(q *LaceSolidRequest) { q.Diameter = 90 }, func(s *LaceSolid) bool {
			return s.Keyhole.Seat[1] < base.Keyhole.Seat[1]-10
		}},
		{"depth", func(q *LaceSolidRequest) { q.Mount.Depth = 4 }, func(s *LaceSolid) bool {
			return math.Abs(s.Keyhole.Backing.Required-base.Keyhole.Backing.Required-1) < 1e-9
		}},
		{"rim", func(q *LaceSolidRequest) { q.Rim = RimCrop; q.Clip = 0.6 }, func(s *LaceSolid) bool {
			return s.Mesh.Volume != base.Mesh.Volume
		}},
		{"simplify", func(q *LaceSolidRequest) { q.Design.Simplify = true }, func(s *LaceSolid) bool {
			return s.Keyhole != nil
		}},
		{"family", func(q *LaceSolidRequest) { q.Lace.Tiling = "5,4" }, func(s *LaceSolid) bool {
			return s.Mesh.Volume != base.Mesh.Volume
		}},
	} {
		q := laceSeat(k)
		c.edit(&q)
		s := buildLace(t, q)
		r := s.Keyhole
		if r == nil || !c.want(s) {
			t.Errorf("%s: seat %v", c.name, r)
			continue
		}
		// Each is the solid's own: the seat above its own center of mass.
		if r.Drop <= 0 || math.Abs(r.Center[0]-r.Seat[0]) > 0.05 {
			t.Errorf("%s: center %v, seat %v, drop %g", c.name, r.Center, r.Seat, r.Drop)
		}
	}
}

func TestColoredReliefCarriesTheSameSeat(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if raceDetector {
		t.Skip("six stepped relief builds")
	}
	// An asymmetric plaque: the rabbit's levels in a disk off its center,
	// stepped, with the floor and frame in a filament of their own.
	for _, base := range []bool{false, true} {
		plain := stepped(juliaSource(3, 4, 5), 2, false)
		plain.Disk = &PlanarDisk{X: 0.7, Y: 0.1, Radius: 1.1}
		plain.Tolerance = 0.5
		k := issueSeat(panHead)
		k.Seat = nil
		plain.Mount = k
		q := colored(plain, 3, base)
		s := buildFractal(t, q)
		validated(t, s.PlanarSolid)
		r := s.Keyhole
		// The grown floor dominates the mass, so the art moves it little,
		// but the seat follows it off the plaque's center.
		if r == nil || math.Abs(r.Seat[0]) < 0.1 || math.Abs(r.Seat[0]-r.Center[0]) > 1e-6 {
			t.Fatalf("base %v: seat %v, center %v", base, r.Seat, r.Center)
		}
		// The portable package is the mounted, uncolored relief's.
		if !bytes.Equal(s.Package, buildFractal(t, plain).Package) {
			t.Errorf("base %v: pre-coloring changed the core package", base)
		}
		parts, info, _ := readColored(t, s.Project)
		var settings FractalSolidRequest
		if err := json.Unmarshal([]byte(info.Settings), &settings); err != nil || settings.Mount == nil || settings.Colors == nil || settings.Design.Floor != 1.6 {
			t.Errorf("base %v: settings %s", base, info.Settings)
		}
		volume := 0.0
		var floor *Mesh
		for _, p := range parts {
			rep := Check(p.mesh, DefaultLimits)
			if !rep.Closed || !rep.Oriented || rep.Nonmanifold != 0 || rep.Degenerate != 0 {
				t.Errorf("base %v: part %s %+v", base, p.name, rep)
			}
			if p.subtype == "normal_part" {
				volume += rep.Volume
			}
			if p.name == "Floor" {
				floor = p.mesh
			}
		}
		if v := s.Mesh.Volume; math.Abs(volume-v) > 1e-9*v {
			t.Errorf("base %v: the parts' volume %g, the solid's %g", base, volume, v)
		}
		// The Floor part holds the same seat, where the portable solid
		// has it: the roof's corners are the report's chamber outline.
		chamber := map[[2]float64]bool{}
		for i := 0; i+1 < len(r.Seats[0].Chamber); i += 2 {
			chamber[[2]float64{r.Seats[0].Chamber[i], r.Seats[0].Chamber[i+1]}] = true
		}
		roofCorners := 0
		for i := 0; i < len(floor.V); i += 3 {
			if floor.V[i+2] == k.Lip+k.Depth {
				roofCorners++
				if !chamber[[2]float64{floor.V[i], floor.V[i+1]}] {
					t.Fatalf("base %v: a roof corner at (%g, %g) off the report's chamber", base, floor.V[i], floor.V[i+1])
				}
			}
		}
		if roofCorners != len(chamber) {
			t.Errorf("base %v: %d roof corners, the chamber has %d", base, roofCorners, len(chamber))
		}
		// The grown floor, less the opening through the lip and the
		// chamber above it.
		lo, hi := zRange(floor)
		if lo != 0 || math.Abs(hi-k.backing()) > 1e-12 {
			t.Errorf("base %v: floor from %g to %g, want 0 to %g", base, lo, hi, k.backing())
		}
		if a := sectionArea(floor, k.Lip/2); math.Abs(a-(sectionArea(floor, k.backing()-k.Skin/2)-polyArea(r.Seats[0].Opening))) > 1e-6 {
			t.Errorf("base %v: the floor's section through the lip %g", base, a)
		}
		if a := sectionArea(floor, k.Lip+k.Depth/2); math.Abs(a-(sectionArea(floor, k.backing()-k.Skin/2)-polyArea(r.Seats[0].Chamber))) > 1e-6 {
			t.Errorf("base %v: the floor's section through the chamber %g", base, a)
		}
		// Every absolute boundary rises with the backing: the floor's
		// layers, each level's, and the frame's modifier.
		unseated := plain
		unseated.Mount = nil
		flat := buildFractal(t, colored(unseated, 3, base))
		g := r.Backing.Growth
		layersUp := int(math.Round(g / q.Profile.LayerHeight))
		fs, ms := flat.Fractal.Steps, s.Fractal.Steps
		if ms.Floor != fs.Floor+layersUp {
			t.Errorf("base %v: floor ends on layer %d, want %d", base, ms.Floor, fs.Floor+layersUp)
		}
		for i, l := range ms.Levels {
			f := fs.Levels[i]
			if l.Layer != f.Layer+layersUp || l.From != f.From+layersUp || math.Abs(l.Top-f.Top-g) > 1e-9 {
				t.Errorf("base %v: level %d %+v, flat %+v", base, i, l, f)
			}
		}
		// The thicker floor prints in the filament it had: no more changes.
		if mc, fc := s.Fractal.Colors, flat.Fractal.Colors; mc.Changes != fc.Changes {
			t.Errorf("base %v: %d changes, flat %d", base, mc.Changes, fc.Changes)
		}
		fparts, _, _ := readColored(t, flat.Project)
		for i, p := range parts {
			if p.subtype != "modifier_part" {
				continue
			}
			mlo, mhi := zRange(p.mesh)
			flo, fhi := zRange(fparts[i].mesh)
			if math.Abs(mlo-flo-g) > 1e-9 || math.Abs(mhi-fhi-g) > 1e-9 {
				t.Errorf("base %v: modifier %g–%g, flat %g–%g", base, mlo, mhi, flo, fhi)
			}
		}
	}
}

func TestSeatMatrix(t *testing.T) {
	// A filled frame (terraces), a thin recursive island and an engraved
	// study: each validates with its seat, and the skin the rays read over
	// the chamber is the reported one.
	k := issueSeat(panHead)
	k.Seat = nil
	cases := []struct {
		name string
		s    *PlanarSolid
	}{}
	tq := terraced(stepped(juliaSource(3, 4, 5), 2, false))
	tq.Mount = k
	cases = append(cases, struct {
		name string
		s    *PlanarSolid
	}{"terraces", buildFractal(t, tq).PlanarSolid})
	rq := fractalRequest(sierpinski(4, 0.45))
	rq.Mount = k
	cases = append(cases, struct {
		name string
		s    *PlanarSolid
	}{"recursive island", buildFractal(t, rq).PlanarSolid})
	eq := keyholeRelief(t, 120, 0.4, k)
	eq.Design.Treatment = Recessed
	cases = append(cases, struct {
		name string
		s    *PlanarSolid
	}{"engraved", buildPlanar(t, eq)})
	for _, c := range cases {
		s := c.s
		if s.Keyhole == nil || !s.Mesh.Valid() {
			t.Errorf("%s: keyhole %v, mesh %+v", c.name, s.Keyhole, s.Mesh)
			continue
		}
		roof := k.Lip + k.Depth
		if rays := lowestOver(s.Solid, s.Keyhole.Seats[0].Chamber, roof) - roof; rays < s.Keyhole.Skin-1e-9 {
			t.Errorf("%s: rays read %g under the reported skin %g", c.name, rays, s.Keyhole.Skin)
		}
		if c := planarCheck(t, s, "mount-skin"); c.Status != StatusPass {
			t.Errorf("%s: skin %+v", c.Status, c)
		}
	}
}
