package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"
)

// Two seats (#760): one center and a spread along the wall's right, both
// with the same footprint, turn and travel, so they lie level and take
// their fasteners together.

// pairSeat is issueSeat's footprint as a pair spread mm apart about the
// center (x, y).
func pairSeat(x, y, spread float64) *Mount {
	k := issueSeat(panHead)
	k.Seat, k.Seats, k.Spread = at(x, y), 2, spread
	return k
}

// wallRight is n = (cos θ, −sin θ), the wall's right in art coordinates.
func wallRight(turn float64) complex128 {
	th := turn * math.Pi / 180
	return complex(math.Cos(th), -math.Sin(th))
}

func pt(p [2]float64) complex128 { return complex(p[0], p[1]) }

func TestKeyholePairCutsBothSeats(t *testing.T) {
	for _, turn := range []float64{0, 90, -30} {
		k := pairSeat(0, 40, 100)
		k.Turn = turn
		q := keyholeRelief(t, 200, 0.5, k)
		s := buildPlanar(t, q)
		if !s.Mesh.Valid() {
			t.Fatalf("turn %g: mesh not valid: %+v", turn, s.Mesh)
		}
		validated(t, s)
		r := s.Keyhole
		if len(r.Seats) != 2 || r.Pair == nil {
			t.Fatalf("turn %g: %d seats, pair %v", turn, len(r.Seats), r.Pair)
		}
		n, u := wallRight(turn), complex(math.Sin(turn*math.Pi/180), math.Cos(turn*math.Pi/180))
		center := complex(0, 40)
		// Left and right as seen from the front: the left seat half the
		// spread along −n, the right along +n, each entry Travel down the
		// wall, each anchor the throat's rest above the seat.
		for i, side := range []float64{-1, 1} {
			st := r.Seats[i]
			want := center + complex(side*50, 0)*n
			if cmplxAbs(pt(st.Seat)-want) > 1e-12 {
				t.Errorf("turn %g: seat %d at %v, want %v", turn, i, st.Seat, want)
			}
			if cmplxAbs(pt(st.Entry)-(want-complex(k.Travel, 0)*u)) > 1e-12 {
				t.Errorf("turn %g: entry %d at %v", turn, i, st.Entry)
			}
			if cmplxAbs(pt(st.Anchor)-(want+complex((k.Throat-k.Fastener.Shank)/2, 0)*u)) > 1e-12 {
				t.Errorf("turn %g: anchor %d at %v", turn, i, st.Anchor)
			}
			if len(st.Cutaway) != 2 {
				t.Errorf("turn %g: seat %d has %d cutaway sections", turn, i, len(st.Cutaway))
			}
		}
		if want := []string{"left", "right"}; r.Seats[0].Side != want[0] || r.Seats[1].Side != want[1] {
			t.Errorf("turn %g: sides %q, %q", turn, r.Seats[0].Side, r.Seats[1].Side)
		}
		// The fasteners' spacing on the wall is the spread, level.
		d := pt(r.Seats[1].Anchor) - pt(r.Seats[0].Anchor)
		if math.Abs(dot(d, n)-100) > 1e-12 || math.Abs(dot(d, u)) > 1e-12 {
			t.Errorf("turn %g: anchors %v apart along the wall's right, %g up", turn, dot(d, n), dot(d, u))
		}
		if mid := (pt(r.Seats[0].Anchor) + pt(r.Seats[1].Anchor)) / 2; cmplxAbs(pt(r.Anchor)-mid) > 1e-12 {
			t.Errorf("turn %g: anchor %v, want the anchors' middle %v", turn, r.Anchor, mid)
		}
		// Twice the seat's volume is cut, and twice its holes show in
		// each section.
		flat := q
		flat.Mount = nil
		flat.Design.Floor = r.Backing.Total
		f := buildPlanar(t, flat)
		one := polyArea(r.Seats[0].Opening)*k.Lip + polyArea(r.Seats[0].Chamber)*k.Depth
		if d := f.Mesh.Volume - s.Mesh.Volume; math.Abs(d-2*one) > 1e-6*f.Mesh.Volume || math.Abs(r.Removed-2*one) > 1e-9 {
			t.Errorf("turn %g: removed %g (reported %g), want %g", turn, d, r.Removed, 2*one)
		}
		whole := sectionArea(s.Solid, 6.4)
		for _, c := range []struct{ z, want float64 }{{1, 2 * polyArea(r.Seats[0].Opening)}, {3.5, 2 * polyArea(r.Seats[0].Chamber)}} {
			if got := whole - sectionArea(s.Solid, c.z); math.Abs(got-c.want) > 1e-6 {
				t.Errorf("turn %g: holes at z %g: %g mm², want %g", turn, c.z, got, c.want)
			}
		}
		// The pair's checks; the single seat's balance and tilt are not.
		for _, id := range []string{"mount-span", "mount-pair", "mount-rim", "mount-skin"} {
			if c := planarCheck(t, s, id); c.Status != StatusPass || !c.Required {
				t.Errorf("turn %g: %s %+v", turn, id, c)
			}
		}
		for _, c := range s.Checks {
			if c.ID == "mount-balance" || c.ID == "mount-tilt" {
				t.Errorf("turn %g: a pair reports %s", turn, c.ID)
			}
		}
		// Only the back near each seat is replaced.
		if s.Mesh.PairTests > f.Mesh.PairTests*12/10 {
			t.Errorf("turn %g: %d pair tests, the flat relief's %d", turn, s.Mesh.PairTests, f.Mesh.PairTests)
		}
	}
}

func TestKeyholePairShareAndSpan(t *testing.T) {
	// The ellipse centered on a 120 mm plaque: the center of mass lies at
	// the plaque's center but for the seats' voids. Each fastener's share
	// of the weight is the lever rule about the other, and the pair holds
	// only while the center lies between them.
	for _, c := range []struct {
		x, spread float64
		span      Status
	}{
		{0, 60, StatusPass},
		{20, 60, StatusPass},  // the left fastener carries more
		{30, 20, StatusFail},  // both to the right of the center
		{-30, 20, StatusFail}, // both to its left
		// Past half the spread from their middle, though within the spread.
		{25, 40, StatusFail},
	} {
		k := pairSeat(c.x, 10, c.spread)
		s := buildPlanar(t, keyholeRelief(t, 120, 0.4, k))
		r := s.Keyhole
		mid := pt(r.Anchor)
		off := real(complex(r.Center[0], r.Center[1]) - mid)
		if math.Abs(r.Pair.Offset-off) > 1e-12 {
			t.Errorf("x %g: offset %g, want %g", c.x, r.Pair.Offset, off)
		}
		left, right := r.Seats[0].Share, r.Seats[1].Share
		if math.Abs(left+right-1) > 1e-12 || math.Abs(right-(0.5+off/c.spread)) > 1e-12 {
			t.Errorf("x %g: shares %g, %g for an offset %g", c.x, left, right, off)
		}
		if got := planarCheck(t, s, "mount-span"); got.Status != c.span || !got.Required {
			t.Errorf("x %g spread %g: span %+v", c.x, c.spread, got)
		}
		if s.Validated != (c.span == StatusPass) {
			t.Errorf("x %g: validated %v", c.x, s.Validated)
		}
		// Two fasteners hold the turn asked, wherever the weight lies.
		if r.Tilt != 0 {
			t.Errorf("x %g: a pair reports a tilt of %g°", c.x, r.Tilt)
		}
		if c.x == 20 && !(left > 0.8 && left < 0.9) {
			t.Errorf("x 20: the left fastener carries %g, want about 0.83", left)
		}
	}
}

func TestKeyholePairIsSuggestedAboveTheCenterOfMass(t *testing.T) {
	// The off-center ellipse of the single seat's test, hung upright,
	// turned a quarter and turned back a twelfth: the pair's center lies up
	// the wall from the center of mass, its spread half the back's width
	// along the wall, as high as both chambers keep the margin.
	for _, turn := range []float64{0, 90, -30} {
		k := pairSeat(0, 0, 0)
		k.Seat, k.Turn = nil, turn
		q := keyholeRelief(t, 120, 0.4, k)
		q.Disk = &PlanarDisk{X: -15, Y: 10, Radius: 70}
		s := buildPlanar(t, q)
		validated(t, s)
		r := s.Keyhole
		if !r.Suggested || !r.Pair.Suggested || r.Pair.Spread != 60 {
			t.Errorf("turn %g: suggested %v, spread %+v", turn, r.Suggested, r.Pair)
		}
		n := wallRight(turn)
		// The final center of mass lies within a hair of the line through
		// the pair's middle, so each fastener carries half.
		if math.Abs(r.Pair.Offset) > 0.05 || math.Abs(r.Seats[0].Share-0.5) > 1e-3 {
			t.Errorf("turn %g: offset %g, shares %g, %g", turn, r.Pair.Offset, r.Seats[0].Share, r.Seats[1].Share)
		}
		if math.Abs(dot(pt(r.Seat)-complex(r.Center[0], r.Center[1]), n)) > 0.05 {
			t.Errorf("turn %g: center %v off the line up through %v", turn, r.Seat, r.Center)
		}
		margin := math.Max(WallNeed(q.Profile), q.Diameter/10)
		if rim := r.Clearance.Rim; rim < margin-1e-9 || rim > margin+0.5 {
			t.Errorf("turn %g: rim %g mm, want %g to %g", turn, rim, margin, margin+0.5)
		}
		if r.Clearance.Rim != math.Min(r.Seats[0].Rim, r.Seats[1].Rim) {
			t.Errorf("turn %g: rim %g, the seats' %g and %g", turn, r.Clearance.Rim, r.Seats[0].Rim, r.Seats[1].Rim)
		}
		if r.Skin != math.Min(r.Seats[0].Skin, r.Seats[1].Skin) {
			t.Errorf("turn %g: skin %g, the seats' %g and %g", turn, r.Skin, r.Seats[0].Skin, r.Seats[1].Skin)
		}
	}
}

func TestKeyholePairReportsItsThinnestSeat(t *testing.T) {
	// Engraved, hung a quarter turn so the slots run across the art and
	// the seats lie one above the other: the left seat (up the art) under
	// the top groove, near the edge, and the right at the plaque's center
	// on the plain surface. The report's skin and rim are the left's, the
	// least.
	q := keyholeRelief(t, 120, 0.4, nil)
	q.Design.Treatment = Recessed
	top := math.Inf(-1)
	lines := buildPlanar(t, q).Centerlines
	for _, l := range lines {
		for _, p := range l {
			if math.Abs(real(p)) < 1 {
				top = math.Max(top, imag(p))
			}
		}
	}
	k := pairSeat(0, top/2, top)
	k.Turn = 90
	// The lower chamber, along the art's x from 15 mm left of the seat to
	// 5 mm right of it, keeps clear of every groove.
	for _, l := range lines {
		for _, p := range l {
			if real(p) > -18 && real(p) < 8 && math.Abs(imag(p)) < 8 {
				t.Fatalf("a groove at %v over the lower seat", p)
			}
		}
	}
	q.Mount = k
	r := buildPlanar(t, q).Keyhole
	l, rt := r.Seats[0], r.Seats[1]
	if math.Abs(l.Seat[1]-top) > 1e-9 || math.Abs(rt.Seat[1]) > 1e-9 {
		t.Fatalf("seats at %v and %v, want y %g and 0", l.Seat, rt.Seat, top)
	}
	if !(l.Skin < rt.Skin) || r.Skin != l.Skin {
		t.Errorf("skin %g, the left's %g and the right's %g", r.Skin, l.Skin, rt.Skin)
	}
	if !(l.Rim < rt.Rim) || r.Clearance.Rim != l.Rim {
		t.Errorf("rim %g, the left's %g and the right's %g", r.Clearance.Rim, l.Rim, rt.Rim)
	}
}

func TestKeyholePairUsableSpread(t *testing.T) {
	// At an entered center, the usable spread runs from the chambers a
	// wall apart to the widest that keeps each chamber the wall inside the
	// edge; just inside each end the checks pass, just outside they fail.
	q := keyholeRelief(t, 120, 0.4, pairSeat(0, 30, 50))
	s := buildPlanar(t, q)
	p := s.Keyhole.Pair
	wall := WallNeed(q.Profile)
	k := q.Mount
	if math.Abs(p.Least-(k.Chamber+wall)) > 1e-12 {
		t.Errorf("least spread %g, want %g", p.Least, k.Chamber+wall)
	}
	// On the 120 mm disk the chamber's far corner bounds it: the top arc's
	// end, W/2 beside and above the seat.
	if !(p.Most > 80 && p.Most < 100) {
		t.Fatalf("most spread %g", p.Most)
	}
	for _, c := range []struct {
		spread float64
		id     string
		want   Status
	}{
		{p.Least + 0.01, "mount-pair", StatusPass},
		{p.Least - 0.01, "mount-pair", StatusFail},
		{p.Most - 0.01, "mount-rim", StatusPass},
		{p.Most + 0.01, "mount-rim", StatusFail},
	} {
		q := keyholeRelief(t, 120, 0.4, pairSeat(0, 30, c.spread))
		s := buildPlanar(t, q)
		if got := planarCheck(t, s, c.id); got.Status != c.want {
			t.Errorf("spread %g: %s %s (%g), want %s", c.spread, c.id, got.Status, got.Value, c.want)
		}
		if math.Abs(s.Keyhole.Pair.Gap-(c.spread-k.Chamber)) > 1e-12 {
			t.Errorf("spread %g: gap %g", c.spread, s.Keyhole.Pair.Gap)
		}
	}
}

func TestKeyholePairRefusals(t *testing.T) {
	for _, c := range []struct {
		name  string
		edit  func(*Mount)
		field string
		says  string
	}{
		{"three seats", func(k *Mount) { k.Seats = 3 }, "mount.seats", "one or two"},
		{"a spread for one seat", func(k *Mount) { k.Seats = 1 }, "mount.spread", "two seats"},
		{"overlapping chambers", func(k *Mount) { k.Spread = 10 }, "mount.spread", "more than 10 mm"},
		{"a negative spread", func(k *Mount) { k.Spread = -5 }, "mount.spread", "300 mm"},
		{"a spread past 300 mm", func(k *Mount) { k.Spread = 301 }, "mount.spread", "300 mm"},
		// Entered: the right chamber leaves the plaque, and the message says
		// how far each way to correct it.
		{"a chamber off the plaque", func(k *Mount) { k.Spread = 116 }, "mount.seat", "narrow the spread to at most"},
		// Suggested: no height fits so wide a pair.
		{"too wide to suggest", func(k *Mount) { k.Seat, k.Spread = nil, 116 }, "mount.spread", "at most"},
	} {
		k := pairSeat(0, 0, 60)
		c.edit(k)
		_, err := BuildPlanarSolid(keyholeRelief(t, 120, 0.4, k), DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field || !strings.Contains(fe.Message, c.says) {
			t.Errorf("%s: %v, want a refusal under %s saying %q", c.name, err, c.field, c.says)
		}
	}
}

// A suggested pair too wide for any height names the widest spread that
// keeps the wall at its best height, and says so within a few builds' time.
// A search that placed and measured the pair afresh for each candidate
// spread took 37 times a pair's build, 7 s natively on a 120 mm disk; the
// golden section takes about 3.5 times natively, and less under race,
// where the build slows more than the search.
func TestKeyholePairWidestSpread(t *testing.T) {
	suggested := func(spread float64) *Mount {
		k := pairSeat(0, 0, spread)
		k.Seat = nil
		return k
	}
	// Other packages' tests share the cores, and one busy moment can stretch
	// either time, so only a ratio that stays high over three tries counts.
	var fe *FieldError
	for try := 1; ; try++ {
		start := time.Now()
		buildPlanar(t, keyholeRelief(t, 120, 0.4, suggested(60)))
		fits := time.Since(start)
		start = time.Now()
		_, err := BuildPlanarSolid(keyholeRelief(t, 120, 0.4, suggested(116)), DefaultLimits)
		refused := time.Since(start)
		if !errors.As(err, &fe) || fe.Field != "mount.spread" {
			t.Fatalf("116 mm: %v, want a refusal under mount.spread", err)
		}
		if refused <= 6*fits {
			break
		}
		if try == 3 {
			t.Errorf("refused after %v, a pair that fits built in %v, on every try", refused, fits)
			break
		}
	}
	m := regexp.MustCompile(`at most ([0-9.]+) mm`).FindStringSubmatch(fe.Message)
	if m == nil {
		t.Fatalf("no widest spread in %q", fe.Message)
	}
	widest, _ := strconv.ParseFloat(m[1], 64)
	// Just inside the named spread the suggested pair keeps the wall;
	// 0.1 mm past it, it cannot at any height.
	q := keyholeRelief(t, 120, 0.4, suggested(widest-0.01))
	if c := planarCheck(t, buildPlanar(t, q), "mount-rim"); c.Status != StatusPass {
		t.Errorf("%g mm, inside the named %g: %+v", widest-0.01, widest, c)
	}
	s, err := BuildPlanarSolid(keyholeRelief(t, 120, 0.4, suggested(widest+0.1)), DefaultLimits)
	if err == nil {
		if c := planarCheck(t, s, "mount-rim"); c.Status == StatusPass {
			t.Errorf("%g mm, past the named %g, keeps the wall: %+v", widest+0.1, widest, c)
		}
	}
}

func TestKeyholePairOnALaceDisk(t *testing.T) {
	k := pairSeat(0, 0, 0)
	k.Seat = nil
	s := buildLace(t, laceSeat(k))
	if s.Keyhole == nil || len(s.Keyhole.Seats) != 2 || !s.Mesh.Valid() {
		t.Fatalf("keyhole %+v, mesh %+v", s.Keyhole, s.Mesh)
	}
	for _, id := range []string{"mount-span", "mount-pair", "mount-rim", "mount-skin"} {
		if c := laceCheck(t, s, id); c.Status != StatusPass {
			t.Errorf("%s %+v", id, c)
		}
	}
}

func TestColoredReliefCarriesBothSeats(t *testing.T) {
	plain := stepped(juliaSource(3, 4, 5), 2, false)
	plain.Disk = &PlanarDisk{X: 0.7, Y: 0.1, Radius: 1.1}
	plain.Tolerance = 0.5
	k := pairSeat(0, 0, 0)
	k.Seat = nil
	plain.Mount = k
	q := colored(plain, 3, false)
	s := buildFractal(t, q)
	validated(t, s.PlanarSolid)
	r := s.Keyhole
	if !bytes.Equal(s.Package, buildFractal(t, plain).Package) {
		t.Error("pre-coloring changed the core package")
	}
	parts, info, _ := readColored(t, s.Project)
	var settings FractalSolidRequest
	if err := json.Unmarshal([]byte(info.Settings), &settings); err != nil || settings.Mount == nil || settings.Mount.Seats != 2 || settings.Mount.Spread != 0 {
		t.Errorf("settings %s", info.Settings)
	}
	var floor *Mesh
	for _, p := range parts {
		if p.name == "Floor" {
			floor = p.mesh
		}
	}
	// The Floor part's roof corners are both chambers' outlines, where
	// the portable solid has them.
	chamber := map[[2]float64]bool{}
	for _, st := range r.Seats {
		for i := 0; i+1 < len(st.Chamber); i += 2 {
			chamber[[2]float64{st.Chamber[i], st.Chamber[i+1]}] = true
		}
	}
	roof := 0
	for i := 0; i < len(floor.V); i += 3 {
		if floor.V[i+2] == k.Lip+k.Depth {
			roof++
			if !chamber[[2]float64{floor.V[i], floor.V[i+1]}] {
				t.Fatalf("a roof corner at (%g, %g) off the report's chambers", floor.V[i], floor.V[i+1])
			}
		}
	}
	if roof != len(chamber) {
		t.Errorf("%d roof corners, the chambers have %d", roof, len(chamber))
	}
}
