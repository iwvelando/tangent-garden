package physical

import (
	"errors"
	"math"
	"testing"
)

func withBase(q SurfaceSolidRequest, kind string) SurfaceSolidRequest {
	q.Base = &SurfaceBase{Kind: kind, Thickness: 2.4, Sink: 1.5, Margin: 4}
	return q
}

func surfaceCaseRequest(t *testing.T, name string) SurfaceSolidRequest {
	t.Helper()
	for _, c := range SurfaceCorpus() {
		if c.Name == name {
			return c.Request
		}
	}
	t.Fatalf("no case %s", name)
	return SurfaceSolidRequest{}
}

// A helicoid stood on its end touches the bed along one edge through its
// axis: one disk, centered on the axis, the solid sunk into it, written
// as a second part of the one object.
func TestSurfaceBaseHelicoid(t *testing.T) {
	q := withBase(surfaceCaseRequest(t, "helicoid"), "disk")
	s := buildSurface(t, q)
	if !s.Validated || len(s.Bases) != 1 {
		t.Fatalf("one base: %+v %+v", s.Bases, s.Checks)
	}
	b := s.Bases[0]
	if b.Kind != "disk" || math.Hypot(b.Center[0], b.Center[1]) > 0.5 || b.Outer < 4 {
		t.Fatalf("a disk on the axis: %+v", b)
	}
	if c := scheck(s, "base"); c == nil || c.Status != StatusPass {
		t.Fatalf("base check: %+v", c)
	}
	if lo := s.Lowest; math.Abs(lo-(2.4-1.5)) > 1e-9 {
		t.Fatalf("the solid sinks 1.5 mm into a 2.4 mm base: lowest at %v", lo)
	}
	_, info, err := Read3MF(s.Package)
	if err != nil || info.Parts != 2 {
		t.Fatalf("two parts: %v %+v", err, info.Parts)
	}
	if s.Mesh.Min[2] < 0 || s.Dimensions[2] < 122 {
		t.Fatalf("dimensions include the base: %v", s.Dimensions)
	}
}

// The catenoid's bottom rim is a circle: a ring under it, inset on both
// sides by the margin, holding π(R² − r²) times its thickness; asked for a
// disk, the same contact gets a solid disk.
func TestSurfaceBaseCatenoidRing(t *testing.T) {
	ring := buildSurface(t, withBase(surfaceCaseRequest(t, "catenoid"), "ring"))
	if !ring.Validated || len(ring.Bases) != 1 || ring.Bases[0].Kind != "ring" {
		t.Fatalf("a ring: %+v %+v", ring.Bases, ring.Checks)
	}
	b := ring.Bases[0]
	// The rim's contact lies 4 mm inside the ring's edges on both sides;
	// what is left is a narrow donut about a wide hole.
	if !(b.Inner > b.Outer/2 && b.Outer-b.Inner < 16) {
		t.Fatalf("a donut about the rim: %+v", b)
	}
	// Every vertex sunk into the ring lies the margin inside both its edges.
	in := ring.Solid
	for i := 0; i < 3*ring.Stats.Vertices; i += 3 {
		if in.V[i+2] > 2.4 {
			continue
		}
		d := math.Hypot(in.V[i]-b.Center[0], in.V[i+1]-b.Center[1])
		if d < b.Inner+4-1e-9 || d > b.Outer-4+1e-9 {
			t.Fatalf("a sunk vertex %v from the center, the ring %v–%v", d, b.Inner, b.Outer)
		}
	}
	want := math.Pi * (b.Outer*b.Outer - b.Inner*b.Inner) * 2.4
	if !within1(b.Volume, want, 0.002) {
		t.Fatalf("ring volume %v, want %v", b.Volume, want)
	}
	disk := buildSurface(t, withBase(surfaceCaseRequest(t, "catenoid"), "disk"))
	if len(disk.Bases) != 1 || disk.Bases[0].Kind != "disk" || disk.Bases[0].Inner != 0 {
		t.Fatalf("a disk: %+v", disk.Bases)
	}
}

// Where the solid touches the bed in several places, each gets its own
// base; a ring asked where a contact has no hole is a disk.
func TestSurfaceBaseSeveralContacts(t *testing.T) {
	s := buildSurface(t, withBase(surfaceCaseRequest(t, "tanglecube"), "ring"))
	if !s.Validated || len(s.Bases) < 2 {
		t.Fatalf("several bases: %+v %+v", s.Bases, s.Checks)
	}
	for _, b := range s.Bases {
		if b.Kind != "disk" || b.Outer > 30 {
			t.Fatalf("a small disk under each lobe: %+v", b)
		}
	}
	_, info, err := Read3MF(s.Package)
	if err != nil || info.Parts != 1+len(s.Bases) {
		t.Fatalf("a part per base: %v %d", err, info.Parts)
	}
	// The coil touches at one corner: one small disk.
	c := buildSurface(t, withBase(surfaceCaseRequest(t, "coil"), "disk"))
	if len(c.Bases) != 1 || c.Bases[0].Outer > c.Dimensions[0]/3 {
		t.Fatalf("a small disk at the coil's corner: %+v of %v", c.Bases, c.Dimensions)
	}
}

// Automatic orientation turns the solid to the least overhang: the monkey
// saddle stood on an edge overhangs less than as the study holds it.
func TestSurfaceAutomaticOrientation(t *testing.T) {
	q := surfaceCaseRequest(t, "monkey")
	q.Orientation = ""
	study := buildSurface(t, q)
	q.Orientation = OrientAuto
	auto := buildSurface(t, q)
	if !(auto.Orientation.Overhang < 0.8*study.Orientation.Overhang) || !auto.Validated {
		t.Fatalf("overhang %v automatic against %v as the study", auto.Orientation.Overhang, study.Orientation.Overhang)
	}
	// A rigid turn: the volume and the walls are unchanged.
	if !within1(auto.Mesh.Volume, study.Mesh.Volume, 1e-9) || math.Abs(auto.Wall.Min-study.Wall.Min) > 1e-6 {
		t.Fatalf("volume %v against %v", auto.Mesh.Volume, study.Mesh.Volume)
	}
	// Stood on its edge it touches along an open curve, which surrounds no
	// hole: asked for a ring, it gets a disk.
	q.Base = &SurfaceBase{Kind: BaseRing, Thickness: 2.4, Sink: 1.5, Margin: 4}
	if r := buildSurface(t, q); len(r.Bases) != 1 || r.Bases[0].Kind != BaseDisk {
		t.Fatalf("a disk under an open contact: %+v", r.Bases)
	}
	// The down direction is a unit vector, and as the study it is −z.
	d := auto.Orientation.Down
	if math.Abs(math.Hypot(d[0], math.Hypot(d[1], d[2]))-1) > 1e-12 || study.Orientation.Down != [3]float64{0, 0, -1} {
		t.Fatalf("down %v, study %v", d, study.Orientation.Down)
	}
}

// What rests on the bed is not overhang: a slab lying flat has none,
// though its whole underside faces down.
func TestSurfaceOverhangLeavesOutTheBed(t *testing.T) {
	s := buildSurface(t, surfaceRequest(patchSource("paraboloid", 0, 0, 0, -1, 1, -0.5, 0.5), TreatmentShell, SideSymmetric, 2.5, 60))
	if s.Orientation.Overhang != 0 {
		t.Fatalf("a flat slab overhangs %v mm²", s.Orientation.Overhang)
	}
	// Upside down on a stand of its own it would: a bowl as the study
	// holds it opens upward and its outside overhangs.
	bowl := buildSurface(t, surfaceRequest(patchSource("ellipsoid", 1, 1, 1, 0, 2*math.Pi, -math.Pi/2, -0.4), TreatmentShell, SideOutward, 2, 80))
	if !(bowl.Orientation.Overhang > 100) {
		t.Fatalf("a bowl's outside overhangs: %v", bowl.Orientation.Overhang)
	}
}

// The overhang is a note: none passes, some is noted with its area and
// share; it never fails the solid.
func TestSurfaceOverhangNote(t *testing.T) {
	slab := buildSurface(t, surfaceRequest(patchSource("paraboloid", 0, 0, 0, -1, 1, -0.5, 0.5), TreatmentShell, SideSymmetric, 2.5, 60))
	c := scheck(slab, "overhang")
	if c == nil || c.Required || c.Status != StatusPass || c.Value != 0 {
		t.Fatalf("a flat slab's overhang note: %+v", c)
	}
	bowl := buildSurface(t, surfaceRequest(patchSource("ellipsoid", 1, 1, 1, 0, 2*math.Pi, -math.Pi/2, -0.4), TreatmentShell, SideOutward, 2, 80))
	c = scheck(bowl, "overhang")
	if c == nil || c.Required || c.Status != StatusWarn || c.Value != bowl.Orientation.Overhang || !bowl.Validated {
		t.Fatalf("a bowl's overhang note: %+v, validated %v", c, bowl.Validated)
	}
}

func TestSurfaceBaseRefusals(t *testing.T) {
	for _, tc := range []struct {
		field string
		edit  func(*SurfaceSolidRequest)
	}{
		{"base.kind", func(q *SurfaceSolidRequest) { q.Base.Kind = "square" }},
		{"base.thickness", func(q *SurfaceSolidRequest) { q.Base.Thickness = 0.1 }},
		{"base.sink", func(q *SurfaceSolidRequest) { q.Base.Sink = 3 }},
		{"base.margin", func(q *SurfaceSolidRequest) { q.Base.Margin = -1 }},
		{"orientation", func(q *SurfaceSolidRequest) { q.Orientation = "sideways" }},
	} {
		q := withBase(surfaceCaseRequest(t, "coil"), "disk")
		tc.edit(&q)
		_, err := BuildSurfaceSolid(q, DefaultSurfaceLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != tc.field {
			t.Errorf("want %s, got %v", tc.field, err)
		}
	}
}
