package physical

// A shrinking loop's history as a relief (#782, research): its outlines at
// chosen real times (engine/shorten, TraceTimes), all in the source's one
// fixed frame, each a stratum at its own height.
//
//   - Filled, each outline's whole inside stands at its height. The strata are
//     then the loop's history only where every outline lies strictly inside
//     the one before it: where one crosses another, whichever stands higher
//     covers the other's edge, and the solid shows an outline no time had. So
//     filling is refused unless the outlines are certified nested.
//     Each point takes the last outline that holds it. So later outlines rise
//     in steps when the first stands low, and sink into a bowl when it stands
//     high: the highest that holds a point would always be the first, and bury
//     the rest.
//   - As ridges, each outline is a raised line at its height, and where lines
//     cross the highest stands over its whole width (climb.go), as an
//     engraving's members in order do. Nothing need nest.
//
// Heights end on whole layers. They step evenly, or rise in proportion to the
// time elapsed, and so to the area lost, which falls at exactly 2π per unit
// of time.

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"

	"tangentgarden/engine"
	"tangentgarden/engine/shorten"
)

const (
	StrataFilled = "filled"
	StrataRidges = "ridges"
	StrataSteps  = "steps"
	StrataTime   = "time"
	// The schedules: Count times an even step of a round loop's radius apart,
	// to lastShare, from the seed; from the seed and then from the first time
	// whose outline lies inside it; or from when the loop only moves inward.
	FromSeed   = "seed"
	FromInside = "inside"
	FromInward = "inward"
)

// lastShare ends a schedule while the loop still has a fifth of its radius.
const lastShare = 0.96

// StrataRequest asks for a history relief.
//
//   - Source is the loop, frozen: engine/shorten's request, without times.
//   - Times are shares of the extinction time A₀/2π, ascending. Without them,
//     Schedule and Count choose them, and the settings record what was chosen.
//   - Order stands the first outline low (OrderUp) or high (OrderDown).
//   - Heights is StrataSteps or StrataTime. The design's relief is the lowest
//     stratum's rise, and High the highest's.
//   - Overlap fills outlines that do not nest, the higher covering the lower,
//     for the research's comparison only.
//   - Colors saves the relief a second time with filaments assigned (colors.go),
//     bands counting the outlines from the lowest: a probe, with even steps
//     alone for ridges.
type StrataRequest struct {
	Version  int                  `json:"version"`
	Name     string               `json:"name,omitempty"`
	Source   shorten.FrameRequest `json:"source"`
	Times    []float64            `json:"times,omitempty"`
	Schedule string               `json:"schedule,omitempty"`
	Count    int                  `json:"count,omitempty"`
	Form     string               `json:"form"`
	Order    string               `json:"order"`
	Heights  string               `json:"heights"`
	High     float64              `json:"high"`
	Diameter float64              `json:"diameter"`
	Design   Design               `json:"design"`
	Rim      string               `json:"rim,omitempty"`
	Grid     float64              `json:"grid,omitempty"`
	Profile  Profile              `json:"profile"`
	Overlap  bool                 `json:"overlap,omitempty"`
	Colors   *StepColors          `json:"colors,omitempty"`
}

// Stratum is one outline: its physical time in the source's units, its share
// of the extinction time, the same time in square millimeters at the printed
// scale, the area it encloses and its equal-area radius in millimeters, the
// top it stands at and the layer that ends there, and, for a ridge, the share
// of its length that no higher one covers.
type Stratum struct {
	T      float64 `json:"t"`
	Share  float64 `json:"share"`
	Square float64 `json:"square"`
	Area   float64 `json:"area"`
	Radius float64 `json:"radius"`
	Top    float64 `json:"top"`
	Layer  int     `json:"layer"`
	Shown  float64 `json:"shown"`
	// Error is the outline's uncertainty in millimeters.
	Error float64 `json:"error"`
}

// StrataStep is an outline against the one before it, in millimeters.
type StrataStep struct {
	Relation string     `json:"relation"`
	Gap      float64    `json:"gap"`
	Need     float64    `json:"need"`
	At       [2]float64 `json:"at"`
	Beyond   float64    `json:"beyond"`
	Outside  float64    `json:"outside"`
}

// StrataReport is what the history is and whether it nests.
type StrataReport struct {
	Extinction float64      `json:"extinction"`
	End        float64      `json:"end"`
	Nested     bool         `json:"nested"`
	Reason     string       `json:"reason,omitempty"`
	Tread      float64      `json:"tread"`
	Strata     []Stratum    `json:"strata"`
	Steps      []StrataStep `json:"steps"`
}

// StrataSolid is a history relief.
type StrataSolid struct {
	*PlanarSolid
	Strata StrataReport `json:"strata"`
}

// strataSource is the outlines in source units, lowest stratum first.
type strataSource struct {
	outlines []shorten.Contour
	// Each stratum's stand among the heights, lowest 0.
	stand []int
}

// BuildStrata evolves the loop, decides whether its outlines nest, and builds
// the relief asked for.
func BuildStrata(q StrataRequest, lim Limits) (_ *StrataSolid, err error) {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	if q.Form != StrataFilled && q.Form != StrataRidges {
		return nil, bad("form", "Choose filled strata or ridges.")
	}
	if q.Order != OrderUp && q.Order != OrderDown {
		return nil, bad("order", "Choose which end stands low.")
	}
	if q.Design.Treatment != Raised || q.Design.Floor <= 0 || q.Design.FaceDown {
		return nil, bad("design", "A history stands raised on a floor.")
	}
	if !(q.High > q.Design.Relief) || q.High > maxClimbHigh {
		return nil, bad("high", "The high rise must be above the low rise.")
	}
	// A drawn outline's solver is first order in time, and takes half its usual
	// step here. The cleft leaf's outlines are then uncertain by 0.037 mm at
	// 200 mm, on its usual 1,037 nodes and on 2,048 alike. At a quarter of the
	// step the solver's own work cap stops that leaf at 0.12 of its history.
	var film *shorten.Tracer
	if l := q.Source.Loop; l != nil && len(l.Loop.Points) > 0 && l.Tau == 0 {
		finer := q.Source
		loop := *l
		loop.Tau = 0.00125
		finer.Loop = &loop
		// A loop that work stops at that step may still be followed at its own.
		if x, err := shorten.NewTracer(finer); err == nil {
			if to, _ := x.Followed(); to >= lastShare {
				q.Source, film = finer, x
			}
		}
	}
	if film == nil {
		if film, err = shorten.NewTracer(q.Source); err != nil {
			return nil, sourceField(err)
		}
	}
	if len(q.Times) == 0 {
		if q.Times, err = q.schedule(film); err != nil {
			return nil, sourceField(err)
		}
		q.Schedule, q.Count = "", 0
	}
	if len(q.Times) < 2 {
		return nil, bad("times", "Choose at least two times.")
	}
	tr, err := film.Trace(q.Times)
	if err != nil {
		return nil, sourceField(err)
	}
	c, scale, rho, rim, err := q.frame(tr.Outlines[0])
	if err != nil {
		return nil, err
	}
	disk := &PlanarDisk{X: real(c), Y: imag(c), Radius: rho / scale}

	// The heights, on whole layers: ascending with the stratum's place.
	n := len(tr.Outlines)
	p := q.Profile
	floorLayer := int(math.Round(layers(q.Design.Floor, p)))
	place := make([]float64, n)
	first, last := q.Times[0], q.Times[n-1]
	for k := range place {
		place[k] = float64(k) / float64(n-1)
		if q.Heights == StrataTime {
			place[k] = (q.Times[k] - first) / (last - first)
		}
		if q.Order == OrderDown {
			place[k] = 1 - place[k]
		}
	}
	tops, layer := make([]float64, n), make([]int, n)
	up := make([]int, n)
	for k := range up {
		up[k] = k
	}
	sort.Slice(up, func(i, j int) bool { return place[up[i]] < place[up[j]] })
	before := floorLayer
	stand := make([]int, n)
	for i, k := range up {
		z := sliced(q.Design.Floor, p) + q.Design.Relief + place[k]*(q.High-q.Design.Relief)
		l := max(before+1, int(math.Round(layers(z, p))))
		if q.Heights == StrataTime && i > 0 && int(math.Round(layers(z, p))) <= before {
			return nil, bad("heights", fmt.Sprintf("Times %d and %d share a layer when height follows time. Raise the high rise, or step the heights evenly.", up[i-1]+1, k+1))
		}
		layer[k], before, stand[k] = l, l, i
		tops[k] = math.Round((p.FirstLayer+float64(l-1)*p.LayerHeight)*1e9) / 1e9
	}

	rep := StrataReport{Extinction: tr.Extinction, End: tr.End, Nested: tr.Nested}
	rep.Tread = q.tread()
	for k, o := range tr.Outlines {
		rep.Strata = append(rep.Strata, Stratum{T: o.T, Share: q.Times[k], Square: o.T * scale * scale, Area: o.Area * scale * scale,
			Radius: math.Sqrt(o.Area/math.Pi) * scale, Top: tops[k], Layer: layer[k], Error: tr.Errors[k] * scale, Shown: 1})
	}
	for k, s := range tr.Steps {
		at := (complex(s.At[0], s.At[1]) - c) * complex(scale, 0)
		rep.Steps = append(rep.Steps, StrataStep{Relation: s.Relation, Gap: s.Gap * scale, Need: (tr.Errors[k] + tr.Errors[k+1]) * scale,
			At: [2]float64{real(at), imag(at)}, Beyond: s.Beyond * scale, Outside: s.Outside})
	}
	refuse := ""
	at := 0
	for k, s := range rep.Steps {
		switch {
		case s.Relation == shorten.NestCross || s.Relation == shorten.NestOutside:
			refuse = fmt.Sprintf("Outlines %d and %d cross: %.0f%% of the later one lies outside the earlier, by up to %.2f mm.", k+1, k+2, 100*s.Outside, s.Beyond)
		case s.Relation == shorten.NestClose:
			refuse = fmt.Sprintf("Outlines %d and %d come within %.3f mm, no more than their uncertainty, %.3f mm.", k+1, k+2, s.Gap, s.Need)
		case s.Gap < rep.Tread:
			refuse = fmt.Sprintf("Outlines %d and %d leave a tread only %.2f mm wide, under the %.2f mm this plaque can show.", k+1, k+2, s.Gap, rep.Tread)
		}
		if refuse != "" {
			at = k + 1
			break
		}
	}
	rep.Reason = refuse
	if q.Form == StrataFilled && refuse != "" && !q.Overlap {
		return nil, bad("times."+fmt.Sprint(at), refuse)
	}

	lines := make([]PlanarPolyline, n)
	for k, o := range tr.Outlines {
		pts := make([][2]float64, len(o.X))
		for i := range pts {
			pts[i] = [2]float64{o.X[i], o.Y[i]}
		}
		lines[k] = PlanarPolyline{ID: fmt.Sprintf("time/%d", k), Label: fmt.Sprintf("t = %.4g T", q.Times[k]), Closed: true, Points: pts, Error: tr.Errors[k]}
	}
	design := q.Design
	low, high := tops[up[0]], tops[up[n-1]]
	rest := sliced(design.Floor, p)
	design.Floor, design.Relief = rest, low-rest
	pq := PlanarSolidRequest{Version: 1, Source: PlanarSource{Kind: PlanarPolylineKind, Name: q.Name, Polylines: lines},
		Disk: disk, Diameter: q.Diameter, Design: design, Rim: rim, Grid: q.Grid, Profile: p}
	settings, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	record, err := json.Marshal(map[string]any{"adapter": "strata/0 (research)", "extinction": tr.Extinction, "strata": rep.Strata, "nested": rep.Nested})
	if err != nil {
		return nil, err
	}
	opt := planarOptions{record: func(PlanarSolidRequest) ([]byte, []byte, error) { return settings, record, nil }}
	if q.Form == StrataFilled {
		opt.strata = &strataSource{outlines: tr.Outlines, stand: stand}
		opt.heights = make([]float64, n)
		for k := range tops {
			opt.heights[stand[k]] = tops[k]
		}
	} else {
		for k := range lines {
			at := (tops[k] - low) / (high - low)
			lines[k].Climb = &[2]float64{at, at}
		}
		pq.Climb = &Climb{High: high - rest}
		if q.Colors != nil {
			pq.Climb.Levels, pq.Colors = n, q.Colors
			for k := range lines {
				at := float64(stand[k]) / float64(n-1)
				lines[k].Climb = &[2]float64{at, at}
			}
		}
	}
	if q.Colors != nil && q.Form == StrataFilled {
		opt.parts = q.Colors.runs(n)
	}
	solid, err := buildPlanarSolid(pq, lim, opt)
	if err != nil {
		return nil, err
	}
	out := &StrataSolid{PlanarSolid: solid, Strata: rep}
	if q.Colors != nil && q.Form == StrataFilled {
		levels := make([]colorLevel, n)
		before := floorLayer
		for i, k := range up {
			levels[i] = colorLevel{before + 1, layer[k], tops[k]}
			before = layer[k]
		}
		solid.Colors = q.Colors.report(colorLevel{1, floorLayer, rest}, levels, solid.framed, p)
		if solid.Project, err = solid.colored(solid.parts, *q.Colors, solid.Colors, low, "Time", nil, p, settings, record, lim); err != nil {
			return nil, err
		}
	}
	if q.Form == StrataFilled {
		out.edgesShown(tr.Outlines)
		out.filledChecks()
	} else {
		out.ridgesShown(tr.Outlines, stand, c, scale, q.Design.Line/2)
	}
	return out, nil
}

func sourceField(err error) error {
	var fe *engine.FieldError
	if !errors.As(err, &fe) {
		return err
	}
	if strings.HasPrefix(fe.Field, "times") {
		return &FieldError{fe.Field, fe.Message}
	}
	return &FieldError{"source." + fe.Field, fe.Message}
}

// tread is the least a terrace may show, in millimeters: what a printer can,
// and two steps of the grid, under which neighboring risers share a corner.
func (q *StrataRequest) tread() float64 {
	h := q.Grid
	if h == 0 {
		h = 0.2
	}
	return math.Max(2*h, q.Profile.XYDetail)
}

// frame is the one frame every time is drawn in: the seed's smallest disk, its
// scale, and the plaque's clip. The flow keeps every later outline inside the
// seed's convex hull, and so inside that disk.
func (q *StrataRequest) frame(seed shorten.Contour) (c complex128, scale, rho float64, rim string, err error) {
	z := make([]complex128, len(seed.X))
	for i := range z {
		z[i] = complex(seed.X[i], seed.Y[i])
	}
	if rim = q.Rim; rim == "" {
		rim = RimFrame
	}
	rho, margin := q.Diameter/2-math.Max(q.Profile.Wall, q.Design.Line), q.Design.Line/2+1
	if rim == RimFrame {
		rho = q.Diameter/2 - q.Design.Line
		margin += q.Design.CellNeed(q.Profile)
	}
	c, r := smallestDisk([][]complex128{z})
	if scale = (rho - margin) / r; !(scale > 0) {
		return 0, 0, 0, "", &FieldError{"diameter", "The plaque leaves no room for the loop."}
	}
	return c, scale, rho, rim, nil
}

// schedule chooses the times.
func (q *StrataRequest) schedule(film *shorten.Tracer) ([]float64, error) {
	if q.Count < 2 || q.Count > 24 {
		return nil, &FieldError{"count", "Choose 2 to 24 outlines."}
	}
	even := func(a, b float64, n int) []float64 {
		out := make([]float64, n)
		for i := range out {
			r := math.Sqrt(1-a) + (math.Sqrt(1-b)-math.Sqrt(1-a))*float64(i)/math.Max(1, float64(n-1))
			out[i] = 1 - r*r
		}
		out[0] = a
		return out
	}
	if q.Schedule == FromSeed {
		return even(0, lastShare, q.Count), nil
	}
	seed, err := film.Trace([]float64{0})
	if err != nil {
		return nil, err
	}
	_, scale, _, _, err := q.frame(seed.Outlines[0])
	if err != nil {
		return nil, err
	}
	m, err := film.Milestones(0, 1.05*q.tread()/scale)
	if err != nil {
		return nil, err
	}
	cut := func(what string) error {
		return &FieldError{"schedule", fmt.Sprintf("This loop could be followed only to %.2g of its extinction time (%s), and by then %s.", m.End, m.Stop, what)}
	}
	switch q.Schedule {
	case FromInward:
		if m.Inward == 0 && !m.Whole && !film.StartsInward() {
			return nil, cut("some of it still moves outward")
		}
		return even(m.Inward, lastShare, q.Count), nil
	case FromInside:
		if m.After == 0 && !m.Whole {
			return nil, cut("no outline lay inside the first")
		}
		if m.After == 0 {
			return nil, &FieldError{"schedule", "No later outline of this loop ever lies inside the first."}
		}
		if m.After > lastShare-0.02 {
			return nil, &FieldError{"schedule", fmt.Sprintf("This loop first lies inside its seed at %.2f of its extinction time, too late to stack.", m.After)}
		}
		return append([]float64{0}, even(m.After, lastShare, q.Count-1)...), nil
	}
	return nil, &FieldError{"schedule", "Choose where the times start."}
}

// edgesShown is the share of each outline that is an edge of the filled solid:
// what no later one holds.
func (s *StrataSolid) edgesShown(o []shorten.Contour) {
	for k := range o {
		length, shown := 0.0, 0.0
		for i := range o[k].X {
			j := (i + 1) % len(o[k].X)
			x, y := (o[k].X[i]+o[k].X[j])/2, (o[k].Y[i]+o[k].Y[j])/2
			l := math.Hypot(o[k].X[j]-o[k].X[i], o[k].Y[j]-o[k].Y[i])
			length += l
			if !slices.ContainsFunc(o[k+1:], func(c shorten.Contour) bool { return shorten.Inside(c, x, y) }) {
				shown += l
			}
		}
		s.Strata.Strata[k].Shown = shown / length
	}
}

// filledChecks replaces the line's width, which says nothing of a filled
// outline, with what is not measured: a tread is only one of the widths a
// filled history must print.
func (s *StrataSolid) filledChecks() {
	s.Checks = slices.DeleteFunc(s.Checks, func(c CheckItem) bool { return c.ID == "line" })
	s.Checks = append(s.Checks, CheckItem{ID: "outline-widths", Label: "The outlines' own narrow parts", Status: StatusUnresolved, Evidence: Measured,
		Detail: "treads are measured; an outline's own thinnest part and narrowest channel are not"})
}

// ridgesShown is the share of each centerline that no higher ridge covers.
func (s *StrataSolid) ridgesShown(o []shorten.Contour, stand []int, c complex128, scale, half float64) {
	near := make([]func(x, y float64) float64, len(o))
	for k := range o {
		near[k] = shorten.DistanceTo(o[k])
	}
	for k := range o {
		length, shown := 0.0, 0.0
		for i := range o[k].X {
			j := (i + 1) % len(o[k].X)
			x, y := (o[k].X[i]+o[k].X[j])/2, (o[k].Y[i]+o[k].Y[j])/2
			l := math.Hypot(o[k].X[j]-o[k].X[i], o[k].Y[j]-o[k].Y[i])
			length += l
			covered := false
			for m := range o {
				covered = covered || stand[m] > stand[k] && near[m](x, y)*scale <= half
			}
			if !covered {
				shown += l
			}
		}
		s.Strata.Strata[k].Shown = shown / length
	}
}

// grid is the filled plan: the frame's own field, with each node inside the
// clip taking the last outline that holds it. Outlines meet the
// grid's lines at their own polygons' crossings.
func (t *strataSource) grid(p Plan, h, cap float64, lim Limits, c0 complex128, scale float64) (*Grid, []int16, error) {
	p.Strokes = nil
	g, err := Sample(p, h, cap, lim)
	if err != nil {
		return nil, nil, err
	}
	nx, ny := g.NX, g.NY
	// cuts[a][k][l] are where line l of axis a crosses outline k.
	n := len(t.outlines)
	o := g.At(0, 0)
	var cuts [2][][][]float64
	for a, lines := range [2]int{ny, nx} {
		cuts[a] = make([][][]float64, n)
		for k, c := range t.outlines {
			cuts[a][k] = make([][]float64, lines)
			at := func(i int) (u, v float64) { // along the line, across it
				z := (complex(c.X[i], c.Y[i]) - c0) * complex(scale, 0)
				if a == 0 {
					return (real(z) - real(o)) / g.H, (imag(z) - imag(o)) / g.H
				}
				return (imag(z) - imag(o)) / g.H, (real(z) - real(o)) / g.H
			}
			for i := range c.X {
				u0, v0 := at(i)
				u1, v1 := at((i + 1) % len(c.X))
				for l := int(math.Ceil(math.Min(v0, v1))); float64(l) < math.Max(v0, v1); l++ {
					if l >= 0 && l < lines {
						cuts[a][k][l] = append(cuts[a][k][l], u0+(u1-u0)*(float64(l)-v0)/(v1-v0))
					}
				}
			}
			for l := range cuts[a][k] {
				sort.Float64s(cuts[a][k][l])
			}
		}
	}
	band := make([]int16, nx*ny) // the last outline that holds a node, from 1; 0 the floor
	for j := range ny {
		for k := range n {
			row := cuts[0][k][j]
			for m := 0; m+1 < len(row); m += 2 {
				for i := max(0, int(math.Ceil(row[m]))); i < nx && float64(i) < row[m+1]; i++ {
					band[j*nx+i] = max(band[j*nx+i], int16(k+1))
				}
			}
		}
	}
	tier := make([]int16, nx*ny)
	for k, b := range band {
		r := math.Hypot(real(g.At(k%nx, k/nx)), imag(g.At(k%nx, k/nx)))
		if r >= p.Clip || b == 0 {
			continue
		}
		v := r - p.Clip
		if math.Abs(v) < snap*h {
			v = -snap * h
		}
		g.F[k], tier[k] = v, int16(t.stand[b-1])
	}
	var failed bool
	g.terrace = &terraceEdges{
		cross: func(k, l int) (float64, bool) {
			inside := func(k int) bool {
				z := g.At(k%nx, k/nx)
				return math.Hypot(real(z), imag(z)) < p.Clip
			}
			if !inside(k) || !inside(l) || band[k] == band[l] {
				return 0, false
			}
			lo, hi := min(band[k], band[l]), max(band[k], band[l])
			// The outermost place past which every outline after lo is left,
			// or, where several are, that of the middle one.
			target := lo + (hi-lo+1)/2
			a, line, from := 0, k/nx, k%nx
			if l == k+nx || k == l+nx {
				a, line, from = 1, k%nx, k/nx
			}
			to := l % nx
			if a == 1 {
				to = l / nx
			}
			best, found := 0.0, false
			for b := target; b <= int16(n); b++ {
				for _, u := range cuts[a][b-1][line] {
					w := (u - float64(from)) / float64(to-from)
					if w < 0 || w > 1 {
						continue
					}
					// The farthest from the higher end.
					if !found || band[k] > band[l] && w > best || band[k] < band[l] && w < best {
						best, found = w, true
					}
				}
			}
			if !found {
				return 0.5, true
			}
			return math.Min(math.Max(best, snap), 1-snap), true
		},
		inside: func(x complex128, tr int16) bool {
			r := math.Hypot(real(x), imag(x))
			if r < p.Clip {
				z := c0 + x/complex(scale, 0)
				for k := n - 1; k >= 0; k-- {
					if shorten.Inside(t.outlines[k], real(z), imag(z)) {
						return t.stand[k] >= int(tr)
					}
				}
				return false
			}
			return tr == 0 && p.Frame > 0 && math.Abs(r-(p.Clip+p.Frame/2)) < p.Frame/2 && r < p.Outer
		},
		failed: &failed,
	}
	return g, tier, nil
}
