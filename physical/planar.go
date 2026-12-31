package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"tangentgarden/engine"
	"tangentgarden/engine/refine"
	"tangentgarden/engine/shorten"
)

// The planar sources (docs/mathematics.md, Printable planar reliefs).
const (
	// PlanarCurve is one 2D notebook study.
	PlanarCurve = "curve"
	// PlanarEngraving is a finite engraving's members, each a complete
	// study, in member order.
	PlanarEngraving = "engraving"
	// PlanarGarden is an Apollonian garden's finite packing.
	PlanarGarden = "garden"
	// PlanarLoop is a closed loop as it evolves by curve shortening, its
	// outlines at chosen times (history.go).
	PlanarLoop = "loop"
	// PlanarField is one implicit study, its field's levels at chosen values
	// (implicit.go).
	PlanarField = "field"
	// PlanarPursuit is one cyclic pursuit, every pursuer's path as high as the
	// chase's clock says (pursuit.go).
	PlanarPursuit = "pursuit"
	// PlanarFlow is one planar vector field, its trajectories as high as the time or
	// the speed there (streamline.go).
	PlanarFlow = "flow"
	// PlanarLoom is a complex loom, whose source and image planes are two panels
	// (diptych.go).
	PlanarLoom = "loom"
	// PlanarAttractor is one iterated map, as high as its orbit comes often to each
	// place (visits.go).
	PlanarAttractor = "attractor"
	// PlanarNewton is a polynomial under Newton's method, its basins' borders or the
	// steps they take (basins.go).
	PlanarNewton = "newton"
	// PlanarReceiver is a ray study in space, the light on whose receiver is its only
	// form (light.go).
	PlanarReceiver = "receiver"
	// PlanarPolylineKind is finite planar linework a consumer samples
	// itself: polylines and whole circles, never filled regions.
	PlanarPolylineKind = "polyline"
)

// The roles a source admits.
const (
	// RoleCurve is a study's base curve.
	RoleCurve = "curve"
	// RoleConstruction is a study's derived curve, with an offset stack's
	// members or a circle envelope's branches.
	RoleConstruction = "construction"
	// RoleConstructionLines is a study's construction lines: its rays,
	// chords, lines to the pole, incident light and generating circles,
	// as many as its lines setting draws.
	RoleConstructionLines = "construction-lines"
	// RoleCircles is a garden's circles.
	RoleCircles = "circles"
	// RoleOutlines is a loop's outlines at its times.
	RoleOutlines = "outlines"
	// RoleLevels is a field's levels.
	RoleLevels = "levels"
	// RoleArms is a pursuit's paths.
	RoleArms = "arms"
	// RoleStreamlines is a vector field's trajectories.
	RoleStreamlines = "streamlines"
	// RoleThreads is a loom's lines, on either plane.
	RoleThreads = "threads"
	// RoleLines is a polyline source's linework.
	RoleLines = "lines"
)

// The planar rims.
const (
	// RimFrame clips the lines at a frame band at the plaque's edge and
	// joins them to it.
	RimFrame = "frame"
	// RimOpen clips the lines a border inside the plaque's edge.
	RimOpen = "open"
)

// What became of an engraving's member, or a study.
const (
	MemberKept        = "kept"
	MemberOutside     = "outside"
	MemberUnavailable = "unavailable"
)

const (
	// DefaultTolerance is the source-to-centerline approximation budget,
	// in millimeters, when a request leaves it out.
	DefaultTolerance = 0.05
	// MaxPlanarRequestBytes bounds a planar request's JSON, as the bridge
	// and a package's recorded settings carry it.
	MaxPlanarRequestBytes = 16 << 20
	// MaxPlanarPoints bounds the source points evaluated or received,
	// before simplification.
	MaxPlanarPoints = 4_000_000
	// MaxPlanarMembers bounds an engraving's members, as the notebook does.
	MaxPlanarMembers = 32
	// maxPlanarPaths bounds the report's list of paths.
	maxPlanarPaths = 20_000
	// incidence is how close two source lines come to count as meeting:
	// a micrometer, as the lace's ends.
	incidence = 1e-3
)

// PlanarSolidRequest asks for a round plaque made from planar linework.
//
//   - Source is what is drawn: a study, an engraving's members, a garden
//     or polylines and circles (PlanarSource).
//   - Roles chooses the source's lines: curve and construction for a study
//     or engraving, circles for a garden, lines for polylines. Empty, every
//     role the source has.
//   - Disk is the part of the source, in its own units, that fills the
//     plaque inside its rim. Absent, it is automatic: the admitted points
//     within each path's fences, as the notebook frames them. A garden is
//     always its enclosing circle.
//   - Rim is frame (a band at the plaque's edge, the default) or open (a
//     border of the floor); a garden takes neither.
//   - Border is the open rim's or the garden's plain margin, 0 for the
//     profile's wall or the line, whichever is wider; at most 20 mm.
//   - Grid is the field's step, 0.05–1 mm, 0 for 0.2 mm.
//   - Tolerance bounds the centerlines' distance from the source, 0.001–1
//     mm, 0 for DefaultTolerance.
type PlanarSolidRequest struct {
	Version   int          `json:"version"`
	Source    PlanarSource `json:"source"`
	Roles     []string     `json:"roles,omitempty"`
	Disk      *PlanarDisk  `json:"disk,omitempty"`
	Diameter  float64      `json:"diameter"`
	Design    Design       `json:"design"`
	Rim       string       `json:"rim,omitempty"`
	Border    float64      `json:"border,omitempty"`
	Grid      float64      `json:"grid,omitempty"`
	Tolerance float64      `json:"tolerance,omitempty"`
	Profile   Profile      `json:"profile"`
	// Mount is a hidden seat cut into the flat back (#757, research),
	// absent for a flat back. The floor grows to the seat's backing.
	Mount *Mount `json:"mount,omitempty"`
	// Climb raises the lines from their sources to their targets (#768),
	// absent for one height.
	Climb *Climb `json:"climb,omitempty"`
	// Births raises a garden's circles by the generation each was born in
	// (#777), absent for one height.
	Births *Births `json:"births,omitempty"`
	// History stands a loop's outlines each at a height (#783): a loop's only
	// form, and no other source's.
	History *History `json:"history,omitempty"`
	// Field stands an implicit study's levels each at a height (#785): a field's
	// only form, and no other source's.
	Field *FieldLevels `json:"field,omitempty"`
	// Panel chooses which plane of a loom this is, and what the two share (#784): a
	// loom's only form, and no other source's.
	Panel *Panel `json:"panel,omitempty"`
	// Density raises the plaque where the source's straight construction
	// lines crowd (#774), absent for one height.
	Density *Density `json:"density,omitempty"`
	// Visits stands an iterated map's orbit by how often it comes to each place
	// (#789): a map's only form, and no other source's.
	Visits *Visits `json:"visits,omitempty"`
	// Basins stands a polynomial's plane by the borders of its Newton basins or by the
	// steps to settle (#790): a polynomial's only form, and no other source's.
	Basins *Basins `json:"basins,omitempty"`
	// Light stands a receiver's plane by the light that lands on it (#791): a receiver's
	// only form, and no other source's.
	Light *Light `json:"light,omitempty"`
	// Colors, with a climb cut into landings, saves the relief a second time
	// with each landing's filament assigned, for Bambu Studio (#770). The
	// portable package and its settings leave them out.
	Colors *StepColors `json:"colors,omitempty"`
}

// PlanarSource is a relief's source.
//
//   - Studies are engine.Requests as the notebook sends them: one for a
//     curve, a field, a pursuit or a flow, 2–32 for an engraving's members, each complete.
//   - Labels name an engraving's members, at most 120 bytes each.
//   - Values are the members' values of the parameter that changes, which a
//     climb in their order reads (order.go); the first and the last bound it.
//   - Lines are the members whose construction lines are drawn, when that
//     role is chosen; absent, every member's.
//   - Garden is an engine.GardenRequest; its window, keep and glide are
//     dropped. An inversion's pole must lie inside a circle, whose image then
//     holds the rest (engine.ComputeEnclosedGarden).
//   - Loop is a frozen loop and its evolution, as the notebook asks its solver
//     for it, without times.
//   - Loom is a frozen loom as the notebook asks for it, with the line and parameter
//     followed.
//   - Newton is a frozen polynomial under Newton's method, with its cap and view.
//   - Receiver is a frozen ray study: its surface, its light and its receiver.
//   - Polylines and Circles are a polyline source, in its own units.
//   - Name is what the source is called, for the package's title.
//   - Provenance is the consumer's own record of the source, a JSON object
//     of at most 64 KiB carried unread into the settings.
type PlanarSource struct {
	Kind      string                `json:"kind"`
	Name      string                `json:"name,omitempty"`
	Studies   []json.RawMessage     `json:"studies,omitempty"`
	Labels    []string              `json:"labels,omitempty"`
	Values    []float64             `json:"values,omitempty"`
	Lines     []int                 `json:"lines,omitempty"`
	Garden    json.RawMessage       `json:"garden,omitempty"`
	Loop      *shorten.FrameRequest `json:"loop,omitempty"`
	Loom      *engine.LoomRequest   `json:"loom,omitempty"`
	Newton    *NewtonSource         `json:"newton,omitempty"`
	Receiver  *ReceiverSource       `json:"receiver,omitempty"`
	Polylines []PlanarPolyline      `json:"polylines,omitempty"`
	Circles   []PlanarCircle        `json:"circles,omitempty"`
	// Disjoint, for polylines, is the consumer's statement that its
	// lines never meet (a field's level sets): incidence
	// never joins them, so lines that come close stay separate pieces and
	// must keep the cell need apart.
	Disjoint   bool            `json:"disjoint,omitempty"`
	Provenance json.RawMessage `json:"provenance,omitempty"`
}

// PlanarPolyline is a polyline source's path: its points in order, closed
// without repeating the first, with the consumer's own bound on their
// distance from what they sample.
type PlanarPolyline struct {
	ID     string       `json:"id"`
	Label  string       `json:"label,omitempty"`
	Closed bool         `json:"closed,omitempty"`
	Points [][2]float64 `json:"points"`
	Error  float64      `json:"error,omitempty"`
	// Climb is a segment's progress at its two points, 0–1, in a climbing
	// relief (#768); absent, it stays low.
	Climb *[2]float64 `json:"climb,omitempty"`
}

// PlanarCircle is a whole circle of a polyline source, drawn exactly.
type PlanarCircle struct {
	ID     string     `json:"id"`
	Label  string     `json:"label,omitempty"`
	Center [2]float64 `json:"center"`
	Radius float64    `json:"radius"`
}

// PlanarDisk is a disk of the source's plane, in its units.
type PlanarDisk struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Radius float64 `json:"radius"`
}

// PlanarPath is one admitted source path: a gap-separated piece of a
// study's curve, a garden's circle, or a polyline source's path or circle.
//
//   - ID is stable: m<i>/curve/<k>, m<i>/construction/<k> or
//     m<i>/family/<j>/<k> for member i's k-th piece; circle/<b>,<X>,<Y>
//     (with ;<b>,<X>,<Y> √3 coefficients) for a garden circle, its exact
//     identity; the consumer's own ID for a polyline source.
//   - Points counts the source points, Vertices the centerline's after
//     simplification and clipping; Length is the centerline's inside the
//     disk, in millimeters.
//   - Error bounds the centerline's distance from the source, in
//     millimeters: the source's sampling and the simplification.
//   - Piece is the source piece it belongs to; Clipped says the disk cut
//     it; Radius is a circle's, in millimeters.
type PlanarPath struct {
	ID       string  `json:"id"`
	Label    string  `json:"label,omitempty"`
	Member   int     `json:"member"`
	Role     string  `json:"role"`
	Points   int     `json:"points"`
	Vertices int     `json:"vertices"`
	Length   float64 `json:"length"`
	Error    float64 `json:"error"`
	Piece    int     `json:"piece"`
	Clipped  bool    `json:"clipped,omitempty"`
	Radius   float64 `json:"radius,omitempty"`
}

// PlanarMember is what became of a study or an engraving's member: kept,
// outside the disk, or unavailable in its source (Detail says why).
type PlanarMember struct {
	Index  int    `json:"index"`
	Label  string `json:"label,omitempty"`
	Status string `json:"status"`
	Paths  int    `json:"paths"`
	Detail string `json:"detail,omitempty"`
}

// PlanarSourceReport counts the source: its members, the paths admitted
// and their points, the strokes and source pieces made of them, the
// virtual caustic points left out and the paths the disk clipped.
type PlanarSourceReport struct {
	Kind    string `json:"kind"`
	Members int    `json:"members"`
	Paths   int    `json:"paths"`
	Omitted int    `json:"omitted"`
	Points  int    `json:"points"`
	Strokes int    `json:"strokes"`
	Pieces  int    `json:"pieces"`
	Virtual int    `json:"virtual"`
	Clipped int    `json:"clipped"`
}

// PlanarCutoff is a garden's whole-circle cutoff: the circles kept, of the
// packing's total, the largest drawn radius of a circle left out, the
// rounds it took, and the left-out circles by identity, with their
// centers and radii in millimeters (x, y, r each).
type PlanarCutoff struct {
	Admitted int       `json:"admitted"`
	Total    int       `json:"total"`
	Radius   float64   `json:"radius"`
	Rounds   int       `json:"rounds"`
	Left     []string  `json:"left,omitempty"`
	Circles  []float64 `json:"circles,omitempty"`
}

// PlanarApproximation is the source-to-centerline budget: the largest
// source error and simplification error of any path, in millimeters, the
// bound they make, and the paths the source left unresolved.
type PlanarApproximation struct {
	Source     float64 `json:"source"`
	Simplify   float64 `json:"simplify"`
	Bound      float64 `json:"bound"`
	Unresolved int     `json:"unresolved"`
	// stopped is the unresolved paths the study's work limit ended.
	stopped int
}

// PlanarSolid is a prepared planar relief.
type PlanarSolid struct {
	Validated     bool                `json:"validated"`
	Checks        []CheckItem         `json:"checks"`
	Mesh          Report              `json:"mesh"`
	Cells         CellReport          `json:"cells"`
	Problems      []Cell              `json:"problems"`
	Narrow        []float64           `json:"narrow"`
	FusedAt       []float64           `json:"fusedAt"`
	Source        PlanarSourceReport  `json:"source"`
	Paths         []PlanarPath        `json:"paths"`
	Members       []PlanarMember      `json:"members,omitempty"`
	Cutoff        *PlanarCutoff       `json:"cutoff,omitempty"`
	Approximation PlanarApproximation `json:"approximation"`
	Stats         LaceStats           `json:"stats"`

	// The source disk and whether it was automatic; the scale (mm per
	// source unit), the clip radius in mm (0 for a garden), the plaque's
	// radius, levels and grid step.
	Disk      PlanarDisk `json:"disk"`
	Automatic bool       `json:"automatic"`
	Scale     float64    `json:"scale"`
	Clip      float64    `json:"clip"`
	// Top is a stepped relief's highest top (#745), above Levels.Plan;
	// 0 when the plan has one height.
	Top       float64 `json:"top,omitempty"`
	Radius    float64 `json:"radius"`
	Levels    Levels  `json:"levels"`
	FaceDown  bool    `json:"faceDown"`
	Grid      float64 `json:"grid"`
	Tolerance float64 `json:"tolerance"`

	Simplified   SimplifyReport `json:"simplified"`
	SimplifiedAt []float64      `json:"simplifiedAt"`

	// ClimbReport is a climbing relief's (#768).
	ClimbReport *ClimbReport `json:"climb,omitempty"`
	// DensityReport is a line-density relief's (#774).
	DensityReport *DensityReport `json:"density,omitempty"`
	// VisitReport is an iterated map's (#789); cut into terraces it has a
	// ClimbReport of its landings too.
	VisitReport *VisitReport `json:"visits,omitempty"`
	// BasinReport is a polynomial's (#790), likewise.
	BasinReport *BasinReport `json:"basins,omitempty"`
	// LightReport is a receiver's (#791), likewise.
	LightReport *LightReport `json:"light,omitempty"`
	// Colors are a terraced climb's filaments (#770); a stepped contour's are
	// in its own report.
	Colors *ColorsReport `json:"colors,omitempty"`

	// Keyhole is the hidden seat, when the request has one.
	Keyhole *KeyholeReport `json:"keyhole,omitempty"`

	Solid   *Mesh  `json:"-"`
	Package []byte `json:"-"`
	// Fitting is a bonded hanger's parts as their own package (#763):
	// the hanger and its spacers, each in its print orientation.
	Fitting []byte `json:"-"`
	// Project is the pre-colored package, when the request asks for
	// filaments (#750, #770).
	Project []byte `json:"-"`
	// Settings are the package's tg:settings, which a detail's file
	// carries too (#761).
	Settings json.RawMessage `json:"settings"`
	// Centerlines are the strokes' polylines in millimeters, and
	// sourceLines the evaluated paths in source units before
	// simplification; for tests.
	Centerlines [][]complex128 `json:"-"`
	sourceLines [][]complex128
	// parts are a stepped solid's slabs, when asked for (#750).
	parts *steppedParts
	// framed marks a plaque whose frame stands at the plan's height.
	framed bool
	// title names the package's object.
	title string
	// terraced marks a relief filled as terraces (#747): it has no lines
	// between which to check gaps.
	terraced bool
	// slits marks a relief whose lines keep the slits between them where features
	// below the minimums are removed.
	slits bool
	// widths are a filled relief's sections, measured on every tier (#956).
	widths []narrowReport
	// gaps are a filled history's channels, measured on every landing.
	gaps []narrowReport
	// sourceRecord is what the packages say of the source beside the settings.
	sourceRecord map[string]any
}

// planarPath is a source path in source units: a polyline or a circle.
type planarPath struct {
	id, label, role string
	member          int
	points          []complex128
	closed          bool
	circle          bool
	center          complex128
	radius          float64
	// err bounds the points' distance from the source, in source units;
	// unresolved marks a refinement that could not reach it, and stopped
	// one the study's work limit ended (engine, Admission by work).
	err        float64
	unresolved bool
	stopped    bool
	// index is a garden circle's index in the packing.
	index int
	// climb is the path's progress at its first and last points, in a
	// climbing relief (#768): 0 and 0, staying low, unless it says more.
	climb [2]float64
	// contact is how a reflected or refracted ray meets its caustic (#772),
	// and behind how far behind the curve, in source units, its neighbors
	// cross a virtual one.
	contact engine.Contact
	behind  float64
	// shared marks a line every member of an engraving draws alike, in a
	// climb in order (#775), and again every copy of it but the first.
	shared, again bool
	// turns is a piece of a curve that rises with its curvature (#776), which
	// brings its own strokes.
	turns *turnPiece
}

func (q *PlanarSolidRequest) validate() error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	in := func(v, lo, hi float64) bool { return v >= lo && v <= hi }
	if q.Version != 0 && q.Version != SettingsVersion {
		return bad("version", fmt.Sprintf("Relief settings version %d is not supported; this version of Tangent Garden reads version %d.", q.Version, SettingsVersion))
	}
	src := &q.Source
	roles := map[string][]string{
		PlanarCurve:        {RoleCurve, RoleConstruction, RoleConstructionLines},
		PlanarEngraving:    {RoleCurve, RoleConstruction, RoleConstructionLines},
		PlanarGarden:       {RoleCircles},
		PlanarLoop:         {RoleOutlines},
		PlanarField:        {RoleLevels},
		PlanarPursuit:      {RoleArms},
		PlanarFlow:         {RoleStreamlines},
		PlanarLoom:         {RoleThreads},
		PlanarAttractor:    {},
		PlanarNewton:       {},
		PlanarReceiver:     {},
		PlanarPolylineKind: {RoleLines},
	}
	allowed, ok := roles[src.Kind]
	if !ok {
		return bad("source.kind", "Choose a curve, an engraving, a garden, a loop, a field, a pursuit, a flow, a loom, an iterated map, Newton basins, a receiver or polylines.")
	}
	if len(src.Name) > 120 {
		return bad("source.name", "The source's name must be at most 120 bytes.")
	}
	if len(src.Provenance) > MaxProvenanceBytes {
		return bad("source.provenance", fmt.Sprintf("The source's provenance must be at most %s bytes.", grouped(MaxProvenanceBytes)))
	}
	if len(src.Provenance) > 0 {
		var o map[string]any
		if json.Unmarshal(src.Provenance, &o) != nil || o == nil {
			return bad("source.provenance", "The source's provenance must be a JSON object.")
		}
	}
	switch src.Kind {
	case PlanarCurve:
		if len(src.Studies) != 1 {
			return bad("source.studies", "A curve is exactly one study.")
		}
	case PlanarEngraving:
		if len(src.Studies) < 2 || len(src.Studies) > MaxPlanarMembers {
			return bad("source.studies", "An engraving has 2–32 members.")
		}
	case PlanarGarden:
		if len(src.Garden) == 0 {
			return bad("source.garden", "Enter the garden's settings.")
		}
	case PlanarLoop:
		if src.Loop == nil {
			return bad("source.loop", "Enter the loop to follow.")
		}
		if len(src.Loop.Times) > 0 {
			return bad("source.loop.times", "The history chooses the loop's times.")
		}
		if q.History == nil {
			return bad("history", "Choose how the loop's outlines stand.")
		}
	case PlanarField:
		if len(src.Studies) != 1 {
			return bad("source.studies", "A field is exactly one study.")
		}
		if q.Field == nil {
			return bad("field", "Choose how the field's levels stand.")
		}
	case PlanarPursuit:
		if len(src.Studies) != 1 {
			return bad("source.studies", "A pursuit is exactly one study.")
		}
		if q.Climb == nil {
			return bad("climb", "Choose how high the arms climb in the chase's time.")
		}
	case PlanarFlow:
		if len(src.Studies) != 1 {
			return bad("source.studies", "A flow is exactly one study.")
		}
		if q.Climb == nil {
			return bad("climb", "Choose how high the lines stand by their time or speed.")
		}
	case PlanarLoom:
		if src.Loom == nil {
			return bad("source.loom", "Enter the loom to hang.")
		}
		if q.Panel == nil {
			return bad("panel", "Choose which plane of the loom to hang.")
		}
		if q.Climb == nil {
			return bad("climb", "Choose how high the lines stand.")
		}
	case PlanarAttractor:
		if len(src.Studies) != 1 {
			return bad("source.studies", "An iterated map is exactly one study.")
		}
		if q.Visits == nil {
			return bad("visits", "Choose how high the visits stand.")
		}
	case PlanarNewton:
		if src.Newton == nil {
			return bad("source.newton", "Enter the polynomial's roots.")
		}
		if q.Basins == nil {
			return bad("basins", "Choose how high the basins stand.")
		}
	case PlanarReceiver:
		if src.Receiver == nil {
			return bad("source.receiver", "Enter the study whose light the receiver collects.")
		}
		if q.Light == nil {
			return bad("light", "Choose how high the light stands.")
		}
	case PlanarPolylineKind:
		if len(src.Polylines)+len(src.Circles) == 0 {
			return bad("source.polylines", "Enter at least one polyline or circle.")
		}
	}
	if src.Kind != PlanarCurve && src.Kind != PlanarEngraving && src.Kind != PlanarField && src.Kind != PlanarPursuit && src.Kind != PlanarFlow && src.Kind != PlanarAttractor && len(src.Studies) > 0 {
		return bad("source.studies", "Only a curve, an engraving, a field, a pursuit, a flow or an iterated map has studies.")
	}
	if src.Kind != PlanarGarden && len(src.Garden) > 0 {
		return bad("source.garden", "Only a garden has garden settings.")
	}
	if src.Kind != PlanarLoop && (src.Loop != nil || q.History != nil) {
		return bad("history", "Only a loop has a history.")
	}
	if src.Kind != PlanarLoom && src.Loom != nil {
		return bad("source.loom", "Only a loom has two planes.")
	}
	if src.Kind != PlanarNewton && src.Newton != nil {
		return bad("source.newton", "Only Newton basins have roots.")
	}
	if src.Kind != PlanarReceiver && src.Receiver != nil {
		return bad("source.receiver", "Only a receiver collects light.")
	}
	if q.Panel != nil {
		if err := q.Panel.validate(q); err != nil {
			return err
		}
	}
	if src.Kind != PlanarField && q.Field != nil {
		return bad("field", "Only an implicit field has levels.")
	}
	if src.Kind != PlanarPolylineKind && src.Disjoint {
		return bad("source.disjoint", "Only polylines can be declared disjoint.")
	}
	if err := mountRefusal(q.Mount, q.Design); err != nil {
		return err
	}
	if err := src.validateValues(); err != nil {
		return err
	}
	if q.Births != nil {
		if err := q.Births.validate(q); err != nil {
			return err
		}
	}
	if q.History != nil {
		if err := q.History.validate(q); err != nil {
			return err
		}
	}
	if q.Field != nil {
		if err := q.Field.validate(q); err != nil {
			return err
		}
	}
	if q.Visits != nil {
		if err := q.Visits.validate(q); err != nil {
			return err
		}
	}
	if q.Basins != nil {
		if err := q.Basins.validate(q); err != nil {
			return err
		}
	}
	if q.Light != nil {
		if err := q.Light.validate(q); err != nil {
			return err
		}
	}
	if q.Climb != nil {
		if err := q.Climb.validate(q); err != nil {
			return err
		}
	}
	if q.Density != nil {
		if err := q.Density.validate(q); err != nil {
			return err
		}
	}
	if err := q.validateColors(); err != nil {
		return err
	}
	if src.Kind != PlanarPolylineKind && len(src.Polylines)+len(src.Circles) > 0 {
		return bad("source.polylines", "Only a polyline source has polylines or circles.")
	}
	if len(src.Labels) != 0 && len(src.Labels) != len(src.Studies) {
		return bad("source.labels", "Label every member, or none.")
	}
	for i, m := range src.Lines {
		if m < 0 || m >= len(src.Studies) {
			return bad(fmt.Sprintf("source.lines.%d", i), fmt.Sprintf("Construction lines name member %d, which the source lacks.", m+1))
		}
	}
	for i, l := range src.Labels {
		if len(l) > 120 {
			return bad(fmt.Sprintf("source.labels.%d", i), "A member's label must be at most 120 bytes.")
		}
	}
	if len(q.Roles) == 0 && q.Roles != nil {
		return bad("roles", "Choose at least one kind of line.")
	}
	seen := map[string]bool{}
	for _, r := range q.Roles {
		if !slices.Contains(allowed, r) || seen[r] {
			return bad("roles", fmt.Sprintf("Choose among %s, once each.", strings.Join(allowed, " and ")))
		}
		seen[r] = true
	}
	if !in(q.Diameter, 10, 300) {
		return bad("diameter", "Diameter must be 10–300 mm.")
	}
	if q.Design.Treatment != Raised && q.Design.Treatment != Recessed {
		return bad("design.treatment", "Choose raised or recessed.")
	}
	if !(q.Design.Line > 0) || q.Design.Line > 20 {
		return bad("design.line", "Line width must be above 0 and at most 20 mm.")
	}
	if !(q.Design.Floor >= 0) || q.Design.Floor > 20 {
		return bad("design.floor", "Floor must be 0–20 mm; 0 makes openwork.")
	}
	if !(q.Design.Relief > 0) || q.Design.Relief > 20 {
		return bad("design.relief", "Relief must be above 0 and at most 20 mm.")
	}
	switch {
	case src.Kind == PlanarGarden:
		if q.Rim != "" {
			return bad("rim", "A garden's enclosing circle is its rim.")
		}
		if q.Disk != nil {
			return bad("disk", "A garden fills the plaque with its enclosing circle.")
		}
	case q.Rim != "" && q.Rim != RimFrame && q.Rim != RimOpen:
		return bad("rim", "Choose a frame or an open rim.")
	}
	if d := q.Disk; d != nil {
		if !(math.Abs(d.X) <= 1e6) {
			return bad("disk.x", "The disk's center must be finite and within ±1000000.")
		}
		if !(math.Abs(d.Y) <= 1e6) {
			return bad("disk.y", "The disk's center must be finite and within ±1000000.")
		}
		if !(d.Radius > 0) || d.Radius > 1e6 {
			return bad("disk.radius", "The disk's radius must be above 0 and at most 1000000.")
		}
	}
	if q.Border != 0 && !(q.Border > 0 && q.Border <= 20) {
		return bad("border", "Border must be above 0 and at most 20 mm.")
	}
	if q.Grid != 0 && !in(q.Grid, 0.05, 1) {
		return bad("grid", "Grid step must be 0.05–1 mm, or automatic.")
	}
	if q.Tolerance != 0 && !in(q.Tolerance, 0.001, 1) {
		return bad("tolerance", "Tolerance must be 0.001–1 mm, or automatic.")
	}
	if src.Kind == PlanarPolylineKind {
		if err := validatePolylines(src); err != nil {
			return err
		}
	}
	if err := q.Profile.Validate(); err != nil {
		return err
	}
	// Removing features below the minimums removes raised material
	// thinner than the minimum wall and fills gaps narrower than the
	// minimum gap. Lines or grooves narrower than that would all go, and
	// the relief would erase its own source (#563).
	if q.Design.Simplify {
		mm := func(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }
		if need := WallNeed(q.Profile); q.Design.Treatment == Raised && q.Design.Line < need {
			return bad("design.line", fmt.Sprintf("Lines narrower than the %s mm minimum wall would all be removed with the features below the minimums: widen them to %s mm, or keep those features.", mm(need), mm(need)))
		}
		if need := GapNeed(q.Profile); q.Design.Treatment == Recessed && q.Design.Line < need {
			return bad("design.line", fmt.Sprintf("Grooves narrower than the %s mm minimum gap would all be filled with the features below the minimums: widen them to %s mm, or keep those features.", mm(need), mm(need)))
		}
	}
	return nil
}

func validatePolylines(src *PlanarSource) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	ids := map[string]bool{}
	points := 0
	id := func(path, id, label string) error {
		if id == "" || len(id) > 64 {
			return bad(path+".id", "Each path needs an ID of at most 64 bytes.")
		}
		if ids[id] {
			return bad(path+".id", fmt.Sprintf("The ID %q is used twice.", id))
		}
		ids[id] = true
		if len(label) > 120 {
			return bad(path+".label", "A label must be at most 120 bytes.")
		}
		return nil
	}
	finite := func(v float64) bool { return math.Abs(v) <= 1e6 }
	for i, p := range src.Polylines {
		path := fmt.Sprintf("source.polylines.%d", i)
		if err := id(path, p.ID, p.Label); err != nil {
			return err
		}
		if !(p.Error >= 0) || p.Error > 1e6 {
			return bad(path+".error", "A path's error must be finite and not negative.")
		}
		need := 2
		if p.Closed {
			need = 3
		}
		if len(p.Points) < need {
			return bad(path+".points", fmt.Sprintf("A path needs at least %d points.", need))
		}
		points += len(p.Points)
		if points > MaxPlanarPoints {
			return limitError{"number of source points"}
		}
		for k, v := range p.Points {
			if !finite(v[0]) || !finite(v[1]) {
				return bad(fmt.Sprintf("%s.points.%d", path, k), "Points must be finite and within ±1000000.")
			}
			if k > 0 && v == p.Points[k-1] {
				return bad(fmt.Sprintf("%s.points.%d", path, k), "A point repeats the one before it.")
			}
		}
	}
	for i, c := range src.Circles {
		path := fmt.Sprintf("source.circles.%d", i)
		if err := id(path, c.ID, c.Label); err != nil {
			return err
		}
		if !finite(c.Center[0]) || !finite(c.Center[1]) {
			return bad(path+".center", "A circle's center must be finite and within ±1000000.")
		}
		if !(c.Radius > 0) || c.Radius > 1e6 {
			return bad(path+".radius", "A circle's radius must be above 0 and at most 1000000.")
		}
	}
	return nil
}

// planarFormats are the curve formats a relief admits: those refinement
// evaluates between samples, so the approximation is bounded.
var planarFormats = map[string]bool{"": true, "parametric": true, "cartesian": true, "polar": true, "roulette": true, "lissajous": true, "fourier": true}

// decodeStudies reads each study as the notebook's compute does, refusing
// a format a relief does not admit by its path, and studies whose work,
// summed, exceeds an engraving's (engine.Work, engine.MaxFamilyWork), as the
// notebook admits an engraving's members together.
func decodeStudies(raws []json.RawMessage) ([]engine.Request, error) {
	out := make([]engine.Request, len(raws))
	work := 0.0
	for i, r := range raws {
		if err := json.Unmarshal(r, &out[i]); err != nil {
			return nil, &FieldError{fmt.Sprintf("source.studies.%d", i), "The study cannot be read: " + err.Error()}
		}
		if !planarFormats[out[i].Curve.Format] {
			return nil, &FieldError{fmt.Sprintf("source.studies.%d.curve.format", i),
				"A relief draws curves with a parameter: parametric, Cartesian, polar, roulette, Lissajous or Fourier. An iterated map's visits stand instead, by how many there are. An implicit curve is a field, whose levels stand, a pursuit climbs in its own time, and a vector field is a flow, whose lines stand by their time or speed."}
		}
		work += engine.Work(out[i])
	}
	if work > engine.MaxFamilyWork {
		return nil, &FieldError{"source.studies", "These members' work, together, exceeds an engraving's limit. Reduce members or samples in the engraving."}
	}
	return out, nil
}

// recorded are the studies as the settings keep them.
func recorded(studies []engine.Request) ([]json.RawMessage, error) {
	out := make([]json.RawMessage, len(studies))
	for i, st := range studies {
		b, err := json.Marshal(st)
		if err != nil {
			return nil, err
		}
		out[i] = b
	}
	return out, nil
}

// refinedBound is how far a refined path's chords may lie from its curve,
// in source units, and whether refinement left some of it unresolved, so
// that the bound does not hold everywhere.
func refinedBound(p *engine.RefinedPath) (float64, bool) {
	if p == nil {
		return math.Inf(1), true
	}
	t := p.Tolerance
	if p.View > 0 && p.View < t {
		t = p.View
	}
	return t, p.Unresolved > 0 || p.Exhausted || p.Stopped
}

// studyPaths evaluates one study with the notebook's own engine, refined
// between samples (focused on view), and returns its admitted paths in source
// units, the virtual points left out, and the uniform samples that frame it.
// Without a view it is wanted for those samples alone, and nothing is refined.
func studyPaths(q engine.Request, member int, roles map[string]bool, lines bool, view *engine.View) (paths []planarPath, virtual int, framing [][]complex128, err error) {
	q.Adaptive = view != nil
	q.AdaptiveFrame = false
	q.View = view
	q.Diagnostics, q.Probe, q.Topology = false, nil, false
	res, err := engine.Compute(q)
	if err != nil {
		return nil, 0, nil, err
	}
	a := res.Adaptive
	if a == nil {
		a = &engine.AdaptiveResult{}
	}
	add := func(role, prefix string, uniform []*engine.Vec, uniformVirtual []bool, refined *engine.RefinedPath) {
		pts, virt := uniform, uniformVirtual
		if refined != nil {
			pts, virt = refined.Points, refined.Virtual
		}
		e, unresolved := refinedBound(refined)
		var line []complex128
		k := 0
		flush := func() {
			if len(line) >= 2 {
				paths = append(paths, planarPath{id: fmt.Sprintf("%s/%d", prefix, k), role: role, member: member,
					points: line, err: e, unresolved: unresolved, stopped: refined != nil && refined.Stopped})
				k++
			}
			line = nil
		}
		for i, p := range pts {
			if p == nil {
				flush()
				continue
			}
			if virt != nil && i < len(virt) && virt[i] {
				virtual++
				flush()
				continue
			}
			z := complex(p.X, p.Y)
			if len(line) > 0 && line[len(line)-1] == z {
				continue
			}
			line = append(line, z)
		}
		flush()
	}
	// The disk frames the study's whole drawing, its curve and its
	// construction, whichever are printed.
	frame := func(uniform []*engine.Vec, uniformVirtual []bool) {
		if view != nil {
			return // the disk is settled
		}
		var u []complex128
		for i, p := range uniform {
			if p != nil && !(uniformVirtual != nil && i < len(uniformVirtual) && uniformVirtual[i]) {
				u = append(u, complex(p.X, p.Y))
			}
		}
		framing = append(framing, u)
	}
	frame(res.Base, nil)
	frame(res.Derived, res.Virtual)
	for _, f := range res.Family {
		frame(f.Points, nil)
	}
	if roles[RoleCurve] {
		add(RoleCurve, fmt.Sprintf("m%d/curve", member), res.Base, nil, a.Base)
	}
	if roles[RoleConstruction] {
		add(RoleConstruction, fmt.Sprintf("m%d/construction", member), res.Derived, res.Virtual, a.Derived)
		if climbs(q.Kind) {
			// Every normal's target lies on it, and every ray's real contact.
			for i := range paths {
				if paths[i].role == RoleConstruction {
					paths[i].climb = [2]float64{1, 1}
				}
			}
		}
		for j, f := range res.Family {
			var r *engine.RefinedPath
			if j < len(a.Family) {
				r = a.Family[j]
			}
			add(RoleConstruction, fmt.Sprintf("m%d/family/%d", member, j), f.Points, nil, r)
		}
	}
	if lines && roles[RoleConstructionLines] {
		paths = append(paths, constructionLines(q, res, member)...)
	}
	return paths, virtual, framing, nil
}

// optical says whether a construction's lines are light.
func optical(kind string) bool { return kind == "catacaustic" || kind == "diacaustic" }

// climbs says whether a construction's lines rise in a climbing relief: an
// evolute's normals to their centers of curvature, and a caustic's rays to
// their real contacts.
func climbs(kind string) bool { return kind == "evolute" || optical(kind) }

// constructionLines are a study's construction lines as exact segments
// and circles, in its units: each ray from the curve to its target (a
// center of curvature, a caustic point, an image, a foot), to a chord's
// far end, or, with neither, along its line past the drawing; a pole's
// line to each foot; a source's incident light; and the generating
// circles. A virtual target, behind its ray, is not a target: the ray
// runs forward, as does one that meets its neighbors too far off to place.
// Lines without an end are clipped at the disk.
func constructionLines(q engine.Request, res engine.Result, member int) []planarPath {
	var out []planarPath
	z := func(v engine.Vec) complex128 { return complex(v.X, v.Y) }
	finite := func(v complex128) bool { return math.Abs(real(v)) < 1e9 && math.Abs(imag(v)) < 1e9 }
	// Past the drawing: far beyond every sample.
	reach := 1.0
	for _, p := range res.Base {
		if p != nil && finite(z(*p)) {
			reach = math.Max(reach, cmplx.Abs(z(*p)))
		}
	}
	reach *= 64
	// add returns the line drawn, or a spare for one that has no length.
	add := func(kind string, k int, a, b complex128) *planarPath {
		if !finite(a) || !finite(b) || a == b {
			return &planarPath{}
		}
		out = append(out, planarPath{id: fmt.Sprintf("m%d/%s/%d", member, kind, k), role: RoleConstructionLines,
			member: member, points: []complex128{a, b}})
		return &out[len(out)-1]
	}
	pole := q.Kind == "pedal" || q.Kind == "contrapedal" || q.Kind == "orthotomic"
	optical := optical(q.Kind)
	line := func(o, d complex128) (complex128, complex128) {
		if n := cmplx.Abs(d); n > 0 {
			d /= complex(n, 0)
		}
		return o - d*complex(reach, 0), o + d*complex(reach, 0)
	}
	for k, r := range res.Rays {
		o, d := z(r.Origin), z(r.Direction)
		switch {
		case r.End != nil:
			add("lines", k, o, z(*r.End))
		case r.Target != nil && !r.Virtual && (!optical || finite(z(*r.Target))):
			t := z(*r.Target)
			if q.Kind == "orthotomic" {
				t = (z(q.Pole) + t) / 2
			}
			l := add("lines", k, o, t)
			l.contact = r.Contact
			if climbs(q.Kind) {
				l.climb = [2]float64{0, 1}
			}
			if pole {
				add("pole", k, z(q.Pole), t)
			}
		case optical:
			if n := cmplx.Abs(d); n > 0 {
				l := add("lines", k, o, o+d/complex(n, 0)*complex(reach, 0))
				l.contact = r.Contact
				switch r.Contact {
				case engine.ContactVirtual:
					l.behind = cmplx.Abs(z(*r.Target) - o)
				case engine.ContactReal:
					l.contact = engine.ContactParallel
				}
			}
		default:
			a, b := line(o, d)
			add("lines", k, a, b)
		}
		if optical {
			if q.Source.Kind == "point" {
				src := q.Source.Position
				if res.SourcePosition != nil {
					src = *res.SourcePosition
				}
				add("incident", k, z(src), o)
			} else if i := z(r.Incident); cmplx.Abs(i) > 0 {
				add("incident", k, o-i/complex(cmplx.Abs(i), 0)*complex(reach, 0), o)
			}
		}
	}
	for k, c := range res.Circles {
		if c.Radius > 0 && c.Radius < 1e6 && finite(z(c.Center)) {
			out = append(out, planarPath{id: fmt.Sprintf("m%d/circle/%d", member, k), role: RoleConstructionLines,
				member: member, circle: true, center: z(c.Center), radius: c.Radius})
		}
	}
	return out
}

// gardenPaths are a garden's circles, exactly, by identity.
func gardenPaths(g engine.GardenResult) []planarPath {
	out := make([]planarPath, len(g.X))
	for i := range g.X {
		var id string
		if len(g.Exact) == 6*len(g.X) {
			e := g.Exact[6*i : 6*i+6]
			id = fmt.Sprintf("circle/%d,%d,%d", int64(e[0]), int64(e[2]), int64(e[4]))
			if e[1] != 0 || e[3] != 0 || e[5] != 0 {
				id += fmt.Sprintf(";%d,%d,%d", int64(e[1]), int64(e[3]), int64(e[5]))
			}
		} else {
			id = fmt.Sprintf("circle/%d,%d,%d", int64(g.Curvature[i]), int64(g.WeightedX[i]), int64(g.WeightedY[i]))
		}
		out[i] = planarPath{id: id, role: RoleCircles, circle: true, center: complex(g.X[i], g.Y[i]), radius: g.Radius[i], index: i}
		if len(g.Image) > 0 {
			// Under an inversion, its image, by the same identity.
			b := g.Image[4*i]
			out[i].center, out[i].radius = complex(g.Image[4*i+1]/b, g.Image[4*i+2]/b), 1/math.Abs(b)
		}
	}
	return out
}

// fenced are the points that frame a path, as the notebook frames a
// family (web/Plot.tsx, framingPoints): those within three interquartile
// ranges beyond the quartiles on each axis, an axis that hardly spreads
// fenced a fifth of the path's size apart. Fewer than eight are all kept.
func fenced(points []complex128) []complex128 {
	var finite []complex128
	for _, p := range points {
		if math.Abs(real(p)) < 1e10 && math.Abs(imag(p)) < 1e10 {
			finite = append(finite, p)
		}
	}
	if len(finite) < 8 {
		return finite
	}
	xs, ys := make([]float64, len(finite)), make([]float64, len(finite))
	for i, p := range finite {
		xs[i], ys[i] = real(p), imag(p)
	}
	slices.Sort(xs)
	slices.Sort(ys)
	quartile := func(v []float64, q float64) float64 { return v[int(math.Floor(float64(len(v)-1)*q))] }
	spread := func(full bool) float64 {
		out := 0.0
		for _, v := range [][]float64{xs, ys} {
			if full {
				out = math.Max(out, v[len(v)-1]-v[0])
			} else {
				out = math.Max(out, quartile(v, 0.75)-quartile(v, 0.25))
			}
		}
		return out
	}
	s := spread(false)
	if s == 0 {
		s = spread(true)
	}
	magnitude := 0.0
	for _, v := range [][]float64{xs, ys} {
		magnitude = math.Max(magnitude, math.Max(math.Abs(quartile(v, 0.25)), math.Abs(quartile(v, 0.75))))
	}
	if s <= 0x1p-40*magnitude {
		s = magnitude
	}
	unit := 1.0
	if s > 0 {
		unit = math.Exp2(math.Floor(math.Log2(s)))
		if unit > s {
			unit /= 2
		} else if 2*unit <= s {
			unit *= 2
		}
	}
	least := 0.2 * unit
	fence := func(v []float64) (float64, float64) {
		q1, q3 := quartile(v, 0.25), quartile(v, 0.75)
		d := math.Max(q3-q1, least)
		return q1 - 3*d, q3 + 3*d
	}
	x0, x1 := fence(xs)
	y0, y1 := fence(ys)
	var out []complex128
	for _, p := range finite {
		if real(p) >= x0 && real(p) <= x1 && imag(p) >= y0 && imag(p) <= y1 {
			out = append(out, p)
		}
	}
	return out
}

// diskShift is how far the disk about a drawing's box may lie off the smallest
// one's center, as a share of its radius, and stand: samples that just miss a
// curve's extremes move the two apart by less.
const diskShift = 0.01

// autoDisk is the disk that frames the fenced points: about their box, reaching
// the farthest of them, or, where that would set the drawing off to one side,
// as it does a figure of threefold symmetry, the smallest that holds them all
// (#775).
func autoDisk(framing [][]complex128) (PlanarDisk, bool) {
	kept := make([][]complex128, 0, len(framing))
	x0, y0, x1, y1 := math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
	for _, f := range framing {
		f = fenced(f)
		kept = append(kept, f)
		for _, p := range f {
			x0, x1 = math.Min(x0, real(p)), math.Max(x1, real(p))
			y0, y1 = math.Min(y0, imag(p)), math.Max(y1, imag(p))
		}
	}
	if x1 < x0 {
		return PlanarDisk{}, false
	}
	c := complex((x0+x1)/2, (y0+y1)/2)
	r := 0.0
	for _, f := range kept {
		for _, p := range f {
			r = math.Max(r, cmplx.Abs(p-c))
		}
	}
	if d, s := smallestDisk(kept); cmplx.Abs(d-c) > diskShift*s {
		c, r = d, s
	}
	return PlanarDisk{X: real(c), Y: imag(c), Radius: r}, r > 0
}

// smallestDisk is the smallest disk that holds every point. It keeps the two
// or three points that hold the disk, and while one lies outside takes the
// farthest and finds the disk of those few again. Each is larger than the
// last, so it ends; diskRounds stops a tie that rounding keeps alive, with a
// disk that still holds every point.
func smallestDisk(groups [][]complex128) (c complex128, r float64) {
	const diskRounds = 200
	farthest := func() (complex128, float64) {
		var at complex128
		far := -1.0
		for _, g := range groups {
			for _, p := range g {
				if d := cmplx.Abs(p - c); d > far {
					far, at = d, p
				}
			}
		}
		return at, far
	}
	for _, g := range groups {
		if len(g) > 0 {
			c = g[0]
			break
		}
	}
	held := []complex128{c}
	for range diskRounds {
		p, far := farthest()
		if far <= r*(1+1e-12) {
			return c, math.Max(r, far)
		}
		held = append(held, p)
		c, r, held = diskOfFew(held)
	}
	_, far := farthest()
	return c, math.Max(r, far)
}

// diskOfFew is the smallest disk that holds at most four points, and those of
// them it rests on.
func diskOfFew(p []complex128) (complex128, float64, []complex128) {
	best, at, held := math.Inf(1), p[0], p[:1]
	try := func(c complex128, on ...complex128) {
		r := 0.0
		for _, q := range on {
			r = math.Max(r, cmplx.Abs(q-c))
		}
		for _, q := range p {
			if cmplx.Abs(q-c) > r*(1+1e-12) {
				return
			}
		}
		if r < best {
			best, at, held = r, c, on
		}
	}
	for i := range p {
		for j := range i {
			try((p[i]+p[j])/2, p[i], p[j])
			for k := range j {
				u, v := p[j]-p[i], p[k]-p[i]
				if w := 2 * cross(u, v); w != 0 {
					uu, vv := dot(u, u), dot(v, v)
					try(p[i]+complex((uu*imag(v)-vv*imag(u))/w, (vv*real(u)-uu*real(v))/w), p[i], p[j], p[k])
				}
			}
		}
	}
	if math.IsInf(best, 1) {
		// Points on one line but for rounding: the disk of the two farthest.
		best = 0
		for i := range p {
			for j := range i {
				if d := cmplx.Abs(p[i]-p[j]) / 2; d >= best {
					best, at, held = d, (p[i]+p[j])/2, []complex128{p[i], p[j]}
				}
			}
		}
	}
	return at, best, held
}

// simplifyLine keeps a polyline's ends and the fewest points, by
// Douglas–Peucker, that leave every dropped point within eps of the
// chord replacing it; it returns the kept points and the largest such
// distance.
//
// A closed polyline, its first point repeated last, is never erased
// (#563). When every point lies within eps of the first, or of one chord
// from it, plain Douglas–Peucker would leave the loop as a point or a
// doubled segment, and a small piece would vanish. It keeps at least three
// of its points instead, the farthest from the first and then the farthest
// from that chord, so it stays a loop. Keeping more points only brings the
// kept polyline nearer.
func simplifyLine(p []complex128, eps float64) ([]complex128, float64) {
	n := len(p)
	if n <= 2 {
		return append([]complex128(nil), p...), 0
	}
	keep := make([]bool, n)
	keep[0], keep[n-1] = true, true
	worst := 0.0
	type span struct{ a, b int }
	stack := []span{{0, n - 1}}
	for len(stack) > 0 {
		s := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		far, at := -1.0, -1
		for i := s.a + 1; i < s.b; i++ {
			if d := segmentDistance(p[i], p[s.a], p[s.b]); d > far {
				far, at = d, i
			}
		}
		if at < 0 {
			continue
		}
		if far > eps {
			keep[at] = true
			stack = append(stack, span{s.a, at}, span{at, s.b})
		} else {
			worst = math.Max(worst, far)
		}
	}
	kept := 0
	for _, k := range keep {
		if k {
			kept++
		}
	}
	if kept < 4 && n >= 4 && p[0] == p[n-1] {
		// A closed loop left with fewer than three corners.
		a, far := 0, 0.0
		for i := 1; i < n-1; i++ {
			if d := cmplx.Abs(p[i] - p[0]); d > far {
				a, far = i, d
			}
		}
		b, off := 0, 0.0
		for i := 1; i < n-1; i++ {
			if d := segmentDistance(p[i], p[0], p[a]); i != a && d > off {
				b, off = i, d
			}
		}
		if a > 0 && b > 0 {
			keep[a], keep[b] = true, true
			worst = 0
			last := 0
			for j := 1; j < n; j++ {
				if !keep[j] {
					continue
				}
				for i := last + 1; i < j; i++ {
					worst = math.Max(worst, segmentDistance(p[i], p[last], p[j]))
				}
				last = j
			}
		}
	}
	var out []complex128
	for i, k := range keep {
		if k {
			out = append(out, p[i])
		}
	}
	return out, worst
}

// clipLine splits a polyline into its pieces inside the circle |x| ≤ rho,
// cutting each crossing segment exactly at the circle, and says whether
// anything was cut.
func clipLine(p []complex128, rho float64) (out [][]complex128, cut bool) {
	var cur []complex128
	inside := func(z complex128) bool { return cmplx.Abs(z) <= rho }
	// crossings are the parameters in (0, 1) where a + t(b − a) meets
	// the circle, in order.
	crossings := func(a, b complex128) []float64 {
		d := b - a
		A := real(d)*real(d) + imag(d)*imag(d)
		B := 2 * dot(a, d)
		C := real(a)*real(a) + imag(a)*imag(a) - rho*rho
		disc := B*B - 4*A*C
		if A == 0 || disc < 0 {
			return nil
		}
		s := math.Sqrt(disc)
		var ts []float64
		for _, t := range []float64{(-B - s) / (2 * A), (-B + s) / (2 * A)} {
			if t > 0 && t < 1 {
				ts = append(ts, t)
			}
		}
		return ts
	}
	at := func(a, b complex128, t float64) complex128 { return a + complex(t, 0)*(b-a) }
	if len(p) > 0 && inside(p[0]) {
		cur = append(cur, p[0])
	} else {
		cut = true
	}
	for i := 1; i < len(p); i++ {
		a, b := p[i-1], p[i]
		ts := crossings(a, b)
		for _, t := range ts {
			z := at(a, b, t)
			if len(cur) > 0 {
				cur = append(cur, z)
				if len(cur) >= 2 {
					out = append(out, cur)
				}
				cur = nil
			} else {
				cur = []complex128{z}
			}
			cut = true
		}
		if inside(b) {
			if len(cur) == 0 {
				// A segment ending inside without a crossing begins inside.
				cur = []complex128{a}
			}
			if cur[len(cur)-1] != b {
				cur = append(cur, b)
			}
		} else {
			cut = true
			if len(cur) >= 2 {
				out = append(out, cur)
			}
			cur = nil
		}
	}
	if len(cur) >= 2 {
		out = append(out, cur)
	}
	return out, cut
}

// unionFind joins items.
type unionFind []int32

func newUnionFind(n int) unionFind {
	u := make(unionFind, n)
	for i := range u {
		u[i] = int32(i)
	}
	return u
}

func (u unionFind) find(x int32) int32 {
	for u[x] != x {
		u[x] = u[u[x]]
		x = u[x]
	}
	return x
}

func (u unionFind) union(a, b int32) { u[u.find(a)] = u.find(b) }

// planarItem is a centerline for incidence: a segment, or a whole circle
// with the clip radius its contacts must fall within.
type planarItem struct {
	a, b   complex128
	circle bool
	r      float64
	piece  int32
}

// incident joins the pieces whose centerlines meet: segments within the
// incidence distance of each other, a segment meeting a circle, or two
// circles crossing or touching inside the clip. A bucket grid finds the
// candidate pairs; pairTests bounds the work.
func incident(items []planarItem, pieces int, clip float64, pairTests int) (unionFind, error) {
	u := newUnionFind(pieces)
	if len(items) == 0 {
		return u, nil
	}
	box := func(it planarItem) (complex128, complex128) {
		if it.circle {
			r := complex(it.r+incidence, it.r+incidence)
			return it.a - r, it.a + r
		}
		lo := complex(math.Min(real(it.a), real(it.b))-incidence, math.Min(imag(it.a), imag(it.b))-incidence)
		hi := complex(math.Max(real(it.a), real(it.b))+incidence, math.Max(imag(it.a), imag(it.b))+incidence)
		return lo, hi
	}
	lo, hi := complex(math.Inf(1), math.Inf(1)), complex(math.Inf(-1), math.Inf(-1))
	sizes := make([]float64, 0, len(items))
	for _, it := range items {
		a, b := box(it)
		lo = complex(math.Min(real(lo), real(a)), math.Min(imag(lo), imag(a)))
		hi = complex(math.Max(real(hi), real(b)), math.Max(imag(hi), imag(b)))
		sizes = append(sizes, math.Max(real(b-a), imag(b-a)))
	}
	slices.Sort(sizes)
	extent := math.Max(real(hi-lo), imag(hi-lo))
	// Buckets twice the median item, and at most 256 a side, or √n a side
	// for more than 65,536 items: a fixed grid crowds a fine generation's
	// million segments some fifty to a bucket, past PairTests at any size
	// (#563). Bucketing changes only the work, never which items meet.
	cell := math.Max(2*sizes[len(sizes)/2], extent/math.Max(256, math.Sqrt(float64(len(items)))))
	nx := int(real(hi-lo)/cell) + 1
	ny := int(imag(hi-lo)/cell) + 1
	buckets := map[int][]int32{}
	for i, it := range items {
		a, b := box(it)
		i0, j0 := int(real(a-lo)/cell), int(imag(a-lo)/cell)
		i1, j1 := min(int(real(b-lo)/cell), nx-1), min(int(imag(b-lo)/cell), ny-1)
		for j := j0; j <= j1; j++ {
			for k := i0; k <= i1; k++ {
				buckets[j*nx+k] = append(buckets[j*nx+k], int32(i))
			}
		}
	}
	keys := make([]int, 0, len(buckets))
	for k := range buckets {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	tests := 0
	for _, k := range keys {
		b := buckets[k]
		for x := 0; x < len(b); x++ {
			for y := x + 1; y < len(b); y++ {
				p, q := items[b[x]], items[b[y]]
				if u.find(p.piece) == u.find(q.piece) {
					continue
				}
				tests++
				if tests > pairTests {
					return nil, limitError{"number of incidence tests"}
				}
				if meets(p, q, clip) {
					u.union(p.piece, q.piece)
				}
			}
		}
	}
	return u, nil
}

// meets reports whether two centerlines come within the incidence
// distance of each other, inside the clip for circles.
func meets(p, q planarItem, clip float64) bool {
	switch {
	case !p.circle && !q.circle:
		if linesCross(p.a, p.b, q.a, q.b) {
			return true
		}
		d := math.Min(math.Min(segmentDistance(p.a, q.a, q.b), segmentDistance(p.b, q.a, q.b)),
			math.Min(segmentDistance(q.a, p.a, p.b), segmentDistance(q.b, p.a, p.b)))
		return d <= incidence
	case p.circle && q.circle:
		d := cmplx.Abs(q.a - p.a)
		if d == 0 {
			return math.Abs(p.r-q.r) <= incidence
		}
		if d > p.r+q.r+incidence || d < math.Abs(p.r-q.r)-incidence {
			return false
		}
		// A contact or crossing counts where it lies inside the clip.
		u := (q.a - p.a) / complex(d, 0)
		x := (d*d + p.r*p.r - q.r*q.r) / (2 * d)
		h := math.Sqrt(math.Max(0, p.r*p.r-x*x))
		for _, s := range []float64{1, -1} {
			z := p.a + u*complex(x, s*h)
			if clip == 0 || cmplx.Abs(z) <= clip+incidence {
				return true
			}
		}
		return false
	default:
		if p.circle {
			p, q = q, p
		}
		// Segment p against circle q.
		near := segmentDistance(q.a, p.a, p.b)
		far := math.Max(cmplx.Abs(p.a-q.a), cmplx.Abs(p.b-q.a))
		return near <= q.r+incidence && far >= q.r-incidence
	}
}

// linesCross reports whether two segments properly cross.
func linesCross(a, b, c, d complex128) bool {
	d1, d2 := cross(b-a, c-a), cross(b-a, d-a)
	d3, d4 := cross(d-c, a-c), cross(d-c, b-c)
	return (d1 > 0) != (d2 > 0) && d1 != 0 && d2 != 0 && (d3 > 0) != (d4 > 0) && d3 != 0 && d4 != 0
}

// BuildPlanarSolid prepares a round relief from planar linework: it
// evaluates the source with its own engine, places the chosen lines on
// the plaque within the approximation budget, builds the solid, checks it
// as a mesh and against the profile, and writes the 3MF package.
func BuildPlanarSolid(q PlanarSolidRequest, lim Limits) (*PlanarSolid, error) {
	return BuildPlanarSolidTelling(q, lim, nil)
}

// BuildPlanarSolidTelling is BuildPlanarSolid, telling what a relief that takes a
// while is about to do.
func BuildPlanarSolidTelling(q PlanarSolidRequest, lim Limits, tell func(Stage)) (*PlanarSolid, error) {
	if q.Density != nil {
		return buildDensity(q, lim)
	}
	if q.Visits != nil || q.Source.Kind == PlanarAttractor {
		return buildVisits(q, lim, tell)
	}
	if q.Basins != nil || q.Source.Kind == PlanarNewton {
		return buildBasins(q, lim, tell)
	}
	if q.Light != nil || q.Source.Kind == PlanarReceiver {
		return buildLight(q, lim, tell)
	}
	return buildPlanarSolid(q, lim, planarOptions{tell: tell})
}

// planarOptions are what a consumer building through the polyline source
// supplies of its own: the automatic disk's center, when the source has
// one (a recursive figure's seed), and the package's settings and source
// record, made from the request as Go resolved it, when the consumer
// records its own request rather than the polylines (#563).
type planarOptions struct {
	center *complex128
	// tell, when set, hears what a relief that takes a while does next.
	tell   func(Stage)
	record func(resolved PlanarSolidRequest) (settings, source []byte, err error)
	// tiers, when set, steps the plan (#745): each source path's tier,
	// with tier t's top at heights[t], ascending from the design's plan
	// height. The frame stands at tier 0.
	tiers   []int
	heights []float64
	// terrace, when set, is a contour's levels (#747): once the disk is
	// known it reports whether they bound regions there, and when it
	// fills, the plan is its bands, at heights[band − 1].
	terrace *terraceSource
	// parts, with a stepped plan, are the runs of tiers to keep as slabs as
	// well (#750).
	parts []stepRun
}

// fillRefusal turns a face that could not be filled with triangles into a
// refusal of the grid step, which says where the face is: another step
// moves the corners there. Any other error is returned as it is.
func fillRefusal(err error, grid float64) error {
	var st *StalledError
	if !errors.As(err, &st) {
		return err
	}
	return &FieldError{"grid", fmt.Sprintf("At a %s mm grid step, a face %s could not be filled. Choose a slightly different grid step.",
		strconv.FormatFloat(grid, 'f', -1, 64), fromCenter(st.At))}
}

// fromCenter says where a point of the plaque lies.
func fromCenter(x complex128) string {
	side := func(v float64, above, below string) string {
		if v < 0 {
			above = below
		}
		return strconv.FormatFloat(math.Abs(v), 'f', 1, 64) + " mm " + above
	}
	return side(real(x), "right", "left") + " and " + side(imag(x), "up", "down") + " from the center"
}

func buildPlanarSolid(q PlanarSolidRequest, lim Limits, opt planarOptions) (*PlanarSolid, error) {
	if err := q.validate(); err != nil {
		return nil, err
	}
	clock := time.Now()
	millis := map[string]float64{}
	lap := func(name string) {
		now := time.Now()
		millis[name] += float64(now.Sub(clock).Microseconds()) / 1000
		clock = now
	}
	q.Version = SettingsVersion
	kind := q.Source.Kind
	// A seat grows the floor to its backing; the settings keep the floor
	// asked for.
	flat := q.Design.Floor
	q.Design.Floor = seatFloor(q.Mount, flat)
	if q.Grid == 0 {
		h := 0.2
		for n := int(math.Ceil(q.Diameter/h)) + 5; n*n > lim.Nodes; n = int(math.Ceil(q.Diameter/h)) + 5 {
			h *= 1.05
		}
		s0 := math.Round(h*1000) / 1000
		if n := int(math.Ceil(q.Diameter/s0)) + 5; n*n > lim.Nodes {
			s0 += 0.001
		}
		q.Grid = s0
	}
	if q.Tolerance == 0 {
		q.Tolerance = DefaultTolerance
	}
	if q.Border == 0 {
		q.Border = math.Max(q.Profile.Wall, q.Design.Line)
	}
	if kind != PlanarGarden && q.Rim == "" {
		q.Rim = RimFrame
	}
	if q.Roles == nil {
		switch kind {
		case PlanarCurve, PlanarEngraving:
			q.Roles = []string{RoleCurve, RoleConstruction}
		case PlanarGarden:
			q.Roles = []string{RoleCircles}
		case PlanarLoop:
			q.Roles = []string{RoleOutlines}
		case PlanarField:
			q.Roles = []string{RoleLevels}
		case PlanarPursuit:
			q.Roles = []string{RoleArms}
		case PlanarFlow:
			q.Roles = []string{RoleStreamlines}
		case PlanarLoom:
			q.Roles = []string{RoleThreads}
		default:
			q.Roles = []string{RoleLines}
		}
	}
	roles := map[string]bool{}
	for _, r := range q.Roles {
		roles[r] = true
	}

	R := q.Diameter / 2
	w, half := q.Design.Line, q.Design.Line/2
	h := q.Grid
	need := q.Design.CellNeed(q.Profile)
	wallNeed, gapNeed := WallNeed(q.Profile), GapNeed(q.Profile)
	s := &PlanarSolid{Radius: R, Levels: q.Design.Levels(), Grid: q.Grid, Tolerance: q.Tolerance}
	s.Source.Kind = kind

	// The plaque: where the lines are clipped (rho, mm), and the frame.
	frame := 0.0
	rho := R - q.Border
	if q.Rim == RimFrame {
		frame = w
		if q.Design.Treatment == Recessed {
			frame = math.Max(w, wallNeed+h)
		}
		rho = R - frame
	}
	// margin keeps an automatic disk's farthest line clear of the frame,
	// or inside the open rim.
	margin := half
	if q.Rim == RimFrame {
		margin += need + 2*h
	}

	// The source's paths, in source units.
	var paths []planarPath
	var studies []engine.Request
	var framing [][]complex128
	memberErr := map[int]string{}
	// A climb in order's places, by member, and the lines all of them share.
	var places []float64
	var shared map[string]int
	// Curves that rise with their curvature, the one that stands at full
	// height and the even one.
	var turns []*turnLine
	var full, even float64
	// A garden's packing, and the circle in it that holds the rest.
	var garden engine.GardenResult
	rim := 0
	// A loop's history, or a field's levels.
	var set standing
	// A pursuit's arms.
	var chase *pursued
	// A vector field's lines.
	var stream *flowed
	// A loom's panel.
	var hung *hanging
	switch kind {
	case PlanarCurve, PlanarEngraving:
		var err error
		if studies, err = decodeStudies(q.Source.Studies); err != nil {
			return nil, err
		}
		drawsLines := func(i int) bool {
			return q.Source.Lines == nil || slices.Contains(q.Source.Lines, i)
		}
		// The disk, when automatic, from the uniform samples; then each
		// study refined to the tolerance, focused on the disk.
		disk := q.Disk
		points := 0
		evaluate := func(view func(engine.Request) *engine.View) error {
			paths, framing, points, s.Source.Virtual = nil, nil, 0, 0
			for i, st := range studies {
				ps, virt, fr, err := studyPaths(st, i, roles, drawsLines(i), view(st))
				if err != nil {
					if kind == PlanarCurve {
						var fe *engine.FieldError
						if errors.As(err, &fe) {
							return &FieldError{"source.studies.0." + fe.Field, "The study: " + fe.Message}
						}
						return &FieldError{"source.studies.0", "The study: " + err.Error()}
					}
					memberErr[i] = err.Error()
					continue
				}
				for _, p := range ps {
					points += len(p.points)
				}
				if points > MaxPlanarPoints {
					return limitError{"number of source points"}
				}
				paths = append(paths, ps...)
				framing = append(framing, fr...)
				s.Source.Virtual += virt
			}
			return nil
		}
		if q.Climb != nil && q.Climb.Turns != "" {
			if turns, full, even, err = s.prepareTurns(&q, studies, rho, margin, memberErr); err != nil {
				return nil, err
			}
			paths = turnPaths(turns, s.Scale)
			for _, p := range paths {
				s.Source.Points += len(p.points)
			}
			s.Source.Members = len(studies)
			if q.Source.Studies, err = recorded(studies); err != nil {
				return nil, err
			}
			break
		}
		if q.Climb != nil && q.Climb.Order == "" {
			for i, st := range studies {
				if !climbs(st.Kind) {
					return nil, &FieldError{fmt.Sprintf("source.studies.%d.kind", i), "Only an evolute's normals and a caustic's rays climb, each to where its neighbors meet it."}
				}
			}
		}
		if disk == nil {
			// The plain samples frame the disk, as the notebook frames it.
			if err := evaluate(func(engine.Request) *engine.View { return nil }); err != nil {
				return nil, err
			}
			d, ok := autoDisk(framing)
			if !ok {
				return nil, &FieldError{"source.studies", "The chosen lines draw nothing finite to make a relief of."}
			}
			scale := (rho - margin) / d.Radius
			d.Radius = rho / scale
			disk = &d
			s.Automatic = true
		}
		s.Disk = *disk
		s.Scale = rho / disk.Radius
		// Refinement within T/2 wherever the disk is: refine.Epsilon of
		// the view's radius.
		r := q.Tolerance / 2 / s.Scale / refine.Epsilon
		view := &engine.View{X0: disk.X - disk.Radius, Y0: disk.Y - disk.Radius, X1: disk.X + disk.Radius, Y1: disk.Y + disk.Radius, Radius: r}
		clear(memberErr)
		if err := evaluate(func(engine.Request) *engine.View { return view }); err != nil {
			return nil, err
		}
		if q.Climb != nil && q.Climb.Order != "" {
			var err error
			places = orderPlaces(q.Source.Values, q.Climb.Order)
			if shared, err = orderPaths(paths, places, q.Tolerance/2/s.Scale); err != nil {
				return nil, err
			}
		} else if q.Climb != nil && (roles[RoleConstruction] || roles[RoleConstructionLines]) {
			if err := risesNowhere(studies, paths); err != nil {
				return nil, err
			}
		}
		s.Source.Members = len(studies)
		s.Source.Points = points
		// The settings record each study as Go read it.
		if q.Source.Studies, err = recorded(studies); err != nil {
			return nil, err
		}
	case PlanarGarden:
		var gq engine.GardenRequest
		if err := json.Unmarshal(q.Source.Garden, &gq); err != nil {
			return nil, &FieldError{"source.garden", "The garden cannot be read: " + err.Error()}
		}
		gq.Window, gq.Keep, gq.Glide = nil, nil, nil
		var res engine.GardenResult
		var err error
		if gq.Inversion != nil {
			res, rim, err = engine.ComputeEnclosedGarden(gq)
		} else {
			res, err = engine.ComputeGarden(gq)
		}
		if err != nil {
			var fe *engine.FieldError
			if errors.As(err, &fe) {
				return nil, &FieldError{"source.garden." + fe.Field, "The garden: " + fe.Message}
			}
			return nil, &FieldError{"source.garden", "The garden: " + err.Error()}
		}
		garden = res
		b, err := json.Marshal(gq)
		if err != nil {
			return nil, err
		}
		q.Source.Garden = b
		paths = gardenPaths(res)
		s.Disk = PlanarDisk{Radius: 1}
		if gq.Inversion != nil {
			held := paths[rim]
			s.Disk = PlanarDisk{X: real(held.center), Y: imag(held.center), Radius: held.radius}
		}
		// The circle that holds the rest has its band end a border inside the
		// plaque.
		rho = 0
		s.Scale = (R - q.Border - half) / s.Disk.Radius
		s.Source.Points = len(paths)
	case PlanarLoop:
		past, err := newHistory(&q, s.Levels.Rest, rho, margin, opt.tell)
		if err != nil {
			return nil, err
		}
		set, paths, places = past, past.paths(), past.places
		for _, p := range paths {
			s.Source.Points += len(p.points) - 1
		}
		s.Scale, s.Automatic = past.scale, true
		s.Disk = PlanarDisk{X: real(past.center), Y: imag(past.center), Radius: rho / past.scale}
	case PlanarField:
		im, err := newImplicit(&q, s.Levels.Rest, rho, margin, q.Tolerance)
		if err != nil {
			return nil, err
		}
		set, paths, places = im, im.paths(), im.places
		for _, p := range paths {
			s.Source.Points += len(p.points)
		}
		s.Scale, s.Automatic, s.Disk = im.scale, im.auto, im.disk
	case PlanarPursuit:
		st, err := chaseStudy(q.Source.Studies)
		if err != nil {
			return nil, err
		}
		if chase, err = newPursued(&q, st, rho, margin); err != nil {
			return nil, err
		}
		paths = chase.paths()
		for _, p := range paths {
			s.Source.Points += len(p.points)
		}
		s.Source.Members = len(paths)
		s.Scale, s.Automatic = chase.scale, q.Disk == nil
		s.Disk = PlanarDisk{X: real(chase.center), Y: imag(chase.center), Radius: rho / chase.scale}
		if q.Source.Studies, err = recorded([]engine.Request{st}); err != nil {
			return nil, err
		}
	case PlanarFlow:
		st, err := flowStudy(q.Source.Studies)
		if err != nil {
			return nil, err
		}
		if stream, err = newFlowed(&q, st, rho, margin); err != nil {
			return nil, err
		}
		paths = stream.paths()
		for _, p := range paths {
			s.Source.Points += len(p.points)
		}
		s.Source.Members = len(paths)
		s.Scale, s.Automatic = stream.scale, q.Disk == nil
		s.Disk = PlanarDisk{X: real(stream.center), Y: imag(stream.center), Radius: rho / stream.scale}
		if q.Source.Studies, err = recorded([]engine.Request{st}); err != nil {
			return nil, err
		}
	case PlanarLoom:
		var err error
		if hung, err = newHanging(&q, rho, margin); err != nil {
			return nil, err
		}
		paths = hung.paths()
		for _, p := range paths {
			s.Source.Points += len(p.points)
		}
		s.Source.Members = len(paths)
		s.Scale, s.Automatic = hung.scale, q.Panel.disk() == nil
		s.Disk = PlanarDisk{X: real(hung.center), Y: imag(hung.center), Radius: rho / hung.scale}
	case PlanarPolylineKind:
		for _, p := range q.Source.Polylines {
			pts := make([]complex128, len(p.Points))
			for k, v := range p.Points {
				pts[k] = complex(v[0], v[1])
			}
			if p.Closed {
				pts = append(pts, pts[0])
			}
			path := planarPath{id: p.ID, label: p.Label, role: RoleLines, points: pts, closed: p.Closed, err: p.Error}
			if p.Climb != nil {
				path.climb = *p.Climb
			}
			paths = append(paths, path)
			s.Source.Points += len(p.Points)
		}
		for _, c := range q.Source.Circles {
			paths = append(paths, planarPath{id: c.ID, label: c.Label, role: RoleLines, circle: true,
				center: complex(c.Center[0], c.Center[1]), radius: c.Radius})
			s.Source.Points++
		}
		disk := q.Disk
		if disk == nil {
			var fr [][]complex128
			for _, p := range paths {
				if p.circle {
					fr = append(fr, []complex128{p.center - complex(p.radius, 0), p.center + complex(p.radius, 0),
						p.center - complex(0, p.radius), p.center + complex(0, p.radius)})
				} else {
					fr = append(fr, p.points)
				}
			}
			var d PlanarDisk
			ok := false
			if c := opt.center; c != nil {
				// The circle about the source's own center through its
				// farthest point: a bounded figure, with no tails to fence.
				d = PlanarDisk{X: real(*c), Y: imag(*c)}
				for _, f := range fr {
					for _, z := range f {
						d.Radius = math.Max(d.Radius, cmplx.Abs(z-*c))
					}
				}
				ok = d.Radius > 0
			} else {
				d, ok = autoDisk(fr)
			}
			if !ok {
				return nil, &FieldError{"source.polylines", "The linework draws nothing to make a relief of."}
			}
			d.Radius = rho / ((rho - margin) / d.Radius)
			if t := opt.terrace; t != nil && t.fill && !t.check(complex(d.X, d.Y), d.Radius).Available {
				// Terraces where the lines' disk would leave a band
				// unsettled: the view's own disk, which cuts every piece
				// leaving the view, if it settles them.
				if v := t.viewDisk(); t.check(complex(v.X, v.Y), v.Radius).Available {
					d = v
				}
			}
			disk = &d
			s.Automatic = true
		}
		s.Disk = *disk
		s.Scale = rho / disk.Radius
	}
	if !(s.Scale > 0) || (rho != 0 && rho < 4*h) || (rho == 0 && s.Scale*s.Disk.Radius < 4*h) {
		return nil, &FieldError{"border", "The border leaves no room for the lines."}
	}
	s.Clip = rho
	if t := opt.terrace; t != nil {
		t.report = t.check(complex(s.Disk.X, s.Disk.Y), rho/s.Scale)
		if !t.report.Available && s.Automatic && !t.fill {
			// Filled, an automatic disk falls back on the view's own.
			if d := t.viewDisk(); t.check(complex(d.X, d.Y), d.Radius).Available {
				t.report = TerraceReport{Available: true}
			}
		}
		if t.fill && !t.report.Available {
			return nil, &FieldError{"steps.terraces", t.report.Reason}
		}
	}
	for _, p := range paths {
		s.sourceLines = append(s.sourceLines, p.points)
	}
	lap("source")

	// Each path in millimeters, simplified within T/2 and clipped to the
	// disk; or a circle, whole.
	S := s.Scale
	c0 := complex(s.Disk.X, s.Disk.Y)
	mm := func(z complex128) complex128 { return (z - c0) * complex(S, 0) }
	type centerline struct {
		points []complex128
		path   int
	}
	var lines []centerline
	var chains [][]climbStroke // each line's, where the curve rises with its curvature
	reports := make([]PlanarPath, len(paths))
	memberPaths := map[int]int{}
	memberHad := map[int]bool{}
	for i, p := range paths {
		r := &reports[i]
		*r = PlanarPath{ID: p.id, Label: p.label, Member: p.member, Role: p.role, Points: len(p.points), Piece: -1}
		memberHad[p.member] = true
		if p.circle {
			r.Points = 1
			r.Radius = p.radius * S
			c := mm(p.center)
			if rho > 0 && cmplx.Abs(c)-r.Radius > rho {
				r.Clipped = true
				continue
			}
			r.Clipped = rho > 0 && cmplx.Abs(c)+r.Radius > rho
			r.Length = 2 * math.Pi * r.Radius
			r.Vertices = 3
			lines = append(lines, centerline{nil, i})
			memberPaths[p.member]++
			continue
		}
		var pieces [][]complex128
		var cut bool
		var dev float64
		if p.turns != nil {
			var up [][]climbStroke
			pieces, up, cut, dev = p.turns.strokes(rho, q.Tolerance/2, q.Climb.High-q.Design.Relief)
			chains = append(chains, up...)
		} else {
			pts := make([]complex128, len(p.points))
			for k, z := range p.points {
				pts[k] = mm(z)
			}
			eps := q.Tolerance / 2
			if set != nil {
				eps = set.budget(q.Tolerance, p.err*S)
			}
			var simple []complex128
			simple, dev = simplifyLine(pts, eps)
			pieces, cut = clipLine(simple, rho)
		}
		r.Error = p.err*S + dev
		if p.unresolved {
			s.Approximation.Unresolved++
		}
		if p.stopped {
			s.Approximation.stopped++
		}
		s.Approximation.Source = math.Max(s.Approximation.Source, p.err*S)
		s.Approximation.Simplify = math.Max(s.Approximation.Simplify, dev)
		r.Clipped = cut
		for _, piece := range pieces {
			for k := 1; k < len(piece); k++ {
				r.Length += cmplx.Abs(piece[k] - piece[k-1])
			}
			r.Vertices += len(piece)
			lines = append(lines, centerline{piece, i})
		}
		if len(pieces) > 0 {
			memberPaths[p.member]++
		}
	}
	s.Approximation.Bound = s.Approximation.Source + s.Approximation.Simplify
	if set != nil {
		// Each line is simplified within what its own error leaves (budget):
		// the farthest off counts, not the worst of each kind.
		a := &s.Approximation
		a.Bound = 0
		for i, r := range reports {
			if r.Error > a.Bound {
				a.Bound, a.Source = r.Error, paths[i].err*S
				a.Simplify = a.Bound - a.Source
			}
		}
	}
	for _, r := range reports {
		if r.Clipped {
			s.Source.Clipped++
		}
	}
	lap("centerlines")

	// Strokes: each centerline's segments, each circle's three arcs. Tile
	// is a garden circle's index, or the member.
	var strokes []Stroke
	var owner []int32 // the line each stroke comes from
	for li, l := range lines {
		p := paths[l.path]
		tile := p.member
		if kind == PlanarGarden {
			tile = p.index
		}
		if p.circle {
			for _, st := range Circle(mm(p.center), p.radius*S, half) {
				st.Tile = tile
				strokes = append(strokes, st)
				owner = append(owner, int32(li))
			}
			continue
		}
		for k := 1; k < len(l.points); k++ {
			strokes = append(strokes, Stroke{A: l.points[k-1], B: l.points[k], Straight: true, Half: half, Tile: tile})
			owner = append(owner, int32(li))
		}
		if len(strokes) > lim.Strokes {
			return nil, limitError{"number of strokes"}
		}
	}
	if len(strokes) > lim.Strokes {
		return nil, limitError{"number of strokes"}
	}
	if len(strokes) == 0 {
		return nil, &FieldError{"disk", "No chosen line lies inside the disk."}
	}

	// Source pieces: a line's segments are one piece, and lines that
	// meet join theirs.
	pieceOf := func(keep func(li int) bool) ([]int32, int, error) {
		var items []planarItem
		for li, l := range lines {
			if !keep(li) {
				continue
			}
			p := paths[l.path]
			if p.circle {
				items = append(items, planarItem{a: mm(p.center), circle: true, r: p.radius * S, piece: int32(li)})
				continue
			}
			for k := 1; k < len(l.points); k++ {
				items = append(items, planarItem{a: l.points[k-1], b: l.points[k], piece: int32(li)})
			}
		}
		u := newUnionFind(len(lines))
		if !q.Source.Disjoint {
			var err error
			if u, err = incident(items, len(lines), rho, lim.PairTests); err != nil {
				return nil, 0, err
			}
		}
		ids := map[int32]int32{}
		lineIDs := make([]int32, len(lines))
		for li := range lines {
			if !keep(li) {
				lineIDs[li] = -1
				continue
			}
			r := u.find(int32(li))
			if _, ok := ids[r]; !ok {
				ids[r] = int32(len(ids))
			}
			lineIDs[li] = ids[r]
		}
		return lineIDs, len(ids), nil
	}

	cap := math.Max(need, math.Max(wallNeed, gapNeed))/2 + 2*h
	var evaluations int
	base := Base{Radius: R, Segments: circleSegments(R, h)}
	var plan Plan
	var comp []int32
	keptLine := make([]bool, len(lines))
	for i := range keptLine {
		keptLine[i] = true
	}
	gather := func() ([]Stroke, []int32, []int32, error) {
		lineIDs, n, err := pieceOf(func(li int) bool { return keptLine[li] })
		if err != nil {
			return nil, nil, nil, err
		}
		s.Source.Pieces = n
		var out []Stroke
		var c []int32
		for k, st := range strokes {
			if keptLine[owner[k]] {
				out = append(out, st)
				c = append(c, lineIDs[owner[k]])
			}
		}
		return out, c, lineIDs, nil
	}
	var lineIDs []int32
	switch kind {
	case PlanarGarden:
		// Whole circles leave by drawn size: first those the grid cannot
		// resolve, then, while a cell fails, every circle no larger than
		// the largest of the smallest circles around each failure. With
		// features below the minimums removed, the gaps between circles
		// that close are filled instead, and every circle whose own inside
		// holds the cell need stays.
		radius := func(li int) float64 { return paths[lines[li].path].radius * S }
		least := 2 * h
		if q.Design.Simplify {
			least = math.Max(least, (need+w)/2)
		}
		for li := range lines {
			keptLine[li] = radius(li) >= least
		}
		cut := &PlanarCutoff{Total: len(paths)}
		s.Cutoff = cut
		outer := R - q.Border
		for {
			kept := 0
			for _, k := range keptLine {
				if k {
					kept++
				}
			}
			if kept == 0 {
				return nil, fmt.Errorf("At %g mm with %g mm lines, no circle keeps its gaps: enlarge the plaque or narrow the lines.", q.Diameter, w)
			}
			cut.Rounds++
			if cut.Rounds > lim.Rounds {
				return nil, fmt.Errorf("the whole-circle cutoff did not settle in %d rounds", lim.Rounds)
			}
			var err error
			if plan.Strokes, comp, lineIDs, err = gather(); err != nil {
				return nil, err
			}
			plan.Outer, plan.Plaque = outer, R
			if q.Design.Simplify {
				break
			}
			g, err := Sample(plan, h, cap, lim)
			if err != nil {
				return nil, err
			}
			g.Clean()
			evaluations += g.Evaluations
			cells := AnalyzeCells(g, plan, comp, need)
			threshold := math.Inf(-1)
			failed := false
			byIndex := map[int]int{}
			for li, l := range lines {
				byIndex[paths[l.path].index] = li
			}
			for _, c := range cells.Cells {
				if c.Status == CellPass {
					continue
				}
				failed = true
				least := math.Inf(1)
				for _, t := range c.Tiles {
					if li, ok := byIndex[t]; ok {
						least = math.Min(least, radius(li))
					}
				}
				if !math.IsInf(least, 1) {
					threshold = math.Max(threshold, least)
				}
			}
			if !failed || math.IsInf(threshold, -1) {
				break
			}
			g, cells = nil, CellReport{}
			runtime.GC()
			for li := range lines {
				if keptLine[li] && radius(li) <= threshold {
					keptLine[li] = false
				}
			}
		}
		for li, l := range lines {
			p := paths[l.path]
			if keptLine[li] {
				cut.Admitted++
				continue
			}
			reports[l.path].Clipped = false
			cut.Radius = math.Max(cut.Radius, p.radius*S)
			if len(cut.Left) < 5000 {
				cut.Left = append(cut.Left, p.id)
				c := mm(p.center)
				cut.Circles = append(cut.Circles, real(c), imag(c), p.radius*S)
			}
		}
		plan.Outer, plan.Plaque = outer, R
	default:
		var err error
		if plan.Strokes, comp, lineIDs, err = gather(); err != nil {
			return nil, err
		}
		if q.Rim == RimFrame && q.Design.Treatment != Recessed {
			plan.Clip, plan.Frame, plan.Outer, plan.Plaque = rho, w, rho+w, R
			base.Framed = true
		} else {
			plan.Clip, plan.Outer, plan.Plaque = rho, rho, R
		}
	}
	for li, l := range lines {
		if keptLine[li] {
			reports[l.path].Piece = int(lineIDs[li])
		}
	}
	lap("cutoff")
	s.framed = base.Framed
	// The climb, a packing's worked out from the generations that print.
	climb, clip, latest := q.Climb, plan.Clip, 0
	if q.Births != nil {
		for li, l := range lines {
			if keptLine[li] {
				latest = max(latest, int(garden.Generation[l.path]))
			}
		}
		var err error
		if climb, err = q.Births.climb(latest, q.Design.Relief, q.Profile); err != nil {
			return nil, err
		}
		clip = R // whole circles, none of them cut
	}
	if set != nil {
		climb = set.climb()
		if opt.tell != nil {
			opt.tell(Stage{Name: "solid"})
		}
	}

	var m *Mesh
	if set != nil && set.fills() {
		g, tiers, err := set.grid(plan, h, cap, lim)
		if err != nil {
			return nil, err
		}
		s.Stats.Nodes = g.NX * g.NY
		s.terraced = true
		// The risers follow the source's own edges.
		s.Approximation = PlanarApproximation{Source: set.uncertain(), Bound: set.uncertain()}
		sections := g.sections(tiers)
		im, _ := set.(*implicit)
		if im != nil {
			if err := im.sound(sections); err != nil {
				return nil, err
			}
		}
		tops := set.landings().tops
		s.widths = sections.everyTier(len(tops), q.Design.LineNeed(q.Profile), rho, base.Framed)
		for t := range tops {
			s.gaps = append(s.gaps, sections.channels(t, need, rho, base.Framed))
		}
		if im != nil {
			im.touching(s.widths, q.Design.LineNeed(q.Profile))
			im.touching(s.gaps, need)
		}
		lap("contour")
		var runs []stepRun
		if q.Colors != nil {
			runs = q.Colors.runs(len(tops))
		}
		if m, s.parts, err = steppedSolidParts(g, tiers, base, s.Levels.Rest, tops, lim, runs); err != nil {
			return nil, fillRefusal(err, h)
		}
		s.Top = tops[len(tops)-1]
		s.ClimbReport = set.filled(m, base.Framed)
		set.attach(s.ClimbReport)
		if im != nil {
			s.ClimbReport.tread, s.ClimbReport.treads = im.tread(treadReach(q.Profile))
		}
		g = nil
		runtime.GC()
	} else if t := opt.terrace; t != nil && t.fill {
		// Terraces: the bands' plan, with no lines to analyze.
		g, tiers, err := t.grid(plan, h, cap, lim, c0, S)
		if err != nil {
			return nil, err
		}
		s.Stats.Nodes = g.NX * g.NY
		s.terraced = true
		s.widths = g.sections(tiers).everyTier(len(opt.heights), q.Design.LineNeed(q.Profile), rho, base.Framed)
		// No simplified centerline is printed: the risers follow the
		// sampled field itself.
		s.Approximation.Simplify = 0
		s.Approximation.Bound = s.Approximation.Source
		lap("contour")
		m, s.parts, err = steppedSolidParts(g, tiers, base, q.Design.Levels().Rest, opt.heights, lim, opt.parts)
		if errors.Is(err, errBand) {
			return nil, &FieldError{"steps.terraces", "The sampled field does not settle every band inside the plaque: raise the iterations, or choose levels farther from the set."}
		}
		if err != nil {
			return nil, fillRefusal(err, h)
		}
		s.Top = opt.heights[len(opt.heights)-1]
		t.samples, t.fills = nil, nil
		runtime.GC()
	} else {
		g, err := Sample(plan, h, cap, lim)
		if err != nil {
			return nil, err
		}
		s.Stats.Specks = g.Clean()
		evaluations += g.Evaluations
		s.Cells = AnalyzeCells(g, plan, comp, need)
		if q.Design.Simplify {
			settle()
			// Arms, turning curves, streamlines and a loom's lines close in on each other, or cross,
			// each at a height of its own: a filling between them would be a web no
			// path has.
			s.slits = chase != nil || turns != nil || stream != nil || hung != nil
			s.Simplified = g.simplify(q.Design.Treatment != Recessed, s.slits, wallNeed, gapNeed, plan.Outer, R)
			s.Stats.Specks += g.Clean()
			s.Simplified.count(g, s.Cells)
			settle()
			s.Cells = AnalyzeCells(g, plan, comp, need)
			for _, p := range append(append([]complex128(nil), s.Simplified.Removed...), s.Simplified.Filled...) {
				s.SimplifiedAt = append(s.SimplifiedAt, real(p), imag(p))
			}
		}
		lap("cells")
		cs, err := g.Contour(lim)
		if err != nil {
			return nil, err
		}
		s.Stats.Deviation = deviation(g, plan, cs, s.Simplified.changed)
		s.Stats.Nodes = g.NX * g.NY
		var nodeTiers []int16
		if opt.tiers != nil {
			// Each plan node's tier: its nearest stroke's path's, or the
			// frame's, 0.
			strokeTier := make([]int16, len(plan.Strokes))
			for k := range plan.Strokes {
				strokeTier[k] = int16(opt.tiers[lines[owner[k]].path])
			}
			nodeTiers = make([]int16, len(g.F))
			for k, near := range g.Near {
				if g.F[k] < 0 && near >= 0 {
					nodeTiers[k] = strokeTier[near]
				}
			}
		}
		if opt.tiers != nil {
			// The stepped solid traces its tiers from the grid itself.
			lap("contour")
			m, s.parts, err = steppedSolidParts(g, nodeTiers, base, q.Design.Levels().Rest, opt.heights, lim, opt.parts)
			s.Top = opt.heights[len(opt.heights)-1]
			g, nodeTiers = nil, nil
			runtime.GC()
		} else if climb != nil {
			lap("contour")
			cs = nil
			settle()
			var climbs []climbStroke
			for li, up := range chains {
				if !paths[lines[li].path].again {
					climbs = append(climbs, up...)
				}
			}
			if q.Births != nil {
				for li, l := range lines {
					if p := paths[l.path]; keptLine[li] {
						c, r, at := mm(p.center), p.radius*S, q.Births.place(int(garden.Generation[l.path]), latest)
						climbs = append(climbs, climbStroke{a: c, b: c + complex(r, 0), s0: at, s1: at, ring: r})
					}
				}
			}
			for k, st := range plan.Strokes {
				p := paths[lines[owner[k]].path]
				if p.again || turns != nil || chase != nil || stream != nil || hung != nil || q.Births != nil {
					continue
				}
				// Progress along the source's whole segment, not the part
				// inside the disk.
				a, b := mm(p.points[0]), mm(p.points[len(p.points)-1])
				at := func(x complex128) float64 {
					if p.climb[0] == p.climb[1] {
						return p.climb[0]
					}
					u := dot(x-a, b-a) / dot(b-a, b-a)
					return p.climb[0] + math.Max(0, math.Min(1, u))*(p.climb[1]-p.climb[0])
				}
				climbs = append(climbs, climbStroke{a: st.A, b: st.B, s0: at(st.A), s1: at(st.B)})
			}
			var lv *climbLevels
			if n := climb.Levels; n > 0 {
				lv = newClimbLevels(equalLevels(n), s.Levels.Rest, q.Design.Relief, climb.High, q.Profile)
			}
			if set != nil {
				lv = set.landings()
			}
			frameAt := 0.0
			if turns != nil {
				frameAt = turnShare(climb.Turns, 0, 1) // where a straight stretch stands
			}
			field := newClimbField(climbs, half, clip, R, gapNeed, base.Framed, plan.Outer, s.Levels.Rest, q.Design.Relief, climb.High, frameAt, lv)
			if lv != nil && climb.Riser != "" {
				field.shape(climb.Riser, climb.Chamfer, q.Profile)
			}
			field.keep = q.Colors != nil
			// Curves, chases, streamlines and a loom's lines can run close beside themselves. Only a
			// curve's outline is promised to its own edge (#949).
			walls := func(f *climbField) {
				f.tapers, f.shares, f.keeps = stream != nil || hung != nil, stream != nil || hung != nil || chase != nil || turns != nil, turns != nil
			}
			walls(field)
			m, s.ClimbReport, err = field.climbSolid(g, base, s.Levels.Rest, lim)
			if err == nil && field.keep {
				cut := field.slabs
				if field.risers != nil {
					cut = field.risenParts
				}
				s.parts, err = cut(s.ClimbReport.Landings, q.Colors.runs(len(s.ClimbReport.Landings)), s.Levels.Rest, lim)
			}
			// The smooth climb a terraced one was cut from, for the view.
			var smooth *climbField
			var whole ClimbReport
			if err == nil && lv != nil {
				s.ClimbReport.fins, s.ClimbReport.finLevel = field.fins(g, q.Profile.XYDetail)
				if field.risers != nil {
					s.ClimbReport.Riser = field.shaped(g, q.Profile.XYDetail, s.ClimbReport.Landings)
				}
			}
			if err == nil && lv != nil && places == nil && q.Births == nil && (hung == nil || q.Panel.Reading == LoomByParameter) {
				smooth = newClimbField(climbs, half, clip, R, gapNeed, base.Framed, plan.Outer, s.Levels.Rest, q.Design.Relief, climb.High, frameAt, nil)
				walls(smooth)
				if slope, _, err := smooth.climbSolid(g, base, s.Levels.Rest, lim); err == nil {
					s.ClimbReport.Between = field.between(slope, smooth.low, smooth.high)
				}
			}
			if err == nil {
				s.Top = field.high
				// Each role rises as the first of its lines that climbs does,
				// if any: a caustic's light and some of its rays stay low.
				role := map[string]int{}
				climber := map[string]bool{}
				if places != nil {
					var own []orderLine
					for _, l := range lines {
						if p := paths[l.path]; !p.shared {
							own = append(own, orderLine{p.member, p.role, l.points})
						}
					}
					values := q.Source.Values
					if set != nil {
						values = set.values()
						set.attach(s.ClimbReport)
					} else {
						s.ClimbReport.Order = climb.Order
					}
					s.ClimbReport.inOrder(field, values, places, own, paths, shared)
					s.Top = s.ClimbReport.peak()
				}
				if turns != nil {
					s.ClimbReport.turned(field, &q, turns, full, even, field.planes[field.rim].z0)
					s.Top = s.ClimbReport.peak()
				}
				if chase != nil {
					chase.tell(s.ClimbReport, field, m, reports)
					s.Top = s.ClimbReport.peak()
				}
				if stream != nil {
					stream.tell(s.ClimbReport, field, m, reports)
					s.Top = s.ClimbReport.peak()
				}
				if hung != nil {
					hung.tell(s.ClimbReport, field, m)
					s.Top = s.ClimbReport.peak()
				}
				if q.Births != nil {
					kept := make([]bool, len(paths))
					for li, l := range lines {
						kept[l.path] = keptLine[li]
					}
					s.ClimbReport.Births = q.Births.report(field, garden, rim, kept, paths, mm, S, latest)
				}
				for _, p := range paths {
					if places != nil && !p.shared || turns != nil || chase != nil || stream != nil || hung != nil || q.Births != nil {
						continue // its height is its member's, or its own along it
					}
					climbing := p.climb[0] != p.climb[1]
					if at, ok := role[p.role]; !ok || climbing && !climber[p.role] {
						if !ok {
							at = len(s.ClimbReport.Roles)
							role[p.role] = at
							s.ClimbReport.Roles = append(s.ClimbReport.Roles, ClimbRole{})
						}
						climber[p.role] = climbing
						s.ClimbReport.Roles[at] = ClimbRole{p.role, field.top(p.climb[0]), field.top(p.climb[1])}
					}
					if climbing || p.contact != "" {
						a, b := mm(p.points[0]), mm(p.points[1])
						field.report(s.ClimbReport, p, a, b, p.behind*S)
						if smooth != nil {
							smooth.report(&whole, p, a, b, 0)
						}
					}
				}
				s.ClimbReport.Smooth = whole.Profiles
				if base.Framed {
					s.ClimbReport.Roles = append(s.ClimbReport.Roles, ClimbRole{"frame", field.planes[field.rim].z0, field.planes[field.rim].z0})
				}
			}
			g = nil
			runtime.GC()
		} else {
			g = nil
			runtime.GC()
			lap("contour")
			m, err = SolidifyWithin(cs, base, q.Design.Levels(), lim)
		}
		if err != nil {
			if q.Births != nil {
				err = bornField(err)
			}
			if set != nil {
				err = set.rename(err)
			}
			return nil, fillRefusal(err, h)
		}
	}
	if q.Mount != nil {
		k, err := seatSolid(m, q.Mount, lim, q.Profile, q.Diameter, flat, q.Design.Floor)
		if err != nil {
			return nil, err
		}
		s.Keyhole = k
		lap("mount")
	}
	if q.Design.FaceDown {
		m.TurnOver(math.Max(s.Levels.Plan, s.Levels.Rest))
		s.FaceDown = true
	}
	s.Solid = m
	runtime.GC()
	lap("solid")
	s.Mesh = Check(m, lim)
	settle()
	lap("check")

	// What became of each member.
	if kind == PlanarCurve || kind == PlanarEngraving {
		for i := range studies {
			mr := PlanarMember{Index: i, Status: MemberKept, Paths: memberPaths[i]}
			if i < len(q.Source.Labels) {
				mr.Label = q.Source.Labels[i]
			}
			switch {
			case memberErr[i] != "":
				mr.Status, mr.Detail = MemberUnavailable, memberErr[i]
			case !memberHad[i]:
				mr.Status, mr.Detail = MemberUnavailable, "it draws no finite line of the chosen kinds"
			case memberPaths[i] == 0:
				mr.Status, mr.Detail = MemberOutside, "it lies outside the disk"
			}
			s.Members = append(s.Members, mr)
		}
	}
	for i, r := range reports {
		if kind == PlanarGarden && !keptLine[slices.IndexFunc(lines, func(l centerline) bool { return l.path == i })] {
			continue
		}
		if r.Piece < 0 && !r.Clipped {
			continue
		}
		if len(s.Paths) >= maxPlanarPaths {
			s.Source.Omitted++
			continue
		}
		s.Paths = append(s.Paths, r)
	}
	s.Source.Paths = len(paths)
	for li, l := range lines {
		if keptLine[li] && l.points != nil {
			s.Centerlines = append(s.Centerlines, l.points)
		}
	}

	var settings, record []byte
	var err error
	asked := q
	asked.Design.Floor, asked.Colors = flat, nil
	if opt.record != nil {
		settings, record, err = opt.record(asked)
	} else {
		settings, err = json.Marshal(asked)
	}
	if set != nil && err == nil {
		s.sourceRecord = set.record()
		record, err = json.Marshal(s.sourceRecord)
	}
	if chase != nil && err == nil {
		// The settings hold the starts; the arms' ends are the solver's.
		s.sourceRecord = map[string]any{"chase": chase.report}
		record, err = json.Marshal(s.sourceRecord)
	}
	if stream != nil && err == nil {
		s.sourceRecord = map[string]any{"flow": stream.report}
		record, err = json.Marshal(s.sourceRecord)
	}
	if hung != nil && err == nil {
		s.sourceRecord = hung.record()
		record, err = json.Marshal(s.sourceRecord)
	}
	if err != nil {
		return nil, err
	}
	s.Settings = settings
	name := q.Source.Name
	if name == "" {
		name = map[string]string{PlanarCurve: "Planar curve", PlanarEngraving: "Finite engraving", PlanarGarden: "Apollonian garden", PlanarLoop: "A loop's history", PlanarField: "A field's levels", PlanarPursuit: "A chase in time", PlanarFlow: "A field's streamlines", PlanarLoom: "A complex loom", PlanarPolylineKind: "Planar linework"}[kind]
	}
	var pkg bytes.Buffer
	title := fmt.Sprintf("%s, %s, %s mm", name, q.Design.Treatment, strconv.FormatFloat(q.Diameter, 'f', -1, 64))
	if q.Panel != nil {
		title = fmt.Sprintf("%s, %s, %s mm", name, q.Panel.title(), strconv.FormatFloat(q.Diameter, 'f', -1, 64))
	}
	s.title = title
	if err := Write3MF(&pkg, m, PackageInfo{Title: title, Settings: settings, Source: record,
		Translate: [2]float64{q.Profile.Envelope[0] / 2, q.Profile.Envelope[1] / 2}}, lim); err != nil {
		return nil, err
	}
	s.Package = pkg.Bytes()
	if s.Keyhole != nil && s.Keyhole.Bonded != nil {
		if s.Fitting, err = s.Keyhole.kitPackage(title, settings, q.Profile.Envelope, lim); err != nil {
			return nil, err
		}
	}
	if q.Colors != nil {
		asked.Colors = q.Colors
		if err := s.coloredClimb(asked, lim); err != nil {
			return nil, err
		}
		s.parts = nil
	}
	lap("package")

	for _, c := range s.Cells.Cells {
		if q.Design.Simplify && c.Vanished {
			continue
		}
		if c.Status != CellPass && len(s.Problems) < 2000 {
			s.Problems = append(s.Problems, c)
		}
	}
	if s.ClimbReport != nil {
		s.Problems = append(s.Problems, s.ClimbReport.fins...)
	}
	s.Problems = append(append(s.Problems, narrowPlaces(s.widths)...), narrowPlaces(s.gaps)...)
	for k, p := range s.Cells.Narrow {
		if k >= 20000 || q.Design.Simplify {
			break
		}
		s.Narrow = append(s.Narrow, real(p), imag(p))
	}
	fusedPiece := map[int32]bool{}
	for _, group := range s.Cells.Fused {
		for _, c := range group {
			fusedPiece[c] = true
		}
	}
	for k, st := range plan.Strokes {
		if fusedPiece[comp[k]] && !q.Design.Simplify && len(s.FusedAt) < 40000 {
			mp := midpoint(st)
			s.FusedAt = append(s.FusedAt, real(mp), imag(mp))
		}
	}
	s.Source.Strokes = len(plan.Strokes)
	s.Stats.Strokes = len(plan.Strokes)
	s.Stats.Evaluations = evaluations
	s.Stats.Vertices = len(m.V) / 3
	s.Stats.Triangles = len(m.T) / 3
	s.Stats.PairTests = s.Mesh.PairTests
	s.Stats.MeshBytes = 8*len(m.V) + 4*len(m.T)
	s.Stats.PackageBytes = len(s.Package)
	s.Stats.WorkingBytes = s.Stats.Nodes * (8 + 4 + 8 + 8 + 4 + 4 + 8 + 8 + 8)
	if !base.Framed {
		s.Stats.Chord = R * (1 - math.Cos(math.Pi/float64(base.Segments)))
	}
	s.Stats.Millis = millis
	asked = q
	asked.Climb = climb
	s.Checks = s.checks(asked, garden)
	if s.Keyhole != nil {
		s.Checks = append(s.Checks, mountChecks(s.Keyhole, q.Mount, q.Profile)...)
	}
	s.Validated = true
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			s.Validated = false
		}
	}
	return s, nil
}

func (s *PlanarSolid) checks(q PlanarSolidRequest, _ engine.GardenResult) []CheckItem {
	out := sizeChecks(q.Design, q.Profile)
	if s.terraced {
		// A filled region has no line to be wide: its own width is measured.
		out = slices.DeleteFunc(out, func(c CheckItem) bool { return c.ID == "line" })
		hint := "Choose levels farther from the set, or enlarge the plaque."
		if q.History != nil {
			hint = "Ask for fewer outlines, enlarge the plaque, or choose ridges."
		}
		if q.Field != nil {
			hint = "Choose levels farther from where they meet or vanish, enlarge the plaque, or choose raised lines."
		}
		out = append(out, widthCheck("terrace-widths", "Terraces' narrowest width", "terrace", s.widths, q.Design.LineNeed(q.Profile), hint))
		if q.History != nil || q.Field != nil {
			out = append(out, widthCheck("terrace-gaps", "Channels beside the terraces", "channel", s.gaps, q.Design.CellNeed(q.Profile), hint))
		}
	}
	if s.ClimbReport != nil {
		out = append(out, s.ClimbReport.checks(q)...)
		if s.Colors != nil {
			out = append(append(out, s.Colors.check()), s.Colors.slopes()...)
		}
	}
	bodyHint := "Add a floor, or choose a frame, so that every piece is held."
	if !q.Design.Openwork() {
		bodyHint = ""
	}
	out = append(out, meshChecks(s.Mesh, bodyHint)...)
	// A terraced relief has no lines: no gaps between them to check, no
	// pieces to keep apart and nothing removed below the minimums.
	if !s.terraced {
		const fixRemove = "Turn on Remove features below the minimums"
		c := s.Cells
		var simplified *SimplifyReport
		if q.Design.Simplify {
			simplified = &s.Simplified
		}
		out = append(out, cellCheck(c, q.Design.Treatment != Recessed, simplified, fixRemove+", or enlarge the plaque, narrow the lines, or choose a smaller disk."))
		separate := CheckItem{ID: "separate", Label: "Separate pieces stay apart", Required: true, Evidence: Sampled,
			Status: pass(len(c.Fused) == 0), Value: float64(len(c.Fused)), Limit: c.Need,
			Detail: separation(s.Source.Pieces, len(c.Fused), c.Need),
			Hint:   fixRemove + " to join them deliberately, or enlarge the plaque or narrow the lines."}
		if q.Design.Simplify && len(c.Fused) > 0 {
			separate.Required, separate.Status, separate.Hint = false, StatusWarn, ""
			if s.slits {
				separate.Detail += ", and the slits between them stay open"
			} else {
				separate.Detail += "; joined by removing features below the minimums"
			}
		}
		out = append(out, separate)
		if q.Design.Simplify {
			gaps := "gaps"
			if s.slits {
				gaps = "closed openings"
			}
			out = append(out, CheckItem{ID: "simplified", Label: "Features below the minimums removed", Evidence: Sampled,
				Status: StatusWarn, Value: s.Simplified.RemovedArea + s.Simplified.FilledArea,
				Detail: fmt.Sprintf("%.3g mm² of material thinner than %.3g mm removed, %.3g mm² of %s narrower than %.3g mm filled",
					s.Simplified.RemovedArea, WallNeed(q.Profile), s.Simplified.FilledArea, gaps, GapNeed(q.Profile))})
		}
		if !q.Design.Simplify || s.slits {
			narrow := CheckItem{ID: "narrow", Label: "Narrow gap area", Evidence: Sampled, Value: c.NarrowArea, Status: StatusPass,
				Detail: fmt.Sprintf("%s mm² of wedge corners, cusps and channels that no disk of the minimum reaches", strconv.FormatFloat(c.NarrowArea, 'g', 3, 64))}
			if c.NarrowArea > 0 {
				narrow.Status = StatusWarn
			}
			out = append(out, narrow)
		}
	}
	least := math.Min(WallNeed(q.Profile), GapNeed(q.Profile))
	resolution := CheckItem{ID: "resolution", Label: "Grid fine enough for the minimums", Required: true, Evidence: Exact,
		Status: pass(q.Grid <= least/2), Value: q.Grid, Limit: least / 2,
		Detail: fmt.Sprintf("grid step %.3g mm; %d specks under a step filled", q.Grid, s.Stats.Specks),
		Hint:   "Lower the grid step to half the smallest minimum or less."}
	out = append(out, resolution)
	// The approximation: the source's own sampling and the simplification,
	// against the tolerance.
	ap := s.Approximation
	approx := CheckItem{ID: "approximation", Label: "Source approximation", Required: true, Evidence: Conservative,
		Value: ap.Bound, Limit: q.Tolerance,
		Detail: fmt.Sprintf("centerlines within %.3g mm of the source: %.3g mm sampling, %.3g mm simplifying", ap.Bound, ap.Source, ap.Simplify),
		Hint:   "Raise the tolerance, or lower the source's own error."}
	switch {
	case q.Source.Kind == PlanarGarden:
		approx.Status, approx.Evidence, approx.Detail = StatusPass, Exact, "every circle drawn as exact arcs"
	case ap.Unresolved > 0:
		approx.Status = StatusUnresolved
		approx.Detail = fmt.Sprintf("%d paths not refined to the tolerance between samples", ap.Unresolved)
		approx.Hint = "Raise the samples, or the tolerance."
		if ap.stopped > 0 {
			// More samples would leave refinement less of the work.
			approx.Hint = "Lower the samples: the study reached the engine's work limit before it was refined."
		}
	default:
		approx.Status = pass(ap.Bound <= q.Tolerance)
	}
	if q.Source.Kind == PlanarPursuit {
		approx.Detail = fmt.Sprintf("centerlines within %.3g mm of the chase: %.3g mm solving and reading it, %.3g mm simplifying", ap.Bound, ap.Source, ap.Simplify)
	}
	if q.Source.Kind == PlanarFlow {
		approx.Detail = fmt.Sprintf("centerlines within %.3g mm of the trajectories: %.3g mm solving and reading them, %.3g mm simplifying", ap.Bound, ap.Source, ap.Simplify)
		if e := s.ClimbReport.Flow.Eased; e >= 0.005 {
			approx.Detail += fmt.Sprintf(", but for up to %.2g mm aside over the last %g mm of one that runs into another", e, flowEase)
		}
		if ap.Unresolved > 0 {
			approx.Detail = fmt.Sprintf("the solver steps over a change in the field too sharp for it on %s, so where %s and how fast is not settled", plural(ap.Unresolved, "line", "lines"), map[bool]string{true: "it runs", false: "they run"}[ap.Unresolved == 1])
			approx.Hint = "Lower the study's escape radius, which shortens the solver's steps."
		}
	}
	if q.Source.Kind == PlanarLoom {
		approx.Detail = fmt.Sprintf("centerlines within %.3g mm of the loom's lines: %.3g mm refining them, %.3g mm simplifying", ap.Bound, ap.Source, ap.Simplify)
		if ap.Unresolved > 0 {
			approx.Detail = plural(ap.Unresolved, "line is", "lines are") + " not refined to the tolerance everywhere"
			approx.Hint = "Exclude more about the pole, draw fewer lines, or raise the tolerance."
		}
	}
	if s.terraced && q.History != nil {
		approx.Detail = fmt.Sprintf("terrace edges lie within about %.3g mm of the flow's own outlines", ap.Bound)
	} else if s.terraced && q.Field != nil {
		approx.Detail = "terrace edges are found on F itself, and follow each level between the grid's lines"
	} else if s.terraced {
		approx.Detail = fmt.Sprintf("terrace edges follow the sampled field, within %.3g mm of the level set it samples", ap.Bound)
	}
	out = append(out, approx)
	if len(s.Members) > 0 {
		out = append(out, membersCheck(s.Members))
	}
	if s.Source.Virtual > 0 {
		out = append(out, CheckItem{ID: "virtual", Label: "Virtual points left out", Evidence: Exact, Status: StatusWarn,
			Value: float64(s.Source.Virtual), Detail: fmt.Sprintf("%d points behind their rays are drawn dashed in the notebook and not printed", s.Source.Virtual)})
	}
	if s.Source.Clipped > 0 && q.Source.Kind != PlanarGarden {
		out = append(out, CheckItem{ID: "clipped", Label: "Lines cut at the disk", Evidence: Exact, Status: StatusWarn,
			Value: float64(s.Source.Clipped), Detail: fmt.Sprintf("%d paths reach beyond the disk and are cut at its edge", s.Source.Clipped)})
	}
	top := math.Max(math.Max(s.Levels.Plan, s.Levels.Rest), s.Top)
	out = append(out, envelopeCheck(q, top))
	if q.Design.FaceDown && q.Design.Treatment == Raised && !q.Design.Openwork() {
		out = append(out, CheckItem{ID: "face-down", Label: "Face down", Evidence: Exact, Status: StatusWarn,
			Detail: "the floor prints on top, bridging every gap between the lines",
			Hint:   "Print raised plaques face up, or as openwork."})
	}
	return out
}

// membersCheck is that no study or member was left out.
func membersCheck(members []PlanarMember) CheckItem {
	var missing []string
	for _, m := range members {
		if m.Status != MemberKept {
			missing = append(missing, fmt.Sprintf("member %d: %s", m.Index+1, m.Detail))
		}
	}
	mc := CheckItem{ID: "members", Label: "Every member drawn", Required: true, Evidence: Exact,
		Status: pass(len(missing) == 0), Value: float64(len(members) - len(missing)), Limit: float64(len(members)),
		Detail: fmt.Sprintf("%d of %d members drawn", len(members)-len(missing), len(members)),
		Hint:   "Enlarge the disk, or choose other members or lines; no member is left out silently."}
	if len(missing) > 0 {
		mc.Detail += "; " + strings.Join(missing, "; ")
	}
	return mc
}

// envelopeCheck is that a relief this high fits the printer.
func envelopeCheck(q PlanarSolidRequest, top float64) CheckItem {
	env := q.Profile.Envelope
	return CheckItem{ID: "envelope", Label: "Fits the build envelope", Required: true, Evidence: Exact,
		Status: pass(q.Diameter <= math.Min(env[0], env[1]) && top <= env[2]), Value: q.Diameter, Limit: math.Min(env[0], env[1]),
		Hint: "Choose a smaller plaque, or a printer with a larger bed."}
}

// ParsePlanarSolidRequest reads one relief request from JSON, as a worker
// sends it or a package records it in tg:settings: within its budget, one
// value of known fields, at a version this build reads. Studies and a
// garden are read as the notebook's own engine reads them.
func ParsePlanarSolidRequest(data []byte) (PlanarSolidRequest, error) {
	var q PlanarSolidRequest
	if len(data) > MaxPlanarRequestBytes {
		return q, fmt.Errorf("the relief settings are too large: at most %s bytes", grouped(MaxPlanarRequestBytes))
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&q); err != nil {
		return q, fmt.Errorf("the relief settings cannot be read: %w", err)
	}
	if d.More() {
		return q, errors.New("the relief settings must be one set of settings")
	}
	if q.Version != 0 && q.Version != SettingsVersion {
		return q, &FieldError{"version", fmt.Sprintf("Relief settings version %d is not supported; this version of Tangent Garden reads version %d.", q.Version, SettingsVersion)}
	}
	if err := q.Profile.Validate(); err != nil {
		return q, err
	}
	return q, nil
}
