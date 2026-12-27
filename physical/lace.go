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
	"time"

	"tangentgarden/engine"
)

// The rim policies: what happens where the lace's lines and gaps become
// too fine for the profile.
const (
	// RimMotif keeps whole tiles, largest first, while every gap or web
	// holds the profile's minimum; the lace ends tile by tile.
	RimMotif = "motif"
	// RimClean cuts the lace at a circle joined to a frame band, leaving a
	// plain border to the plaque's edge.
	RimClean = "rim"
	// RimCrop enlarges a disk of the lace about its center to the plaque,
	// framed at the plaque's edge.
	RimCrop = "crop"
)

// The shapes: a flat round plaque, or a hollow hemispherical bowl.
const (
	ShapeDisk = "disk"
	ShapeBowl = "bowl"
)

// BowlChord is a bowl's chord budget in millimeters: no point of a flat
// triangle strays farther from the surface it stands for, as measured at
// its edges' midpoints and centroid. It is a tenth of the 0.2 mm layer
// the default profiles' standard process slices.
const BowlChord = 0.02

// A slope's insets, in millimeters (Slope): every side's least, a share
// of the grid step that keeps the two outlines apart; the greatest run,
// as a multiple of the relief and at most slopeReach. Longer runs, where
// the shell itself nears the limit, made broad feet that bought little.
const (
	slopeLeast = 0.1
	slopeMost  = 2.0
	slopeReach = 8.0
	// slopeMargin is how far inside the limit, in degrees, a slope is
	// built, for the contour's sampling: its faces then stay within it.
	slopeMargin = 3.0
)

// SettingsVersion is the version of the settings a package records.
const SettingsVersion = 1

// LaceSolidRequest asks for a plaque made from a lace study.
//
//   - Lace is the source: its generation settings and static isometry.
//     The view window and zoom detail are ignored, so the camera never
//     changes the solid; only Rim and Clip choose what is kept.
//   - Diameter is the plaque's, 10–300 mm.
//   - Clip is in model units (the rim is 1): the crop's radius,
//     0.05–0.95, or the clean rim's, 0.05–0.98, where 0 chooses it from
//     the whole-motif cutoff.
//   - Border is the plain margin around the lace for the motif cutoff and
//     the clean rim, 0 for the profile's wall or the line, whichever is
//     wider; at most 20 mm.
//   - Grid is the field's step, 0.05–1 mm, 0 for 0.2 mm.
type LaceSolidRequest struct {
	Version  int                `json:"version"`
	Lace     engine.LaceRequest `json:"lace"`
	Diameter float64            `json:"diameter"`
	Design   Design             `json:"design"`
	Rim      string             `json:"rim"`
	Clip     float64            `json:"clip,omitempty"`
	Border   float64            `json:"border,omitempty"`
	Grid     float64            `json:"grid,omitempty"`
	// Lines chooses what the plan is made of: the motif (the default),
	// the tile sides, or both.
	Lines   string  `json:"lines,omitempty"`
	Profile Profile `json:"profile"`
	// Shape is the disk (the default, also when empty) or a bowl: the
	// same lace on a hollow hemisphere, open at its mouth (BuildLaceSolid).
	// Diameter is then the outside at the lip. Band is the plain band
	// above the lip, in millimeters along the design sphere, 0 for the
	// profile's wall or the line, whichever is wider; at most a third of
	// the quarter meridian. Lip is the lip's width, from the cavity out,
	// at least the full wall (floor and relief) and at most 20 mm more; 0
	// for the full wall or the profile's wall, whichever is wider. Wider
	// than the full wall, the band's outside flares toward it. Neither
	// applies to a disk.
	Shape string  `json:"shape,omitempty"`
	Band  float64 `json:"band,omitempty"`
	Lip   float64 `json:"lip,omitempty"`
	// Foot is a bowl's flat foot, its diameter in millimeters, 0 for
	// none: a plane cuts the outside flat across that diameter, lace
	// crossing it cut flush, and the cavity's bottom is flat a full wall
	// above it, so the wall is nowhere thinner. Stand is how it prints: on
	// its lip ("" or "lip"), mouth down, or on its foot ("foot"), mouth
	// up, which needs a foot. Neither applies to a disk.
	Foot  float64 `json:"foot,omitempty"`
	Stand string  `json:"stand,omitempty"`
	// Slope is a bowl's overhang limit, in degrees from vertical, 20–80, 0
	// for none: every side of the relief that would face down more steeply
	// as the bowl stands slopes instead, its foot reaching out from the
	// plan's outline (Slope). It never applies to a disk.
	Slope float64 `json:"slope,omitempty"`
	// Mount is a hidden seat cut into a disk's back (#759), as a planar
	// relief's (docs/mathematics.md, A hidden keyhole seat). A bowl,
	// openwork and a face-down disk keep a flat back.
	Mount *Mount `json:"mount,omitempty"`
	// Eye is a hanging eye grown from an openwork disk's rim (#764,
	// physical/eye.go): a tab above it, or a hole through its widened
	// frame. Absent, the disk is as it was.
	Eye *Eye `json:"eye,omitempty"`
	// Grade raises a disk's lines by distance, generation or neighbor (#779,
	// physical/grade.go). Absent, they stand at one height.
	Grade *Grade `json:"grade,omitempty"`
}

// The ways a bowl stands to print.
const (
	StandLip  = "lip"
	StandFoot = "foot"
)

// The line choices.
const (
	LinesMotif = "motif"
	LinesSides = "sides"
	LinesBoth  = "both"
)

// LaceSource is what the source patch was, before any physical cutoff.
type LaceSource struct {
	Tiles       int     `json:"tiles"`
	Strokes     int     `json:"strokes"`
	Pieces      int     `json:"pieces"`
	BeyondDepth int     `json:"beyondDepth"`
	NearRim     int     `json:"nearRim"`
	Stopped     string  `json:"stopped"`
	Pending     int     `json:"pending"`
	Coverage    float64 `json:"coverage"`
}

// LaceCutoff is what the physical policy kept. Reason is "manufacturing"
// when tiles were left out for the profile, "clip" when a circle cut the
// lace, and "source" when the patch itself ends first. Radius is in model
// units: where the first left-out tile begins, the clip, or the source's
// farthest stroke.
type LaceCutoff struct {
	Admitted int     `json:"admitted"`
	Tiles    []int   `json:"tiles"`
	Reason   string  `json:"reason"`
	Radius   float64 `json:"radius"`
	Rounds   int     `json:"rounds"`
	// Unresolved counts kept tiles too small for the grid, which a clean
	// rim or crop can keep; the motif cutoff never does.
	Unresolved   int     `json:"unresolved"`
	FailedRounds int     `json:"failedRounds"`
	LeastScale   float64 `json:"leastScale"`
}

// LaceStats are the work and storage one preparation used.
type LaceStats struct {
	Strokes      int                `json:"strokes"`
	Nodes        int                `json:"nodes"`
	Evaluations  int                `json:"evaluations"`
	Vertices     int                `json:"vertices"`
	Triangles    int                `json:"triangles"`
	PairTests    int                `json:"pairTests"`
	MeshBytes    int                `json:"meshBytes"`
	PackageBytes int                `json:"packageBytes"`
	WorkingBytes int                `json:"workingBytes"`
	Millis       map[string]float64 `json:"millis"`
	// Deviation is the farthest a contour vertex lies from the exact
	// boundary, in millimeters, measured at every vertex; Chord the
	// plaque polygon's greatest distance inside its circle.
	Deviation float64 `json:"deviation"`
	// Memory is the Go runtime's memory obtained from the system, set by
	// the WebAssembly bridge after a build: there it only grows, so it is
	// the peak.
	Memory uint64 `json:"memory,omitempty"`
	// Specks counts pieces under a grid step that Clean filled.
	Specks int     `json:"specks"`
	Chord  float64 `json:"chord"`
}

// LaceSolid is a prepared plaque.
type LaceSolid struct {
	Validated bool        `json:"validated"`
	Checks    []CheckItem `json:"checks"`
	Mesh      Report      `json:"mesh"`
	Cells     CellReport  `json:"cells"`
	Problems  []Cell      `json:"problems"`
	Narrow    []float64   `json:"narrow"`
	FusedAt   []float64   `json:"fusedAt"`
	Source    LaceSource  `json:"source"`
	Cutoff    LaceCutoff  `json:"cutoff"`
	Stats     LaceStats   `json:"stats"`
	// Scale is millimeters per model unit; Clip the clip circle in model
	// units, 0 for none; Radius the plaque's.
	Scale  float64 `json:"scale"`
	Clip   float64 `json:"clip"`
	Radius float64 `json:"radius"`
	Levels Levels  `json:"levels"`
	// FaceDown says the solid was turned over (Mesh.TurnOver): its top
	// view undoes the turn.
	FaceDown bool `json:"faceDown"`
	// Grid is the step used, chosen when the request left it automatic.
	Grid float64 `json:"grid"`
	// Simplified is what removing features below the minimums changed.
	Simplified   SimplifyReport `json:"simplified"`
	SimplifiedAt []float64      `json:"simplifiedAt"`
	// Bowl describes a bowl; nil for a disk. Every position above is then
	// planar, on the plane of its design sphere.
	Bowl *BowlReport `json:"bowl,omitempty"`
	// Keyhole is the hidden seat, when the request has one.
	Keyhole *KeyholeReport `json:"keyhole,omitempty"`
	// Eye is the hanging eye, when the request has one.
	Eye *EyeReport `json:"eye,omitempty"`
	// Grade is what raising the lines did, when the request asks for it; the
	// plan's level is then the low rise's.
	Grade *GradeReport `json:"grade,omitempty"`

	Solid   *Mesh  `json:"-"`
	Package []byte `json:"-"`
	// Fitting is a bonded hanger's parts as their own package (#763).
	Fitting []byte `json:"-"`
	// Settings are the package's tg:settings, which a detail's file
	// carries too (CutDetail).
	Settings json.RawMessage `json:"settings"`
	scales   []float64
}

func (q *LaceSolidRequest) validate() error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	in := func(v, lo, hi float64) bool { return v >= lo && v <= hi }
	if q.Version != 0 && q.Version != SettingsVersion {
		return bad("version", fmt.Sprintf("Plaque settings version %d is not supported; this version of Tangent Garden reads version %d.", q.Version, SettingsVersion))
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
	switch q.Rim {
	case RimMotif:
	case RimClean:
		if q.Clip != 0 && !in(q.Clip, 0.05, 0.98) {
			return bad("clip", "The rim's radius must be 0.05–0.98 of the disk, or automatic.")
		}
	case RimCrop:
		if !in(q.Clip, 0.05, 0.95) {
			return bad("clip", "The crop's radius must be 0.05–0.95 of the disk.")
		}
	default:
		return bad("rim", "Choose whole tiles, a clean rim or a crop.")
	}
	if q.Border != 0 && !(q.Border > 0 && q.Border <= 20) {
		return bad("border", "Border must be above 0 and at most 20 mm.")
	}
	if q.Grid != 0 && !in(q.Grid, 0.05, 1) {
		return bad("grid", "Grid step must be 0.05–1 mm, or automatic.")
	}
	switch q.Lines {
	case "", LinesMotif, LinesSides, LinesBoth:
	default:
		return bad("lines", "Choose the motif, the tile sides or both.")
	}
	if err := q.eyeRefusal(); err != nil {
		return err
	}
	switch q.Shape {
	case "", ShapeDisk:
		if q.Band != 0 {
			return bad("band", "A plain band belongs to a bowl.")
		}
		if q.Lip != 0 {
			return bad("lip", "A lip belongs to a bowl.")
		}
		if q.Foot != 0 || q.Stand != "" {
			return bad("foot", "A foot belongs to a bowl.")
		}
		if q.Slope != 0 {
			return bad("slope", "An overhang limit belongs to a bowl.")
		}
	case ShapeBowl:
		if q.Mount != nil {
			return bad("mount", "A bowl keeps its curved wall: a hidden seat needs a flat back. Choose a disk, or keep the back flat.")
		}
		if err := q.Profile.Validate(); err != nil {
			return err
		}
		if q.Grade != nil {
			if err := q.Grade.validate(q); err != nil {
				return err
			}
		}
		wall := q.Design.Floor + q.Design.Relief
		band := q.bandHeight()
		if q.Lip != 0 && !(q.Lip >= band && q.Lip <= band+20) {
			return bad("lip", fmt.Sprintf("Lip must be the band's %s mm to 20 mm more, or automatic.", strconv.FormatFloat(band, 'f', -1, 64)))
		}
		lip := q.Lip
		if lip == 0 {
			lip = q.bowlLip()
		}
		inner := q.Diameter/2 - lip
		if !(inner >= 5) {
			if q.Lip == 0 && band > bandLevel(q.Design) {
				return bad("diameter", "The bowl's lip, as wide as the high rise, leaves less than a 10 mm opening: enlarge the bowl, or lower the high rise.")
			}
			return bad("diameter", "The bowl's lip leaves less than a 10 mm opening: enlarge it, or thin the lip or the wall.")
		}
		quarter := (inner + q.Design.Floor) * math.Pi / 2
		if q.Band != 0 && !(q.Band > 0 && q.Band <= quarter/3) {
			return bad("band", fmt.Sprintf("Band must be above 0 and at most %s mm here, a third of the way to the crown, or automatic.", strconv.FormatFloat(math.Floor(quarter/3*10)/10, 'f', -1, 64)))
		}
		if q.Design.FaceDown {
			return bad("design.faceDown", "A bowl prints on its lip or its foot: choose how it stands.")
		}
		// The cavity's flat bottom must stay a rounded edge above the lip's
		// plane: the cut at least the wall, the edge and a millimeter up.
		out, up := inner+bandLevel(q.Design), wall+footFillet+1
		most := 0.0
		if out > up {
			most = math.Floor(2 * math.Sqrt(out*out-up*up))
		}
		if q.Foot != 0 && !(q.Foot >= footMinimum && q.Foot <= most) {
			if most < footMinimum {
				return bad("foot", "This bowl is too small for a foot.")
			}
			return bad("foot", fmt.Sprintf("Foot must be %s–%s mm here, or none.", strconv.FormatFloat(footMinimum, 'f', -1, 64), strconv.FormatFloat(most, 'f', -1, 64)))
		}
		if q.Slope != 0 && !(q.Slope >= 20 && q.Slope <= 80) {
			return bad("slope", "Overhang limit must be 20–80°, or none.")
		}
		switch q.Stand {
		case "", StandLip:
		case StandFoot:
			if q.Foot == 0 {
				return bad("stand", "A bowl stands on its foot only when it has one.")
			}
		default:
			return bad("stand", "Choose its lip or its foot.")
		}
	default:
		return bad("shape", "Choose a disk or a bowl.")
	}
	if err := mountRefusal(q.Mount, q.Design); err != nil {
		return err
	}
	if q.Grade != nil {
		if err := q.Grade.validate(q); err != nil {
			return err
		}
	}
	return q.Profile.Validate()
}

// laceStrokes reads the patch's motif strokes in millimeters, with each
// tile's scale |T'(0)| = 1/|a|², the stroke ranges of each tile and the
// source piece of each stroke: strokes whose ends meet share a piece.
func laceStrokes(res *engine.LaceResult, scale, half float64, lines string) (strokes []Stroke, first []int, piece []int32, scales []float64, pieces int) {
	n := len(res.Center)
	per, sides := 0, 0
	if res.ArcFirst == nil && n > 0 {
		per = len(res.ArcStart) / n
	}
	if n > 0 {
		sides = len(res.Sides) / n
	}
	motif := lines != LinesSides
	withSides := lines == LinesSides || lines == LinesBoth
	first = make([]int, n+1)
	scales = make([]float64, n)
	for i := range n {
		t := res.Transform[i]
		scales[i] = 1 / (t[0]*t[0] + t[1]*t[1])
		lo, hi := i*per, (i+1)*per
		if res.ArcFirst != nil {
			lo, hi = int(res.ArcFirst[i]), int(res.ArcFirst[i+1])
		}
		first[i] = len(strokes)
		v := func(p engine.Vec) complex128 { return complex(p.X*scale, p.Y*scale) }
		for k := lo; k < hi && motif; k++ {
			strokes = append(strokes, Stroke{
				A: v(res.ArcStart[k]), B: v(res.ArcEnd[k]), C: v(res.ArcCenter[k]),
				R: res.ArcRadius[k] * scale, Straight: res.ArcStraight[k], Half: half, Tile: i,
			})
		}
		// The tile's sides, each a geodesic between two of its corners;
		// a side shared by two tiles is a stroke of each.
		for k := 0; k < sides && withSides; k++ {
			e := int(res.Sides[sides*i+k])
			strokes = append(strokes, Stroke{
				A: v(res.Vertex[int(res.EdgeA[e])]), B: v(res.Vertex[int(res.EdgeB[e])]), C: v(res.EdgeCenter[e]),
				R: res.EdgeRadius[e] * scale, Straight: res.EdgeStraight[e], Half: half, Tile: i,
			})
		}
	}
	first[n] = len(strokes)
	// Pieces: union strokes whose ends agree within a micrometer.
	parent := make([]int32, len(strokes))
	for i := range parent {
		parent[i] = int32(i)
	}
	var find func(int32) int32
	find = func(x int32) int32 {
		for parent[x] != x {
			parent[x] = parent[parent[x]]
			x = parent[x]
		}
		return x
	}
	const q = 1e-3
	ends := map[[2]int64][]int32{}
	for s, st := range strokes {
		for _, p := range []complex128{st.A, st.B} {
			kx, ky := int64(math.Floor(real(p)/q)), int64(math.Floor(imag(p)/q))
			for dx := int64(-1); dx <= 1; dx++ {
				for dy := int64(-1); dy <= 1; dy++ {
					for _, o := range ends[[2]int64{kx + dx, ky + dy}] {
						other := strokes[o]
						if cmplx.Abs(other.A-p) < q || cmplx.Abs(other.B-p) < q {
							parent[find(int32(s))] = find(o)
						}
					}
				}
			}
			ends[[2]int64{kx, ky}] = append(ends[[2]int64{kx, ky}], int32(s))
		}
	}
	ids := map[int32]int32{}
	piece = make([]int32, len(strokes))
	for s := range strokes {
		r := find(int32(s))
		if _, ok := ids[r]; !ok {
			ids[r] = int32(len(ids))
		}
		piece[s] = ids[r]
	}
	return strokes, first, piece, scales, len(ids)
}

// bowlLip is a bowl's automatic lip: the full wall, or the profile's
// wall when that is wider, so that the ring it stands on holds it.
func (q *LaceSolidRequest) bowlLip() float64 {
	return math.Max(q.bandHeight(), WallNeed(q.Profile))
}

// bandHeight is the height the plain band reaches toward the lip. Openwork's
// carries the lace, so where heights follow a distance it has the one the
// source's ideal boundary has, infinitely far (#780).
func (q *LaceSolidRequest) bandHeight() float64 {
	if g := q.Grade; g != nil && g.By == GradeDistance && g.Order == OrderUp && q.Design.Openwork() {
		return g.High
	}
	return bandLevel(q.Design)
}

// bandLevel is the height of a bowl's plain band above its cavity, and of
// the surface its foot cuts: the shell's outside, raised with a floor; the
// lines' tops, raised openwork, where the band holds the lace; the slab's
// top, recessed.
func bandLevel(d Design) float64 {
	if d.Treatment != Recessed && d.Floor > 0 {
		return d.Floor
	}
	return d.Floor + d.Relief
}

// BuildLaceSolid prepares a plaque from a lace study: it scales the
// source's strokes to millimeters, chooses what to keep by the rim policy,
// builds the solid, checks it as a mesh and against the profile, and
// writes the 3MF package.
func BuildLaceSolid(q LaceSolidRequest, lim Limits) (*LaceSolid, error) {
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
	q.Lace.Window, q.Lace.MinRadius = nil, 0
	// A seat grows the floor to its backing; the settings keep the floor
	// asked for.
	flat := q.Design.Floor
	q.Design.Floor = seatFloor(q.Mount, flat)
	// An automatic grid step is 0.2 mm, or the least that keeps the field
	// within its node ceiling.
	// R is the plaque's planar radius. A bowl's plan is drawn on the plane
	// of its design sphere (Sphere), the disk of radius 2·Rd, measured on
	// that sphere: plaque is its edge as the plan measures it, the
	// equator's quarter meridian.
	R := q.Diameter / 2
	plaque := R
	bowl := q.Shape == ShapeBowl
	var sp *Sphere
	var wrap Wrap
	wall := q.Design.Floor + q.Design.Relief
	if bowl {
		if q.Lip == 0 {
			q.Lip = q.bowlLip()
		}
		inner := q.Diameter/2 - q.Lip
		level := bandLevel(q.Design)
		w, err := NewWrap(inner, q.Design.Floor, wall, level, q.Foot, BowlChord)
		if err != nil {
			return nil, &FieldError{"foot", "The foot leaves no room for the bowl's side: make it narrower."}
		}
		wrap = w
		sp = &wrap.Sphere
		R, plaque = 2*sp.R, sp.R*math.Pi/2
		if q.Band == 0 {
			q.Band = math.Max(WallNeed(q.Profile), q.Design.Line)
		}
		// The foot's cut must stop short of the band.
		if q.Foot > 0 && sp.R*math.Asin(q.Foot/2/(inner+level)) >= plaque-q.Band {
			return nil, &FieldError{"foot", "The foot reaches the band: narrow one of them."}
		}
		wrap.Flare, wrap.BandTop, wrap.Top = q.Lip-level, plaque-q.Band, wall
	}
	// rad is a planar radius as the plan measures it; the identity on a
	// disk.
	rad := func(r float64) float64 {
		if sp == nil {
			return r
		}
		return sp.Radial(r)
	}
	if q.Grid == 0 {
		h := 0.2
		for n := int(math.Ceil(2*R/h)) + 5; n*n > lim.Nodes; n = int(math.Ceil(2*R/h)) + 5 {
			h *= 1.05
		}
		s0 := math.Round(h*1000) / 1000
		if n := int(math.Ceil(2*R/s0)) + 5; n*n > lim.Nodes {
			s0 += 0.001
		}
		q.Grid = s0
	}
	if q.Border == 0 && !bowl {
		q.Border = math.Max(q.Profile.Wall, q.Design.Line)
	}
	res, err := engine.ComputeLace(q.Lace)
	if err != nil {
		return nil, err
	}
	var rise *laceRise
	if q.Grade != nil {
		if rise, err = readGrade(q.Grade, &res); err != nil {
			return nil, err
		}
		rise.shell = sp
	}
	lap("lace")
	line, half := q.Design.Line, q.Design.Line/2
	need := q.Design.CellNeed(q.Profile)
	wallNeed, gapNeed := WallNeed(q.Profile), GapNeed(q.Profile)
	h := q.Grid
	s := &LaceSolid{Radius: R, Levels: q.Design.Levels(), Grid: q.Grid}
	// The frame: raised, a band of the line's width joining the cut lace;
	// recessed, the slab's own material at full height, at least a wall
	// wide, so that the plaque sits flat when turned over.
	frame := line
	if q.Design.Treatment == Recessed {
		// A grid step over the wall, so that sampling never finds the
		// frame itself narrower than the wall.
		frame = math.Max(line, wallNeed+q.Grid)
	}
	// A hole in the rim widens the frame to hold it.
	rimEye := q.Eye != nil && q.Eye.Style == EyeRim
	if rimEye {
		frame = q.eyeBand()
	}
	openwork := q.Design.Treatment != Recessed && q.Design.Floor == 0
	// A raised bowl's clean rim or crop frame, a line wide, fits below the
	// band, as a disk's fits inside its border.
	bowlFrame := 0.0
	if bowl && q.Design.Treatment != Recessed && !openwork && q.Rim != RimMotif {
		bowlFrame = line
	}
	switch {
	case bowl && q.Rim == RimCrop:
		s.Scale = sp.Planar(wrap.BandTop-bowlFrame) / q.Clip
	case bowl:
		// The lace's rim circle at the band's top.
		s.Scale = sp.Planar(wrap.BandTop)
	case q.Rim == RimCrop:
		s.Scale = (R - frame) / q.Clip
	default:
		s.Scale = R - q.Border
	}
	if bowl {
		s.Radius = q.Diameter / 2
	}
	// cut is a bowl's plan cut at the geodesic radius rho, framed when
	// framed (a clean rim or crop): raised with a floor, the lace inside
	// it, framed by a line as a disk's is, the shell plain beyond; raised
	// openwork, the lace joined to a band of the lines' height from rho to
	// the lip, which holds it; recessed, the grooves inside it, the slab at
	// full height beyond.
	cut := func(p Plan, rho float64, framed bool) Plan {
		p.Sphere = sp
		switch {
		case q.Design.Treatment == Recessed:
			p.Clip, p.Outer, p.Plaque = rho, rho, plaque
		case openwork:
			p.Clip, p.Frame, p.Outer, p.Plaque = rho, 2*(plaque-rho)+4*q.Grid, plaque, plaque
		case framed:
			p.Clip, p.Frame, p.Outer, p.Plaque = rho, line, rho+line, plaque
		default:
			p.Clip, p.Outer, p.Plaque = rho, rho, plaque
		}
		return p
	}
	if !(s.Scale > 4*h) {
		return nil, &FieldError{"border", "The border leaves no room for the lace."}
	}
	strokes, first, piece, scales, pieces := laceStrokes(&res, s.Scale, half, q.Lines)
	s.scales = scales
	s.Source = LaceSource{
		Tiles: len(res.Center), Strokes: len(strokes), Pieces: pieces,
		BeyondDepth: res.Omitted.Depth, NearRim: res.Omitted.Precision,
		Stopped: res.Stopped, Pending: res.Pending, Coverage: res.Coverage.Radius,
	}
	if len(strokes) > lim.Strokes {
		return nil, limitError{"number of strokes"}
	}
	cap := math.Max(need, math.Max(wallNeed, gapNeed))/2 + 2*h
	var evaluations int
	// gather is the plan of the given tiles' strokes, with each stroke's
	// piece.
	gather := func(tiles []int) ([]Stroke, []int32) {
		var out []Stroke
		var comp []int32
		for _, i := range tiles {
			out = append(out, strokes[first[i]:first[i+1]]...)
			comp = append(comp, piece[first[i]:first[i+1]]...)
		}
		return out, comp
	}
	nearest := func(i int) float64 {
		d := math.Inf(1)
		for _, st := range strokes[first[i]:first[i+1]] {
			d = math.Min(d, st.Distance(0))
		}
		return d
	}
	// A tile is resolved when the grid spans its fundamental triangle's
	// incircle at least twice; smaller tiles are left out before any
	// check, since the grid could not show their cells.
	inradius := triangleInradius(&res)
	resolved := func(i int) bool { return scales[i]*s.Scale*inradius >= 2*h }
	all := make([]int, len(res.Center))
	for i := range all {
		all[i] = i
	}
	// motif runs the whole-motif cutoff: tiles inside the lace's disk,
	// then, while a cell fails or separate pieces fuse, every tile no
	// larger than the largest of the smallest tiles around each failure
	// is left out.
	motif := func() ([]int, error) {
		var kept []int
		for _, i := range all {
			ok := resolved(i)
			for _, st := range strokes[first[i]:first[i+1]] {
				if rad(farthest(st))+st.Half > rad(s.Scale) {
					ok = false
				}
			}
			if ok {
				kept = append(kept, i)
			}
		}
		for {
			if len(kept) == 0 {
				fewer := ""
				if q.Lines == LinesBoth {
					fewer = " draw the motif or the tile sides alone,"
				}
				return nil, fmt.Errorf("At %g mm with %g mm lines, no whole tile keeps its gaps: enlarge the plaque, narrow the lines,%s or choose a clean rim or crop with Remove features below the minimums.", q.Diameter, line, fewer)
			}
			s.Cutoff.Rounds++
			if s.Cutoff.Rounds > lim.Rounds {
				return nil, fmt.Errorf("the whole-motif cutoff did not settle in %d rounds", lim.Rounds)
			}
			plan, comp := gather(kept)
			p := Plan{Strokes: plan, Outer: s.Scale, Plaque: R}
			if bowl {
				p = cut(Plan{Strokes: plan}, wrap.BandTop, false)
			}
			g, err := Sample(p, h, cap, lim)
			if err != nil {
				return nil, err
			}
			g.Clean()
			evaluations += g.Evaluations
			cells := AnalyzeCells(g, p, comp, need)
			threshold := math.Inf(-1)
			failed := false
			consider := func(tiles []int) {
				failed = true
				least := math.Inf(1)
				for _, t := range tiles {
					least = math.Min(least, scales[t])
				}
				threshold = math.Max(threshold, least)
			}
			for _, c := range cells.Cells {
				if c.Status != CellPass {
					consider(c.Tiles)
				}
			}
			for _, group := range cells.Fused {
				member := map[int32]bool{}
				for _, c := range group {
					member[c] = true
				}
				var tiles []int
				for _, i := range kept {
					if member[piece[first[i]]] {
						tiles = append(tiles, i)
					}
				}
				consider(tiles)
			}
			if !failed {
				return kept, nil
			}
			s.Cutoff.FailedRounds++
			// Each round's grid is garbage now: collect it rather than
			// let rounds pile up before the collector's next turn.
			g, cells = nil, CellReport{}
			runtime.GC()
			var next []int
			for _, i := range kept {
				if scales[i] > threshold {
					next = append(next, i)
				}
			}
			kept = next
		}
	}
	var kept []int
	var plan Plan
	var comp []int32
	base := Base{Radius: R, Segments: circleSegments(R, h)}
	switch {
	case q.Rim == RimMotif:
		if kept, err = motif(); err != nil {
			return nil, err
		}
		plan.Strokes, comp = gather(kept)
		plan.Outer, plan.Plaque = s.Scale, R
		if bowl {
			plan = cut(plan, wrap.BandTop, false)
			base.Framed = openwork
		}
	case bowl:
		// The cut's geodesic radius: the band's top for a crop, the rim's
		// circle, or from the whole-motif cutoff, never above the band.
		rho := wrap.BandTop - bowlFrame
		switch {
		case q.Rim == RimCrop:
			s.Clip = q.Clip
		case q.Clip != 0:
			rho = rad(q.Clip * s.Scale)
			s.Clip = q.Clip
		default:
			whole, err := motif()
			if err != nil {
				return nil, err
			}
			inWhole := map[int]bool{}
			for _, i := range whole {
				inWhole[i] = true
			}
			rho = math.Inf(1)
			far := 0.0
			for _, i := range all {
				if !inWhole[i] {
					rho = math.Min(rho, rad(nearest(i))-half)
				} else {
					for _, st := range strokes[first[i]:first[i+1]] {
						far = math.Max(far, rad(farthest(st))+half)
					}
				}
			}
			if math.IsInf(rho, 1) {
				rho = far + need
			}
			rho = math.Min(rho, wrap.BandTop-bowlFrame)
			s.Clip = sp.Planar(rho) / s.Scale
		}
		if rho > wrap.BandTop-bowlFrame+1e-9 || rho < 4*h {
			return nil, &FieldError{"clip", "The rim leaves no room for the lace above the band."}
		}
		for _, i := range all {
			if rad(nearest(i)) <= rho+half {
				kept = append(kept, i)
			}
		}
		plan.Strokes, comp = gather(kept)
		plan = cut(plan, rho, true)
		base.Framed = openwork
	case q.Rim == RimClean, q.Rim == RimCrop:
		rho := 0.0
		if q.Rim == RimCrop {
			rho = R - frame
			s.Clip = q.Clip
		} else if q.Clip != 0 {
			rho = q.Clip * s.Scale
			s.Clip = q.Clip
		} else {
			// From the whole-motif cutoff: up to the nearest left-out
			// tile's band, or around the whole patch.
			whole, err := motif()
			if err != nil {
				return nil, err
			}
			inWhole := map[int]bool{}
			for _, i := range whole {
				inWhole[i] = true
			}
			rho = math.Inf(1)
			far := 0.0
			for _, i := range all {
				if !inWhole[i] {
					rho = math.Min(rho, nearest(i)-half)
				} else {
					for _, st := range strokes[first[i]:first[i+1]] {
						far = math.Max(far, farthest(st)+half)
					}
				}
			}
			if math.IsInf(rho, 1) {
				rho = far + need
			}
			rho = math.Min(rho, s.Scale-frame)
			s.Clip = rho / s.Scale
		}
		if rimEye && rho+frame > R+1e-9 {
			return nil, &FieldError{"eye.band", fmt.Sprintf("The widened frame passes the plaque's edge: at most %s mm here, or draw the rim in.", mm(R-rho))}
		}
		if rho+frame > R+1e-9 || rho < 4*h {
			return nil, &FieldError{"clip", "The rim leaves no room for its frame inside the plaque."}
		}
		for _, i := range all {
			if nearest(i) <= rho+half {
				kept = append(kept, i)
			}
		}
		plan.Strokes, comp = gather(kept)
		if q.Design.Treatment == Recessed {
			plan.Clip, plan.Outer, plan.Plaque = rho, rho, R
		} else {
			plan.Clip, plan.Frame, plan.Outer, plan.Plaque = rho, frame, rho+frame, R
			base.Framed = q.Rim == RimCrop
		}
	}
	lap("cutoff")
	s.Cutoff.Tiles, s.Cutoff.Admitted = kept, len(kept)
	s.Cutoff.LeastScale = math.Inf(1)
	inKept := map[int]bool{}
	for _, i := range kept {
		inKept[i] = true
		s.Cutoff.LeastScale = math.Min(s.Cutoff.LeastScale, scales[i])
	}
	if len(kept) == 0 {
		s.Cutoff.LeastScale = 0
	}
	switch {
	case q.Rim != RimMotif:
		s.Cutoff.Reason, s.Cutoff.Radius = "clip", s.Clip
	case len(kept) < len(all):
		s.Cutoff.Reason = "manufacturing"
		s.Cutoff.Radius = math.Inf(1)
		for _, i := range all {
			if !inKept[i] {
				s.Cutoff.Radius = math.Min(s.Cutoff.Radius, nearest(i)/s.Scale)
			}
		}
	default:
		s.Cutoff.Reason = "source"
		for _, st := range strokes {
			s.Cutoff.Radius = math.Max(s.Cutoff.Radius, farthest(st)/s.Scale)
		}
	}

	// A sloped relief reads the field as far as a slope's greatest run and
	// the gap beyond it (Slope); the cutoff's rounds never need to.
	var sl *Slope
	if q.Slope > 0 {
		sl = &Slope{
			Limit: (q.Slope - slopeMargin) * math.Pi / 180, Raised: q.Design.Treatment != Recessed,
			Rise: q.Design.Relief, Gap: q.Design.CellNeed(q.Profile),
			Least: slopeLeast * h,
			Frame: sp.Frame, Up: vec3{0, 0, 1},
		}
		if rise != nil {
			sl.Rise = rise.greatest(kept, q.Design.Relief, q.Profile)
		}
		sl.Most = math.Min(slopeMost*sl.Rise, slopeReach)
		if !sl.Raised {
			sl.Gap = q.Design.LineNeed(q.Profile)
		}
		if q.Stand == StandFoot {
			sl.Up = vec3{0, 0, -1}
		}
		cap = math.Max(cap, sl.Most+sl.Gap+2*h)
		// A raised foot may reach past the plan's outer radius by its
		// greatest run, within the plaque: a frame's outer side slopes
		// onto the plain band beyond it. The grid covers that reach, and
		// the foot's clamp (below) keeps within it.
		if sl.Raised {
			plan.Reach = math.Min(plaque, plan.Outer+sl.Most+2*h)
		}
	}
	// A tab reaches past the plan's outer radius by at most the eye's
	// height, and its width beside an axis off the center: the grid
	// covers both.
	var eye eyeShape
	if q.Eye != nil {
		eye = q.eyeShape()
		if q.Eye.Style == EyeTab {
			plan.Reach = math.Max(plan.Reach, plan.Outer+3*eye.outer()+eye.root/2+4*h)
		}
	}
	g, err := Sample(plan, h, cap, lim)
	if err != nil {
		return nil, err
	}
	s.Stats.Specks = g.Clean()
	evaluations += g.Evaluations
	s.Cells = AnalyzeCells(g, plan, comp, need)
	// An automatic clean rim draws in by 3% of its radius while a cell
	// fails against the frame, within the round ceiling.
	for q.Rim == RimClean && q.Clip == 0 && !q.Design.Simplify && (s.Cells.Failed > 0 || s.Cells.Unresolved > 0) {
		s.Cutoff.Rounds++
		s.Cutoff.FailedRounds++
		if s.Cutoff.Rounds > lim.Rounds {
			break
		}
		rho := plan.Clip * 0.97
		if rho < 4*h {
			break
		}
		s.Clip = rho / s.Scale
		if bowl {
			s.Clip = sp.Planar(rho) / s.Scale
		}
		kept = kept[:0]
		for _, i := range all {
			if rad(nearest(i)) <= rho+half {
				kept = append(kept, i)
			}
		}
		plan.Strokes, comp = gather(kept)
		if bowl {
			plan = cut(plan, rho, true)
		} else {
			plan.Clip, plan.Outer = rho, rho+plan.Frame
		}
		if g, err = Sample(plan, h, cap, lim); err != nil {
			return nil, err
		}
		s.Stats.Specks = g.Clean()
		evaluations += g.Evaluations
		s.Cells = AnalyzeCells(g, plan, comp, need)
		runtime.GC()
	}
	if q.Design.Simplify {
		s.Simplified = g.Simplify(q.Design.Treatment != Recessed, wallNeed, gapNeed, plan.Outer, plaque)
		s.Stats.Specks += g.Clean()
		s.Simplified.count(g, s.Cells)
		s.Cells = AnalyzeCells(g, plan, comp, need)
		for _, p := range append(append([]complex128(nil), s.Simplified.Removed...), s.Simplified.Filled...) {
			s.SimplifiedAt = append(s.SimplifiedAt, real(p), imag(p))
		}
	}
	s.Cutoff.Tiles, s.Cutoff.Admitted = kept, len(kept)
	if q.Rim == RimClean {
		s.Cutoff.Radius = s.Clip
	}
	for _, i := range kept {
		if !resolved(i) {
			s.Cutoff.Unresolved++
		}
	}
	lap("cells")
	// The heights' ends come from the tiles kept, before the eye.
	var steps, printed []int
	var edge float64
	var stepped *climbField
	var height func(complex128) float64
	if rise != nil {
		for _, i := range kept {
			for j := first[i]; j < first[i+1]; j++ {
				edge = math.Max(edge, farthest(strokes[j])/s.Scale)
				if q.Grade.By == GradeDistance {
					continue
				}
				// A rim may leave less of a line than the finest wall, sampled.
				step := scrap
				if plan.Clip == 0 || plan.Clip-(plan.fromPole(strokes[j])-half) >= q.Profile.XYDetail+h {
					step = rise.step(&res, i, j-first[i], first[i+1]-first[i], q.Lines)
				}
				steps = append(steps, step)
			}
		}
		// A bowl of whole tiles is cut at its band, past them all.
		if plan.Clip > 0 && !(bowl && q.Rim == RimMotif) {
			edge = plan.planar(plan.Clip) / s.Scale
		}
		high, err := rise.settle(edge, steps, q.Design.Relief, q.Profile)
		for err == nil && q.Design.Simplify && rise.thin(g, plan, steps, q.Design.Levels(), q.Design.Relief, high, gapNeed, R, q.Profile.XYDetail, q.Profile) {
			high, err = rise.settle(edge, steps, q.Design.Relief, q.Profile)
		}
		if err != nil {
			return nil, err
		}
		if steps != nil {
			k := 0
			for _, i := range kept {
				n := first[i+1] - first[i]
				if slices.ContainsFunc(steps[k:k+n], func(s int) bool { return s != scrap }) {
					printed = append(printed, i)
				}
				k += n
			}
		}
		height = rise.top(q.Design.Levels(), high, s.Scale)
		if bowl && plan.Clip > 0 {
			height = heldPast(plan.planar(plan.Clip), height)
		}
		if steps != nil {
			stepped = rise.stepped(plan, steps, q.Design.Levels(), q.Design.Relief, high, gapNeed, R, q.Profile)
			height = func(x complex128) float64 {
				_, z := stepped.winner(x)
				return z
			}
		}
	}
	// The eye joins the lace that survived: after the cutoff and
	// simplifying, which never see it.
	changed := s.Simplified.changed
	var eyeAt complex128
	if q.Eye != nil {
		er, at, tab, mask, err := growEye(g, q, eye, plan, line, R, height)
		if err != nil {
			return nil, err
		}
		if s.Eye, eyeAt = er, at; stepped != nil {
			stepped.eye = tab
		}
		if changed == nil {
			changed = mask
		} else {
			for k, c := range mask {
				changed[k] = changed[k] || c
			}
		}
		s.Stats.Specks += g.Clean()
		lap("eye")
	}
	cs, err := g.Contour(lim)
	if err != nil {
		return nil, err
	}
	s.Stats.Deviation = deviation(g, plan, cs, changed)
	if s.Eye != nil {
		e := s.Eye
		e.Through, e.Hole, e.Least, e.Roots = measureEye(cs, eyeAt, eye.opening, eye.right())
		if q.Eye.Style == EyeTab && !base.Framed {
			// Openwork draws no plaque polygon: the outline only has to
			// enclose the tab.
			base.Radius = math.Max(R, cmplx.Abs(eyeAt)+eye.outer()+2*h)
			base.Segments = circleSegments(base.Radius, h)
		}
	}
	// The sloped relief's foot: raised, within the plaque's edge (openwork's
	// band reaches that edge, and the foot's outline keeps it there
	// exactly); recessed, within the grooves. The nearest strokes are done
	// with: let them go before the slope's arrays.
	var foot *Contours
	var slope SlopeStats
	if sl != nil {
		switch {
		case !sl.Raised:
		case openwork:
			sl.Clamp, sl.ClampFrom = plan.Outer, plan.Outer
		default:
			sl.Clamp, sl.ClampFrom = math.Min(plaque-math.Min(2*h, (plaque-plan.Outer)/2), plan.Reach), plan.Outer
		}
		if rise != nil {
			// The top just inside a side, from the bottom of the relief.
			sl.Rises = func(p, d complex128) float64 { return height(p-d*complex(h/2, 0)) - s.Levels.Rest }
		}
		g.Near = nil
		runtime.GC()
		gb := *g
		gb.F, slope = g.SlopeFoot(cs, *sl)
		runtime.GC()
		if foot, err = gb.Contour(lim); err != nil {
			return nil, err
		}
	}
	s.Stats.Nodes = g.NX * g.NY
	// A bowl's flat faces are split to follow its wrap.
	refine := func(pts []complex128, tris [][3]int32, z float64) ([]complex128, [][3]int32, error) {
		return wrap.refineFace(pts, tris, z, lim)
	}
	var m *Mesh
	if stepped != nil {
		if q.Design.Simplify {
			stepped.clears = q.Profile.XYDetail
		}
		if bowl {
			stepped.refine, stepped.foot = refine, foot
			if base.Framed {
				stepped.edge = R
			}
		}
		if m, s.Grade, err = rise.steppedLace(stepped, g, base, q.Design.Levels().Rest, q.Profile, lim); err != nil {
			return nil, err
		}
	}
	// The grid is done with: let it go before the mesh's stages, so its
	// arrays and the mesh's never peak together.
	g = nil
	runtime.GC()
	lap("contour")
	if bowl {
		if base.Framed {
			// The plan's outermost loop is the lip's edge: on the circle
			// exactly, so the lip lies on the bed (it moves less than the
			// contour's own deviation).
			best, edge := 0.0, -1
			for i, l := range cs.Loops {
				if a := Area(cs.Points, l); a > best {
					best, edge = a, i
				}
			}
			if edge >= 0 {
				for _, k := range cs.Loops[edge] {
					cs.Points[k] *= complex(R/cmplx.Abs(cs.Points[k]), 0)
				}
			}
		}
		var ws WrapStats
		wrap.radial = rise != nil
		if rise != nil && stepped == nil {
			wrap.grade = &wrapGrade{plan: s.Levels.Plan, lip: q.Lip, top: height, tip: rise.from * complex(s.Scale, 0)}
		}
		switch {
		case stepped != nil:
		case foot != nil:
			m, err = solidifySloped(cs, foot, base, q.Design.Levels(), lim, refine)
		default:
			m, err = solidify(cs, base, q.Design.Levels(), lim, refine)
		}
		if err != nil {
			return nil, err
		}
		if rise != nil {
			if stepped == nil {
				s.Grade = rise.edges(edge)
				cut := edge
				if openwork {
					cut = plan.planar(plan.Clip) / s.Scale // whole tiles end short of the band
				}
				s.Grade.Frame, s.Grade.FrameTo = rise.frame(cut, height, s.Scale)
			}
			end := plan.Clip
			if !openwork {
				end += plan.Frame
			}
			s.Grade.Low, s.Grade.High = shellTops(m, wrap, s.Levels.Plan, end)
		}
		if m, ws, err = WrapBowl(m, wrap, lim); err != nil {
			return nil, err
		}
		if wrap.grade != nil {
			s.Grade.Chord = ws.Chord
		}
		s.Bowl = &BowlReport{Inner: wrap.Inner, Design: sp.R, Lip: q.Lip, Band: q.Band, Flare: wrap.Flare,
			Footprint: 2 * (wrap.Inner + q.Lip), Opening: 2 * wrap.Inner, Chord: BowlChord, Wrap: ws,
			Plain: plaque - plan.Clip, Foot: q.Foot, Stand: StandLip}
		if q.Foot > 0 {
			// The foot: the bowl cut flat, lace and all, its section
			// capped.
			near := 1e-5
			if rise != nil {
				// Lines of different heights cross the plane at every slant,
				// and leave crossings a little farther apart in needles too.
				near = 1e-4
			}
			if m, err = cutBelow(m, wrap.shape.cut, near, lim); err != nil {
				return nil, err
			}
		}
		if q.Stand == StandFoot {
			// Mouth up, the foot's section on the bed: the turn moves the
			// height its vertices share to zero exactly.
			// Every point the cut holds lies on its plane exactly.
			h := wrap.shape.cut
			m.TurnOver(h)
			s.Bowl.Stand, s.Bowl.turn, s.Bowl.Center = StandFoot, h, h
		}
	} else if m == nil {
		if m, err = SolidifyWithin(cs, base, q.Design.Levels(), lim); err != nil {
			return nil, err
		}
		if rise != nil {
			if m, s.Grade, err = rise.smoothLace(m, q.Design.Levels(), height, s.Scale, edge, lim); err != nil {
				return nil, err
			}
		}
	}
	if r := s.Grade; r != nil {
		r.By, r.Order, r.From = q.Grade.By, q.Grade.Order, q.Grade.From
		at := rise.from * complex(s.Scale, 0)
		r.At = [2]float64{real(at), imag(at)}
		if bowl {
			r.Landings = nil // the printer's layers cut across them
		}
		if stepped != nil {
			rise.count(r, printed, func(k int) float64 { return stepped.top(rise.place(k)) })
		}
	}
	if s.Eye != nil {
		s.Eye.hangFrom(m, eye)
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
	cs = nil
	runtime.GC()
	lap("solid")
	s.Mesh = Check(m, lim)
	if s.Bowl != nil {
		s.Bowl.Height = s.Mesh.Max[2]
		var onTop func(p, q, r vec3) bool
		if rise != nil {
			if onTop = rise.onTop(sp, wrap.Inner, height, stepped); s.Bowl.Stand == StandLip {
				s.Bowl.leaned = s.Bowl.topsDown(m, onTop)
			}
		}
		if sl != nil {
			b := s.Bowl
			b.Slope, b.Inset, b.Cells, b.Narrowed = q.Slope, slope.Greatest, slope.Cells, slope.Narrowed
			b.Overhang = b.reliefOverhang(m, sl.Rise, q.Slope*math.Pi/180, onTop)
			b.limitedAt = make([]float64, 0, 3*len(slope.Limited))
			for k, p := range slope.Limited {
				if k >= 20000 {
					break
				}
				b.limitedAt = append(b.limitedAt, real(p), imag(p), math.Min(s.Levels.Plan, s.Levels.Rest)+slope.Spans[k])
			}
		}
	}
	lap("check")
	asked := q
	asked.Design.Floor = flat
	if rise != nil && q.Grade.By == GradeDistance {
		// The distance an automatic one came to, as the grid step is.
		own := *q.Grade
		own.Full = rise.full
		asked.Grade = &own
	}
	settings, err := json.Marshal(asked)
	if err != nil {
		return nil, err
	}
	s.Settings = settings
	var pkg bytes.Buffer
	title := fmt.Sprintf("Hyperbolic lace {%s}, %s, %s mm", res.Tiling, q.Design.Treatment, strconv.FormatFloat(q.Diameter, 'f', -1, 64))
	if bowl {
		title = fmt.Sprintf("Hyperbolic lace {%s}, %s bowl, %s mm", res.Tiling, q.Design.Treatment, strconv.FormatFloat(q.Diameter, 'f', -1, 64))
	}
	if q.Eye != nil {
		title += " with a hanging eye"
	}
	if s.Grade != nil {
		title += map[string]string{GradeDistance: ", raised by distance", GradeGeneration: ", raised by generation", GradeNeighbors: ", neighbors alternating"}[q.Grade.By]
	}
	if err := Write3MF(&pkg, m, PackageInfo{Title: title, Settings: settings,
		Translate: [2]float64{q.Profile.Envelope[0] / 2, q.Profile.Envelope[1] / 2}}, lim); err != nil {
		return nil, err
	}
	s.Package = pkg.Bytes()
	if s.Keyhole != nil && s.Keyhole.Bonded != nil {
		if s.Fitting, err = s.Keyhole.kitPackage(title, settings, q.Profile.Envelope, lim); err != nil {
			return nil, err
		}
	}
	lap("package")

	if s.Grade != nil && s.Grade.steps != nil {
		s.Problems = append(s.Problems, s.Grade.steps.fins...)
	}
	// Highlights for the preview: failing or unresolved cells, narrow
	// gaps and fused pieces, each list bounded.
	for _, c := range s.Cells.Cells {
		// Source cells simplifying filled away were asked for, not failures.
		if q.Design.Simplify && c.Vanished {
			continue
		}
		if c.Status != CellPass && len(s.Problems) < 2000 {
			s.Problems = append(s.Problems, c)
		}
	}
	for k, p := range s.Cells.Narrow {
		// Simplifying replaces the narrow-gap advisory with what it removed.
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
		// Pieces simplifying joined were asked for, not failures.
		if fusedPiece[comp[k]] && !q.Design.Simplify && len(s.FusedAt) < 40000 {
			mp := midpoint(st)
			s.FusedAt = append(s.FusedAt, real(mp), imag(mp))
		}
	}

	s.Stats.Strokes = len(plan.Strokes)
	s.Stats.Evaluations = evaluations
	s.Stats.Vertices = len(m.V) / 3
	s.Stats.Triangles = len(m.T) / 3
	s.Stats.PairTests = s.Mesh.PairTests
	s.Stats.MeshBytes = 8*len(m.V) + 4*len(m.T)
	s.Stats.PackageBytes = len(s.Package)
	// The grid's arrays at their peak: the field, nearest strokes,
	// contour vertex ids, clearances, labels and distance transform.
	s.Stats.WorkingBytes = s.Stats.Nodes * (8 + 4 + 8 + 8 + 4 + 4 + 8 + 8 + 8)
	if !base.Framed {
		s.Stats.Chord = R * (1 - math.Cos(math.Pi/float64(base.Segments)))
	}
	if s.Bowl != nil {
		s.Stats.Chord = s.Bowl.Wrap.Chord
		top := func(complex128) float64 { return math.Max(s.Levels.Plan, s.Levels.Rest) }
		if rise != nil {
			top = height
		}
		s.Bowl.mark(wrap, top, s)
	}
	s.Stats.Millis = millis
	s.Checks = s.checks(q)
	if s.Keyhole != nil {
		s.Checks = append(s.Checks, mountChecks(s.Keyhole, q.Mount, q.Profile)...)
	}
	if s.Eye != nil {
		s.Checks = append(s.Checks, eyeChecks(s.Eye, q.Profile, h)...)
	}
	s.Validated = true
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			s.Validated = false
		}
	}
	return s, nil
}

// triangleInradius is the Euclidean inradius, in model units, of the
// unmoved seed's fundamental triangle with corners at its center, a side's
// midpoint and a corner, its curved side taken straight.
func triangleInradius(res *engine.LaceResult) float64 {
	p := 3.0
	if len(res.Tiling) > 0 {
		if v, err := strconv.Atoi(res.Tiling[:1]); err == nil {
			p = float64(v)
		}
	}
	m := math.Tanh(res.Apothem / 2)
	r := res.VertexRadius
	v := cmplx.Rect(r, math.Pi/p)
	area := m * r * math.Sin(math.Pi/p) / 2
	return 2 * area / (m + r + cmplx.Abs(v-complex(m, 0)))
}

// circleSegments is the plaque polygon's side count: chords within a
// hundredth of the grid step of the circle, at least 64.
func circleSegments(r, h float64) int {
	return max(64, int(math.Ceil(math.Pi/math.Acos(1-0.01*h/r))))
}

// deviation measures every contour vertex's exact distance from the
// plan's boundary, from the strokes nearest the four nodes around it.
func deviation(g *Grid, p Plan, cs *Contours, changed []bool) float64 {
	worst := 0.0
	for _, x := range cs.Points {
		i, j := g.index(x)
		// Where simplifying moved the boundary on purpose, the exact plan's
		// boundary is not the measure.
		if changed != nil {
			moved := false
			for _, d := range [4][2]int{{0, 0}, {1, 0}, {0, 1}, {1, 1}} {
				if k := (j+d[1])*g.NX + i + d[0]; k >= 0 && k < len(changed) && changed[k] {
					moved = true
				}
			}
			if moved {
				continue
			}
		}
		v := math.Inf(1)
		for _, d := range [4][2]int{{0, 0}, {1, 0}, {0, 1}, {1, 1}} {
			k := (j+d[1])*g.NX + i + d[0]
			if k >= 0 && k < len(g.Near) && g.Near[k] >= 0 {
				st := p.Strokes[g.Near[k]]
				v = math.Min(v, g.distance(p, int(g.Near[k]), x)-st.Half)
			}
		}
		r := g.radial(x)
		if p.Clip > 0 {
			v = math.Max(v, r-p.Clip)
		}
		if p.Frame > 0 {
			v = math.Min(v, math.Abs(r-p.Clip-p.Frame/2)-p.Frame/2)
		}
		v = math.Max(v, r-p.Outer)
		if !math.IsInf(v, 0) {
			worst = math.Max(worst, math.Abs(v))
		}
	}
	return worst
}

func (s *LaceSolid) checks(q LaceSolidRequest) []CheckItem {
	out := sizeChecks(q.Design, q.Profile)
	simplify := q.Design.Simplify
	const fixRemove = "Turn on Remove features below the minimums"
	bodyHint := ""
	if q.Design.Openwork() {
		bodyHint = "Add a floor, or frame the lace with a clean rim or a crop, so that every piece is held."
	}
	out = append(out, meshChecks(s.Mesh, bodyHint)...)
	c := s.Cells
	var simplified *SimplifyReport
	if simplify {
		simplified = &s.Simplified
	}
	out = append(out, cellCheck(c, q.Design.Treatment != Recessed, simplified, fixRemove+", or enlarge the plaque, narrow the lines, or draw the rim or crop in."))
	separate := CheckItem{ID: "separate", Label: "Separate pieces stay apart", Required: true, Evidence: Sampled,
		Status: pass(len(c.Fused) == 0), Value: float64(len(c.Fused)), Limit: c.Need,
		Detail: separation(s.Source.Pieces, len(c.Fused), c.Need),
		Hint:   fixRemove + " to join them deliberately, or enlarge the plaque or narrow the lines."}
	if simplify && len(c.Fused) > 0 {
		separate.Required, separate.Status, separate.Hint = false, StatusWarn, ""
		separate.Detail += "; joined by removing features below the minimums"
	}
	out = append(out, separate)
	if simplify {
		out = append(out, CheckItem{ID: "simplified", Label: "Features below the minimums removed", Evidence: Sampled,
			Status: StatusWarn, Value: s.Simplified.RemovedArea + s.Simplified.FilledArea,
			Detail: fmt.Sprintf("%.3g mm² of material thinner than %.3g mm removed, %.3g mm² of gaps narrower than %.3g mm filled",
				s.Simplified.RemovedArea, WallNeed(q.Profile), s.Simplified.FilledArea, GapNeed(q.Profile))})
	} else {
		narrow := CheckItem{ID: "narrow", Label: "Narrow gap area", Evidence: Sampled, Value: c.NarrowArea, Status: StatusPass,
			Detail: fmt.Sprintf("%s mm² of wedge corners, cusps and channels that no disk of the minimum reaches", strconv.FormatFloat(c.NarrowArea, 'g', 3, 64))}
		if c.NarrowArea > 0 {
			narrow.Status = StatusWarn
		}
		out = append(out, narrow)
	}
	// Simplifying removes whatever is below the minimums, which a grid
	// fine enough for the minimums can judge; otherwise every kept tile
	// must be resolved.
	resolution := CheckItem{ID: "resolution", Label: "Every kept tile resolved by the grid", Required: true, Evidence: Exact,
		Status: pass(s.Cutoff.Unresolved == 0), Value: float64(s.Cutoff.Unresolved),
		Detail: fmt.Sprintf("grid step %.3g mm; %d specks under a step filled", q.Grid, s.Stats.Specks),
		Hint:   fixRemove + ", lower the grid step, or draw the rim or crop in."}
	if simplify {
		least := math.Min(WallNeed(q.Profile), GapNeed(q.Profile))
		resolution.Label = "Grid fine enough for the minimums"
		resolution.Status, resolution.Value, resolution.Limit = pass(q.Grid <= least/2), q.Grid, least/2
		resolution.Hint = "Lower the grid step to half the smallest minimum or less."
	}
	out = append(out, resolution)
	top := math.Max(s.Levels.Plan, s.Levels.Rest)
	if s.Grade != nil {
		out = append(out, s.Grade.checks(q)...)
		top = s.Grade.High
	}
	env := q.Profile.Envelope
	if b := s.Bowl; b != nil {
		// The bowl's own bounds: a flared band or high relief can reach
		// past the lip.
		width := math.Max(s.Mesh.Max[0]-s.Mesh.Min[0], s.Mesh.Max[1]-s.Mesh.Min[1])
		out = append(out, CheckItem{ID: "envelope", Label: "Fits the build envelope", Required: true, Evidence: Measured,
			Status: pass(width <= math.Min(env[0], env[1]) && b.Height <= env[2]), Value: width, Limit: math.Min(env[0], env[1]),
			Detail: fmt.Sprintf("%s mm across, %s mm high", strconv.FormatFloat(width, 'f', 1, 64), strconv.FormatFloat(b.Height, 'f', 1, 64)),
			Hint:   "Choose a smaller bowl, or a printer with a larger bed."})
		wall := WallNeed(q.Profile)
		out = append(out, CheckItem{ID: "lip", Label: "Lip width", Required: true, Evidence: Exact,
			Status: pass(b.Lip >= wall), Value: b.Lip, Limit: wall,
			Detail: "the ring at the mouth, from the cavity out",
			Hint:   "Widen the lip, or thicken the floor or the relief."})
		out = append(out, CheckItem{ID: "chord", Label: "Surface within the chord budget", Required: true, Evidence: Sampled,
			Status: pass(b.Wrap.Chord <= b.Chord), Value: b.Wrap.Chord, Limit: b.Chord,
			Detail: "farthest any flat triangle's edge midpoints and centroid lie from the surface they stand for",
			Hint:   "This should not happen: please report the settings that made it."})
		switch {
		case b.Stand == StandLip:
			// Mouth down, the cavity's ceiling overhangs by more than 45°
			// within 45° of the crown.
			out = append(out, CheckItem{ID: "crown", Label: "Crown support", Evidence: Exact, Status: StatusWarn,
				Value: b.Inner * math.Sqrt2,
				Detail: fmt.Sprintf("mouth down, the cavity's ceiling within 45° of the crown, %s mm across, overhangs more than 45°: support it from the bed inside the mouth, and remove the support through the mouth",
					strconv.FormatFloat(b.Inner*math.Sqrt2, 'f', 0, 64))})
		default:
			out = append(out, CheckItem{ID: "crown", Label: "Foot support", Evidence: Exact, Status: StatusWarn,
				Value: b.Foot,
				Detail: fmt.Sprintf("mouth up on a %s mm foot, the outside from the foot's edge to 45° overhangs more than 45°: support it from the bed outside the bowl; inside, every surface faces up",
					strconv.FormatFloat(b.Foot, 'f', 0, 64))})
		}
		if s.Grade != nil {
			out = append(out, s.Grade.shellNotes(b, q)...)
		}
		if b.Slope > 0 {
			what := map[string]string{Raised: "Gaps beside the slopes", Recessed: "Grooves beside the slopes"}[q.Design.Treatment]
			out = append(out, CheckItem{ID: "slope-gaps", Label: what, Required: true, Evidence: Sampled,
				Status: pass(b.Narrowed == 0), Value: float64(b.Narrowed), Limit: q.Design.CellNeed(q.Profile),
				Detail: fmt.Sprintf("%d of %d cells narrowed below the minimum gap at the slopes' feet; sampled", b.Narrowed, b.Cells),
				Hint:   "Raise the overhang limit, lower the relief, or widen the gaps."})
			if q.Design.Treatment == Recessed {
				out[len(out)-1].Limit = q.Design.LineNeed(q.Profile)
			}
			slope := CheckItem{ID: "slope", Label: "Sloped relief", Evidence: Measured, Status: StatusPass, Value: b.Overhang, Limit: b.Slope,
				Detail: fmt.Sprintf("sides slope to %s° from vertical as it stands, the longest %s mm across its foot; %s mm² still face down past it, where no gap leaves room",
					strconv.FormatFloat(b.Slope, 'f', -1, 64), strconv.FormatFloat(b.Inset, 'f', 1, 64), strconv.FormatFloat(b.Overhang, 'f', 0, 64))}
			if len(b.Limited) > 0 || b.Overhang >= 1 {
				slope.Status = StatusWarn
				slope.Hint = "Marked on the bowl. Widen the gaps there, lower the relief, or let the slicer support them."
			}
			out = append(out, slope)
		}
		for i := range out {
			if out[i].ID == "floor" && !q.Design.Openwork() {
				out[i].Label = map[string]string{Raised: "Shell under the lines", Recessed: "Shell under the grooves"}[q.Design.Treatment]
			}
		}
		return out
	}
	envelope := CheckItem{ID: "envelope", Label: "Fits the build envelope", Required: true, Evidence: Exact,
		Status: pass(q.Diameter <= math.Min(env[0], env[1]) && top <= env[2]), Value: q.Diameter, Limit: math.Min(env[0], env[1]),
		Hint: "Choose a smaller plaque, or a printer with a larger bed."}
	if s.Eye != nil {
		// A tab reaches past the plaque: the solid's own bounds, never
		// less than the plaque's, as it would be judged without the eye.
		across := math.Max(s.Mesh.Max[0]-s.Mesh.Min[0], s.Mesh.Max[1]-s.Mesh.Min[1])
		width := math.Max(q.Diameter, across)
		envelope.Evidence, envelope.Value = Measured, width
		envelope.Status = pass(width <= math.Min(env[0], env[1]) && top <= env[2])
		envelope.Detail = fmt.Sprintf("%s mm across with the eye", strconv.FormatFloat(across, 'f', 1, 64))
		if across < q.Diameter {
			envelope.Detail += ", judged at the plaque's diameter"
		}
	}
	out = append(out, envelope)
	if q.Design.FaceDown && q.Design.Treatment == Raised && !q.Design.Openwork() {
		out = append(out, CheckItem{ID: "face-down", Label: "Face down", Evidence: Exact, Status: StatusWarn,
			Detail: "the floor prints on top, bridging every gap between the lines",
			Hint:   "Print raised plaques face up, or as openwork."})
	}
	return out
}

// meshChecks are the checks of a solid as a mesh, measured from its
// triangles alone. bodyHint is what to change when it is not one body;
// empty, that cannot happen by construction.
func meshChecks(r Report, bodyHint string) []CheckItem {
	var out []CheckItem
	const bug = "This should not happen: please report the settings that made it."
	geometry := func(id, label string, ok bool, value float64, detail, hint string) {
		out = append(out, CheckItem{ID: id, Label: label, Required: true, Status: pass(ok), Evidence: Measured, Value: value, Detail: detail, Hint: hint})
	}
	geometry("closed", "Closed two-manifold", r.Closed && r.Nonmanifold == 0 && r.NonmanifoldVertices == 0,
		float64(r.Boundary+r.Nonmanifold+r.NonmanifoldVertices), "every edge between exactly two triangles, one fan at every vertex", bug)
	geometry("oriented", "Outward orientation", r.Oriented, r.Volume, "every edge used once each way; "+grouped(math.Round(r.Volume))+" mm³ enclosed", bug)
	if bodyHint == "" {
		bodyHint = bug
	}
	geometry("components", "One body", r.Components == 1 && r.Nested == 0, float64(r.Components), "pieces joined through edges", bodyHint)
	geometry("degenerate", "No degenerate triangles", r.Degenerate == 0, float64(r.Degenerate), "", bug)
	si := CheckItem{ID: "intersections", Label: "No self-intersection", Required: true, Evidence: Measured,
		Value: float64(r.SelfIntersections + r.Touching), Detail: grouped(float64(r.PairTests)) + " triangle pairs tested", Hint: bug}
	switch {
	case r.Unresolved:
		si.Status, si.Detail = StatusUnresolved, "the pair-test ceiling stopped the check"
		si.Hint = "Choose a smaller plaque or a coarser grid step."
	default:
		si.Status = pass(r.SelfIntersections == 0 && r.Touching == 0)
	}
	return append(out, si)
}

// MaxRequestBytes bounds the JSON of one solid request, as the bridge
// and a package's recorded settings carry it.
const MaxRequestBytes = 64 << 10

// ParseLaceSolidRequest reads one solid request from JSON: settings a
// worker sends, or that a package records in tg:settings. It refuses
// oversized, malformed, trailing and unknown data, and a settings or
// profile version this build cannot read, by its field; BuildLaceSolid
// checks every value.
func ParseLaceSolidRequest(data []byte) (LaceSolidRequest, error) {
	var q LaceSolidRequest
	if len(data) > MaxRequestBytes {
		return q, fmt.Errorf("the plaque settings are too large: at most %s bytes", grouped(MaxRequestBytes))
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&q); err != nil {
		return q, fmt.Errorf("the plaque settings cannot be read: %w", err)
	}
	if d.More() {
		return q, errors.New("the plaque settings must be one set of settings")
	}
	if q.Version != 0 && q.Version != SettingsVersion {
		return q, &FieldError{"version", fmt.Sprintf("Plaque settings version %d is not supported; this version of Tangent Garden reads version %d.", q.Version, SettingsVersion)}
	}
	if err := q.Profile.Validate(); err != nil {
		return q, err
	}
	return q, nil
}

// separation describes the separate source pieces and the groups of them
// the plan joins closer than the minimum gap.
func separation(pieces, fused int, need float64) string {
	what := "1 separate source piece"
	if pieces != 1 {
		what = grouped(float64(pieces)) + " separate source pieces"
	}
	switch fused {
	case 0:
		return what + "; none closer than the minimum gap"
	case 1:
		return what + fmt.Sprintf("; 1 group closer than %s mm", strconv.FormatFloat(need, 'g', 3, 64))
	}
	return what + fmt.Sprintf("; %d groups closer than %s mm", fused, strconv.FormatFloat(need, 'g', 3, 64))
}
