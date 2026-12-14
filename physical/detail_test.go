package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strings"
	"testing"
)

// detailProfile is the settings' printer: 0.2 mm layers on a 0.2 mm first
// layer, a 256 mm bed.
func detailSettings(t *testing.T) json.RawMessage {
	t.Helper()
	b, err := json.Marshal(map[string]any{"profile": DefaultProfiles()[0]})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// oneBox is a single piece, a 20 × 10 × 4 mm box from the origin, on the
// bed at the profile's center.
func oneBox(t *testing.T) (*Mesh, []int32, DetailSource) {
	m := boxMesh(vec3{0, 0, 0}, vec3{20, 10, 4}, false)
	return m, make([]int32, len(m.T)/3), DetailSource{Title: "A box", Settings: detailSettings(t),
		Pieces: []DetailSourcePiece{{Name: "Box", Labels: []int32{0}, Print: [3]float64{128, 128, 0}}}}
}

func detailRegion(cx, cy, w, d float64) DetailRegion {
	return DetailRegion{Center: [2]float64{cx, cy}, Size: [2]float64{w, d}}
}

func cutDetail(t *testing.T, m *Mesh, labels []int32, src DetailSource, r DetailRegion) *Detail {
	t.Helper()
	d, err := CutDetail(m, labels, DetailRequest{Version: 1, Source: src, Region: r}, DetailLimits)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func detailCheck(d *Detail, id string) CheckItem {
	for _, c := range d.Checks {
		if c.ID == id {
			return c
		}
	}
	return CheckItem{}
}

// A region across a box keeps the box within it: the volume is the
// overlap's, the cut faces are the region's walls inside the box, and the
// specimen is a closed solid whose every original vertex keeps its exact
// coordinates.
func TestDetailCutsABox(t *testing.T) {
	m, labels, src := oneBox(t)
	d := cutDetail(t, m, labels, src, detailRegion(20, 5, 10, 4)) // x 15–25, y 3–7
	if !d.Validated {
		t.Fatalf("not validated: %+v", d.Checks)
	}
	r := Check(d.Mesh, DetailLimits)
	if !r.Valid() || r.Components != 1 {
		t.Fatalf("specimen %+v", r)
	}
	// 5 × 4 × 4 mm kept.
	if math.Abs(r.Volume-80) > 1e-9 {
		t.Fatalf("volume %g, want 80", r.Volume)
	}
	if r.Min != [3]float64{15, 3, 0} || r.Max != [3]float64{20, 7, 4} {
		t.Fatalf("extent %v–%v", r.Min, r.Max)
	}
	// Three walls are cut: x = 15 (4 × 4) and y = 3, y = 7 (5 × 4 each).
	p := d.Pieces[0]
	if math.Abs(p.CutArea-(16+20+20)) > 1e-9 {
		t.Fatalf("cut area %g", p.CutArea)
	}
	cutArea := 0.
	for k, c := range d.Cuts {
		if c {
			cutArea += triangleArea(d.Mesh, k)
		}
	}
	if math.Abs(cutArea-p.CutArea) > 1e-9 {
		t.Fatalf("flagged cut area %g, reported %g", cutArea, p.CutArea)
	}
	// Nothing kept lies outside the region.
	for i := 0; i < len(d.Mesh.V); i += 3 {
		v := [3]float64(d.Mesh.V[i : i+3])
		if v[0] == 20 && (v[1] == 0 || v[1] == 10) {
			t.Fatalf("vertex %v lies outside the region", v)
		}
	}
	// It rests on the bed where the whole box did, at the same height.
	if p.Lowered != 0 || p.Print[2] != 0 || p.Whole != src.Pieces[0].Print {
		t.Fatalf("placed %+v", p)
	}
	if d.Stats.Visited != 12 || d.Stats.Retained == 0 {
		t.Fatalf("stats %+v", d.Stats)
	}
	// A cut detail is not the whole piece.
	if c := detailCheck(d, "detail-whole"); c.ID != "" {
		t.Fatalf("whole %+v", c)
	}
}

// A turned region cuts a turned prism: a 4 × 4 square turned 30° about a
// point well inside the box keeps 16 mm² through the box's full 4 mm.
func TestDetailTurnedRegion(t *testing.T) {
	m, labels, src := oneBox(t)
	r := detailRegion(10, 5, 4, 4)
	r.Turn = 30
	d := cutDetail(t, m, labels, src, r)
	rep := Check(d.Mesh, DetailLimits)
	if !rep.Valid() || math.Abs(rep.Volume-64) > 1e-9 {
		t.Fatalf("specimen %+v", rep)
	}
	if math.Abs(d.Pieces[0].CutArea-4*4*4) > 1e-9 {
		t.Fatalf("cut area %g", d.Pieces[0].CutArea)
	}
}

// A region around the whole piece cuts nothing and keeps it whole, vertex
// for vertex.
func TestDetailWholePiece(t *testing.T) {
	m, labels, src := oneBox(t)
	d := cutDetail(t, m, labels, src, detailRegion(10, 5, 30, 30))
	if !slices.Equal(d.Mesh.V, m.V) || !slices.Equal(d.Mesh.T, m.T) || d.Pieces[0].CutArea != 0 {
		t.Fatalf("the whole box changed")
	}
	if c := detailCheck(d, "detail-whole"); c.Status != StatusWarn {
		t.Fatalf("whole check %+v", c)
	}
}

// A region that misses the piece, or only touches its side, is refused
// by the region, never saved as an empty file.
func TestDetailEmptyAndGrazing(t *testing.T) {
	m, labels, src := oneBox(t)
	for _, r := range []DetailRegion{detailRegion(50, 50, 4, 4), detailRegion(22, 5, 4, 4)} {
		_, err := CutDetail(m, labels, DetailRequest{Version: 1, Source: src, Region: r}, DetailLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "region" {
			t.Fatalf("%+v: %v", r, err)
		}
	}
	// A sliver 0.1 mm wide is kept, and said to be thinner than a wall.
	d := cutDetail(t, m, labels, src, detailRegion(21.9, 5, 4, 4))
	if c := detailCheck(d, "detail-sliver"); c.Status != StatusWarn || math.Abs(c.Value-0.1) > 1e-9 {
		t.Fatalf("sliver %+v", c)
	}
}

// A raised region keeps what lies between its bottom and top: lowered
// onto the bed, its layers fall by the lowering's remainder off the
// whole piece's lines.
func TestDetailRaisedRegion(t *testing.T) {
	m, labels, src := oneBox(t)
	r := detailRegion(10, 5, 4, 4)
	bottom, top := 1.3, 3.0
	r.Bottom, r.Top = &bottom, &top
	d := cutDetail(t, m, labels, src, r)
	rep := Check(d.Mesh, DetailLimits)
	if !rep.Valid() || math.Abs(rep.Volume-16*1.7) > 1e-9 || rep.Min[2] != 1.3 || rep.Max[2] != 3 {
		t.Fatalf("specimen %+v", rep)
	}
	p := d.Pieces[0]
	if p.Lowered != 1.3 || p.Print[2] != -1.3 {
		t.Fatalf("placed %+v", p)
	}
	// 1.3 mm is six and a half 0.2 mm layers: half a layer off.
	if math.Abs(p.LayerOffset-0.1) > 1e-9 {
		t.Fatalf("layer offset %g", p.LayerOffset)
	}
	if c := detailCheck(d, "detail-bed"); c.Status != StatusWarn || !strings.Contains(c.Detail, "1.3 mm") {
		t.Fatalf("bed %+v", c)
	}
	// A whole number of layers keeps the lines.
	bottom = 1.2
	if p := cutDetail(t, m, labels, src, r).Pieces[0]; p.Lowered != 1.2 || p.LayerOffset != 0 {
		t.Fatalf("placed %+v", p)
	}
}

// Two bodies of one piece: one on the bed, one held 5 mm up by material
// the region leaves out. The kept pieces are counted and the raised one
// is said to float.
func TestDetailSeparateAndFloatingBodies(t *testing.T) {
	m := boxMesh(vec3{0, 0, 0}, vec3{4, 4, 2}, false)
	m.append(boxMesh(vec3{6, 0, 5}, vec3{10, 4, 7}, false))
	m.append(boxMesh(vec3{20, 0, 0}, vec3{24, 4, 2}, false))
	labels := make([]int32, len(m.T)/3)
	src := DetailSource{Title: "Bodies", Settings: detailSettings(t),
		Pieces: []DetailSourcePiece{{Name: "Bodies", Labels: []int32{0}, Print: [3]float64{100, 100, 0}}}}
	d := cutDetail(t, m, labels, src, detailRegion(5, 2, 12, 6))
	if p := d.Pieces[0]; p.Bodies != 2 || p.Floating != 1 {
		t.Fatalf("piece %+v", p)
	}
	if c := detailCheck(d, "detail-floating"); c.Status != StatusWarn || c.Value != 1 {
		t.Fatalf("floating %+v", c)
	}
	if c := detailCheck(d, "detail-bodies"); c.Status != StatusWarn || c.Value != 2 {
		t.Fatalf("bodies %+v", c)
	}
}

// Overlapping parts of one piece, a tube sunk in its foot, are cut each
// on its own, so each stays closed, and are one body: a foot 1.6 mm deep
// under its tube is no sliver.
func TestDetailOverlappingParts(t *testing.T) {
	m := boxMesh(vec3{0, 0, 0}, vec3{10, 10, 1.6}, false)
	m.append(boxMesh(vec3{4, 4, 1}, vec3{6, 6, 20}, false))
	labels := make([]int32, len(m.T)/3)
	src := DetailSource{Title: "Foot", Settings: detailSettings(t),
		Pieces: []DetailSourcePiece{{Name: "Strand", Labels: []int32{0}, Print: [3]float64{100, 100, 0}}}}
	top := 8.
	r := detailRegion(5, 5, 20, 20)
	r.Top = &top
	d := cutDetail(t, m, labels, src, r)
	if p := d.Pieces[0]; p.Bodies != 1 || p.Floating != 0 || p.Parts != 2 {
		t.Fatalf("piece %+v", p)
	}
	if !d.Validated {
		t.Fatalf("not validated %+v", d.Checks)
	}
	if c := detailCheck(d, "detail-sliver"); c.ID != "" {
		t.Fatalf("sliver %+v", c)
	}
	// Nor is a plate thinner than a wall by design, cut across its width.
	plate := boxMesh(vec3{0, 0, 0}, vec3{20, 10, 1.2}, false)
	d = cutDetail(t, plate, make([]int32, len(plate.T)/3), src, detailRegion(5, 5, 6, 20))
	if c := detailCheck(d, "detail-sliver"); c.ID != "" {
		t.Fatalf("plate sliver %+v", c)
	}
}

// A mating pair: a disk with a pocket and the peg that seats in it, each
// its own piece printed apart. Both are cut by one region in the frame
// they share, keep that frame and their own heights on the bed, and the
// gap between them is the whole pieces' gap.
func TestDetailMatingPair(t *testing.T) {
	// The disk: a 30 mm plate 3 mm thick with a 4 mm square pocket 2 mm
	// deep, as a plate below the pocket and four blocks around it.
	disk := boxMesh(vec3{-15, -15, 0}, vec3{15, 15, 1}, false)
	disk.append(boxMesh(vec3{-15, -15, 1}, vec3{-2, 15, 3}, false))
	disk.append(boxMesh(vec3{2, -15, 1}, vec3{15, 15, 3}, false))
	disk.append(boxMesh(vec3{-2, -15, 1}, vec3{2, -2, 3}, false))
	disk.append(boxMesh(vec3{-2, 2, 1}, vec3{2, 15, 3}, false))
	// The peg: 3.8 mm square, its foot on the pocket's floor 0.1 mm clear.
	peg := boxMesh(vec3{-1.9, -1.9, 1.1}, vec3{1.9, 1.9, 30}, false)
	m := &Mesh{}
	m.append(peg)
	m.append(disk)
	labels := make([]int32, len(m.T)/3)
	for k := len(peg.T) / 3; k < len(labels); k++ {
		labels[k] = 1
	}
	src := DetailSource{Title: "Peg and disk", Settings: detailSettings(t), Pieces: []DetailSourcePiece{
		{Name: "Peg", Labels: []int32{0}, Print: [3]float64{20, 20, -1.1}},
		{Name: "Disk", Labels: []int32{1}, Print: [3]float64{80, 80, 0}},
	}}
	top := 10.
	r := detailRegion(0, 0, 12, 12)
	r.Top = &top
	d := cutDetail(t, m, labels, src, r)
	if !d.Validated || len(d.Pieces) != 2 {
		t.Fatalf("%+v", d)
	}
	for k, p := range d.Pieces {
		if p.Lowered != 0 || p.Print[2] != src.Pieces[k].Print[2] {
			t.Fatalf("%s placed %+v", p.Name, p)
		}
	}
	// The peg's side and the pocket's wall stay 0.1 mm apart, read back
	// from the file.
	_, info, err := Read3MF(d.Package)
	if err != nil {
		t.Fatal(err)
	}
	if len(info.Items) != 2 || !strings.Contains(info.Detail, `"kind":"detail"`) || info.Title != "Peg and disk, detail" {
		t.Fatalf("read %+v", info)
	}
	byID := map[int]ReadObject{}
	for _, o := range info.Objects {
		byID[o.ID] = o
	}
	extentOf := func(id int) (lo, hi vec3) {
		o := byID[id]
		ids := o.Components
		if o.Mesh != nil {
			ids = []int{id}
		}
		lo, hi = vec3{math.Inf(1), math.Inf(1), math.Inf(1)}, vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
		for _, j := range ids {
			v := byID[j].Mesh.V
			for i := 0; i < len(v); i += 3 {
				for c := range 3 {
					lo[c], hi[c] = math.Min(lo[c], v[i+c]), math.Max(hi[c], v[i+c])
				}
			}
		}
		return
	}
	plo, phi := extentOf(info.Items[0].Object)
	if plo != (vec3{-1.9, -1.9, 1.1}) || phi != (vec3{1.9, 1.9, 10}) {
		t.Fatalf("peg %v–%v", plo, phi)
	}
	dlo, dhi := extentOf(info.Items[1].Object)
	if dlo != (vec3{-6, -6, 0}) || dhi != (vec3{6, 6, 3}) {
		t.Fatalf("disk %v–%v", dlo, dhi)
	}
	// Side by side on the bed, apart, within it.
	lo0, hi0 := d.Pieces[0].Min[0]+d.Pieces[0].Print[0], d.Pieces[0].Max[0]+d.Pieces[0].Print[0]
	lo1, hi1 := d.Pieces[1].Min[0]+d.Pieces[1].Print[0], d.Pieces[1].Max[0]+d.Pieces[1].Print[0]
	if !(hi0+5 <= lo1+1e-9) || lo0 < 0 || hi1 > 256 {
		t.Fatalf("on the bed %g–%g and %g–%g", lo0, hi0, lo1, hi1)
	}
	for _, p := range d.Pieces {
		if y0, y1 := p.Min[1]+p.Print[1], p.Max[1]+p.Print[1]; y0 < 0 || y1 > 256 || math.Abs((y0+y1)/2-128) > 1e-9 {
			t.Fatalf("%s across %g–%g", p.Name, y0, y1)
		}
	}
	// The peg prints standing on its foot.
	if !strings.HasSuffix(info.Items[0].Transform, " -1.1") || !strings.HasSuffix(info.Items[1].Transform, " 0") {
		t.Fatalf("items %+v", info.Items)
	}
	// Only the pieces named are cut.
	q := DetailRequest{Version: 1, Source: src, Region: r, Keep: []int{1}}
	one, err := CutDetail(m, labels, q, DetailLimits)
	if err != nil || len(one.Pieces) != 1 || one.Pieces[0].Name != "Disk" {
		t.Fatalf("%v %+v", err, one)
	}
}

// Equal requests give equal bytes, and the file holds the source's
// settings as they came.
func TestDetailDeterministic(t *testing.T) {
	m, labels, src := oneBox(t)
	r := detailRegion(20, 5, 10, 4)
	a, b := cutDetail(t, m, labels, src, r), cutDetail(t, m, labels, src, r)
	if !bytes.Equal(a.Package, b.Package) {
		t.Fatal("equal requests gave different files")
	}
	_, info, err := Read3MF(a.Package)
	if err != nil {
		t.Fatal(err)
	}
	if info.Settings != string(src.Settings) {
		t.Fatalf("settings %s", info.Settings)
	}
	var rec struct {
		Kind   string       `json:"kind"`
		Region DetailRegion `json:"region"`
		Pieces []struct {
			Name    string     `json:"name"`
			Print   [3]float64 `json:"print"`
			Whole   [3]float64 `json:"whole"`
			Lowered float64    `json:"lowered"`
		} `json:"pieces"`
	}
	if err := json.Unmarshal([]byte(info.Detail), &rec); err != nil {
		t.Fatal(err)
	}
	if rec.Region.Center != r.Center || rec.Pieces[0].Whole != src.Pieces[0].Print {
		t.Fatalf("record %+v", rec)
	}
}

// Refusals name their field.
func TestDetailRefusals(t *testing.T) {
	m, labels, src := oneBox(t)
	nan := math.NaN()
	cases := map[string]DetailRequest{
		"version":                {Version: 2, Source: src, Region: detailRegion(10, 5, 4, 4)},
		"region.size.0":          {Version: 1, Source: src, Region: detailRegion(10, 5, 0, 4)},
		"region.center.1":        {Version: 1, Source: src, Region: detailRegion(10, nan, 4, 4)},
		"region.top":             {Version: 1, Source: src, Region: DetailRegion{Center: [2]float64{10, 5}, Size: [2]float64{4, 4}, Bottom: ptr(3.), Top: ptr(1.)}},
		"keep.0":                 {Version: 1, Source: src, Region: detailRegion(10, 5, 4, 4), Keep: []int{3}},
		"source.pieces":          {Version: 1, Source: DetailSource{Settings: src.Settings}, Region: detailRegion(10, 5, 4, 4)},
		"source.settings":        {Version: 1, Source: DetailSource{Pieces: src.Pieces}, Region: detailRegion(10, 5, 4, 4)},
		"source.pieces.1.labels": {Version: 1, Source: DetailSource{Settings: src.Settings, Pieces: []DetailSourcePiece{src.Pieces[0], {Name: "Again", Labels: []int32{0}}}}, Region: detailRegion(10, 5, 4, 4)},
		"source.pieces.0.print":  {Version: 1, Source: DetailSource{Settings: src.Settings, Pieces: []DetailSourcePiece{{Name: "Box", Labels: []int32{0}, Print: [3]float64{nan, 0, 0}}}}, Region: detailRegion(10, 5, 4, 4)},
	}
	for field, q := range cases {
		_, err := CutDetail(m, labels, q, DetailLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != field {
			t.Errorf("%s: %v", field, err)
		}
	}
	// A triangle no piece claims is refused.
	bad := slices.Clone(labels)
	bad[0] = 7
	if _, err := CutDetail(m, bad, DetailRequest{Version: 1, Source: src, Region: detailRegion(10, 5, 4, 4)}, DetailLimits); err == nil {
		t.Error("an unclaimed triangle was accepted")
	}
}

func ptr[T any](v T) *T { return &v }

// ParseDetailRequest reads strictly.
func TestParseDetailRequest(t *testing.T) {
	q, err := ParseDetailRequest([]byte(`{"version":1,"source":{"title":"t","settings":{"profile":{}},"pieces":[{"name":"a","labels":[0],"print":[1,2,0]}]},"region":{"center":[1,2],"size":[3,4],"turn":15,"bottom":0.4}}`))
	if err != nil || q.Region.Turn != 15 || *q.Region.Bottom != 0.4 || q.Region.Top != nil {
		t.Fatalf("%+v %v", q, err)
	}
	if _, err := ParseDetailRequest([]byte(`{"version":1,"extra":1}`)); err == nil {
		t.Fatal("an unknown field was accepted")
	}
}
