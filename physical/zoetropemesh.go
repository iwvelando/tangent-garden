package physical

// The geometry of the zoetrope's print (zoetrope.go): the fitted
// dimensions, the drum with its rails, pocket numbers and hub, the stand,
// and the relief tiles.
//
// Lengths are millimeters. The drum's frame is package zoetrope's: z = 0 is
// the pictures' foot, which is the top of the drum's floor, and picture k's
// middle is at azimuth 90° − k·360°/N. A pocket is drawn in its own plan, w
// to the right as seen from the axis and u outward: the point w + iu, turned
// clockwise by k pitches.

import (
	"fmt"
	"math"
	"math/cmplx"
	"slices"

	"tangentgarden/zoetrope"
)

// Dimensions that follow no setting.
const (
	// The floor, and the wall over the slits: as the study draws them.
	zoetropeFloor = 3
	zoetropeRim   = 6
	// A rail's lips are this thick, and its web at least this wide: three
	// lines of a 0.4 mm nozzle.
	zoetropeLip = 1.2
	zoetropeWeb = 1.2
	// A lip reaches at most this far over a tile's edge, and stays this far
	// from the ink beyond the tile's own play.
	zoetropeHold  = 1.2
	zoetropeClear = 0.05
	// A grip stays this far below the slits, and is at most this tall and
	// wide.
	zoetropeGripGap   = 0.5
	zoetropeGripTall  = 8
	zoetropeGripWide  = 12
	zoetropeGripLeast = 1
	// Numbers are this deep, and their cells at most this large on the floor
	// and on a tile.
	zoetropeDigitDeep  = 0.4
	zoetropeDigitFloor = 1.2
	zoetropeDigitTile  = 2
	// The hub: its seat's half angle and the spindle's, the tip's radius, the
	// roof over the seat, the mouth's relief for the first layer's spread,
	// its least wall and the most it stands above the floor.
	zoetropeSeatAngle  = 35 * math.Pi / 180
	zoetropeTipAngle   = 25 * math.Pi / 180
	zoetropeTip        = 1
	zoetropeHubRoof    = 2
	zoetropeMouth      = 0.4
	zoetropeHubWall    = 3
	zoetropeHubTall    = 30
	zoetropeSleeve     = 4
	zoetropeUnderLines = 1
	// The stand: its share of the drum's width, its thickness, its least gap
	// under the drum and what is left of it when the drum leans.
	zoetropeStandShare = 0.65
	zoetropeStandTall  = 4
	zoetropeGap        = 2
	zoetropeLeanRoom   = 1
	// Circles are drawn within this of round.
	zoetropeRound = 0.01
)

// zoetropeShape is every dimension of a print.
type zoetropeShape struct {
	drum  zoetrope.Drum
	strip *zoetrope.Strip
	n     int
	alpha float64 // half a pitch, in radians

	base, relief, fit float64
	// The groove: its front and back; the web's side from a pocket's middle,
	// the tile's half width, and the lips' edge.
	front, back, web, half, lip float64
	grip, gripWide              float64
	ink                         float64 // the ink's reach from a tile's middle

	spindle, bore, hub            float64 // radii
	top, apex, roof, tip          float64 // heights: the hub's, its seat's, the seat's foot, the spindle's tip
	eye                           float64 // the lowest eye that sees a whole picture
	shoulder, lean, stand, gap    float64
	tileDigit, floorDigit, number float64
}

// zoetropeReach is how far the strip's ink lies from a picture's middle,
// along the strip and up and down.
func zoetropeReach(s *zoetrope.Strip) (side, low, high float64) {
	low, high = math.Inf(1), math.Inf(-1)
	for _, row := range s.Places {
		for _, p := range row {
			side = math.Max(side, math.Abs(p.X)+s.Style.Body/2*s.Style.Stretch)
			low, high = math.Min(low, p.Y-s.Style.Body/2), math.Max(high, p.Y+s.Style.Body/2)
		}
	}
	if s.Style.Line > 0 {
		for _, path := range s.Paths {
			for _, p := range path {
				side = math.Max(side, math.Abs(p.X)+s.Style.Line/2)
				low, high = math.Min(low, p.Y-s.Style.Line/2), math.Max(high, p.Y+s.Style.Line/2)
			}
		}
	}
	return
}

// fitZoetrope works the dimensions out, refusing what cannot be built under
// the field that rules it.
func fitZoetrope(q ZoetropeSolidRequest, b *zoetrope.Build) (zoetropeShape, error) {
	d := b.Drum
	s := zoetropeShape{drum: d, strip: b.Strip, n: d.Count, alpha: math.Pi / float64(d.Count), base: q.Base, relief: q.Relief, fit: q.Fit}
	p := q.Profile
	tan, cos := math.Tan(s.alpha), math.Cos(s.alpha)
	if across := 2 * (d.Shell + d.Wall); across > zoetropeMost {
		return s, &FieldError{"source.drum.radius", fmt.Sprintf("The drum would be %s mm across, past the widest bed a printer profile can hold, %s mm.", grouped(math.Round(across)), grouped(zoetropeMost))}
	}
	ground := d.Radius + q.Relief
	s.front, s.back = ground-q.Fit/2, ground+q.Base+q.Fit/2
	if s.front-zoetropeLip <= 0 {
		return s, &FieldError{"source.drum.radius", "The drum is too small for rails: raise its radius."}
	}
	s.web = s.front*tan - math.Max(zoetropeWeb, p.XYDetail)/2/cos
	s.half = s.web - q.Fit/2
	var low, high float64
	s.ink, low, high = zoetropeReach(b.Strip)
	free := s.half - s.ink - q.Fit/2 - zoetropeClear
	hold := math.Min(zoetropeHold, free)
	if p.ExtrusionWidth >= zoetropeHold {
		return s, &FieldError{"profile.extrusionWidth", fmt.Sprintf("A rail reaches at most %s mm over a tile, so the extrusion width must be below that.", mm(zoetropeHold))}
	}
	if least := q.Fit/2 + p.ExtrusionWidth; hold < least {
		// The ink stands as far in as the margin or farther.
		need := d.TileWidth()/2 - (s.half - least - q.Fit/2 - zoetropeClear)
		margin := fmt.Sprintf("return to the zoetrope and set the margin to %s mm or more.", atLeast(need))
		// With this margin, the loosest groove whose lips still hold: a wider
		// one brings the lips' reach in from both sides and asks more of it.
		most, reach := q.Fit+(free-least)/(1.5+tan/2), 2*(zoetropeHold-p.ExtrusionWidth)
		switch says := "The rails could not hold a tile this loose clear of the ink: it can be %s mm or less"; {
		case most <= 0:
			return s, &FieldError{"source.drum.margin", "The rails that hold the tiles would cover the ink: " + margin}
		case q.Fit <= reach:
			return s, &FieldError{"fit", fmt.Sprintf(says+", or "+margin, atMost(most))}
		default:
			return s, &FieldError{"fit", fmt.Sprintf(says+".", atMost(math.Min(most, reach)))}
		}
	}
	s.lip = s.half - hold
	if low < 0 || high > d.TileHeight {
		return s, &FieldError{"source.drum.margin", "The ink runs past the pictures' edge: return to the zoetrope and raise the margin."}
	}
	// The groove's back must stand in front of the round wall where the web
	// meets it: what that leaves for a tile and ink so tall, together.
	both := func(relief float64) float64 {
		web := s.web + (relief-q.Relief)*tan
		return math.Sqrt(math.Max(0, d.Shell*d.Shell-web*web)) - zoetropeClear - d.Radius - q.Fit/2
	}
	if room := both(q.Relief) - q.Relief; q.Base > room {
		// Ink as tall as all the room there is sets the web, and so the room,
		// for any that fits.
		switch most := both(both(0)); {
		case most <= 0:
			return s, &FieldError{"fit", "This clearance leaves no room for a tile in front of the slit wall: lower it."}
		case room <= 0:
			return s, &FieldError{"relief", fmt.Sprintf("Ink this tall reaches the slit wall: with this clearance, it and the tile under it together can be %s mm or less.", atMost(most))}
		}
		return s, &FieldError{"base", fmt.Sprintf("A tile this thick reaches the slit wall: with this relief and clearance it can be %s mm or less.", atMost(room))}
	}

	if s.grip = math.Min(zoetropeGripTall, d.SlitBottom-d.TileHeight-zoetropeGripGap); s.grip < zoetropeGripLeast {
		s.grip = 0
	}
	s.gripWide = math.Min(zoetropeGripWide, s.half)
	// The study's lowest eye looks over the slits' foot alone. Inside it the
	// line falls on past the near tiles: over a grip where the slits stand
	// over the pictures' middles, and between two over a rail.
	near, over := d.Radius, d.TileHeight+s.grip
	if d.OverJoints() {
		near, over = (s.front-zoetropeLip)/cos, d.TileHeight
	}
	s.eye = math.Max(b.Optics.EyeLow, over*(d.Distance+d.Radius)/(d.Radius+near))

	s.spindle = q.Spindle / 2
	s.bore = s.spindle + q.Play/2
	s.hub = s.bore + math.Max(zoetropeHubWall, WallNeed(p))
	// The lowest line that shows a whole picture runs from the lowest useful
	// eye, under the near slit's foot, to the picture's foot. Over the hub's
	// far side it is lowest.
	far := d.Distance + d.Radius
	lines := b.Optics.EyeLow * (1 - (d.Distance+s.hub)/far)
	s.top = math.Min(zoetropeHubTall, lines-zoetropeUnderLines)
	s.apex = s.top - math.Max(zoetropeHubRoof, p.Floor)
	s.roof = s.apex - s.bore/math.Tan(zoetropeSeatAngle)
	tip := s.tipRadius()
	s.tip = s.apex - tip/math.Tan(zoetropeSeatAngle)
	s.shoulder = s.tip - (s.spindle-tip)/math.Tan(zoetropeTipAngle)
	mouth := -zoetropeFloor + zoetropeMouth
	if (s.hub >= s.front-zoetropeLip-1 || s.shoulder-mouth < zoetropeSleeve || s.roof <= mouth) && q.Play > q.Spindle {
		return s, &FieldError{"play", "The hub around a bore this loose would hide the pictures or reach the tiles: lower the clearance."}
	}
	if s.hub >= s.front-zoetropeLip-1 {
		return s, &FieldError{"spindle", "The hub around this spindle reaches the tiles: make the spindle thinner."}
	}
	if s.shoulder-mouth < zoetropeSleeve || s.roof <= mouth {
		return s, &FieldError{"spindle", fmt.Sprintf("The hub can stand %s mm above the floor before it hides a picture, too low for a spindle this thick: make it thinner.", mm(math.Max(0, s.top)))}
	}
	s.lean = math.Asin(math.Min(1, q.Play/2/(s.tip-mouth)))
	s.stand = math.Max(zoetropeStandShare*(d.Shell+d.Wall), s.spindle+10)
	s.gap = math.Max(zoetropeGap, s.stand*math.Sin(s.lean)+zoetropeLeanRoom)

	// Numbers, as large as fits; none where their strokes would not print.
	cols := float64(4*len(fmt.Sprint(s.n)) - 1)
	least := math.Max(p.XYGap, p.ExtrusionWidth)
	s.tileDigit = math.Min(zoetropeDigitTile, math.Min((2*s.half-4)/cols, (d.TileHeight-4)/5))
	if s.tileDigit < least || q.Base < 3*zoetropeDigitDeep {
		s.tileDigit = 0
	}
	edge := s.front - zoetropeLip - 1.5
	c := math.Min(zoetropeDigitFloor, (edge-s.hub-1)/5)
	// Across, between the pocket's two sides where the number is nearest the
	// axis.
	c = math.Min(c, (2*edge*tan-2)/(cols+10*tan))
	if c >= least {
		s.floorDigit, s.number = c, edge-2.5*c
	}
	return s, nil
}

func (s *zoetropeShape) tipRadius() float64 { return math.Min(zoetropeTip, s.spindle/3) }

// hold is how far a lip reaches over a tile's edge, with the tile in the
// middle of its pocket.
func (s *zoetropeShape) hold() float64 { return s.half - s.lip }

// turned carries a pocket's plan to pocket k.
func (s *zoetropeShape) turned(k int, p complex128) complex128 {
	return p * cmplx.Rect(1, -2*s.alpha*float64(k))
}

// around is the point at radius r and an angle clockwise from a pocket's
// middle.
func around(r, angle float64) complex128 {
	sin, cos := math.Sincos(angle)
	return complex(r*sin, r*cos)
}

// breaks divides the angles between the given ones into steps of at most
// step.
func breaks(step float64, at ...float64) []float64 {
	slices.Sort(at)
	at = slices.CompactFunc(at, func(a, b float64) bool { return math.Abs(b-a) < 1e-9 })
	out := []float64{at[0]}
	for i := 1; i < len(at); i++ {
		n := math.Max(1, math.Ceil((at[i]-at[i-1])/step-1e-9))
		for j := 1.0; j < n; j++ {
			out = append(out, at[i-1]+(at[i]-at[i-1])*j/n)
		}
		out = append(out, at[i])
	}
	return out
}

// drumMesh is the drum: floor, hub, rails, slit wall and rim.
func (s *zoetropeShape) drumMesh() (*Mesh, error) {
	d, a, n := s.drum, s.alpha, s.n
	sh := newSheets()
	in, out := d.Shell, d.Shell+d.Wall
	foot, rim := -float64(zoetropeFloor), d.SlitTop+zoetropeRim
	// The points of one circle, by pocket: each from its left side (the
	// joint with the pocket before it) clockwise, the next pocket's first
	// closing it.
	type circle struct {
		ids    [][]int32
		angles []float64
	}
	ring := func(r float64, angles []float64) circle {
		c := circle{angles: angles}
		for k := range n {
			var l []int32
			for _, t := range angles[:len(angles)-1] {
				l = append(l, sh.point(s.turned(k, around(r, t))))
			}
			c.ids = append(c.ids, l)
		}
		for k := range n {
			c.ids[k] = append(c.ids[k], c.ids[(k+1)%n][0])
		}
		return c
	}
	// whole is a circle counterclockwise.
	whole := func(c circle) []int32 {
		var l []int32
		for k := range n {
			l = append(l, c.ids[k][:len(c.ids[k])-1]...)
		}
		return reversed(l)
	}
	// part is pocket k's points between two of its angles, clockwise.
	part := func(c circle, k int, from, to float64) []int32 {
		var l []int32
		for i, t := range c.angles {
			if t > from-1e-9 && t < to+1e-9 {
				l = append(l, c.ids[k][i])
			}
		}
		return l
	}
	step := func(r float64) float64 { return 2 * math.Pi / float64(roundSides(r, zoetropeRound)) }
	// The bore's sides, not its corners, keep the clearance.
	small := breaks(step(s.bore), -a, a)
	bore := ring(s.bore/math.Cos((small[1]-small[0])/2), small)
	mouth := ring((s.bore+zoetropeMouth)/math.Cos((small[1]-small[0])/2), small)
	hub := ring(s.hub, breaks(step(s.hub), -a, a))

	// The slits: over a pocket's middle for an even count, over its sides
	// for an odd one.
	slitIn, slitOut := math.Asin(d.Slit/2/in), math.Asin(d.Slit/2/out)
	shoulder := math.Asin(s.lip / in)
	insides, outsides := []float64{-a, -shoulder, shoulder, a}, []float64{-a, a}
	if d.OverJoints() {
		slitIn, slitOut = a-slitIn, a-slitOut
	}
	insides, outsides = append(insides, -slitIn, slitIn), append(outsides, -slitOut, slitOut)
	inner := ring(in, breaks(step(in), insides...))
	outer := ring(out, breaks(step(out), outsides...))

	roof := s.apex
	floor := [][2]float64{{foot, 0}}
	cells := []cell{
		{poly: Polygon{Outer: whole(bore)}, solid: [][2]float64{{s.roof, s.top}}, roof: &roof},
		{poly: Polygon{Outer: whole(mouth), Holes: [][]int32{reversed(whole(bore))}}, solid: [][2]float64{{foot + zoetropeMouth, s.top}}},
		{poly: Polygon{Outer: whole(hub), Holes: [][]int32{reversed(whole(mouth))}}, solid: [][2]float64{{foot, s.top}}},
	}
	// The lips' front corner on each joint: pocket k's left.
	u := s.front - zoetropeLip
	var corners []int32
	for k := range n {
		corners = append(corners, sh.point(s.turned(k, complex(-u*math.Tan(a), u))))
	}
	for k := range n {
		// One side's rail, from the lip's edge out to the wall.
		at := func(w, u float64) int32 { return sh.point(s.turned(k, complex(w, u))) }
		right := []int32{at(s.lip, u), at(s.lip, s.front), at(s.web, s.front), at(s.web, s.back), at(s.lip, s.back)}
		left := []int32{at(-s.lip, u), at(-s.lip, s.front), at(-s.web, s.front), at(-s.web, s.back), at(-s.lip, s.back)}
		l, r := corners[k], corners[(k+1)%n]
		open := slices.Clone(hub.ids[k])
		open = append(append(open, r), right...)
		open = append(open, reversed(part(inner, k, -shoulder, shoulder))...)
		open = append(append(open, reversed(left)...), l)
		f := cell{poly: Polygon{Outer: open}, solid: floor}
		if s.floorDigit > 0 {
			var loops [][]int32
			for _, pts := range numeral(k+1, s.floorDigit) {
				for i := range pts {
					pts[i] = s.turned(k, pts[i]+complex(0, s.number))
				}
				loops = append(loops, sh.loop(pts))
			}
			strokes, _ := Nest(sh.pts, loops)
			for _, p := range strokes {
				cells = append(cells, cell{poly: p, solid: [][2]float64{{foot, -zoetropeDigitDeep}}})
				f.poly.Holes = append(f.poly.Holes, reversed(p.Outer))
				for _, h := range p.Holes {
					cells = append(cells, cell{poly: Polygon{Outer: reversed(h)}, solid: floor})
				}
			}
		}
		cells = append(cells, f)
		rail := [][2]float64{{foot, d.TileHeight}}
		cells = append(cells, cell{solid: rail, poly: Polygon{Outer: slices.Concat([]int32{r}, reversed(part(inner, k, shoulder, a)), reversed(right))}},
			cell{solid: rail, poly: Polygon{Outer: slices.Concat([]int32{l}, left, reversed(part(inner, k, -a, -shoulder)))}})
		wall := func(slit bool, from, to, outFrom, outTo float64) {
			solid := [][2]float64{{foot, rim}}
			if slit {
				solid = [][2]float64{{foot, d.SlitBottom}, {d.SlitTop, rim}}
			}
			cells = append(cells, cell{solid: solid, poly: Polygon{Outer: slices.Concat(part(inner, k, from, to), reversed(part(outer, k, outFrom, outTo)))}})
		}
		odd := d.OverJoints()
		wall(odd, -a, -slitIn, -a, -slitOut)
		wall(!odd, -slitIn, slitIn, -slitOut, slitOut)
		wall(odd, slitIn, a, slitOut, a)
	}
	if err := sh.extrude(cells); err != nil {
		return nil, err
	}
	return sh.m, nil
}

// standMesh is the stand, where it carries the drum.
func (s *zoetropeShape) standMesh() *Mesh {
	top := -zoetropeFloor - s.gap
	tip := s.tipRadius()
	return lathe([][2]float64{{0, top - zoetropeStandTall}, {s.stand, top - zoetropeStandTall}, {s.stand, top - 1}, {s.stand - 1, top},
		{s.spindle + 1, top}, {s.spindle, top + 1}, {s.spindle, s.shoulder}, {tip, s.tip}, {0, s.tip}}, roundSides(s.stand, zoetropeRound))
}

// outline is a tile's edge, its picture's foot along y = 0, counterclockwise
// from the lower left; the grip, when there is one, is its points 3 to 6.
func (s *zoetropeShape) outline() []complex128 {
	w, h := s.half, s.drum.TileHeight
	out := []complex128{complex(-w, 0), complex(w, 0), complex(w, h)}
	if s.grip > 0 {
		g := s.gripWide / 2
		out = append(out, complex(g, h), complex(g, h+s.grip), complex(-g, h+s.grip), complex(-g, h))
	}
	return append(out, complex(-w, h))
}

// tileMesh is picture k's tile, face up: x to the right and y up as the
// observer sees it, its back on z = 0. Its grip is in the ink too, so that it
// is lost against the drum's black over the pictures, and its step gives a
// finger something to lift by.
func (s *zoetropeShape) tileMesh(k int, ink *Contours) (*Mesh, []int32, error) {
	sh := newSheets()
	edge := sh.loop(s.outline())
	top := s.base + s.relief
	ground := edge
	if s.grip > 0 {
		ground = slices.Concat(edge[:4], edge[6:])
		if err := sh.face(Polygon{Outer: edge[3:7]}, top, false); err != nil {
			return nil, nil, err
		}
		sh.walls(edge[3:7], s.base, top)
	}
	// side closes the tile within an edge at z against shapes sunk in or raised
	// from it, which end at to.
	side := func(edge []int32, loops [][]int32, z, to float64, down bool) error {
		polys, stray := Nest(sh.pts, loops)
		if len(stray) > 0 {
			return fmt.Errorf("a hole of tile %d's drawing lies in no piece of it", k+1)
		}
		rest := Polygon{Outer: edge}
		for _, p := range polys {
			if inside := slices.ContainsFunc(polys, func(o Polygon) bool {
				return slices.ContainsFunc(o.Holes, func(h []int32) bool { return inLoop(sh.pts, h, sh.pts[p.Outer[0]]) })
			}); !inside {
				rest.Holes = append(rest.Holes, reversed(p.Outer))
			}
			if err := sh.face(p, to, down); err != nil {
				return err
			}
			for _, h := range p.Holes {
				// What lies in a hole: the ground, less any piece within.
				g := Polygon{Outer: reversed(h)}
				for _, o := range polys {
					if inLoop(sh.pts, h, sh.pts[o.Outer[0]]) {
						g.Holes = append(g.Holes, reversed(o.Outer))
					}
				}
				if err := sh.face(g, z, down); err != nil {
					return err
				}
			}
		}
		return sh.face(rest, z, down)
	}
	var number [][]int32
	if s.tileDigit > 0 {
		for _, pts := range numeral(k+1, s.tileDigit) {
			// Read from behind, left and right trade, and the outline turns
			// the other way.
			for i := range pts {
				pts[i] = complex(-real(pts[i]), imag(pts[i])+s.drum.TileHeight/2)
			}
			slices.Reverse(pts)
			number = append(number, sh.loop(pts))
		}
	}
	if err := side(edge, number, 0, zoetropeDigitDeep, true); err != nil {
		return nil, nil, err
	}
	for _, l := range number {
		sh.walls(reversed(l), 0, zoetropeDigitDeep)
	}
	sh.walls(edge, 0, s.base)
	base := int32(len(sh.pts))
	sh.pts = append(sh.pts, ink.Points...)
	var loops [][]int32
	for _, l := range ink.Loops {
		m := make([]int32, len(l))
		for i, v := range l {
			m[i] = v + base
		}
		loops = append(loops, m)
	}
	if err := side(ground, loops, s.base, top, false); err != nil {
		return nil, nil, err
	}
	for _, l := range loops {
		sh.walls(l, s.base, top)
	}
	// The ink is what stands above the ground.
	parts := make([]int32, len(sh.m.T)/3)
	for t := range parts {
		parts[t] = ZoetropePartTile
		for j := range 3 {
			if sh.m.V[3*sh.m.T[3*t+j]+2] > s.base {
				parts[t] = ZoetropePartInk
			}
		}
	}
	return sh.m, parts, nil
}

// toDrum carries a tile from its own frame to pocket k: a 3MF transform.
func (s *zoetropeShape) toDrum(k int) [12]float64 {
	sin, cos := math.Sincos(math.Pi/2 - 2*s.alpha*float64(k))
	u := s.drum.Radius + s.relief + s.base
	return [12]float64{sin, -cos, 0, 0, 0, 1, -cos, -sin, 0, u * cos, u * sin, 0}
}

// placed is a mesh carried by a 3MF transform.
func placed(m *Mesh, a [12]float64) *Mesh {
	out := &Mesh{V: make([]float64, len(m.V)), T: m.T}
	for i := 0; i < len(m.V); i += 3 {
		x, y, z := m.V[i], m.V[i+1], m.V[i+2]
		for k := range 3 {
			out.V[i+k] = float64(x*a[k]) + float64(y*a[3+k]) + float64(z*a[6+k]) + a[9+k]
		}
	}
	return out
}

// inkDrawing traces every tile's ink from the strip: the orbit, left out
// near each body, and the three marks.
type inkDrawing struct {
	s    *zoetropeShape
	grid Grid
	line []float64 // how far each node is outside the orbit's line
	far  float64
}

// zoetropeStep is the tracing grid's step: a twelfth of the line, or a
// fortieth of a mark.
func zoetropeStep(st zoetrope.Style) float64 {
	h := st.Body / 40
	if st.Line > 0 {
		h = math.Min(h, st.Line/12)
	}
	return h
}

func (s *zoetropeShape) drawing(lim Limits) (*inkDrawing, error) {
	st := s.strip.Style
	h := zoetropeStep(st)
	w := s.lip
	nx, ny := math.Ceil(2*w/h)+1, math.Ceil(s.drum.TileHeight/h)+1
	if nx*ny > float64(lim.Nodes) {
		return nil, &FieldError{"source.drum.line", fmt.Sprintf("Lines and marks this fine on pictures this large would take %s samples a tile, past %s: widen the line or the marks.", grouped(math.Round(nx*ny)), grouped(float64(lim.Nodes)))}
	}
	d := &inkDrawing{s: s, grid: Grid{X0: -h * (nx - 1) / 2, Y0: s.drum.TileHeight/2 - h*(ny-1)/2, H: h, NX: int(nx), NY: int(ny)}, far: 4 * h}
	if st.Line == 0 {
		return d, nil
	}
	d.line = make([]float64, d.grid.NX*d.grid.NY)
	for i := range d.line {
		d.line[i] = d.far
	}
	g := &d.grid
	reach := st.Line/2 + 2*h
	for _, path := range s.strip.Paths {
		for i, p := range path {
			q := path[(i+1)%len(path)]
			a, b := complex(p.X, p.Y), complex(q.X, q.Y)
			i0, j0 := g.index(complex(math.Min(p.X, q.X)-reach, math.Min(p.Y, q.Y)-reach))
			i1, j1 := g.index(complex(math.Max(p.X, q.X)+reach, math.Max(p.Y, q.Y)+reach))
			for j := max(0, j0); j <= min(g.NY-1, j1+1); j++ {
				for i := max(0, i0); i <= min(g.NX-1, i1+1); i++ {
					at := j*g.NX + i
					d.line[at] = math.Min(d.line[at], segmentDistance(g.At(i, j), a, b)-st.Line/2)
				}
			}
		}
	}
	return d, nil
}

// markDistance is how far a point, offset from body i's center with the stretch
// undone, is outside its mark; negative inside.
func markDistance(i int, x, y, h float64) float64 {
	switch r := math.Hypot(x, y); i {
	case 0:
		return r - h
	case 1:
		return math.Max(r-h, zoetrope.RingHole*h-r)
	}
	return math.Max(-y-h/2, (math.Abs(x)*math.Sqrt(3)+y-h)/2)
}

// tile traces picture k's ink, its outlines straightened to a tenth of a
// step.
func (d *inkDrawing) tile(k int, lim Limits) (*Contours, error) {
	g := d.grid
	st := d.s.strip.Style
	g.F = make([]float64, g.NX*g.NY)
	clear := st.Body/2 + st.Line
	for j := range g.NY {
		for i := range g.NX {
			at := j*g.NX + i
			p := g.At(i, j)
			f := d.far
			if d.line != nil {
				f = d.line[at]
			}
			mark := d.far
			for b, c := range d.s.strip.Places[k] {
				x, y := (real(p)-c.X)/st.Stretch, imag(p)-c.Y
				if math.Abs(x) > clear+d.far || math.Abs(y) > clear+d.far {
					continue
				}
				f = math.Max(f, clear-math.Hypot(x, y))
				mark = math.Min(mark, markDistance(b, x, y, st.Body/2))
			}
			f = math.Min(f, mark)
			if i == 0 || j == 0 || i == g.NX-1 || j == g.NY-1 {
				f = math.Max(f, g.H)
			}
			if math.Abs(f) < snap*g.H {
				f = math.Copysign(snap*g.H, f)
			}
			g.F[at] = f
		}
	}
	c, err := g.Contour(lim)
	if err != nil {
		return nil, err
	}
	c.straighten(g.H / 10)
	return c, nil
}

// straighten drops the corners of each loop that lie within tol of the line
// between the ones kept, farthest first. Features stay apart: a traced
// outline's parts are much farther apart than tol.
func (c *Contours) straighten(tol float64) {
	var loops [][]int32
	for _, l := range c.Loops {
		// From two corners far apart.
		from, to := 0, 0
		for i, v := range l {
			if cmplx.Abs(c.Points[v]-c.Points[l[0]]) > cmplx.Abs(c.Points[l[to]]-c.Points[l[0]]) {
				to = i
			}
		}
		keep := make([]bool, len(l))
		keep[from], keep[to] = true, true
		stack := [][2]int{{from, to}, {to, len(l)}}
		for len(stack) > 0 {
			a, b := stack[len(stack)-1][0], stack[len(stack)-1][1]
			stack = stack[:len(stack)-1]
			p, q := c.Points[l[a]], c.Points[l[b%len(l)]]
			worst, at := tol, -1
			for i := a + 1; i < b; i++ {
				if r := segmentDistance(c.Points[l[i]], p, q); r > worst {
					worst, at = r, i
				}
			}
			if at >= 0 {
				keep[at] = true
				stack = append(stack, [2]int{a, at}, [2]int{at, b})
			}
		}
		var out []int32
		for i, v := range l {
			if keep[i] {
				out = append(out, v)
			}
		}
		// A speck smaller than the straightening is dropped with its corners.
		if len(out) >= 3 {
			loops = append(loops, out)
		}
	}
	c.Loops = loops
}
