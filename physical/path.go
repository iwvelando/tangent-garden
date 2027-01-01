package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"

	"tangentgarden/engine3"
	"tangentgarden/engine4"
)

// Printable spatial paths: knots, open trajectories and linked fibers as
// tubes. The solid is the r-neighborhood of each member's
// centerline (r = Diameter/2), so an open member ends in hemispherical caps,
// optionally joined to a disk base. Two constructions approximate it:
//
//   - "union": the exact distance to the union of the centerline's capsules
//     (and the base) sampled on a sparse grid and extracted by marching
//     tetrahedra. No frame is involved, so there is no seam; joints, the
//     base and tight bends are unions by construction.
//   - "sweep": polygonal rings carried along each centerline by a
//     rotation-minimizing frame, the holonomy of a closed member spread
//     along its length, with hemispherical caps. It cannot join members or
//     a base, and folds where a bend is tighter than r.
//
// Lengths are millimeters after one similarity that gives the solid its
// requested largest extent. Rotation stays the source's world frame, z up;
// no camera enters a request.

// PathSettingsVersion is the version of PathSolidRequest.
const PathSettingsVersion = 1

// The construction policies.
const (
	PolicyUnion = "union"
	PolicySweep = "sweep"
	// PolicyAuto sweeps each lone tube and builds the union for curves that
	// are joined or bend tighter than the tube.
	PolicyAuto = "auto"
)

// PathSolidRequest is everything a printable path depends on.
type PathSolidRequest struct {
	Version int          `json:"version"`
	Sources []PathSource `json:"sources"`
	// Joints are pairs of member indices, counting the members kept in
	// source order, that are meant to meet; every other pair must keep the
	// clearance.
	Joints [][2]int `json:"joints,omitempty"`
	Policy string   `json:"policy"`
	// Size is the solid's largest extent, base excluded; Diameter the
	// tube's, as a caliper measures it; Clearance the least gap between
	// parts that must stay apart; Tolerance the largest distance between
	// the source curve and the centerline the tube is built on.
	Size      float64 `json:"size"`
	Diameter  float64 `json:"diameter"`
	Clearance float64 `json:"clearance"`
	Tolerance float64 `json:"tolerance"`
	// Grid is the union's sampling step; 0 chooses it.
	Grid float64   `json:"grid,omitempty"`
	Base *PathBase `json:"base,omitempty"`
	// Posts are rods from the base to named places on the curves.
	Posts []PathPost `json:"posts,omitempty"`
	// Separate prints each piece apart, standing on a foot that seats in
	// a pocket of the base; absent, the base and the tubes sunk into it
	// print as one object.
	Separate *PathSeparate `json:"separate,omitempty"`
	Profile  Profile       `json:"profile"`
}

// PathSource is one source whose curves become members, in source order:
// a spatial study's base curve (kind "spatial", one member), a
// stereographic weave's complete circles (kind "weave", one member each),
// a vector field's integrated trajectories (kind "flight", one member per
// seed), a spatial pursuit's paths (kind "chase", one member per pursuer), or world-space polylines another source sampled (kind "polyline", one
// member each). Omit leaves out the members with these IDs; an ID the
// source does not have leaves out nothing. Provenance is the consumer's
// own record of what the source holds and how it was sampled: a JSON
// object of at most MaxProvenanceBytes, carried unread into the report's
// settings and the package.
type PathSource struct {
	Kind      string           `json:"kind"`
	Spatial   *engine3.Request `json:"spatial,omitempty"`
	Weave     *engine4.Request `json:"weave,omitempty"`
	Polylines []PathPolyline   `json:"polylines,omitempty"`
	// Flight is a vector field's trajectories over an interval, replayed
	// from this request whenever it is built.
	Flight *engine3.FlightRequest `json:"flight,omitempty"`
	// Chase is a spatial pursuit's paths over an interval, replayed as a
	// flight is.
	Chase *ChaseSource `json:"chase,omitempty"`
	// Framework is a 4D dual pair's projected framework.
	Framework *FrameworkSource `json:"framework,omitempty"`
	// Family is one curve at each of a shape parameter's values (kind
	// "family"), one member each.
	Family     *FamilySource   `json:"family,omitempty"`
	Omit       []string        `json:"omit,omitempty"`
	Provenance json.RawMessage `json:"provenance,omitempty"`
}

// MaxProvenanceBytes bounds a source's provenance record.
const MaxProvenanceBytes = 64 << 10

// PathPolyline is a bounded world-space path a source has already sampled,
// such as an orbital history: its points in the source's world units, z
// up, open or closed (a closed path does not repeat its first point; its
// last segment returns to it). The polyline is the centerline itself;
// Error is the source's own bound on its distance from what it samples,
// in world units, and is the member's path error. ID names the member,
// unique within its source, and Label is how a reader names it.
type PathPolyline struct {
	ID     string       `json:"id"`
	Label  string       `json:"label,omitempty"`
	Closed bool         `json:"closed"`
	Points [][3]float64 `json:"points"`
	Error  float64      `json:"error"`
}

// PathSourceReport is what a source offered: every member ID it has, in
// source order, those Omit left out, and those it could not print whole
// (a weave's circles the window clips).
type PathSourceReport struct {
	Kind    string   `json:"kind"`
	Members []string `json:"members"`
	Labels  []string `json:"labels"`
	Omitted []string `json:"omitted"`
	Clipped []string `json:"clipped"`
	// Family is a family's every slot, those that cannot print too.
	Family []FamilySlot `json:"family,omitempty"`
}

// PathRefusal is a request refused after its sources were read: the
// refusal, and what each source offered, so that a reader can leave
// members out (past the member ceiling, say). It unwraps to the refusal,
// a *FieldError or a ceiling.
type PathRefusal struct {
	Err     error
	Sources []PathSourceReport
}

func (e *PathRefusal) Error() string { return e.Err.Error() }
func (e *PathRefusal) Unwrap() error { return e.Err }

// PathBase is a disk under the sculpture: Thickness tall, reaching Margin
// beyond the tube's footprint, with the lowest tube sunk Sink into it.
type PathBase struct {
	Thickness float64 `json:"thickness"`
	Sink      float64 `json:"sink"`
	Margin    float64 `json:"margin"`
	// Feet keeps the disk to what it holds: the least circle round the
	// places the tubes sink into it, the posts and the point below the
	// center of mass, then the tube's radius and Margin beyond. Without it
	// the disk covers the whole footprint.
	Feet bool `json:"feet,omitempty"`
}

// PathLimits are the ceilings a path solid is built under. Each is checked
// before the work it bounds, and a refused or failing build counts its
// work against them too.
type PathLimits struct {
	Members, Samples, Candidates, Nodes, Evaluations, Triangles, PairTests, Package int
}

// DefaultPathLimits are the ceilings the workshop builds under. The triangles'
// is where a build reaches MemoryBudget in WebAssembly: 1.07 million took 511
// MiB and 3.65 million 1,378 MiB, more than a phone may give a page. The
// package bounds the model's text before it is compressed, about 90 bytes a
// triangle, and sits above it.
var DefaultPathLimits = PathLimits{
	Members:     64,
	Samples:     200_000,
	Candidates:  20_000_000,
	Nodes:       4_000_000,
	Evaluations: 200_000_000,
	Triangles:   1_000_000,
	PairTests:   20_000_000,
	Package:     128 << 20,
}

// unionTriangles is what an automatic grid step aims below: a finer grid than
// that shows and prints the same, so the step does not follow the ceiling.
const unionTriangles = 500_000

// MemberReport describes one member: its provenance, closure, length and
// samples in millimeters, the path error and its evidence, the tightest
// sampled bend, and the mesh component that holds it.
type MemberReport struct {
	ID        string   `json:"id"`
	Label     string   `json:"label"`
	Source    int      `json:"source"`
	Closed    bool     `json:"closed"`
	Length    float64  `json:"length"`
	Samples   int      `json:"samples"`
	Error     float64  `json:"error"`
	Evidence  Evidence `json:"evidence"`
	MinRadius float64  `json:"minRadius"`
	// Corners counts a polyline's corners too sharp for a swept tube to
	// follow; they are left out of MinRadius.
	Corners   int  `json:"corners"`
	Base      bool `json:"base"`
	Component int  `json:"component"`
}

// ComponentReport is one piece of the mesh and what it holds. Joint marks the
// part made of several paths' last turns, where they meet: it holds no member
// of its own.
type ComponentReport struct {
	Members []int   `json:"members"`
	Base    bool    `json:"base"`
	Volume  float64 `json:"volume"`
	Joint   bool    `json:"joint,omitempty"`
}

// FlightReport is one replayed trajectory, or one pursuer's path: its seed, or
// its place in the chase, numbered from 1, the
// interval printed, how the whole run ended and whether the interval reaches
// that, and the solver's own error in millimeters. Parts is the time past
// which that error passes the path error, the interval's end if it never
// does, and Known the last time it was estimated.
type FlightReport struct {
	Seed   int                   `json:"seed"`
	Start  float64               `json:"start"`
	End    float64               `json:"end"`
	Stop   engine3.TrajectoryEnd `json:"stop"`
	Final  bool                  `json:"final"`
	Solver float64               `json:"solver"`
	Parts  float64               `json:"parts"`
	Known  float64               `json:"known"`
}

// PathMarker is a place to show: a failed or narrow check at a point.
type PathMarker struct {
	Kind    string     `json:"kind"`
	At      [3]float64 `json:"at"`
	Members []int      `json:"members"`
	Detail  string     `json:"detail"`
}

// PathStats is the work a build did and what it took.
type PathStats struct {
	Samples      int     `json:"samples"`
	Candidates   int     `json:"candidates"`
	Blocks       int     `json:"blocks"`
	Nodes        int     `json:"nodes"`
	Evaluations  int     `json:"evaluations"`
	Triangles    int     `json:"triangles"`
	Vertices     int     `json:"vertices"`
	PairTests    int     `json:"pairTests"`
	RayTests     int     `json:"rayTests"`
	GapTests     int     `json:"gapTests"`
	PackageBytes int     `json:"packageBytes"`
	Milliseconds float64 `json:"milliseconds"`
	Phases       Phases  `json:"phases"`
	Memory       uint64  `json:"memory"`
}

// Phases are the build's milliseconds by step.
type Phases struct {
	Sample, Paths, Build, Validate, Package float64
}

// PathSolid is a prepared path solid.
type PathSolid struct {
	Validated  bool               `json:"validated"`
	Checks     []CheckItem        `json:"checks"`
	Mesh       Report             `json:"mesh"`
	Members    []MemberReport     `json:"members"`
	Excluded   []string           `json:"excluded"`
	Sources    []PathSourceReport `json:"sources"`
	Components []ComponentReport  `json:"components"`
	Markers    []PathMarker       `json:"markers"`
	Policy     string             `json:"policy"`
	Scale      float64            `json:"scale"`
	Radius     float64            `json:"radius"`
	Grid       float64            `json:"grid"`
	Sides      int                `json:"sides"`
	BaseRadius float64            `json:"baseRadius"`
	// BaseCenter is the disk's center, the origin unless it keeps to its
	// feet.
	BaseCenter [2]float64 `json:"baseCenter"`
	// Offset places the source: millimeters = world × Scale + Offset.
	Offset   [3]float64       `json:"offset"`
	Settings PathSolidRequest `json:"settings"`
	Stats    PathStats        `json:"stats"`
	Solid    *Mesh            `json:"-"`
	// Parts holds each triangle's component.
	Parts   []int32 `json:"-"`
	Package []byte  `json:"-"`
	// Separate is the separate print's report; PiecePackages holds each
	// piece's own file, in its order. Package then holds every piece as
	// its own object, or is empty when they cannot share the bed.
	Separate      *SeparateReport `json:"separate,omitempty"`
	PiecePackages [][]byte        `json:"-"`
	// Framework is a framework source's provenance.
	Framework *FrameworkReport `json:"framework,omitempty"`
	// Family is what a family source became.
	Family *FamilyReport `json:"family,omitempty"`
	// Chase is what a pursuit's paths became.
	Chase *PathChase `json:"chase,omitempty"`
	// Flights are a field's trajectories, or a chase's paths, as they were
	// replayed, one per member, and Stand how they stand on the disk, an
	// estimate.
	Flights []FlightReport `json:"flights,omitempty"`
	Stand   *StandReport   `json:"stand,omitempty"`
	members []*member
	rods    []*Mesh
	// contacts are the places the tubes sink into the disk.
	contacts [][3]float64
}

// ParsePathSolidRequest reads a request strictly: one value, no unknown
// fields, at most MaxRequestBytes, and versions it supports.
func ParsePathSolidRequest(data []byte) (PathSolidRequest, error) {
	var q PathSolidRequest
	if len(data) > MaxPathRequestBytes {
		return q, fmt.Errorf("the path settings are too large: at most %s bytes", grouped(MaxPathRequestBytes))
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&q); err != nil {
		return q, fmt.Errorf("the path settings cannot be read: %w", err)
	}
	if d.More() {
		return q, errors.New("the path settings must be one set of settings")
	}
	if q.Version != 0 && q.Version != PathSettingsVersion {
		return q, &FieldError{"version", fmt.Sprintf("Path settings version %d is not supported; this version reads version %d.", q.Version, PathSettingsVersion)}
	}
	q.Version = PathSettingsVersion
	return q, nil
}

// MaxPathRequestBytes bounds a path request's JSON: room for polylines
// of DefaultPathLimits.Samples points.
const MaxPathRequestBytes = 16 << 20

func within(v, lo, hi float64) bool { return !math.IsNaN(v) && v >= lo && v <= hi }

// PathCase is a corpus case and whether it validates.
type PathCase struct {
	Name      string           `json:"name"`
	Label     string           `json:"label"`
	Detail    string           `json:"detail"`
	Request   PathSolidRequest `json:"request"`
	Validated bool             `json:"validated"`
	// Fixture marks a plain shape kept for evidence, not offered as art.
	Fixture bool `json:"fixture,omitempty"`
}
