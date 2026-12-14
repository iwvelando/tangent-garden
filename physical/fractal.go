package physical

// Finite fractal reliefs (#562, #563): adapters that turn an explicit
// finite recursive generation (engine/recursive, F4) or named level sets
// of a finite-iteration field (engine/escape, F2) into P3.1's polyline
// source, and build the relief with the planar relief's own pipeline.
// Neither claims the infinite fractal: a recursive generation is exact
// finite geometry, and a contour is a level set of the sampled field, never
// the set's boundary. Definitions: docs/mathematics.md, Finite fractal
// reliefs.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"tangentgarden/engine"
	escapetime "tangentgarden/engine/escape"
	"tangentgarden/engine/recursive"
)

// FractalVersion is the adapter's version, recorded in every package's
// source record (tg:source).
const FractalVersion = "fractal-relief/1"

// The fractal source kinds.
const (
	FractalRecursive = "recursive"
	FractalContour   = "contour"
)

// The contoured fields of an escape-time view.
const (
	// FieldSmooth is the smoothed escape ν: a level set ν = k is the
	// equipotential G = ln 2¹⁰ · 2⁻ᵏ of Green's function, as computed.
	FieldSmooth = "smooth"
	// FieldDistance is the distance estimate E, in plane units: a level
	// set E = δ is an estimate's level, within about a factor of 2 of the
	// set's δ-neighborhood boundary.
	FieldDistance = "distance"
)

// MaxFractalLevels bounds a contour source's named levels. Nothing fails
// past it but time: each level is one pass over every cell of a view of
// up to 4,096 × 4,096 samples, about 0.36 s in WebAssembly, so 128 levels
// took 47 s and 306 MiB, and 256 twice the time (#563). It bounds what an
// untrusted link can ask, past anything useful: a level needs a line and a
// gap, 1.24 mm at the finest wall and gap, and the largest plaque's 150 mm
// radius holds about 121 such rings.
const MaxFractalLevels = 128

// FractalLimits are the ceilings a fractal relief builds under (#563):
// the planar sources' (DefaultLimits), with strokes bounded by the source
// points alone and room for the evaluations of the deepest triangle
// generation admitted. Generation 12 has 1,594,323 strokes, past the
// planar sources' 200,000, and at 300 mm needed 1.09 billion evaluations;
// in WebAssembly it took 82 s and 1,968 MiB. Generation 13, the
// recursive engine's deepest, ran out of WebAssembly's 4 GiB, so
// MaxPlanarPoints refuses it first (fractalSource).
var FractalLimits = func() Limits {
	l := DefaultLimits
	l.Strokes = MaxPlanarPoints
	l.Evaluations = 2_000_000_000
	return l
}()

// FieldSource names a contoured field: the escape-time evaluator's plane,
// parameter c (dynamical plane only), view, cap and field, and the levels
// drawn. Every sample is computed to the cap; nothing is pending.
type FieldSource struct {
	Plane      escapetime.Plane `json:"plane"`
	C          engine.Vec       `json:"c"`
	View       escapetime.View  `json:"view"`
	Iterations int              `json:"iterations"`
	Field      string           `json:"field"`
	Levels     []float64        `json:"levels"`
}

// FractalSource is a relief's fractal source: a recursive generation or a
// contoured field.
type FractalSource struct {
	Kind      string             `json:"kind"`
	Name      string             `json:"name,omitempty"`
	Recursive *recursive.Request `json:"recursive,omitempty"`
	Contour   *FieldSource       `json:"contour,omitempty"`
}

// FractalSolidRequest is a fractal relief: the source, and the relief's
// settings as a planar relief takes them.
type FractalSolidRequest struct {
	Version   int           `json:"version"`
	Source    FractalSource `json:"source"`
	Disk      *PlanarDisk   `json:"disk,omitempty"`
	Diameter  float64       `json:"diameter"`
	Design    Design        `json:"design"`
	Rim       string        `json:"rim,omitempty"`
	Border    float64       `json:"border,omitempty"`
	Grid      float64       `json:"grid,omitempty"`
	Tolerance float64       `json:"tolerance,omitempty"`
	Profile   Profile       `json:"profile"`
	// Steps, when present, raises each contour level's line a whole number
	// of layers above the previous level's (#745); absent, every line has
	// one height.
	Steps *LevelSteps `json:"steps,omitempty"`
	// Colors, with Steps, saves the relief a second time with each band's
	// filament assigned, for Bambu Studio (#750). The core package and
	// its settings leave it out.
	Colors *StepColors `json:"colors,omitempty"`
	// Mount is a hidden seat in the back (#758), as a planar relief's; a
	// pre-colored relief's is cut into its floor's slab (#759).
	Mount *Mount `json:"mount,omitempty"`
}

// LevelSteps steps a raised field-contour relief by level: each level's
// line stands Layers layers above the level below it in the rise order.
// The levels rise toward the set (a larger ν, or a smaller distance
// estimate, stands higher), or away from it when Away is set. With
// Terraces (#747), the bands between the levels rise instead of the lines:
// the band past each level stands at that level's top.
type LevelSteps struct {
	Layers   int  `json:"layers"`
	Away     bool `json:"away,omitempty"`
	Terraces bool `json:"terraces,omitempty"`
}

// FieldSamples is a view's field at its pixel centers, row by row from the
// top: NaN where the sample carries no value (interior, undecided,
// precision, or escaped before smoothing finished).
type FieldSamples struct {
	View     escapetime.View `json:"view"`
	Values   []float64       `json:"-"`
	Classes  ClassCounts     `json:"classes"`
	Attempts int             `json:"attempts"`
	Setup    int             `json:"setup"`
}

// ClassCounts counts a view's samples by class; Unsmoothed counts escaped
// samples whose cap ended smoothing, which carry no field value either.
type ClassCounts struct {
	Escaped    int `json:"escaped"`
	Unsmoothed int `json:"unsmoothed"`
	Interior   int `json:"interior"`
	Undecided  int `json:"undecided"`
	Precision  int `json:"precision"`
}

// The ends of a contour piece.
const (
	// EndEdge: the piece leaves the view, where the field is not known.
	EndEdge = "edge"
	// EndUnresolved: the piece enters a cell with a corner that carries
	// no value; it is never continued or closed across it.
	EndUnresolved = "unresolved"
)

// ContourPiece is one connected piece of a level set, with the larger
// field on its left, in plane coordinates. An open piece names its ends.
type ContourPiece struct {
	Points [][2]float64 `json:"-"`
	Closed bool         `json:"closed"`
	Start  string       `json:"start,omitempty"`
	End    string       `json:"end,omitempty"`
	// Depth is how many closed loops, of any level, enclose a closed one.
	Depth int `json:"depth"`
}

// LevelContour is one named level's pieces and what the sampled field
// could not settle. Ambiguous counts saddle cells, whose four corners
// alternate about the level: the bilinear (asymptotic) decider joins or
// separates them, but four samples cannot settle a crossing there.
// Unresolved counts crossings that meet a cell with a corner carrying no
// value.
type LevelContour struct {
	Level      float64        `json:"level"`
	Pieces     []ContourPiece `json:"pieces"`
	Loops      int            `json:"loops"`
	Open       int            `json:"open"`
	EdgeEnds   int            `json:"edgeEnds"`
	Unresolved int            `json:"unresolved"`
	Ambiguous  int            `json:"ambiguous"`
	Points     int            `json:"points"`
	MaxDepth   int            `json:"maxDepth"`
}

// SampleField computes a field source's values at its view's pixel
// centers, with F2's evaluator to the cap.
func SampleField(src FieldSource) (*FieldSamples, error) {
	if err := validateFieldSource(src); err != nil {
		return nil, err
	}
	v := src.View
	c := src.C
	if src.Plane == escapetime.Parameter {
		c = engine.Vec{}
	}
	e := escapetime.NewEvaluator(src.Plane, c, src.Iterations)
	out := &FieldSamples{View: v, Values: make([]float64, v.Width*v.Height), Setup: e.Setup()}
	out.Attempts = e.Setup()
	for j := range v.Height {
		for i := range v.Width {
			x, y := v.Point(i, j)
			s := e.Sample(x, y, src.Iterations)
			out.Attempts += int(s.Attempts)
			value := math.NaN()
			switch s.Class {
			case escapetime.Escaped:
				value = s.Smooth
				if src.Field == FieldDistance {
					value = s.Distance
				}
				if math.IsNaN(value) {
					out.Classes.Unsmoothed++
				} else {
					out.Classes.Escaped++
				}
			case escapetime.Interior:
				out.Classes.Interior++
			case escapetime.Undecided:
				out.Classes.Undecided++
			default:
				out.Classes.Precision++
			}
			out.Values[j*v.Width+i] = value
		}
	}
	return out, nil
}

func validateFieldSource(src FieldSource) error {
	wrap := func(err error) error {
		var fe *engine.FieldError
		if errors.As(err, &fe) {
			return &FieldError{Field: "source.contour." + fe.Field, Message: fe.Message}
		}
		return err
	}
	// The view up to MaxContourSide a side; then the plane, c and the cap
	// as a step of one sample at the view's spacing would be.
	if err := src.View.ValidateContour(); err != nil {
		return wrap(err)
	}
	one := escapetime.View{Center: src.View.Center, Span: src.View.Spacing(), Width: 1, Height: 1}
	q := escapetime.Request{Plane: src.Plane, View: one, C: src.C, Iterations: src.Iterations, Level: 1, Allowance: 1}
	if err := q.Validate(); err != nil {
		return wrap(err)
	}
	if src.View.Width < 2 || src.View.Height < 2 {
		return &FieldError{Field: "source.contour.view.width", Message: "A contour needs a view at least 2 samples on each side."}
	}
	if src.Field != FieldSmooth && src.Field != FieldDistance {
		return &FieldError{Field: "source.contour.field", Message: "Choose the smoothed escape or the distance estimate."}
	}
	if len(src.Levels) == 0 || len(src.Levels) > MaxFractalLevels {
		return &FieldError{Field: "source.contour.levels", Message: fmt.Sprintf("Name 1 to %d levels.", MaxFractalLevels)}
	}
	for k, l := range src.Levels {
		if math.IsNaN(l) || math.IsInf(l, 0) {
			return &FieldError{Field: fmt.Sprintf("source.contour.levels.%d", k), Message: "Enter a finite level."}
		}
		if src.Field == FieldDistance && l <= 0 {
			return &FieldError{Field: fmt.Sprintf("source.contour.levels.%d", k), Message: "A distance level is above 0."}
		}
		for _, m := range src.Levels[:k] {
			if m == l {
				return &FieldError{Field: fmt.Sprintf("source.contour.levels.%d", k), Message: "Name each level once."}
			}
		}
	}
	return nil
}

// ContourLevel traces the level set {f = level} of sampled values by
// marching squares over the cells between pixel centers.
//
// Policies, declared: a node at the level counts as above it. A cell is
// contoured only when all four corners carry a value. A crossing is placed
// by linear interpolation along its cell edge. A saddle cell is decided by
// the bilinear interpolant's saddle value (above: the above corners join)
// and counted as ambiguous. A piece is never continued across a cell that
// is not contoured, nor closed along the view's edge: it stays open there,
// and its end says why.
func ContourLevel(f *FieldSamples, level float64) LevelContour {
	W, H := f.View.Width, f.View.Height
	val := f.Values
	nh := int32(H * (W - 1))
	hEdge := func(i, j int) int32 { return int32(j*(W-1) + i) }
	vEdge := func(i, j int) int32 { return nh + int32(j*W+i) }
	above := func(x float64) bool { return x >= level }
	next := map[int32]int32{}
	prev := map[int32]int32{}
	out := LevelContour{Level: level}
	unresolved := map[int32]bool{}
	for j := 0; j+1 < H; j++ {
		for i := 0; i+1 < W; i++ {
			a := [4]float64{val[j*W+i], val[j*W+i+1], val[(j+1)*W+i+1], val[(j+1)*W+i]}
			// Walk p0 → p1 → p2 → p3 (top-left, top-right, bottom-right,
			// bottom-left in the plane), clockwise in the plane.
			e := [4]int32{hEdge(i, j), vEdge(i+1, j), hEdge(i, j+1), vEdge(i, j)}
			nan := false
			for _, x := range a {
				nan = nan || math.IsNaN(x)
			}
			if nan {
				for k := range 4 {
					p, q := a[k], a[(k+1)%4]
					if !math.IsNaN(p) && !math.IsNaN(q) && above(p) != above(q) {
						unresolved[e[k]] = true
					}
				}
				continue
			}
			var enter, leave []int
			for k := range 4 {
				p, q := above(a[k]), above(a[(k+1)%4])
				switch {
				case !p && q:
					enter = append(enter, k)
				case p && !q:
					leave = append(leave, k)
				}
			}
			switch len(enter) {
			case 0:
			case 1:
				link(next, prev, e[enter[0]], e[leave[0]])
			default:
				out.Ambiguous++
				// Saddle value of the bilinear interpolant through the
				// corners, p0 and p2 being one diagonal.
				num := float64(a[0]*a[2]) - float64(a[1]*a[3])
				den := a[0] + a[2] - a[1] - a[3]
				joined := above(num / den)
				// Separated: each enter meets the next leave along the
				// walk; joined: the previous one.
				for _, k := range enter {
					target := -1
					for s := 1; s < 4; s++ {
						m := (k + s) % 4
						if joined {
							m = (k - s + 4) % 4
						}
						if contains(leave, m) {
							target = m
							break
						}
					}
					link(next, prev, e[k], e[target])
				}
			}
		}
	}
	boundary := func(id int32) bool {
		if id < nh {
			j := int(id) / (W - 1)
			return j == 0 || j == H-1
		}
		k := int(id - nh)
		i := k % W
		return i == 0 || i == W-1
	}
	point := func(id int32) [2]float64 {
		var i0, j0, i1, j1 int
		if id < nh {
			j0 = int(id) / (W - 1)
			i0 = int(id) % (W - 1)
			i1, j1 = i0+1, j0
		} else {
			k := int(id - nh)
			j0, i0 = k/W, k%W
			i1, j1 = i0, j0+1
		}
		p, q := val[j0*W+i0], val[j1*W+i1]
		t := (level - p) / (q - p)
		x0, y0 := f.View.Point(i0, j0)
		x1, y1 := f.View.Point(i1, j1)
		return [2]float64{x0 + t*(x1-x0), y0 + t*(y1-y0)}
	}
	end := func(id int32) string {
		if boundary(id) {
			return EndEdge
		}
		return EndUnresolved
	}
	starts := make([]int32, 0)
	for id := range next {
		if _, ok := prev[id]; !ok {
			starts = append(starts, id)
		}
	}
	sort.Slice(starts, func(a, b int) bool { return starts[a] < starts[b] })
	seen := map[int32]bool{}
	trace := func(start int32) ([]int32, bool) {
		ids := []int32{start}
		seen[start] = true
		id := start
		for {
			n, ok := next[id]
			if !ok {
				return ids, false
			}
			if n == start {
				return ids, true
			}
			ids = append(ids, n)
			seen[n] = true
			id = n
		}
	}
	add := func(ids []int32, closed bool) {
		pts := make([][2]float64, 0, len(ids))
		for _, id := range ids {
			p := point(id)
			if len(pts) > 0 && pts[len(pts)-1] == p {
				continue
			}
			pts = append(pts, p)
		}
		if closed && len(pts) > 1 && pts[0] == pts[len(pts)-1] {
			pts = pts[:len(pts)-1]
		}
		if closed && len(pts) < 3 || len(pts) < 2 {
			return
		}
		piece := ContourPiece{Points: pts, Closed: closed}
		if !closed {
			piece.Start, piece.End = end(ids[0]), end(ids[len(ids)-1])
			for _, e := range []string{piece.Start, piece.End} {
				if e == EndEdge {
					out.EdgeEnds++
				}
			}
			out.Open++
		} else {
			out.Loops++
		}
		out.Points += len(pts)
		out.Pieces = append(out.Pieces, piece)
	}
	for _, s := range starts {
		ids, _ := trace(s)
		add(ids, false)
	}
	rest := make([]int32, 0)
	for id := range next {
		if !seen[id] {
			rest = append(rest, id)
		}
	}
	sort.Slice(rest, func(a, b int) bool { return rest[a] < rest[b] })
	for _, s := range rest {
		if seen[s] {
			continue
		}
		ids, _ := trace(s)
		add(ids, true)
	}
	out.Unresolved = len(unresolved)
	return out
}

func link(next, prev map[int32]int32, a, b int32) {
	next[a] = b
	prev[b] = a
}

func contains(xs []int, x int) bool {
	for _, y := range xs {
		if y == x {
			return true
		}
	}
	return false
}

// nestLoops sets each closed piece's Depth: how many other closed pieces,
// of any level, enclose it. Contours of distinct levels of a continuous
// field never cross, nor do one level's pieces, so one vertex decides.
func nestLoops(levels []LevelContour) {
	type loop struct {
		pts            [][2]float64
		x0, y0, x1, y1 float64
		level, piece   int
	}
	var loops []loop
	for li := range levels {
		for pi, p := range levels[li].Pieces {
			if !p.Closed {
				continue
			}
			l := loop{pts: p.Points, x0: math.Inf(1), y0: math.Inf(1), x1: math.Inf(-1), y1: math.Inf(-1), level: li, piece: pi}
			for _, q := range p.Points {
				l.x0, l.x1 = math.Min(l.x0, q[0]), math.Max(l.x1, q[0])
				l.y0, l.y1 = math.Min(l.y0, q[1]), math.Max(l.y1, q[1])
			}
			loops = append(loops, l)
		}
	}
	for a := range loops {
		p := loops[a].pts[0]
		depth := 0
		for b := range loops {
			if a == b {
				continue
			}
			o := loops[b]
			if p[0] < o.x0 || p[0] > o.x1 || p[1] < o.y0 || p[1] > o.y1 {
				continue
			}
			if insidePolygon(o.pts, p) {
				depth++
			}
		}
		levels[loops[a].level].Pieces[loops[a].piece].Depth = depth
		levels[loops[a].level].MaxDepth = max(levels[loops[a].level].MaxDepth, depth)
	}
}

func insidePolygon(pts [][2]float64, p [2]float64) bool {
	in := false
	n := len(pts)
	for i, j := 0, n-1; i < n; j, i = i, i+1 {
		a, b := pts[i], pts[j]
		if (a[1] > p[1]) != (b[1] > p[1]) {
			x := a[0] + (p[1]-a[1])/(b[1]-a[1])*(b[0]-a[0])
			if p[0] < x {
				in = !in
			}
		}
	}
	return in
}

// RecursivePolylines is a recursive generation's last level as linework:
// each Sierpiński triangle's closed outline, IDs from its address, or the
// Koch generation's one closed boundary. Both are exact, in the seed's
// model units.
func RecursivePolylines(r *recursive.Result) []PlanarPolyline {
	first, last := r.Levels[r.Depth], r.Levels[r.Depth+1]
	if r.Family == recursive.Koch {
		pts := make([][2]float64, 0, last-first)
		for n := first; n < last; n++ {
			p := r.Points[4*n : 4*n+2]
			pts = append(pts, [2]float64{p[0], p[1]})
		}
		return []PlanarPolyline{{ID: "koch", Label: fmt.Sprintf("Koch generation %d boundary", r.Depth), Closed: true, Points: pts}}
	}
	out := make([]PlanarPolyline, 0, last-first)
	for n := first; n < last; n++ {
		p := r.Points[6*n : 6*n+6]
		addr := strconv.FormatInt(int64(n-first), 3)
		if r.Depth == 0 {
			addr = ""
		} else {
			addr = strings.Repeat("0", r.Depth-len(addr)) + addr
		}
		out = append(out, PlanarPolyline{ID: "t/" + addr, Closed: true, Points: [][2]float64{{p[0], p[1]}, {p[2], p[3]}, {p[4], p[5]}}})
	}
	return out
}

// FractalReport is what the adapter adds to a planar relief's report.
type FractalReport struct {
	Version   string           `json:"version"`
	Kind      string           `json:"kind"`
	Recursive *RecursiveReport `json:"recursive,omitempty"`
	Contour   *ContourReport   `json:"contour,omitempty"`
	Steps     *StepsReport     `json:"steps,omitempty"`
	// Terraces says, for a contour, whether its levels can fill as
	// terraces where the disk lies (#747).
	Terraces *TerraceReport `json:"terraces,omitempty"`
	// Colors are a pre-colored relief's filaments (#750).
	Colors *ColorsReport `json:"colors,omitempty"`
	Work   FractalWork   `json:"work"`
}

// StepsReport is a stepped relief's heights and color bands: the step in
// layers and millimeters, the layer the floor's top ends on (0 for
// openwork), and each level's, in the request's order. With terraces, a
// level's top is the top of the band past it.
type StepsReport struct {
	Layers   int         `json:"layers"`
	Step     float64     `json:"step"`
	Away     bool        `json:"away,omitempty"`
	Terraces bool        `json:"terraces,omitempty"`
	Floor    int         `json:"floor"`
	Levels   []LevelStep `json:"levels"`
}

// LevelStep is one level's place in a stepped relief: its rank in the rise
// order (0 lowest, the frame's height), its top in millimeters as
// designed, the layer that top ends on as a slicer prints it, and the
// first layer of its color band, just above the level below it (or the
// floor). Layers count from 1, the first layer.
type LevelStep struct {
	Level float64 `json:"level"`
	Rank  int     `json:"rank"`
	Top   float64 `json:"top"`
	Layer int     `json:"layer"`
	From  int     `json:"from"`
}

// RecursiveReport is a recursive source's provenance and counts.
type RecursiveReport struct {
	Version    string  `json:"version"`
	Family     string  `json:"family"`
	Depth      int     `json:"depth"`
	Ratio      float64 `json:"ratio,omitempty"`
	Primitives int     `json:"primitives"`
	Paths      int     `json:"paths"`
	Points     int     `json:"points"`
	// Hausdorff bounds the generation's distance from the limit set in
	// model units (the triangle), or from the next generation (Koch).
	Hausdorff float64 `json:"hausdorff"`
}

// ContourReport is a contour source's provenance and counts.
type ContourReport struct {
	Version    string           `json:"version"`
	Plane      escapetime.Plane `json:"plane"`
	C          *engine.Vec      `json:"c,omitempty"`
	View       escapetime.View  `json:"view"`
	Iterations int              `json:"iterations"`
	Field      string           `json:"field"`
	Spacing    float64          `json:"spacing"`
	Declared   float64          `json:"declared"`
	Classes    ClassCounts      `json:"classes"`
	Levels     []LevelContour   `json:"levels"`
}

// FractalWork is the source's work before the relief's own.
type FractalWork struct {
	Samples  int   `json:"samples"`
	Attempts int   `json:"attempts"`
	Points   int   `json:"points"`
	Millis   int64 `json:"millis"`
}

// FractalSolid is a planar relief built from a fractal source.
type FractalSolid struct {
	*PlanarSolid
	Fractal FractalReport `json:"fractal"`
	// Project is the pre-colored package, when the request asks for
	// filaments (#750).
	Project []byte `json:"-"`
}

// fractalSource turns a fractal source into polylines and its report.
func fractalSource(src FractalSource) ([]PlanarPolyline, FractalReport, *FieldSamples, error) {
	start := time.Now()
	rep := FractalReport{Version: FractalVersion, Kind: src.Kind}
	var lines []PlanarPolyline
	var samples *FieldSamples
	switch src.Kind {
	case FractalRecursive:
		if src.Recursive == nil {
			return nil, rep, nil, &FieldError{Field: "source.recursive", Message: "Choose a recursive figure."}
		}
		// A polyline's points, before the work: each triangle's three
		// corners, or the snowflake's 3·4ⁿ.
		if rq := src.Recursive; rq.Generation >= 0 && rq.Generation <= 13 {
			points := 3 * int(math.Pow(3, float64(rq.Generation)))
			if rq.Family == recursive.Koch {
				points = 3 * int(math.Pow(4, float64(rq.Generation)))
			}
			if points > MaxPlanarPoints {
				return nil, rep, nil, &FieldError{Field: "source.recursive.generation", Message: fmt.Sprintf(
					"Generation %d has %s corners, past the %s points a relief holds in the browser's memory: choose generation %d or lower.",
					rq.Generation, grouped(float64(points)), grouped(MaxPlanarPoints), rq.Generation-1)}
			}
		}
		r, err := recursive.Compute(*src.Recursive)
		if err != nil {
			var fe *engine.FieldError
			if errors.As(err, &fe) {
				return nil, rep, nil, &FieldError{Field: "source.recursive." + fe.Field, Message: fe.Message}
			}
			return nil, rep, nil, err
		}
		lines = RecursivePolylines(&r)
		rr := &RecursiveReport{Version: r.Version, Family: r.Family, Depth: r.Depth, Ratio: r.Ratio, Primitives: r.Primitives, Paths: len(lines)}
		if r.Family == recursive.Koch {
			rr.Hausdorff = math.Pow(3, -float64(r.Depth)) / 2
		} else {
			rr.Hausdorff = math.Sqrt(3) * math.Pow(r.Ratio, float64(r.Depth))
		}
		for _, l := range lines {
			rr.Points += len(l.Points)
		}
		rep.Recursive = rr
		rep.Work.Points = rr.Points
	case FractalContour:
		if src.Contour == nil {
			return nil, rep, nil, &FieldError{Field: "source.contour", Message: "Name a field and its levels."}
		}
		c := *src.Contour
		f, err := SampleField(c)
		if err != nil {
			return nil, rep, nil, err
		}
		samples = f
		d := c.View.Spacing()
		cr := &ContourReport{Version: escapetime.Version, Plane: c.Plane, View: c.View, Iterations: c.Iterations, Field: c.Field, Spacing: d, Declared: math.Sqrt2 * d, Classes: f.Classes}
		if c.Plane == escapetime.Dynamical {
			cc := c.C
			cr.C = &cc
		}
		for k, l := range c.Levels {
			lc := ContourLevel(f, l)
			if len(lc.Pieces) == 0 && lc.Unresolved == 0 {
				return nil, rep, nil, &FieldError{Field: fmt.Sprintf("source.contour.levels.%d", k), Message: fmt.Sprintf("Level %s does not cross the view's field.", strconv.FormatFloat(l, 'g', 6, 64))}
			}
			cr.Levels = append(cr.Levels, lc)
		}
		nestLoops(cr.Levels)
		for k, lc := range cr.Levels {
			for p, piece := range lc.Pieces {
				lines = append(lines, PlanarPolyline{ID: fmt.Sprintf("level/%d/%d", k, p), Label: fmt.Sprintf("%s = %s, piece %d", fieldSymbol(c.Field), strconv.FormatFloat(lc.Level, 'g', -1, 64), p+1), Closed: piece.Closed, Points: piece.Points, Error: cr.Declared})
				rep.Work.Points += len(piece.Points)
			}
		}
		if rep.Work.Points > MaxPlanarPoints {
			return nil, rep, nil, &FieldError{Field: "source.contour.levels", Message: fmt.Sprintf(
				"These levels trace %s points, past the %s a relief holds in the browser's memory: name fewer levels, or fewer samples across.",
				grouped(float64(rep.Work.Points)), grouped(MaxPlanarPoints))}
		}
		if len(lines) == 0 {
			return nil, rep, nil, &FieldError{Field: "source.contour.levels.0", Message: "These levels meet only samples without a value: raise the iterations or choose lower levels."}
		}
		rep.Contour = cr
		rep.Work.Samples = c.View.Width * c.View.Height
		rep.Work.Attempts = f.Attempts
	default:
		return nil, rep, nil, &FieldError{Field: "source.kind", Message: "Choose a recursive figure or a field contour."}
	}
	rep.Work.Millis = time.Since(start).Milliseconds()
	return lines, rep, samples, nil
}

func fieldSymbol(field string) string {
	if field == FieldDistance {
		return "E"
	}
	return "ν"
}

// fractalProvenance is the source record the package carries beside its
// settings (tg:source): the adapter's version and the source's own, what
// the source counted, and how it became linework. The settings hold the
// request itself.
func fractalProvenance(rep FractalReport) (json.RawMessage, error) {
	type contourLevel struct {
		Level      float64 `json:"level"`
		Loops      int     `json:"loops"`
		Open       int     `json:"open"`
		Unresolved int     `json:"unresolved"`
		Ambiguous  int     `json:"ambiguous"`
	}
	p := map[string]any{"adapter": FractalVersion}
	if rep.Recursive != nil {
		p["recursive"] = map[string]any{"version": rep.Recursive.Version, "primitives": rep.Recursive.Primitives}
		p["transform"] = "model units, seed circumradius 1"
		p["representation"] = "linework: each piece's boundary as a closed polyline, exact"
	}
	if rep.Contour != nil {
		var levels []contourLevel
		for _, l := range rep.Contour.Levels {
			levels = append(levels, contourLevel{l.Level, l.Loops, l.Open, l.Unresolved, l.Ambiguous})
		}
		p["contour"] = map[string]any{"version": rep.Contour.Version, "spacing": rep.Contour.Spacing, "declared": rep.Contour.Declared, "classes": rep.Contour.Classes, "levels": levels,
			"policy": "pixel-center samples; linear crossings; bilinear saddle decider; open at the view's edge and at cells without a value"}
		p["transform"] = "plane units"
		p["representation"] = "linework: a named level set of the sampled field, never the set's boundary"
	}
	if r := rep.Steps; r != nil {
		rise := "toward the set"
		if r.Away {
			rise = "away from the set"
		}
		steps := map[string]any{"layers": r.Layers, "step": r.Step, "rise": rise, "floor": r.Floor, "levels": r.Levels,
			"policy": "each level's line rises a whole number of layers above the level below it in the rise order; the frame stands at the lowest; layers count from 1, the first"}
		if r.Terraces {
			steps["fill"] = "terraces"
			steps["policy"] = "the band past each level is a flat terrace at that level's top, a whole number of layers above the level below it in the rise order; the band outside every level is the floor; a band is the sampled field's, bilinear within each cell; pieces cut by the disk close along its edge; the frame stands at the lowest level's top; layers count from 1, the first"
		}
		p["steps"] = steps
	}
	if c := rep.Colors; c != nil {
		p["colors"] = map[string]any{"filaments": c.Filaments, "floor": c.Floor, "frame": c.Frame, "levels": c.Levels,
			"policy": "each band's slab, from the top below it to its own, is a part in its band's filament, cycling over the bands in the rise order after the floor's own when it has one; a modifier over the frame gives it the floor's filament; filaments count from 1, the first"}
	}
	return json.Marshal(p)
}

// BuildFractalSolid builds a fractal source's relief through
// BuildPlanarSolid, and adds the source's own required check.
func BuildFractalSolid(q FractalSolidRequest, lim Limits) (*FractalSolid, error) {
	if q.Version != 0 && q.Version != SettingsVersion {
		return nil, &FieldError{"version", fmt.Sprintf("Relief settings version %d is not supported; this version of Tangent Garden reads version %d.", q.Version, SettingsVersion)}
	}
	if err := q.validateSteps(); err != nil {
		return nil, err
	}
	if err := q.validateColors(); err != nil {
		return nil, err
	}
	lines, rep, samples, err := fractalSource(q.Source)
	if err != nil {
		return nil, err
	}
	var tiers []int
	var heights []float64
	if q.Steps != nil {
		// The levels step up from the floor a seat grows to
		// (buildPlanarSolid), which the settings keep as asked.
		sq := q
		if b := q.Mount.backingOrZero(); b > sq.Design.Floor {
			sq.Design.Floor = b
		}
		rep.Steps, tiers, heights = levelSteps(sq, rep.Contour)
	}
	var terraces *terraceSource
	if rep.Contour != nil {
		fill := q.Steps != nil && q.Steps.Terraces
		away := q.Steps != nil && q.Steps.Away
		terraces = newTerraceSource(rep.Contour, samples, away, fill)
		if fill {
			// The bands rise rather than the lines.
			tiers = nil
		}
	}
	samples = nil
	prov, err := fractalProvenance(rep)
	if err != nil {
		return nil, err
	}
	name := q.Source.Name
	if name == "" {
		name = "Finite fractal relief"
	}
	pq := PlanarSolidRequest{
		Version: 1,
		// A field's level sets never meet: distinct levels, and one level's
		// pieces, stay separate however closely they crowd.
		Source:    PlanarSource{Kind: PlanarPolylineKind, Name: name, Polylines: lines, Disjoint: rep.Contour != nil},
		Disk:      q.Disk,
		Diameter:  q.Diameter,
		Design:    q.Design,
		Rim:       q.Rim,
		Border:    q.Border,
		Grid:      q.Grid,
		Tolerance: q.Tolerance,
		Profile:   q.Profile,
		Mount:     q.Mount,
	}
	var resolved FractalSolidRequest
	opt := planarOptions{
		// The package records this request, as Go resolved the relief's
		// settings, and the source's provenance: never the polylines, which
		// the request regenerates exactly. The core package leaves the
		// filaments out, so pre-coloring never changes it.
		record: func(r PlanarSolidRequest) ([]byte, []byte, error) {
			resolved = q
			resolved.Version = SettingsVersion
			resolved.Rim, resolved.Border, resolved.Grid, resolved.Tolerance = r.Rim, r.Border, r.Grid, r.Tolerance
			out := resolved
			out.Colors = nil
			settings, err := json.Marshal(out)
			return settings, prov, err
		},
		parts: q.Colors != nil,
	}
	if rep.Recursive != nil {
		// The seed's center, the origin of its model units.
		opt.center = new(complex128)
	}
	opt.tiers, opt.heights, opt.terrace = tiers, heights, terraces
	s, err := buildPlanarSolid(pq, lim, opt)
	if terraces != nil && terraces.report != (TerraceReport{}) {
		r := terraces.report
		rep.Terraces = &r
	}
	var le limitError
	if r := rep.Recursive; r != nil && errors.As(err, &le) && le.what == "number of incidence tests" {
		// Pieces closer than the incidence distance at this size: every
		// pair of them is a test, whatever the grid step.
		return nil, &FieldError{Field: "source.recursive.generation", Message: fmt.Sprintf(
			"Generation %d's pieces are too small at %s mm to tell which of them meet: choose a larger plaque or an earlier generation.",
			r.Depth, strconv.FormatFloat(q.Diameter, 'f', -1, 64))}
	}
	if err != nil {
		return nil, err
	}
	s.Checks = append(s.Checks, fractalCheck(rep))
	if rep.Steps != nil {
		s.Checks = append(s.Checks, stepsCheck(rep.Steps, q.Profile))
	}
	if d, ok := fractalDetail(rep, s.Scale, q.Design.Line); ok {
		s.Checks = append(s.Checks, d)
	}
	s.Validated = true
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			s.Validated = false
		}
	}
	out := &FractalSolid{PlanarSolid: s, Fractal: rep}
	if q.Colors != nil {
		if err := out.colored(resolved, lim); err != nil {
			return nil, err
		}
		s.parts = nil
	}
	return out, nil
}

// colored writes the pre-colored package (#750): the floor's slab, each
// band's in rank order, and the frame's modifier when the floor has a
// filament of its own, with the settings that rebuild it and the source
// record, the filaments added.
func (s *FractalSolid) colored(q FractalSolidRequest, lim Limits) error {
	rep, sp := &s.Fractal, s.parts
	// A disk can leave a level's lines out, and with them its band and
	// those above it: a part with no triangles is no solid, so the
	// package leaves it out.
	empty := func(t int) bool { return len(sp.slabs[t].T) == 0 }
	rep.Colors = colorsReport(rep.Steps, *q.Colors, s.framed, empty)
	var parts []coloredPart
	if sp.floor != nil {
		if s.Keyhole != nil && s.Keyhole.Bonded == nil {
			// The portable solid's seat, where it was placed, cut into the
			// floor's slab: the slabs above it stand on the grown floor.
			if _, err := cutKeyhole(sp.floor, placedMount(q.Mount, s.Keyhole), lim, seatAsk{}); err != nil {
				return err
			}
		}
		parts = append(parts, coloredPart{mesh: sp.floor, name: "Floor", filament: rep.Colors.Floor})
	}
	what := "Level"
	if rep.Steps.Terraces {
		what = "Terrace"
	}
	for t, m := range sp.slabs {
		if empty(t) {
			continue
		}
		parts = append(parts, coloredPart{mesh: m, name: what + " " + strconv.Itoa(t+1), filament: q.Colors.bandFilament(t)})
	}
	if q.Colors.Base && s.framed {
		// From a grid step inside the frame to one past the plaque's
		// edge, from the floor's top to the frame's, each passed by
		// frameClearance.
		lo, hi := s.Levels.Rest, rep.Steps.Levels[0].Top
		for _, l := range rep.Steps.Levels {
			if l.Rank == 0 {
				hi = l.Top
			}
		}
		parts = append(parts, coloredPart{mesh: annulus(s.Clip-s.Grid, s.Radius+s.Grid, lo-frameClearance, hi+frameClearance, frameSides), name: "Frame", filament: rep.Colors.Frame, modifier: true})
	}
	settings, err := json.Marshal(q)
	if err != nil {
		return err
	}
	prov, err := fractalProvenance(*rep)
	if err != nil {
		return err
	}
	var pkg bytes.Buffer
	if err := writeColored3MF(&pkg, parts, PackageInfo{Title: s.title, Settings: settings, Source: prov,
		Translate: [2]float64{q.Profile.Envelope[0] / 2, q.Profile.Envelope[1] / 2}}, lim); err != nil {
		return err
	}
	s.Project = pkg.Bytes()
	return nil
}

func fractalCheck(rep FractalReport) CheckItem {
	if rep.Recursive != nil {
		r := rep.Recursive
		return CheckItem{ID: "fractal", Label: "Finite generation", Required: true, Status: StatusPass, Evidence: Exact,
			Value: float64(r.Depth), Detail: fmt.Sprintf("%d pieces of generation %d, exact; not the limit set (within %.3g model units of it)", r.Primitives, r.Depth, r.Hausdorff)}
	}
	c := rep.Contour
	unresolved, ambiguous := 0, 0
	for _, l := range c.Levels {
		unresolved += l.Unresolved
		ambiguous += l.Ambiguous
	}
	item := CheckItem{ID: "fractal", Label: "Level set resolved", Required: true, Evidence: Sampled, Value: float64(unresolved + ambiguous),
		Detail: fmt.Sprintf("%d crossings meet a sample without a value, %d saddle cells; a level set of the sampled field, never the set's boundary", unresolved, ambiguous)}
	switch {
	case unresolved > 0:
		item.Status = StatusFail
		item.Hint = "Lower the level, or raise the iterations, so the contour stays where every sample escaped and was smoothed."
	case ambiguous > 0:
		item.Status = StatusUnresolved
		item.Hint = "Move the level away from a saddle, or refine the view, so no cell's four samples alternate about it."
	default:
		item.Status = StatusPass
	}
	return item
}

// MaxFractalRequestBytes bounds a fractal relief's settings, as a worker
// sends them or a package records them: untrusted input read before any
// work. A request is a few numbers, not its geometry: 128 levels and the
// profile's citations come to about 4 KiB.
const MaxFractalRequestBytes = 64 << 10

// ParseFractalSolidRequest reads a fractal relief's settings strictly: at
// most MaxFractalRequestBytes, one value, no unknown fields.
func ParseFractalSolidRequest(data []byte) (FractalSolidRequest, error) {
	var q FractalSolidRequest
	if len(data) > MaxFractalRequestBytes {
		return q, fmt.Errorf("the relief settings are too large: at most %s bytes", grouped(MaxFractalRequestBytes))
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

// fractalDetail notes a recursive generation whose finest feature, on the
// plaque, is narrower than the line that draws it: linework swallows such
// detail without any check failing, so the print shows a coarser
// generation than the one named. The feature is a Koch segment's length,
// or the inradius of a Sierpiński piece's inside, the hole its outline
// leaves.
func fractalDetail(rep FractalReport, scale, line float64) (CheckItem, bool) {
	r := rep.Recursive
	if r == nil {
		return CheckItem{}, false
	}
	var feature float64
	what := ""
	if r.Family == recursive.Koch {
		feature = math.Sqrt(3) * math.Pow(3, -float64(r.Depth)) * scale
		what = "segments"
	} else {
		feature = 2 * (math.Sqrt(3) * math.Pow(r.Ratio, float64(r.Depth)) / (2 * math.Sqrt(3))) * scale
		what = "pieces' inside diameters"
	}
	item := CheckItem{ID: "fractal-detail", Label: "Detail the lines can show", Evidence: Exact, Status: StatusPass, Value: feature, Limit: line,
		Detail: fmt.Sprintf("generation %d's %s are %.3g mm against %.3g mm lines", r.Depth, what, feature, line)}
	if feature < line {
		item.Status = StatusWarn
		item.Detail += "; detail finer than a line merges into it, so the print shows less than the generation named"
	}
	return item, true
}

// MaxStepRise is the most a level may rise above the one below it, the
// same bound as a relief's own height (PlanarSolidRequest.validate):
// nothing fails past it but an untrusted link asking for an absurd solid,
// and a plaque's levels are a few layers apart.
const MaxStepRise = 20

// validateSteps refuses stepping where it has no meaning, each refusal
// under its own field.
func (q FractalSolidRequest) validateSteps() error {
	st := q.Steps
	if st == nil {
		return nil
	}
	if q.Source.Kind != FractalContour {
		return &FieldError{Field: "steps", Message: "Only a field contour's levels step; a recursive generation has one height."}
	}
	if err := q.Profile.Validate(); err != nil {
		return err
	}
	if q.Design.Treatment == Recessed {
		return &FieldError{Field: "steps.layers", Message: "Only raised lines step by level: choose raised lines, or turn stepping off."}
	}
	if st.Layers < 1 {
		return &FieldError{Field: "steps.layers", Message: "Layers per level is a whole number, at least 1."}
	}
	if rise := float64(st.Layers) * q.Profile.LayerHeight; !(rise <= MaxStepRise) {
		return &FieldError{Field: "steps.layers", Message: fmt.Sprintf("A level rises at most %d mm: %d layers of %s mm or fewer.",
			MaxStepRise, int(math.Floor(MaxStepRise/q.Profile.LayerHeight+1e-9)), strconv.FormatFloat(q.Profile.LayerHeight, 'f', -1, 64))}
	}
	if q.Design.FaceDown {
		return &FieldError{Field: "steps.layers", Message: "A stepped relief prints face up, or its lower levels would hang above the bed: turn off Face down."}
	}
	return nil
}

// levelSteps ranks a contour's levels in the rise order and gives each
// source path its tier and each tier its top: the first, the plan's own
// height (the frame's), and each next a step higher. Toward the set is
// increasing ν, or decreasing distance; away reverses it.
func levelSteps(q FractalSolidRequest, c *ContourReport) (*StepsReport, []int, []float64) {
	st, p := q.Steps, q.Profile
	n := len(c.Levels)
	order := make([]int, n)
	for k := range order {
		order[k] = k
	}
	up := (c.Field == FieldSmooth) != st.Away
	sort.SliceStable(order, func(i, j int) bool {
		a, b := c.Levels[order[i]].Level, c.Levels[order[j]].Level
		if up {
			return a < b
		}
		return a > b
	})
	rank := make([]int, n)
	for r, k := range order {
		rank[k] = r
	}
	step := float64(st.Layers) * p.LayerHeight
	first := q.Design.Levels().Plan
	heights := make([]float64, n)
	for r := range heights {
		heights[r] = first + float64(r)*step
	}
	layer := func(h float64) int { return int(math.Max(1, math.Round(layers(h, p)))) }
	rep := &StepsReport{Layers: st.Layers, Step: step, Away: st.Away, Terraces: st.Terraces}
	if q.Design.Floor > 0 {
		rep.Floor = layer(q.Design.Floor)
	}
	l0 := layer(first)
	for k, l := range c.Levels {
		r := rank[k]
		ls := LevelStep{Level: l.Level, Rank: r, Top: heights[r], Layer: l0 + r*st.Layers, From: rep.Floor + 1}
		if r > 0 {
			ls.From = l0 + (r-1)*st.Layers + 1
		}
		rep.Levels = append(rep.Levels, ls)
	}
	var tiers []int
	for k, l := range c.Levels {
		for range l.Pieces {
			tiers = append(tiers, rank[k])
		}
	}
	return rep, tiers, heights
}

// stepsCheck compares the step with the printer's finest height step, and
// names the levels' tops in layers.
func stepsCheck(r *StepsReport, p Profile) CheckItem {
	lo, hi := r.Levels[0].Layer, r.Levels[0].Layer
	for _, l := range r.Levels {
		lo, hi = min(lo, l.Layer), max(hi, l.Layer)
	}
	rise := "toward the set"
	if r.Away {
		rise = "away from the set"
	}
	item := CheckItem{ID: "steps", Label: "Rise per level", Required: true, Evidence: Exact, Status: pass(r.Step >= p.ZDetail), Value: r.Step, Limit: p.ZDetail,
		Detail: fmt.Sprintf("%d levels rising %s mm (%d layers) each %s; tops on layers %d to %d", len(r.Levels),
			strconv.FormatFloat(r.Step, 'g', 4, 64), r.Layers, rise, lo, hi),
		Hint: "Raise the layers per level until a step is at least the printer's finest height step."}
	return item
}
