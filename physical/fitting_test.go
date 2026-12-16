package physical

import (
	"encoding/json"
	"errors"
	"math"
	"math/cmplx"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// The bonded hanger (#763). Expectations come from the fixture's own
// numbers: the seat's stack, the plate's rectangle, the pads' circles
// and the plaque's disk, never from the code that places the parts.

// bondedSeat is the workshop's bonded hanger for a fastener: the #758
// seat's defaults (0.5 mm of fit a side, a 10 mm slide, a 2 mm lip, a
// 1.6 mm skin, a 1 mm window and 0.2 mm of sag, the depth up to a 0.2 mm
// layer boundary), suggested, with a 0.2 mm bond and 20 mm spacers.
func bondedSeat(f Fastener) *Mount {
	const a, lip, window, sag, layer = 0.5, 2.0, 1.0, 0.2, 0.2
	top := lip + f.HeadHeight + window + sag
	roof := layer + math.Ceil((top-layer)/layer-1e-6)*layer
	return &Mount{Kind: MountBonded, Travel: 10, Entry: f.Head + 2*a, Throat: f.Shank + 2*a, Chamber: f.Head + 4*a,
		Lip: lip, Depth: math.Round((roof-lip)*1e9) / 1e9, Skin: 1.6, Sag: sag, Fastener: f,
		Bond: 0.2, Pads: &Pads{Size: 20}}
}

// kitPart is one object of a kit's package: its mesh as the package
// holds it, in the assembled frame, and its build item's translation.
type kitPart struct {
	name  string
	mesh  *Mesh
	print [3]float64
}

// readKit reopens a kit's package with the repository's reader.
func readKit(t *testing.T, pkg []byte) ([]kitPart, ReadInfo) {
	t.Helper()
	if len(pkg) == 0 {
		t.Fatal("no kit package")
	}
	_, info, err := Read3MF(pkg)
	if err != nil {
		t.Fatal(err)
	}
	if info.Unit != "millimeter" {
		t.Errorf("unit %q", info.Unit)
	}
	byID := map[int]ReadObject{}
	for _, o := range info.Objects {
		byID[o.ID] = o
	}
	var out []kitPart
	for _, it := range info.Items {
		o := byID[it.Object]
		f := strings.Fields(it.Transform)
		if len(f) != 12 || f[0] != "1" || f[4] != "1" || f[8] != "1" {
			t.Fatalf("%s: transform %q is not a translation", o.Name, it.Transform)
		}
		var tr [3]float64
		for i := range 3 {
			tr[i], _ = strconv.ParseFloat(f[9+i], 64)
		}
		out = append(out, kitPart{o.Name, o.Mesh, tr})
	}
	return out, info
}

// bounds are a mesh's least and greatest coordinates.
func bounds(m *Mesh) (lo, hi vec3) {
	lo, hi = vec3{math.Inf(1), math.Inf(1), math.Inf(1)}, vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for i := 0; i < len(m.V); i += 3 {
		for k := range 3 {
			lo[k], hi[k] = math.Min(lo[k], m.V[i+k]), math.Max(hi[k], m.V[i+k])
		}
	}
	return lo, hi
}

func checkOf(t *testing.T, cs []CheckItem, id string) CheckItem {
	t.Helper()
	for _, c := range cs {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no check %s", id)
	return CheckItem{}
}

// toWall is a point's place on the wall about the anchor, turned and
// tilted as the report says the plaque hangs.
func toWall(r *KeyholeReport, p [2]float64) [2]float64 {
	u := complex(r.Up[0], r.Up[1])
	v := (complex(p[0], p[1]) - complex(r.Anchor[0], r.Anchor[1])) * cmplx.Conj(u*-1i)
	v *= cmplx.Rect(1, -r.Tilt*math.Pi/180)
	return [2]float64{real(v), imag(v)}
}

func TestBondedHangerKeepsThePlaque(t *testing.T) {
	flat := buildPlanar(t, keyholeRelief(t, 200, 0.5, nil))
	k := bondedSeat(panHead)
	s := buildPlanar(t, keyholeRelief(t, 200, 0.5, k))
	validated(t, s)
	if !slices.Equal(s.Solid.V, flat.Solid.V) || !slices.Equal(s.Solid.T, flat.Solid.T) {
		t.Fatal("the bonded hanger changed the plaque's mesh")
	}
	r := s.Keyhole
	if r == nil || r.Bonded == nil {
		t.Fatal("no bonded report")
	}
	// The floor stays 1.6 mm; only the comparison grows it.
	B := k.Lip + k.Depth + k.Skin
	if r.Backing.Total != 1.6 || r.Backing.Growth != 0 || r.Backing.Added != 0 || r.Backing.Required != B {
		t.Errorf("backing %+v, want the 1.6 mm floor kept and %g required by the hanger", r.Backing, B)
	}
	var settings PlanarSolidRequest
	if err := json.Unmarshal(s.Settings, &settings); err != nil || settings.Mount == nil || settings.Mount.Kind != MountBonded || settings.Design.Floor != 1.6 {
		t.Errorf("settings %s do not record the hanger and floor", s.Settings)
	}
	// The plaque's package holds the flat geometry.
	m, _, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	fm, _, _ := Read3MF(flat.Package)
	if !slices.Equal(m.V, fm.V) || !slices.Equal(m.T, fm.T) {
		t.Error("the plaque's package differs from the flat plaque's")
	}
	if flat.Fitting != nil {
		t.Error("a flat plaque has a kit")
	}
}

func TestBondedHangerIsTheSeatInAPlate(t *testing.T) {
	k := bondedSeat(panHead)
	s := buildPlanar(t, keyholeRelief(t, 200, 0.5, k))
	r := s.Keyhole
	parts, info := readKit(t, s.Fitting)
	if len(parts) != 3 || parts[0].name != "Hanger" || parts[1].name != "Left spacer" || parts[2].name != "Right spacer" {
		t.Fatalf("kit objects %v", parts)
	}
	B := k.Lip + k.Depth + k.Skin // 7.2 mm
	hanger := r.Bonded.Parts[0]
	// The fit sample's size: the chamber and travel are small, so 30 × 40.
	if math.Abs(hanger.Area-1200) > 1e-6 || hanger.Height != B {
		t.Errorf("hanger area %g height %g, want 1200 and %g", hanger.Area, hanger.Height, B)
	}
	h := parts[0].mesh
	if mr := Check(h, DefaultLimits); !mr.Valid() {
		t.Fatalf("hanger mesh not valid: %+v", mr)
	}
	// Assembled, the hanger hangs below the back by the bond, its wall face
	// B lower; printed, it stands on its wall face.
	lo, hi := bounds(h)
	if math.Abs(hi[2]+k.Bond) > 1e-9 || math.Abs(lo[2]+k.Bond+B) > 1e-9 {
		t.Errorf("hanger from z %g to %g, want %g to %g", lo[2], hi[2], -k.Bond-B, -k.Bond)
	}
	if math.Abs(lo[2]+parts[0].print[2]) > 1e-9 {
		t.Errorf("printed, the hanger's wall face is at z %g", lo[2]+parts[0].print[2])
	}
	wall := lo[2]
	// Sections from the wall face: the lip, the chamber, the skin.
	R, tt := k.Entry/2, k.Throat/2
	overlap := tt*math.Sqrt(R*R-tt*tt) + R*R*math.Asin(tt/R)
	opening := math.Pi*R*R + 2*tt*k.Travel + math.Pi*tt*tt/2 - overlap
	chamber := k.Chamber*k.Travel + math.Pi*k.Chamber*k.Chamber/4
	for _, c := range []struct {
		z, want, tol float64
	}{
		{1, 1200 - opening, 0.01 * 40},
		{k.Lip + k.Depth/2, 1200 - chamber, 0.01 * 40},
		{B - 0.1, 1200, 1e-6},
	} {
		if got := sectionArea(h, wall+c.z); math.Abs(got-c.want) > c.tol {
			t.Errorf("section %g mm from the wall face: %g mm², want %g", c.z, got, c.want)
		}
	}
	// Support-free on its wall face: every face turned down is the wall
	// face or the chamber's roof, which lies over the chamber.
	_, ch, _ := keyholeOutlines(placedMount(k, r))
	for i := 0; i < len(h.T); i += 3 {
		a, b, c := h.vertex(h.T[i]), h.vertex(h.T[i+1]), h.vertex(h.T[i+2])
		if b.sub(a).cross(c.sub(a))[2] >= -1e-12 {
			continue
		}
		z := a[2] - wall
		if a[2] != b[2] || a[2] != c[2] || (math.Abs(z) > 1e-9 && math.Abs(z-k.Lip-k.Depth) > 1e-9) {
			t.Fatalf("a face turned down at z %g, %g, %g from the wall face", a[2]-wall, b[2]-wall, c[2]-wall)
		}
		if z > 1e-9 {
			mid := complex((a[0]+b[0]+c[0])/3, (a[1]+b[1]+c[1])/3)
			if !inPolygon(ch, mid) {
				t.Fatalf("a roof face at %v lies outside the chamber", mid)
			}
		}
	}
	// The record names the kit and says how to return each part.
	var rec struct {
		Kind  string `json:"kind"`
		Bond  float64
		Parts []struct {
			Name  string     `json:"name"`
			Print [3]float64 `json:"print"`
		} `json:"parts"`
	}
	if err := json.Unmarshal([]byte(info.Assembly), &rec); err != nil || rec.Kind != "bonded-hanger" || len(rec.Parts) != 3 || rec.Bond != k.Bond {
		t.Fatalf("assembly record %s", info.Assembly)
	}
	// Every part lies on the bed, apart from the others, within the
	// printer's envelope.
	var placed [][2]vec3
	vol := 0.0
	for i, p := range parts {
		if rec.Parts[i].Print != p.print {
			t.Errorf("%s: record print %v, item %v", p.name, rec.Parts[i].Print, p.print)
		}
		lo, hi := bounds(p.mesh)
		for k := range 3 {
			lo[k] += p.print[k]
			hi[k] += p.print[k]
		}
		if math.Abs(lo[2]) > 1e-9 || lo[0] < 0 || lo[1] < 0 {
			t.Errorf("%s printed from %v to %v", p.name, lo, hi)
		}
		for _, q := range placed {
			if lo[0] < q[1][0] && q[0][0] < hi[0] && lo[1] < q[1][1] && q[0][1] < hi[1] {
				t.Errorf("%s overlaps another part on the bed", p.name)
			}
		}
		placed = append(placed, [2]vec3{lo, hi})
		_, v := centerOfMass(p.mesh)
		vol += v
		if math.Abs(v-r.Bonded.Parts[i].Volume) > 1e-6*v {
			t.Errorf("%s volume %g, report %g", p.name, v, r.Bonded.Parts[i].Volume)
		}
	}
	if math.Abs(vol-r.Bonded.Kit) > 1e-6*vol {
		t.Errorf("kit volume %g, report %g", vol, r.Bonded.Kit)
	}
	// The hanger's checks are the seat's, on the plate.
	for _, id := range []string{"mount-enter", "mount-depth", "mount-slide", "mount-capture", "mount-rim", "mount-skin", "mount-balance"} {
		if c := planarCheck(t, s, id); c.Status != StatusPass {
			t.Errorf("%s: %s %s", id, c.Status, c.Detail)
		}
	}
	if c := planarCheck(t, s, "mount-skin"); math.Abs(c.Value-k.Skin) > 1e-9 {
		t.Errorf("skin %g, want the plate's %g", c.Value, k.Skin)
	}
}

func TestBondedSpacersMatchTheStandoff(t *testing.T) {
	k := bondedSeat(panHead)
	s := buildPlanar(t, keyholeRelief(t, 200, 0.5, k))
	r := s.Keyhole
	b := r.Bonded
	B := k.Lip + k.Depth + k.Skin
	window := k.Depth - k.Sag - k.Fastener.HeadHeight // 1 mm
	// The head holds the hanger's wall face half the window off the wall,
	// so the spacers stand that much taller than the hanger.
	if math.Abs(b.Offset-window/2) > 1e-9 || math.Abs(b.Matched-(B+window/2)) > 1e-9 {
		t.Errorf("offset %g, matched %g, want %g and %g", b.Offset, b.Matched, window/2, B+window/2)
	}
	if math.Abs(b.Gap-(window/2+B+k.Bond)) > 1e-9 {
		t.Errorf("gap %g, want %g", b.Gap, window/2+B+k.Bond)
	}
	left, right := b.Parts[1], b.Parts[2]
	for _, p := range []BondedPart{left, right} {
		if p.Height != b.Matched {
			t.Errorf("%s height %g, want %g", p.Name, p.Height, b.Matched)
		}
		// A 20 mm disk, inscribed: short of π·10² by at most the sag along
		// its perimeter.
		if p.Area > 100*math.Pi || p.Area < 100*math.Pi-20*math.Pi*keyholeSag {
			t.Errorf("%s area %g", p.Name, p.Area)
		}
		if math.Abs(p.Contact-p.Area) > 1e-6*p.Area {
			t.Errorf("%s contact %g of %g", p.Name, p.Contact, p.Area)
		}
		// Inside the plaque's 100 mm radius by the suggestion's margin, a
		// tenth of the diameter.
		c := complex(p.Center[0], p.Center[1])
		if d := 100 - cmplx.Abs(c) - 10; d < 20-0.05 {
			t.Errorf("%s %g mm inside the edge", p.Name, d)
		}
	}
	// Level, half the diameter apart, either side of the line down
	// through the anchor.
	wl, wr := toWall(r, left.Center), toWall(r, right.Center)
	if math.Abs(wl[1]-wr[1]) > 1e-6 || math.Abs(wr[0]-wl[0]-100) > 1e-6 || b.Spread != 100 {
		t.Errorf("spacers on the wall at %v and %v", wl, wr)
	}
	if wl[0] >= 0 || wr[0] <= 0 || wl[1] >= 0 {
		t.Errorf("spacers at %v and %v do not straddle the line below the anchor", wl, wr)
	}
	if left.Wall != wl || right.Wall != wr {
		for i, p := range [][2]float64{left.Wall, right.Wall} {
			q := [][2]float64{wl, wr}[i]
			if math.Hypot(p[0]-q[0], p[1]-q[1]) > 1e-9 {
				t.Errorf("reported wall place %v, want %v", p, q)
			}
		}
	}
	// The lever rule about the anchor's line.
	if math.Abs(left.Share-wr[0]/(wr[0]-wl[0])) > 1e-9 || math.Abs(left.Share+right.Share-1) > 1e-12 {
		t.Errorf("shares %g and %g", left.Share, right.Share)
	}
	// The pitch over the window: a fastener driven to either end moves the
	// hanger half the window from the matched height.
	D := -wl[1]
	want := math.Atan(window/2/D) * 180 / math.Pi
	if math.Abs(b.Pitch[0]+want) > 1e-6 || math.Abs(b.Pitch[1]-want) > 1e-6 || math.Abs(b.Drop-D) > 1e-6 {
		t.Errorf("pitch %v, drop %g, want ±%g and %g", b.Pitch, b.Drop, want, D)
	}
	for _, id := range []string{"fit-contact", "fit-apart", "fit-below", "fit-straddle", "fit-level"} {
		if c := planarCheck(t, s, id); c.Status != StatusPass {
			t.Errorf("%s: %s %s", id, c.Status, c.Detail)
		}
	}
}

func TestBondedChecksCatchMisplacedParts(t *testing.T) {
	base := buildPlanar(t, keyholeRelief(t, 200, 0.5, bondedSeat(panHead))).Keyhole
	a := base.Anchor
	for _, c := range []struct {
		name, check string
		edit        func(k *Mount)
		status      Status
	}{
		{"a spacer past the edge", "fit-contact", func(k *Mount) { k.Pads.At = at(a[0]+50, -70) }, StatusFail},
		{"both spacers to one side", "fit-straddle", func(k *Mount) { k.Pads.At = at(a[0]+40, -50); k.Pads.Spread = 30 }, StatusFail},
		{"spacers above the hanger", "fit-below", func(k *Mount) { k.Seat = at(0, 30); k.Pads.At = at(0, 60); k.Pads.Spread = 60 }, StatusFail},
		{"a spacer on the hanger", "fit-apart", func(k *Mount) { k.Pads.At = at(a[0], a[1]-25); k.Pads.Spread = 30 }, StatusFail},
		{"spacers too tall", "fit-level", func(k *Mount) { k.Pads.Height = 12 }, StatusWarn},
		{"the hanger past the edge", "fit-contact", func(k *Mount) { k.Seat = at(0, 85) }, StatusFail},
	} {
		k := bondedSeat(panHead)
		c.edit(k)
		s := buildPlanar(t, keyholeRelief(t, 200, 0.5, k))
		if got := planarCheck(t, s, c.check); got.Status != c.status {
			t.Errorf("%s: %s %s, want %s", c.name, c.check, got.Status, c.status)
		}
		if c.status == StatusFail && s.Validated {
			t.Errorf("%s: validated", c.name)
		}
	}
}

func TestBondedHangerFollowsTheCenterOfMass(t *testing.T) {
	nativeOnly(t)
	// An asymmetric plaque, the rabbit's levels off its center, hung a
	// third of a turn: the hanger rises on the line up the wall through
	// the center of mass, and the spacers straddle it.
	q := stepped(juliaSource(3, 4, 5), 2, false)
	q.Disk = &PlanarDisk{X: 0.7, Y: 0.1, Radius: 1.1}
	q.Tolerance = 0.5
	k := bondedSeat(panHead)
	k.Turn = 30
	q.Mount = k
	s := buildFractal(t, q)
	validated(t, s.PlanarSolid)
	r := s.Keyhole
	if math.Abs(r.Tilt) > 0.5 {
		t.Errorf("hangs %g° off the turn", r.Tilt)
	}
	l, rt := r.Bonded.Parts[1], r.Bonded.Parts[2]
	if !(l.Wall[0] < 0 && rt.Wall[0] > 0 && l.Share > 0 && rt.Share > 0) {
		t.Errorf("spacers at %v and %v, shares %g and %g", l.Wall, rt.Wall, l.Share, rt.Share)
	}
	// Turned 30°: the spacers lie level on the wall, not in the art.
	if math.Abs(l.Wall[1]-rt.Wall[1]) > 0.5 || math.Abs(l.Center[1]-rt.Center[1]) < 10 {
		t.Errorf("spacers at %v and %v in the art, %v and %v on the wall", l.Center, rt.Center, l.Wall, rt.Wall)
	}
	// The plaque is the flat one's: the levels step up from the floor as
	// asked, never from a seat's backing.
	flatQ := q
	flatQ.Mount = nil
	flat := buildFractal(t, flatQ)
	if !slices.Equal(s.Solid.V, flat.Solid.V) || !slices.Equal(s.Solid.T, flat.Solid.T) {
		t.Error("the bonded hanger changed the stepped plaque")
	}
	// Pre-colored, the parts and their package are the portable solid's,
	// and the colored parts hold no seat: their volume is the flat ones'.
	c := buildFractal(t, colored(q, 3, false))
	if string(c.Fitting) != string(s.Fitting) {
		t.Error("pre-coloring changed the kit")
	}
	if !slices.Equal(c.Solid.V, s.Solid.V) {
		t.Error("pre-coloring changed the plaque")
	}
	cm, _, err := Read3MF(c.Project)
	if err != nil {
		t.Fatal(err)
	}
	fm, _, err := Read3MF(buildFractal(t, colored(flatQ, 3, false)).Project)
	if err != nil {
		t.Fatal(err)
	}
	if _, cv := centerOfMass(cm); math.Abs(cv-func() float64 { _, v := centerOfMass(fm); return v }()) > 1e-6*cv {
		t.Errorf("the colored parts' volume %g differs from the flat ones'", cv)
	}
}

// holedBlock is a w × w block, h tall, with a square hole of side d
// through it about (cx, cy): a back with a void in it.
func holedBlock(t *testing.T, w, h, d, cx, cy float64) *Mesh {
	t.Helper()
	pts := []complex128{complex(-w/2, -w/2), complex(w/2, -w/2), complex(w/2, w/2), complex(-w/2, w/2)}
	c := complex(cx, cy)
	for _, p := range []complex128{complex(-d/2, d/2), complex(d/2, d/2), complex(d/2, -d/2), complex(-d/2, -d/2)} {
		pts = append(pts, c+p)
	}
	tris, err := Triangulate(pts, Polygon{Outer: []int32{0, 1, 2, 3}, Holes: [][]int32{{4, 5, 6, 7}}})
	if err != nil {
		t.Fatal(err)
	}
	m := &Mesh{}
	for _, z := range []float64{0, h} {
		for _, p := range pts {
			m.V = append(m.V, real(p), imag(p), z)
		}
	}
	for _, tr := range tris {
		m.T = append(m.T, tr[0], tr[2], tr[1], tr[0]+8, tr[1]+8, tr[2]+8)
	}
	for _, loop := range [][]int32{{0, 1, 2, 3}, {4, 5, 6, 7}} {
		for i := range loop {
			a, b := loop[i], loop[(i+1)%4]
			m.T = append(m.T, a, b, b+8, a, b+8, a+8)
		}
	}
	return m
}

func TestBondedContactOverARearVoid(t *testing.T) {
	// A 120 mm block with a 20 mm hole through it below its center: thin
	// flat art with a void in its back.
	m := holedBlock(t, 120, 3, 20, 0, -30)
	if mr := Check(m, DefaultLimits); !mr.Valid() {
		t.Fatalf("fixture not valid: %+v", mr)
	}
	p := DefaultProfiles()[0]
	k := bondedSeat(panHead)
	k.Seat = at(0, 40)
	// The left spacer half over the hole: its circle's half to the right
	// of x = −10 lies over it.
	k.Pads.At, k.Pads.Spread = at(10, -30), 40
	r, err := seatSolid(m, k, DefaultLimits, p, 120, 3, 3)
	if err != nil {
		t.Fatal(err)
	}
	left := r.Bonded.Parts[1]
	if want := left.Area / 2; math.Abs(left.Contact-want) > 0.02*left.Area {
		t.Errorf("left spacer over the hole: contact %g, want about %g", left.Contact, want)
	}
	if right := r.Bonded.Parts[2]; math.Abs(right.Contact-right.Area) > 1e-6 {
		t.Errorf("right spacer contact %g of %g", right.Contact, right.Area)
	}
	if c := checkOf(t, mountChecks(r, k, p), "fit-contact"); c.Status != StatusFail {
		t.Errorf("fit-contact %s over the void", c.Status)
	}
	// A small contact patch is reported as it is: a 4 mm spacer.
	k.Pads.At, k.Pads.Size = at(0, -60), 4
	r, err = seatSolid(m, k, DefaultLimits, p, 120, 3, 3)
	if err != nil {
		t.Fatal(err)
	}
	if a := r.Bonded.Parts[1].Area; a > 4*math.Pi || a < 4*math.Pi-4*math.Pi*keyholeSag {
		t.Errorf("4 mm spacer area %g", a)
	}
}

func TestBondedIntegratedComparison(t *testing.T) {
	b := buildPlanar(t, keyholeRelief(t, 200, 0.5, bondedSeat(panHead))).Keyhole
	seated := bondedSeat(panHead)
	seated.Kind, seated.Thicken, seated.Bond, seated.Pads = MountKeyhole, true, 0, nil
	k := buildPlanar(t, keyholeRelief(t, 200, 0.5, seated)).Keyhole
	got, want := b.Bonded.Integrated, k.Backing
	if got.Total != want.Total || math.Abs(got.Growth-want.Growth) > 1e-12 || math.Abs(got.Added-want.Added) > 1e-6*want.Added {
		t.Errorf("integrated %+v, the hidden keyhole's %+v", got, want)
	}
	if !(b.Bonded.Kit < want.Added/3) {
		t.Errorf("kit %g mm³ against %g", b.Bonded.Kit, want.Added)
	}
}

func TestBondedSideSection(t *testing.T) {
	s := buildPlanar(t, keyholeRelief(t, 200, 0.5, bondedSeat(panHead)))
	r := s.Keyhole
	// The plane up the wall through the anchor crosses the 100 mm disk
	// along a chord: from the seat, along runs between its ends.
	x, y := r.Seat[0], r.Seat[1]
	half := math.Sqrt(100*100 - x*x)
	lo, hi, top := math.Inf(1), math.Inf(-1), 0.0
	for _, l := range r.Bonded.Side {
		for i := 0; i < len(l); i += 2 {
			lo, hi = math.Min(lo, l[i]), math.Max(hi, l[i])
			if l[i+1] < -1e-9 {
				t.Fatalf("side section below the back: %g", l[i+1])
			}
			top = math.Max(top, l[i+1])
		}
	}
	// The disk is a polygon inscribed within the rim's chord sag.
	tol := 0.05
	if math.Abs(lo-(-half-y)) > tol || math.Abs(hi-(half-y)) > tol {
		t.Errorf("side section along %g to %g, want %g to %g", lo, hi, -half-y, half-y)
	}
	if math.Abs(top-(1.6+1.2)) > 1e-9 {
		t.Errorf("side section's top %g, want the raised lines' 2.8", top)
	}
}

func TestBondedOnEveryBacking(t *testing.T) {
	nativeOnly(t)
	// Engraved, face down and on a lace disk: the plaque is the flat
	// one's, the kit is offered and the parts lie wholly on the back.
	eng := func(k *Mount) PlanarSolidRequest {
		q := keyholeRelief(t, 120, 0.4, k)
		q.Design.Treatment = Recessed
		q.Design.Floor = 2.4
		return q
	}
	down := func(k *Mount) PlanarSolidRequest {
		q := keyholeRelief(t, 120, 0.4, k)
		q.Design.Treatment = Recessed
		q.Design.Floor = 2.4
		q.Design.FaceDown = true
		return q
	}
	for _, c := range []struct {
		name string
		q    func(k *Mount) PlanarSolidRequest
	}{{"engraved", eng}, {"face down", down}} {
		flat := buildPlanar(t, c.q(nil))
		s := buildPlanar(t, c.q(bondedSeat(panHead)))
		validated(t, s)
		if !slices.Equal(s.Solid.V, flat.Solid.V) || !slices.Equal(s.Solid.T, flat.Solid.T) {
			t.Errorf("%s: the plaque changed", c.name)
		}
		parts, _ := readKit(t, s.Fitting)
		if len(parts) != 3 {
			t.Errorf("%s: %d parts", c.name, len(parts))
		}
	}
	flat := buildLace(t, laceSeat(nil))
	s := buildLace(t, laceSeat(bondedSeat(panHead)))
	if !slices.Equal(s.Solid.V, flat.Solid.V) {
		t.Error("lace: the disk changed")
	}
	if c := laceCheck(t, s, "fit-contact"); c.Status != StatusPass {
		t.Errorf("lace: fit-contact %s %s", c.Status, c.Detail)
	}
	readKit(t, s.Fitting)
}

func TestBondedRefusals(t *testing.T) {
	for _, c := range []struct {
		name, field string
		edit        func(q *PlanarSolidRequest, k *Mount)
	}{
		{"openwork", "mount", func(q *PlanarSolidRequest, k *Mount) { q.Design.Floor = 0 }},
		{"two hangers", "mount.seats", func(q *PlanarSolidRequest, k *Mount) { k.Seats = 2 }},
		{"no spacers", "mount.pads", func(q *PlanarSolidRequest, k *Mount) { k.Pads = nil }},
		{"spacers of no size", "mount.pads.size", func(q *PlanarSolidRequest, k *Mount) { k.Pads.Size = 0 }},
		{"overlapping spacers", "mount.pads.spread", func(q *PlanarSolidRequest, k *Mount) { k.Pads.Spread = 20 }},
		{"a negative bond", "mount.bond", func(q *PlanarSolidRequest, k *Mount) { k.Bond = -0.1 }},
		{"a spacer height past 300 mm", "mount.pads.height", func(q *PlanarSolidRequest, k *Mount) { k.Pads.Height = 301 }},
		{"spacers far away", "mount.pads.at", func(q *PlanarSolidRequest, k *Mount) { k.Pads.At = at(0, 400) }},
		{"spacers on a keyhole", "mount.pads", func(q *PlanarSolidRequest, k *Mount) { k.Kind = MountKeyhole; k.Thicken = true }},
	} {
		k := bondedSeat(panHead)
		q := keyholeRelief(t, 120, 0.4, k)
		c.edit(&q, k)
		_, err := BuildPlanarSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v, want a refusal under %s", c.name, err, c.field)
		}
	}
}

func TestBondedSuggestionOnSmallPlaques(t *testing.T) {
	// 80 mm: half the diameter apart, the spacers would overlap the
	// hanger; a narrower spread clears it by the wall.
	s := buildPlanar(t, keyholeRelief(t, 80, 0.4, bondedSeat(panHead)))
	validated(t, s)
	b := s.Keyhole.Bonded
	if !(b.Spread < 40 && b.Spread > 20) || b.Apart < 2-1e-6 {
		t.Errorf("80 mm: spread %g, apart %g", b.Spread, b.Apart)
	}
	// 50 and 60 mm hold the hanger but not its spacers too: the
	// suggestion stays finite, its report encodes, and the parts' overlap
	// fails its check rather than any number running away.
	for _, d := range []float64{50, 60} {
		s, err := BuildPlanarSolid(keyholeRelief(t, d, 0.4, bondedSeat(panHead)), DefaultLimits)
		if err != nil {
			t.Fatalf("%g mm: %v", d, err)
		}
		if _, err := json.Marshal(s); err != nil {
			t.Fatalf("%g mm: %v", d, err)
		}
		r := s.Keyhole
		for _, pt := range r.Bonded.Parts {
			if math.Hypot(pt.Center[0], pt.Center[1]) > d/2 {
				t.Errorf("%g mm: %s at %v, off the plaque", d, pt.Name, pt.Center)
			}
		}
		if c := planarCheck(t, s, "fit-apart"); c.Status != StatusFail {
			t.Errorf("%g mm: fit-apart %s", d, c.Status)
		}
	}
}

func TestBondedOffCenterHangsTiltedWithUnequalShares(t *testing.T) {
	// The spacers moved 20 mm right of the fastener: by the lever rule the
	// left, about 30 mm left of the line, takes about 70% of the press.
	// Their own mass turns the plaque a little, moving them a few
	// millimeters on the wall.
	k := bondedSeat(panHead)
	base := buildPlanar(t, keyholeRelief(t, 200, 0.5, k)).Keyhole
	k.Pads.At = at(base.Anchor[0]+20, base.Bonded.At[1])
	r := buildPlanar(t, keyholeRelief(t, 200, 0.5, k)).Keyhole
	l, rt := r.Bonded.Parts[1], r.Bonded.Parts[2]
	wl, wr := toWall(r, l.Center), toWall(r, rt.Center)
	if math.Abs(wl[0]+30) > 5 || math.Abs(wr[0]-70) > 5 {
		t.Fatalf("spacers at %v and %v on the wall", wl, wr)
	}
	if math.Abs(l.Share-wr[0]/(wr[0]-wl[0])) > 1e-9 || math.Abs(l.Share-0.7) > 0.05 {
		t.Errorf("left share %g, right %g", l.Share, rt.Share)
	}
	// The hanger 40 mm right of the center of mass: the plaque turns until
	// its center of mass hangs below the fastener, and the spacers turn
	// with it, one above the fastener's level and one below it.
	k = bondedSeat(panHead)
	k.Seat = at(40, 60)
	k.Pads.At, k.Pads.Spread = at(40, 50), 60
	s := buildPlanar(t, keyholeRelief(t, 200, 0.5, k))
	r = s.Keyhole
	if math.Abs(r.Tilt) < 10 {
		t.Fatalf("tilt %g°, want a plaque turned well off level", r.Tilt)
	}
	l, rt = r.Bonded.Parts[1], r.Bonded.Parts[2]
	for _, pt := range []BondedPart{l, rt} {
		if w := toWall(r, pt.Center); math.Hypot(w[0]-pt.Wall[0], w[1]-pt.Wall[1]) > 1e-9 {
			t.Errorf("%s on the wall at %v, want %v as it hangs", pt.Name, pt.Wall, w)
		}
	}
	if !((l.Wall[1] < 0) != (rt.Wall[1] < 0)) {
		t.Fatalf("spacers at %v and %v: want one above the fastener and one below", l.Wall, rt.Wall)
	}
	if c := planarCheck(t, s, "fit-below"); c.Status != StatusFail {
		t.Errorf("fit-below %s with a spacer above the fastener", c.Status)
	}
}
