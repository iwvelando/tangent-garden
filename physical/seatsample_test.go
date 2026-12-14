package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"testing"
)

// A seat's fit sample (#761): the seat cut from the relief's own solid by
// CutDetail, in the region each seat's report proposes.

// sampleHolds says whether every point of a ring (x, y pairs) lies inside
// the region less margin on each side.
func sampleHolds(r DetailRegion, ring []float64, margin float64) bool {
	th := r.Turn * math.Pi / 180
	ex := complex(math.Cos(th), math.Sin(th))
	for i := 0; i < len(ring); i += 2 {
		v := (complex(ring[i], ring[i+1]) - complex(r.Center[0], r.Center[1])) / ex
		if math.Abs(real(v)) > r.Size[0]/2-margin+1e-9 || math.Abs(imag(v)) > r.Size[1]/2-margin+1e-9 {
			return false
		}
	}
	return true
}

func TestSeatSampleRegion(t *testing.T) {
	wall := WallNeed(keyholeRelief(t, 120, 0.4, nil).Profile)
	for _, c := range []struct {
		name       string
		seat       [2]float64
		turn       float64
		travel     float64
		entry      float64
		chamber    float64
		size       [2]float64
		grown      bool
		regionTurn float64
	}{
		// #757's seat upright: the rear view's 30 × 40 window, halfway
		// down the 12 mm travel.
		{"upright", [2]float64{0, 38}, 0, 12, 9.6, 10, [2]float64{30, 40}, false, 0},
		// Turned a quarter on the wall: the window turns with the wall.
		{"quarter", [2]float64{38, 0}, 90, 12, 9.6, 10, [2]float64{30, 40}, false, -90},
		{"turned", [2]float64{20, 30}, 30, 12, 9.6, 10, [2]float64{30, 40}, false, -30},
		// A long travel: the chamber, 40 + 10 mm along the wall, and the
		// wall around it need more than 40.
		{"long travel", [2]float64{0, 30}, 0, 40, 9.6, 10, [2]float64{30, 50 + 2*wall}, true, 0},
		// A wide chamber needs more than 30 across.
		{"wide chamber", [2]float64{0, 30}, 0, 14, 12, 28, [2]float64{28 + 2*wall, 42 + 2*wall}, true, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			k := issueSeat(panHead)
			k.Seat, k.Turn, k.Travel, k.Entry, k.Chamber = at(c.seat[0], c.seat[1]), c.turn, c.travel, c.entry, c.chamber
			s, err := BuildPlanarSolid(keyholeRelief(t, 120, 0.4, k), DefaultLimits)
			if err != nil {
				t.Fatal(err)
			}
			st := s.Keyhole.Seats[0]
			r := st.Sample
			mid := complex((st.Seat[0]+st.Entry[0])/2, (st.Seat[1]+st.Entry[1])/2)
			if cmplxAbs(complex(r.Center[0], r.Center[1])-mid) > 1e-9 {
				t.Errorf("center %v, want halfway from the entry to the seat, %v", r.Center, mid)
			}
			if math.Abs(r.Size[0]-c.size[0]) > 1e-9 || math.Abs(r.Size[1]-c.size[1]) > 1e-9 {
				t.Errorf("size %v, want %v", r.Size, c.size)
			}
			if r.Turn != c.regionTurn {
				t.Errorf("turn %g, want %g", r.Turn, c.regionTurn)
			}
			// The region's depth runs up the wall.
			th := r.Turn * math.Pi / 180
			if ey := complex(-math.Sin(th), math.Cos(th)); cmplxAbs(ey-complex(s.Keyhole.Up[0], s.Keyhole.Up[1])) > 1e-12 {
				t.Errorf("the region's depth runs along %v, the wall's up is %v", ey, s.Keyhole.Up)
			}
			if r.Bottom != nil || r.Top != nil {
				t.Errorf("the sample is cut at full height, not %v–%v", r.Bottom, r.Top)
			}
			if !sampleHolds(r, st.Chamber, wall) {
				t.Error("the chamber and its wall do not fit the sample")
			}
			if st.Grown != c.grown {
				t.Errorf("grown %v, want %v", st.Grown, c.grown)
			}
		})
	}
}

func TestSeatSampleOfAPair(t *testing.T) {
	k := pairSeat(0, 30, 50)
	k.Turn = 20
	s := buildPlanar(t, keyholeRelief(t, 150, 0.5, k))
	for i, st := range s.Keyhole.Seats {
		mid := complex((st.Seat[0]+st.Entry[0])/2, (st.Seat[1]+st.Entry[1])/2)
		if cmplxAbs(complex(st.Sample.Center[0], st.Sample.Center[1])-mid) > 1e-9 {
			t.Errorf("seat %d: center %v, want its own middle %v", i, st.Sample.Center, mid)
		}
		if st.Sample.Size != [2]float64{30, 40} || st.Sample.Turn != -20 || st.Grown {
			t.Errorf("seat %d: sample %+v grown %v", i, st.Sample, st.Grown)
		}
		// Each sample holds its own seat alone.
		other := s.Keyhole.Seats[1-i]
		if sampleHolds(st.Sample, other.Chamber, 0) {
			t.Errorf("seat %d's sample holds the other seat", i)
		}
	}
}

// reliefDetail cuts a planar relief's detail as the relief workshop asks
// for it: one piece, every triangle labeled 0, at the bed's center.
func reliefDetail(t *testing.T, s *PlanarSolid, q PlanarSolidRequest, r DetailRegion, features ...json.RawMessage) *Detail {
	t.Helper()
	env := q.Profile.Envelope
	d, err := CutDetail(s.Solid, make([]int32, len(s.Solid.T)/3), DetailRequest{Version: 1, Region: r, Features: features,
		Source: DetailSource{Title: "Relief", Settings: s.Settings,
			Pieces: []DetailSourcePiece{{Name: "Plaque", Labels: []int32{0}, Print: [3]float64{env[0] / 2, env[1] / 2, 0}}}}}, DetailLimits)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

// The sample keeps the seat as the whole prints it: its sections through
// the lip, the chamber and the skin are the region's less the opening and
// the chamber exactly, its art is the same relief's thickened by hand cut
// by the same region, and it sits on the bed at the whole's height, so
// its layers and the bridge's first layer fall where the whole's do.
func TestSeatSampleKeepsTheSeat(t *testing.T) {
	for _, turn := range []float64{0, 90} {
		k := issueSeat(panHead)
		k.Seat, k.Turn = at(0, 38), turn
		if turn == 90 {
			k.Seat = at(38, 0)
		}
		q := keyholeRelief(t, 120, 0.4, k)
		s := buildPlanar(t, q)
		validated(t, s)
		st := s.Keyhole.Seats[0]
		d := reliefDetail(t, s, q, st.Sample)
		kept(t, s.Solid, d)
		p := d.Pieces[0]
		if p.Lowered != 0 || p.LayerOffset != 0 || p.Min[2] != 0 {
			t.Errorf("turn %g: placed %+v, want on the bed at the whole's height", turn, p)
		}
		area := st.Sample.Size[0] * st.Sample.Size[1]
		B := s.Keyhole.Backing.Total
		for _, c := range []struct {
			z    float64
			want float64
		}{
			{0.3, area - polyArea(st.Opening)}, {1.9, area - polyArea(st.Opening)},
			{2.1, area - polyArea(st.Chamber)}, {4.9, area - polyArea(st.Chamber)},
			{5.1, area}, {B - 0.1, area},
		} {
			if got := sectionArea(d.Mesh, c.z); math.Abs(got-c.want) > 1e-6 {
				t.Errorf("turn %g: section at z %g: %.6f mm², want %.6f", turn, c.z, got, c.want)
			}
		}
		// The art over the seat: the same as the flat relief's.
		flat := q
		flat.Mount = nil
		flat.Design.Floor = B
		fd := reliefDetail(t, buildPlanar(t, flat), flat, st.Sample)
		if fd.Pieces[0].Max[2] <= B+0.5 {
			t.Fatalf("turn %g: the sample holds no art above the %g mm back (top %g)", turn, B, fd.Pieces[0].Max[2])
		}
		for _, z := range []float64{B + 0.2, B + 0.6, B + 1.0} {
			if got, want := sectionArea(d.Mesh, z), sectionArea(fd.Mesh, z); math.Abs(got-want) > 1e-6 || want <= 0 {
				t.Errorf("turn %g: art's section at z %g: %.6f mm², the flat relief's %.6f", turn, z, got, want)
			}
		}
		if d.Pieces[0].Max != fd.Pieces[0].Max {
			t.Errorf("turn %g: the sample's top %v, the flat relief's %v", turn, d.Pieces[0].Max, fd.Pieces[0].Max)
		}
	}
}

// A region that keeps a feature records it in the file: the workshop's
// records, carried unread, so the sample reads without the whole.
func TestDetailRecordsItsFeatures(t *testing.T) {
	k := issueSeat(panHead)
	k.Seat = at(0, 38)
	q := keyholeRelief(t, 120, 0.4, k)
	s := buildPlanar(t, q)
	feature := json.RawMessage(`{"kind":"keyhole","label":"The seat","fastener":{"name":"#6 pan-head screw"}}`)
	d := reliefDetail(t, s, q, s.Keyhole.Seats[0].Sample, feature)
	_, info, err := Read3MF(d.Package)
	if err != nil {
		t.Fatal(err)
	}
	var rec struct {
		Features []json.RawMessage `json:"features"`
		Region   DetailRegion      `json:"region"`
	}
	if err := json.Unmarshal([]byte(info.Detail), &rec); err != nil {
		t.Fatal(err)
	}
	if len(rec.Features) != 1 || !bytes.Equal(rec.Features[0], feature) {
		t.Fatalf("features %s, want [%s]", rec.Features, feature)
	}
	if rec.Region.Size != s.Keyhole.Seats[0].Sample.Size {
		t.Fatalf("region %+v", rec.Region)
	}
	if info.Settings != string(s.Settings) {
		t.Fatal("the sample's file does not keep the whole piece's settings")
	}
	// Without features, the record has none.
	d = reliefDetail(t, s, q, s.Keyhole.Seats[0].Sample)
	_, info, _ = Read3MF(d.Package)
	if strings.Contains(info.Detail, `"features"`) {
		t.Fatalf("record %s names features", info.Detail)
	}
}

func TestDetailFeatureRefusals(t *testing.T) {
	m, labels, src := oneBox(t)
	big := json.RawMessage(`{"x":"` + strings.Repeat("a", maxDetailFeatureBytes) + `"}`)
	many := make([]json.RawMessage, maxDetailFeatures+1)
	for i := range many {
		many[i] = json.RawMessage(`{}`)
	}
	for _, c := range []struct {
		features []json.RawMessage
		field    string
	}{
		{[]json.RawMessage{json.RawMessage(`{}`), json.RawMessage(`[1]`)}, "features.1"},
		{[]json.RawMessage{json.RawMessage(`"seat"`)}, "features.0"},
		{[]json.RawMessage{json.RawMessage(`null`)}, "features.0"},
		{[]json.RawMessage{big}, "features.0"},
		{many, "features"},
	} {
		_, err := CutDetail(m, labels, DetailRequest{Version: 1, Source: src, Region: detailRegion(20, 5, 10, 4), Features: c.features}, DetailLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("features %.40s: %v, want refused under %s", c.features, err, c.field)
		}
	}
}

// The planar solid's reply carries its settings, which a detail's file
// keeps, as the lace's does.
func TestPlanarSolidRepliesWithItsSettings(t *testing.T) {
	q := keyholeRelief(t, 120, 0.4, nil)
	s := buildPlanar(t, q)
	b, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var reply struct {
		Settings json.RawMessage `json:"settings"`
	}
	if err := json.Unmarshal(b, &reply); err != nil {
		t.Fatal(err)
	}
	if len(reply.Settings) == 0 || !bytes.Equal(reply.Settings, s.Settings) {
		t.Fatalf("settings %.80s, want %.80s", reply.Settings, s.Settings)
	}
	var back PlanarSolidRequest
	if err := json.Unmarshal(reply.Settings, &back); err != nil || back.Profile.ID != q.Profile.ID {
		t.Fatalf("settings read back: %v, profile %q", err, back.Profile.ID)
	}
}

// A region turned by other than a quarter turn cuts a real relief into a
// valid specimen: its cut faces lie in the turned planes exactly as the
// checks see them, so neighboring cap triangles never fold into each
// other by a rounding of 10⁻¹⁵ mm, and every vertex off the cut is the
// whole piece's own. A pair on a 150 mm relief turned 30° failed the
// closed-solid check this way, as did a 120 mm one turned 20°.
func TestDetailTurnedRegionOnARelief(t *testing.T) {
	areas := 0
	for _, c := range []struct {
		d, turn float64
		one     bool
	}{{120, 20, false}, {150, 30, false}, {150, 45, false}, {200, 17.5, false}, {120, -63, false}, {150, 30, true}, {120, 17.5, true}} {
		k := issueSeat(panHead)
		k.Seat, k.Seats, k.Turn = nil, 2, c.turn
		if c.one {
			// One seat well inside the plaque.
			k.Seat, k.Seats = at(5, 10), 0
		}
		q := keyholeRelief(t, c.d, 0.5, k)
		s := buildPlanar(t, q)
		for i, st := range s.Keyhole.Seats {
			det := reliefDetail(t, s, q, st.Sample)
			if !det.Validated {
				t.Errorf("%g mm turned %g, seat %d: not validated: %+v", c.d, c.turn, i, det.Checks)
				continue
			}
			kept(t, s.Solid, det)
			// The specimen is the region's share of the whole: its
			// section through the skin, above the chamber, is the
			// region's area when the region lies inside the plaque.
			inside := true
			for _, p := range regionCornersOf(st.Sample) {
				inside = inside && cmplxAbs(p) < c.d/2-1
			}
			area := st.Sample.Size[0] * st.Sample.Size[1]
			if !inside {
				continue
			}
			areas++
			if got := sectionArea(det.Mesh, s.Keyhole.Backing.Total-0.1); math.Abs(got-area) > 1e-6 {
				t.Errorf("%g mm turned %g, seat %d: section %.9f mm², want %.9f", c.d, c.turn, i, got, area)
			}
		}
	}
	if areas < 2 {
		t.Errorf("only %d samples lay inside their plaques", areas)
	}
}

// regionCornersOf is a region's four corners in the model frame.
func regionCornersOf(r DetailRegion) []complex128 {
	th := r.Turn * math.Pi / 180
	ex := complex(math.Cos(th), math.Sin(th))
	c := complex(r.Center[0], r.Center[1])
	w, d := r.Size[0]/2, r.Size[1]/2
	return []complex128{c + complex(-w, -d)*ex, c + complex(w, -d)*ex, c + complex(w, d)*ex, c + complex(-w, d)*ex}
}

// A turned region maps back only the vertices the cut can keep: those
// on or inside the region, not the whole piece's. A map of every vertex
// raised a 2.56-million-triangle solid's peak memory by a quarter.
func TestTurnedRegionMapsBackOnlyItsOwnVertices(t *testing.T) {
	k := issueSeat(panHead)
	k.Seat, k.Turn = at(5, 10), 30
	s := buildPlanar(t, keyholeRelief(t, 200, 0.5, k))
	r := s.Keyhole.Seats[0].Sample
	f := frameOf(r)
	if f == nil {
		t.Fatalf("a region turned %g has no frame of its own", r.Turn)
	}
	_, back := f.into(s.Solid)
	// Every vertex within a millimeter of the region, in its own frame.
	near := 0
	for i := 0; i < len(s.Solid.V); i += 3 {
		x, y := s.Solid.V[i]-r.Center[0], s.Solid.V[i+1]-r.Center[1]
		if math.Abs(f.c*x+f.s*y) <= r.Size[0]/2+1 && math.Abs(-f.s*x+f.c*y) <= r.Size[1]/2+1 {
			near++
		}
	}
	if all := len(s.Solid.V) / 3; near == 0 || near > all/4 {
		t.Fatalf("%d of %d vertices lie near the region: the fixture does not isolate it", near, all)
	}
	if len(back) > near {
		t.Errorf("the way back holds %d vertices, more than the %d near the region", len(back), near)
	}
}
