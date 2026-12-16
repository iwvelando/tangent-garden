package physical

// The three-body zoetrope printed (#736; docs/mathematics.md, The zoetrope
// as a print): the drum a study froze, one flat relief tile a picture, and
// a stand with the spindle the drum turns on. The study's optics are kept:
// the ink's top is its picture face and the slit wall, slits and pitch are
// its own. What the print adds are the rails that hold the tiles, the hub
// and the numbers that say which tile goes where.
//
// Everything is computed from the request and the meshes. Nothing here has
// been observed on a print.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"time"

	"tangentgarden/engine"
	"tangentgarden/zoetrope"
)

// ZoetropeSettingsVersion is the version of ZoetropeSolidRequest.
const ZoetropeSettingsVersion = 1

// MaxZoetropeRequestBytes bounds a request's JSON.
const MaxZoetropeRequestBytes = 64 << 10

// ZoetropeSolidRequest is everything the print depends on. Source is the
// study's own request, as it froze it. Base is a tile's thickness under its
// ink and Relief the ink's height, which changes filament at Base. Fit is
// how much wider a tile's groove is than the tile, across it and through it.
// Spindle is the spindle's diameter and Play how much wider the hub's bore
// is. Lengths are millimeters.
type ZoetropeSolidRequest struct {
	Version int              `json:"version"`
	Source  zoetrope.Request `json:"source"`
	Base    float64          `json:"base"`
	Relief  float64          `json:"relief"`
	Fit     float64          `json:"fit"`
	Spindle float64          `json:"spindle"`
	Play    float64          `json:"play"`
	Profile Profile          `json:"profile"`
}

// The pieces of the drawn meshes, as each triangle's part.
const (
	ZoetropePartDrum = iota
	ZoetropePartStand
	ZoetropePartTile
	ZoetropePartInk
)

// ZoetropeTile is a tile's dimensions: its width, the picture's height, the
// grip's above it, its thickness under the ink and the ink's height; Layer is
// the first layer in the ink's filament, counting from 1. Digit is a cell of
// its number, 0 without one, and Reach how far the ink lies from its middle.
type ZoetropeTile struct {
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
	Grip   float64 `json:"grip"`
	Base   float64 `json:"base"`
	Relief float64 `json:"relief"`
	Layer  int     `json:"layer"`
	Digit  float64 `json:"digit"`
	Reach  float64 `json:"reach"`
}

// ZoetropeDrum is the drum's dimensions: its width and height, the least
// wall between two slits, a rail's web and how far its lips reach over a
// tile's edge and over the picture from a joint. Digit is a cell of a
// pocket's number and Number its middle's distance from the axis.
type ZoetropeDrum struct {
	Across  float64 `json:"across"`
	Height  float64 `json:"height"`
	Between float64 `json:"between"`
	Web     float64 `json:"web"`
	Hold    float64 `json:"hold"`
	Cover   float64 `json:"cover"`
	Digit   float64 `json:"digit"`
	Number  float64 `json:"number"`
	// Shell and Outer are the slit wall's radii, Front the rails' nearest to
	// the axis, SlitBottom and SlitTop the slits' ends, above the floor.
	Shell      float64 `json:"shell"`
	Outer      float64 `json:"outer"`
	Front      float64 `json:"front"`
	SlitBottom float64 `json:"slitBottom"`
	SlitTop    float64 `json:"slitTop"`
}

// ZoetropeAxle is the bearing: the spindle's and bore's diameters, the hub's
// radius and its top above the floor, the spindle's tip above the floor, the
// gap under the drum and how far the drum can lean, in degrees.
type ZoetropeAxle struct {
	Spindle float64 `json:"spindle"`
	Bore    float64 `json:"bore"`
	Hub     float64 `json:"hub"`
	Top     float64 `json:"top"`
	Tip     float64 `json:"tip"`
	Gap     float64 `json:"gap"`
	Lean    float64 `json:"lean"`
}

// ZoetropeStand is the stand's radius and height.
type ZoetropeStand struct {
	Radius float64 `json:"radius"`
	Height float64 `json:"height"`
}

// ZoetropeFile is one print job: its ID (drum, stand, tiles or tiles-2 …),
// its size on the bed, the translation its first object's item has, and, for
// tiles, the first and last it holds.
type ZoetropeFile struct {
	ID        string     `json:"id"`
	Size      [3]float64 `json:"size"`
	Print     [3]float64 `json:"print"`
	First     int        `json:"first,omitempty"`
	Last      int        `json:"last,omitempty"`
	Triangles int        `json:"triangles"`
	Bytes     int        `json:"bytes"`
}

// ZoetropePlacement carries an object of a file to the drum's frame: ToDrum
// is a 3MF transform on the object's own coordinates.
type ZoetropePlacement struct {
	Object string      `json:"object"`
	File   string      `json:"file"`
	Role   string      `json:"role"`
	ToDrum [12]float64 `json:"toDrum"`
}

// ZoetropeAssembly is the record every file carries (tg:assembly): all the
// parts and where they go, the order, the direction and the eye.
type ZoetropeAssembly struct {
	Object   string              `json:"object"`
	Frame    string              `json:"frame"`
	Parts    []ZoetropePlacement `json:"parts"`
	Order    string              `json:"order"`
	Forward  string              `json:"forward"`
	Period   float64             `json:"period"`
	Times    []float64           `json:"times"`
	Marks    [3]string           `json:"marks"`
	Change   float64             `json:"change"`
	Eye      [2]float64          `json:"eye"`
	Evidence string              `json:"evidence"`
}

const (
	zoetropeFrame    = "z = 0 is the drum's floor and the pictures' foot, the z axis the spindle's, millimeters; pocket 1's middle is at azimuth 90 degrees and the rest follow clockwise from above"
	zoetropeOrder    = "facing the wall from inside, tiles 1, 2, 3 ... run left to right, each in the pocket with its number, its picture facing the axis and its grip up"
	zoetropeForward  = "turning counterclockwise from above, seen through the slits from outside"
	zoetropeEvidence = "Fit, bearing and sight lines computed from the files' own meshes; not observed on a print."
)

// ZoetropeLook is the view from the eye, steady, traced through the print's
// own solids: each pixel the part its line of sight meets first (1 more than
// a ZoetropePart, or 0 for none), rows from the top. The pictures run left to
// right, their middle one picture 1 with the drum at the study's start.
type ZoetropeLook struct {
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Pixels []byte `json:"-"`
}

// ZoetropeStats count the work done.
type ZoetropeStats struct {
	Triangles    int     `json:"triangles"`
	PairTests    int     `json:"pairTests"`
	PackageBytes int     `json:"packageBytes"`
	Milliseconds float64 `json:"milliseconds"`
	Memory       uint64  `json:"memory"`
}

// PartMesh is a mesh with each triangle's part.
type PartMesh struct {
	Mesh  *Mesh
	Parts []int32
}

func (p *PartMesh) add(m *Mesh, parts []int32) {
	p.Mesh.append(m)
	p.Parts = append(p.Parts, parts...)
}

func same(part int32, m *Mesh) []int32 {
	out := make([]int32, len(m.T)/3)
	for i := range out {
		out[i] = part
	}
	return out
}

// ZoetropeSolid is a prepared print and its report. Optics are the study's, but
// for the lowest eye, which sees over the print's grips and rails too.
type ZoetropeSolid struct {
	Validated bool                 `json:"validated"`
	Checks    []CheckItem          `json:"checks"`
	Tile      ZoetropeTile         `json:"tile"`
	Drum      ZoetropeDrum         `json:"drum"`
	Axle      ZoetropeAxle         `json:"axle"`
	Stand     ZoetropeStand        `json:"stand"`
	Files     []ZoetropeFile       `json:"files"`
	Optics    zoetrope.Optics      `json:"optics"`
	Look      ZoetropeLook         `json:"look"`
	Settings  ZoetropeSolidRequest `json:"settings"`
	Stats     ZoetropeStats        `json:"stats"`
	// Assembled is the drum on its stand with every tile in place, in the
	// drum's frame; Unfolded the tiles in order, standing in rows above and
	// behind it as they face the eye. Plates are the tiles' jobs on the bed.
	Assembled PartMesh   `json:"-"`
	Unfolded  PartMesh   `json:"-"`
	Plates    []PartMesh `json:"-"`
	// Packages are the files' 3MF, in order.
	Packages [][]byte `json:"-"`
}

// ParseZoetropeSolidRequest reads a request strictly.
func ParseZoetropeSolidRequest(data []byte) (ZoetropeSolidRequest, error) {
	var q ZoetropeSolidRequest
	if len(data) > MaxZoetropeRequestBytes {
		return q, fmt.Errorf("the zoetrope's print settings are too large: at most %s bytes", grouped(MaxZoetropeRequestBytes))
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&q); err != nil {
		return q, fmt.Errorf("the zoetrope's print settings cannot be read: %w", err)
	}
	if d.More() {
		return q, errors.New("the zoetrope's print settings must be one set of settings")
	}
	if q.Version != ZoetropeSettingsVersion {
		return q, &FieldError{"version", fmt.Sprintf("Zoetrope print settings version %d is not supported; this version reads version %d.", q.Version, ZoetropeSettingsVersion)}
	}
	return q, nil
}

// atMost is v to three digits, rounded down and written out, so that a
// refusal asking for at most that much accepts it.
func atMost(v float64) string {
	if !(v > 0) {
		return "0"
	}
	places := 2 - int(math.Floor(math.Log10(v)))
	unit := math.Pow(10, float64(-places))
	return strconv.FormatFloat(math.Floor(v/unit+1e-9)*unit, 'f', max(0, places), 64)
}

// zoetropeMost bounds the print's own lengths and the drum's width: no
// profile admits a wider bed.
const zoetropeMost = 2000

func (q *ZoetropeSolidRequest) validate() error {
	for _, f := range []struct {
		field, label string
		v            float64
		zero         bool
	}{
		{"base", "Tile thickness", q.Base, false}, {"relief", "Ink height", q.Relief, false}, {"fit", "Tile clearance", q.Fit, true},
		{"spindle", "Spindle diameter", q.Spindle, false}, {"play", "Spindle clearance", q.Play, false},
	} {
		if f.zero && f.v == 0 {
			continue
		}
		if !(f.v > 0 && f.v <= zoetropeMost) {
			least := "above 0"
			if f.zero {
				least = "0 or more"
			}
			return &FieldError{f.field, fmt.Sprintf("%s must be %s and at most %s mm.", f.label, least, grouped(zoetropeMost))}
		}
	}
	return q.Profile.Validate()
}

// zoetropeSpacing is the space between objects on a plate.
const zoetropeSpacing = 5

// zoetropeRest is how far the parts are drawn apart where they rest on each
// other, to check that they meet nowhere else.
const zoetropeRest = 0.02

// BuildZoetropeSolid prepares the print: the drum, the stand, the tiles,
// their checks and the files. A refusal names its field; a print failing a
// required check is still built and written, not validated.
func BuildZoetropeSolid(q ZoetropeSolidRequest) (*ZoetropeSolid, error) {
	start := time.Now()
	if err := q.validate(); err != nil {
		return nil, err
	}
	plan, err := zoetrope.Plan(q.Source)
	if err != nil {
		var fe *engine.FieldError
		if errors.As(err, &fe) {
			return nil, &FieldError{"source." + fe.Field, fe.Message}
		}
		return nil, err
	}
	if plan.Build == nil {
		return nil, &FieldError{"source", "This motion does not return, so there is no loop to print. " + plan.Loop.Reason}
	}
	shape, err := fitZoetrope(q, plan.Build)
	if err != nil {
		return nil, err
	}
	s := &ZoetropeSolid{Settings: q, Optics: plan.Build.Optics}
	s.Optics.EyeLow = shape.eye
	s.describe(&shape, q)

	drum, err := shape.drumMesh()
	if err != nil {
		return nil, err
	}
	stand := shape.standMesh()
	s.Assembled.Mesh, s.Unfolded.Mesh = &Mesh{}, &Mesh{}
	s.Assembled.add(drum, same(ZoetropePartDrum, drum))
	s.Assembled.add(stand, same(ZoetropePartStand, stand))
	lim := BowlLimits
	ink, err := shape.drawing(lim)
	if err != nil {
		return nil, err
	}
	tiles := make([]PartMesh, shape.n)
	for k := range tiles {
		c, err := ink.tile(k, lim)
		if err != nil {
			return nil, err
		}
		m, parts, err := shape.tileMesh(k, c)
		if err != nil {
			return nil, err
		}
		tiles[k] = PartMesh{m, parts}
		s.Assembled.add(placed(m, shape.toDrum(k)), parts)
	}
	s.Stats.Triangles = len(s.Assembled.Mesh.T) / 3
	s.unfold(&shape, tiles)

	s.checkSolids(drum, stand, tiles, lim)
	s.checkFit(&shape, drum, stand, tiles, lim)
	s.checkSizes(&shape, plan.Build)
	sight := newRayTree(s.Assembled.Mesh)
	s.checkSight(&shape, plan.Build, sight)
	s.look(&shape, plan.Build, sight)
	if err := s.write(&shape, plan, drum, stand, tiles, lim); err != nil {
		return nil, err
	}
	s.Validated = true
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			s.Validated = false
		}
	}
	s.Stats.Milliseconds = ms(time.Since(start))
	return s, nil
}

func (s *ZoetropeSolid) check(c CheckItem) { s.Checks = append(s.Checks, c) }

func (s *ZoetropeSolid) describe(g *zoetropeShape, q ZoetropeSolidRequest) {
	d := g.drum
	p := q.Profile
	// The least wall between two slits is at its inside.
	between := 2 * d.Shell * math.Sin(g.alpha-math.Asin(d.Slit/2/d.Shell))
	s.Tile = ZoetropeTile{Width: 2 * g.half, Height: d.TileHeight, Grip: g.grip, Base: q.Base, Relief: q.Relief,
		Layer: 1 + int(math.Max(1, math.Round(layers(q.Base, p)))), Digit: g.tileDigit, Reach: g.ink}
	s.Drum = ZoetropeDrum{Across: 2 * (d.Shell + d.Wall), Height: zoetropeFloor + d.SlitTop + zoetropeRim, Between: between,
		Web: 2 * (g.front*math.Tan(g.alpha) - g.web) * math.Cos(g.alpha), Hold: g.hold(), Cover: d.TileWidth()/2 - g.lip, Digit: g.floorDigit, Number: g.number,
		Shell: d.Shell, Outer: d.Shell + d.Wall, Front: g.front - zoetropeLip, SlitBottom: d.SlitBottom, SlitTop: d.SlitTop}
	s.Axle = ZoetropeAxle{Spindle: q.Spindle, Bore: 2 * g.bore, Hub: g.hub, Top: g.top, Tip: g.tip, Gap: g.gap, Lean: g.lean * 180 / math.Pi}
	s.Stand = ZoetropeStand{Radius: g.stand, Height: zoetropeStandTall + g.gap + zoetropeFloor + g.tip}
}

// unfold stands the tiles in rows above and behind the drum, facing the eye,
// picture 1 at the upper left: as many to a row as make the rows about half
// again as wide as the drum.
func (s *ZoetropeSolid) unfold(g *zoetropeShape, tiles []PartMesh) {
	w, h := 2*g.half+3, g.drum.TileHeight+g.grip+6
	out := g.drum.Shell + g.drum.Wall
	per := int(math.Max(1, math.Round(3*out/w)))
	// Rows grow with the count so that the whole stays in proportion.
	per = min(len(tiles), max(per, int(math.Ceil(math.Sqrt(float64(len(tiles))*h/w)))))
	rows := (len(tiles) + per - 1) / per
	for k, t := range tiles {
		x, row := (float64(k%per)-float64(per-1)/2)*w, rows-1-k/per
		s.Unfolded.add(placed(t.Mesh, [12]float64{1, 0, 0, 0, 0, 1, 0, -1, 0, x, out, g.drum.SlitTop + zoetropeRim + 14 + float64(row)*h}), t.Parts)
	}
}

func (s *ZoetropeSolid) checkSolids(drum, stand *Mesh, tiles []PartMesh, lim Limits) {
	valid, unresolved := true, false
	for _, m := range append([]*Mesh{drum, stand}, meshesOf(tiles)...) {
		r := Check(m, lim)
		valid = valid && r.Valid() && r.Components == 1
		unresolved = unresolved || r.Unresolved
		s.Stats.PairTests += r.PairTests
	}
	c := CheckItem{ID: "solid", Label: "Closed solids", Required: true, Evidence: Measured, Status: pass(valid), Value: float64(len(tiles) + 2),
		Detail: fmt.Sprintf("the drum, the stand and %d tiles are each one closed piece that crosses itself nowhere", len(tiles))}
	if !valid {
		c.Detail = "a piece is not one closed solid"
	}
	if unresolved {
		c.Status, c.Detail = StatusUnresolved, "a ceiling stopped the check before it finished"
	}
	s.check(c)
}

func meshesOf(ps []PartMesh) []*Mesh {
	out := make([]*Mesh, len(ps))
	for i, p := range ps {
		out[i] = p.Mesh
	}
	return out
}

// checkFit puts the pieces together: every tile in its pocket, the first at
// heights all the way out, and the drum on the spindle. A rail as tall as the
// pictures stands between any two tiles, so a tile that meets no rail meets no
// other tile.
func (s *ZoetropeSolid) checkFit(g *zoetropeShape, drum, stand *Mesh, tiles []PartMesh, lim Limits) {
	up := func(m *Mesh, z float64) *Mesh { return placed(m, [12]float64{1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, z}) }
	// The drum's triangles near each pocket, and those over the stand.
	near := make([][]int32, g.n)
	var middle []int32
	for t := range len(drum.T) / 3 {
		corners := drum.T[3*t : 3*t+3]
		a, b, c := drum.vertex(corners[0]), drum.vertex(corners[1]), drum.vertex(corners[2])
		if math.Min(math.Hypot(a[0], a[1]), math.Min(math.Hypot(b[0], b[1]), math.Hypot(c[0], c[1]))) < g.stand+1 {
			middle = append(middle, corners...)
		}
		if math.Max(math.Hypot(a[0], a[1]), math.Max(math.Hypot(b[0], b[1]), math.Hypot(c[0], c[1]))) < g.front-zoetropeLip-1 {
			continue
		}
		// Clockwise from pocket 1's middle, in pockets. A triangle out here
		// spans less than half a turn.
		at := func(v vec3) float64 { return math.Atan2(v[0], v[1]) / (2 * g.alpha) }
		n := float64(g.n)
		k0, k1 := at(a), at(a)
		for _, v := range []vec3{b, c} {
			k := at(a) + math.Remainder(at(v)-at(a), n)
			k0, k1 = math.Min(k0, k), math.Max(k1, k)
		}
		for k := int(math.Floor(k0)); k <= int(math.Ceil(k1)) && k < int(math.Floor(k0))+g.n; k++ {
			i := ((k % g.n) + g.n) % g.n
			near[i] = append(near[i], corners...)
		}
	}
	meet, unresolved := 0, false
	// Each in pocket k's own frame, where a tile's flat faces stay exactly
	// flat: turned with the drum, rounding folds neighboring facets into each
	// other by some 10⁻¹³ mm, which the exact test sees. The drum's upright
	// walls and level faces stay flat however it turns about its axis.
	together := func(k int, part []int32, other *Mesh) {
		one := submesh(&Mesh{V: drum.V, T: part}, make([]int32, len(part)/3), 0)
		sin, cos := math.Sincos(2 * g.alpha * float64(k))
		one = placed(one, [12]float64{cos, sin, 0, -sin, cos, 0, 0, 0, 1, 0, 0, 0})
		one.append(other)
		a, b, n, u := intersections(one, lim)
		meet, unresolved = meet+a+b, unresolved || u
		s.Stats.PairTests += n
	}
	seat := func(k int, z float64) *Mesh { return up(placed(tiles[k].Mesh, g.toDrum(0)), z) }
	for k := range tiles {
		together(k, near[k], seat(k, zoetropeRest))
	}
	// All the pockets are alike, so one tile's way out is every tile's.
	const stops = 12
	for i := 1; i <= stops; i++ {
		together(0, near[0], seat(0, (g.drum.SlitTop+zoetropeRim)*float64(i)/stops))
	}
	together(0, middle, up(stand, -zoetropeRest))
	c := CheckItem{ID: "assembly", Label: "Goes together", Required: true, Evidence: Measured, Status: pass(meet == 0), Value: float64(meet),
		Detail: fmt.Sprintf("with every tile in its pocket and the drum on its spindle no piece meets another, nor does a tile at %d heights on its way out", stops)}
	if meet > 0 {
		c.Detail, c.Hint = "two pieces meet where they should clear each other", "Raise the clearances."
	} else if unresolved {
		c.Status, c.Detail = StatusUnresolved, "a ceiling stopped the check before it finished"
	}
	s.check(c)

	q := s.Settings
	p := q.Profile
	s.check(CheckItem{ID: "hold", Label: "Tiles held", Required: true, Evidence: Exact, Status: pass(g.hold()-q.Fit/2 >= p.ExtrusionWidth-1e-9), Value: g.hold() - q.Fit/2, Limit: p.ExtrusionWidth,
		Detail: fmt.Sprintf("the rails' lips reach %s mm over each side of a tile, and %s mm when it stands against the other", mm(g.hold()), mm(g.hold()-q.Fit/2))})
	room := g.gap - g.stand*math.Sin(g.lean)
	s.check(CheckItem{ID: "axle", Label: "Turns on its tip", Required: true, Evidence: Exact, Status: pass(room >= zoetropeLeanRoom-1e-9), Value: room, Limit: zoetropeLeanRoom,
		Detail: fmt.Sprintf("the drum hangs on the spindle's %s mm tip and can lean %s°, %s mm at its wall, which leaves %s mm over the stand", mm(2*g.tipRadius()), mm(g.lean*180/math.Pi), mm((g.drum.Shell+g.drum.Wall)*math.Sin(g.lean)), mm(room))})
	if q.Fit < p.LayerHeight || q.Play < p.LayerHeight {
		s.check(CheckItem{ID: "clearance", Label: "Clearances", Evidence: Exact, Status: StatusWarn, Value: math.Min(q.Fit, q.Play), Limit: p.LayerHeight,
			Detail: "a clearance under a layer's height is likely to bind", Hint: "Print a detail first."})
	}
	if q.Base < 3*zoetropeDigitDeep && s.Drum.Digit > 0 {
		s.check(CheckItem{ID: "numbers", Label: "Numbers", Evidence: Exact, Status: StatusWarn, Value: q.Base, Limit: 3 * zoetropeDigitDeep,
			Detail: "a tile this thin has no room for a number in its back, so keep the tiles in the order they came", Hint: fmt.Sprintf("Set the tile thickness to %s mm or more.", mm(3*zoetropeDigitDeep))})
	} else if s.Tile.Digit == 0 || s.Drum.Digit == 0 {
		s.check(CheckItem{ID: "numbers", Label: "Numbers", Evidence: Exact, Status: StatusWarn,
			Detail: "the numbers would be too small to print here, so keep the tiles in the order they came", Hint: "Use fewer pictures or a larger drum."})
	}
	if s.Tile.Grip == 0 {
		s.check(CheckItem{ID: "grip", Label: "Grips", Evidence: Exact, Status: StatusWarn, Value: g.drum.SlitBottom - g.drum.TileHeight, Limit: zoetropeGripGap + zoetropeGripLeast,
			Detail: "there is no room under the slits for a grip, so a tile has nothing to lift it by and only its triangle shows it is upside down",
			Hint:   fmt.Sprintf("Set the zoetrope's gap to %s mm or more.", mm(zoetropeGripGap+zoetropeGripLeast))})
	}
}

func (s *ZoetropeSolid) checkSizes(g *zoetropeShape, b *zoetrope.Build) {
	q := s.Settings
	p := q.Profile
	st := b.Strip.Style
	wall := math.Min(g.drum.Wall, s.Drum.Between)
	s.check(CheckItem{ID: "wall", Label: "Slit wall", Required: true, Evidence: Exact, Status: pass(wall >= WallNeed(p)-1e-9), Value: wall, Limit: WallNeed(p),
		Detail: fmt.Sprintf("%s mm thick, with %s mm between two slits", mm(g.drum.Wall), mm(s.Drum.Between)), Hint: "Thicken the zoetrope's wall, or use fewer pictures or narrower slits."})
	rail := math.Min(s.Drum.Web, zoetropeLip)
	s.check(CheckItem{ID: "rails", Label: "Rails", Required: true, Evidence: Exact, Status: pass(rail >= p.XYDetail-1e-9), Value: rail, Limit: p.XYDetail,
		Detail: fmt.Sprintf("a rail's web is %s mm wide and its lips %s mm thick", mm(s.Drum.Web), mm(zoetropeLip))})
	// The ring's side is the narrowest part of a mark.
	line := (1 - zoetrope.RingHole) / 2 * st.Body
	what := "the ring's band"
	if st.Line > 0 && st.Line < line {
		line, what = st.Line, "the orbit's line"
	}
	s.check(CheckItem{ID: "line", Label: "Ink", Required: true, Evidence: Exact, Status: pass(line >= p.XYDetail-1e-9), Value: line, Limit: p.XYDetail,
		Detail: fmt.Sprintf("%s is the narrowest ink, %s mm wide", what, mm(line)), Hint: "Widen the zoetrope's orbit line or marks."})
	s.check(CheckItem{ID: "relief", Label: "Ink height", Required: true, Evidence: Exact, Status: pass(q.Relief >= p.ZDetail-1e-9), Value: q.Relief, Limit: p.ZDetail,
		Detail: fmt.Sprintf("the ink stands %s mm above the ground on every tile", mm(q.Relief)), Hint: "Raise it to at least the finest height step."})
	s.check(CheckItem{ID: "floor", Label: "Tile thickness", Required: true, Evidence: Exact, Status: pass(q.Base >= p.Floor-1e-9), Value: q.Base, Limit: p.Floor,
		Detail: fmt.Sprintf("%s mm under the ink", mm(q.Base)), Hint: "Thicken the tiles to the minimum floor."})
	n := layers(q.Base, p)
	c := CheckItem{ID: "change", Label: "Filament change", Evidence: Exact, Status: StatusPass, Value: q.Base, Limit: sliced(q.Base, p),
		Detail: fmt.Sprintf("one change serves every tile on a plate: at %s mm, before layer %d", mm(q.Base), s.Tile.Layer)}
	if math.Abs(n-math.Round(n)) > 1e-6 {
		c.Status = StatusWarn
		c.Detail = fmt.Sprintf("the ink starts at %s mm, between two layers: change filament before layer %d, at about %s mm", mm(q.Base), s.Tile.Layer, mm(sliced(q.Base, p)))
		c.Hint = fmt.Sprintf("Set the tile thickness to %s mm.", strconv.FormatFloat(math.Round(sliced(q.Base, p)*1e6)/1e6, 'f', -1, 64))
	}
	s.check(c)
}

// envelope checks one job against the bed.
func (s *ZoetropeSolid) envelope(id, label string, d [3]float64, hint string) {
	env := s.Settings.Profile.Envelope
	fits := d[0] <= env[0] && d[1] <= env[1] && d[2] <= env[2]
	s.check(CheckItem{ID: "envelope-" + id, Label: label, Required: true, Evidence: Measured, Status: pass(fits),
		Value: math.Max(d[0], math.Max(d[1], d[2])), Limit: math.Min(env[0], math.Min(env[1], env[2])),
		Detail: fmt.Sprintf("%s × %s × %s mm on the bed", mm(d[0]), mm(d[1]), mm(d[2])), Hint: hintIf(!fits, hint)})
}

// zoetropeCorner is the bed's front left corner, kept clear of tiles: the
// X1-Carbon reserves 18 by 28 mm of it, and Bambu Studio refuses an object
// too near.
var zoetropeCorner = [2]float64{18 + zoetropeSpacing, 28 + zoetropeSpacing}

// plates lays the tiles out in order, as many to a bed as fit clear of its
// corner: each tile's plate, and the middle of its foot there.
func (g *zoetropeShape) plates(env [3]float64) (plate []int, at [][2]float64) {
	w, h := 2*g.half+zoetropeSpacing, g.drum.TileHeight+g.grip+zoetropeSpacing
	fit := func(room, each float64) int {
		return max(1, int(math.Floor(math.Min(1e6, (room-zoetropeSpacing)/each))))
	}
	cols, rows := fit(env[0], w), fit(env[1], h)
	// Rows from the back, each left to right and centered, the last one too
	// when it is shorter.
	layout := func(n int) [][2]float64 {
		deep := (n + cols - 1) / cols
		out := make([][2]float64, n)
		for i := range out {
			row := i / cols
			wide := min(cols, n-row*cols)
			out[i] = [2]float64{env[0]/2 + (float64(i%cols)-float64(wide-1)/2)*w, env[1]/2 + (float64(deep)/2-float64(row)-1)*h + zoetropeSpacing/2}
		}
		return out
	}
	per := cols * rows
	for per > 1 && slices.ContainsFunc(layout(per), func(p [2]float64) bool { return p[0]-g.half < zoetropeCorner[0] && p[1] < zoetropeCorner[1] }) {
		per--
	}
	for k := 0; k < g.n; k += per {
		for range min(per, g.n-k) {
			plate = append(plate, k/per)
		}
		at = append(at, layout(min(per, g.n-k))...)
	}
	return
}

func (s *ZoetropeSolid) write(g *zoetropeShape, plan *zoetrope.Report, drum, stand *Mesh, tiles []PartMesh, lim Limits) error {
	env := s.Settings.Profile.Envelope
	identity := [12]float64{1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0}
	settings, err := json.Marshal(s.Settings)
	if err != nil {
		return err
	}
	plate, at := g.plates(env)
	last := plate[len(plate)-1]
	name := func(p int) string {
		if last == 0 {
			return "tiles"
		}
		return fmt.Sprintf("tiles-%d", p+1)
	}
	d := s.Settings.Source.Drum
	rec := ZoetropeAssembly{Object: "three-body zoetrope", Frame: zoetropeFrame, Order: zoetropeOrder, Forward: zoetropeForward, Period: plan.Loop.Period, Times: plan.Build.Strip.Times,
		Marks: [3]string{"disk", "ring", "triangle, pointing up"}, Change: s.Settings.Base, Eye: [2]float64{d.Distance, d.Height}, Evidence: zoetropeEvidence,
		Parts: []ZoetropePlacement{{"Drum", "drum", "drum", identity}, {"Stand", "stand", "stand", identity}}}
	wide := max(2, len(strconv.Itoa(g.n)))
	tile := func(k int) string { return fmt.Sprintf("Tile %0*d", wide, k+1) }
	for k := range tiles {
		rec.Parts = append(rec.Parts, ZoetropePlacement{tile(k), name(plate[k]), "picture/" + strconv.Itoa(k+1), g.toDrum(k)})
	}
	record, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	put := func(f ZoetropeFile, title string, objects []Object3MF, lo, hi vec3) error {
		f.Size, f.Print = [3]float64(hi.sub(lo)), objects[0].Translate
		for _, o := range objects {
			f.Triangles += len(o.Parts[0].T) / 3
		}
		var w bytes.Buffer
		if err := Write3MFObjects(&w, objects, PackageInfo{Title: title, Settings: settings}, record, lim); err != nil {
			return err
		}
		f.Bytes = w.Len()
		s.Stats.PackageBytes += f.Bytes
		s.Files, s.Packages = append(s.Files, f), append(s.Packages, w.Bytes())
		return nil
	}
	for _, o := range []struct {
		id, name, label, hint string
		m                     *Mesh
	}{{"drum", "Drum", "Drum on the bed", "Use a smaller drum, or a larger printer.", drum}, {"stand", "Stand", "Stand on the bed", "Use a smaller drum, or a larger printer.", stand}} {
		lo, hi := extent(o.m)
		if err := put(ZoetropeFile{ID: o.id}, "Three-body zoetrope, "+o.id, []Object3MF{{Name: o.name, Parts: []*Mesh{o.m}, Translate: [3]float64{env[0] / 2, env[1] / 2, -lo[2]}}}, lo, hi); err != nil {
			return err
		}
		s.envelope(o.id, o.label, s.Files[len(s.Files)-1].Size, o.hint)
	}
	size := [3]float64{}
	for p := range last + 1 {
		var objects []Object3MF
		bed := PartMesh{Mesh: &Mesh{}}
		first := slices.Index(plate, p)
		f := ZoetropeFile{ID: name(p), First: first + 1, Last: first + 1}
		for f.Last < g.n && plate[f.Last] == p {
			f.Last++
		}
		for k := f.First - 1; k < f.Last; k++ {
			o := Object3MF{Name: tile(k), Parts: []*Mesh{tiles[k].Mesh}, Translate: [3]float64{at[k][0], at[k][1], 0}}
			objects = append(objects, o)
			bed.add(placed(tiles[k].Mesh, [12]float64{1, 0, 0, 0, 1, 0, 0, 0, 1, at[k][0] - env[0]/2, at[k][1] - env[1]/2, 0}), tiles[k].Parts)
		}
		lo, hi := extent(bed.Mesh)
		title := "Three-body zoetrope, tiles"
		if last > 0 {
			title = fmt.Sprintf("%s %d to %d", title, f.First, f.Last)
		}
		if err := put(f, title, objects, lo, hi); err != nil {
			return err
		}
		s.Plates = append(s.Plates, bed)
		for i, v := range s.Files[len(s.Files)-1].Size {
			size[i] = math.Max(size[i], v)
		}
	}
	s.envelope("tiles", "Tiles on the bed", size, "Use smaller pictures, or a larger printer.")
	return nil
}
