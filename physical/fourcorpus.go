package physical

import (
	"math"

	"tangentgarden/engine4"
)

// FourCase is one evidence case of the 4D prints, recorded at #550: a true section
// (Section) or a projected framework (Path), whether it validates under
// the X1-Carbon profile, and whether it is a fixture (a plain shape or a
// boundary case, never offered as art) or refused (by field or ceiling).
type FourCase struct {
	Name      string               `json:"name"`
	Label     string               `json:"label"`
	Detail    string               `json:"detail"`
	Kind      string               `json:"kind"`
	Section   *SectionSolidRequest `json:"section,omitempty"`
	Path      *PathSolidRequest    `json:"path,omitempty"`
	Validated bool                 `json:"validated"`
	Fixture   bool                 `json:"fixture,omitempty"`
	Refused   bool                 `json:"refused,omitempty"`
}

// The 24-cell's and the tesseract's notebook angles.
var pairAngles = [6]float64{0.3, 0.2, 0.1, 0.7, 0.5, 0.3}

// FourCorpus is the 4D physical evidence corpus: art first, then fixtures.
func FourCorpus() []FourCase {
	profile := DefaultProfiles()[0]
	pair := func(object, mode string, angles [6]float64, selected int, view string) engine4.Request {
		q := engine4.Request{Object: object, Mode: mode, Angles: angles}
		p := &engine4.PairParameters{Selected: selected, View: view}
		if object == "cell24" {
			q.Cell24 = p
		} else {
			q.Cell16 = p
		}
		return q
	}
	section := func(object, configuration string, angles [6]float64, h float64) *SectionSolidRequest {
		q := pair(object, "section", angles, 0, "crystal")
		q.Slice, q.Count = h, 1
		return &SectionSolidRequest{Version: SectionSettingsVersion, Source: SectionSource{Section: q, Configuration: configuration}, Size: 80, Orientation: OrientAuto, Profile: profile}
	}
	frame := func(shadow engine4.Request, members, crossings string, size, d float64) *PathSolidRequest {
		return &PathSolidRequest{Version: PathSettingsVersion, Sources: []PathSource{{Kind: "framework", Framework: &FrameworkSource{Shadow: shadow, Members: members, Crossings: crossings, Rest: "hull"}}},
			Policy: PolicyAuto, Size: size, Diameter: d, Clearance: profile.Gap, Tolerance: 0.05, Profile: profile}
	}
	persp := func(object string, d float64, selected int) engine4.Request {
		q := pair(object, "perspective", [6]float64{0, 0, 0, 0.25, 0, 0}, selected, "crystal")
		q.Distance = d
		return q
	}
	cases := []FourCase{
		{Name: "meeting-dual-24", Label: "A crystal meeting its own dual: the 24-cell", Kind: "section", Validated: true,
			Detail:  "The catalog's central plane through the turned 24-cell: a gem of 32 vertices and 18 facets, each facet a piece of one octahedral cell.",
			Section: section("cell24", "primal", pairAngles, 0)},
		{Name: "meeting-dual-dual", Label: "A crystal meeting its own dual: the dual", Kind: "section", Validated: true,
			Detail:  "The same plane through the dual 24-cell, the companion gem.",
			Section: section("cell24", "dual", pairAngles, 0)},
		{Name: "off-center-24", Label: "An off-center cut of the 24-cell", Kind: "section", Validated: true,
			Detail:  "A generic rotation and an offset plane: no symmetry is left to guess from.",
			Section: section("cell24", "primal", [6]float64{0.31, -0.2, 0.47, 0.25, 0.12, -0.38}, 0.37)},
		{Name: "tesseract-cut", Label: "Eight cubes, cut through the middle", Kind: "section", Validated: true,
			Detail:  "The tesseract at the notebook's angles, cut through its center: 12 vertices on 8 of its cubes.",
			Section: section("cell16", "primal", pairAngles, 0)},
		{Name: "cube-within-cube", Label: "Cube within a cube", Kind: "framework", Validated: true,
			Detail: "The tesseract's perspective shadow from beyond one cube, its Schlegel diagram: 32 edges joined only at its 16 vertices, with nothing the shadow added.",
			Path:   frame(persp("cell16", 2.5, 3), "primal", "refuse", 120, 3)},
		{Name: "tesseract-shadow", Label: "The tesseract's orthogonal shadow", Kind: "framework", Validated: true,
			Detail: "The tesseract at the notebook's angles, shadowed straight down w: its edges cross nowhere.",
			Path:   frame(pair("cell16", "orthographic", pairAngles, 0, "crystal"), "primal", "refuse", 120, 3)},
		{Name: "eight-cubes", Label: "Eight cubes, eight centers", Kind: "framework", Validated: true,
			Detail: "One cube, its four diagonals crossing at its center, a 16-cell vertex, and the 16-cell edges from there to the six cubes beside it.",
			Path:   frame(pair("cell16", "orthographic", pairAngles, 0, "cell"), "cell", "refuse", 150, 4)},
		{Name: "heart-of-a-cell", Label: "The heart of a cell", Kind: "framework", Validated: true,
			Detail: "One octahedral cell with its diagonals and the eight dual edges from its center. Two spokes cross cell edges in this shadow, so they are joined there and listed as made for printing, not as 4D incidences.",
			Path:   frame(pair("cell24", "orthographic", pairAngles, 0, "cell"), "cell", "join", 120, 3)},

		// Fixtures: plain shapes and boundary cases.
		{Name: "heart-refused", Label: "The heart of a cell, crossings refused", Kind: "framework", Fixture: true,
			Detail: "The same shadow refusing its crossings: the two spokes fail the clearance.",
			Path:   frame(pair("cell24", "orthographic", pairAngles, 0, "cell"), "cell", "refuse", 120, 3)},
		{Name: "heart-thin-neck", Label: "The heart of a cell, thin necks", Kind: "framework", Fixture: true,
			Detail: "At a 2.4 mm tube the two crossing tubes overlap too little to join with a neck the printer holds, and too much to keep apart.",
			Path:   frame(pair("cell24", "orthographic", pairAngles, 0, "cell"), "cell", "join", 120, 2.4)},
		{Name: "cube-and-dual", Label: "Cube within a cube, and its dual", Kind: "framework", Fixture: true,
			Detail: "With the 16-cell: turned only in xw, four of its vertices shadow onto one line, folding its edges together. The junctions refuse it.",
			Path:   frame(persp("cell16", 2.5, 3), "both", "join", 120, 4)},
		{Name: "into-the-crystal", Label: "Into the crystal (24-cell)", Kind: "framework", Fixture: true, Refused: true,
			Detail: "The whole 24-cell has 96 edges, past the path builder's 64 members.",
			Path:   frame(persp("cell24", 2.2, 11), "primal", "refuse", 150, 3)},
		{Name: "end-on", Label: "An edge seen end on", Kind: "framework", Fixture: true, Refused: true,
			Detail: "The unrotated dual 24-cell shadowed down w: eight edges along w become points.",
			Path:   frame(pair("cell24", "orthographic", [6]float64{}, 0, "crystal"), "dual", "refuse", 120, 3)},
		{Name: "folded-16-cell", Label: "A folded 16-cell", Kind: "framework", Fixture: true,
			Detail: "The unrotated 16-cell shadowed down w: ±e_w share the origin and their edges fold in pairs.",
			Path:   frame(pair("cell16", "orthographic", [6]float64{}, 0, "crystal"), "dual", "refuse", 120, 3)},
		{Name: "central-24", Label: "The cuboctahedron", Kind: "section", Fixture: true, Validated: true,
			Detail:  "The unrotated 24-cell's central section, |x|, |y|, |z| ≤ 1 and |x| + |y| + |z| ≤ 2: volume 20/3 at unit scale.",
			Section: section("cell24", "primal", [6]float64{}, 0)},
		{Name: "corner-first", Label: "A tesseract meeting its dual: the octahedron", Kind: "section", Fixture: true, Validated: true,
			Detail:  "The catalog's corner-first central section of the tesseract.",
			Section: section("cell16", "primal", [6]float64{0, 0, 0, math.Pi / 4, math.Asin(1 / math.Sqrt(3)), math.Pi / 6}, 0)},
		{Name: "sliver", Label: "A thin slice of the 16-cell", Kind: "section", Fixture: true, Validated: true,
			Detail:  "Near a 16-cell edge the section is a sliver, its least width a fifth of its length.",
			Section: section("cell16", "dual", pairAngles, 0.6)},
		{Name: "miss", Label: "A plane that misses", Kind: "section", Fixture: true, Refused: true,
			Detail: "Beyond the 24-cell there is nothing to print.", Section: section("cell24", "primal", [6]float64{}, 2.8)},
		{Name: "vertex-contact", Label: "A vertex contact", Kind: "section", Fixture: true, Refused: true,
			Detail:  "The plane touches one vertex: a point is not a volume.",
			Section: section("cell24", "primal", [6]float64{0, 0, 0, math.Pi / 2, math.Pi / 4, 0}, math.Sqrt2)},
		{Name: "edge-contact", Label: "An edge contact", Kind: "section", Fixture: true, Refused: true,
			Detail:  "The plane meets one edge: a segment is not a volume.",
			Section: section("cell24", "primal", [6]float64{0, 0, 0, math.Pi / 2, math.Asin(1 / math.Sqrt(5)), math.Asin(1 / math.Sqrt(6))}, 3/math.Sqrt(6))},
		{Name: "face-contact", Label: "A face contact", Kind: "section", Fixture: true, Refused: true,
			Detail:  "The plane meets one triangle: a polygon has no thickness.",
			Section: section("cell24", "primal", [6]float64{0, 0, 0, math.Atan(3), math.Asin(1 / math.Sqrt(11)), math.Asin(1 / math.Sqrt(12))}, 2/math.Sqrt(3))},
		{Name: "near-contact", Label: "A hair inside a vertex", Kind: "section", Fixture: true,
			Detail:  "10⁻¹² inside the vertex contact the section is a true solid, but rounding magnified to 80 mm would show: the precision check refuses it.",
			Section: section("cell24", "primal", [6]float64{0, 0, 0, math.Pi / 2, math.Pi / 4, 0}, math.Sqrt2-1e-12)},
	}
	return cases
}
