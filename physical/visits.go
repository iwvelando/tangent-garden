package physical

// An iterated map's visits as a relief (#789): how often one orbit comes to each
// place of the plaque, as a height.
//
//   - The orbit is the study's own (engine.Attractor): its map, coefficients, start
//     and discarded iterates. The relief may count more of it than the study draws,
//     since a print shows the grain a screen hides.
//   - Its visits are counted, whole, in square bins fixed to the plaque in
//     millimeters. Nothing here reads a drawing's pixels or its colors.
//   - A radial kernel shares each visit out within the blur and loses none. The
//     density is told in visits to a cell of the study's own grid, for as many
//     iterates as the study draws: a finer bin, a longer count or another diameter
//     changes the error alone, never what a height means.
//   - The height is log(1 + v/u) / log(1 + F/u) of the high rise, taken once: u is the
//     contrast and F the density that stands at full height. With u one visit and F
//     the busiest cell's it is the law the study shades by (web/attractor.ts). Where
//     no visit falls it is 0, a measured zero.
//
// Terraces take the nearest of even heights, the higher on a tie, as a climb's landings
// do (landings.go) and a field's levels do not (implicit.go): here the levels only cut
// up a height, and nobody asked for them as level sets.
// Docs: docs/mathematics.md, Visits in relief.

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
	"sync"
	"sync/atomic"
	"time"

	"tangentgarden/engine"
	"tangentgarden/engine/shorten"
)

const (
	// maxVisits is the most iterates counted. A bin holds 4,294,967,295 at most, all
	// of which a repeated orbit puts in one; a billion is a few minutes' wait.
	maxVisits = 1_000_000_000
	// draftVisits is the most a draft counts: about as many as show at its grid.
	draftVisits = 5_000_000
	// visitTurns is the directions the report's sections run in, a degree apart.
	visitTurns = 180
)

// seamless is how far a smooth relief's grid stands from the plaque's middle, in steps
// across and up. A node there would put the seams of its triangles along the lines
// through the middle, across, up and on both diagonals. Bambu Studio 2.9 looks along
// just those for faces turned the wrong way (MeshDiagnostics.cpp), loses the crossings
// that lie on a seam and reports a sound file as reversed. This keeps all four a fifth
// of a step or more from any seam. A terrace's walls follow no grid.
var seamless = [2]float64{0.4, 0.2}

// offMiddle is that offset in millimeters for a grid of this step.
func offMiddle(step float64) complex128 { return complex(seamless[0]*step, seamless[1]*step) }

// Visits asks for an iterated map's visits in relief.
//
//   - High is the rise above the floor at full density, in millimeters.
//   - Blur is the kernel's radius, in millimeters.
//   - Contrast is u, in visits to a cell of the study's grid, 0 for 1. Densities well
//     below it differ in proportion, those well above by their ratio.
//   - Full is F in the same unit, 0 for the busiest place's; a denser place is cut off
//     level there.
//   - Iterates is how many are counted, 0 for as many as the study draws.
//   - Terraces cuts the height into that many levels above the floor, 0 for none.
//   - Draft leaves out the seat, the mesh check and the package, on a coarser grid and
//     a shorter count, for a drawing that follows a control.
type Visits struct {
	High     float64 `json:"high"`
	Blur     float64 `json:"blur"`
	Contrast float64 `json:"contrast,omitempty"`
	Full     float64 `json:"full,omitempty"`
	Iterates int     `json:"iterates,omitempty"`
	Terraces int     `json:"terraces,omitempty"`
	Draft    bool    `json:"draft,omitempty"`
}

// VisitReport is what was counted and how it stands. Densities are visits to a cell
// of the study's grid.
type VisitReport struct {
	High     float64 `json:"high"`
	Blur     float64 `json:"blur"`
	Contrast float64 `json:"contrast"`
	Terraces int     `json:"terraces,omitempty"`
	// Drawn is the iterates the study counts and Counted those counted here, On of
	// them on the plaque. Escape is the number of the iterate that left the map's
	// bound, which ends the orbit, or 0.
	Drawn   int `json:"drawn"`
	Counted int `json:"counted"`
	On      int `json:"on"`
	Escape  int `json:"escape,omitempty"`
	// Cell is the side of a square as large as the study's cell, and Bin the counted
	// bins', in millimeters.
	Cell float64 `json:"cell"`
	Bin  float64 `json:"bin"`
	// Peak is the density of the busiest place and Full what stands at the high rise,
	// Automatic when that is the busiest. Single is how high a visit alone stands, in
	// millimeters. Clipped is the plaque's share above Full and Empty the share no
	// visit comes near.
	Peak      float64 `json:"peak"`
	Full      float64 `json:"full"`
	Automatic bool    `json:"automatic"`
	Single    float64 `json:"single"`
	Clipped   float64 `json:"clipped"`
	Empty     float64 `json:"empty"`
	// Removed and Filled are the islands and pits too small to print that a terrace
	// left to the level around them, and Changed their share of the plaque.
	Removed int     `json:"removed,omitempty"`
	Filled  int     `json:"filled,omitempty"`
	Changed float64 `json:"changed,omitempty"`
	// Sections run through the plaque's center, visitTurns of them a degree apart, each
	// from one edge to the other in even steps. Every place has its density, the whole
	// visits counted within the blur of it and the surface's height, in turn. They
	// travel with the mesh, not in the JSON.
	Sections []float64 `json:"-"`
}

// section reads one section's densities, −1 to 1 across the plaque.
func (r *VisitReport) section(turn int) func(u float64) float64 {
	n := len(r.Sections) / visitTurns / 3
	return func(u float64) float64 {
		at := (u + 1) / 2 * float64(n-1)
		i := max(0, min(n-2, int(at)))
		t := at - float64(i)
		return (1-t)*r.Sections[3*(turn*n+i)] + t*r.Sections[3*(turn*n+i+1)]
	}
}

// VisitField is an orbit's visits counted on a plaque, before any blur or height, for
// whatever is made of them.
//
// Bin (i, j) is the half-open square of side Bin centered at ((i − m)·Bin,
// (j − m)·Bin) + Off millimeters from the plaque's center, m = (Side − 1)/2, rightward and
// upward as the study's x and y run; Counts holds them row by row from the lower left.
// A millimeter is 1/Scale of the study's units, and the plaque's center is its Disk's.
//
// A count of 0 in a bin the plaque holds (Holds) is measured: the orbit was followed
// and never came there. The bins beyond the rim are counted for the blur alone, and
// nothing is said of visits past the last of them but that they are off the plaque.
type VisitField struct {
	Disk   PlanarDisk
	Scale  float64
	Radius float64
	Bin    float64
	Off    complex128
	Side   int
	Counts []uint32
	// Counted visits were followed, On of them on the plaque, and Escape is the iterate
	// that ended the orbit early, or 0.
	Counted, On, Escape int
}

// Holds says whether bin (i, j)'s center lies on the plaque.
func (f *VisitField) Holds(i, j int) bool {
	m := float64(f.Side-1) / 2
	return cmplx.Abs(complex((float64(i)-m)*f.Bin, (float64(j)-m)*f.Bin)+f.Off) <= f.Radius
}

// walks counts the orbits followed, for tests of what a draft keeps.
var walks atomic.Int64

// countVisits counts n visits in bins of the given side, out to reach millimeters from
// the center of a plaque of radius R that shows the disk at scale. The middle bin is
// centered off from the plaque's middle.
func countVisits(v engine.Attractor, n int, disk PlanarDisk, R, scale, bin, reach float64, off complex128, tell func(Stage)) (*VisitField, error) {
	walks.Add(1)
	side := 2*int(math.Ceil(reach/bin)) + 1
	f := &VisitField{Disk: disk, Scale: scale, Radius: R, Bin: bin, Off: off, Side: side, Counts: make([]uint32, side*side)}
	span := float64(side)
	left, below := span/2-real(off)/bin, span/2-imag(off)/bin
	start, told, every := time.Now(), 0, max(1_000_000, n/200)
	var err error
	f.Counted, f.Escape, err = v.Walk(n, func(p engine.Vec) {
		x, y := (p.X-disk.X)*scale, (p.Y-disk.Y)*scale
		if float64(x*x)+float64(y*y) <= R*R {
			f.On++
		}
		if i, j := x/bin+left, y/bin+below; i >= 0 && j >= 0 && i < span && j < span {
			f.Counts[int(j)*side+int(i)]++
		}
		if told++; tell != nil && told%every == 0 && told < n {
			done := time.Since(start).Seconds()
			tell(Stage{Name: "visits", Progress: shorten.Progress{Step: told, Of: n, Left: done * float64(n-told) / float64(told)}})
		}
	})
	if err != nil {
		return nil, err
	}
	return f, nil
}

// binSteps is how many grid steps wide a bin is: the most, odd so that a bin's middle
// is a node, that keep it within a sixth of the blur, so that a wide blur costs no more
// than a narrow one.
func binSteps(blur, step float64) int {
	return 2*int(max(0, (math.Floor(blur/6/step*(1+1e-9))-1)/2)) + 1
}

// spread is the visits' density at the nodes of a square grid of n nodes a side about
// the plaque's center, every visit worth unit.
func (f *VisitField) spread(blur, step float64, n int, unit float64) *densityGrid {
	return spreadBins(func(b int) float64 { return float64(f.Counts[b]) }, f.Side, f.Bin, f.Off, blur, step, n, unit)
}

// spreadBins is the field at the nodes of a square grid of n nodes a side about the
// plaque's center: what each bin holds, times unit, shared out over the nodes within blur
// of its middle by the kernel (1 − r²/blur²)², and divided by a node's area. The shares
// add up to 1. The bins, side of them a side, are a whole odd number of steps wide.
func spreadBins(held func(b int) float64, side int, bin float64, off complex128, blur, step float64, n int, unit float64) *densityGrid {
	g := &densityGrid{n: n, step: step, rho: make([]float64, n*n), off: off}
	type share struct {
		i, j int
		w    float64
	}
	var kernel []share
	total := 0.0
	reach := int(math.Ceil(blur / step))
	for j := -reach; j <= reach; j++ {
		for i := -reach; i <= reach; i++ {
			if q := 1 - float64(i*i+j*j)*step*step/(blur*blur); q > 0 {
				kernel = append(kernel, share{i, j, q * q})
				total += q * q
			}
		}
	}
	for k := range kernel {
		kernel[k].w *= unit / total / (step * step)
	}
	q := int(math.Round(bin / step))
	m, mid := (side-1)/2, (n-1)/2
	for b := range side * side {
		v := held(b)
		if v == 0 {
			continue
		}
		i0, j0 := mid+(b%side-m)*q, mid+(b/side-m)*q
		for _, s := range kernel {
			if i, j := i0+s.i, j0+s.j; i >= 0 && j >= 0 && i < n && j < n {
				g.rho[j*n+i] += v * s.w
			}
		}
	}
	return g
}

// near is how many visits were counted in the bins whose middles lie within blur of a
// point.
func (f *VisitField) near(x complex128, blur float64) int {
	m := float64(f.Side-1) / 2
	x -= f.Off
	u, v, r := real(x)/f.Bin+m, imag(x)/f.Bin+m, blur/f.Bin
	n := 0
	for j := max(0, int(math.Ceil(v-r))); j <= min(f.Side-1, int(math.Floor(v+r))); j++ {
		for i := max(0, int(math.Ceil(u-r))); i <= min(f.Side-1, int(math.Floor(u+r))); i++ {
			if math.Hypot(float64(i)-u, float64(j)-v) <= r {
				n += int(f.Counts[j*f.Side+i])
			}
		}
	}
	return n
}

func (d *Visits) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	density := func(v float64) bool { return v >= 0 && v <= maxVisits }
	switch {
	case q.Source.Kind != PlanarAttractor:
		return bad("visits", "Only an iterated map's orbit has visits to count.")
	case !(d.High > 0) || d.High > maxClimbHigh:
		return bad("visits.high", fmt.Sprintf("The high rise must be above 0 and at most %s mm.", grouped(maxClimbHigh)))
	case !(d.Blur >= minBlur) || d.Blur > maxBlur:
		return bad("visits.blur", "The blur's radius must be 0.2–300 mm.")
	case !density(d.Contrast):
		return bad("visits.contrast", fmt.Sprintf("The contrast must be above 0 and at most %s visits per cell.", grouped(maxVisits)))
	case !density(d.Full):
		return bad("visits.full", fmt.Sprintf("Full height must be above 0 and at most %s visits per cell, or automatic.", grouped(maxVisits)))
	case d.Iterates < 0 || d.Iterates > maxVisits:
		return bad("visits.iterates", fmt.Sprintf("Count 1–%s iterates.", grouped(maxVisits)))
	case d.Terraces < 0 || d.Terraces > maxClimbLevels:
		return bad("visits.terraces", fmt.Sprintf("Terraces must be a whole number, 1–%s.", grouped(maxClimbLevels)))
	case q.Climb != nil:
		return bad("climb", "Visits stand by their density alone.")
	case q.Density != nil:
		return bad("density", "An iterated map has visits, not lines, to crowd.")
	case q.Design.Treatment != Raised:
		return bad("design.treatment", "Visits stand in raised relief.")
	case !(q.Design.Floor > 0):
		return bad("design.floor", "Visits need a floor to stand on.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "Visits print face up.")
	case q.Design.Simplify:
		return bad("design.simplify", "Visits have no lines to thin.")
	case q.Rim == RimFrame:
		return bad("rim", "Visits stand without a frame.")
	}
	return nil
}

// visitStudy reads the one study of a map's relief, with its density as it draws it.
func visitStudy(raw json.RawMessage) (engine.Request, *engine.AttractorResult, error) {
	var st engine.Request
	const at = "source.studies.0.curve."
	if err := json.Unmarshal(raw, &st); err != nil {
		return st, nil, &FieldError{"source.studies.0", "The study cannot be read: " + err.Error()}
	}
	if st.Curve.Format != "attractor" {
		return st, nil, &FieldError{at + "format", "Only an iterated map has visits to count."}
	}
	res, err := st.Curve.Attractor.Density()
	var fe *engine.FieldError
	if errors.As(err, &fe) {
		return st, nil, &FieldError{at + "attractor." + fe.Field, "The study: " + fe.Message}
	}
	if err != nil {
		return st, nil, err
	}
	switch {
	case res.Accumulated == 0 && res.Escape > 0:
		return st, nil, &FieldError{at + "attractor.discard", fmt.Sprintf("The orbit leaves the map's bounds at iterate %s, before the first is counted.", grouped(float64(res.Escape)))}
	case res.Accumulated == 0:
		return st, nil, &FieldError{at + "attractor.iterates", "The study counts no iterates."}
	}
	return st, res, nil
}

// cellsDisk is the least disk that holds every cell a study's orbit visits. Each row's
// first and last hold the corners of all their hull.
func cellsDisk(r *engine.AttractorResult) (PlanarDisk, bool) {
	w := r.Window
	dx, dy := (w.XMax-w.XMin)/float64(r.Columns), (w.YMax-w.YMin)/float64(r.Rows)
	var corners []complex128
	for j := range r.Rows {
		row := r.Counts[j*r.Columns : (j+1)*r.Columns]
		visited := func(n uint32) bool { return n > 0 }
		first := slices.IndexFunc(row, visited)
		if first < 0 {
			continue
		}
		last := len(row) - 1
		for row[last] == 0 {
			last--
		}
		for _, y := range [2]float64{w.YMin + float64(j)*dy, w.YMin + float64(j+1)*dy} {
			corners = append(corners, complex(w.XMin+float64(first)*dx, y), complex(w.XMin+float64(last+1)*dx, y))
		}
	}
	if corners == nil {
		return PlanarDisk{}, false
	}
	c, R := smallestDisk([][]complex128{corners})
	return PlanarDisk{X: real(c), Y: imag(c), Radius: R}, true
}

// visited is what a relief reads of its orbit: the study, its density as drawn and
// the visits counted.
type visited struct {
	study engine.Request
	drawn *engine.AttractorResult
	disk  PlanarDisk
	auto  bool
	field *VisitField
}

// lastVisits is the last draft's, so that a control that leaves the bins alone counts
// nothing again.
var lastVisits struct {
	sync.Mutex
	key string
	*visited
}

// visits follows the request's orbit, or takes the last draft's. R and rho are the
// plaque's radius and the drawing's, in millimeters.
func (d *Visits) visits(q *PlanarSolidRequest, R, rho float64, tell func(Stage)) (*visited, error) {
	bin := float64(binSteps(d.Blur, q.Grid)) * q.Grid
	off := complex(0, 0)
	if d.Terraces == 0 {
		off = offMiddle(q.Grid)
	}
	// Room for this blur and those a slider passes next.
	reach := R + math.Exp2(math.Ceil(math.Log2(d.Blur)))
	n := d.Iterates
	if d.Draft {
		n = min(n, draftVisits)
	}
	lastVisits.Lock()
	defer lastVisits.Unlock()
	disk, err := json.Marshal(q.Disk)
	if err != nil {
		return nil, err
	}
	key := fmt.Sprint(bin, off, reach, n, R, rho, string(disk), string(q.Source.Studies[0]))
	if d.Draft && lastVisits.key == key {
		return lastVisits.visited, nil
	}
	lastVisits.key, lastVisits.visited = "", nil
	o := &visited{}
	if o.study, o.drawn, err = visitStudy(q.Source.Studies[0]); err != nil {
		return nil, err
	}
	if q.Disk != nil {
		o.disk = *q.Disk
	} else if o.disk, o.auto = cellsDisk(o.drawn); !o.auto {
		return nil, &FieldError{"source.studies.0.curve.attractor.window", "No visit falls in the study's window."}
	}
	if n == 0 {
		n = o.study.Curve.Attractor.Iterates
		if d.Draft {
			n = min(n, draftVisits)
		}
	}
	if o.field, err = countVisits(o.study.Curve.Attractor, n, o.disk, R, rho/o.disk.Radius, bin, reach, off, tell); err != nil {
		return nil, err
	}
	if d.Draft {
		lastVisits.key, lastVisits.visited = key, o
	}
	return o, nil
}

// share is a density's part of the high rise.
func (d *Visits) share(v, full float64) float64 {
	u := d.Contrast
	if u == 0 {
		u = 1
	}
	return logShare(v, u, full)
}

// logShare is log(1 + v/u) / log(1 + full/u), from 0 to 1.
func logShare(v, u, full float64) float64 {
	if v <= 0 {
		return 0
	}
	// Past what a quotient can hold, 1 plus it is the quotient.
	log := func(x float64) float64 {
		if q := x / u; !math.IsInf(q, 0) {
			return math.Log1p(q)
		}
		// u may be subnormal, whose logarithm amd64's math.Log gets wrong.
		return math.Log(x/(u*0x1p200)) + 200*math.Ln2
	}
	return min(1, log(v)/log(full))
}

// bandOf is the terrace a share of the high rise takes of n, 0 the floor: the nearest,
// the higher on a tie.
func bandOf(share float64, n int) int {
	return max(0, min(n, int(math.Floor(share*float64(n)+0.5+1e-12))))
}

// clearSpecks leaves every island and pit of fewer than least nodes to the level around
// it, for a grid of shares cut into n terraces, which end clip from the plaque's middle.
// An island is a piece of what stands on a terrace or higher, and a pit a piece of what
// does not, enclosed by what does. Both are joined through their sides, inside the clip
// alone, so an island is as large as the part of it that stands. Taking one away at a
// terrace takes what stands on it too, so the terraces still lie one within another. It
// returns how many of each there were and the nodes that moved.
func clearSpecks(g *densityGrid, n, least int, clip float64) (removed, filled, changed int) {
	N := g.n
	off := make([]bool, len(g.rho))
	for k := range off {
		off[k] = cmplx.Abs(g.at(k%N, k/N)) >= clip
	}
	moved := make([]bool, len(g.rho))
	seen := make([]int32, len(g.rho))
	mark := int32(0)
	var piece []int
	// each calls do with every piece of the nodes in and whether it meets the clip or
	// the grid's edge.
	each := func(in func(k int) bool, do func(open bool)) {
		mark++
		for from := range g.rho {
			if seen[from] == mark || off[from] || !in(from) {
				continue
			}
			piece, seen[from] = append(piece[:0], from), mark
			open := false
			for q := 0; q < len(piece); q++ {
				k := piece[q]
				i, j := k%N, k/N
				if i == 0 || j == 0 || i == N-1 || j == N-1 {
					open = true
					continue
				}
				for _, l := range [4]int{k + 1, k - 1, k + N, k - N} {
					if off[l] {
						open = true
					} else if seen[l] != mark && in(l) {
						seen[l] = mark
						piece = append(piece, l)
					}
				}
			}
			do(open)
		}
	}
	const clear = 1e-6 // past a threshold, in terraces
	for k := 1; k <= n; k++ {
		each(func(l int) bool { return bandOf(g.rho[l], n) >= k }, func(bool) {
			if len(piece) < least {
				removed++
				for _, l := range piece {
					g.rho[l], moved[l] = (float64(k)-0.5-clear)/float64(n), true
				}
			}
		})
	}
	for k := n; k >= 1; k-- {
		each(func(l int) bool { return bandOf(g.rho[l], n) < k }, func(open bool) {
			if !open && len(piece) < least {
				filled++
				for _, l := range piece {
					g.rho[l], moved[l] = (float64(k)-0.5+clear)/float64(n), true
				}
			}
		})
	}
	for _, m := range moved {
		if m {
			changed++
		}
	}
	return removed, filled, changed
}

// visitStep is the grid's step when a request leaves it out, as a line-density
// relief's (densityStep); a draft's keeps to tenths, so that a slider finds its bins
// already counted. Folds as fine as the blur leave few triangles to merge, so a wide
// plaque's step widens too, to where they all fit unmerged, as far as the blur allows.
func visitStep(d *Visits, diameter float64, lim Limits) float64 {
	step := densityStep(&Density{Blur: d.Blur, Draft: d.Draft}, diameter, lim)
	fits := diameter * math.Sqrt(math.Pi/2/(0.98*float64(lim.Triangles)))
	step = math.Max(step, math.Min(math.Ceil(fits*1000)/1000, math.Floor(d.Blur/4*1000)/1000))
	if d.Draft {
		step = math.Max(diameter/400, math.Floor(step*10+1e-9)/10)
	}
	return step
}

// buildVisits prepares a relief of an iterated map's visits.
func buildVisits(q PlanarSolidRequest, lim Limits, tell func(Stage)) (*PlanarSolid, error) {
	if err := q.validate(); err != nil {
		return nil, err
	}
	d := q.Visits
	lap, millis := laps()
	q.Version = SettingsVersion
	q.Rim = RimOpen
	R := q.Diameter / 2
	if q.Border == 0 {
		q.Border = math.Min(densityBorder, R/4)
	}
	if q.Grid == 0 {
		q.Grid = visitStep(d, q.Diameter, lim)
	}
	n := densityNodes(q.Diameter, q.Grid)
	if n*n > lim.Nodes {
		return nil, &FieldError{"grid", fmt.Sprintf("A %g mm grid step needs %s field nodes, more than %s: choose a coarser one.", q.Grid, grouped(float64(n*n)), grouped(float64(lim.Nodes)))}
	}
	rho := R - q.Border
	if rho < 4*q.Grid {
		return nil, &FieldError{"border", "The border leaves no room for the visits."}
	}
	// A seat grows the floor to its backing; the settings keep the floor asked for.
	flat := q.Design.Floor
	q.Design.Floor = seatFloor(q.Mount, flat)
	levels, err := evenLevels(d.Terraces, d.High, "visits.terraces", q)
	if err != nil {
		return nil, err
	}
	o, err := d.visits(&q, R, rho, tell)
	if err != nil {
		return nil, err
	}
	if q.Source.Studies, err = recorded([]engine.Request{o.study}); err != nil {
		return nil, err
	}
	lap("source")
	if tell != nil && !d.Draft {
		tell(Stage{Name: "solid"})
	}
	f, w := o.field, o.drawn.Window
	// The study's cell on the plaque, in square millimeters.
	cell := (w.XMax - w.XMin) / float64(o.drawn.Columns) * f.Scale * ((w.YMax - w.YMin) / float64(o.drawn.Rows) * f.Scale)
	unit := cell * float64(o.drawn.Accumulated) / float64(f.Counted)
	r := &VisitReport{High: d.High, Blur: d.Blur, Contrast: d.Contrast, Terraces: d.Terraces, Drawn: o.drawn.Accumulated,
		Counted: f.Counted, On: f.On, Escape: f.Escape, Cell: math.Sqrt(cell), Bin: f.Bin, Full: d.Full, Automatic: d.Full == 0}
	if r.Contrast == 0 {
		r.Contrast = 1
	}
	g := f.spread(d.Blur, q.Grid, n, unit)
	s := &PlanarSolid{Radius: R, Grid: q.Grid, Tolerance: q.Tolerance, Disk: o.disk, Automatic: o.auto, Scale: f.Scale, Clip: R, VisitReport: r,
		Levels: Levels{Rest: q.Design.Floor, Plan: q.Design.Floor + d.High},
		Checks: []CheckItem{}, Problems: []Cell{}, Paths: []PlanarPath{}}
	s.Source = PlanarSourceReport{Kind: q.Source.Kind, Members: 1, Points: f.Counted}
	s.Stats.Nodes = len(g.rho)
	inside, empty := 0, 0
	each := func(do func(v float64)) {
		for j := range g.n {
			for i := range g.n {
				if cmplx.Abs(g.at(i, j)) <= R {
					do(g.rho[j*g.n+i])
				}
			}
		}
	}
	each(func(v float64) {
		inside++
		r.Peak = math.Max(r.Peak, v)
		if v == 0 {
			empty++
		}
	})
	if !(r.Peak > 0) {
		return nil, &FieldError{"disk", "No visit falls on the plaque."}
	}
	if r.Automatic {
		r.Full = r.Peak
	}
	clipped := 0
	each(func(v float64) {
		if v > r.Full {
			clipped++
		}
	})
	r.Empty, r.Clipped = float64(empty)/float64(inside), float64(clipped)/float64(inside)
	// Of as many as asked for, whatever a draft counts.
	of := float64(f.Counted)
	if d.Draft && f.Escape == 0 {
		of = float64(max(d.Iterates, f.Counted))
	}
	r.Single = d.High * d.share(3/(math.Pi*d.Blur*d.Blur)*cell*float64(r.Drawn)/of, r.Full)
	s.Top = q.Design.Floor + d.High*d.share(r.Peak, r.Full)
	sections := acrossPlaque(R, d.Blur)
	for k := range sections {
		x := sections[k]
		r.Sections = append(r.Sections, g.between(x), float64(f.near(x, d.Blur)), 0)
	}
	// From here the grid holds shares of the high rise.
	for k, v := range g.rho {
		g.rho[k] = d.share(v, r.Full)
	}
	lap("field")
	var m *Mesh
	surface := func(x complex128) float64 { return q.Design.Floor + d.High*g.between(x) }
	if levels == nil {
		for k, x := range sections {
			r.Sections[3*k+2] = surface(x)
		}
		for k := range g.rho {
			g.rho[k] *= d.High
		}
		if m, err = fieldSolid(g, R, q.Design.Floor, d.High/densityFine, lim); err != nil {
			return nil, err
		}
		s.Stats.Deviation = d.High / densityFine
	} else {
		// A spot as wide as the finest wall.
		least := q.Profile.XYDetail
		nodes := int(math.Ceil(math.Pi / 4 * least * least / (q.Grid * q.Grid)))
		changed := 0
		r.Removed, r.Filled, changed = clearSpecks(g, d.Terraces, nodes, rho)
		r.Changed = float64(changed) / float64(inside)
		if m, err = s.terraces(g.between, levels, rho, q, lim, d.emptied(r)); err != nil {
			return nil, err
		}
		for k, x := range sections {
			r.Sections[3*k+2] = q.Design.Floor
			if b := bandOf(g.between(x), d.Terraces); b > 0 && cmplx.Abs(x) < rho {
				r.Sections[3*k+2] = levels.tops[b-1]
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
	s.sourceRecord = map[string]any{"visits": r}
	if err := s.finish(m, q, flat, "Visits of an iterated map", "visits", lim, lap); err != nil {
		return nil, err
	}
	s.judge(q, s.visitChecks(q))
	return s, nil
}

// draft takes the solid of a drawing alone, unchecked and without a file.
func (s *PlanarSolid) draft(m *Mesh, q PlanarSolidRequest) {
	R := s.Radius
	s.Solid = m
	if q.Colors != nil {
		s.Colors = q.Colors.report(colorLevel{1, s.ClimbReport.FloorLayer, s.Levels.Rest}, s.ClimbReport.colorLevels(), false, q.Profile)
	}
	s.Stats.Vertices, s.Stats.Triangles = len(m.V)/3, len(m.T)/3
	s.Mesh.Min, s.Mesh.Max = [3]float64{-R, -R, 0}, [3]float64{R, R, s.Top}
	s.Settings = json.RawMessage("{}")
}

// acrossPlaque are the places a report's sections read, a turn after another: a blur's half apart
// or less, but for the finest blurs on the widest plaques.
func acrossPlaque(R, blur float64) []complex128 {
	n := 2*int(math.Min(512, math.Max(128, math.Ceil(2*R/blur)))) + 1
	out := make([]complex128, 0, visitTurns*n)
	for k := range visitTurns {
		along := cmplx.Rect(R, float64(k)*math.Pi/visitTurns)
		for i := range n {
			out = append(out, along*complex(2*float64(i)/float64(n-1)-1, 0))
		}
	}
	return out
}

// evenLevels are the heights of n terraces an equal rise apart, one on each of so many
// layers, or nil for a smooth relief. field is the control that asks for them.
func evenLevels(n int, high float64, field string, q PlanarSolidRequest) (*climbLevels, error) {
	if n == 0 {
		return nil, nil
	}
	at := make([]float64, n)
	for k := range at {
		at[k] = float64(k+1) / float64(n)
	}
	l := newClimbLevels(at, q.Design.Floor, 0, high, q.Profile)
	for k := 1; k < len(at); k++ {
		if l.layer[k] <= l.layer[k-1] {
			return nil, &FieldError{field, fmt.Sprintf("%d terraces need a layer each. Raise the high rise, or ask for fewer.", n)}
		}
	}
	return l, nil
}

// emptied says what to change where no terrace stands.
func (d *Visits) emptied(r *VisitReport) *FieldError {
	if r.Removed == 0 {
		return &FieldError{"visits.full", "No place is dense enough to reach the lowest terrace. Lower the full height, or ask for more terraces."}
	}
	return &FieldError{"visits.terraces", "Every terrace is too small to print. Widen the blur, or ask for more terraces."}
}

// terraces builds the solid whose shares, at any place, are cut into levels inside the
// clip, and reports it as the landings it is. emptied is the refusal when none stands.
func (s *PlanarSolid) terraces(share func(x complex128) float64, levels *climbLevels, clip float64, q PlanarSolidRequest, lim Limits, emptied *FieldError) (*Mesh, error) {
	n, R := len(levels.tops), s.Radius
	plan := Plan{Clip: clip, Outer: clip, Plaque: R}
	grid, err := Sample(plan, q.Grid, q.Grid, lim)
	if err != nil {
		return nil, err
	}
	grid, tier, err := bandGrid(grid, plan, q.Grid, func(x complex128) (int, bool) { return bandOf(share(x), n), true })
	if err != nil {
		return nil, err
	}
	// The terraces something stands on, which the rest step past.
	stands := make([]bool, n)
	for k, t := range tier {
		if grid.F[k] < 0 {
			stands[t] = true
		}
	}
	some := &climbLevels{floor: levels.floor, bead: levels.bead}
	rank, empty := make([]int16, n), []int(nil)
	var asked []int
	for k := range stands {
		rank[k] = int16(len(some.tops))
		if !stands[k] {
			empty = append(empty, k+1)
			continue
		}
		asked = append(asked, k+1)
		some.at, some.asked = append(some.at, levels.at[k]), append(some.asked, levels.asked[k])
		some.tops, some.layer = append(some.tops, levels.tops[k]), append(some.layer, levels.layer[k])
	}
	if len(some.tops) == 0 {
		return nil, emptied
	}
	// Each terrace's wall runs along its own level, however closely they crowd: where it is
	// as near as the one below it that stands.
	from := func(t int16) int {
		below := 0
		if t > 0 {
			below = asked[t-1]
		}
		return below + (asked[t]-below+1)/2
	}
	grid.terrace.own = func(k, l int, t int16) float64 {
		if s, ok := grid.terrace.reach(k, l, from(t)); ok {
			return s
		}
		// One end lies past the border, where every terrace ends on its circle.
		p, q := grid.At(k%grid.NX, k/grid.NX), grid.At(l%grid.NX, l/grid.NX)
		d := q - p
		a, b, c := dot(d, d), dot(p, d), dot(p, p)-clip*clip
		root := math.Sqrt(math.Max(0, b*b-a*c))
		if c < 0 {
			root = -root // from inside, the way out is ahead
		}
		return math.Min(math.Max((-b-root)/a, snap), 1-snap)
	}
	if empty != nil {
		inside := grid.terrace.inside
		grid.terrace.inside = func(x complex128, t int16) bool { return inside(x, int16(from(t)-1)) }
		// The crossings read the bands as they were asked for, from the tiers given.
		tier = slices.Clone(tier)
		for k := range tier {
			tier[k] = rank[tier[k]]
		}
	}
	var runs []stepRun
	if q.Colors != nil && !q.drafted() {
		runs = q.Colors.runs(len(some.tops))
	}
	m, parts, err := steppedSolidParts(grid, tier, Base{Radius: R, Segments: circleSegments(R, q.Grid)}, s.Levels.Rest, some.tops, lim, runs)
	if err != nil {
		return nil, fillRefusal(err, q.Grid)
	}
	s.parts, s.terraced = parts, true
	c := some.onFaces(m, false)
	c.Levels, c.Empty, c.Roles = n, empty, []ClimbRole{}
	for i := range c.Landings {
		c.Landings[i].From, c.Landings[i].To = asked[i], asked[i]
	}
	s.ClimbReport, s.Top = c, some.tops[len(some.tops)-1]
	return m, nil
}

func (s *PlanarSolid) visitChecks(q PlanarSolidRequest) []CheckItem {
	d, p, r := q.Visits, q.Profile, s.VisitReport
	out := []CheckItem{
		floorCheck(q.Design, p),
		{ID: "relief", Label: "Relief height", Required: true, Status: pass(d.High >= p.ZDetail), Evidence: Exact,
			Value: d.High, Limit: p.ZDetail, Hint: "Raise it to at least the finest height step."},
		{ID: "ridge", Label: "Narrowest ridge", Required: true, Status: pass(ridgeShare*d.Blur >= p.XYDetail), Evidence: Conservative,
			Value: ridgeShare * d.Blur, Limit: p.XYDetail, Detail: "a lone thread of visits, as wide as it is at half its density",
			Hint: "Widen the blur."},
		layerNote("layers-low", "Lower top in layers", s.Levels.Rest, p),
		layerNote("layers-high", "Upper top in layers", s.Top, p),
	}
	out = append(out, meshChecks(s.Mesh, "")...)
	out = append(out, CheckItem{ID: "resolution", Label: "Grid fine enough for the blur", Required: true, Evidence: Exact,
		Status: pass(q.Grid <= d.Blur/4*(1+1e-9)), Value: q.Grid, Limit: d.Blur / 4, Hint: "Widen the blur, or lower the grid step."})
	orbit := CheckItem{ID: "orbit", Label: "Orbit followed", Evidence: Exact, Status: StatusPass, Value: float64(r.Counted),
		Detail: fmt.Sprintf("%s visits counted, %s of them on the plaque", grouped(float64(r.Counted)), grouped(float64(r.On)))}
	if r.Escape > 0 {
		orbit.Status = StatusWarn
		orbit.Detail += fmt.Sprintf("; the orbit left the map's bounds at iterate %s, which ended the count", grouped(float64(r.Escape)))
	}
	out = append(out, orbit)
	if s.ClimbReport != nil {
		out = append(out, s.cutChecks(p, r.Removed, r.Filled, r.Changed)...)
	}
	return append(out, envelopeCheck(q, s.Top))
}

// cutChecks tell how a surface's terraces came out, and the specks they left out.
func (s *PlanarSolid) cutChecks(p Profile, removed, filled int, changed float64) []CheckItem {
	c := s.ClimbReport
	n := len(c.Landings)
	held := CheckItem{ID: "landings", Label: "Terraces", Evidence: Exact, Status: StatusPass, Value: float64(n), Limit: float64(c.Levels), Detail: "every one asked for stands"}
	if len(c.Empty) > 0 {
		held.Status, held.Detail = StatusWarn, fmt.Sprintf("%d asked for; nothing stands on %s", c.Levels, spread(c.Empty))
	}
	moved := 0.0
	for _, l := range c.Landings {
		moved = math.Max(moved, math.Abs(l.Asked[0]-l.Top))
	}
	tops := CheckItem{ID: "landing-heights", Label: "Terrace heights", Evidence: Exact, Status: StatusPass, Value: moved, Limit: p.LayerHeight / 2, Detail: "each as asked, on a whole layer"}
	if moved > 1e-6 {
		tops.Status, tops.Detail = StatusWarn, fmt.Sprintf("moved up to %.3g mm from the heights asked, to end on whole layers", moved)
	}
	specks := CheckItem{ID: "specks", Label: "Islands and pits too small to print", Evidence: Sampled, Status: StatusPass, Value: float64(removed + filled), Detail: "none"}
	if removed+filled > 0 {
		specks.Status = StatusWarn
		specks.Detail = fmt.Sprintf("%s and %s smaller than a spot %.2g mm across took the level around them, %.2g%% of the plaque",
			plural(removed, "island", "islands"), plural(filled, "pit", "pits"), p.XYDetail, 100*changed)
	}
	return []CheckItem{held, tops, specks}
}

// laps times a build's stages.
func laps() (lap func(name string), millis map[string]float64) {
	clock := time.Now()
	millis = map[string]float64{}
	return func(name string) {
		now := time.Now()
		millis[name] += float64(now.Sub(clock).Microseconds()) / 1000
		clock = now
	}, millis
}

// finish cuts the seat into a solid under a field of heights, checks the mesh and
// writes its packages. q is the request as resolved, and flat the floor it asked for;
// name titles a source without one, and what says how it stands.
func (s *PlanarSolid) finish(m *Mesh, q PlanarSolidRequest, flat float64, name, what string, lim Limits, lap func(string)) error {
	s.Solid = m
	if q.Mount != nil {
		k, err := seatSolid(m, q.Mount, lim, q.Profile, q.Diameter, flat, q.Design.Floor)
		if err != nil {
			return err
		}
		s.Keyhole = k
		lap("mount")
	}
	s.Stats.Vertices, s.Stats.Triangles = len(m.V)/3, len(m.T)/3
	s.Mesh = Check(m, lim)
	lap("check")
	asked := q
	asked.Design.Floor, asked.Colors = flat, nil
	var err error
	if s.Settings, err = json.Marshal(asked); err != nil {
		return err
	}
	var record []byte
	if s.sourceRecord != nil {
		if record, err = json.Marshal(s.sourceRecord); err != nil {
			return err
		}
	}
	if q.Source.Name != "" {
		name = q.Source.Name
	}
	s.title = fmt.Sprintf("%s, %s, %s mm", name, what, strconv.FormatFloat(q.Diameter, 'f', -1, 64))
	var pkg bytes.Buffer
	if err := Write3MF(&pkg, m, PackageInfo{Title: s.title, Settings: s.Settings, Source: record,
		Translate: [2]float64{q.Profile.Envelope[0] / 2, q.Profile.Envelope[1] / 2}}, lim); err != nil {
		return err
	}
	s.Package = pkg.Bytes()
	if s.Keyhole != nil && s.Keyhole.Bonded != nil {
		if s.Fitting, err = s.Keyhole.kitPackage(s.title, s.Settings, q.Profile.Envelope, lim); err != nil {
			return err
		}
	}
	if q.Colors != nil {
		asked.Colors = q.Colors
		if err := s.coloredClimb(asked, lim); err != nil {
			return err
		}
		s.parts = nil
	}
	lap("package")
	s.Stats.MeshBytes, s.Stats.PackageBytes = 8*len(m.V)+4*len(m.T), len(s.Package)
	s.Stats.PairTests = s.Mesh.PairTests
	return nil
}

// judge takes the checks, the seat's after them, and says whether every required one
// passes.
func (s *PlanarSolid) judge(q PlanarSolidRequest, checks []CheckItem) {
	s.Checks = checks
	if s.Keyhole != nil {
		s.Checks = append(s.Checks, mountChecks(s.Keyhole, q.Mount, q.Profile)...)
	}
	s.Validated = !slices.ContainsFunc(s.Checks, func(c CheckItem) bool { return c.Required && c.Status != StatusPass })
}
