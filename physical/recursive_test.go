package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"testing"
)

// The expectations below come from the construction's closed forms
// (docs/mathematics.md, Finite recursive solids), not from the builder:
// generation n of a cube of edge a keeps 20ⁿ cells of side s = a/3ⁿ, its
// volume is 20ⁿs³ and its surface (2·20ⁿ + 4·8ⁿ)s², each of the six
// directions facing a sixth of it, and its thinnest web and narrowest
// channel are both one cell, s.

func mengerRequest(depth int, size float64) RecursiveSolidRequest {
	return RecursiveSolidRequest{
		Version: RecursiveSettingsVersion,
		Source:  RecursiveSource{Family: "menger", Depth: depth},
		Size:    size,
		Profile: DefaultProfiles()[0],
	}
}

func mustRecursive(t *testing.T, q RecursiveSolidRequest) *RecursiveSolid {
	t.Helper()
	s, err := BuildRecursiveSolid(q, DefaultRecursiveLimits)
	if err != nil {
		t.Fatalf("%+v: %v", q.Source, err)
	}
	return s
}

func recursiveCheck(t *testing.T, s *RecursiveSolid, id string) CheckItem {
	t.Helper()
	for _, c := range s.Checks {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no %q check in %+v", id, s.Checks)
	return CheckItem{}
}

func ipow(b, e int) int {
	r := 1
	for range e {
		r *= b
	}
	return r
}

func TestRecursiveSolidClosedForms(t *testing.T) {
	for n := 0; n <= 3; n++ {
		a := 81.0
		s := mustRecursive(t, mengerRequest(n, a))
		cell := a / math.Pow(3, float64(n))
		if !s.Validated || !s.Mesh.Valid() {
			t.Fatalf("depth %d: validated %v, mesh %+v, checks %+v", n, s.Validated, s.Mesh, s.Checks)
		}
		if s.Mesh.Components != 1 || s.Mesh.Nested != 0 {
			t.Errorf("depth %d: %d components, %d nested", n, s.Mesh.Components, s.Mesh.Nested)
		}
		cells, squares := ipow(20, n), 2*ipow(20, n)+4*ipow(8, n)
		if s.Construction.Cells != cells || s.Construction.Squares != squares || s.Stats.Triangles != 2*squares {
			t.Errorf("depth %d: %+v, %d triangles; want %d cells, %d squares", n, s.Construction, s.Stats.Triangles, cells, squares)
		}
		if s.Construction.Cell != cell {
			t.Errorf("depth %d: cell %v, want %v", n, s.Construction.Cell, cell)
		}
		if v := float64(cells) * cell * cell * cell; math.Abs(s.Mesh.Volume-v) > 1e-12*v {
			t.Errorf("depth %d: volume %v, want 20ⁿs³ = %v", n, s.Mesh.Volume, v)
		}
		if area := float64(squares) * cell * cell; math.Abs(s.Mesh.Area-area) > 1e-12*area {
			t.Errorf("depth %d: area %v, want %v", n, s.Mesh.Area, area)
		}
		for k := range 3 {
			if d := s.Dimensions[k]; math.Abs(d-a) > 1e-9 {
				t.Errorf("depth %d: dimension %d is %v, want %v", n, k, d, a)
			}
		}
		if s.Mesh.Min[2] != 0 {
			t.Errorf("depth %d: the solid's lowest point is at %v, not on the bed", n, s.Mesh.Min[2])
		}
		// Every triangle carries the generation that exposed it, and each
		// generation's share follows the recurrence: 6·8ⁿ outer squares,
		// 24·20^(g−1)·8^(n−g) for generation g.
		if len(s.Exposed) != s.Stats.Triangles {
			t.Fatalf("depth %d: %d tags for %d triangles", n, len(s.Exposed), s.Stats.Triangles)
		}
		got := make([]int, n+1)
		for _, e := range s.Exposed {
			got[e]++
		}
		for g := range n + 1 {
			want := 6 * ipow(8, n)
			if g > 0 {
				want = 24 * ipow(20, g-1) * ipow(8, n-g)
			}
			if got[g] != 2*want {
				t.Errorf("depth %d: generation %d has %d triangles, want %d", n, g, got[g], 2*want)
			}
		}
		// The construction's own checks pass on the mesh: counts, volume
		// and the genus's Euler characteristic.
		for _, id := range []string{"construction", "volume", "solid", "web", "channel", "envelope"} {
			if c := recursiveCheck(t, s, id); c.Status != StatusPass {
				t.Errorf("depth %d: %s %+v", n, id, c)
			}
		}
	}
}

// Standing on a face, the solid's downward faces off the bed are the
// tunnels' ceilings: a sixth of the surface less the bottom carpet's 8ⁿ.
func TestRecursiveSolidFaceOverhang(t *testing.T) {
	for n := 0; n <= 3; n++ {
		s := mustRecursive(t, mengerRequest(n, 81))
		squares := 2*ipow(20, n) + 4*ipow(8, n)
		cell := 81 / math.Pow(3, float64(n))
		want := float64(squares/6-ipow(8, n)) * cell * cell
		if math.Abs(s.Orientation.Overhang-want) > 1e-9*math.Max(1, want) {
			t.Errorf("depth %d: overhang %v, want %v", n, s.Orientation.Overhang, want)
		}
		if contact := float64(ipow(8, n)) * cell * cell; math.Abs(s.Orientation.Contact-contact) > 1e-9*contact {
			t.Errorf("depth %d: contact %v, want the bottom carpet's %v", n, s.Orientation.Contact, contact)
		}
		if n >= 1 {
			if b := s.Orientation.Bridge; math.Abs(b-81.0/3) > 1e-12 {
				t.Errorf("depth %d: longest bridge %v, want the first tunnel's a/3", n, b)
			}
		}
	}
}

// Standing on a corner, its body diagonal vertical, no face faces down
// within 45°: every face leans 54.7° from the horizontal. It touches the
// bed at one point, which cannot print without a base.
func TestRecursiveSolidOnACorner(t *testing.T) {
	q := mengerRequest(2, 60)
	q.Orientation = OrientCorner
	s := mustRecursive(t, q)
	if s.Orientation.Overhang != 0 || s.Orientation.Unrested != 0 || recursiveCheck(t, s, "overhang").Status != StatusPass {
		t.Errorf("on a corner: %+v, %+v", s.Orientation, recursiveCheck(t, s, "overhang"))
	}
	if h := s.Dimensions[2]; math.Abs(h-60*math.Sqrt(3)) > 1e-9 {
		t.Errorf("height %v, want a√3 = %v", h, 60*math.Sqrt(3))
	}
	// The projection along the diagonal is a regular hexagon of
	// circumradius a√(2/3), its flats across x (a√2) and its corners
	// across y (2a√(2/3)).
	if w := s.Dimensions[0]; math.Abs(w-60*math.Sqrt2) > 1e-9 {
		t.Errorf("width %v, want a√2 = %v", w, 60*math.Sqrt2)
	}
	if w := s.Dimensions[1]; math.Abs(w-120*math.Sqrt(2.0/3)) > 1e-9 {
		t.Errorf("depth %v, want 2a√(2/3) = %v", w, 120*math.Sqrt(2.0/3))
	}
	low := 0
	for i := 2; i < len(s.Solid.V); i += 3 {
		if s.Solid.V[i] < 1e-9 {
			low++
		}
	}
	if low != 1 {
		t.Errorf("%d vertices on the bed, want the one corner", low)
	}
	if c := recursiveCheck(t, s, "contact"); c.Status != StatusFail || !c.Required || s.Validated {
		t.Errorf("a point contact without a base: %+v, validated %v", c, s.Validated)
	}
	if !s.Mesh.Valid() || math.Abs(s.Mesh.Volume-400*math.Pow(60.0/9, 3)) > 1e-9*s.Mesh.Volume {
		t.Errorf("the turned solid: %+v", s.Mesh)
	}
	q.Base = &SurfaceBase{Kind: BaseDisk, Thickness: 2.4, Sink: 1.5, Margin: 4}
	b := mustRecursive(t, q)
	if !b.Validated || len(b.Bases) != 1 || b.Bases[0].Kind != BaseDisk {
		t.Fatalf("with a disk: validated %v, bases %+v, checks %+v", b.Validated, b.Bases, b.Checks)
	}
	if math.Abs(b.Lowest-0.9) > 1e-12 {
		t.Errorf("the corner stands at %v, want thickness − sink", b.Lowest)
	}
	// The one contact vertex is the corner: the disk reaches the margin
	// past it, and covers the sunk corner's section, an equilateral
	// triangle of side sink·√6 and circumradius sink·√2.
	if b.Bases[0].Contacts != 1 || b.Bases[0].Outer != 4 || b.Bases[0].Outer < 1.5*math.Sqrt2 {
		t.Errorf("disk %+v", b.Bases[0])
	}
	if c := recursiveCheck(t, b, "contact"); c.Status != StatusPass || math.Abs(c.Value-1.5*math.Sqrt2) > 1e-12 {
		t.Errorf("contact on a disk: %+v", c)
	}
	if len(b.Exposed) != len(b.Solid.T)/3 {
		t.Errorf("%d tags for %d triangles", len(b.Exposed), len(b.Solid.T)/3)
	}
	for _, e := range b.Exposed[s.Stats.Triangles:] {
		if e != 3 {
			t.Fatalf("a base triangle is tagged %d, want depth + 1", e)
		}
	}
	if face := mustRecursive(t, mengerRequest(2, 60)); face.Orientation.Overhang <= 0 {
		t.Errorf("standing on a face has no overhang to compare: %+v", face.Orientation)
	}
}

// The feature cutoff is exact: a web or channel one cell wide passes at
// the profile's need and fails just under it, whichever bounds.
func TestRecursiveSolidFeatureCutoff(t *testing.T) {
	p := DefaultProfiles()[0]
	need := math.Max(WallNeed(p), GapNeed(p))
	for _, n := range []int{2, 3} {
		at := need * math.Pow(3, float64(n))
		for _, c := range []struct {
			size float64
			ok   bool
		}{{at, true}, {math.Nextafter(at, 0) * (1 - 1e-12), false}} {
			s := mustRecursive(t, mengerRequest(n, c.size))
			if w := recursiveCheck(t, s, "web"); (w.Status == StatusPass) != c.ok || !w.Required || w.Value != s.Construction.Cell {
				t.Errorf("depth %d size %v: web %+v", n, c.size, w)
			}
			if s.Validated != c.ok {
				t.Errorf("depth %d size %v: validated %v", n, c.size, s.Validated)
			}
		}
	}
	// A profile whose gap bounds: the channel fails while the web passes.
	q := mengerRequest(2, 18)
	q.Profile.Gap = 2.5
	s := mustRecursive(t, q)
	if recursiveCheck(t, s, "web").Status != StatusPass || recursiveCheck(t, s, "channel").Status != StatusFail || s.Validated {
		t.Errorf("a 2 mm cell against a 2.5 mm gap: %+v", s.Checks)
	}
}

func TestRecursiveSolidRefusals(t *testing.T) {
	for _, c := range []struct {
		edit  func(*RecursiveSolidRequest)
		field string
	}{
		{func(q *RecursiveSolidRequest) { q.Source.Family = "sierpinski" }, "source.family"},
		{func(q *RecursiveSolidRequest) { q.Source.Depth = -1 }, "source.depth"},
		{func(q *RecursiveSolidRequest) { q.Source.Depth = 99 }, "source.depth"},
		{func(q *RecursiveSolidRequest) { q.Size = 2000.5 }, "size"},
		{func(q *RecursiveSolidRequest) { q.Source.Name = strings.Repeat("x", 121) }, "source.name"},
		{func(q *RecursiveSolidRequest) { q.Size = 0 }, "size"},
		{func(q *RecursiveSolidRequest) { q.Size = math.NaN() }, "size"},
		{func(q *RecursiveSolidRequest) { q.Size = math.Inf(1) }, "size"},
		{func(q *RecursiveSolidRequest) { q.Orientation = "edge" }, "orientation"},
		{func(q *RecursiveSolidRequest) { q.Base = &SurfaceBase{Kind: BaseRing, Thickness: 2, Sink: 1} }, "base.kind"},
		{func(q *RecursiveSolidRequest) { q.Base = &SurfaceBase{Kind: BaseDisk, Thickness: 0.1, Sink: 0.05} }, "base.thickness"},
		{func(q *RecursiveSolidRequest) { q.Profile.Nozzle = -1 }, "profile.nozzle"},
	} {
		q := mengerRequest(1, 30)
		c.edit(&q)
		_, err := BuildRecursiveSolid(q, DefaultRecursiveLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("want a refusal of %q, got %v", c.field, err)
		}
	}
	if _, err := ParseRecursiveSolidRequest([]byte(`{"version":2}`)); err == nil {
		t.Error("version 2 read")
	}
	if _, err := ParseRecursiveSolidRequest([]byte(`{"version":1,"extra":1}`)); err == nil {
		t.Error("an unknown field read")
	}
}

// The deepest admitted generation fits the check's and the package's
// limits in both stances; one deeper is refused by name before anything
// is built.
func TestRecursiveSolidCeilings(t *testing.T) {
	nativeOnly(t)
	if testing.Short() {
		t.Skip("builds generation 4 twice")
	}
	for _, orient := range []string{OrientFace, OrientCorner} {
		q := mengerRequest(4, 200)
		q.Orientation = orient
		q.Profile.Wall = 1.2
		if orient == OrientCorner {
			q.Size = 140
			q.Base = &SurfaceBase{Kind: BaseDisk, Thickness: 2.4, Sink: 1.5, Margin: 4}
		}
		s := mustRecursive(t, q)
		if !s.Validated || s.Mesh.Unresolved || s.Stats.PairTests > DefaultRecursiveLimits.PairTests || s.Stats.PackageBytes > DefaultRecursiveLimits.Package {
			t.Errorf("generation 4 %s: validated %v, %d pair tests, %d bytes, checks %+v", orient, s.Validated, s.Stats.PairTests, s.Stats.PackageBytes, s.Checks)
		}
	}
	q := mengerRequest(5, 240)
	var fe *FieldError
	if _, err := BuildRecursiveSolid(q, DefaultRecursiveLimits); !errors.As(err, &fe) || fe.Field != "source.depth" {
		t.Errorf("generation 5: %v", err)
	}
}

// The package reads back as the solid, and records its source and
// settings: building from the settings gives the same bytes.
func TestRecursiveSolidPackage(t *testing.T) {
	q := mengerRequest(2, 45)
	q.Source.Name = "Menger, generation 2"
	q.Orientation = OrientCorner
	q.Base = &SurfaceBase{Kind: BaseDisk, Thickness: 2.4, Sink: 1.5, Margin: 4}
	s := mustRecursive(t, q)
	m, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	if info.Title != q.Source.Name || info.Parts != 2 || len(m.T) != len(s.Solid.T) || len(m.V) != len(s.Solid.V) {
		t.Errorf("readback: %q, %d parts, %d triangles, %d coordinates; built %d, %d", info.Title, info.Parts, len(m.T)/3, len(m.V), len(s.Solid.T)/3, len(s.Solid.V))
	}
	var src struct {
		Family, Generator string
		Depth, Cells      int
		Squares, Genus    int
		Cell              float64
	}
	if err := json.Unmarshal([]byte(info.Source), &src); err != nil {
		t.Fatalf("tg:source %q: %v", info.Source, err)
	}
	if src.Family != "menger" || src.Depth != 2 || src.Cells != 400 || src.Squares != 1056 || src.Genus != 81 || src.Cell != 5 || src.Generator == "" {
		t.Errorf("tg:source %+v", src)
	}
	again, err := ParseRecursiveSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	r := mustRecursive(t, again)
	if !bytes.Equal(r.Package, s.Package) {
		t.Error("building from the package's settings gives other bytes")
	}
}

// The volume check notices one missing cell of the deepest generation.
func TestRecursiveVolumeSeesOneCell(t *testing.T) {
	s := 140.0 / 81
	cells := ipow(20, 4)
	if c := recursiveVolume(float64(cells)*s*s*s, cells, s); c.Status != StatusPass {
		t.Errorf("exact: %+v", c)
	}
	if c := recursiveVolume(float64(cells-1)*s*s*s, cells, s); c.Status != StatusFail {
		t.Errorf("one cell short: %+v", c)
	}
}

// A base too narrow for the sunk corner's section fails the contact.
func TestRecursiveSolidNarrowBase(t *testing.T) {
	q := mengerRequest(1, 30)
	q.Orientation = OrientCorner
	q.Base = &SurfaceBase{Kind: BaseDisk, Thickness: 4, Sink: 3, Margin: 2}
	s := mustRecursive(t, q)
	if c := recursiveCheck(t, s, "contact"); c.Status != StatusFail || s.Validated {
		t.Errorf("a 2 mm margin around a section reaching %v mm: %+v", 3*math.Sqrt2, c)
	}
	q.Base.Margin = q.Base.Sink * math.Sqrt2
	if c := recursiveCheck(t, mustRecursive(t, q), "contact"); c.Status != StatusPass {
		t.Errorf("a margin just covering the section: %+v", c)
	}
}
