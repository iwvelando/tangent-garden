package physical

// An implicit field's levels as a relief (#785): the contours of F at chosen
// values, each at a height of its own that comes from its value.
//
//   - Filled, each point stands on the last level its own F has passed, as a
//     contour's terraces do (terrace.go): every edge is a level set at its own
//     level, never halfway to the next as a climb's landing is (landings.go).
//     Lower values stand high, or higher ones.
//   - As ridges, each level is a raised line.
//
// F is evaluated at the plaque's own points, not read from the study's grid. So
// terraces hold only where F is continuous across them: at a pole it jumps past
// levels it never takes, and the edge there would be no level's. Such a field is
// refused, and named, and its lines stand instead.
//
// A level through a saddle of F touches itself at a point (engine/level_field.go).
// Its lines run to that point. Its terraces stop short of it by about a grid step,
// so that no bridge stands where the field has none, and the report says so.
// Docs: docs/mathematics.md, A field's levels in relief.

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strconv"
	"strings"

	"tangentgarden/engine"
)

const (
	// HeightsSteps climbs evenly from level to level, and HeightsValue in
	// proportion to F.
	HeightsSteps = "steps"
	HeightsValue = "value"
	// maxListed bounds the places a report lists.
	maxListed = 400
)

// FieldLevels asks for an implicit study's levels, ascending. Order says which
// values stand high: OrderUp the higher, OrderDown the lower. The design's relief
// is the lowest one's rise and High the highest's. Riser and Chamfer shape the
// steps between ridges, as a climb's (risers.go).
type FieldLevels struct {
	Form    string    `json:"form"`
	Levels  []float64 `json:"levels"`
	Order   string    `json:"order"`
	Heights string    `json:"heights"`
	High    float64   `json:"high"`
	Riser   string    `json:"riser,omitempty"`
	Chamfer int       `json:"chamfer,omitempty"`
}

// FieldReport is what the levels are, ascending. Reason says why they cannot be
// filled, if not. Saddles are F's in the disk, at a level or between: the values at
// which its levels meet. Jumps are places F passes levels without reaching them, x
// and y in turn in millimeters, and JumpCount how many were met.
type FieldReport struct {
	Form      string         `json:"form"`
	Order     string         `json:"order"`
	Heights   string         `json:"heights"`
	Fillable  bool           `json:"fillable"`
	Reason    string         `json:"reason,omitempty"`
	Levels    []FieldLevel   `json:"levels"`
	Contacts  []FieldContact `json:"contacts,omitempty"`
	Saddles   []FieldSaddle  `json:"saddles,omitempty"`
	Jumps     []float64      `json:"jumps,omitempty"`
	JumpCount int            `json:"jumpCount,omitempty"`
}

// FieldLevel is one level: its top and the layer that ends there; the closed loops
// that hold what stands past it, islands, and that hold what does not, hollows; the
// lines the disk or the field's own edge cuts; how many of those stop inside the
// disk; and the contacts it makes. Settled says that two grids read it the same.
type FieldLevel struct {
	Level    float64 `json:"level"`
	Top      float64 `json:"top"`
	Layer    int     `json:"layer"`
	Reached  bool    `json:"reached"`
	Islands  int     `json:"islands"`
	Hollows  int     `json:"hollows"`
	Open     int     `json:"open"`
	Ends     int     `json:"ends,omitempty"`
	Contacts []int   `json:"contacts,omitempty"`
	Cells    int     `json:"cells"`
	Settled  bool    `json:"settled"`
}

// FieldContact is where a level touches itself: the point in the study's units and
// at the plaque's scale, the branches that meet, and the most a terrace's tip stops
// short of it, in millimeters, 0 for lines, which run through it.
type FieldContact struct {
	X     float64    `json:"x"`
	Y     float64    `json:"y"`
	At    [2]float64 `json:"at"`
	Level int        `json:"level"`
	Arms  int        `json:"arms"`
	Short float64    `json:"short,omitempty"`
	// saddle is its place among the traces'.
	saddle int
}

// FieldSaddle is a saddle of F and its value.
type FieldSaddle struct {
	X     float64    `json:"x"`
	Y     float64    `json:"y"`
	At    [2]float64 `json:"at"`
	Value float64    `json:"value"`
}

// FieldRefusal says that levels cannot be filled: how many jumps and ends stand in
// the way.
type FieldRefusal struct {
	*FieldError `json:"-"`
	Jumps       int `json:"jumps"`
	Ends        int `json:"ends"`
}

func (e *FieldRefusal) Unwrap() error { return e.FieldError }

func levelName(v float64) string { return "F = " + levelText(v) }

func (o *FieldLevels) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	n := len(o.Levels)
	switch {
	case o.Form != HistoryRidges && o.Form != HistoryFilled:
		return bad("field.form", "Choose filled terraces or raised lines.")
	case n < 1 || n > engine.MaxFieldLevels:
		return bad("field.levels", fmt.Sprintf("Choose 1–%d levels.", engine.MaxFieldLevels))
	case o.Order != OrderUp && o.Order != OrderDown:
		return bad("field.order", "Choose which values stand high: the higher, or the lower.")
	case o.Heights != HeightsSteps && o.Heights != HeightsValue:
		return bad("field.heights", "Heights follow the levels' values, or step evenly.")
	// One level alone stands at the low rise, and has no other.
	case n > 1 && (!(o.High > 0) || o.High > maxClimbHigh):
		return bad("field.high", fmt.Sprintf("The high rise must be above 0 and at most %s mm.", grouped(maxClimbHigh)))
	case n > 1 && o.High <= q.Design.Relief:
		return bad("field.high", "The high rise must be above the low rise.")
	case q.Design.Treatment != Raised:
		return bad("design.treatment", "A field's levels stand in raised lines or terraces.")
	case q.Design.Floor == 0:
		return bad("design.floor", "A field's levels need a floor.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "A field's levels print face up.")
	case q.Climb != nil || q.Births != nil || q.Density != nil:
		return bad("field", "A field's levels rise by their values alone.")
	case o.Form == HistoryFilled && (o.Riser != "" || o.Chamfer != 0):
		return bad("field.riser", "Filled terraces keep upright steps.")
	}
	for k, v := range o.Levels {
		if math.IsNaN(v) || math.IsInf(v, 0) || k > 0 && !(v > o.Levels[k-1]) {
			return bad("field.levels", "Levels must be finite, each above the one before.")
		}
	}
	if n == 1 {
		return nil
	}
	return renamedClimb((&Climb{Levels: n, Riser: o.Riser, Chamfer: o.Chamfer}).validateRiser(), "field.", "fewer levels")
}

// decodeField reads the one study of a field's relief.
func decodeField(raw json.RawMessage) (engine.Request, *engine.LevelField, error) {
	var st engine.Request
	if err := json.Unmarshal(raw, &st); err != nil {
		return st, nil, &FieldError{"source.studies.0", "The study cannot be read: " + err.Error()}
	}
	if st.Curve.Format != "implicit" {
		return st, nil, &FieldError{"source.studies.0.curve.format", "Only an implicit curve has levels."}
	}
	f, err := engine.NewLevelField(st.Curve.Implicit, st.Curve.A)
	var fe *engine.FieldError
	if errors.As(err, &fe) {
		return st, nil, &FieldError{"source.studies.0.curve.implicit." + fe.Field, "The study: " + fe.Message}
	}
	return st, f, err
}

// implicit is a request's levels, traced and placed.
type implicit struct {
	*FieldLevels
	field  *engine.LevelField
	traces *engine.LevelTraces
	disk   PlanarDisk
	auto   bool
	scale  float64 // millimeters to a unit of the source
	levels *climbLevels
	places []float64 // each level's, up the climb
	stand  []int     // and its landing, from 0, the lowest
	report *FieldReport
	// The contacts the plaque holds, and those just past its clip, whose tips it
	// cuts.
	near []FieldContact
	// The filled plan's step, F at its nodes and their bands, for what it checks.
	step  float64
	nodes []float64
	bands []int16
}

// newImplicit reads the request's field, chooses the disk it fills and traces its
// levels there. rho is the radius lines are clipped at, and margin what an
// automatic disk's lines keep clear of it, in millimeters.
func newImplicit(q *PlanarSolidRequest, rest, rho, margin, tolerance float64) (*implicit, error) {
	st, f, err := decodeField(q.Source.Studies[0])
	if err != nil {
		return nil, err
	}
	// The settings record the study as Go read it.
	if q.Source.Studies, err = recorded([]engine.Request{st}); err != nil {
		return nil, err
	}
	im := &implicit{FieldLevels: q.Field, field: f}
	// Outside the outermost level a rising field's terrace runs on to the clip, and
	// must be wide enough there. The drawing stays put whichever way it climbs.
	margin = math.Max(margin, q.Design.LineNeed(q.Profile)+2*q.Grid)
	if q.Disk != nil {
		im.disk = *q.Disk
	} else if im.disk, err = im.whole(rho, margin); err != nil {
		return nil, err
	} else {
		im.auto = true
	}
	im.scale = rho / im.disk.Radius
	// The levels are traced over the disk's own square, in cells no larger than
	// the study's or a millimeter.
	r := im.disk.Radius * (1 + 1e-6)
	_, cell := f.Window()
	cells := math.Ceil(2 * r / math.Min(cell, 1/im.scale))
	c := engine.Vec{X: im.disk.X, Y: im.disk.Y}
	im.traces, err = f.Trace(engine.LevelsRequest{Levels: im.Levels, Cells: int(math.Min(cells, 1024)), Tolerance: tolerance / 2 / im.scale,
		Window: engine.Window{XMin: c.X - r, XMax: c.X + r, YMin: c.Y - r, YMax: c.Y + r},
		Inside: func(p engine.Vec) bool { return p.Sub(c).Norm() < im.disk.Radius }})
	if err != nil {
		return nil, fieldField(err)
	}
	if err := im.place(q, rest); err != nil {
		return nil, err
	}
	im.tell()
	if !slices.ContainsFunc(im.report.Levels, func(l FieldLevel) bool { return l.Reached }) {
		return nil, &FieldError{"field.levels", "F never reaches these levels in the plaque: choose others, or another part of the drawing."}
	}
	if im.Form == HistoryFilled && !im.report.Fillable {
		return nil, im.refuse(im.report.Reason)
	}
	return im, nil
}

// fieldField names an engine's field as this request has it.
func fieldField(err error) error {
	var fe *engine.FieldError
	if errors.As(err, &fe) {
		return &FieldError{"field." + fe.Field, upperFirst(fe.Message) + "."}
	}
	return err
}

func upperFirst(s string) string {
	if s == "" {
		return s
	}
	return string(s[0]&^0x20) + s[1:]
}

// whole is the disk a plaque of the whole drawing holds, inside its clip: a
// membrane's own; else the least that holds every level, where each closes in the
// study's window; else the largest inside that window, where every line that leaves
// it is cut.
func (im *implicit) whole(rho, margin float64) (PlanarDisk, error) {
	if !(rho > margin) {
		return PlanarDisk{}, &FieldError{"diameter", "The plaque leaves no room for the levels."}
	}
	grown := rho / (rho - margin)
	if r, w := im.field.Membrane(); r > 0 {
		return PlanarDisk{Radius: r}, nil
	} else if w > 0 {
		return PlanarDisk{X: w / 2, Y: 0.5, Radius: math.Hypot(w, 1) / 2 * grown}, nil
	}
	w, cell := im.field.Window()
	side := math.Max(w.XMax-w.XMin, w.YMax-w.YMin)
	got, err := im.field.Trace(engine.LevelsRequest{Levels: im.Levels, Window: w, Cells: int(math.Round(side / cell)), Tolerance: 2e-4 * side})
	if err != nil {
		return PlanarDisk{}, fieldField(err)
	}
	var loops [][]complex128
	closed := true
	for _, l := range got.Levels {
		closed = closed && l.Topology.Open == 0 && len(l.Jumps) == 0
		for _, c := range l.Contours {
			z := make([]complex128, len(c.Points))
			for i, p := range c.Points {
				z[i] = complex(p.X, p.Y)
			}
			loops = append(loops, z)
		}
	}
	if closed && len(loops) > 0 {
		c, r := smallestDisk(loops)
		return PlanarDisk{X: real(c), Y: imag(c), Radius: r * grown}, nil
	}
	return PlanarDisk{X: (w.XMin + w.XMax) / 2, Y: (w.YMin + w.YMax) / 2, Radius: math.Min(w.XMax-w.XMin, w.YMax-w.YMin) / 2}, nil
}

// place gives each level its landing.
func (im *implicit) place(q *PlanarSolidRequest, rest float64) error {
	n := len(im.Levels)
	first, last := im.Levels[0], im.Levels[n-1]
	im.places, im.stand = make([]float64, n), make([]int, n)
	at := make([]float64, n)
	for k, v := range im.Levels {
		up := 0.0
		switch {
		case n == 1:
		case k == n-1:
			up = 1
		case im.Heights == HeightsSteps:
			up = float64(k) / float64(n-1)
		default:
			up = (v/2 - first/2) / (last/2 - first/2)
		}
		im.stand[k] = k
		if im.Order == OrderDown && n > 1 {
			up, im.stand[k] = 1-up, n-1-k
		}
		im.places[k], at[im.stand[k]] = up, up
	}
	im.levels = newClimbLevels(at, rest, q.Design.Relief, im.High, q.Profile)
	for i := 1; i < n; i++ {
		if im.levels.layer[i] > im.levels.layer[i-1] {
			continue
		}
		if im.Heights == HeightsValue {
			a, b := im.Levels[slices.Index(im.stand, i-1)], im.Levels[slices.Index(im.stand, i)]
			return &FieldError{"field.high", fmt.Sprintf("Levels %s and %s would end on one layer when height follows F. Raise the high rise, or step the heights evenly.", levelText(min(a, b)), levelText(max(a, b)))}
		}
		return &FieldError{"field.high", fmt.Sprintf("%d levels need a layer each between the low and high rises. Raise the high rise, or ask for fewer.", n)}
	}
	return nil
}

func levelText(v float64) string {
	return strings.Replace(strconv.FormatFloat(v, 'g', 6, 64), "-", "−", 1)
}

func (im *implicit) mm(p engine.Vec) complex128 {
	return (complex(p.X, p.Y) - complex(im.disk.X, im.disk.Y)) * complex(im.scale, 0)
}

// at is F at a point of the plaque. A membrane is held at zero along its edge, and
// so is the plaque beyond it.
func (im *implicit) at(x complex128) float64 {
	p := engine.Vec{X: im.disk.X + real(x)/im.scale, Y: im.disk.Y + imag(x)/im.scale}
	if r, w := im.field.Membrane(); r > 0 && p.Norm() >= r || w > 0 && !(p.X > 0 && p.X < w && p.Y > 0 && p.Y < 1) {
		return 0
	}
	return im.field.At(p.X, p.Y)
}

// tell fills in the report.
func (im *implicit) tell() {
	r := &FieldReport{Form: im.Form, Order: im.Order, Heights: im.Heights, Fillable: true}
	why := func(reason string) {
		if r.Fillable {
			r.Fillable, r.Reason = false, reason
		}
	}
	for k, l := range im.traces.Levels {
		at := im.stand[k]
		v := FieldLevel{Level: l.Level, Top: im.levels.tops[at], Layer: im.levels.layer[at], Reached: len(l.Contours) > 0, Open: l.Topology.Open, Ends: len(l.Ends), Cells: l.Cells, Settled: l.Settled}
		for _, loop := range l.Topology.Loops {
			if loop.Open {
			} else if loop.Higher == (im.Order == OrderUp) {
				v.Islands++
			} else {
				v.Hollows++
			}
		}
		for _, c := range l.Contacts {
			s := im.traces.Saddles[c]
			x := im.mm(s.Point)
			at := FieldContact{X: s.Point.X, Y: s.Point.Y, At: [2]float64{real(x), imag(x)}, Level: k, Arms: s.Arms, saddle: c}
			im.near = append(im.near, at)
			if cmplx.Abs(x) < im.disk.Radius*im.scale {
				v.Contacts = append(v.Contacts, len(r.Contacts))
				r.Contacts = append(r.Contacts, at)
			}
		}
		r.JumpCount += len(l.Jumps)
		for _, p := range l.Jumps {
			if len(r.Jumps) < 2*maxListed {
				r.Jumps = append(r.Jumps, real(im.mm(p)), imag(im.mm(p)))
			}
		}
		if len(l.Jumps) > 0 {
			why(jumpsPast(l.Level, im.mm(l.Jumps[0])))
		}
		if len(l.Ends) > 0 {
			why(stopsAt(l.Level, im.mm(l.Ends[0])))
		}
		r.Levels = append(r.Levels, v)
	}
	for _, s := range im.traces.Saddles {
		if x := im.mm(s.Point); cmplx.Abs(x) < im.disk.Radius*im.scale && len(r.Saddles) < maxListed {
			r.Saddles = append(r.Saddles, FieldSaddle{X: s.Point.X, Y: s.Point.Y, At: [2]float64{real(x), imag(x)}, Value: s.Value})
		}
	}
	im.report = r
}

func jumpsPast(level float64, at complex128) string {
	return fmt.Sprintf("F jumps past %s without reaching it, as at a pole, %s.", levelText(level), fromCenter(at))
}

func stopsAt(level float64, at complex128) string {
	return fmt.Sprintf("Level %s meets points where F has no value, %s.", levelText(level), fromCenter(at))
}

func (im *implicit) refuse(reason string) error {
	ends := 0
	for _, l := range im.report.Levels {
		ends += l.Ends
	}
	return &FieldRefusal{FieldError: &FieldError{"field.form", reason + " Filled, a terrace would end there at no level's edge."}, Jumps: im.report.JumpCount, Ends: ends}
}

// paths are the levels' lines as the relief's source paths. A rectangle's own edge
// belongs to level 0.
func (im *implicit) paths() []planarPath {
	var out []planarPath
	for k, l := range im.traces.Levels {
		add := func(id string, pts []complex128, closed bool, err float64) {
			out = append(out, planarPath{id: fmt.Sprintf("c%d/%s", k, id), label: levelName(l.Level), role: RoleLevels, member: k,
				points: pts, closed: closed, err: err, climb: [2]float64{im.places[k], im.places[k]}})
		}
		for i, c := range l.Contours {
			pts := make([]complex128, len(c.Points), len(c.Points)+1)
			for j, p := range c.Points {
				pts[j] = complex(p.X, p.Y)
			}
			if c.Closed {
				pts = append(pts, pts[0])
			}
			add(strconv.Itoa(i), pts, c.Closed, l.Error)
		}
		if _, w := im.field.Membrane(); w > 0 && l.Level == 0 {
			add("edge", []complex128{0, complex(w, 0), complex(w, 1), 1i, 0}, true, 0)
		}
	}
	return out
}

func (im *implicit) budget(tolerance, err float64) float64 { return halfBudget(tolerance, err) }
func (im *implicit) landings() *climbLevels                { return im.levels }
func (im *implicit) fills() bool                           { return im.Form == HistoryFilled }
func (im *implicit) heights() []float64                    { return im.places }
func (im *implicit) values() []float64                     { return im.Levels }
func (im *implicit) attach(r *ClimbReport)                 { r.Field = im.report }
func (im *implicit) rename(err error) error                { return renamedClimb(err, "field.", "fewer levels") }

// uncertain is nothing to speak of: a terrace's edge is found on F itself.
func (im *implicit) uncertain() float64 { return 0 }

func (im *implicit) climb() *Climb {
	return &Climb{High: im.High, Levels: len(im.Levels), Riser: im.Riser, Chamfer: im.Chamfer}
}

func (im *implicit) record() map[string]any { return map[string]any{"field": im.report} }

// clear is how far about a contact no terrace stands: far enough that no edge of
// the grid, h a step, joins the sectors beside it across the one between. A sector
// of angle φ is wider than 1.5 steps past 0.75h / sin(φ/2). A tip then ends within a
// cell's diagonal of there.
func clearOf(s engine.Saddle, h float64) float64 {
	return h * math.Min(10, 0.75/math.Sin(math.Min(s.Narrowest(), math.Pi)/2))
}

// grid is a filled relief's plan: each node inside the clip on the last level its
// own F has passed. Points without a value take the band around them, where there
// is one.
func (im *implicit) grid(p Plan, h, cap float64, lim Limits) (*Grid, []int16, error) {
	sign := 1.0
	if im.Order == OrderDown {
		sign = -1
	}
	n := len(im.Levels)
	rise := make([]float64, n) // the levels up the climb, times sign
	for k, v := range im.Levels {
		rise[im.stand[k]] = sign * v
	}
	im.step = h
	type stop struct {
		at   complex128
		r    float64
		rank int
	}
	var stops []stop
	for i, c := range im.near {
		r := clearOf(im.traces.Saddles[c.saddle], h)
		im.near[i].Short = r + math.Sqrt2*h
		stops = append(stops, stop{complex(c.At[0], c.At[1]), r, im.stand[c.Level]})
	}
	for i := range im.report.Contacts {
		c := &im.report.Contacts[i]
		c.Short = clearOf(im.traces.Saddles[c.saddle], h) + math.Sqrt2*h
	}
	passed := func(x complex128, v float64) int {
		b := 0
		for b < n && rise[b] <= sign*v {
			b++
		}
		for _, s := range stops {
			if b > s.rank && cmplx.Abs(x-s.at) < s.r {
				b = min(b, s.rank)
			}
		}
		return b
	}
	at := im.at
	p.Strokes = nil
	g, err := Sample(p, h, cap, lim)
	if err != nil {
		return nil, nil, err
	}
	im.nodes, im.bands = make([]float64, len(g.F)), make([]int16, len(g.F))
	const unknown = -1
	node := func(k int) complex128 { return g.At(k%g.NX, k/g.NX) }
	for k := range g.F {
		x := node(k)
		if im.bands[k] = unknown; cmplx.Abs(x) >= p.Clip {
			im.nodes[k] = math.NaN()
			continue
		}
		if im.nodes[k] = at(x); !math.IsNaN(im.nodes[k]) {
			im.bands[k] = int16(passed(x, im.nodes[k]))
		}
	}
	if err := im.fill(g, p.Clip); err != nil {
		return nil, nil, err
	}
	return bandGrid(g, p, h, func(x complex128) (int, bool) {
		if v := at(x); !math.IsNaN(v) {
			return passed(x, v), true
		}
		i, j := int(math.Round((real(x)-g.X0)/g.H)), int(math.Round((imag(x)-g.Y0)/g.H))
		b := im.bands[j*g.NX+i]
		return int(b), b != unknown
	})
}

// fill gives each region of nodes without a value the band of the nodes around it.
func (im *implicit) fill(g *Grid, clip float64) error {
	n := g.NX
	seen := make([]bool, len(im.bands))
	var region []int
	for from := range im.bands {
		if im.bands[from] >= 0 || seen[from] || cmplx.Abs(g.At(from%n, from/n)) >= clip {
			continue
		}
		region, seen[from] = append(region[:0], from), true
		band := int16(-1)
		for q := 0; q < len(region); q++ {
			k := region[q]
			for _, l := range [4]int{k + 1, k - 1, k + n, k - n} {
				switch b := im.bands[l]; {
				case b >= 0 && band >= 0 && b != band:
					x := g.At(l%n, l/n)
					rank := min(b, band)
					return im.refuse(stopsAt(im.Levels[slices.Index(im.stand, int(rank))], x))
				case b >= 0:
					band = b
				case !seen[l] && cmplx.Abs(g.At(l%n, l/n)) < clip:
					seen[l] = true
					region = append(region, l)
				}
			}
		}
		for _, k := range region {
			im.bands[k] = max(band, 0)
		}
	}
	return nil
}

// sound looks at every edge of a terrace for a jump: F on its two sides must close
// in on the level between. The plaque's grid is finer than the one the levels were
// traced on, and passes over poles that one did not.
func (im *implicit) sound(s *planSections) error {
	for _, e := range s.edges {
		a, b := im.nodes[e.k], im.nodes[e.l]
		if math.IsNaN(a) || math.IsNaN(b) {
			continue
		}
		n := s.g.NX
		u := (s.g.At(e.l%n, e.l/n) - s.g.At(e.k%n, e.k/n)) * 1e-7
		p, r := im.at(e.at-u), im.at(e.at+u)
		if d := math.Abs(p - r); d <= 1e-2*math.Abs(a-b)+1e-12*math.Max(math.Abs(p), math.Abs(r)) {
			continue
		}
		rank := min(im.bands[e.k], im.bands[e.l])
		level := im.Levels[slices.Index(im.stand, int(rank))]
		if math.IsNaN(p) || math.IsNaN(r) {
			return im.refuse(stopsAt(level, e.at))
		}
		im.report.JumpCount++
		return im.refuse(jumpsPast(level, e.at))
	}
	return nil
}

// touching leaves out of a section's narrow parts those a contact makes, which
// narrow to nothing there by what the level is. reports[t] is landing t's.
func (im *implicit) touching(reports []narrowReport, need float64) {
	for _, c := range im.near {
		r := &reports[im.stand[c.Level]]
		r.parts = slices.DeleteFunc(r.parts, func(p narrowPart) bool {
			return cmplx.Abs(p.at-complex(c.At[0], c.At[1])) < need+c.Short
		})
	}
}

// filled reports a filled field as the climb it is.
func (im *implicit) filled(m *Mesh, framed bool) *ClimbReport {
	r := im.levels.onFaces(m, framed)
	rho := im.disk.Radius * im.scale
	gap := float32(math.NaN())
	for k, l := range im.traces.Levels {
		mem := ClimbMember{Index: k, Value: l.Level, Top: im.levels.tops[im.stand[k]], Drawn: len(l.Contours) > 0, Shown: 1}
		mem.Trace[0] = len(r.Trace) / 3
		for _, c := range l.Contours {
			pts := make([]complex128, 0, len(c.Points)+1)
			for _, p := range c.Points {
				pts = append(pts, im.mm(p))
			}
			if c.Closed {
				pts = append(pts, pts[0])
			}
			pieces, _ := clipLine(pts, rho)
			for _, piece := range pieces {
				for _, x := range piece {
					r.Trace = append(r.Trace, float32(real(x)), float32(imag(x)), float32(mem.Top))
				}
				r.Trace = append(r.Trace, gap, gap, gap)
			}
		}
		mem.Trace[1] = len(r.Trace) / 3
		r.Members = append(r.Members, mem)
	}
	return r
}

// checks are the field's own: levels that two grids read alike, what F leaves
// undrawn, the levels it never takes, and the contacts the print makes something
// of.
func (f *FieldReport) checks(q PlanarSolidRequest, tread float64, between [2]int) []CheckItem {
	names := func(pick func(FieldLevel) bool) (out []string) {
		for _, l := range f.Levels {
			if pick(l) {
				out = append(out, levelText(l.Level))
			}
		}
		if n := len(out); n > 6 {
			out = append(out[:5:5], fmt.Sprintf("%d more", n-5))
		}
		return out
	}
	cells := 0
	for _, l := range f.Levels {
		cells = max(cells, l.Cells)
	}
	settled := CheckItem{ID: "levels-settled", Label: "Levels read alike on a finer grid", Required: true, Evidence: Sampled, Status: StatusPass, Value: float64(cells),
		Detail: fmt.Sprintf("the same loops, one inside another alike, on two grids in a row, up to %d cells across", cells)}
	if loose := names(func(l FieldLevel) bool { return !l.Settled }); len(loose) > 0 {
		settled.Status = StatusUnresolved
		settled.Detail = fmt.Sprintf("%s: each finer grid finds other loops, up to %d cells across, or there are more than %s to tell apart", levelsText(loose), cells, grouped(engine.MaxLevelLoops))
		settled.Hint = "Choose levels farther from where they break up, or a smaller part of the drawing."
	}
	out := []CheckItem{settled}
	ends := 0
	for _, l := range f.Levels {
		ends += l.Ends
	}
	if f.JumpCount+ends > 0 {
		c := CheckItem{ID: "field-breaks", Label: "Where F breaks", Evidence: Sampled, Status: StatusWarn, Value: float64(f.JumpCount + ends)}
		if f.JumpCount > 0 {
			c.Detail = "F jumps past a level without reaching it, as at a pole; no line is drawn there"
		}
		if ends > 0 {
			if c.Detail != "" {
				c.Detail += "; "
			}
			c.Detail += fmt.Sprintf("%s where F has no value", plural(ends, "line stops", "lines stop"))
		}
		out = append(out, c)
	}
	if gone := names(func(l FieldLevel) bool { return !l.Reached }); len(gone) > 0 {
		out = append(out, CheckItem{ID: "unreached", Label: "Levels not reached", Evidence: Sampled, Status: StatusWarn, Value: float64(len(gone)),
			Detail: fmt.Sprintf("F never takes %s in the plaque", levelsText(gone))})
	}
	if n := len(f.Contacts); n > 0 {
		at := names(func(l FieldLevel) bool { return len(l.Contacts) > 0 })
		c := CheckItem{ID: "contacts", Label: "Levels that touch themselves", Evidence: Sampled, Status: StatusWarn, Value: float64(n),
			Detail: fmt.Sprintf("%s touches itself at %s, where F has a saddle. A contact has no width; ", levelsText(at), plural(n, "point", "points"))}
		if len(at) > 1 {
			c.Detail = strings.Replace(c.Detail, " touches itself", " touch themselves", 1)
		}
		if f.Form == HistoryFilled {
			short := 0.0
			for _, p := range f.Contacts {
				short = math.Max(short, p.Short)
			}
			c.Detail += fmt.Sprintf("the terraces' tips stop within %.2g mm of it, and a slicer may join them", short)
		} else {
			c.Detail += fmt.Sprintf("the lines cross there %.3g mm wide", q.Design.Line)
		}
		out = append(out, c)
	}
	if f.Form == HistoryFilled && len(f.Levels) > 1 {
		c := CheckItem{ID: "tread", Label: "Narrowest tread", Evidence: Sampled, Status: StatusPass, Value: tread, Limit: q.Profile.XYDetail,
			Detail: fmt.Sprintf("between %s and %s", levelText(f.Levels[between[0]].Level), levelText(f.Levels[between[1]].Level))}
		if math.IsInf(tread, 1) {
			c.Value, c.Detail = treadReach(q.Profile), "no two levels come nearer"
		} else if tread < q.Profile.XYDetail {
			c.Status = StatusWarn
			c.Detail += ": narrower than the finest wall, the two steps read as one there"
		}
		out = append(out, c)
	}
	return out
}

// treadReach is how far apart levels are compared, in millimeters.
func treadReach(p Profile) float64 { return math.Max(5, p.XYDetail) }

func levelsText(names []string) string {
	if len(names) == 1 {
		return "level " + names[0]
	}
	return "levels " + listed(names)
}

func listed(names []string) string {
	n := len(names)
	if n == 0 {
		return ""
	}
	if n == 1 {
		return names[0]
	}
	out := names[0]
	for _, s := range names[1 : n-1] {
		out += ", " + s
	}
	return out + " and " + names[n-1]
}

func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return grouped(float64(n)) + " " + many
}

// tread is the least distance between a level and the next, on the plaque, and
// their places, looked for up to reach millimeters: infinite where none is nearer.
// It is measured at steps of a quarter millimeter along each.
func (im *implicit) tread(reach float64) (float64, [2]int) {
	cell := reach
	rho := im.disk.Radius * im.scale
	least, pair := math.Inf(1), [2]int{}
	type segment struct{ a, b complex128 }
	each := func(k int, do func(a, b complex128)) {
		for _, c := range im.traces.Levels[k].Contours {
			n := len(c.Points)
			for i := range n {
				if i == n-1 && !c.Closed {
					break
				}
				a, b := im.mm(c.Points[i]), im.mm(c.Points[(i+1)%n])
				if cmplx.Abs(a) < rho || cmplx.Abs(b) < rho {
					do(a, b)
				}
			}
		}
	}
	key := func(x complex128) [2]int {
		return [2]int{int(math.Floor(real(x) / cell)), int(math.Floor(imag(x) / cell))}
	}
	steps := func(a, b complex128, do func(x complex128)) {
		m := math.Ceil(cmplx.Abs(b-a) / 0.25)
		for s := 0.0; s <= m; s++ {
			do(a + (b-a)*complex(s/math.Max(m, 1), 0))
		}
	}
	for k := 1; k < len(im.Levels); k++ {
		// Segments by the cells they pass.
		near := map[[2]int][]segment{}
		each(k-1, func(a, b complex128) {
			last := [2]int{math.MaxInt, 0}
			steps(a, b, func(x complex128) {
				if c := key(x); c != last {
					near[c], last = append(near[c], segment{a, b}), c
				}
			})
		})
		each(k, func(a, b complex128) {
			steps(a, b, func(x complex128) {
				c := key(x)
				for i := -1; i <= 1; i++ {
					for j := -1; j <= 1; j++ {
						for _, s := range near[[2]int{c[0] + i, c[1] + j}] {
							if d := segmentDistance(x, s.a, s.b); d < least {
								least, pair = d, [2]int{k - 1, k}
							}
						}
					}
				}
			})
		})
	}
	return least, pair
}
