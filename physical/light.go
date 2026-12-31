package physical

// The light a ray study leaves on its receiver, as a relief (#791): how much of it lands
// at each place of the plaque, as a height.
//
//   - The light is the study's own (engine3.Request.Deposit): its surface, beam or lamp,
//     refraction or reflection, and its receiver's plane as it is turned. Every cell of
//     the surface carries the flux its midpoint receives, spread over where its corners'
//     rays land. Nothing here reads a drawing's camera, shades or colors.
//   - It is collected in square bins fixed to the plaque in millimeters, whose size only
//     the blur and the grid step decide. How finely the cells split is a setting of its
//     own. Either changes the error alone, never what a height means.
//   - A radial kernel shares each bin's flux out within the blur and loses none. The
//     irradiance is told as the study tells it: in beams for parallel light, whose own is
//     1, and per unit area at unit intensity for a lamp.
//   - The height is E/F of the high rise, or log(1 + E/u) / log(1 + F/u), taken once: F is
//     the irradiance that stands at full height, where brighter places are cut off level,
//     and u the contrast.
//   - Where no light lands within the blur it is 0, a measured zero: every ray was
//     followed. Where most of the light comes from cells that still land wide at the last level
//     its place is unresolved, and marked. Light that lands nowhere has no place to mark,
//     and is reported by its cause.
//
// The plaque's right is the plane's first axis and its up the second, as the tilt leaves
// them, so that it rises toward the plane's normal. Seen from the other side, its right
// is the first axis reversed, and it rises the other way.
//
// Terraces take the nearest of even heights, the higher on a tie, as visits' do
// (visits.go): the levels only cut up a height, and nobody asked for them as level sets.
// Docs: docs/mathematics.md, Light in relief.

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"runtime"
	"slices"
	"sync"
	"sync/atomic"

	"tangentgarden/engine3"
)

// How irradiance becomes height.
const (
	LightLinear = "linear"
	LightLog    = "log"
)

const (
	// maxLightLevels is the most times over that a cell may split. Cells stop by
	// themselves where their light lands fine enough, but those at an edge of the light or
	// a pole of the surface never do, and their number doubles with every level.
	maxLightLevels = 16
	// lightApart is how far apart a cell's corners may land and it still be whole, in
	// bins: a third of the blur or less, but for a draft's bins, which lightLoose holds.
	lightApart = 2
	// lightLoose is how far across a cell may land, in blurs, and its light still count as
	// placed: half, past which the picture is the cell's as much as the light's.
	lightLoose = 0.5
	// lightTail is the share of the plaque that automatic full height cuts off level. A
	// caustic's light grows without bound at its cusps, which would flatten all the rest.
	lightTail = 0.01
	// lightContrast is an automatic contrast's share of full height.
	lightContrast = 0.1
	// lightValues is the numbers a section has at each place.
	lightValues = 3
	// maxLight is the most a contrast or full height may be: a study's lengths reach
	// 100,000, whose square a focus gathers.
	maxLight = 1e12
)

// What stands at a place of the plaque, for a drawing to tell apart.
const (
	MarkLit        = 0
	MarkDark       = 1
	MarkUnresolved = 2
)

// ReceiverSource is a frozen ray study: its surface with its sampling, and its light
// with the receiver.
type ReceiverSource struct {
	Surface engine3.SurfaceRequest `json:"surface"`
	Rays    engine3.RaysRequest    `json:"rays"`
}

// Light asks for a receiver's light in relief.
//
//   - High is the rise above the floor at full height, in millimeters.
//   - Blur is the kernel's radius, in millimeters.
//   - Transfer is LightLinear or LightLog.
//   - Contrast is u for LightLog, 0 for a tenth of full height's. Irradiances well below
//     it differ in proportion, those well above by their ratio.
//   - Full is F, 0 for what all but lightTail of the plaque stays under.
//   - Levels is how many times over a cell of the study's grid may split in four, where
//     its light lands wider than the bins.
//   - Back stands the plaque toward the other side of the plane, which mirrors it.
//   - Terraces cuts the height into that many levels above the floor, 0 for none.
//   - Draft leaves out the seat, the mesh check and the package, on coarser bins.
type Light struct {
	High     float64 `json:"high"`
	Blur     float64 `json:"blur"`
	Transfer string  `json:"transfer"`
	Contrast float64 `json:"contrast,omitempty"`
	Full     float64 `json:"full,omitempty"`
	Levels   int     `json:"levels"`
	Back     bool    `json:"back,omitempty"`
	Terraces int     `json:"terraces,omitempty"`
	Draft    bool    `json:"draft,omitempty"`
}

// LightReport is what landed and how it stands. Shares are of the plaque, unless they say
// otherwise.
type LightReport struct {
	High     float64 `json:"high"`
	Blur     float64 `json:"blur"`
	Transfer string  `json:"transfer"`
	Terraces int     `json:"terraces,omitempty"`
	Back     bool    `json:"back,omitempty"`
	// Point says the light is a lamp's: fluxes are steradians and irradiances steradians
	// per unit area, not areas of beam and multiples of it.
	Point bool `json:"point"`
	// Contrast and Full are u and F as used, and Peak the brightest place's irradiance.
	// Clipped is the share above Full.
	Contrast          float64 `json:"contrast"`
	Full              float64 `json:"full"`
	AutomaticContrast bool    `json:"automaticContrast,omitempty"`
	AutomaticFull     bool    `json:"automaticFull,omitempty"`
	Peak              float64 `json:"peak"`
	Clipped           float64 `json:"clipped"`
	// Dark is the share where no light lands within the blur, and Unresolved where most of
	// what does comes from cells that land more than half the blur across. WideShare is the
	// part of the plaque's flux that does, and Widest how far across the widest is, in
	// millimeters.
	Dark       float64 `json:"dark"`
	Unresolved float64 `json:"unresolved"`
	WideShare  float64 `json:"wideShare"`
	Widest     float64 `json:"widest"`
	// Emitted is all the light the surface sends on. On of it lands on the plaque and Past
	// on the plane beyond it. The rest lands nowhere: Away from rays that miss the plane or
	// graze it, Total beyond the critical angle, and Edge from cells cut by the edge of the
	// light or a pole of the surface.
	Emitted float64 `json:"emitted"`
	On      float64 `json:"on"`
	Past    float64 `json:"past"`
	Away    float64 `json:"away"`
	Total   float64 `json:"total"`
	Edge    float64 `json:"edge"`
	// Cells were spread, split down to level Deepest of Levels, into bins Bin millimeters
	// across.
	Cells   int     `json:"cells"`
	Deepest int     `json:"deepest"`
	Levels  int     `json:"levels"`
	Bin     float64 `json:"bin"`
	// Center is the plaque's middle in the study's space, Right and Up its own axes there,
	// and Normal the way it rises.
	Center engine3.Vec3 `json:"center"`
	Right  engine3.Vec3 `json:"right"`
	Up     engine3.Vec3 `json:"up"`
	Normal engine3.Vec3 `json:"normal"`
	// Removed and Filled are the islands and pits too small to print that a terrace left
	// to the level around them, and Changed their share.
	Removed int     `json:"removed,omitempty"`
	Filled  int     `json:"filled,omitempty"`
	Changed float64 `json:"changed,omitempty"`
	// Map is where Marks lie: its side, their distance apart, and the middle one's place.
	Map struct {
		Side int        `json:"side"`
		Step float64    `json:"step"`
		Off  [2]float64 `json:"off"`
	} `json:"map"`
	// Marks are MarkLit, MarkDark or MarkUnresolved at the nodes of the relief's grid, row
	// by row from the lower left. Sections run through the plaque's center, visitTurns of
	// them a degree apart, each from one edge to the other in even steps: at every place
	// the irradiance, the surface's height and the mark. Both travel with the mesh, not in
	// the JSON.
	Marks    []uint8   `json:"-"`
	Sections []float64 `json:"-"`
}

// LightField is a study's light collected over a plaque, before any blur, transfer or
// height, for whatever is made of it.
//
// Bin (i, j) is the square of side Bin centered at ((i − m)·Bin, (j − m)·Bin) + Off
// millimeters from the plaque's center, m = (Side − 1)/2, along Right and Up; Flux holds
// them row by row from the lower left. A millimeter is 1/Scale of the study's units, so a
// bin's irradiance is Flux·(Scale/Bin)². The plaque's center is its Disk's, in the
// plane's coordinates, and Center in the study's space, where Right × Up is Normal.
//
// A flux is an area of the beam, or steradians from a Point source. A bin that holds 0
// had no light: every ray was followed. Wide is the part of each bin's flux from cells
// that land more than Within millimeters across, whose place is known no better than
// that, nil when there is none. Widest is how far across the widest near the plaque is.
//
// Emitted is On + Past + Away + Total + Edge, as a LightReport tells them.
type LightField struct {
	Disk                                 PlanarDisk
	Scale, Radius, Bin                   float64
	Off                                  complex128
	Side                                 int
	Flux, Wide                           []float64
	Within, Widest                       float64
	Center, Right, Up, Normal            engine3.Vec3
	Point                                bool
	Emitted, On, Past, Away, Total, Edge float64
	Cells, Deepest                       int
}

// Holds says whether bin (i, j)'s center lies on the plaque.
func (f *LightField) Holds(i, j int) bool {
	m := float64(f.Side-1) / 2
	return cmplx.Abs(complex((float64(i)-m)*f.Bin, (float64(j)-m)*f.Bin)+f.Off) <= f.Radius
}

// collections counts the fields collected, for tests of what a draft keeps.
var collections atomic.Int64

// collectLight collects a study's light in bins of the given side, out to reach
// millimeters from the center of a plaque of radius R that shows the disk at scale. The
// middle bin is centered off from the plaque's middle.
func collectLight(src *ReceiverSource, disk PlanarDisk, R, scale, bin, reach, within float64, off complex128, levels int, back bool, tell func(Stage)) (*LightField, error) {
	collections.Add(1)
	side := 2*int(math.Ceil(reach/bin)) + 1
	f := &LightField{Disk: disk, Scale: scale, Radius: R, Bin: bin, Off: off, Side: side, Within: within}
	right := 1.0
	if back {
		right = -1
	}
	row := byRow("light", src.Surface.USamples, tell)
	d, err := engine3.Request{Format: "rays", Surface: src.Surface, Rays: src.Rays}.Deposit(engine3.DepositRequest{
		C1: disk.X + right*real(off)/scale, C2: disk.Y + imag(off)/scale, Bin: bin / scale, Side: side, Levels: levels, Apart: math.Min(lightApart, within/bin), Within: within / bin,
	}, func(done, _ int) { row(done) })
	var fe *engine3.FieldError
	if errors.As(err, &fe) {
		return nil, &FieldError{"source.receiver." + fe.Field, "The study: " + fe.Message}
	}
	if err != nil {
		return nil, err
	}
	f.Flux, f.Wide, f.Point, f.Cells, f.Deepest, f.Widest = d.Flux, d.Wide, d.Point, d.Cells, d.Deepest, d.Widest*bin
	f.Right, f.Up, f.Normal = d.Right, d.Up, d.Normal
	if back {
		f.Right, f.Normal = farther(engine3.Vec3{}, -1, d.Right), farther(engine3.Vec3{}, -1, d.Normal)
		for _, g := range [][]float64{f.Flux, f.Wide} {
			for j := range len(g) / side {
				slices.Reverse(g[j*side : (j+1)*side])
			}
		}
	}
	// From the bins' middle to the plaque's.
	f.Center = farther(farther(d.Center, -real(off)/scale, f.Right), -imag(off)/scale, f.Up)
	for k, v := range f.Flux {
		if f.Holds(k%side, k/side) {
			f.On += v
		}
	}
	f.Emitted, f.Away, f.Total, f.Edge = d.Emitted, d.Away, d.Total, d.Edge
	f.Past = d.Received + d.Outside - f.On
	return f, nil
}

// farther is p moved k times v.
func farther(p engine3.Vec3, k float64, v engine3.Vec3) engine3.Vec3 {
	return engine3.Vec3{X: p.X + k*v.X, Y: p.Y + k*v.Y, Z: p.Z + k*v.Z}
}

// irradiance is what flux makes at the nodes of a square grid of n nodes a side about the
// plaque's center, each bin's shared out within blur.
func (f *LightField) irradiance(flux []float64, blur, step float64, n int) *densityGrid {
	side, bin := f.Side, f.Bin
	// A draft's bins are as fine as its grid. Under a wide blur they are taken by odd
	// squares, so that it costs no more than a narrow one.
	if q := binSteps(blur, bin); q > 1 {
		half, m := (q-1)/2, (side-1)/2
		reach := (m - half) / q
		wide := 2*reach + 1
		sum := make([]float64, wide*wide)
		for b := range sum {
			i0, j0 := m+(b%wide-reach)*q-half, m+(b/wide-reach)*q-half
			for j := j0; j < j0+q; j++ {
				for _, v := range flux[j*side+i0 : j*side+i0+q] {
					sum[b] += v
				}
			}
		}
		flux, side, bin = sum, wide, float64(q)*bin
	}
	return spreadBins(func(b int) float64 { return flux[b] }, side, bin, f.Off, blur, step, n, f.Scale*f.Scale)
}

func (d *Light) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	light := func(v float64) bool { return v >= 0 && v <= maxLight }
	switch {
	case q.Source.Kind != PlanarReceiver:
		return bad("light", "Only a ray study's receiver collects light.")
	case !(d.High > 0) || d.High > maxClimbHigh:
		return bad("light.high", fmt.Sprintf("The high rise must be above 0 and at most %s mm.", grouped(maxClimbHigh)))
	case !(d.Blur >= minBlur) || d.Blur > maxBlur:
		return bad("light.blur", "The blur's radius must be 0.2–300 mm.")
	case d.Transfer != LightLinear && d.Transfer != LightLog:
		return bad("light.transfer", "Choose linear or logarithmic heights.")
	case !light(d.Contrast):
		return bad("light.contrast", "The contrast must be above 0 and at most 10¹², or automatic.")
	case !light(d.Full):
		return bad("light.full", "Full height's light must be above 0 and at most 10¹², or automatic.")
	case d.Levels < 0 || d.Levels > maxLightLevels:
		return bad("light.levels", fmt.Sprintf("Use 0–%d refinement levels.", maxLightLevels))
	case d.Terraces < 0 || d.Terraces > maxClimbLevels:
		return bad("light.terraces", fmt.Sprintf("Terraces must be a whole number, 1–%s.", grouped(maxClimbLevels)))
	case q.Climb != nil:
		return bad("climb", "Light stands by its strength alone.")
	case q.Density != nil:
		return bad("density", "A receiver has light, not lines, to crowd.")
	case q.Design.Treatment != Raised:
		return bad("design.treatment", "Light stands in raised relief.")
	case !(q.Design.Floor > 0):
		return bad("design.floor", "Light needs a floor to stand on.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "Light prints face up.")
	case q.Design.Simplify:
		return bad("design.simplify", "Light has no lines to thin.")
	case q.Rim == RimFrame:
		return bad("rim", "Light stands without a frame.")
	}
	return nil
}

// lightRead is what a relief reads of its study: the light over the part of the plane on
// the plaque.
type lightRead struct {
	disk  PlanarDisk
	auto  bool
	field *LightField
}

// lastLight is the last draft's, so that a control that leaves the light alone traces
// nothing again.
var lastLight struct {
	sync.Mutex
	key string
	*lightRead
}

// light collects the request's light, or takes the last draft's. R and rho are the
// plaque's radius and the drawing's, in millimeters. An absent disk is the one that
// touches the sides of the study's own window.
func (d *Light) light(q *PlanarSolidRequest, R, rho float64, tell func(Stage)) (*lightRead, error) {
	src := q.Source.Receiver
	o := &lightRead{auto: q.Disk == nil}
	if o.auto {
		w := src.Rays.Receiver
		o.disk = PlanarDisk{X: w.C1, Y: w.C2, Radius: w.Size / 2}
		if !(w.Size > 0) {
			// The engine names what is wrong with it.
			o.disk.Radius = 1
		}
	} else {
		o.disk = *q.Disk
	}
	bin, within := float64(binSteps(d.Blur, q.Grid))*q.Grid, lightLoose*d.Blur
	if d.Draft {
		bin = q.Grid
	}
	off := offMiddle(q.Grid) // where the relief's own grid stands
	// Room for this blur and those a slider passes next, and for bins taken together.
	reach := R + math.Exp2(math.Ceil(math.Log2(d.Blur)))*1.2
	lastLight.Lock()
	defer lastLight.Unlock()
	study, err := json.Marshal(src)
	if err != nil {
		return nil, err
	}
	key := fmt.Sprint(bin, off, reach, d.Levels, d.Back, R, rho, o.disk, string(study))
	if d.Draft && lastLight.key == key {
		// Under another blur the same cells are loose, or none is under either.
		if f := lastLight.field; f.Within == within || f.Widest <= math.Min(f.Within, within) {
			return lastLight.lightRead, nil
		}
	}
	lastLight.key, lastLight.lightRead = "", nil
	if o.field, err = collectLight(src, o.disk, R, rho/o.disk.Radius, bin, reach, within, off, d.Levels, d.Back, tell); err != nil {
		return nil, err
	}
	if d.Draft {
		lastLight.key, lastLight.lightRead = key, o
	}
	return o, nil
}

// lightMark is what a place's irradiance says of it, w of it from cells that land wide.
func lightMark(v, w float64) uint8 {
	switch {
	case v == 0:
		return MarkDark
	case w > v/2:
		return MarkUnresolved
	}
	return MarkLit
}

// share is an irradiance's part of the high rise.
func (r *LightReport) share(v float64) float64 {
	if r.Transfer == LightLog {
		return logShare(v, r.Contrast, r.Full)
	}
	return math.Max(0, math.Min(1, v/r.Full))
}

// lightStep is the grid's step when a request leaves it out, as visits' (visitStep), and a
// draft's as basins': the same for all but the narrowest blurs, so that a slider finds its
// light already collected.
func lightStep(d *Light, diameter float64, lim Limits) float64 {
	if d.Draft {
		return math.Max(diameter/400, math.Min(0.3, d.Blur/4))
	}
	return visitStep(&Visits{Blur: d.Blur}, diameter, lim)
}

// buildLight prepares a relief of the light on a receiver.
func buildLight(q PlanarSolidRequest, lim Limits, tell func(Stage)) (*PlanarSolid, error) {
	if err := q.validate(); err != nil {
		return nil, err
	}
	d := q.Light
	lap, millis := laps()
	q.Version = SettingsVersion
	q.Rim = RimOpen
	R := q.Diameter / 2
	if q.Border == 0 {
		q.Border = math.Min(densityBorder, R/4)
	}
	if q.Grid == 0 {
		q.Grid = lightStep(d, q.Diameter, lim)
	}
	n := densityNodes(q.Diameter, q.Grid)
	if n*n > lim.Nodes {
		return nil, &FieldError{"grid", fmt.Sprintf("A %g mm grid step needs %s field nodes, more than %s: choose a coarser one.", q.Grid, grouped(float64(n*n)), grouped(float64(lim.Nodes)))}
	}
	rho := R - q.Border
	if rho < 4*q.Grid {
		return nil, &FieldError{"grid", "The grid step is too coarse for the plaque."}
	}
	// A seat grows the floor to its backing; the settings keep the floor asked for.
	flat := q.Design.Floor
	q.Design.Floor = seatFloor(q.Mount, flat)
	levels, err := evenLevels(d.Terraces, d.High, "light.terraces", q)
	if err != nil {
		return nil, err
	}
	o, err := d.light(&q, R, rho, tell)
	if err != nil {
		return nil, err
	}
	lap("source")
	if tell != nil && !d.Draft {
		tell(Stage{Name: "solid"})
	}
	f := o.field
	r := &LightReport{High: d.High, Blur: d.Blur, Transfer: d.Transfer, Terraces: d.Terraces, Back: d.Back, Point: f.Point,
		Contrast: d.Contrast, Full: d.Full, AutomaticFull: d.Full == 0, AutomaticContrast: d.Contrast == 0,
		Emitted: f.Emitted, On: f.On, Past: f.Past, Away: f.Away, Total: f.Total, Edge: f.Edge,
		Cells: f.Cells, Deepest: f.Deepest, Levels: d.Levels, Bin: f.Bin, Widest: f.Widest, Center: f.Center, Right: f.Right, Up: f.Up, Normal: f.Normal}
	s := &PlanarSolid{Radius: R, Grid: q.Grid, Tolerance: q.Tolerance, Disk: o.disk, Automatic: o.auto, Scale: f.Scale, Clip: R, LightReport: r,
		Levels: Levels{Rest: q.Design.Floor, Plan: q.Design.Floor + d.High},
		Checks: []CheckItem{}, Problems: []Cell{}, Paths: []PlanarPath{}}
	s.Source = PlanarSourceReport{Kind: q.Source.Kind, Members: 1, Points: f.Cells}
	s.Stats.Nodes = n * n
	g := f.irradiance(f.Flux, d.Blur, q.Grid, n)
	// The part of it from cells still too wide.
	var wide *densityGrid
	if f.Wide != nil {
		wide = f.irradiance(f.Wide, d.Blur, q.Grid, n)
		held := 0.0
		for k, v := range f.Wide {
			if f.Holds(k%f.Side, k/f.Side) {
				held += v
			}
		}
		if f.On > 0 {
			r.WideShare = held / f.On
		}
	}
	r.Marks = make([]uint8, n*n)
	var on []float64
	dark, unresolved := 0, 0
	for k, v := range g.rho {
		w := 0.0
		if wide != nil {
			w = wide.rho[k]
		}
		r.Marks[k] = lightMark(v, w)
		if cmplx.Abs(g.at(k%n, k/n)) > R {
			continue
		}
		on = append(on, v)
		switch r.Marks[k] {
		case MarkDark:
			dark++
		case MarkUnresolved:
			unresolved++
		}
	}
	slices.Sort(on)
	inside := float64(len(on))
	r.Peak, r.Dark, r.Unresolved = on[len(on)-1], float64(dark)/inside, float64(unresolved)/inside
	if !(r.Peak > 0) {
		return nil, &FieldError{"disk", "No light falls on the plaque."}
	}
	if r.AutomaticFull {
		if r.Full = on[int((1-lightTail)*(inside-1))]; !(r.Full > 0) {
			r.Full = r.Peak // light on less than the tail
		}
	}
	if r.AutomaticContrast {
		r.Contrast = lightContrast * r.Full
	}
	above, _ := slices.BinarySearch(on, math.Nextafter(r.Full, math.Inf(1)))
	r.Clipped = (inside - float64(above)) / inside
	on = nil
	s.Top = q.Design.Floor + d.High*r.share(r.Peak)
	r.Map.Side, r.Map.Step, r.Map.Off = n, q.Grid, [2]float64{real(f.Off), imag(f.Off)}
	sections := acrossPlaque(R, d.Blur)
	r.Sections = make([]float64, 0, lightValues*len(sections))
	for _, x := range sections {
		v, w := g.between(x), 0.0
		if wide != nil {
			w = wide.between(x)
		}
		r.Sections = append(r.Sections, v, 0, float64(lightMark(v, w)))
	}
	wide = nil
	// From here the grid holds shares of the high rise.
	for k, v := range g.rho {
		g.rho[k] = r.share(v)
	}
	lap("field")
	var m *Mesh
	if levels == nil {
		for k, x := range sections {
			r.Sections[lightValues*k+1] = q.Design.Floor + d.High*g.between(x)
		}
		for k := range g.rho {
			g.rho[k] *= d.High
		}
		if m, err = fieldSolid(g, R, q.Design.Floor, d.High/densityFine, lim); err != nil {
			return nil, err
		}
		s.Stats.Deviation = d.High / densityFine
	} else {
		least := q.Profile.XYDetail // a spot as wide as the finest wall
		nodes := int(math.Ceil(math.Pi / 4 * least * least / (q.Grid * q.Grid)))
		changed := 0
		r.Removed, r.Filled, changed = clearSpecks(g, d.Terraces, nodes, rho)
		r.Changed = float64(changed) / inside
		if m, err = s.terraces(g.smooth, levels, rho, q, lim, d.emptied(r)); err != nil {
			return nil, err
		}
		for k, x := range sections {
			r.Sections[lightValues*k+1] = q.Design.Floor
			if b := bandOf(g.smooth(x), d.Terraces); b > 0 && cmplx.Abs(x) < rho {
				r.Sections[lightValues*k+1] = levels.tops[b-1]
			}
		}
	}
	g = nil
	runtime.GC()
	lap("solid")
	s.Stats.Millis = millis
	if d.Draft {
		s.draft(m, q)
		return s, nil
	}
	s.sourceRecord = map[string]any{"light": r}
	if err := s.finish(m, q, flat, "Light on a receiver", "light", lim, lap); err != nil {
		return nil, err
	}
	s.judge(q, s.lightChecks(q))
	return s, nil
}

// emptied says what to change where no terrace stands.
func (d *Light) emptied(r *LightReport) *FieldError {
	if r.Removed == 0 {
		return &FieldError{"light.full", "No place is bright enough to reach the lowest terrace. Lower full height's light, or ask for more terraces."}
	}
	return &FieldError{"light.terraces", "Every terrace is too small to print. Widen the blur, or ask for more terraces."}
}

func (s *PlanarSolid) lightChecks(q PlanarSolidRequest) []CheckItem {
	d, p, r := q.Light, q.Profile, s.LightReport
	out := []CheckItem{
		floorCheck(q.Design, p),
		{ID: "relief", Label: "Relief height", Required: true, Status: pass(d.High >= p.ZDetail), Evidence: Exact,
			Value: d.High, Limit: p.ZDetail, Hint: "Raise it to at least the finest height step."},
		{ID: "ridge", Label: "Narrowest ridge", Required: true, Status: pass(ridgeShare*d.Blur >= p.XYDetail), Evidence: Conservative,
			Value: ridgeShare * d.Blur, Limit: p.XYDetail, Detail: "a lone thread of light, as wide as it is at half its strength",
			Hint: "Widen the blur."},
		layerNote("layers-low", "Lower top in layers", s.Levels.Rest, p),
		layerNote("layers-high", "Upper top in layers", s.Top, p),
	}
	out = append(out, meshChecks(s.Mesh, "")...)
	out = append(out, CheckItem{ID: "resolution", Label: "Grid fine enough for the blur", Required: true, Evidence: Exact,
		Status: pass(q.Grid <= d.Blur/4*(1+1e-9)), Value: q.Grid, Limit: d.Blur / 4, Hint: "Widen the blur, or lower the grid step."})
	fine := CheckItem{ID: "resolved", Label: "Light resolved", Evidence: Sampled, Status: StatusPass, Value: r.WideShare,
		Detail: fmt.Sprintf("the light of %s cells, none landing more than %.2g mm across", grouped(float64(r.Cells)), math.Max(r.Widest, 0.01))}
	if r.WideShare > 0 {
		fine.Status = StatusWarn
		fine.Detail = fmt.Sprintf("%.2g%% of the plaque's light comes from cells that land more than half the blur across, up to %.2g mm, after %s", 100*r.WideShare, r.Widest, plural(r.Levels, "split", "splits"))
		fine.Hint = "Raise the refinement levels, or widen the blur."
	}
	out = append(out, fine)
	lost := CheckItem{ID: "lost", Label: "Light that lands nowhere", Evidence: Sampled, Status: StatusPass, Value: (r.Away + r.Total + r.Edge) / r.Emitted, Detail: "none"}
	var why []string
	for _, c := range []struct {
		flux float64
		what string
	}{{r.Away, "misses the plane"}, {r.Total, "is totally reflected"}, {r.Edge, "comes from the edge of the light"}} {
		if c.flux > 1e-6*r.Emitted {
			why = append(why, fmt.Sprintf("%.2g%% %s", 100*c.flux/r.Emitted, c.what))
		}
	}
	if why != nil {
		lost.Detail = why[0]
		if len(why) > 1 {
			lost.Detail = listed(why)
		}
	}
	out = append(out, lost)
	if s.ClimbReport != nil {
		out = append(out, s.cutChecks(p, r.Removed, r.Filled, r.Changed)...)
	}
	return append(out, envelopeCheck(q, s.Top))
}
