package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"tangentgarden/engine3"
)

// Printable surfaces (docs/mathematics.md, Printable surfaces): a closed
// surface as the solid it encloses or as a sealed shell, and an open sheet
// as a band of thickness with edge walls. Two kinds of source are read:
//
//   - "patch": a surface study's analytic patch (engine3.PatchEvaluator),
//     with exact X, n and curvatures. A seam welds where the chart is
//     periodic over the domain, and a pole row is one point.
//   - "implicit": a level set F = c meshed by the notebook's own mesher
//     (engine3.ImplicitMesh), printed only as the solid it encloses when
//     it is a regular closed surface; it has no exact offset, so no shell.
//
// A shell is the parallel band {X + s·n : s₀ ≤ s ≤ s₁} of thickness t:
// outward [0, t], inward [−t, 0] or symmetric [−t/2, t/2]. On a closed
// surface outward and inward name the sides of the enclosed region; on an
// open sheet they follow the study's normal n, so reversing the study
// moves the band. Its walls are exact at every vertex, and its edge wall
// is the band's own edge: the normal segments along the boundary.
//
// Lengths are millimeters after one similarity that gives the source
// surface its requested largest extent; the band grows past it. The world
// frame is kept, z up, and the lowest point is on the bed. No camera
// enters a request.

// SurfaceSettingsVersion is the version of SurfaceSolidRequest.
const SurfaceSettingsVersion = 1

// MaxSurfaceRequestBytes bounds a request's JSON.
const MaxSurfaceRequestBytes = 64 << 10

// The treatments and sides.
const (
	TreatmentSolid = "solid"
	TreatmentShell = "shell"
	SideOutward    = "outward"
	SideInward     = "inward"
	SideSymmetric  = "symmetric"
)

// SurfaceSource is the surface printed: a patch or a level set, with an
// optional name for the package's title.
type SurfaceSource struct {
	Kind     string                   `json:"kind"`
	Name     string                   `json:"name,omitempty"`
	Patch    *engine3.SurfaceRequest  `json:"patch,omitempty"`
	Implicit *engine3.ImplicitRequest `json:"implicit,omitempty"`
	// Ribbon is a framed study, whose ribbon is printed (kind "ribbon").
	Ribbon *engine3.Request `json:"ribbon,omitempty"`
}

// SurfaceSolidRequest is everything a printable surface depends on. Size
// is the source surface's largest extent in millimeters; Thickness the
// shell's wall and Side where it lies; Tolerance the largest sampled
// distance between a wall and its triangles.
type SurfaceSolidRequest struct {
	Version   int           `json:"version"`
	Source    SurfaceSource `json:"source"`
	Treatment string        `json:"treatment"`
	Side      string        `json:"side,omitempty"`
	Thickness float64       `json:"thickness,omitempty"`
	Size      float64       `json:"size"`
	Tolerance float64       `json:"tolerance"`
	// Orientation turns the solid on the bed: the study's frame (absent
	// or "study") or the least overhang ("auto"). Base, absent for none,
	// stands it on bases under the places it touches the bed.
	Orientation string       `json:"orientation,omitempty"`
	Base        *SurfaceBase `json:"base,omitempty"`
	// Ribbon holds a ribbon's own settings.
	Ribbon  *RibbonSettings `json:"ribbon,omitempty"`
	Profile Profile         `json:"profile"`
}

// SurfaceLimits bound a build's work before it is done: samples of the
// patch per wall grid, patch evaluations, triangles, the mesh check's
// triangle pairs, the measuring rays' triangle tests, and the package.
type SurfaceLimits struct {
	Samples, Evaluations, Triangles, PairTests, RayTests, Package int
}

// DefaultSurfaceLimits are the ceilings the workshop builds within.
var DefaultSurfaceLimits = SurfaceLimits{
	Samples:     250_000,
	Evaluations: 8_000_000,
	Triangles:   500_000,
	PairTests:   20_000_000,
	RayTests:    80_000_000,
	Package:     64 << 20,
}

// ribbonLimits are a ribbon's. Its triangles are counted before its grid is
// sampled, and the ceiling is where a build reaches the worker's memory: 1.05
// million took 551 MiB in WebAssembly, and a ribbon left to grow ran out of
// its 4 GiB. Nothing else a ribbon does is out of proportion to them (1.3
// billion ray tests there, about a minute), so samples, evaluations and rays
// have no ceiling of their own. A strip folded many times over meets itself
// in many more pairs; past the pairs' ceiling the check is unresolved.
var ribbonLimits = SurfaceLimits{
	Samples:     math.MaxInt,
	Evaluations: math.MaxInt,
	Triangles:   1_000_000,
	PairTests:   200_000_000,
	RayTests:    math.MaxInt,
	Package:     128 << 20,
}

// Limits are the ceilings the workshop builds a request within.
func (q SurfaceSolidRequest) Limits() SurfaceLimits {
	if q.Source.Kind == "ribbon" {
		return ribbonLimits
	}
	return DefaultSurfaceLimits
}

// SurfaceComponent is one piece of a level set as the mesher found it.
type SurfaceComponent struct {
	Triangles  int  `json:"triangles"`
	Euler      int  `json:"euler"`
	Genus      int  `json:"genus"`
	Closed     bool `json:"closed"`
	Orientable bool `json:"orientable"`
	Crossings  int  `json:"crossings"`
}

// SurfaceSourceReport is what the source was found to be.
type SurfaceSourceReport struct {
	Kind   string   `json:"kind"`
	Closed bool     `json:"closed"`
	Seams  []string `json:"seams"`
	Poles  int      `json:"poles"`
	// Grid is a patch's print grid, cells in u and v; ChordError the
	// largest sampled distance between a wall and its triangles.
	Grid       [2]int  `json:"grid"`
	ChordError float64 `json:"chordError"`
	// A level set's pieces and the mesher's diagnostics; Inside says
	// which side of the level is the solid, "below" or "above" c.
	Components      []SurfaceComponent `json:"components"`
	Cut             int                `json:"cut"`
	Open            int                `json:"open"`
	Discontinuities int                `json:"discontinuities"`
	Nonfinite       int                `json:"nonfinite"`
	Singular        int                `json:"singular"`
	Cones           int                `json:"cones"`
	Unresolved      int                `json:"unresolved"`
	Inside          string             `json:"inside,omitempty"`
}

// SurfaceMeasure is a measurement on the final mesh along each face's
// normal: the least distance found, where, and how many rays; Found is
// false when nothing lay within Reach.
type SurfaceMeasure struct {
	Min   float64    `json:"min"`
	At    [3]float64 `json:"at"`
	Rays  int        `json:"rays"`
	Found bool       `json:"found"`
	Reach float64    `json:"reach"`
}

// SurfaceVolume compares the mesh's volume with an independent value:
// "exact" for a fixture's closed form (tests only), "steiner" for a band
// by quadrature of t·A − (s₁² − s₀²)∫H dA + (s₁³ − s₀³)/3 ∫K dA, or
// "divergence" for a closed patch's enclosed volume ⅓∮X·N dA.
type SurfaceVolume struct {
	Mesh     float64 `json:"mesh"`
	Expected float64 `json:"expected"`
	Formula  string  `json:"formula"`
}

// SurfaceMarker is a place a check names.
type SurfaceMarker struct {
	Kind   string     `json:"kind"`
	At     [3]float64 `json:"at"`
	Detail string     `json:"detail"`
}

// SurfacePhases are milliseconds per phase.
type SurfacePhases struct {
	Source, Build, Validate, Measure, Package float64
}

// SurfaceStats count the work done.
type SurfaceStats struct {
	Samples      int           `json:"samples"`
	Evaluations  int           `json:"evaluations"`
	Triangles    int           `json:"triangles"`
	Vertices     int           `json:"vertices"`
	PairTests    int           `json:"pairTests"`
	RayTests     int           `json:"rayTests"`
	PackageBytes int           `json:"packageBytes"`
	Milliseconds float64       `json:"milliseconds"`
	Phases       SurfacePhases `json:"phases"`
	Memory       uint64        `json:"memory"`
}

// SurfaceSolid is a prepared surface solid and its report.
type SurfaceSolid struct {
	Validated  bool                `json:"validated"`
	Checks     []CheckItem         `json:"checks"`
	Mesh       Report              `json:"mesh"`
	Source     SurfaceSourceReport `json:"source"`
	Treatment  string              `json:"treatment"`
	Side       string              `json:"side,omitempty"`
	Band       [2]float64          `json:"band"`
	Voids      int                 `json:"voids"`
	Scale      float64             `json:"scale"`
	Offset     [3]float64          `json:"offset"`
	Dimensions [3]float64          `json:"dimensions"`
	Wall       SurfaceMeasure      `json:"wall"`
	Gap        SurfaceMeasure      `json:"gap"`
	Volume     SurfaceVolume       `json:"volume"`
	// Orientation is the turn on the bed; Bases the bases, and Lowest the
	// solid's lowest point above the bed, sunk into them.
	Orientation SurfaceOrientation  `json:"orientation"`
	Bases       []SurfaceBaseReport `json:"bases"`
	Lowest      float64             `json:"lowest"`
	Markers     []SurfaceMarker     `json:"markers"`
	Settings    SurfaceSolidRequest `json:"settings"`
	Stats       SurfaceStats        `json:"stats"`
	// Ribbon is what a ribbon became.
	Ribbon *RibbonReport `json:"ribbon,omitempty"`
	rings  [][]vec3
	edgeOf []int32
	// Solid is the mesh, Parts each triangle's piece, and Package the 3MF.
	Solid   *Mesh   `json:"-"`
	Parts   []int32 `json:"-"`
	Package []byte  `json:"-"`
}

// ParseSurfaceSolidRequest reads a request strictly.
func ParseSurfaceSolidRequest(data []byte) (SurfaceSolidRequest, error) {
	var q SurfaceSolidRequest
	if len(data) > MaxSurfaceRequestBytes {
		return q, fmt.Errorf("the surface settings are too large: at most %s bytes", grouped(MaxSurfaceRequestBytes))
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&q); err != nil {
		return q, fmt.Errorf("the surface settings cannot be read: %w", err)
	}
	if d.More() {
		return q, errors.New("the surface settings must be one set of settings")
	}
	if q.Version != 0 && q.Version != SurfaceSettingsVersion {
		return q, &FieldError{"version", fmt.Sprintf("Surface settings version %d is not supported; this version reads version %d.", q.Version, SurfaceSettingsVersion)}
	}
	q.Version = SurfaceSettingsVersion
	return q, nil
}

func (q *SurfaceSolidRequest) validate() error {
	switch q.Source.Kind {
	case "patch":
		if q.Source.Patch == nil {
			return &FieldError{"source.patch", "Choose a surface patch to print."}
		}
		q.Source.Implicit = nil
	case "implicit":
		if q.Source.Implicit == nil {
			return &FieldError{"source.implicit", "Choose a level set to print."}
		}
		q.Source.Patch = nil
	case "ribbon":
		if err := q.validateRibbon(); err != nil {
			return err
		}
		q.Source.Patch, q.Source.Implicit = nil, nil
	default:
		return &FieldError{"source.kind", "The source must be a surface patch or a level set."}
	}
	if q.Source.Kind != "ribbon" {
		q.Source.Ribbon, q.Ribbon = nil, nil
	}
	if len(q.Source.Name) > 120 {
		return &FieldError{"source.name", "The name is at most 120 bytes."}
	}
	if !within(q.Size, 10, 300) {
		return &FieldError{"size", "Size must be 10–300 mm."}
	}
	if !within(q.Tolerance, 0.002, 1) {
		return &FieldError{"tolerance", "Tolerance must be 0.002–1 mm."}
	}
	switch q.Treatment {
	case TreatmentSolid:
		q.Side, q.Thickness = "", 0
	case TreatmentShell:
		if q.Source.Kind == "implicit" {
			return &FieldError{"treatment", "A level set prints only as the solid it encloses: its offset has no exact evaluator."}
		}
		if q.Side != SideOutward && q.Side != SideInward && q.Side != SideSymmetric {
			return &FieldError{"side", "The wall lies outward, inward or symmetrically about the surface."}
		}
		if !within(q.Thickness, 0.2, 50) || q.Thickness > q.Size/2 {
			return &FieldError{"thickness", "Thickness must be 0.2–50 mm and at most half the size."}
		}
	default:
		return &FieldError{"treatment", "Print the surface as a solid or as a shell."}
	}
	if q.Orientation != "" && q.Orientation != OrientStudy && q.Orientation != OrientAuto {
		return &FieldError{"orientation", "Keep the study's orientation, or choose the least overhang."}
	}
	if q.Base != nil {
		if err := q.Base.validate(); err != nil {
			return err
		}
	}
	return q.Profile.Validate()
}

// surfaceBuild carries one build's shared state.
type surfaceBuild struct {
	q       SurfaceSolidRequest
	lim     SurfaceLimits
	out     *SurfaceSolid
	mesh    *Mesh
	kinds   []int8 // per triangle: 0 back wall, 1 front wall, 2 edge wall
	checks  []CheckItem
	markers []SurfaceMarker
	voids   int          // the voids the treatment declares; −1, a level set's own
	parts   []*Mesh      // the bases, each a part of the object
	strip   *stripPlaces // a ribbon's triangles along it
	loose   *ribbonStrip // a ribbon whose returning ends do not meet
}

func (b *surfaceBuild) add(c CheckItem) { b.checks = append(b.checks, c) }

// mark names a place, at most 64 of them, one per kind within 5 mm.
func (b *surfaceBuild) mark(kind string, at vec3, detail string) {
	for _, m := range b.markers {
		if m.Kind == kind && vec3(m.At).sub(at).norm() < 5 {
			return
		}
	}
	if len(b.markers) < 64 {
		b.markers = append(b.markers, SurfaceMarker{Kind: kind, At: at, Detail: detail})
	}
}

// BuildSurfaceSolid prepares a surface solid: it reads the source, builds
// the mesh, checks it and writes the package. A refusal names its field;
// a ceiling wraps ErrLimit. A solid that fails or leaves unresolved a
// required check is still built and written, and is not validated.
func BuildSurfaceSolid(q SurfaceSolidRequest, lim SurfaceLimits) (*SurfaceSolid, error) {
	start := time.Now()
	last := start
	phase := func() float64 {
		now := time.Now()
		d := float64(now.Sub(last).Microseconds()) / 1000
		last = now
		return d
	}
	if q.Version == 0 {
		q.Version = SurfaceSettingsVersion
	}
	if err := q.validate(); err != nil {
		return nil, err
	}
	b := &surfaceBuild{q: q, lim: lim, markers: []SurfaceMarker{}, out: &SurfaceSolid{Treatment: q.Treatment, Side: q.Side, Settings: q, Markers: []SurfaceMarker{}, Bases: []SurfaceBaseReport{}}}
	b.out.Source.Kind, b.out.Source.Seams, b.out.Source.Components = q.Source.Kind, []string{}, []SurfaceComponent{}
	var err error
	switch q.Source.Kind {
	case "patch":
		err = b.patch(phase)
	case "ribbon":
		err = b.ribbon(phase)
	default:
		err = b.implicit(phase)
	}
	if err != nil {
		return nil, err
	}
	out := b.out
	if len(b.mesh.T)/3 > lim.Triangles {
		return nil, fmt.Errorf("%w: the solid needs %s triangles, more than %s; raise the tolerance or reduce the size", ErrLimit, grouped(float64(len(b.mesh.T)/3)), grouped(float64(lim.Triangles)))
	}
	b.orient()
	b.place()
	out.Stats.Phases.Build += phase()
	b.validate()
	b.mend()
	out.Stats.Phases.Validate = phase()
	b.measure()
	out.Stats.Phases.Measure = phase()
	if q.Base != nil {
		b.bases()
	}
	if b.strip != nil {
		b.stand()
	}
	b.finish()
	var pkg bytes.Buffer
	settings, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	title := "Tangent Garden surface solid"
	if q.Source.Name != "" {
		title = q.Source.Name
	}
	env := q.Profile.Envelope
	if err := Write3MFParts(&pkg, append([]*Mesh{b.mesh}, b.parts...), PackageInfo{Title: title, Settings: settings, Translate: [2]float64{env[0] / 2, env[1] / 2}}, Limits{Package: lim.Package}); err != nil {
		return nil, err
	}
	out.Package = pkg.Bytes()
	out.Stats.PackageBytes = len(out.Package)
	out.Stats.Phases.Package = phase()
	out.Stats.Milliseconds = float64(time.Since(start).Microseconds()) / 1000
	return out, nil
}

// place moves the mesh so its lowest point is on the bed and its middle
// over the origin, folding the move into the report's offset.
func (b *surfaceBuild) place() {
	m := b.mesh
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for i := 0; i < len(m.V); i += 3 {
		for k := range 3 {
			lo[k], hi[k] = math.Min(lo[k], m.V[i+k]), math.Max(hi[k], m.V[i+k])
		}
	}
	d := vec3{-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]}
	for i := 0; i < len(m.V); i += 3 {
		for k := range 3 {
			m.V[i+k] += d[k]
		}
	}
	for i := range b.markers {
		for k := range 3 {
			b.markers[i].At[k] += d[k]
		}
	}
	for k := range 3 {
		b.out.Offset[k] += d[k]
		b.out.Dimensions[k] = hi[k] - lo[k]
	}
}

// validate checks the mesh: closed, manifold, without crossing or touching
// faces, its pieces outward and its voids exactly the declared ones.
func (b *surfaceBuild) validate() {
	q, out := b.q, b.out
	lim := Limits{PairTests: b.lim.PairTests, Triangles: b.lim.Triangles}
	var rep Report
	// A ribbon's own checks say where its ends were left unjoined and where it
	// overlaps, so neither is counted here.
	meets := 0
	if b.strip != nil {
		rep = checkMeeting(b.mesh, lim, b.strip.meet)
		b.strip.sort(b.mesh)
		b.overlap(rep.Unresolved || b.strip.more)
		meets = b.strip.folds
	} else {
		rep = Check(b.mesh, lim)
		meets = rep.SelfIntersections + rep.Touching
	}
	out.Mesh = rep
	out.Stats.PairTests = rep.PairTests
	comp, n := triangleComponents(b.mesh)
	vols := make([]float64, n)
	for t := range len(b.mesh.T) / 3 {
		a, bb, c := b.mesh.vertex(b.mesh.T[3*t]), b.mesh.vertex(b.mesh.T[3*t+1]), b.mesh.vertex(b.mesh.T[3*t+2])
		vols[comp[t]] += a.dot(bb.cross(c)) / 6
	}
	b.out.Parts = comp
	solids := 0
	for _, v := range vols {
		if v < 0 {
			out.Voids++
		} else {
			solids++
		}
	}
	item := CheckItem{ID: "mesh", Label: "Closed solid", Required: true, Evidence: Measured, Value: float64(rep.SelfIntersections + rep.Touching)}
	shape := rep.Closed && rep.Nonmanifold == 0 && rep.NonmanifoldVertices == 0 && rep.Degenerate == 0
	switch {
	case rep.Unresolved:
		item.Status, item.Detail = StatusUnresolved, "the triangle-pair ceiling stopped the check"
	case !shape:
		item.Status = StatusFail
		item.Detail = fmt.Sprintf("%d open, %d nonmanifold edges, %d pinched vertices, %d degenerate triangles", rep.Boundary, rep.Nonmanifold, rep.NonmanifoldVertices, rep.Degenerate)
	case meets > 0:
		item.Status = StatusFail
		item.Detail = fmt.Sprintf("the surface passes through or presses on itself: %d crossing and %d touching triangle pairs", rep.SelfIntersections, rep.Touching)
		item.Hint = "Thin the wall, or choose a surface that does not meet itself."
	case b.voids >= 0 && out.Voids != b.voids || rep.Nested != out.Voids || solids == 0:
		item.Status = StatusFail
		item.Detail = fmt.Sprintf("%d pieces enclose %d voids; the treatment declares %d", solids, out.Voids, b.voids)
	default:
		item.Status = StatusPass
		item.Detail = fmt.Sprintf("closed and outward, %s triangles in %d pieces, no crossings", grouped(float64(len(b.mesh.T)/3)), solids)
		if rep.SelfIntersections+rep.Touching > 0 {
			item.Detail = fmt.Sprintf("closed and outward, %s triangles; where it meets itself is named above", grouped(float64(len(b.mesh.T)/3)))
		}
		if out.Voids > 0 {
			item.Detail += fmt.Sprintf(", enclosing %d sealed void%s", out.Voids, map[bool]string{true: "s"}[out.Voids > 1])
		}
	}
	b.add(item)
	_ = q
}

// measure casts a ray from each face along its inward and its outward
// normal to the next face of the solid: the local wall, and the gap to
// the next part. Either below the printer's need, less the tolerance on
// each side, fails by place.
func (b *surfaceBuild) measure() {
	q, out := b.q, b.out
	if b.strip != nil && len(b.strip.met) > 0 {
		// Rays near where a ribbon meets itself would measure that instead.
		for _, c := range []CheckItem{{ID: "wall", Label: "Thinnest wall"}, {ID: "gap", Label: "Narrowest gap"}} {
			c.Evidence, c.Status, c.Detail = Measured, StatusUnresolved, "measured once the strip no longer meets itself"
			b.add(c)
		}
		return
	}
	wallNeed, gapNeed := WallNeed(q.Profile), GapNeed(q.Profile)
	// A shell's wall is exact at every vertex, so its faces' centers may
	// measure short by each wall's chord error; nothing else is allowed.
	allowance := 0.0
	if q.Treatment == TreatmentShell {
		allowance = 2 * out.Source.ChordError
	}
	// Rays reach past every need, and past a shell's wall while it is
	// within three times the wall's need.
	reach := math.Max(1.5*math.Max(wallNeed, gapNeed), 1.1*math.Min(q.Thickness, 3*wallNeed)) + 4*q.Tolerance
	wall, gap, tests, unresolved := measureRays(b.mesh, b.kinds, reach, b.lim.RayTests, func(kind string, at vec3, d float64) {
		need, what, allow := wallNeed, "wall", allowance
		if kind == "gap" {
			need, what, allow = gapNeed, "gap", -2*out.Source.ChordError
		}
		if d < need-allow {
			b.mark(kind, at, fmt.Sprintf("%s mm %s", mm(d), what))
		}
	})
	out.Wall, out.Gap = wall, gap
	out.Stats.RayTests = tests
	for _, m := range []struct {
		id, label string
		v         SurfaceMeasure
		need      float64
		allow     float64
		hint      string
	}{
		{"wall", "Thinnest wall", wall, wallNeed, allowance, "Thicken the wall, or enlarge the size."},
		// A face's center lies off the surface by up to the chord error,
		// so a gap is counted short by that on each side.
		{"gap", "Narrowest gap", gap, gapNeed, -2 * out.Source.ChordError, "Thin the wall or enlarge the size, so the parts keep apart."},
	} {
		item := CheckItem{ID: m.id, Label: m.label, Required: true, Evidence: Measured, Value: m.v.Min, Limit: m.need}
		switch {
		case unresolved:
			item.Status, item.Detail = StatusUnresolved, "the ray ceiling stopped the measurement"
		case !m.v.Found:
			item.Status, item.Value = StatusPass, m.v.Reach
			item.Detail = fmt.Sprintf("more than %s mm along every face's normal", mm(m.v.Reach))
		default:
			item.Status = pass(m.v.Min >= m.need-m.allow)
			item.Detail = fmt.Sprintf("%s mm, measured on the mesh along normals", mm(m.v.Min))
			if m.allow > 0 {
				item.Detail += fmt.Sprintf("; the wall is exact at its vertices, so its faces may measure up to %s mm short", mm(m.allow))
			} else if m.allow < 0 {
				item.Detail += fmt.Sprintf(", counted %s mm shorter for the faces' chord error", mm(-m.allow))
			}
			item.Hint = hintIf(item.Status != StatusPass, m.hint)
		}
		b.add(item)
	}
}

// finish adds the volume and envelope checks and the verdict.
func (b *surfaceBuild) finish() {
	q, out := b.q, b.out
	out.Volume.Mesh = out.Mesh.Volume
	if out.Volume.Expected > 0 {
		rel := out.Volume.Mesh/out.Volume.Expected - 1
		b.add(CheckItem{ID: "volume", Label: "Volume", Evidence: Measured, Value: out.Volume.Mesh, Limit: out.Volume.Expected,
			Status: map[bool]Status{true: StatusPass, false: StatusWarn}[math.Abs(rel) <= 0.01],
			Detail: fmt.Sprintf("%s mm³, %s%% from %s's %s mm³", grouped(math.Round(out.Volume.Mesh)), mm(100*rel), map[string]string{"steiner": "Steiner's formula", "divergence": "the divergence theorem"}[out.Volume.Formula], grouped(math.Round(out.Volume.Expected)))})
	}
	// The dimensions and the envelope count the bases.
	if len(b.parts) > 0 {
		lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
		hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
		for _, m := range append([]*Mesh{b.mesh}, b.parts...) {
			for i := 0; i < len(m.V); i += 3 {
				for k := range 3 {
					lo[k], hi[k] = math.Min(lo[k], m.V[i+k]), math.Max(hi[k], m.V[i+k])
				}
			}
		}
		out.Dimensions = hi.sub(lo)
	}
	env := q.Profile.Envelope
	ext := out.Dimensions
	fits := ext[0] <= env[0] && ext[1] <= env[1] && ext[2] <= env[2]
	b.add(CheckItem{ID: "envelope", Label: "Build volume", Required: true, Status: pass(fits), Evidence: Measured, Value: math.Max(ext[0], math.Max(ext[1], ext[2])),
		Limit: math.Min(env[0], math.Min(env[1], env[2])), Detail: fmt.Sprintf("%s × %s × %s mm", mm(ext[0]), mm(ext[1]), mm(ext[2])),
		Hint: hintIf(!fits, "Reduce the size, or turn the piece in the slicer.")})
	out.Checks = b.checks
	out.Markers = b.markers
	out.Validated = true
	for _, c := range b.checks {
		if c.Required && c.Status != StatusPass {
			out.Validated = false
		}
	}
	out.Solid = b.mesh
	if out.edgeOf != nil {
		// A ribbon's parts are its edge's places in order, for following it.
		out.Parts = out.edgeOf
	}
	out.Stats.Triangles, out.Stats.Vertices = len(b.mesh.T)/3, len(b.mesh.V)/3
	// The drawing holds the bases too, each in the ink after the pieces.
	if len(b.parts) > 0 {
		pieces := int32(0)
		for _, p := range out.Parts {
			pieces = max(pieces, p+1)
		}
		all := &Mesh{V: append([]float64(nil), b.mesh.V...), T: append([]int32(nil), b.mesh.T...)}
		for _, p := range b.parts {
			all.append(p)
			for range len(p.T) / 3 {
				out.Parts = append(out.Parts, pieces)
			}
		}
		out.Solid = all
	}
}

// patch builds a patch's solid or band.
func (b *surfaceBuild) patch(phase func() float64) error {
	q, out := b.q, b.out
	p, err := engine3.PatchEvaluator(*q.Source.Patch)
	if err != nil {
		return engineField(err, "source.patch")
	}
	// The extent and the enclosed volume's sign, from a fixed sample.
	const n = 128
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	signed := 0.0
	for j := 0; j <= n; j++ {
		for i := 0; i <= n; i++ {
			u := p.UMin + (p.UMax-p.UMin)*float64(i)/n
			v := p.VMin + (p.VMax-p.VMin)*float64(j)/n
			x, xu, xv, _, _, _ := p.At(u, v)
			X := ev(x)
			for k := range 3 {
				lo[k], hi[k] = math.Min(lo[k], X[k]), math.Max(hi[k], X[k])
			}
			if i < n && j < n {
				um, vm := u+(p.UMax-p.UMin)/(2*n), v+(p.VMax-p.VMin)/(2*n)
				x, xu, xv, _, _, _ = p.At(um, vm)
				signed += ev(x).dot(ev(xu).cross(ev(xv)))
			}
		}
	}
	ext := hi.sub(lo)
	largest := math.Max(ext[0], math.Max(ext[1], ext[2]))
	if !(largest > 0) || math.IsInf(largest, 0) {
		return &FieldError{"source", "The surface has no extent to print."}
	}
	g := &patchGeometry{p: p, scale: q.Size / largest, c: lo.add(hi).mul(0.5)}
	// An area element below 10⁻¹⁰ of the average is a singular chart.
	g.tiny = 1e-10 * q.Size * q.Size / ((p.UMax - p.UMin) * (p.VMax - p.VMin))
	out.Scale = g.scale
	out.Offset = g.c.mul(-g.scale)
	out.Source.Closed = (p.PeriodicU || false) && (p.PeriodicV || p.PoleMin && p.PoleMax)
	if p.PeriodicU {
		out.Source.Seams = append(out.Source.Seams, "u")
	}
	if p.PeriodicV {
		out.Source.Seams = append(out.Source.Seams, "v")
	}
	out.Source.Poles = map[bool]int{true: 1}[p.PoleMin] + map[bool]int{true: 1}[p.PoleMax]
	if q.Treatment == TreatmentSolid && !out.Source.Closed {
		return &FieldError{"treatment", "Only a closed surface encloses a solid: this patch has an open edge, so print it as a shell."}
	}
	// n points out of the enclosed region when X_u × X_v does and the
	// study is not reversed, or neither.
	nOut := (signed > 0) != p.Flip
	var walls []float64
	var front []bool
	t := q.Thickness
	switch q.Treatment {
	case TreatmentSolid:
		walls, front = []float64{0}, []bool{nOut}
	default:
		s0, s1 := 0.0, t
		switch q.Side {
		case SideInward:
			s0, s1 = -t, 0
		case SideSymmetric:
			s0, s1 = -t/2, t/2
		}
		if out.Source.Closed && !nOut && q.Side != SideSymmetric {
			s0, s1 = -s1, -s0
		}
		walls, front = []float64{s0, s1}, []bool{false, true}
		out.Band = [2]float64{s0, s1}
		if out.Source.Closed {
			b.voids = 1
		}
	}
	// The print grid: counts from the parameter lines' lengths, raised
	// until every wall's sampled chord error is within the tolerance.
	length := func(alongU bool, fixed float64) float64 {
		const k = 64
		sum := 0.0
		var prev vec3
		for i := 0; i <= k; i++ {
			var u, v float64
			if alongU {
				u, v = p.UMin+(p.UMax-p.UMin)*float64(i)/k, fixed
			} else {
				u, v = fixed, p.VMin+(p.VMax-p.VMin)*float64(i)/k
			}
			x, _, _, _, _, _ := p.At(u, v)
			X := ev(x).mul(g.scale)
			if i > 0 {
				sum += X.sub(prev).norm()
			}
			prev = X
		}
		return sum
	}
	lu, lv := 0.0, 0.0
	for k := 0; k <= 8; k++ {
		lu = math.Max(lu, length(true, p.VMin+(p.VMax-p.VMin)*float64(k)/8))
		lv = math.Max(lv, length(false, p.UMin+(p.UMax-p.UMin)*float64(k)/8))
	}
	h0 := q.Size / 24
	pg := &patchGrid{g: g, nu: max(8, int(math.Ceil(lu/h0))), nv: max(8, int(math.Ceil(lv/h0)))}
	if p.PoleMin || p.PoleMax {
		pg.nu = max(pg.nu, 16)
	}
	var worst struct {
		ratio  float64
		radius float64
		side   float64
		at     vec3
	}
	singular := 0
	var singularAt string
	visit := func(s patchSample) {
		if s.Singular {
			if singular == 0 {
				singularAt = uvText(s.U, s.V)
			}
			singular++
			return
		}
		if len(walls) < 2 {
			return
		}
		for _, k := range []float64{s.K1, s.K2} {
			// The offset X + s·n is regular while 1 − s·κ > 0 for s in
			// the band: its worst end is s₁ when κ > 0, s₀ when κ < 0.
			sEnd := walls[1]
			if k < 0 {
				sEnd = walls[0]
			}
			if r := sEnd * k; r > worst.ratio {
				worst.ratio, worst.radius, worst.side, worst.at = r, 1/math.Abs(k), math.Abs(sEnd), s.P
			}
		}
	}
	for round := 0; ; round++ {
		samples := (pg.nu + 1) * (pg.nv + 1) * len(walls)
		if samples > b.lim.Samples || 4*samples+g.evals > b.lim.Evaluations {
			return fmt.Errorf("%w: the tolerance needs a %d × %d grid, more than %s samples; raise the tolerance or reduce the size", ErrLimit, pg.nu, pg.nv, grouped(float64(b.lim.Samples)))
		}
		worst.ratio, singular = 0, 0
		pg.sample()
		for _, s := range pg.nodes {
			visit(s)
		}
		if singular > 0 && len(walls) > 1 {
			break
		}
		eu, evv, ec := pg.chord(walls, visit)
		e := math.Max(eu, math.Max(evv, ec))
		out.Source.ChordError = e
		if e <= q.Tolerance || round == 6 {
			if e > q.Tolerance {
				return fmt.Errorf("%w: the grid did not reach the tolerance in %d rounds; raise it", ErrLimit, round)
			}
			break
		}
		grow := func(n int, err float64) int {
			if err <= q.Tolerance {
				return n
			}
			return int(math.Ceil(float64(n) * math.Min(4, 1.15*math.Sqrt(err/q.Tolerance))))
		}
		pg.nu, pg.nv = grow(pg.nu, math.Max(eu, ec)), grow(pg.nv, math.Max(evv, ec))
	}
	out.Source.Grid = [2]int{pg.nu, pg.nv}
	out.Stats.Samples = (pg.nu + 1) * (pg.nv + 1) * len(walls)
	out.Stats.Phases.Source = phase()
	if singular > 0 && len(walls) > 1 {
		return &FieldError{"source", "The surface has no normal at " + singularAt + ": its chart is singular there, so it has no offset."}
	}
	b.add(CheckItem{ID: "accuracy", Label: "Surface accuracy", Required: true, Status: StatusPass, Evidence: Sampled, Value: out.Source.ChordError, Limit: q.Tolerance,
		Detail: fmt.Sprintf("%s mm at most between each wall and its triangles, at edge midpoints and cell centers of a %d × %d grid", mm(out.Source.ChordError), pg.nu, pg.nv)})
	chart := CheckItem{ID: "chart", Label: "Regular chart", Required: true, Evidence: Sampled, Status: pass(singular == 0), Value: float64(singular)}
	if singular == 0 {
		chart.Detail = "X_u × X_v is nonzero at every sample but the declared poles"
	} else {
		chart.Detail = fmt.Sprintf("%d samples have no normal, first at %s", singular, singularAt)
		chart.Hint = "Choose a domain or shape where the surface is smooth."
	}
	b.add(chart)
	// Seams: the chart's first and last columns (rows), measured.
	if len(out.Source.Seams) > 0 {
		gap := 0.0
		for j := 0; j <= 64; j++ {
			f := float64(j) / 64
			if p.PeriodicU {
				v := p.VMin + (p.VMax-p.VMin)*f
				a, _, _, _, _, _ := p.At(p.UMin, v)
				c, _, _, _, _, _ := p.At(p.UMax, v)
				gap = math.Max(gap, ev(a).sub(ev(c)).norm()*g.scale)
			}
			if p.PeriodicV {
				u := p.UMin + (p.UMax-p.UMin)*f
				a, _, _, _, _, _ := p.At(u, p.VMin)
				c, _, _, _, _, _ := p.At(u, p.VMax)
				gap = math.Max(gap, ev(a).sub(ev(c)).norm()*g.scale)
			}
		}
		b.add(CheckItem{ID: "seam", Label: "Seams welded", Required: true, Evidence: Measured, Value: gap, Limit: 1e-6, Status: pass(gap <= 1e-6),
			Detail: fmt.Sprintf("the chart's ends agree within %s mm along each %s seam, welded by index", mm(gap), strings.Join(out.Source.Seams, " and "))})
	}
	if len(walls) > 1 {
		item := CheckItem{ID: "offset", Label: "Offset within the bend", Required: true, Evidence: Sampled}
		if worst.ratio < 1 {
			item.Status = StatusPass
			if worst.ratio > 0 {
				item.Value, item.Limit = worst.radius, worst.side
				item.Detail = fmt.Sprintf("the tightest bend, %s mm, is wider than the %s mm of wall on its inner side", mm(worst.radius), mm(worst.side))
			} else {
				item.Detail = "the wall never lies on the inner side of a bend"
			}
		} else {
			item.Status, item.Value, item.Limit = StatusFail, worst.radius, worst.side
			item.Detail = fmt.Sprintf("the wall reaches %s mm into a bend of radius %s mm: the offset folds", mm(worst.side), mm(worst.radius))
			item.Hint = "Thin the wall, move it to the other side, or enlarge the size."
			b.mark("offset", worst.at, item.Detail)
		}
		b.add(item)
	}
	if q.Treatment == TreatmentShell {
		need := WallNeed(q.Profile)
		b.add(CheckItem{ID: "profile", Label: "Wall thickness", Required: true, Evidence: Exact, Value: t, Limit: need, Status: pass(t >= need),
			Detail: "the band's thickness along the normal at every vertex", Hint: hintIf(t < need, "Thicken the wall to the profile's minimum.")})
	}
	// The mesh: two walls and their edge, or one closed wall.
	b.mesh, b.kinds = pg.mesh(walls, front)
	if len(walls) == 1 {
		for i := range b.kinds {
			b.kinds[i] = 1
		}
	} else {
		b.kinds = edgeWalls(b.mesh, b.kinds, int32(len(b.mesh.V)/6))
	}
	// The independent volume, by quadrature on a grid twice as fine.
	qu, qv := min(2*pg.nu, 1024), min(2*pg.nv, 1024)
	du, dv := (p.UMax-p.UMin)/float64(qu), (p.VMax-p.VMin)/float64(qv)
	sum := 0.0
	for j := range qv {
		for i := range qu {
			s := g.at(p.UMin+(float64(i)+0.5)*du, p.VMin+(float64(j)+0.5)*dv)
			if s.Singular {
				continue
			}
			if len(walls) == 1 {
				sum += s.P.dot(s.N) * s.Area / 3
				continue
			}
			H, K := (s.K1+s.K2)/2, s.K1*s.K2
			s0, s1 := walls[0], walls[1]
			sum += ((s1 - s0) - H*(s1*s1-s0*s0) + K*(s1*s1*s1-s0*s0*s0)/3) * s.Area
		}
	}
	sum *= du * dv
	if len(walls) == 1 {
		out.Volume.Formula = "divergence"
		if !nOut {
			sum = -sum
		}
	} else {
		out.Volume.Formula = "steiner"
	}
	out.Volume.Expected = sum
	out.Stats.Evaluations = g.evals
	return nil
}
