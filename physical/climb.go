package physical

// Climbing reliefs (#767, #768): raised lines whose tops rise along them,
// from a low height at a line's source to a high one at its target, as an
// evolute's normals rise from the curve to their own centers of curvature,
// and a mirror's or lens's rays to their real contacts with the caustic
// (#772).
//
// Every stroke carries its own progress s, 0 at the source and 1 at the
// target, measured along the source's whole segment before any clipping,
// and its top at a point x of its band stands at
//
//	z(x) = floor + low + (high − low)·s(π(x)),
//
// π(x) the nearest point of its centerline. So a band's cross-section is
// level, its round ends keep their end's height, and over the band's body z
// is an affine function of x. Where bands overlap the highest wins, and
// the solid is everything below: a height field, with nothing floating.
//
// The footprint is the flat relief's own field (field.go), with whatever
// removal filled. A filled node takes the lowest height of the lines and
// frame bordering its gap: the highest would push the taller line's wall
// out over the filling.
//
// The footprint is cut into the regions each winner holds. A region's top
// is one plane, so its boundary alone carries it and no height is sampled
// inside. Where two winners' heights differ along their border an upright
// wall joins them; where their planes meet the border is a crease with no
// wall.

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strings"

	"tangentgarden/engine"
)

const (
	// maxClimbHigh is the tallest build envelope a profile may carry, in
	// millimeters: no printer holds a relief past it. The reference crown
	// passes every check but the envelope's all the way there, so it is the
	// profile's own envelope that refuses a relief too tall for its
	// printer.
	maxClimbHigh = 2000
	// maxClimbLevels guards against a link's count alone: each level is a
	// label compared with the others. The mesh's own ceilings refuse the
	// reference crown sooner, between 200 levels and 300.
	maxClimbLevels = 1000
)

// Climb asks for a climbing relief.
//
//   - High is the rise above the floor at a line's target, in millimeters;
//     the design's relief is the rise at its source, and of the curve and
//     frame. The construction stands at High throughout.
//   - Levels, when not 0, cuts the climb into that many landings an equal
//     rise apart, first and last at the two ends' heights, each ending on a
//     whole layer; each point takes the nearest (landings.go).
//   - Order, OrderUp or OrderDown, instead stands each member of an engraving
//     at one height by its value (#775, order.go), whatever its construction.
//   - Turns, TurnsMagnitude or TurnsSigned, instead lets the curve alone rise
//     with its own curvature (#776, turns.go), Full being the curvature that
//     stands at full height, in the study's units, 0 for automatic.
//   - From and To, for a pursuit's arms alone (#786, pursuit.go), are the times
//     that stand low and high, in the study's own; absent, the chase's first and
//     last. A vector field's lines have them too (#787, streamline.go): absent,
//     its study's own start and the last moment a line is known.
//   - Flow, FlowTime or FlowSpeed, for a vector field's lines alone, is what their
//     height tells, and FullSpeed the speed that stands at full height, in the
//     study's units, 0 for automatic.
//   - Riser, RiserFoot, RiserBoth or RiserSlope, shapes the steps between
//     landings, upright without it (#948, risers.go), and Chamfer is its size
//     in ordinary layers where it has one.
type Climb struct {
	High      float64  `json:"high"`
	Levels    int      `json:"levels,omitempty"`
	Order     string   `json:"order,omitempty"`
	Turns     string   `json:"turns,omitempty"`
	Full      float64  `json:"full,omitempty"`
	From      *float64 `json:"from,omitempty"`
	To        *float64 `json:"to,omitempty"`
	Flow      string   `json:"flow,omitempty"`
	FullSpeed float64  `json:"fullSpeed,omitempty"`
	Riser     string   `json:"riser,omitempty"`
	Chamfer   int      `json:"chamfer,omitempty"`
}

func (c *Climb) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	if !(c.High > 0) || c.High > maxClimbHigh {
		return bad("climb.high", fmt.Sprintf("The high rise must be above 0 and at most %s mm.", grouped(maxClimbHigh)))
	}
	if c.High <= q.Design.Relief {
		return bad("climb.high", "The high rise must be above the low rise.")
	}
	if c.Levels != 0 && (c.Levels < 2 || c.Levels > maxClimbLevels) {
		return bad("climb.levels", fmt.Sprintf("Landings must be a whole number, 2–%s.", grouped(maxClimbLevels)))
	}
	if err := c.validateChase(q); err != nil {
		return err
	}
	if err := c.validateFlow(q); err != nil {
		return err
	}
	if err := c.validateOrder(&q.Source); err != nil {
		return err
	}
	if err := c.validateTurns(q); err != nil {
		return err
	}
	if err := c.validateRiser(); err != nil {
		return err
	}
	switch {
	case q.Design.Treatment != Raised:
		return bad("design.treatment", "Only raised lines climb.")
	case q.Design.Floor == 0:
		return bad("design.floor", "A climbing relief needs a floor.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "A climbing relief prints face up.")
	case q.Source.Kind == PlanarGarden:
		return bad("source.kind", "A garden's circles have no far end to climb to.")
	}
	if len(q.Source.Circles) > 0 {
		return bad("source.circles", "A circle has no far end to climb to.")
	}
	for i, p := range q.Source.Polylines {
		if p.Climb != nil && (len(p.Points) != 2 || p.Closed) {
			return bad(fmt.Sprintf("source.polylines.%d.climb", i), "A climbing line is one segment: two points.")
		}
		if c := p.Climb; c != nil && !(c[0] >= 0 && c[0] <= 1 && c[1] >= 0 && c[1] <= 1) {
			return bad(fmt.Sprintf("source.polylines.%d.climb", i), "A line's progress must be 0–1 at each end.")
		}
	}
	return nil
}

// ClimbReport is what a climb did: the tops at the two ends, the regions
// of the partition and all its upright walls, in square millimeters, what
// each role's lines rise between, and each line that climbs.
type ClimbReport struct {
	Low     float64     `json:"low"`
	High    float64     `json:"high"`
	Regions int         `json:"regions"`
	Walls   float64     `json:"walls"`
	Roles   []ClimbRole `json:"roles"`
	Lines   []ClimbLine `json:"lines,omitempty"`
	// Omitted counts the climbing lines past maxClimbLines, which climb but
	// are not listed.
	Omitted int `json:"omitted,omitempty"`
	// Profiles holds ClimbSamples heights for each of Lines, the surface's
	// own at evenly spaced points from source to target: the line's where it
	// shows, a higher line's where one stands over it, and 0 past the disk.
	// It travels with the mesh, not in the JSON.
	Profiles []float64 `json:"-"`
	// A terraced climb's (#769): the levels asked for, the layer the floor's
	// top ends on, the landings something stands at, lowest first, and the
	// levels nothing does.
	Levels     int            `json:"levels,omitempty"`
	FloorLayer int            `json:"floorLayer,omitempty"`
	Landings   []ClimbLanding `json:"landings,omitempty"`
	Empty      []int          `json:"empty,omitempty"`
	// Smooth holds the smooth climb's heights beside Profiles, and Between
	// the way from it to the landings (climbField.between). Both travel with
	// the mesh.
	Smooth  []float64 `json:"-"`
	Between []float32 `json:"-"`
	// A climb in order's (#775): which way it runs, each member's height in
	// place of Lines, and the roles whose every line is the same for all the
	// members, which stay low. Trace runs along each member, x, y and the
	// surface's height in turn, NaN between two lines; it travels with the
	// mesh.
	Order   string        `json:"order,omitempty"`
	Members []ClimbMember `json:"members,omitempty"`
	Shared  []string      `json:"shared,omitempty"`
	Trace   []float32     `json:"-"`
	// A curve's that rises with its curvature (#776), in place of its lines.
	Turns *TurnReport `json:"turns,omitempty"`
	// A packing's that climbs by generation (#777), in place of its lines.
	Births *BirthReport `json:"births,omitempty"`
	// A loop's (#783), whose outlines are Members by their times.
	History *HistoryReport `json:"history,omitempty"`
	// Field is an implicit field's levels (#785), in the same way.
	Field *FieldReport `json:"field,omitempty"`
	// Chase is a pursuit's (#786), whose arms climb in time.
	Chase *ChaseReport `json:"chase,omitempty"`
	// Flow is a vector field's (#787), whose lines stand by their time or speed.
	Flow *FlowReport `json:"flow,omitempty"`
	// Loom is a loom's panel (#784), whose lines stand by which they are or along one.
	Loom *LoomReport `json:"loom,omitempty"`
	// The least distance between a filled field's level and the next, and which.
	tread  float64
	treads [2]int
	// What a profile did to the steps (#948), nil where they are upright.
	Riser *RiserReport `json:"riser,omitempty"`
	// How many lines of each role every member draws alike.
	sharedLines map[string]int
	// gentlest and steepest are the most and the least a climbing line runs
	// in the plan for each millimeter it rises, every line counted, and
	// shortest the least landing along one.
	gentlest, steepest, shortest float64
	// How the rays drawn meet their caustic, every ray counted (#772).
	contacts map[engine.Contact]int
	// The raised pieces too thin to print, and the level each stands on.
	fins     []Cell
	finLevel []int
}

// ClimbRole is the top, in millimeters above the bed, at the source and
// target of a role's lines; a frame's role is "frame".
type ClimbRole struct {
	Role string  `json:"role"`
	From float64 `json:"from"`
	To   float64 `json:"to"`
}

// ClimbLine is one line's climb: its whole segment in millimeters, before
// clipping, its length, and the share of it inside the disk where it is
// the highest line.
//
// A reflected or refracted ray (#772) says how it meets its caustic too. One
// without a real contact stays low: From and To are then the way it shows,
// forward to the disk's edge, and Length how far behind the curve its
// neighbors would cross it, 0 where they never do.
type ClimbLine struct {
	Contact engine.Contact `json:"contact,omitempty"`
	ID      string         `json:"id"`
	Role    string         `json:"role"`
	From    [2]float64     `json:"from"`
	To      [2]float64     `json:"to"`
	Length  float64        `json:"length"`
	Shown   float64        `json:"shown"`
}

// climbStroke is a straight stroke with its progress: s = s0 at o, rising
// by ds per unit of (x − o)·d̂/L along it, held within the stroke's ends.
//
// Chained, it is a stretch of a line whose height changes from stretch to
// stretch (turns.go). A round end that kept its end's height would then lift
// the line behind it, so a stretch holds only the points between the two lines
// through its ends, square to m0 and m1, and its progress runs from one to the
// other, each distance in millimeters along the stretch's middle. At a joint both neighbors share that line, which halves their angle,
// and so the height along it. A free end is round and level; one the disk cut
// climbs on past it.
type climbStroke struct {
	a, b       complex128
	s0, s1     float64 // progress at a and b
	chain      bool
	m0, m1     complex128
	ends, cuts [2]bool // whether a and b are free, or cut by the disk
	// ring, when not 0, makes it a whole circle about a, of this radius and
	// through b, at one height (#777).
	ring float64
	// arc, when set, makes it a lace's line from a to b, a segment or a minor
	// arc at its exact distance, at one height (#779). On a bowl its distances
	// are its image's on the design sphere, on (#780).
	arc   *Stroke
	on    *Sphere
	image *sphereArc
}

// from is how far x lies from the stroke's centerline.
func (s *climbStroke) from(x complex128) float64 {
	if s.ring > 0 {
		return math.Abs(cmplx.Abs(x-s.a) - s.ring)
	}
	if s.image != nil {
		return s.on.R * s.image.distance(s.on.Unit(x))
	}
	if s.arc != nil {
		return s.arc.Distance(x)
	}
	return segmentDistance(x, s.a, s.b)
}

// box holds the stroke's centerline.
func (s *climbStroke) box() (lo, hi complex128) {
	if s.ring > 0 {
		r := complex(s.ring, s.ring)
		return s.a - r, s.a + r
	}
	if s.arc != nil {
		return s.arc.Bounds()
	}
	return complex(math.Min(real(s.a), real(s.b)), math.Min(imag(s.a), imag(s.b))), complex(math.Max(real(s.a), real(s.b)), math.Max(imag(s.a), imag(s.b)))
}

// between is how far x lies from the line at a to the line at b, 0 to 1 between
// them, and whether the stretch holds it.
func (s *climbStroke) between(x complex128) (float64, bool) {
	u, v := dot(x-s.a, s.m0), dot(s.b-x, s.m1)
	w := 0.5
	if u+v > 0 {
		w = u / (u + v)
	} else if u > v {
		w = 1
	} else {
		w = 0
	}
	return w, (u >= 0 || s.ends[0]) && (v >= 0 || s.ends[1])
}

// within says whether x lies no farther than r from the stroke.
func (s *climbStroke) within(x complex128, r float64) bool {
	if s.ring > 0 || s.arc != nil {
		return s.from(x) <= r
	}
	e, p := s.b-s.a, x-s.a
	u := max(0, min(1, dot(p, e)/dot(e, e)))
	p -= complex(u, 0) * e
	return dot(p, p) <= r*r
}

// progress is the stretch's height at w, held past its ends but where the disk
// cut it.
func (s *climbStroke) progress(w float64) float64 {
	if w < 0 && !s.cuts[0] {
		w = 0
	}
	if w > 1 && !s.cuts[1] {
		w = 1
	}
	return math.Max(0, math.Min(1, s.s0+w*(s.s1-s.s0)))
}

// plane is a top z = z0 + gx·x + gy·y.
type plane struct{ z0, gx, gy float64 }

func (p plane) at(x complex128) float64 { return p.z0 + p.gx*real(x) + p.gy*imag(x) }
func (p plane) level() bool             { return p.gx == 0 && p.gy == 0 }

// climbField answers, at any point of the footprint, which plane stands
// highest. Label 1 is the low level, the curve's and frame's.
type climbField struct {
	strokes []climbStroke
	// sphere is a bowl's design sphere, where widths and radii are measured,
	// nil for a disk's plane (#780).
	sphere *Sphere
	// tapers says that a line may be cut short beside another it has run into
	// (settle, streamline.go), and its places drawn aside there.
	tapers bool
	// shares says that lines may run into each other and share a wall, which is
	// then smoothed (stepends.go), and keeps that a line's side stays its own
	// wherever no other shares it.
	shares, keeps bool
	half          float64
	clip          float64
	radius        float64
	low, high     float64
	// levels is a terraced climb's, nil for a smooth one, and rise the climb
	// as asked, before its ends move to whole layers.
	levels *climbLevels
	rise   float64
	// gap is the widest gap removal fills, and framed whether the frame
	// stands past clip.
	gap    float64
	framed bool
	// The frame's outer edge, and the floor's height.
	outer, floor float64
	planes       []plane // by label; 0 is the floor's, unused
	index        map[plane]int32
	// cells is each label's chained stretch, −1 for a plane's; chained whether
	// the strokes are such stretches, and near their level planes' labels, by
	// height in steps of climbSame.
	cells   []int32
	links   [][2]int32 // the stretches joined before and after each
	chained bool
	near    map[int64]int32
	// bands looks the stretches up, the highest first by tops, each one's
	// higher end: the most of them near a point are shorter than a line is
	// wide.
	bands strokeBands
	tops  []float64
	// rim is the frame's label.
	rim int32
	// clears, when above 0, is the wall under which a raised piece of a lace is
	// lowered to what it leans on (nested.go), and lowered the nodes that were,
	// each with the labels it had and has.
	clears  float64
	lowered map[int][2]int32
	// eye is a lace's hanging tab, negative inside it, which stands as the
	// frame does wherever no line crosses it (#779).
	eye func(complex128) float64
	// riser is the shape of the steps between landings, "" upright, and
	// chamfer its size in millimeters (risers.go).
	riser   string
	chamfer float64
	profile Profile
	risers  *risers
	// tops are the landings' triangles as built, for what reads the surface.
	built *risenTop
	// body, start and end are each stroke's labels, unless terraced.
	body, start, end []int32
	// tread is each terrace's label.
	tread []int32
	// lab is each grid node's label once partition has swept them, 0 outside
	// the plan, and drawn whether removal left the plan there as the bands
	// draw it.
	lab   []int32
	drawn []bool
	// flat looks up strokes none of which climbs along its length (order.go),
	// nil where one does.
	flat *flatStrokes
	// The strokes by place.
	x0, cell float64
	n        int
	buckets  [][]int32
	// refine, when set, splits each flat face for a bowl's wrap.
	refine faceRefiner
	// foot, when set, is where the sides' slopes end (gradeslope.go): the plan's
	// outline is then the field's own contour, which the foot lies clear of.
	foot *Contours
	// edge, above 0, is the circle in the plan's plane that a framed bowl's edge
	// lies on, so that its lip lies on the bed exactly.
	edge float64
	// keep has climbSolid leave the borders its solid was built from, which
	// slabs cuts into parts (#770).
	keep    bool
	borders *climbBorders
}

// climbBorders are the plan's points and borders, and the plaque's edge.
type climbBorders struct {
	pts  []complex128
	segs []climbSeg
	edge []int32
}

func (c *climbField) label(p plane) int32 {
	if l, ok := c.index[p]; ok {
		return l
	}
	key := int64(math.Round(p.z0 / climbSame))
	if c.chained {
		for d := int64(-1); d <= 1; d++ {
			if l, ok := c.near[key+d]; ok && math.Abs(c.planes[l].z0-p.z0) < climbSame {
				c.index[p] = l
				return l
			}
		}
		l := c.add(p, -1)
		c.index[p], c.near[key] = l, l
		return l
	}
	// A closed curve's first and last lines are one line, a rounding
	// apart: planes that agree over the whole plaque are one plane, or they
	// would trade wins along it.
	for l, q := range c.planes {
		if l > 0 && math.Abs(p.z0-q.z0)+c.radius*math.Hypot(p.gx-q.gx, p.gy-q.gy) < climbSame {
			c.index[p] = int32(l)
			return int32(l)
		}
	}
	l := c.add(p, -1)
	c.index[p] = l
	return l
}

func (c *climbField) add(p plane, cell int32) int32 {
	c.planes, c.cells = append(c.planes, p), append(c.cells, cell)
	return int32(len(c.planes) - 1)
}

// at is label l's height at x, wherever x lies; not the floor's. A stretch's
// runs on along its chain, to the one that holds x: where the line climbs
// steeply several fit between two nodes, and the border drawn between two that
// are not neighbors still stands at the chain's own height.
func (c *climbField) at(l int32, x complex128) float64 {
	k := c.cells[l]
	if k < 0 {
		return c.planes[l].at(x)
	}
	way := 0
	for range chainReach {
		s := &c.strokes[k]
		if next := c.links[k][1]; next >= 0 && way >= 0 && dot(s.b-x, s.m1) < 0 {
			k, way = next, 1
		} else if before := c.links[k][0]; before >= 0 && way <= 0 && dot(x-s.a, s.m0) < 0 {
			k, way = before, -1
		} else {
			break
		}
	}
	s := &c.strokes[k]
	w, _ := s.between(x)
	return c.top(s.progress(math.Max(-1, math.Min(2, w))))
}

// chainReach is how many stretches along its chain a label's height is sought:
// far more than a grid cell holds.
const chainReach = 256

// link finds the stretches each one joins at one height.
func (c *climbField) link() {
	from := map[complex128]int32{}
	for i, s := range c.strokes {
		if !s.ends[0] {
			from[s.a] = int32(i)
		}
	}
	c.links = make([][2]int32, len(c.strokes))
	for i := range c.links {
		c.links[i] = [2]int32{-1, -1}
	}
	for i, s := range c.strokes {
		if s.ends[1] {
			continue
		}
		// The next in line, unless the chain closes here.
		j := int32(i + 1)
		if i+1 == len(c.strokes) || c.strokes[j].ends[0] || c.strokes[j].a != s.b {
			var ok bool
			if j, ok = from[s.b]; !ok {
				continue
			}
		}
		// At a jump each side keeps its own height up to the wall.
		if c.strokes[j].s0 == s.s1 {
			c.links[i][1], c.links[j][0] = j, int32(i)
		}
	}
}

// level says whether label l stands at one height.
func (c *climbField) level(l int32) bool { return c.cells[l] < 0 && c.planes[l].level() }

// top is the height at progress s.
func (c *climbField) top(s float64) float64 {
	if c.levels != nil {
		return c.levels.tops[c.levels.of(s)]
	}
	// Exact at both ends, so that every line's end shares one plane.
	if s == 1 {
		return c.high
	}
	return c.low + (c.high-c.low)*s
}

// newClimbField takes the frame's own progress as rim: 0 stands it low.
func newClimbField(strokes []climbStroke, half, clip, radius, gap float64, framed bool, outer, floor, low, high, rim float64, levels *climbLevels) *climbField {
	c := &climbField{strokes: strokes, half: half, clip: clip, radius: radius, gap: gap, framed: framed, outer: outer, floor: floor, low: floor + low, high: floor + high, levels: levels, rise: high - low,
		planes: []plane{{}}, cells: []int32{-1}, index: map[plane]int32{}, near: map[int64]int32{},
		chained: slices.ContainsFunc(strokes, func(s climbStroke) bool { return s.chain })}
	if len(strokes) > 0 {
		c.sphere = strokes[0].on
	}
	if levels != nil {
		c.low, c.high = levels.tops[0], levels.tops[len(levels.tops)-1]
	}
	c.label(plane{z0: c.low})
	c.rim = c.label(plane{z0: c.top(rim)})
	if c.chained {
		c.link()
	}
	if levels != nil {
		for _, z := range levels.tops {
			c.tread = append(c.tread, c.label(plane{z0: z}))
		}
	} else {
		for i, s := range strokes {
			c.start = append(c.start, c.label(plane{z0: c.top(s.s0)}))
			c.end = append(c.end, c.label(plane{z0: c.top(s.s1)}))
			d := s.b - s.a
			if s.s0 == s.s1 {
				c.body = append(c.body, c.start[len(c.start)-1])
				continue
			}
			if s.chain {
				c.body = append(c.body, c.add(plane{}, int32(i)))
				continue
			}
			g := d * complex((c.high-c.low)*(s.s1-s.s0)/dot(d, d), 0)
			c.body = append(c.body, c.label(plane{z0: c.top(s.s0) - dot(g, s.a), gx: real(g), gy: imag(g)}))
		}
	}
	// Buckets of two line widths, or a filled gap's if that is wider, hold
	// the strokes whose bands reach them, with a margin for the lines a
	// filled gap lies between.
	c.cell = math.Max(math.Max(4*half, gap), radius/100)
	c.x0 = -radius - c.cell
	c.n = int(math.Ceil(2*(radius+c.cell)/c.cell)) + 1
	c.buckets = make([][]int32, c.n*c.n)
	for i, s := range strokes {
		reach := half + c.cell
		lo, hi := s.box()
		wide := c.wide(reach)
		i0, j0 := c.place(lo - complex(wide, wide))
		i1, j1 := c.place(hi + complex(wide, wide))
		for j := j0; j <= j1; j++ {
			for k := i0; k <= i1; k++ {
				mid := complex(c.x0+(float64(k)+0.5)*c.cell, c.x0+(float64(j)+0.5)*c.cell)
				if s.from(mid) <= reach+c.cell*math.Sqrt2/2 {
					c.buckets[j*c.n+k] = append(c.buckets[j*c.n+k], int32(i))
				}
			}
		}
	}
	if !slices.ContainsFunc(strokes, func(s climbStroke) bool { return s.s0 != s.s1 || s.chain && s.s0 != strokes[0].s0 }) {
		c.flat = newFlatStrokes(c)
	} else if c.chained {
		order := make([]int32, len(strokes))
		for i, s := range strokes {
			order[i] = int32(i)
			// One the disk cut climbs on past its end.
			top := math.Max(s.s0, s.s1)
			if s.cuts[0] || s.cuts[1] {
				top = 1
			}
			c.tops = append(c.tops, c.top(top))
		}
		slices.SortStableFunc(order, func(i, j int32) int { return cmp.Compare(c.tops[j], c.tops[i]) })
		c.bands = newStrokeBands(c, order)
	}
	return c
}

// radial is how far x lies from the center, as widths are measured, and wide the
// most of the plan's plane that a length takes: a bowl's shrinks it by half at
// most.
func (c *climbField) radial(x complex128) float64 {
	if c.sphere == nil {
		return cmplx.Abs(x)
	}
	return c.sphere.Radial(cmplx.Abs(x))
}

func (c *climbField) wide(v float64) float64 {
	if c.sphere == nil {
		return v
	}
	return 2 * v
}

// bare is whether no line covers x.
func (c *climbField) bare(x complex128) bool {
	i, j := c.place(x)
	return !slices.ContainsFunc(c.buckets[j*c.n+i], func(s int32) bool {
		_, d := c.on(s, x)
		return d <= c.half
	})
}

func (c *climbField) place(x complex128) (int, int) {
	at := func(v float64) int { return min(max(int(math.Floor((v-c.x0)/c.cell)), 0), c.n-1) }
	return at(real(x)), at(imag(x))
}

// on is stroke i's progress at x, unheld, and x's distance from it.
func (c *climbField) on(i int32, x complex128) (u, d float64) {
	s := &c.strokes[i]
	if s.ring > 0 || s.arc != nil {
		return 0.5, s.from(x)
	}
	e := s.b - s.a
	u = dot(x-s.a, e) / dot(e, e)
	v := math.Max(0, math.Min(1, u))
	return u, cmplx.Abs(x - s.a - complex(v, 0)*e)
}

// face is stroke i's label and height at the parameter u along it.
func (c *climbField) face(i int32, u float64) (int32, float64) {
	s := &c.strokes[i]
	v := math.Max(0, math.Min(1, u))
	at := s.s0 + v*(s.s1-s.s0)
	if s.chain && (u < 0 && s.cuts[0] || u > 1 && s.cuts[1]) {
		at, u = s.progress(u), 0.5 // it climbs on
	}
	if c.levels != nil {
		k := c.levels.of(at)
		return c.tread[k], c.levels.tops[k]
	}
	z := c.top(at)
	switch {
	case u <= 0:
		return c.start[i], z
	case u >= 1:
		return c.end[i], z
	}
	return c.body[i], z
}

// winner is the highest plane at a point of the footprint and its height:
// of the lines whose bands hold the point, or else, where removal filled a
// gap, the lowest of the lines and frame within the widest gap it fills, so
// that the taller ones' walls stay at their bands' edges. The frame stands
// low. Equal heights take the lesser plane, whatever order the lines came
// in.
func (c *climbField) winner(x complex128) (int32, float64) {
	r := c.radial(x)
	if r > c.clip {
		return c.rim, c.planes[c.rim].z0
	}
	if c.flat != nil {
		if s := c.flat.over(x); s != nil {
			return s.label, s.top
		}
	}
	if c.eye != nil && c.eye(x) <= 0 {
		return c.rim, c.planes[c.rim].z0
	}
	best, label := math.Inf(-1), int32(0)
	if c.chained && c.flat == nil {
		for _, s := range c.bands.at(x) {
			if c.higher(best, c.tops[s]) {
				break
			}
			w, holds := c.strokes[s].between(x)
			if !holds || !c.strokes[s].within(x, c.half) {
				continue
			}
			if l, z := c.face(s, w); c.higher(z, best) || !c.higher(best, z) && c.before(l, label) {
				best, label = z, l
			}
		}
		if label != 0 {
			return label, best
		}
	}
	i, j := c.place(x)
	least, nearest, at := math.Inf(1), int32(-1), 0.0
	for _, s := range c.buckets[j*c.n+i] {
		u, d := c.on(s, x)
		if d < least {
			least, nearest, at = d, s, u
		}
		if d > c.half {
			continue
		}
		if l, z := c.face(s, u); c.higher(z, best) || !c.higher(best, z) && c.before(l, label) {
			best, label = z, l
		}
	}
	if label != 0 {
		return label, best
	}
	if nearest < 0 || c.framed && c.clip-r <= c.gap {
		return c.rim, c.planes[c.rim].z0
	}
	if c.chained && c.flat == nil {
		if l, z := c.filling(x, c.buckets[j*c.n+i]); l != 0 {
			return l, z
		}
	}
	label, best = c.face(nearest, at)
	for _, s := range c.buckets[j*c.n+i] {
		u, d := c.on(s, x)
		if d > c.half+c.gap {
			continue
		}
		if l, z := c.face(s, u); z < best || z == best && c.before(l, label) {
			label, best = l, z
		}
	}
	return label, best
}

// filling is the lowest of the lines beside a filled place, each as high as it is
// where it passes nearest (#968). The lowest stretch within reach would be the one
// farthest down a slope, and each that came into reach would leave a nick across the
// filling. The label is 0 where no stretch holds the place.
func (c *climbField) filling(x complex128, near []int32) (label int32, best float64) {
	reach := c.half + c.gap
	from := func(s int32) float64 { return c.strokes[s].from(x) }
	for _, s := range near {
		d := from(s)
		w, holds := c.strokes[s].between(x)
		if !holds || d > reach {
			continue
		}
		// Whether its own line comes nearer, on this pass.
		nearer := false
		for way := range 2 {
			for o := c.links[s][way]; o >= 0 && o != s && !nearer; o = c.links[o][way] {
				e := from(o)
				if e > reach {
					break
				}
				if _, holds := c.strokes[o].between(x); holds {
					nearer = e < d || e == d && o < s
				}
			}
		}
		if nearer {
			continue
		}
		if l, z := c.face(s, w); label == 0 || c.higher(best, z) || !c.higher(z, best) && c.before(l, label) {
			label, best = l, z
		}
	}
	return label, best
}

// higher says whether z stands above y. Stretches of a line that passes twice
// over one place agree to a rounding, and would trade it back and forth.
func (c *climbField) higher(z, y float64) bool {
	if c.chained {
		return z > y+climbSame
	}
	return z > y
}

func (c *climbField) before(a, b int32) bool {
	if c.chained {
		return a < b
	}
	p, q := c.planes[a], c.planes[b]
	if p.level() != q.level() {
		return p.level()
	}
	return p.gx < q.gx || p.gx == q.gx && p.gy < q.gy
}

// climbSeg is a border from a to b with label l on its left and r on its
// right; 0 is the floor, and everything outside the plan.
type climbSeg struct{ a, b, l, r int32 }

const (
	// climbHalvings places a border to the last bit of its coordinates:
	// stopping at a nanometer leaves corners that far off the planes of the
	// faces around them, which the mesh check can read as contacts between
	// neighbors.
	climbHalvings = 50
	// climbCrumb is the most nodes a fragment sweep clears may have, and
	// climbSweeps the most rounds, since one fragment's leaving can strand
	// another: a longer run is a line of its own, however thin.
	climbCrumb  = 24
	climbSweeps = 8
	// climbWalkHalvings is how often a walk along a border halves the way
	// to a junction: to about a picometer of a cell.
	climbWalkHalvings = 38
	// climbSame is the difference in height, in millimeters, under which two
	// planes are one wherever the plaque reaches.
	climbSame = 1e-6
	// climbWeld is the difference in height, in millimeters, under which
	// two regions meeting at a point share it: the planes of a crease,
	// placed by halving, agree far closer, and a triple point within a
	// cell's clearance of where its planes meet about as well.
	climbWeld = 1e-3
	// chainWeld is climbWeld where lines are chains, in millimeters, a tenth of a
	// 0.2 mm layer: beside a tight turn a fragment too small for the grid gives
	// way to its neighbor, whose height there differs by about this, and the
	// step left is a wall no slicer sees and its triangles touch.
	chainWeld = 0.02
	// climbClear keeps a border this share of a step from the grid's
	// nodes, as snap keeps the outline.
	climbClear = 1e-3
)

// covered says whether a band or the frame holds x: the plan as drawn,
// before removal changed it.
func (c *climbField) covered(x complex128) bool {
	r := c.radial(x)
	if c.framed && r >= c.clip {
		return r <= c.outer
	}
	return r <= c.clip && c.banded(x)
}

// banded says whether x lies within a line's width, clipped or not.
func (c *climbField) banded(x complex128) bool {
	if c.flat != nil {
		return c.flat.over(x) != nil
	}
	if c.chained {
		for _, s := range c.bands.at(x) {
			if c.strokes[s].within(x, c.half) {
				return true
			}
		}
		return false
	}
	i, j := c.place(x)
	for _, s := range c.buckets[j*c.n+i] {
		if _, d := c.on(s, x); d <= c.half {
			return true
		}
	}
	return false
}

// height is label l's at x; the floor's is the floor.
func (c *climbField) height(l int32, x complex128) float64 {
	if l == 0 {
		return c.floor
	}
	return c.at(l, x)
}

// taller says whether label a stands higher than b about x.
func (c *climbField) taller(a, b int32, x complex128) bool {
	u, v := c.height(a, x), c.height(b, x)
	return c.higher(u, v) || !c.higher(v, u) && c.before(a, b)
}

// climbCell is a cell of the grid, or an edge of one, as the tracing reads
// it: its corner x0, its step and the field at its corners, (0, 0), (1, 0),
// (1, 1) and (0, 1). Where removal changed nothing at the corners, drawn,
// the plan there is the bands' own; elsewhere the field decides.
type climbCell struct {
	c     *climbField
	x0    complex128
	step  float64
	f     [4]float64
	drawn bool
	low   [][2]int32 // the landings lowered here, from and to
}

// box is the cell with nodes k at its corners, once drawn is known.
func (c *climbField) box(g *Grid, k [4]int) *climbCell {
	return &climbCell{c: c, x0: g.At(k[0]%g.NX, k[0]/g.NX), step: g.H,
		f:     [4]float64{g.F[k[0]], g.F[k[1]], g.F[k[2]], g.F[k[3]]},
		drawn: c.drawn[k[0]] && c.drawn[k[1]] && c.drawn[k[2]] && c.drawn[k[3]], low: c.lowerings(k[:]...)}
}

// lowerings are those of the nodes given.
func (c *climbField) lowerings(nodes ...int) (out [][2]int32) {
	if len(c.lowered) == 0 {
		return nil
	}
	for _, k := range nodes {
		if l, ok := c.lowered[k]; ok {
			out = append(out, l)
		}
	}
	return out
}

// label is the region at a point of the cell: the highest plane, or 0 for
// the floor.
func (k *climbCell) label(x complex128) int32 {
	on := k.c.covered(x)
	if !k.drawn {
		u, v := real(x-k.x0)/k.step, imag(x-k.x0)/k.step
		in := (1-v)*((1-u)*k.f[0]+u*k.f[1])+v*((1-u)*k.f[3]+u*k.f[2]) < 0
		// Filled, a gap joins the bands beside it; removed, a band's thin
		// part leaves.
		filled := false
		for q, f := range k.f {
			filled = filled || f < 0 && !k.c.covered(k.corner(q))
		}
		on = in || filled && on
	}
	if !on {
		return 0
	}
	l, z := k.c.winner(x)
	for _, w := range k.low {
		if z <= k.c.planes[w[0]].z0 && z > k.c.planes[w[1]].z0 {
			return w[1]
		}
	}
	return l
}

func (k *climbCell) corner(q int) complex128 {
	return k.x0 + complex(float64((q+1)/2%2)*k.step, float64(q/2)*k.step)
}

// leaves is where l, holding p, gives way on the way to q, and what is
// there instead.
func (k *climbCell) leaves(p, q complex128, l int32, halvings int) (t float64, next int32) {
	lo, hi := 0.0, 1.0
	next = -1
	for range halvings {
		mid := (lo + hi) / 2
		if w := k.label(p + complex(mid, 0)*(q-p)); w == l {
			lo = mid
		} else {
			hi, next = mid, w
		}
	}
	if next < 0 {
		next = k.label(q)
	}
	return (lo + hi) / 2, next
}

// leavesPlan is where, on the way from p to q, the plan ends.
func (k *climbCell) leavesPlan(p, q complex128) float64 {
	lo, hi := 0.0, 1.0
	for range climbHalvings {
		if mid := (lo + hi) / 2; k.label(p+complex(mid, 0)*(q-p)) != 0 {
			lo = mid
		} else {
			hi = mid
		}
	}
	return lo
}

// climbWalk follows the border of one region, the tallest of those that
// meet in a cell, from where it enters the cell to where it leaves. So what
// meets it does so on its own edge, which is as smooth as its line.
type climbWalk struct {
	k        *climbCell
	from, to complex128
	h        int32
	out      complex128 // the unit normal of the chord, away from h
}

func (k *climbCell) walk(h int32, from, to, inside complex128) *climbWalk {
	d := to - from
	out := complex(imag(d), -real(d)) / complex(math.Max(cmplx.Abs(d), 1e-300), 0)
	if dot(inside-from, out) > 0 {
		out = -out
	}
	return &climbWalk{k, from, to, h, out}
}

// at is the border's point beside t of the way along the chord, its offset
// from the chord, and the region beyond it. Guess and reach say where to
// look first.
func (w *climbWalk) at(t, guess, reach float64, halvings int) (x complex128, off float64, next int32, ok bool) {
	p := w.from + complex(t, 0)*(w.to-w.from)
	for ; ; reach *= 4 {
		reach = math.Min(reach, w.k.step)
		lo, hi := p+complex(guess-reach, 0)*w.out, p+complex(guess+reach, 0)*w.out
		if w.k.label(lo) == w.h && w.k.label(hi) != w.h {
			u, n := w.k.leaves(lo, hi, w.h, halvings)
			off = guess + (2*u-1)*reach
			return p + complex(off, 0)*w.out, off, n, true
		}
		if reach == w.k.step {
			return p, 0, -1, false
		}
	}
}

// until is how far along the border the region beyond it stays l, from its
// start, or with back from its end.
func (w *climbWalk) until(l int32, back bool) (t float64, x complex128) {
	a, b := 0.0, 1.0
	if back {
		a, b = b, a
	}
	offA, offB := 0.0, 0.0
	for range climbWalkHalvings {
		mid := (a + b) / 2
		size := math.Abs(b-a) * cmplx.Abs(w.to-w.from)
		_, off, n, ok := w.at(mid, (offA+offB)/2, math.Max(size/8, 1e-9), 14)
		if !ok {
			off = (offA + offB) / 2
		}
		if ok && n == l {
			a, offA = mid, off
		} else {
			b, offB = mid, off
		}
	}
	t = (a + b) / 2
	x, _, _, _ = w.at(t, (offA+offB)/2, 1e-7, climbHalvings)
	return t, x
}

// sweep clears the crumbs a thinning region leaves on the grid. A line that
// meets a taller one at a shallow angle narrows to nothing beside it; once
// it is narrower than a step, nodes catch it only here and there, and each
// would stand as a rib up the taller line's wall. A fragment nowhere two
// nodes wide, apart from a larger piece of its region, becomes the highest
// region below it that it borders, or, between taller ones alone, the
// lowest of those. So a thinning line ends once. A chain's stretches are often
// narrower than a step themselves, where the line climbs steeply: neighbors
// whose tops meet are one piece of it.
func (c *climbField) sweep(g *Grid, lab []int32) {
	if 2*c.half < 3*g.H {
		return // the lines themselves are this thin
	}
	n, m := g.NX, g.NY
	around := [4]int{1, n, -1, -n}
	// region is what a fragment is a fragment of: its label's, or the chain.
	region := func(l int32) int32 {
		if c.chained {
			return 1
		}
		return l
	}
	// The nodes at the grid's own edge are outside every plan.
	for range climbSweeps {
		piece := make([]int32, n*m)
		var members [][]int32
		largest := map[int32]int{}
		for k := range lab {
			if lab[k] == 0 || piece[k] != 0 {
				continue
			}
			members = append(members, []int32{int32(k)})
			id := int32(len(members))
			piece[k] = id
			for i := 0; i < len(members[id-1]); i++ {
				at := int(members[id-1][i])
				for _, d := range around {
					if l := at + d; l >= 0 && l < n*m && piece[l] == 0 && (lab[l] == lab[k] || c.runsOn(g, lab, at, l)) {
						piece[l] = id
						members[id-1] = append(members[id-1], int32(l))
					}
				}
			}
			largest[region(lab[k])] = max(largest[region(lab[k])], len(members[id-1]))
		}
		changed := false
		for _, nodes := range members {
			own := lab[nodes[0]]
			if len(nodes) == largest[region(own)] || len(nodes) > climbCrumb {
				continue
			}
			// same says whether a node is the fragment's: of its label, or, in a
			// chain, of its piece.
			same, id := func(k int) bool { return lab[k] == own }, piece[nodes[0]]
			if c.chained {
				same = func(k int) bool { return piece[k] == id }
			}
			thin := true
			for _, k := range nodes {
				at := int(k)
				if i, j := at%n, at/n; i+1 < n && j+1 < m && same(at+1) && same(at+n) && same(at+n+1) {
					thin = false
					break
				}
			}
			if !thin {
				continue
			}
			x := g.At(int(nodes[0])%n, int(nodes[0])/n)
			// fits says whether o's plane, carried over the fragment, stays
			// above the low top and on its own side of the fragment.
			fits := func(o int32, lower bool) bool {
				for _, k := range nodes {
					y := g.At(int(k)%n, int(k)/n)
					if o != 0 && c.height(o, y) < c.low-climbWeld || c.taller(lab[k], o, y) != lower {
						return false
					}
				}
				return true
			}
			below, above := int32(-1), int32(-1)
			for _, k := range nodes {
				for _, d := range around {
					l := int(k) + d
					if l < 0 || l >= n*m || same(l) {
						continue
					}
					switch o := lab[l]; {
					case o == below || o == above:
					case c.taller(own, o, x):
						if (below < 0 || c.taller(o, below, x)) && fits(o, true) {
							below = o
						}
					case (above < 0 || c.taller(above, o, x)) && fits(o, false):
						above = o
					}
				}
			}
			if below < 0 {
				below = above
			}
			if below < 0 {
				continue
			}
			// Where a line stops over another that runs on, what shows of that one beside
			// the round end is the wall's, not a dent in it.
			if above > 0 && c.tapers {
				if s, e, ok := c.endAt(x, above, 1.5*g.H); ok && c.beneath(s, e) {
					below = above
				}
			}
			for _, k := range nodes {
				lab[k] = below
			}
			changed = true
		}
		if !changed {
			return
		}
	}
}

// runsOn says whether the top runs on between two neighboring nodes of a chain,
// from one stretch to another whose height there is the same.
func (c *climbField) runsOn(g *Grid, lab []int32, k, l int) bool {
	if !c.chained || lab[k] == 0 || lab[l] == 0 {
		return false
	}
	x := (g.At(k%g.NX, k/g.NX) + g.At(l%g.NX, l/g.NX)) / 2
	return math.Abs(c.at(lab[k], x)-c.at(lab[l], x)) < chainWeld
}

// partition traces the regions of the footprint by highest plane. Each grid
// edge whose ends differ holds one border point, and a cell whose corners
// hold three regions, or four, gets points of its own where they meet. All
// of them lie on the edge of the tallest region there, so every wall
// follows its own line however many others meet it; only where removal
// filled or cleared the plan does an outline follow the field instead.
func (c *climbField) partition(g *Grid, lim Limits) ([]complex128, []climbSeg, error) {
	n, m := g.NX, g.NY
	lab := make([]int32, n*m)
	drawn := make([]bool, n*m)
	for j := range m {
		for i := range n {
			k := j*n + i
			x := g.At(i, j)
			if g.F[k] < 0 {
				lab[k], _ = c.winner(x)
			}
			drawn[k] = c.covered(x) == (g.F[k] < 0)
			// A chain's very edge can run along the nodes, where its distance rounds
			// either way: they are as drawn, though the outline passes beside them.
			if c.chained && !drawn[k] && math.Abs(g.F[k]) <= 1.01*snap*g.H {
				_, d := c.middle(x)
				drawn[k] = math.Abs(d-c.half) < 1e-9
			}
		}
	}
	var cleared map[int]int32
	if c.levels != nil {
		cleared = c.ledges(g, lab)
	}
	c.sweep(g, lab)
	settle()
	c.lab, c.drawn = lab, drawn
	var pts []complex128
	add := func(x complex128) int32 {
		pts = append(pts, x)
		return int32(len(pts) - 1)
	}
	vid := make([]int32, 2*n*m)
	for k := range vid {
		vid[k] = -1
	}
	// Whether one line can change labels along its side: a terraced one at its
	// steps, and a curve's from stretch to stretch.
	runs := c.levels != nil || c.chained
	// ends are the points put where a line ends, past a step on it.
	var ends []int32
	// stood is the region whose side a border from node k follows: a cleared
	// ledge's own, whatever landing it became.
	stood := func(k int) int32 {
		if l, ok := cleared[k]; ok {
			return l
		}
		return lab[k]
	}
	// edge is the border point between nodes k and l, k the lower: where
	// the taller region there ends, whatever lies between them, but for the
	// rest of its own line: a step (#948) or the next stretch (#949) must not
	// notch its side.
	edge := func(k, l, e int) int32 {
		if vid[e] >= 0 {
			return vid[e]
		}
		p, q := g.At(k%n, k/n), g.At(l%n, l/n)
		// The edge alone, so that both cells beside it read it alike.
		s := &climbCell{c: c, x0: p, step: g.H, f: [4]float64{g.F[k], g.F[l], g.F[l], g.F[k]}, drawn: drawn[k] && drawn[l]}
		if l == k+n {
			s.f = [4]float64{g.F[k], g.F[k], g.F[l], g.F[l]}
		}
		// The frame's own circles stay the field's: points exactly on one
		// circle have no best triangles, and the plaque's bottom would fan
		// from a single corner.
		if lab[k] == 0 && !c.banded(q) || lab[l] == 0 && !c.banded(p) {
			s.drawn = false
		}
		var t float64
		var beyond int32
		end := false
		if mid := (p + q) / 2; c.taller(lab[k], lab[l], mid) {
			own := stood(k)
			t, beyond = s.leaves(p, q, own, climbHalvings)
			if c.tapers && lab[l] == 0 && (s.label(p) != own || beyond != 0 && c.levelWith(own, beyond, p+complex(t, 0)*(q-p))) {
				// A patch taken into this region, or a line whose top is level with
				// this one's: the wall is where the plan ends.
				t, end = s.leavesPlan(p, q), true
			}
			if runs && !end && lab[l] == 0 && beyond != 0 {
				t, end = c.lineEnds(s, p, q, own, t)
			}
			if c.tapers && !end && beyond != lab[l] {
				t = c.sideOf(s, p, q, own, t)
			}
		} else {
			own := stood(l)
			t, beyond = s.leaves(q, p, own, climbHalvings)
			if c.tapers && lab[k] == 0 && (s.label(q) != own || beyond != 0 && c.levelWith(own, beyond, q+complex(t, 0)*(p-q))) {
				t, end = s.leavesPlan(q, p), true
			}
			if runs && !end && lab[k] == 0 && beyond != 0 {
				t, end = c.lineEnds(s, q, p, own, t)
			}
			if c.tapers && !end && beyond != lab[k] {
				t = c.sideOf(s, q, p, own, t)
			}
			t = 1 - t
		}
		t = math.Max(climbClear, math.Min(1-climbClear, t))
		vid[e] = add(p + complex(t, 0)*(q-p))
		if end {
			ends = append(ends, vid[e])
		}
		return vid[e]
	}
	var segs []climbSeg
	// taken are the crossings a junction shares: one each, or two regions
	// could meet across a point alone.
	taken := map[int32]bool{}
	for j := 0; j < m-1; j++ {
		for i := 0; i < n-1; i++ {
			k := [4]int{j*n + i, j*n + i + 1, (j+1)*n + i + 1, (j+1)*n + i}
			L := [4]int32{lab[k[0]], lab[k[1]], lab[k[2]], lab[k[3]]}
			if L[0] == L[1] && L[1] == L[2] && L[2] == L[3] {
				continue
			}
			// v[q] is the border between corners q and q + 1.
			var v [4]int32
			var xs []int
			for q := range 4 {
				v[q] = -1
				if L[q] == L[(q+1)%4] {
					continue
				}
				switch q {
				case 0:
					v[q] = edge(k[0], k[1], 2*k[0])
				case 1:
					v[q] = edge(k[1], k[2], 2*k[1]+1)
				case 2:
					v[q] = edge(k[3], k[2], 2*k[3])
				case 3:
					v[q] = edge(k[0], k[3], 2*k[0]+1)
				}
				xs = append(xs, q)
			}
			if len(pts) > lim.Vertices {
				return nil, nil, limitError{"number of contour vertices"}
			}
			spoke := func(q int, to int32) {
				if v[q] != to {
					segs = append(segs, climbSeg{v[q], to, L[q], L[(q+1)%4]})
				}
			}
			if len(xs) == 2 {
				spoke(xs[0], v[xs[1]])
				continue
			}
			box := c.box(g, k)
			// held is a junction, inside its cell. One that falls on a
			// crossing it joins is that crossing: beside it, it would turn
			// the taller wall for a few micrometers.
			within := func(x complex128) complex128 {
				lo, hi := box.x0+complex(climbClear*g.H, climbClear*g.H), box.x0+complex((1-climbClear)*g.H, (1-climbClear)*g.H)
				return complex(math.Max(real(lo), math.Min(real(hi), real(x))), math.Max(imag(lo), math.Min(imag(hi), imag(x))))
			}
			held := func(x complex128, of ...int) int32 {
				for _, q := range of {
					if cmplx.Abs(x-pts[v[q]]) < 2*climbClear*g.H && !taken[v[q]] {
						taken[v[q]] = true
						return v[q]
					}
				}
				return add(within(x))
			}
			// tallest is the corner, of those given, whose region stands
			// highest about the cell.
			center := box.x0 + complex(g.H/2, g.H/2)
			tallest := func(of ...int) int {
				best := of[0]
				for _, q := range of[1:] {
					if c.taller(L[q], L[best], center) {
						best = q
					}
				}
				return best
			}
			if len(xs) == 3 {
				// Three regions meet, one holding two corners. The tallest's
				// border runs between the two crossings beside it.
				h := tallest(0, 1, 2, 3)
				from, to := h, (h+3)%4
				if L[(h+1)%4] == L[h] {
					from = (h + 1) % 4
				}
				if L[(h+3)%4] == L[h] {
					to = (h + 2) % 4
				}
				_, x := box.walk(L[h], pts[v[from]], pts[v[to]], box.corner(h)).until(L[(from+1)%4], false)
				id := held(x, xs...)
				for _, q := range xs {
					spoke(q, id)
				}
				continue
			}
			// Four borders. Opposite corners of one region join, and cut off
			// the others, or the others join between them.
			p := -1
			if L[0] == L[2] || L[1] == L[3] {
				p = c.joins(g, k, L, box.corner)
				if L[p] == L[p+2] {
					for _, q := range []int{p + 1, (p + 3) % 4} {
						segs = append(segs, climbSeg{v[q], v[(q+3)%4], L[q], L[p]})
					}
					continue
				}
			}
			h := tallest(0, 1, 2, 3)
			next := func(q int) int { return (q + 1) % 4 }
			across, last := (h+2)%4, (h+3)%4
			var x [4]complex128 // the junction at each corner cut off
			w := box.walk(L[h], pts[v[h]], pts[v[last]], box.corner(h))
			t1, x1 := w.until(L[next(h)], false)
			t2, x2 := w.until(L[last], true)
			// Whether the tallest reaches the corner across.
			meets := t2 > t1+1e-3
			if p >= 0 {
				meets = h%2 == p%2
			}
			switch {
			case meets && L[h] != L[across]:
				if t2 <= t1 {
					x1, x2 = pts[v[h]]+(x1-pts[v[h]])*complex(1-climbClear, 0), x1
				}
				p = h
				x[next(h)], x[last] = x1, x2
			case L[h] == L[across]:
				// The tallest holds two corners, each cut off by the others.
				p = next(h)
				x[h] = x1
				_, x[across] = box.walk(L[h], pts[v[across]], pts[v[next(h)]], box.corner(across)).until(L[last], false)
			default:
				p = next(h)
				x[h] = x1
				// The other three meet on the taller of them's border.
				switch a := tallest(next(h), across, last); a {
				case across:
					_, x[across] = box.walk(L[a], pts[v[across]], pts[v[next(h)]], box.corner(a)).until(L[last], false)
				case next(h):
					_, x[across] = box.walk(L[a], pts[v[a]], x1, box.corner(a)).until(L[across], false)
				default:
					_, x[across] = box.walk(L[a], x1, pts[v[across]], box.corner(a)).until(L[next(h)], false)
				}
			}
			// Each junction with the two crossings beside its corner, and
			// the border between the two junctions. Where they would run
			// into each other, as when a fifth region passes unseen, they
			// go to the middle of their own halves.
			cut := [2]int{(p + 1) % 4, (p + 3) % 4}
			ends := func(q int) [2]complex128 { return [2]complex128{pts[v[(q+3)%4]], pts[v[q]]} }
			// clear settles both inside the cell, and parts two that fall
			// together toward their own crossings.
			clear := func(a, b [2]complex128) bool {
				y, z := within(x[cut[0]]), within(x[cut[1]])
				if cmplx.Abs(y-z) < climbClear*g.H {
					y += ((a[0]+a[1])/2 - y) * complex(0.01, 0)
					z += ((b[0]+b[1])/2 - z) * complex(0.01, 0)
				}
				x[cut[0]], x[cut[1]] = y, z
				return cmplx.Abs(y-z) >= climbClear*g.H/10 && apart(y, a, z, b)
			}
			if a, b := ends(cut[0]), ends(cut[1]); !clear(a, b) {
				// Cut the tallest's corner off alone, on its own border,
				// before giving that up too.
				if L[h] != L[across] && (L[next(h)] != L[last] || p%2 != h%2) {
					p = next(h)
					cut = [2]int{across, h}
					f := ends(across)
					for _, u := range []float64{0.5, 0.1, 0.01} {
						if x[h], x[across] = x1, (f[0]+f[1])/2+complex(u, 0)*(x1-(f[0]+f[1])/2); clear(f, ends(h)) {
							break
						}
					}
					a, b = ends(cut[0]), ends(cut[1])
				}
				if !clear(a, b) {
					mid := (a[0] + a[1] + b[0] + b[1]) / 4
					x[cut[0]], x[cut[1]] = (a[0]+a[1]+mid)/3, (b[0]+b[1]+mid)/3
				}
			}
			var id [2]int32
			for s, q := range cut {
				id[s] = held(x[q], (q+3)%4, q)
				spoke((q+3)%4, id[s])
				spoke(q, id[s])
			}
			segs = append(segs, climbSeg{id[0], id[1], L[p], L[(p+2)%4]})
		}
	}
	if runs {
		pts, segs = c.squareSteps(pts, segs, ends, g)
	}
	return pts, segs, nil
}

// apart says whether two junctions x and y, each joined to its two
// crossings and to the other, leave those borders clear of each other.
func apart(x complex128, a [2]complex128, y complex128, b [2]complex128) bool {
	meet := func(p, q, r, s complex128) bool {
		side := func(u, v, w complex128) bool { return cross(v-u, w-u) > 0 }
		return side(p, q, r) != side(p, q, s) && side(r, s, p) != side(r, s, q)
	}
	for _, u := range a {
		for _, w := range b {
			if meet(x, u, y, w) {
				return false
			}
		}
	}
	// The border between them lies between the two pairs.
	m := y - x
	for _, e := range [2][3]complex128{{x, a[0], a[1]}, {y, b[0], b[1]}} {
		if cross(m, e[1]-e[0])*cross(m, e[2]-e[0]) >= 0 {
			return false
		}
	}
	return true
}

// joins says which opposite corners, 0 and 2 or 1 and 3, meet across a
// cell whose four neighbors all differ. The outline decides as the flat
// relief's does; inside it, the corner pair holding the center's winner,
// or else the higher pair.
func (c *climbField) joins(g *Grid, k [4]int, L [4]int32, corner func(int) complex128) int {
	z0, z1 := L[0] == 0 || L[2] == 0, L[1] == 0 || L[3] == 0
	if z0 || z1 {
		other := 0 // the pair without the floor
		if z0 {
			other = 1
		}
		if L[0] == L[2] && z0 || L[1] == L[3] && z1 {
			if (g.F[k[0]]+g.F[k[1]]+g.F[k[2]]+g.F[k[3]])/4 >= 0 {
				return 1 - other
			}
		}
		return other
	}
	x := (corner(0) + corner(2)) / 2
	w, _ := c.winner(x)
	switch {
	case w == L[0] || w == L[2]:
		return 0
	case w == L[1] || w == L[3]:
		return 1
	}
	if c.at(L[0], x)+c.at(L[2], x) >= c.at(L[1], x)+c.at(L[3], x) {
		return 0
	}
	return 1
}

// climbSolid builds the partition's solid: the floor and bottom as
// Solidify's, a plane over each region, and upright walls where regions
// of different heights border. At a rest of 0 it is openwork, which only a
// graded lace is (#779): the plan alone, down to the bed.
func (c *climbField) climbSolid(g *Grid, b Base, rest float64, lim Limits) (*Mesh, *ClimbReport, error) {
	trace := c.partition
	if len(c.strokes) > 0 && (c.strokes[0].ring > 0 || c.strokes[0].arc != nil) {
		trace = c.nested
	}
	pts, segs, err := trace(g, lim)
	settle()
	if err != nil {
		return nil, nil, err
	}
	if c.edge > 0 {
		for i, x := range pts {
			// The tracing keeps it off the grid's nodes by less.
			if a := cmplx.Abs(x); math.Abs(a-c.edge) < g.H/10 {
				pts[i] = x * complex(c.edge/a, 0)
			}
		}
	}
	// A corner may lie a cell past its line's own band, where a steep plane
	// would leave the range every line keeps to.
	over := func(x complex128, l int32) float64 {
		if l == 0 {
			return rest
		}
		if c.risers != nil {
			return c.risers.height(l, x)
		}
		return math.Max(c.low, math.Min(c.high, c.at(l, x)))
	}
	z := func(p, l int32) float64 { return over(pts[p], l) }
	weld := climbWeld
	if c.chained {
		weld = chainWeld
	}
	segs = straightBorders(pts, segs)
	settle()
	if c.riser != "" {
		r := newRisers(c, g, pts, segs)
		if err := r.fits(c.profile); err != nil {
			return nil, nil, err
		}
		r.runs()
		r.reach(pts, segs)
		pts, segs = r.split(pts, segs)
		c.risers = r
		settle()
	}
	// Where the higher side changes along a border, the border gets a point
	// of equal heights. Two stretches of a chain can trade sides at a step,
	// where one's own height lines cross; the point then takes one of the two.
	even := map[int32]bool{}
	for i := range segs {
		s := segs[i]
		d0, d1 := z(s.a, s.l)-z(s.a, s.r), z(s.b, s.l)-z(s.b, s.r)
		if s.l == 0 || s.r == 0 || !(d0 > weld && d1 < -weld || d0 < -weld && d1 > weld) {
			continue
		}
		p, q := pts[s.a], pts[s.b]
		lo, hi := 0.0, 1.0
		for range climbHalvings {
			mid := (lo + hi) / 2
			if x := p + complex(mid, 0)*(q-p); (over(x, s.l)-over(x, s.r) > 0) == (d0 > 0) {
				lo = mid
			} else {
				hi = mid
			}
		}
		at := (lo + hi) / 2
		if c.chained {
			// A step at an end would leave two points in one place.
			at = math.Max(climbClear, math.Min(1-climbClear, at))
		}
		pts = append(pts, p+complex(at, 0)*(q-p))
		x := int32(len(pts) - 1)
		even[x] = true
		segs[i].b = x
		segs = append(segs, climbSeg{x, s.b, s.l, s.r})
	}

	// Each point's heights, ascending, those within climbWeld of the next
	// made one, and which of them each region there has.
	type at struct{ p, l int32 }
	levels := make([][]float64, len(pts))
	level := map[at]int{}
	labels := make([][]int32, len(pts))
	for _, s := range segs {
		for _, p := range []int32{s.a, s.b} {
			for _, l := range []int32{s.l, s.r} {
				if !slices.Contains(labels[p], l) {
					labels[p] = append(labels[p], l)
				}
			}
		}
	}
	for p, ls := range labels {
		slices.SortFunc(ls, func(a, b int32) int {
			if d := z(int32(p), a) - z(int32(p), b); d != 0 {
				return int(math.Copysign(1, d))
			}
			return int(a - b)
		})
		from := 0
		for i := range ls {
			if i+1 < len(ls) && (even[int32(p)] || z(int32(p), ls[i+1])-z(int32(p), ls[i]) < weld) {
				continue
			}
			// The level one's height when one of them is level.
			h := z(int32(p), ls[from])
			for _, l := range ls[from : i+1] {
				if v := z(int32(p), l); c.risers != nil {
					// A landing's own top before a face a rounding from it.
					if slices.Contains(c.levels.tops, v) {
						h = v
					}
				} else if l == 0 || c.level(l) {
					h = v
				}
			}
			for _, l := range ls[from : i+1] {
				level[at{int32(p), l}] = len(levels[p])
			}
			levels[p] = append(levels[p], h)
			from = i + 1
		}
	}

	settle()
	m := &Mesh{}
	ids := map[[2]int32]int32{}
	open := rest == 0
	vid := func(p int32, k int) int32 { // k = −1 is the bottom
		if open && k == 0 && level[at{p, 0}] == 0 && slices.Contains(labels[p], 0) {
			k = -1 // no floor above it
		}
		key := [2]int32{p, int32(k)}
		if v, ok := ids[key]; ok {
			return v
		}
		h := 0.0
		if k >= 0 {
			h = levels[p][k]
		}
		v := int32(len(m.V) / 3)
		ids[key] = v
		m.V = append(m.V, real(pts[p]), imag(pts[p]), h)
		return v
	}
	fewer := ""
	if c.levels != nil {
		fewer = "fewer landings, "
	}
	tri := func(a, b, c int32) error {
		m.T = append(m.T, a, b, c)
		if len(m.T)/3 > lim.Triangles {
			return fmt.Errorf("the solid would pass its ceiling of %d triangles: choose %sa smaller plaque, wider lines or a coarser grid step: %w", lim.Triangles, fewer, ErrLimit)
		}
		return nil
	}
	// The face of label l at the height z, −1 the bottom.
	face := func(polys []Polygon, l int32, z float64) error {
		k := func(p int32) int {
			if l < 0 {
				return -1
			}
			return level[at{p, l}]
		}
		down := l < 0
		for _, p := range polys {
			ts, err := Triangulate(pts, p)
			if err != nil {
				return err
			}
			if c.refine != nil {
				from := len(pts)
				if pts, ts, err = c.refine(pts, ts, z); err != nil {
					return err
				}
				for i := from; i < len(pts); i++ {
					levels, labels = append(levels, []float64{z}), append(labels, []int32{l})
					level[at{int32(i), l}] = 0
				}
			}
			for _, t := range ts {
				a, b, c := vid(t[0], k(t[0])), vid(t[1], k(t[1])), vid(t[2], k(t[2]))
				if down {
					b, c = c, b
				}
				if err := tri(a, b, c); err != nil {
					return err
				}
			}
		}
		return nil
	}

	// Each region's top.
	bounds := make([][][2]int32, len(c.planes))
	for _, s := range segs {
		bounds[s.l] = append(bounds[s.l], [2]int32{s.a, s.b})
		bounds[s.r] = append(bounds[s.r], [2]int32{s.b, s.a})
	}
	rep := &ClimbReport{Low: c.low, High: c.high}
	area := make([]float64, len(c.planes))
	var corners map[int32][]complex128
	var sides map[int32][][2]complex128
	if c.risers != nil {
		corners, sides = c.risers.ends()
		c.built = &risenTop{}
	}
	for l := 1; l < len(bounds); l++ {
		if len(bounds[l]) == 0 {
			continue
		}
		loops, err := chainLoops(pts, bounds[l])
		if err != nil {
			return nil, nil, err
		}
		polys, orphans := Nest(pts, loops)
		if len(orphans) > 0 {
			return nil, nil, errors.New("a hole of a climbing region lies in no piece of it")
		}
		rep.Regions += len(polys)
		for _, l2 := range loops {
			area[l] += Area(pts, l2)
		}
		if c.risers == nil {
			if err := face(polys, int32(l), c.planes[l].z0); err != nil {
				return nil, nil, err
			}
			continue
		}
		for _, p := range polys {
			from := len(pts)
			var ts [][3]int32
			if pts, ts, err = c.risers.fill(pts, p, int32(l), corners[int32(l)], sides[int32(l)]); err != nil {
				return nil, nil, err
			}
			for i := from; i < len(pts); i++ {
				levels = append(levels, []float64{c.risers.height(int32(l), pts[i])})
				level[at{int32(i), int32(l)}] = 0
			}
			for _, t := range ts {
				var v [3]int32
				b := risenTriangle{l: int32(l), p: t}
				for i, p := range t {
					k := level[at{p, int32(l)}]
					v[i], b.z[i] = vid(p, k), levels[p][k]
				}
				c.built.tris = append(c.built.tris, b)
				if err := tri(v[0], v[1], v[2]); err != nil {
					return nil, nil, err
				}
			}
		}
	}
	if c.risers != nil {
		area[c.tread[slices.Index(c.levels.tops, c.planes[c.rim].z0)]] += area[c.rim]
	}

	if c.levels != nil {
		c.landings(rep, area)
	}
	if c.risers != nil {
		c.flats(rep, pts)
	}

	settle()
	// The floor and the bottom. Label 0 bounds the openings and, framed,
	// the outside of the plaque, whose loop is the edge.
	loops, err := chainLoops(pts, bounds[0])
	if err != nil {
		return nil, nil, err
	}
	var edge []int32
	onEdge := map[[2]int32]bool{}
	largest := func(loops [][]int32) int {
		best, e := 0.0, -1
		for i, l := range loops {
			if a := math.Abs(Area(pts, l)); a > best {
				best, e = a, i
			}
		}
		return e
	}
	if c.foot != nil {
		plan := make([][]int32, len(loops))
		side := map[uint64]int32{}
		for _, s := range segs {
			if s.l == 0 || s.r == 0 {
				side[edgeKey(s.a, s.b)] = s.l + s.r
			}
		}
		for i, l := range loops {
			plan[i] = slices.Clone(l)
			slices.Reverse(plan[i])
		}
		from := int32(len(pts))
		footZ := rest
		if open {
			footZ = openworkFoot
		}
		for _, x := range c.foot.Points {
			level[at{int32(len(pts)), 0}] = 0
			pts, levels, labels = append(pts, x), append(levels, []float64{footZ}), append(labels, nil)
		}
		var foot [][]int32
		for _, l := range c.foot.Loops {
			r := make([]int32, len(l))
			for k, v := range l {
				r[k] = v + from
			}
			foot = append(foot, r)
		}
		if b.Framed {
			e := largest(plan)
			if e < 0 {
				return nil, nil, errors.New("a framed plaque needs its frame")
			}
			edge = plan[e]
			for k := range edge {
				onEdge[[2]int32{edge[k], edge[(k+1)%len(edge)]}] = true
			}
			plan = slices.Delete(plan, e, e+1)
			foot = slices.Delete(foot, largest(foot), largest(foot)+1)
		} else {
			for k := range b.Segments {
				edge = append(edge, int32(len(pts)))
				level[at{int32(len(pts)), 0}] = 0
				pts, levels, labels = append(pts, cmplx.Rect(b.Radius, 2*math.Pi*float64(k)/float64(b.Segments))), append(levels, []float64{rest}), append(labels, nil)
			}
		}
		foot = keepHolding(pts, foot, plan, true)
		band, steps, err := slopeBand(pts, plan, foot, side)
		if err != nil {
			return nil, nil, err
		}
		top := func(q bandCorner) int32 {
			if q.l < 0 {
				return vid(q.p, 0)
			}
			return vid(q.p, level[at{q.p, q.l}])
		}
		for _, t := range band {
			if err := tri(top(t[0]), top(t[1]), top(t[2])); err != nil {
				return nil, nil, err
			}
		}
		for _, s := range steps {
			a, z := level[at{s.p, s.from}], level[at{s.p, s.to}]
			for k := a; k != z; {
				next := k + 1
				if z < a {
					next = k - 1
				}
				if err := tri(vid(s.p, k), top(s.about), vid(s.p, next)); err != nil {
					return nil, nil, err
				}
				k = next
			}
		}
		// The shell between the feet, or openwork's upright hair under them, and
		// the bottom.
		bottom := [][]int32{edge}
		if open {
			bottom = append(bottom, foot...)
			for _, l := range foot {
				for k := range l {
					p, q := l[k], l[(k+1)%len(l)]
					if err := tri(vid(p, -1), vid(q, -1), vid(q, 0)); err != nil {
						return nil, nil, err
					}
					if err := tri(vid(p, -1), vid(q, 0), vid(p, 0)); err != nil {
						return nil, nil, err
					}
				}
			}
		} else {
			void := [][]int32{edge}
			for _, l := range foot {
				r := slices.Clone(l)
				slices.Reverse(r)
				void = append(void, r)
			}
			floors, orphans := Nest(pts, void)
			if len(orphans) > 0 {
				return nil, nil, errors.New("the sloped plan leaves the plaque")
			}
			if err := face(floors, 0, rest); err != nil {
				return nil, nil, err
			}
		}
		beds, orphans := Nest(pts, bottom)
		if len(orphans) > 0 {
			return nil, nil, errors.New("a hole of the sloped plan lies in no piece of it")
		}
		if err := face(beds, -1, 0); err != nil {
			return nil, nil, err
		}
	} else if open {
		for _, l := range loops {
			slices.Reverse(l)
		}
		floors, orphans := Nest(pts, loops)
		if len(orphans) > 0 {
			return nil, nil, errors.New("a hole of the plan lies in no piece of it")
		}
		if err := face(floors, -1, 0); err != nil {
			return nil, nil, err
		}
	} else if b.Framed {
		best, e := 0.0, -1
		for i, l := range loops {
			if a := -Area(pts, l); a > best {
				best, e = a, i
			}
		}
		if e < 0 {
			return nil, nil, errors.New("a framed plaque needs its frame")
		}
		edge = append(edge, loops[e]...)
		slices.Reverse(edge)
		for k := range edge {
			onEdge[[2]int32{edge[k], edge[(k+1)%len(edge)]}] = true
		}
		loops = slices.Delete(loops, e, e+1)
	} else {
		if b.Segments < 3 {
			return nil, nil, errors.New("the plaque needs at least three sides")
		}
		for k := range b.Segments {
			p := int32(len(pts))
			pts = append(pts, cmplx.Rect(b.Radius, 2*math.Pi*float64(k)/float64(b.Segments)))
			levels, labels = append(levels, []float64{rest}), append(labels, nil)
			level[at{p, 0}] = 0
			edge = append(edge, p)
		}
		loops = append(loops, edge)
	}
	if !open && c.foot == nil {
		floors, orphans := Nest(pts, loops)
		if len(orphans) > 0 {
			return nil, nil, errors.New("the plan leaves the plaque")
		}
		if err := face(floors, 0, rest); err != nil {
			return nil, nil, err
		}
		if err := face([]Polygon{{Outer: edge}}, -1, 0); err != nil {
			return nil, nil, err
		}
	}

	if c.keep {
		c.borders = &climbBorders{pts, segs, edge}
	}
	if c.risers != nil {
		c.built.pts, c.built.levels = pts, levels
		c.built.side = func(p, l int32) float64 { return levels[p][level[at{p, l}]] }
	}

	// wall joins a to b from levels la and lb up to ha and hb, facing
	// right of a → b, through every level between them.
	wall := func(a, b int32, la, lb, ha, hb int) error {
		h := func(p int32, k int) float64 {
			if k < 0 {
				return 0
			}
			return levels[p][k]
		}
		rep.Walls += cmplx.Abs(pts[b]-pts[a]) * (h(a, ha) - h(a, la) + h(b, hb) - h(b, lb)) / 2
		for la < ha || lb < hb {
			p, q := vid(a, la), vid(b, lb)
			var err error
			if lb == hb || la < ha && h(a, la+1) <= h(b, lb+1) {
				la++
				err = tri(p, q, vid(a, la))
			} else {
				lb++
				err = tri(p, q, vid(b, lb))
			}
			if err != nil {
				return err
			}
		}
		return nil
	}
	for _, s := range segs {
		a, b := s.a, s.b
		if c.foot != nil && (s.l == 0 || s.r == 0) && !onEdge[[2]int32{a, b}] && !onEdge[[2]int32{b, a}] {
			continue // the band has it
		}
		la, lb, ha, hb := level[at{a, s.r}], level[at{b, s.r}], level[at{a, s.l}], level[at{b, s.l}]
		switch {
		case open: // its edge stands on the bed as its other sides do
			if la > ha || lb > hb {
				a, b, la, lb, ha, hb = b, a, hb, ha, lb, la
			}
		case onEdge[[2]int32{a, b}]:
			la, lb = -1, -1
		case onEdge[[2]int32{b, a}]:
			a, b, la, lb, ha, hb = b, a, -1, -1, lb, la
		case la > ha || lb > hb:
			a, b, la, lb, ha, hb = b, a, hb, ha, lb, la
		}
		if err := wall(a, b, la, lb, ha, hb); err != nil {
			return nil, nil, err
		}
	}
	if !b.Framed {
		for k := range edge {
			if err := wall(edge[k], edge[(k+1)%len(edge)], -1, -1, 0, 0); err != nil {
				return nil, nil, err
			}
		}
	}
	return m, rep, nil
}

// straightBorders drops, as Contours.dropStraight does, points within
// straight of their neighbors' chord, where the same two regions border on
// both sides. Both tops are planes, so the chord keeps their heights.
func straightBorders(pts []complex128, segs []climbSeg) []climbSeg {
	in, out := make([][]int32, len(pts)), make([][]int32, len(pts))
	for i, s := range segs {
		// Every border at a point, whichever way it runs.
		out[s.a] = append(out[s.a], int32(i))
		in[s.b] = append(in[s.b], int32(i))
	}
	dead := make([]bool, len(segs))
	swap := func(s *climbSeg) { s.a, s.b, s.l, s.r = s.b, s.a, s.r, s.l }
	joined := map[[2]int32]bool{}
	for _, s := range segs {
		joined[[2]int32{min(s.a, s.b), max(s.a, s.b)}] = true
	}
	replace := func(list []int32, from, to int32) {
		for k := range list {
			if list[k] == from {
				list[k] = to
			}
		}
	}
	for changed := true; changed; {
		changed = false
		for v := range int32(len(pts)) {
			if len(in[v])+len(out[v]) != 2 {
				continue
			}
			both := append(append([]int32(nil), in[v]...), out[v]...)
			i, j := both[0], both[1]
			p, q := segs[i], segs[j]
			if p.b != v {
				swap(&p)
			}
			if q.a != v {
				swap(&q)
			}
			if p.l != q.l || p.r != q.r || p.a == q.b || joined[[2]int32{min(p.a, q.b), max(p.a, q.b)}] {
				continue
			}
			a, x, b := pts[p.a], pts[v], pts[q.b]
			chord := b - a
			if d := math.Abs(cross(chord, x-a)) / cmplx.Abs(chord); !(d < straight && dot(x-a, b-x) > 0) {
				continue
			}
			delete(joined, [2]int32{min(p.a, v), max(p.a, v)})
			delete(joined, [2]int32{min(v, q.b), max(v, q.b)})
			joined[[2]int32{min(p.a, q.b), max(p.a, q.b)}] = true
			// i becomes a → b; its place at a may change sides.
			if segs[i].a == p.a {
				// already leaves a
			} else {
				out[p.a] = append(out[p.a], i)
				in[p.a] = slices.DeleteFunc(in[p.a], func(s int32) bool { return s == i })
			}
			segs[i] = climbSeg{p.a, q.b, p.l, p.r}
			if segs[j].b == q.b {
				replace(in[q.b], j, i)
			} else {
				out[q.b] = slices.DeleteFunc(out[q.b], func(s int32) bool { return s == j })
				in[q.b] = append(in[q.b], i)
			}
			dead[j] = true
			in[v], out[v] = nil, nil
			changed = true
		}
	}
	live := segs[:0]
	for i, s := range segs {
		if !dead[i] {
			live = append(live, s)
		}
	}
	return live
}

// ClimbSamples is how many points of a line its profile holds.
const ClimbSamples = 257

// maxClimbLines bounds the lines a report lists, and so its profiles at
// 4 MB: every line one study can draw, where an engraving's members could
// list many times that for a reader who follows one at a time.
const maxClimbLines = 2048

// report lists the line p, from its source a to its target b in millimeters.
// A ray that stays low has no target: it is listed along the way it shows,
// with how far behind the curve its neighbors cross it.
func (c *climbField) report(r *ClimbReport, p planarPath, a, b complex128, behind float64) {
	length := cmplx.Abs(b - a)
	s0, s1 := p.climb[0], p.climb[1]
	if p.contact != "" {
		if r.contacts == nil {
			r.contacts = map[engine.Contact]int{}
		}
		r.contacts[p.contact]++
	}
	if s0 == s1 {
		length = behind
		b = c.exit(a, b)
	} else {
		run := length / (c.rise * math.Abs(s1-s0))
		r.gentlest = math.Max(r.gentlest, run)
		if r.steepest == 0 || run < r.steepest {
			r.steepest = run
			if c.levels != nil {
				r.shortest = c.levels.shortestLanding(run * c.rise)
			}
		}
	}
	if len(r.Lines) >= maxClimbLines {
		r.Omitted++
		return
	}
	l := ClimbLine{ID: p.id, Role: p.role, Contact: p.contact, From: [2]float64{real(a), imag(a)}, To: [2]float64{real(b), imag(b)}, Length: length}
	inside, shown := 0, 0
	for k := range ClimbSamples {
		u := float64(k) / (ClimbSamples - 1)
		x := a + complex(u, 0)*(b-a)
		// A low ray's last point is on the clip circle itself.
		if cmplx.Abs(x) > c.clip+climbSame {
			r.Profiles = append(r.Profiles, 0)
			continue
		}
		_, z := c.winner(x)
		r.Profiles = append(r.Profiles, c.surface(x))
		inside++
		if z <= c.top(s0+u*(s1-s0))+climbSame {
			shown++
		}
	}
	if inside > 0 {
		l.Shown = float64(shown) / float64(inside)
	}
	r.Lines = append(r.Lines, l)
}

// exit is where a line from a through b last leaves the disk, or, where it
// never enters it, a point on its way there as far as the disk is wide.
func (c *climbField) exit(a, b complex128) complex128 {
	d := (b - a) / complex(cmplx.Abs(b-a), 0)
	along := -dot(a, d)
	if h := c.clip*c.clip - math.Pow(cross(d, a), 2); h > 0 && along+math.Sqrt(h) > 0 {
		return a + d*complex(along+math.Sqrt(h), 0)
	}
	return a + d*complex(2*c.clip, 0)
}

// lowContacts are the ways a ray can stay low, as a count of them reads.
var lowContacts = []struct {
	contact   engine.Contact
	one, many string
}{
	{engine.ContactVirtual, "would meet its neighbors only behind the curve", "would meet their neighbors only behind the curve"},
	{engine.ContactParallel, "runs parallel to its neighbors", "run parallel to their neighbors"},
	{engine.ContactReflected, "is totally reflected", "are totally reflected"},
	{engine.ContactUnsettled, "turns too sharply to settle where it meets its neighbors", "turn too sharply to settle where they meet their neighbors"},
}

func rays(n int) string {
	if n == 1 {
		return "1 ray"
	}
	return fmt.Sprintf("%d rays", n)
}

// whyLow counts the rays that stay low and says why.
func whyLow(contacts map[engine.Contact]int) (low int, why string) {
	var parts []string
	for _, k := range lowContacts {
		n := contacts[k.contact]
		if n == 0 {
			continue
		}
		low += n
		does := k.many
		if n == 1 {
			does = k.one
		}
		parts = append(parts, fmt.Sprintf("%d %s", n, does))
	}
	return low, strings.Join(parts, "; ")
}

// risesNowhere refuses a climb of light alone that no ray meets ahead of
// the curve, where neither a ray nor the caustic would rise.
func risesNowhere(studies []engine.Request, paths []planarPath) error {
	for _, q := range studies {
		if !optical(q.Kind) {
			return nil
		}
	}
	contacts := map[engine.Contact]int{}
	for _, p := range paths {
		if p.climb[1] > 0 {
			return nil
		}
		if p.contact != "" {
			contacts[p.contact]++
		}
	}
	msg := "Nothing rises here: no ray meets its neighbors ahead of the curve."
	switch low, why := whyLow(contacts); {
	case low > 1 && len(contacts) == 1:
		msg += " All " + why + "."
	case low > 0:
		msg += fmt.Sprintf(" Of %s, %s.", rays(low), why)
	}
	return &FieldError{"climb", msg + " Move the light or change the study, or choose another height."}
}

// checks are a climb's own: the rise it must print, the layers its peak
// takes, and the treads the layers cut a smooth climb into.
func (r *ClimbReport) checks(q PlanarSolidRequest) []CheckItem {
	rise := q.Climb.High - q.Design.Relief
	out := []CheckItem{
		{ID: "climb", Label: "Climb from low to high", Required: true, Status: pass(rise >= q.Profile.ZDetail), Evidence: Exact,
			Value: rise, Limit: q.Profile.ZDetail, Hint: "Raise the high rise, or lower the low one, until they differ by the finest height step."},
		layerNote("layers-peak", "Highest top in layers", r.peak(), q.Profile),
	}
	if r.Order != "" {
		out = append(out, r.orderChecks(q)...)
	}
	if r.Births != nil {
		out[0].Hint = "Use more layers per generation."
		out = append(out, r.Births.check())
	}
	if r.History != nil {
		out = append(out, r.historyChecks(q)...)
	}
	if r.Field != nil {
		if r.Levels == 1 {
			out = out[1:] // one height climbs nowhere
		}
		out = append(out, r.Field.checks(q, r.tread, r.treads)...)
	}
	if r.Turns != nil {
		if r.Turns.Reading == TurnsSigned {
			// Each way has half the rise.
			out[0].Label, out[0].Value = "Climb from neutral to either end", rise/2
			out[0].Status = pass(rise/2 >= q.Profile.ZDetail)
		}
		out = append(out, r.turnChecks()...)
	}
	if r.Chase != nil {
		out = append(out, r.Chase.check())
	}
	if r.Flow != nil {
		out = append(out, r.Flow.checks()...)
	}
	if r.Loom != nil {
		out = append(out, r.Loom.checks()...)
	}
	if low, why := whyLow(r.contacts); low > 0 {
		out = append(out, CheckItem{ID: "climb-low", Label: "Rays that stay low", Evidence: Exact, Status: StatusWarn, Value: float64(low),
			Detail: fmt.Sprintf("%d of %s: %s", low, rays(low+r.contacts[engine.ContactReal]), why)})
	}
	if q.Climb.Levels > 0 {
		if out = append(out, r.landingChecks(q)...); r.Riser != nil {
			out = append(out, r.Riser.checks()...)
		}
		return out
	}
	if r.gentlest > 0 {
		h := q.Profile.LayerHeight
		long := fmt.Sprintf("%.3g–%.3g", h*r.steepest, h*r.gentlest)
		if one := fmt.Sprintf("%.3g", h*r.gentlest); long == one+"–"+one {
			long = one
		}
		out = append(out, CheckItem{ID: "climb-steps", Label: "Smooth climb in layers", Status: StatusWarn, Evidence: Exact, Value: h * r.gentlest,
			Detail: fmt.Sprintf("each %.3g mm layer shows as a step %s mm long; thinner layers make it smoother", h, long)})
	}
	return out
}
