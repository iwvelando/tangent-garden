package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"

	"tangentgarden/engine4"
)

// A true 3D section of a 4D polytope printed as the convex
// solid it is.
//
// The source is one plane's section of one configuration of a dual pair
// (engine4.PrintSection): RP ∩ {w = h} in xyz, the same PairSection the
// notebook draws. Its facets are exact convex polygons with outward
// orientation, so the solid is their fans: nothing is sampled or
// approximated. A section of lower dimension (a miss, a point, a segment
// or a polygon) is refused: a contact is not a tiny volume.
//
// Orientation keeps the study's frame, z up, or rests the solid on the
// facet that leaves the least overhang; one similarity then gives the
// printed solid its requested largest extent. No camera enters a
// request. Millimeters are p = k·R·x + offset.

// SectionSettingsVersion is the version of SectionSolidRequest.
const SectionSettingsVersion = 1

// MaxSectionRequestBytes bounds a request's JSON.
const MaxSectionRequestBytes = 64 << 10

// sectionPrecision bounds, in millimeters, the contact band magnified by
// the scale: the section's coordinates are exact within that band in
// source units, and a solid scaled so far that it would show is not
// printed as if exact.
const sectionPrecision = 0.001

// SectionSource is the section printed: a one-plane section request of
// the 24-cell pair or the tesseract and 16-cell, and the configuration
// (primal or dual) whose section prints.
type SectionSource struct {
	Name          string          `json:"name,omitempty"`
	Section       engine4.Request `json:"section"`
	Configuration string          `json:"configuration"`
}

// SectionSolidRequest is everything a printed section depends on. Size is
// the printed solid's largest extent in millimeters.
type SectionSolidRequest struct {
	Version     int           `json:"version"`
	Source      SectionSource `json:"source"`
	Size        float64       `json:"size"`
	Orientation string        `json:"orientation,omitempty"`
	// Base, absent for none, is a disk under the contact, as the surface
	// workshop builds it (SurfaceBase); a ring is refused, since a convex
	// solid's contact surrounds no hole.
	Base    *SurfaceBase `json:"base,omitempty"`
	Profile Profile      `json:"profile"`
}

// sectionBaseChord bounds, in millimeters, the sagitta of a base's rim
// chords.
const sectionBaseChord = 0.01

// SectionLimits bound a build: triangles, the mesh check's pairs and the
// package. A section has at most 24 facets of at most 24 vertices.
type SectionLimits struct{ Triangles, PairTests, Package int }

// DefaultSectionLimits are the ceilings the preview builds within.
var DefaultSectionLimits = SectionLimits{Triangles: 4_000, PairTests: 4_000_000, Package: 8 << 20}

// SectionReport is the section as the engine returned it, with its
// incidence: each vertex's origin (a source vertex [i, i] or edge [i, j])
// and containing cells, and each facet's vertices and cells.
type SectionReport struct {
	ID            string     `json:"id"`
	Object        string     `json:"object"`
	Configuration string     `json:"configuration"`
	Angles        [6]float64 `json:"angles"`
	Level         float64    `json:"level"`
	Dimension     int        `json:"dimension"`
	Vertices      int        `json:"vertices"`
	Edges         int        `json:"edges"`
	Facets        int        `json:"facets"`
	Origins       [][2]int   `json:"origins"`
	VertexCells   [][]int    `json:"vertexCells"`
	FacetVertices [][]int    `json:"facetVertices"`
	FacetCells    [][]int    `json:"facetCells"`
	Band          float64    `json:"band"`
}

// SectionWidth is the solid's least width and its direction: exact, from
// the facet normals and the normals of every pair of edge directions.
type SectionWidth struct {
	Min       float64    `json:"min"`
	Direction [3]float64 `json:"direction"`
}

// SectionOrientation is the turn on the bed: Facet rests on the bed (−1
// when the study's frame stands on a vertex or an edge), with the cells it
// lies in; Overhang is the area of the other facets facing down within 45°
// of vertical, Share its part of the surface, and Candidates each facet's
// overhang were it the one resting.
type SectionOrientation struct {
	Kind       string    `json:"kind"`
	Facet      int       `json:"facet"`
	Cells      []int     `json:"cells"`
	Overhang   float64   `json:"overhang"`
	Share      float64   `json:"share"`
	Candidates []float64 `json:"candidates"`
}

// SectionStats count the work done.
type SectionStats struct {
	Triangles    int     `json:"triangles"`
	PairTests    int     `json:"pairTests"`
	PackageBytes int     `json:"packageBytes"`
	Milliseconds float64 `json:"milliseconds"`
	Memory       uint64  `json:"memory"`
}

// SectionSolid is a prepared section solid and its report.
type SectionSolid struct {
	Validated   bool               `json:"validated"`
	Checks      []CheckItem        `json:"checks"`
	Mesh        Report             `json:"mesh"`
	Section     SectionReport      `json:"section"`
	Scale       float64            `json:"scale"`
	Rotation    [3][3]float64      `json:"rotation"`
	Offset      [3]float64         `json:"offset"`
	Dimensions  [3]float64         `json:"dimensions"`
	Width       SectionWidth       `json:"width"`
	Shortest    float64            `json:"shortest"`
	Orientation SectionOrientation `json:"orientation"`
	// Bases are the bases built, and Lowest the height the solid's lowest
	// point stands at on them (0 without).
	Bases    []SurfaceBaseReport `json:"bases"`
	Lowest   float64             `json:"lowest"`
	Markers  []SurfaceMarker     `json:"markers"`
	Settings SectionSolidRequest `json:"settings"`
	Stats    SectionStats        `json:"stats"`
	// Solid is the mesh and its bases, Facets each triangle's facet (the
	// section's facet count for a base's), Package the 3MF.
	Solid   *Mesh   `json:"-"`
	Facets  []int32 `json:"-"`
	Package []byte  `json:"-"`
}

// ParseSectionSolidRequest reads a request strictly.
func ParseSectionSolidRequest(data []byte) (SectionSolidRequest, error) {
	var q SectionSolidRequest
	if len(data) > MaxSectionRequestBytes {
		return q, fmt.Errorf("the section settings are too large: at most %s bytes", grouped(MaxSectionRequestBytes))
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&q); err != nil {
		return q, fmt.Errorf("the section settings cannot be read: %w", err)
	}
	if d.More() {
		return q, errors.New("the section settings must be one set of settings")
	}
	if q.Version != 0 && q.Version != SectionSettingsVersion {
		return q, &FieldError{"version", fmt.Sprintf("Section settings version %d is not supported; this version reads version %d.", q.Version, SectionSettingsVersion)}
	}
	q.Version = SectionSettingsVersion
	return q, nil
}

func (q *SectionSolidRequest) validate() error {
	if len(q.Source.Name) > 120 {
		return &FieldError{"source.name", "The name is at most 120 bytes."}
	}
	if !within(q.Size, 10, 300) {
		return &FieldError{"size", "Size must be 10–300 mm."}
	}
	if q.Orientation != "" && q.Orientation != OrientStudy && q.Orientation != OrientAuto {
		return &FieldError{"orientation", "Keep the study's orientation, or rest the solid on its best facet."}
	}
	if q.Base != nil {
		if q.Base.Kind == BaseRing {
			return &FieldError{"base.kind", "A section touches the bed in one convex contact, which surrounds no hole: its base is a disk."}
		}
		if err := q.Base.validate(); err != nil {
			return err
		}
	}
	return q.Profile.Validate()
}

// solidName is what a configuration is called in a refusal.
func solidName(object, configuration string) string {
	return map[string]string{"cell24/primal": "24-cell", "cell24/dual": "dual 24-cell", "cell16/primal": "tesseract", "cell16/dual": "16-cell"}[object+"/"+configuration]
}

// BuildSectionSolid prepares a section solid: it reads the section, builds
// the fans, checks them against the section's own incidence and the
// profile, and writes the package. A refusal names its field; a solid
// failing a required check is still built and written, not validated.
func BuildSectionSolid(q SectionSolidRequest, lim SectionLimits) (*SectionSolid, error) {
	start := time.Now()
	if q.Version == 0 {
		q.Version = SectionSettingsVersion
	}
	if err := q.validate(); err != nil {
		return nil, err
	}
	src, err := engine4.PrintSection(q.Source.Section, q.Source.Configuration)
	if err != nil {
		var fe *engine4.FieldError
		if errors.As(err, &fe) {
			if fe.Field == "configuration" {
				return nil, &FieldError{"source.configuration", "Print the section of the primal or of the dual."}
			}
			return nil, &FieldError{"source.section." + fe.Field, fe.Message}
		}
		return nil, &FieldError{"source.section", err.Error()}
	}
	s := src.Section
	name := solidName(src.Object, src.Configuration)
	switch s.Dimension {
	case -1:
		return nil, &FieldError{"source.section.slice", fmt.Sprintf("The plane misses the %s at this offset: there is nothing to print.", name)}
	case 0:
		return nil, &FieldError{"source.section.slice", fmt.Sprintf("The plane only touches the %s at a point, and a point is not a volume: move the offset inward.", name)}
	case 1:
		return nil, &FieldError{"source.section.slice", fmt.Sprintf("The plane meets the %s along an edge, and a segment is not a volume: move the offset inward.", name)}
	case 2:
		return nil, &FieldError{"source.section.slice", fmt.Sprintf("The plane meets the %s in a face, and a polygon has no thickness: move the offset inward.", name)}
	}
	band := 64 * 0x1p-52 * math.Sqrt2
	if src.Object == "cell16" {
		band = 64 * 0x1p-52 * 2
	}
	out := &SectionSolid{Settings: q, Markers: []SurfaceMarker{}, Bases: []SurfaceBaseReport{}, Section: SectionReport{
		ID: s.ID, Object: src.Object, Configuration: src.Configuration, Angles: src.Angles, Level: src.Level, Dimension: s.Dimension,
		Vertices: len(s.Points), Edges: len(s.Edges), Facets: len(s.Facets), Origins: s.Origins, VertexCells: s.VertexCells, Band: band,
	}}
	for _, f := range s.Facets {
		out.Section.FacetVertices = append(out.Section.FacetVertices, f.Vertices)
		out.Section.FacetCells = append(out.Section.FacetCells, f.Cells)
	}
	triangles := 0
	for _, f := range s.Facets {
		triangles += len(f.Vertices) - 2
	}
	if triangles > lim.Triangles {
		return nil, fmt.Errorf("%w: the section needs %d triangles", ErrLimit, triangles)
	}
	var checks []CheckItem
	add := func(c CheckItem) { checks = append(checks, c) }

	problems := sectionIncidence(src)
	inc := CheckItem{ID: "incidence", Label: "Section incidence", Required: true, Evidence: Exact, Status: pass(len(problems) == 0),
		Value: float64(len(problems)), Detail: fmt.Sprintf("%d vertices and %d facets lie exactly on the cells the section lists, inside all %d inequalities", len(s.Points), len(s.Facets), len(src.Normals))}
	if len(problems) > 0 {
		inc.Detail = problems[0]
		if len(problems) > 1 {
			inc.Detail += fmt.Sprintf(", and %d more", len(problems)-1)
		}
	}
	add(inc)
	euler := len(s.Points) - len(s.Edges) + len(s.Facets)
	add(CheckItem{ID: "euler", Label: "Euler characteristic", Required: true, Evidence: Exact, Status: pass(euler == 2), Value: float64(euler), Limit: 2,
		Detail: fmt.Sprintf("%d − %d + %d = %d", len(s.Points), len(s.Edges), len(s.Facets), euler)})

	// Facet normals in the study's frame, and their areas, for the turn.
	pt := func(i int) vec3 { return vec3{s.Points[i][0], s.Points[i][1], s.Points[i][2]} }
	normals := make([]vec3, len(s.Facets))
	areas := make([]float64, len(s.Facets))
	for j, f := range s.Facets {
		a := pt(f.Vertices[0])
		var n vec3
		for i := 1; i+1 < len(f.Vertices); i++ {
			n = n.add(pt(f.Vertices[i]).sub(a).cross(pt(f.Vertices[i+1]).sub(a)))
		}
		areas[j] = n.norm() / 2
		normals[j] = n.mul(1 / n.norm())
	}
	total := 0.
	for _, a := range areas {
		total += a
	}
	cos45 := math.Sqrt2 / 2
	overhang := func(down vec3, rest int) float64 {
		o := 0.
		for j, n := range normals {
			if j != rest && n.dot(down) >= cos45 && n.dot(down) < 1-1e-12 {
				o += areas[j]
			}
		}
		return o
	}
	R := [3][3]float64{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}
	o := SectionOrientation{Kind: OrientStudy, Facet: -1, Cells: []int{}, Candidates: make([]float64, len(s.Facets))}
	for j, n := range normals {
		o.Candidates[j] = overhang(n, j)
	}
	if q.Orientation == OrientAuto {
		best := 0
		for j := range normals {
			c, b := o.Candidates[j], o.Candidates[best]
			if c < b-1e-9 || math.Abs(c-b) <= 1e-9 && areas[j] > areas[best]+1e-9 {
				best = j
			}
		}
		o.Kind, o.Facet, o.Overhang = OrientAuto, best, o.Candidates[best]
		R = turnDown(normals[best])
	} else {
		o.Overhang = overhang(vec3{0, 0, -1}, -1)
		for j, n := range normals {
			if n[2] <= -1+1e-12 {
				o.Facet = j
			}
		}
	}
	if o.Facet >= 0 {
		o.Cells = s.Facets[o.Facet].Cells
	}
	o.Share = o.Overhang / total

	// The similarity, after the turn: the printed largest extent is Size.
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for i := range s.Points {
		x := pt(i)
		for c := range 3 {
			v := R[c][0]*x[0] + R[c][1]*x[1] + R[c][2]*x[2]
			lo[c], hi[c] = math.Min(lo[c], v), math.Max(hi[c], v)
		}
	}
	side := math.Max(hi[0]-lo[0], math.Max(hi[1]-lo[1], hi[2]-lo[2]))
	k := q.Size / side
	out.Scale = k
	o.Overhang *= k * k
	for j := range o.Candidates {
		o.Candidates[j] *= k * k
	}
	out.Orientation, out.Rotation = o, R
	add(CheckItem{ID: "precision", Label: "Source precision", Required: true, Evidence: Conservative, Status: pass(band*k <= sectionPrecision), Value: band * k, Limit: sectionPrecision,
		Detail: fmt.Sprintf("the section is exact within %.2g source units, %.2g mm at this scale", band, band*k),
		Hint:   hintIf(band*k > sectionPrecision, "The plane is so close to a contact that rounding would show: move the offset inward.")})

	// The fans, in millimeters: p = k·R·x, then the bed placement.
	m := &Mesh{}
	turn := func(x vec3) vec3 {
		var y vec3
		for i := range 3 {
			y[i] = k * (R[i][0]*x[0] + R[i][1]*x[1] + R[i][2]*x[2])
		}
		return y
	}
	index := map[int]int32{}
	for _, f := range s.Facets {
		for _, i := range f.Vertices {
			if _, ok := index[i]; !ok {
				index[i] = int32(len(m.V) / 3)
				p := turn(pt(i))
				m.V = append(m.V, p[0], p[1], p[2])
			}
		}
	}
	for j, f := range s.Facets {
		for i := 1; i+1 < len(f.Vertices); i++ {
			m.T = append(m.T, index[f.Vertices[0]], index[f.Vertices[i]], index[f.Vertices[i+1]])
			out.Facets = append(out.Facets, int32(j))
		}
	}
	plo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	phi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for i := 0; i < len(m.V); i += 3 {
		for c := range 3 {
			plo[c], phi[c] = math.Min(plo[c], m.V[i+c]), math.Max(phi[c], m.V[i+c])
		}
	}
	d := vec3{-(plo[0] + phi[0]) / 2, -(plo[1] + phi[1]) / 2, -plo[2]}
	for i := 0; i < len(m.V); i += 3 {
		for c := range 3 {
			m.V[i+c] += d[c]
		}
	}
	out.Offset = d
	out.Dimensions = phi.sub(plo)

	rep := Check(m, Limits{PairTests: lim.PairTests, Triangles: lim.Triangles})
	out.Mesh = rep
	out.Stats.PairTests = rep.PairTests
	add(CheckItem{ID: "solid", Label: "Closed solid", Required: true, Evidence: Measured, Status: map[bool]Status{true: StatusPass, false: StatusFail}[rep.Valid()],
		Detail: fmt.Sprintf("%d triangles, closed %v, outward %v, %d crossing pairs", len(m.T)/3, rep.Closed, rep.Oriented, rep.SelfIntersections)})
	if rep.Unresolved {
		checks[len(checks)-1].Status = StatusUnresolved
	}

	// Least width: a convex solid's is along a facet normal or the normal
	// of two edge directions.
	vert := func(i int) vec3 { return vec3{m.V[3*i], m.V[3*i+1], m.V[3*i+2]} }
	width := func(dir vec3) float64 {
		a, b := math.Inf(1), math.Inf(-1)
		for i := 0; i < len(m.V)/3; i++ {
			v := vert(i).dot(dir)
			a, b = math.Min(a, v), math.Max(b, v)
		}
		return b - a
	}
	out.Width.Min = math.Inf(1)
	try := func(dir vec3) {
		if l := dir.norm(); l > 1e-12 {
			dir = dir.mul(1 / l)
			if w := width(dir); w < out.Width.Min {
				out.Width.Min, out.Width.Direction = w, dir
			}
		}
	}
	for _, n := range normals {
		var y vec3
		for i := range 3 {
			y[i] = R[i][0]*n[0] + R[i][1]*n[1] + R[i][2]*n[2]
		}
		try(y)
	}
	out.Shortest = math.Inf(1)
	var dirs []vec3
	for _, e := range s.Edges {
		a, b := vert(int(index[e[0]])), vert(int(index[e[1]]))
		dirs = append(dirs, b.sub(a))
		out.Shortest = math.Min(out.Shortest, b.sub(a).norm())
	}
	for i := range dirs {
		for j := i + 1; j < len(dirs); j++ {
			try(dirs[i].cross(dirs[j]))
		}
	}
	wall := WallNeed(q.Profile)
	add(CheckItem{ID: "width", Label: "Least width", Required: true, Evidence: Exact, Status: pass(out.Width.Min >= wall), Value: out.Width.Min, Limit: wall,
		Detail: fmt.Sprintf("%s mm across, against the profile's %s mm wall", mm(out.Width.Min), mm(wall)),
		Hint:   hintIf(out.Width.Min < wall, "The section is thinner than the printer's wall: enlarge the size or move the offset.")})
	add(CheckItem{ID: "detail", Label: "Shortest edge", Evidence: Exact, Status: map[bool]Status{true: StatusPass, false: StatusWarn}[out.Shortest >= q.Profile.XYDetail],
		Value: out.Shortest, Limit: q.Profile.XYDetail, Detail: fmt.Sprintf("%s mm, against the printer's %s mm detail", mm(out.Shortest), mm(q.Profile.XYDetail))})
	add(CheckItem{ID: "overhang", Label: "Overhang", Evidence: Exact, Status: map[bool]Status{true: StatusPass, false: StatusWarn}[o.Share < 0.05], Value: o.Share,
		Detail: map[bool]string{true: fmt.Sprintf("resting on facet %d, %.0f%% of the surface faces down past 45°", o.Facet+1, 100*o.Share),
			false: fmt.Sprintf("in the study's frame, %.0f%% of the surface faces down past 45°", 100*o.Share)}[o.Facet >= 0]})
	// The bases, built under the contact as the surface workshop builds
	// them; the dimensions and the envelope count them.
	var parts []*Mesh
	if q.Base != nil {
		reports, ps, lift, item := standOnBases(m, q.Base, sectionBaseChord)
		out.Bases, out.Lowest, parts = reports, lift, ps
		out.Offset[2] += lift
		add(item)
		lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
		hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
		for _, p := range append([]*Mesh{m}, parts...) {
			for i := 0; i < len(p.V); i += 3 {
				for c := range 3 {
					lo[c], hi[c] = math.Min(lo[c], p.V[i+c]), math.Max(hi[c], p.V[i+c])
				}
			}
		}
		out.Dimensions = hi.sub(lo)
	}
	env := q.Profile.Envelope
	ext := out.Dimensions
	fits := ext[0] <= env[0] && ext[1] <= env[1] && ext[2] <= env[2]
	add(CheckItem{ID: "envelope", Label: "Build volume", Required: true, Status: pass(fits), Evidence: Measured, Value: math.Max(ext[0], math.Max(ext[1], ext[2])),
		Limit: math.Min(env[0], math.Min(env[1], env[2])), Detail: fmt.Sprintf("%s × %s × %s mm", mm(ext[0]), mm(ext[1]), mm(ext[2])),
		Hint: hintIf(!fits, "Reduce the size.")})
	out.Checks = checks
	out.Validated = true
	for _, c := range checks {
		if c.Required && c.Status != StatusPass {
			out.Validated = false
		}
	}
	out.Solid = m
	out.Stats.Triangles = len(m.T) / 3
	// The drawing holds the bases too, after the solid's facets.
	if len(parts) > 0 {
		all := &Mesh{V: append([]float64(nil), m.V...), T: append([]int32(nil), m.T...)}
		for _, p := range parts {
			all.append(p)
			for range len(p.T) / 3 {
				out.Facets = append(out.Facets, int32(len(s.Facets)))
			}
		}
		out.Solid = all
	}

	settings, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	record, err := json.Marshal(out.Section)
	if err != nil {
		return nil, err
	}
	title := "Tangent Garden 4D section"
	if q.Source.Name != "" {
		title = q.Source.Name
	}
	var pkg bytes.Buffer
	info := PackageInfo{Title: title, Settings: settings, Source: record, Translate: [2]float64{env[0] / 2, env[1] / 2}}
	if len(parts) > 0 {
		err = Write3MFParts(&pkg, append([]*Mesh{m}, parts...), info, Limits{Package: lim.Package})
	} else {
		err = Write3MF(&pkg, m, info, Limits{Package: lim.Package})
	}
	if err != nil {
		return nil, err
	}
	out.Package = pkg.Bytes()
	out.Stats.PackageBytes = len(out.Package)
	out.Stats.Milliseconds = float64(time.Since(start).Microseconds()) / 1000
	return out, nil
}

// sectionIncidence checks the section against its own incidence, before
// any adaptation: every vertex is in the plane, within every inequality,
// on exactly its listed cells, and every facet's vertices on each of its
// cells. It names each disagreement.
func sectionIncidence(src *engine4.SectionSource) []string {
	s := src.Section
	const tol = 1e-12
	var problems []string
	for i, x := range s.FourPoints {
		if x[3] != src.Level {
			problems = append(problems, fmt.Sprintf("vertex %d is off the plane", i+1))
		}
		listed := map[int]bool{}
		for _, k := range s.VertexCells[i] {
			listed[k] = true
		}
		for k, n := range src.Normals {
			v := n[0]*x[0] + n[1]*x[1] + n[2]*x[2] + n[3]*x[3]
			switch on := math.Abs(v-1) <= tol; {
			case v > 1+tol:
				problems = append(problems, fmt.Sprintf("vertex %d lies outside cell %d", i+1, k+1))
			case on != listed[k]:
				problems = append(problems, fmt.Sprintf("vertex %d and cell %d disagree", i+1, k+1))
			}
		}
	}
	for j, f := range s.Facets {
		for _, k := range f.Cells {
			for _, i := range f.Vertices {
				found := false
				for _, c := range s.VertexCells[i] {
					found = found || c == k
				}
				if !found {
					problems = append(problems, fmt.Sprintf("facet %d's vertex %d is not on its cell %d", j+1, i+1, k+1))
				}
			}
		}
	}
	return problems
}

// turnDown is the least rotation taking the unit vector n to −z.
func turnDown(n vec3) [3][3]float64 {
	down := vec3{0, 0, -1}
	c := n.dot(down)
	if c > 1-1e-15 {
		return [3][3]float64{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}
	}
	if c < -1+1e-15 {
		return [3][3]float64{{1, 0, 0}, {0, -1, 0}, {0, 0, -1}}
	}
	a := n.cross(down)
	sn := a.norm()
	a = a.mul(1 / sn)
	// Rodrigues: R = cI + s[a]ₓ + (1 − c) a aᵀ.
	K := [3][3]float64{{0, -a[2], a[1]}, {a[2], 0, -a[0]}, {-a[1], a[0], 0}}
	var R [3][3]float64
	for i := range 3 {
		for j := range 3 {
			R[i][j] = sn*K[i][j] + (1-c)*a[i]*a[j]
			if i == j {
				R[i][j] += c
			}
		}
	}
	return R
}
