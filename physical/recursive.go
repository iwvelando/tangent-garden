package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"

	"tangentgarden/engine3"
	"tangentgarden/engine3/recursive"
)

// A finite generation of a recursive solid printed as the union of its
// cells. The source is engine3/recursive: the canonical Menger
// construction's kept cells on the 3ⁿ lattice and the faces between kept
// and removed cells, each tagged with the generation whose removal
// exposed it. Nothing is sampled: the solid is those unit squares scaled
// to the cube's edge, two triangles each, and every check reads either
// the construction's exact counts or the mesh itself.
//
// A cell is s = size/3ⁿ millimeters. The thinnest web and the narrowest
// channel of generation n are both one cell, so the profile's wall and gap
// bound s directly: the feature cutoff is exact. The solid stands on a
// face, z up as constructed, or on a corner with its body diagonal
// vertical, where every face leans 54.7° from the horizontal and none
// overhangs past 45°.

// RecursiveSettingsVersion is the version of RecursiveSolidRequest.
const RecursiveSettingsVersion = 1

// MaxRecursiveRequestBytes bounds a request's JSON.
const MaxRecursiveRequestBytes = 64 << 10

// Orientations of a recursive solid on the bed.
const (
	OrientFace   = "face"
	OrientCorner = "corner"
)

// RecursiveSource is the generation printed.
type RecursiveSource struct {
	Name   string `json:"name,omitempty"`
	Family string `json:"family"`
	Depth  int    `json:"depth"`
}

// RecursiveSolidRequest is everything a printed generation depends on.
// Size is the cube's edge in millimeters.
type RecursiveSolidRequest struct {
	Version     int             `json:"version"`
	Source      RecursiveSource `json:"source"`
	Size        float64         `json:"size"`
	Orientation string          `json:"orientation,omitempty"`
	// Base, absent for none, is a disk under the contact, as the surface
	// workshop builds it; a ring is refused, since neither a face nor a
	// corner surrounds a hole on the bed.
	Base    *SurfaceBase `json:"base,omitempty"`
	Profile Profile      `json:"profile"`
}

// RecursiveLimits are what the mesh check and the package are given.
// The generator's depth (recursive.MaxDepth) is the only ceiling that
// refuses a request; these are P2's values and no admitted generation
// reaches them: generation 4 uses at most 8,140,195 pair tests and a
// 6.2 MiB package.
type RecursiveLimits struct{ PairTests, Package int }

// DefaultRecursiveLimits are P2's pair tests and package size.
var DefaultRecursiveLimits = RecursiveLimits{PairTests: DefaultLimits.PairTests, Package: DefaultLimits.Package}

// recursiveBaseChord bounds, in millimeters, the sagitta of a base's rim
// chords.
const recursiveBaseChord = 0.01

// RecursiveConstruction is the generation as built: its cells, boundary
// squares, vertices and genus, the cell's side in millimeters, and the
// generator's version.
type RecursiveConstruction struct {
	Family    string  `json:"family"`
	Generator string  `json:"generator"`
	Depth     int     `json:"depth"`
	Cells     int     `json:"cells"`
	Squares   int     `json:"squares"`
	Vertices  int     `json:"vertices"`
	Genus     int     `json:"genus"`
	Cell      float64 `json:"cell"`
}

// RecursiveOrientation is the stance on the bed: Contact is the area
// resting on the bed (0 on a corner), Overhang the area of faces facing
// down within 45° of vertical above it, Share its part of the surface,
// and Bridge the longest span a horizontal ceiling crosses unsupported
// (the first tunnel's width standing on a face, 0 on a corner). On a
// corner, Unrested counts the cells with no kept cell below them, which
// would start in the air.
type RecursiveOrientation struct {
	Kind     string  `json:"kind"`
	Contact  float64 `json:"contact"`
	Overhang float64 `json:"overhang"`
	Share    float64 `json:"share"`
	Bridge   float64 `json:"bridge"`
	Unrested int     `json:"unrested"`
}

// RecursiveStats count the work done.
type RecursiveStats struct {
	Triangles    int     `json:"triangles"`
	PairTests    int     `json:"pairTests"`
	PackageBytes int     `json:"packageBytes"`
	Milliseconds float64 `json:"milliseconds"`
	// Phases in milliseconds: generation, boundary, mesh check, package.
	Phases [4]float64 `json:"phases"`
	Memory uint64     `json:"memory"`
}

// RecursiveSolid is a prepared generation and its report.
type RecursiveSolid struct {
	Validated    bool                  `json:"validated"`
	Checks       []CheckItem           `json:"checks"`
	Mesh         Report                `json:"mesh"`
	Construction RecursiveConstruction `json:"construction"`
	Rotation     [3][3]float64         `json:"rotation"`
	Offset       [3]float64            `json:"offset"`
	Dimensions   [3]float64            `json:"dimensions"`
	Orientation  RecursiveOrientation  `json:"orientation"`
	Bases        []SurfaceBaseReport   `json:"bases"`
	Lowest       float64               `json:"lowest"`
	Settings     RecursiveSolidRequest `json:"settings"`
	Stats        RecursiveStats        `json:"stats"`
	// Solid is the mesh and its bases; Exposed is each triangle's
	// generation (depth + 1 for a base's); Cell each solid triangle's
	// cell as its lattice index; Package the 3MF.
	Solid   *Mesh    `json:"-"`
	Exposed []int8   `json:"-"`
	Cell    []uint32 `json:"-"`
	Package []byte   `json:"-"`
}

// ParseRecursiveSolidRequest reads a request strictly.
func ParseRecursiveSolidRequest(data []byte) (RecursiveSolidRequest, error) {
	var q RecursiveSolidRequest
	if len(data) > MaxRecursiveRequestBytes {
		return q, fmt.Errorf("the recursive solid settings are too large: at most %s bytes", grouped(MaxRecursiveRequestBytes))
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&q); err != nil {
		return q, fmt.Errorf("the recursive solid settings cannot be read: %w", err)
	}
	if d.More() {
		return q, errors.New("the recursive solid settings must be one set of settings")
	}
	if q.Version != 0 && q.Version != RecursiveSettingsVersion {
		return q, &FieldError{"version", fmt.Sprintf("Recursive solid settings version %d is not supported; this version reads version %d.", q.Version, RecursiveSettingsVersion)}
	}
	q.Version = RecursiveSettingsVersion
	return q, nil
}

// maxRecursiveSize is the largest edge admitted: the largest build volume
// a profile admits (2,000 mm), past which no printer fits it.
const maxRecursiveSize = 2000

func (q *RecursiveSolidRequest) validate() (recursive.Admission, error) {
	if len(q.Source.Name) > 120 {
		return recursive.Admission{}, &FieldError{"source.name", "The name is at most 120 bytes."}
	}
	a, err := recursive.Admit(recursive.Request{Family: q.Source.Family, Depth: q.Source.Depth})
	if err != nil {
		var fe *engine3.FieldError
		if errors.As(err, &fe) {
			return a, &FieldError{"source." + fe.Field, fe.Message}
		}
		return a, err
	}
	if !(q.Size > 0 && q.Size <= maxRecursiveSize) {
		return a, &FieldError{"size", fmt.Sprintf("Size must be above 0 and at most %s mm.", grouped(maxRecursiveSize))}
	}
	if q.Orientation != "" && q.Orientation != OrientFace && q.Orientation != OrientCorner {
		return a, &FieldError{"orientation", "Stand the solid on a face or on a corner."}
	}
	if q.Base != nil {
		if q.Base.Kind == BaseRing {
			return a, &FieldError{"base.kind", "The solid touches the bed with a face or a corner, which surrounds no hole: its base is a disk."}
		}
		if err := q.Base.validate(); err != nil {
			return a, err
		}
	}
	return a, q.Profile.Validate()
}

// cornerBasis turns the cube onto its corner at the origin: rows e₁ =
// (1, −1, 0)/√2, e₂ = (1, 1, −2)/√6 and e₃ = (1, 1, 1)/√3, a rotation
// (e₁ × e₂ = e₃) taking the body diagonal to +z.
func cornerBasis() [3][3]float64 {
	r2, r6, r3 := math.Sqrt2, math.Sqrt(6), math.Sqrt(3)
	return [3][3]float64{{1 / r2, -1 / r2, 0}, {1 / r6, 1 / r6, -2 / r6}, {1 / r3, 1 / r3, 1 / r3}}
}

// BuildRecursiveSolid prepares a generation as a solid: it admits the
// request from its exact counts, generates the cells and their boundary,
// scales and turns them, checks the mesh against the construction and the
// profile, and writes the package. A refusal names its field; a solid
// failing a required check is still built and written, not validated.
func BuildRecursiveSolid(q RecursiveSolidRequest, lim RecursiveLimits) (*RecursiveSolid, error) {
	start := time.Now()
	if q.Version == 0 {
		q.Version = RecursiveSettingsVersion
	}
	if q.Orientation == "" {
		q.Orientation = OrientFace
	}
	adm, err := q.validate()
	if err != nil {
		return nil, err
	}
	n := q.Source.Depth
	cells, err := recursive.Generate(recursive.Request{Family: q.Source.Family, Depth: n})
	if err != nil {
		return nil, err
	}
	phase := time.Now()
	out := &RecursiveSolid{Settings: q, Bases: []SurfaceBaseReport{}}
	out.Stats.Phases[0] = ms(phase.Sub(start))
	surf, err := cells.Boundary()
	if err != nil {
		return nil, err
	}
	nc := len(cells.Cells)
	unrested := 0
	if q.Orientation == OrientCorner {
		unrested = cells.Unrested()
	}
	cells = nil
	s := q.Size / float64(int(math.Pow(3, float64(n))))
	if n == 0 {
		s = q.Size
	}
	out.Construction = RecursiveConstruction{Family: q.Source.Family, Generator: recursive.Version, Depth: n, Cells: nc,
		Squares: len(surf.T) / 6, Vertices: len(surf.V) / 3, Genus: adm.Genus, Cell: s}

	var checks []CheckItem
	add := func(c CheckItem) { checks = append(checks, c) }
	chi := len(surf.V)/3 - len(surf.T)/6
	built := nc == adm.Cells && len(surf.T)/6 == adm.Squares && len(surf.V)/3 == adm.Vertices && chi == 2-2*adm.Genus
	add(CheckItem{ID: "construction", Label: "Construction", Required: true, Evidence: Exact, Status: pass(built), Value: float64(nc), Limit: float64(adm.Cells),
		Detail: fmt.Sprintf("%s cells of %s mm, %s boundary squares, genus %s (Euler characteristic %s)", grouped(float64(nc)), mm(s),
			grouped(float64(len(surf.T)/6)), grouped(float64(adm.Genus)), grouped(float64(chi)))})

	// The mesh in millimeters: p = s·R·x, then the bed placement.
	R := [3][3]float64{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}
	if q.Orientation == OrientCorner {
		R = cornerBasis()
	}
	out.Rotation = R
	m := &Mesh{V: make([]float64, len(surf.V)), T: surf.T}
	for i := 0; i < len(surf.V); i += 3 {
		x, y, z := float64(surf.V[i]), float64(surf.V[i+1]), float64(surf.V[i+2])
		if q.Orientation == OrientCorner {
			for c := range 3 {
				m.V[i+c] = s * (R[c][0]*x + R[c][1]*y + R[c][2]*z)
			}
		} else {
			m.V[i], m.V[i+1], m.V[i+2] = s*x, s*y, s*z
		}
	}
	out.Exposed, out.Cell = surf.Exposed, surf.Cell
	surf = nil
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for i := 0; i < len(m.V); i += 3 {
		for c := range 3 {
			lo[c], hi[c] = math.Min(lo[c], m.V[i+c]), math.Max(hi[c], m.V[i+c])
		}
	}
	d := vec3{-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]}
	for i := 0; i < len(m.V); i += 3 {
		for c := range 3 {
			m.V[i+c] += d[c]
		}
	}
	out.Offset = d
	out.Dimensions = hi.sub(lo)
	phase2 := time.Now()
	out.Stats.Phases[1] = ms(phase2.Sub(phase))

	rep := Check(m, Limits{PairTests: lim.PairTests, Triangles: adm.Triangles})
	phase3 := time.Now()
	out.Stats.Phases[2] = ms(phase3.Sub(phase2))
	out.Mesh = rep
	out.Stats.PairTests = rep.PairTests
	solid := CheckItem{ID: "solid", Label: "Closed solid", Required: true, Evidence: Measured, Status: pass(rep.Valid()),
		Detail: fmt.Sprintf("%s triangles, closed %v, outward %v, %d components, %d crossing and %d touching pairs, %d nonmanifold edges and %d vertices",
			grouped(float64(len(m.T)/3)), rep.Closed, rep.Oriented, rep.Components, rep.SelfIntersections, rep.Touching, rep.Nonmanifold, rep.NonmanifoldVertices)}
	if rep.Unresolved {
		solid.Status = StatusUnresolved
	}
	add(solid)
	add(recursiveVolume(rep.Volume, nc, s))

	wall, gap := WallNeed(q.Profile), GapNeed(q.Profile)
	add(CheckItem{ID: "web", Label: "Thinnest web", Required: true, Evidence: Exact, Status: pass(s >= wall), Value: s, Limit: wall,
		Detail: fmt.Sprintf("one cell, %s mm, against the profile's %s mm wall", mm(s), mm(wall)),
		Hint:   hintIf(s < wall, fmt.Sprintf("Enlarge the cube to at least %s mm, or choose an earlier generation.", mm(wall*q.Size/s)))})
	add(CheckItem{ID: "channel", Label: "Narrowest channel", Required: true, Evidence: Exact, Status: pass(s >= gap), Value: s, Limit: gap,
		Detail: fmt.Sprintf("one cell, %s mm, against the profile's %s mm gap", mm(s), mm(gap)),
		Hint:   hintIf(s < gap, fmt.Sprintf("Enlarge the cube to at least %s mm, or choose an earlier generation.", mm(gap*q.Size/s)))})

	// The stance: the area on the bed, the overhang above it, the longest
	// bridge.
	o := RecursiveOrientation{Kind: q.Orientation, Unrested: unrested}
	var total float64
	o.Overhang, total = overhang(m, vec3{0, 0, -1}, 0)
	o.Share = o.Overhang / total
	for t := 0; t < len(m.T); t += 3 {
		a, b, c := m.vertex(m.T[t]), m.vertex(m.T[t+1]), m.vertex(m.T[t+2])
		if a[2] == 0 && b[2] == 0 && c[2] == 0 {
			o.Contact += b.sub(a).cross(c.sub(a)).norm() / 2
		}
	}
	if q.Orientation == OrientFace && n >= 1 {
		o.Bridge = q.Size / 3
	}
	out.Orientation = o
	add(CheckItem{ID: "overhang", Label: "Overhang", Evidence: Exact, Status: map[bool]Status{true: StatusPass, false: StatusWarn}[o.Share < 0.05 && o.Unrested == 0], Value: o.Share,
		Detail: map[bool]string{true: fmt.Sprintf("standing on a face, %.0f%% of the surface faces down: the tunnels' ceilings, the widest bridging %s mm", 100*o.Share, mm(o.Bridge)),
			false: fmt.Sprintf("standing on a corner, every face leans 54.7° from the horizontal: %.0f%% faces down past 45°, and %s cells start with no cell below", 100*o.Share, grouped(float64(o.Unrested)))}[q.Orientation == OrientFace],
		Hint: hintIf(o.Share >= 0.05, "Stand it on a corner, with a base, to print without supports in the tunnels.")})

	var parts []*Mesh
	if q.Base != nil {
		reports, ps, lift, item := standOnBases(m, q.Base, recursiveBaseChord)
		out.Bases, out.Lowest, parts = reports, lift, ps
		out.Offset[2] += lift
		add(item)
		blo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
		bhi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
		for _, p := range append([]*Mesh{m}, parts...) {
			for i := 0; i < len(p.V); i += 3 {
				for c := range 3 {
					blo[c], bhi[c] = math.Min(blo[c], p.V[i+c]), math.Max(bhi[c], p.V[i+c])
				}
			}
		}
		out.Dimensions = bhi.sub(blo)
	}
	// Contact: a face rests on its carpet; a corner on a point, which
	// prints only sunk into a base that covers its section, an
	// equilateral triangle of circumradius sink·√2.
	switch {
	case q.Orientation == OrientFace:
		add(CheckItem{ID: "contact", Label: "Bed contact", Required: true, Evidence: Exact, Status: StatusPass, Value: o.Contact,
			Detail: fmt.Sprintf("the bottom face, a carpet of %s mm²", mm(o.Contact))})
	case q.Base == nil:
		add(CheckItem{ID: "contact", Label: "Bed contact", Required: true, Evidence: Exact, Status: StatusFail,
			Detail: "standing on a corner, the solid touches the bed at a point", Hint: "Add a base: the corner sinks into it."})
	default:
		r := q.Base.Sink * math.Sqrt2
		ok := len(out.Bases) == 1 && out.Bases[0].Outer >= r
		outer := 0.
		if len(out.Bases) > 0 {
			outer = out.Bases[0].Outer
		}
		add(CheckItem{ID: "contact", Label: "Bed contact", Required: true, Evidence: Exact, Status: pass(ok), Value: r, Limit: outer,
			Detail: fmt.Sprintf("the corner sinks %s mm into a %s mm disk; its section reaches %s mm from the center", mm(q.Base.Sink), mm(2*outer), mm(r)),
			Hint:   hintIf(!ok, "Widen the base's margin.")})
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

	settings, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	record, err := json.Marshal(out.Construction)
	if err != nil {
		return nil, err
	}
	title := fmt.Sprintf("Menger construction, generation %d", n)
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
	out.Stats.Phases[3] = ms(time.Since(phase3))
	// The drawing holds the bases too, after the solid's triangles.
	if len(parts) > 0 {
		all := &Mesh{V: append([]float64(nil), m.V...), T: append([]int32(nil), m.T...)}
		for _, p := range parts {
			all.append(p)
			for range len(p.T) / 3 {
				out.Exposed = append(out.Exposed, int8(n+1))
			}
		}
		out.Solid = all
	}
	out.Stats.Milliseconds = ms(time.Since(start))
	return out, nil
}

// recursiveVolume compares the enclosed volume with the cells': a
// relative 10⁻⁹ is far inside one cell of generation 4 (1/160,000) and
// far outside the rounding of a sum over 672,768 triangles.
func recursiveVolume(measured float64, cells int, s float64) CheckItem {
	vol := float64(cells) * s * s * s
	return CheckItem{ID: "volume", Label: "Volume", Required: true, Evidence: Measured, Status: pass(math.Abs(measured-vol) <= 1e-9*vol), Value: measured, Limit: vol,
		Detail: fmt.Sprintf("%s mm³ enclosed, against the cells' %s mm³", mm(measured), mm(vol))}
}

func ms(d time.Duration) float64 { return float64(d.Microseconds()) / 1000 }
