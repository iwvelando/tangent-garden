package physical

import (
	"bytes"
	"errors"
	"math"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine4"
)

// #550 research: a true 3D section of a 4D polytope as a convex solid.
// Expectations come from the declared inequalities and closed forms, not
// from the engine's facets.

func sectionRequest(object, configuration string, angles [6]float64, h, size float64) SectionSolidRequest {
	q := engine4.Request{Object: object, Mode: "section", Angles: angles, Slice: h, Count: 1}
	if object == "cell24" {
		q.Cell24 = &engine4.PairParameters{View: "crystal"}
	} else {
		q.Cell16 = &engine4.PairParameters{View: "crystal"}
	}
	return SectionSolidRequest{Version: 1, Source: SectionSource{Section: q, Configuration: configuration}, Size: size, Profile: DefaultProfiles()[0]}
}

func buildSection(t *testing.T, q SectionSolidRequest) *SectionSolid {
	t.Helper()
	s, err := BuildSectionSolid(q, DefaultSectionLimits)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func sectionCheck(t *testing.T, s *SectionSolid, id string) CheckItem {
	t.Helper()
	for _, c := range s.Checks {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no %s check in %v", id, s.Checks)
	return CheckItem{}
}

// The unrotated central sections have closed forms: the 24-cell's is the
// cuboctahedron |x|, |y|, |z| ≤ 1, |x| + |y| + |z| ≤ 2 (volume 20/3), its
// dual's the rhombic dodecahedron |x| + |y| ≤ 1 … (volume 2); the
// tesseract's the cube [−1, 1]³ (8) and the 16-cell's the octahedron
// |x| + |y| + |z| ≤ 1 (4/3). Each has largest extent 2, so a size S scales
// by S/2.
func TestSectionSolidClosedForms(t *testing.T) {
	var zero [6]float64
	for _, c := range []struct {
		object, configuration string
		volume                float64
		v, f, triangles       int
	}{
		{"cell24", "primal", 20.0 / 3, 12, 14, 8 + 6*2},
		{"cell24", "dual", 2, 14, 12, 12 * 2},
		{"cell16", "primal", 8, 8, 6, 6 * 2},
		{"cell16", "dual", 4.0 / 3, 6, 8, 8},
	} {
		s := buildSection(t, sectionRequest(c.object, c.configuration, zero, 0, 80))
		if !s.Validated || !s.Mesh.Valid() {
			t.Fatalf("%s %s: not validated: %+v", c.object, c.configuration, s.Checks)
		}
		k := 40.
		if math.Abs(s.Scale-k) > 1e-12 {
			t.Fatalf("scale %v", s.Scale)
		}
		if want := c.volume * k * k * k; math.Abs(s.Mesh.Volume/want-1) > 1e-12 {
			t.Fatalf("%s %s: volume %v, want %v", c.object, c.configuration, s.Mesh.Volume, want)
		}
		if s.Section.Vertices != c.v || s.Section.Facets != c.f || len(s.Solid.T)/3 != c.triangles {
			t.Fatalf("%s %s: %d vertices, %d facets, %d triangles", c.object, c.configuration, s.Section.Vertices, s.Section.Facets, len(s.Solid.T)/3)
		}
		if s.Section.Vertices-s.Section.Edges+s.Section.Facets != 2 {
			t.Fatal("Euler")
		}
		for _, d := range s.Dimensions {
			if math.Abs(d-80) > 1e-9 {
				t.Fatalf("dimensions %v", s.Dimensions)
			}
		}
	}
}

// A generic section: every vertex of the solid, carried back through the
// placement, is a section vertex of the rotated polytope, inside every
// inequality and on exactly its listed cells; the volume is the convex
// hull's of those vertices, found independently; and the least width is
// no more than any direction's.
func TestSectionSolidGeneric(t *testing.T) {
	angles := [6]float64{0.31, -0.2, 0.47, 0.25, 0.12, -0.38}
	for _, c := range []struct {
		object, configuration string
		h                     float64
	}{
		{"cell24", "primal", 0.37},
		{"cell24", "dual", -0.21},
		{"cell16", "primal", 0.6},
		{"cell16", "dual", 0.18},
	} {
		q := sectionRequest(c.object, c.configuration, angles, c.h, 100)
		s := buildSection(t, q)
		if !s.Mesh.Valid() || sectionCheck(t, s, "incidence").Status != StatusPass {
			t.Fatalf("%s %s: %+v", c.object, c.configuration, s.Checks)
		}
		src, err := engine4.PrintSection(q.Source.Section, c.configuration)
		if err != nil {
			t.Fatal(err)
		}
		// Back to source units: undo the bed placement and the turn.
		back := func(p vec3) vec3 {
			p = p.sub(vec3(s.Offset)).mul(1 / s.Scale)
			var x vec3
			for i := range 3 {
				for j := range 3 {
					x[i] += s.Rotation[j][i] * p[j] // Rᵀ p
				}
			}
			return x
		}
		for i := 0; i < len(s.Solid.V)/3; i++ {
			p := back(s.Solid.vertex(int32(i)))
			x := engine4.Vec4{p[0], p[1], p[2], c.h}
			for _, n := range src.Normals {
				if v := n[0]*x[0] + n[1]*x[1] + n[2]*x[2] + n[3]*x[3]; v > 1+1e-9 {
					t.Fatalf("vertex %d outside an inequality: %v", i, v)
				}
			}
			best := math.Inf(1)
			for _, q := range src.Section.Points {
				best = math.Min(best, vec3{q[0], q[1], q[2]}.sub(p).norm())
			}
			if best > 1e-9 {
				t.Fatalf("vertex %d is not a section vertex (%g)", i, best)
			}
		}
		pts := make([]vec3, len(src.Section.Points))
		for i, p := range src.Section.Points {
			pts[i] = vec3{p[0], p[1], p[2]}
		}
		if hull := hullVolume(pts) * math.Pow(s.Scale, 3); math.Abs(s.Mesh.Volume/hull-1) > 1e-9 {
			t.Fatalf("%s %s: mesh volume %v, hull %v", c.object, c.configuration, s.Mesh.Volume, hull)
		}
		// The least width over many directions bounds the reported one from
		// above, and comes close to it.
		least := math.Inf(1)
		for i := range 20000 {
			z := 1 - 2*(float64(i)+0.5)/20000
			phi := float64(i) * math.Pi * (3 - math.Sqrt(5))
			d := vec3{math.Sqrt(1-z*z) * math.Cos(phi), math.Sqrt(1-z*z) * math.Sin(phi), z}
			lo, hi := math.Inf(1), math.Inf(-1)
			for k := 0; k < len(s.Solid.V)/3; k++ {
				v := s.Solid.vertex(int32(k)).dot(d)
				lo, hi = math.Min(lo, v), math.Max(hi, v)
			}
			least = math.Min(least, hi-lo)
		}
		if s.Width.Min > least+1e-9 || s.Width.Min < least*0.98 {
			t.Fatalf("%s %s: width %v, sampled %v", c.object, c.configuration, s.Width.Min, least)
		}
	}
}

// hullVolume is a brute-force convex hull's volume: every plane through
// three points with all points on one side bounds it, and the hull is the
// cones from the centroid over those faces' polygons.
func hullVolume(p []vec3) float64 {
	c := vec3{}
	for _, x := range p {
		c = c.add(x.mul(1 / float64(len(p))))
	}
	seen := map[[4]int64]bool{}
	vol := 0.
	for i := range p {
		for j := i + 1; j < len(p); j++ {
			for k := j + 1; k < len(p); k++ {
				n := p[j].sub(p[i]).cross(p[k].sub(p[i]))
				if n.norm() < 1e-12 {
					continue
				}
				n = n.mul(1 / n.norm())
				d := n.dot(p[i])
				if n.dot(c) > d {
					n, d = n.mul(-1), -d
				}
				above := false
				var on []vec3
				for _, x := range p {
					switch v := n.dot(x) - d; {
					case v > 1e-9:
						above = true
					case v > -1e-9:
						on = append(on, x)
					}
				}
				if above {
					continue
				}
				key := [4]int64{int64(math.Round(n[0] * 1e6)), int64(math.Round(n[1] * 1e6)), int64(math.Round(n[2] * 1e6)), int64(math.Round(d * 1e6))}
				if seen[key] {
					continue
				}
				seen[key] = true
				// The face's area: its points in angular order about their mean.
				m := vec3{}
				for _, x := range on {
					m = m.add(x.mul(1 / float64(len(on))))
				}
				u := on[0].sub(m).mul(1 / on[0].sub(m).norm())
				w := n.cross(u)
				ang := func(x vec3) float64 { return math.Atan2(x.sub(m).dot(w), x.sub(m).dot(u)) }
				for a := range on {
					for b := a + 1; b < len(on); b++ {
						if ang(on[b]) < ang(on[a]) {
							on[a], on[b] = on[b], on[a]
						}
					}
				}
				area := 0.
				for a := range on {
					area += on[a].sub(m).cross(on[(a+1)%len(on)].sub(m)).dot(n) / 2
				}
				vol += area * (d - n.dot(c)) / 3
			}
		}
	}
	return vol
}

// Contacts of lower dimension are refused by name: a point, a segment or a
// polygon has no volume, and a miss nothing to print.
func TestSectionSolidContactsRefused(t *testing.T) {
	cases := []struct {
		a      [6]float64
		h      float64
		word   string
		inside float64
	}{
		{[6]float64{}, 2.8, "misses", 0.9},
		{[6]float64{0, 0, 0, math.Pi / 2, math.Pi / 4, 0}, math.Sqrt2, "point", math.Sqrt2 - 1e-3},
		{[6]float64{0, 0, 0, math.Pi / 2, math.Asin(1 / math.Sqrt(5)), math.Asin(1 / math.Sqrt(6))}, 3 / math.Sqrt(6), "edge", 3/math.Sqrt(6) - 1e-3},
		{[6]float64{0, 0, 0, math.Atan(3), math.Asin(1 / math.Sqrt(11)), math.Asin(1 / math.Sqrt(12))}, 2 / math.Sqrt(3), "face", 2/math.Sqrt(3) - 1e-3},
	}
	for _, c := range cases {
		_, err := BuildSectionSolid(sectionRequest("cell24", "primal", c.a, c.h, 100), DefaultSectionLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "source.section.slice" || !strings.Contains(fe.Message, c.word) {
			t.Fatalf("h %v: %v, want a refusal under the slice naming %q", c.h, err, c.word)
		}
		// Just inside, it is a solid.
		s := buildSection(t, sectionRequest("cell24", "primal", c.a, c.inside, 100))
		if s.Section.Dimension != 3 || !s.Mesh.Valid() {
			t.Fatalf("inside %v: %+v", c.h, s.Section)
		}
	}
}

// Rounding is magnified with the solid: a section a hair inside a contact
// is a true solid, but its coordinates carry the contact band's error
// times the scale, and the precision check says so.
func TestSectionSolidPrecision(t *testing.T) {
	a := [6]float64{0, 0, 0, math.Pi / 2, math.Pi / 4, 0}
	far := buildSection(t, sectionRequest("cell24", "primal", a, math.Sqrt2-1e-3, 100))
	if c := sectionCheck(t, far, "precision"); c.Status != StatusPass {
		t.Fatalf("1e-3 inside: %+v", c)
	}
	near := buildSection(t, sectionRequest("cell24", "primal", a, math.Sqrt2-1e-12, 100))
	if c := sectionCheck(t, near, "precision"); c.Status != StatusFail || !c.Required || near.Validated {
		t.Fatalf("1e-12 inside: %+v", c)
	}
}

func TestSectionSolidRefusals(t *testing.T) {
	var zero [6]float64
	for _, c := range []struct {
		field string
		edit  func(*SectionSolidRequest)
	}{
		{"source.section.count", func(q *SectionSolidRequest) { q.Source.Section.Count = 3 }},
		{"source.section.mode", func(q *SectionSolidRequest) { q.Source.Section.Mode = "perspective" }},
		{"source.section.object", func(q *SectionSolidRequest) { q.Source.Section.Object = "tesseract" }},
		{"source.configuration", func(q *SectionSolidRequest) { q.Source.Configuration = "both" }},
		{"source.section.angles.2", func(q *SectionSolidRequest) { q.Source.Section.Angles[2] = math.Inf(1) }},
		{"size", func(q *SectionSolidRequest) { q.Size = 5 }},
		{"orientation", func(q *SectionSolidRequest) { q.Orientation = "upside" }},
		{"source.name", func(q *SectionSolidRequest) { q.Source.Name = strings.Repeat("x", 121) }},
		{"profile.wall", func(q *SectionSolidRequest) { q.Profile.Wall = -1 }},
	} {
		q := sectionRequest("cell24", "primal", zero, 0, 80)
		c.edit(&q)
		_, err := BuildSectionSolid(q, DefaultSectionLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Fatalf("%s: %v", c.field, err)
		}
	}
	// No camera enters a request.
	if _, err := ParseSectionSolidRequest([]byte(`{"version":1,"source":{"section":{"object":"cell24"},"configuration":"primal"},"size":80,"camera":{"yaw":1},"profile":{}}`)); err == nil {
		t.Fatal("a camera was read")
	}
}

// The 4D transform and the plane decide the solid; equal requests give
// equal packages.
func TestSectionSolidFollowsTheSource(t *testing.T) {
	angles := [6]float64{0.31, -0.2, 0.47, 0.25, 0.12, -0.38}
	a := buildSection(t, sectionRequest("cell24", "primal", angles, 0.37, 100))
	b := buildSection(t, sectionRequest("cell24", "primal", angles, 0.37, 100))
	if !bytes.Equal(a.Package, b.Package) {
		t.Fatal("equal requests, different packages")
	}
	turned := angles
	turned[3] += 0.1
	for _, q := range []SectionSolidRequest{sectionRequest("cell24", "primal", turned, 0.37, 100), sectionRequest("cell24", "primal", angles, 0.5, 100)} {
		c := buildSection(t, q)
		if bytes.Equal(a.Package, c.Package) || c.Mesh.Volume == a.Mesh.Volume {
			t.Fatal("a different source made the same solid")
		}
	}
	// The package reads back with its settings and the source's incidence.
	m, info, err := Read3MF(a.Package)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.T) != len(a.Solid.T) || !strings.Contains(info.Source, `"facetCells"`) || !strings.Contains(info.Settings, `"configuration":"primal"`) {
		t.Fatalf("readback: %d triangles, source %q", len(m.T)/3, info.Source[:min(80, len(info.Source))])
	}
}

// Resting on a facet: the chosen facet lies on the bed, and no other facet
// would hang less.
func TestSectionSolidRestsOnAFacet(t *testing.T) {
	angles := [6]float64{0.31, -0.2, 0.47, 0.25, 0.12, -0.38}
	q := sectionRequest("cell24", "dual", angles, -0.21, 100)
	q.Orientation = OrientAuto
	s := buildSection(t, q)
	if s.Orientation.Kind != OrientAuto || s.Orientation.Facet < 0 {
		t.Fatalf("%+v", s.Orientation)
	}
	low := 0
	for i := 0; i < len(s.Solid.V)/3; i++ {
		if math.Abs(s.Solid.V[3*i+2]) < 1e-9 {
			low++
		}
	}
	if low < 3 {
		t.Fatalf("%d vertices on the bed", low)
	}
	study := buildSection(t, sectionRequest("cell24", "dual", angles, -0.21, 100))
	if s.Orientation.Overhang > study.Orientation.Overhang+1e-9 {
		t.Fatalf("resting overhang %v above the study's %v", s.Orientation.Overhang, study.Orientation.Overhang)
	}
	for _, o := range s.Orientation.Candidates {
		if o < s.Orientation.Overhang-1e-9 {
			t.Fatalf("a facet hangs %v, less than the chosen %v", o, s.Orientation.Overhang)
		}
	}
	if math.Abs(s.Mesh.Volume/math.Pow(s.Scale, 3)/(study.Mesh.Volume/math.Pow(study.Scale, 3))-1) > 1e-12 {
		t.Fatal("turning changed the volume")
	}
	if ext := math.Max(s.Dimensions[0], math.Max(s.Dimensions[1], s.Dimensions[2])); math.Abs(ext-100) > 1e-9 {
		t.Fatalf("largest extent %v after the turn", ext)
	}
}

// A wall need above the solid's least width fails the width check.
func TestSectionSolidWidth(t *testing.T) {
	q := sectionRequest("cell24", "primal", [6]float64{}, 0, 20)
	if c := sectionCheck(t, buildSection(t, q), "width"); c.Status != StatusPass || math.Abs(c.Value-20) > 1e-9 {
		t.Fatalf("%+v", c)
	}
	q.Profile.Wall = 25
	if s := buildSection(t, q); sectionCheck(t, s, "width").Status != StatusFail || s.Validated {
		t.Fatal("a 25 mm wall need passed a 20 mm solid")
	}
}

// The incidence check tells a section from a corrupted one: a vertex
// missing a cell it lies on, a facet claiming a cell its vertex is not on,
// a vertex off the plane, and one pushed outside the solid.
func TestSectionIncidenceCatchesDisagreements(t *testing.T) {
	q := sectionRequest("cell24", "primal", [6]float64{0.31, -0.2, 0.47, 0.25, 0.12, -0.38}, 0.37, 100).Source.Section
	fresh := func() *engine4.SectionSource {
		s, err := engine4.PrintSection(q, "primal")
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	if p := sectionIncidence(fresh()); len(p) != 0 {
		t.Fatalf("the engine's own section: %v", p)
	}
	for _, c := range []struct {
		word   string
		damage func(s *engine4.SectionSource)
	}{
		{"disagree", func(s *engine4.SectionSource) { s.Section.VertexCells[0] = s.Section.VertexCells[0][1:] }},
		{"is not on its cell", func(s *engine4.SectionSource) {
			f := &s.Section.Facets[0]
			for k := range s.Normals {
				if !slices.Contains(f.Cells, k) {
					f.Cells = append(f.Cells, k)
					return
				}
			}
		}},
		{"off the plane", func(s *engine4.SectionSource) { s.Section.FourPoints[1][3] += 1e-9 }},
		{"outside", func(s *engine4.SectionSource) {
			for k := range 4 {
				s.Section.FourPoints[2][k] *= 1.01
			}
		}},
	} {
		s := fresh()
		c.damage(s)
		p := sectionIncidence(s)
		if len(p) == 0 || !strings.Contains(strings.Join(p, "; "), c.word) {
			t.Fatalf("%s: %v", c.word, p)
		}
	}
}

// The tesseract cut near a vertex, corner first, is a regular tetrahedron:
// its least width runs between opposite edges, a/√2 for edge a, less than
// any facet's height.
func TestSectionSolidWidthBetweenEdges(t *testing.T) {
	corner := [6]float64{0, 0, 0, math.Pi / 4, math.Asin(1 / math.Sqrt(3)), math.Pi / 6}
	s := buildSection(t, sectionRequest("cell16", "primal", corner, 1.5, 60))
	if s.Section.Vertices != 4 || s.Section.Facets != 4 {
		t.Fatalf("%d vertices, %d facets", s.Section.Vertices, s.Section.Facets)
	}
	a := s.Shortest
	for i := range 4 {
		for j := i + 1; j < 4; j++ {
			if e := s.Solid.vertex(int32(i)).sub(s.Solid.vertex(int32(j))).norm(); math.Abs(e/a-1) > 1e-9 {
				t.Fatalf("edge %v, shortest %v", e, a)
			}
		}
	}
	if math.Abs(s.Width.Min/(a/math.Sqrt2)-1) > 1e-9 {
		t.Fatalf("width %v, want %v", s.Width.Min, a/math.Sqrt2)
	}
}
