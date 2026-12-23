package physical

// Line-density reliefs (#773, #774): how much line stands near a point of the
// plaque, as a height.
//
// The source is a set of segments ℓ_i with weights w_i, and its measure
// Σ w_i·(length along ℓ_i). Blurred by a radial kernel of radius h mm,
//
//	ρ(x) = Σ_i w_i ∫_{ℓ_i} K_h(x − y) ds(y),  K_h(r) = 3/(πh²)·(1 − r²/h²)² for r < h,
//
// is length per area, 1/mm: parallel lines p mm apart read 1/p, so its unit
// is lines per millimeter. K_h integrates to 1, so ∫ρ dA is the weighted
// length. Along a line at distance d the kernel is a polynomial, so each
// segment's integral is exact: cutting a segment in two changes nothing, and
// a point more than h from every line reads exactly 0.
//
// A weight says what a line is. A line of a finite set counts 1. A line
// sampled from a continuous family counts for the stretch of the family it
// stands for (familyWeights), so that more samples, uneven ones and a closed
// curve's repeated first line change nothing but the error.
//
// Lines are never cut at the disk first: the field is the drawing's, and the
// disk shows part of it. Nothing here counts how often an orbit visits a
// point, which is another density.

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

// What lines are, and how density becomes height.
const (
	CountFamily = "family"
	CountLines  = "lines"

	TransferLinear = "linear"
	TransferLog    = "log"
)

const (
	// logGain is the logarithmic transfer's: it maps a tenth of full density
	// to the share log(1 + 9.9)/log(100) of full height, a half.
	logGain = 99
	// maxStray is the most that the lines beside a family's breaks may move the
	// surface by, as a share of its rise: 0.06 mm of 6, under a third of a
	// 0.2 mm layer.
	maxStray = 0.01
	// maxBreaks is the most of a family's steps that may be breaks: past it the
	// family is only too coarse, however little filling it would change.
	maxBreaks = 0.1
	// crowdShare is the share of the drawing's length that automatic full
	// density lies below. The greatest density will not do: where lines pass
	// through one point it grows without bound as the blur narrows, and
	// everything else sinks. A tenth of the length is enough for a caustic's
	// ridge and too little for a cusp, a hub or a crossing.
	crowdShare = 0.1
	// maxFamilyLines is one line at each of the most samples a study may
	// have (engine.Request.Dense).
	maxFamilyLines = 32768
	// densityBorder is the plain margin left around the drawing's disk, in
	// millimeters, when a request leaves it out: fixed, so that a wider blur
	// never moves the drawing.
	densityBorder = 3
	// densitySections is the directions the report's sections run in, a
	// degree apart, and densityAcross the points along each.
	densitySections = 180
	densityAcross   = 257
)

// The settings' ranges (docs/mathematics.md, Line-density reliefs).
const (
	minBlur = 0.2
	maxBlur = 300
	maxFull = 10_000
)

// Density asks for a line-density relief.
//
//   - Blur is the kernel's radius, in millimeters.
//   - High is the rise above the floor at full density, in millimeters.
//   - Full is the density that stands at High, as a multiple of the
//     drawing's even density (its length spread evenly over its own disk); a
//     greater one is clipped there. 0 takes the density that crowdShare of
//     the drawing's line length lies above (crowded).
//   - Count is family (the default) or lines.
//   - Transfer is linear (the default) or log.
//   - Draft leaves out the seat, the mesh check and the package, on a coarser
//     grid, for a drawing that follows a control.
type Density struct {
	Blur     float64 `json:"blur"`
	High     float64 `json:"high"`
	Full     float64 `json:"full,omitempty"`
	Count    string  `json:"count,omitempty"`
	Transfer string  `json:"transfer,omitempty"`
	Draft    bool    `json:"draft,omitempty"`
}

// DensityReport is what the field held. Densities are lines per millimeter.
type DensityReport struct {
	// Blur, High and Transfer are the request's, for drawing the sections.
	Blur     float64 `json:"blur"`
	High     float64 `json:"high"`
	Transfer string  `json:"transfer"`
	// Drawn is the study's lines and Lines those integrated. Pitch is the
	// widest step between neighbors of a family inside the disk, in
	// millimeters, and Resolved whether it is at most half the blur, but for
	// the lines beside a break. Stray bounds what those move the surface by,
	// as a share of its rise.
	Drawn    int     `json:"drawn"`
	Lines    int     `json:"lines"`
	Pitch    float64 `json:"pitch"`
	Resolved bool    `json:"resolved"`
	Stray    float64 `json:"stray"`
	// Even is the drawing's length over its own disk's area, Crowded the
	// density a tenth of its length lies above, Peak the greatest at a grid
	// node of the plaque and Full what stands at the high rise. Clipped is
	// the plaque's share above Full, Empty the share reading exactly 0.
	Even    float64 `json:"even"`
	Crowded float64 `json:"crowded"`
	Peak    float64 `json:"peak"`
	Full    float64 `json:"full"`
	Clipped float64 `json:"clipped"`
	Empty   float64 `json:"empty"`
	// Sections are the density along densitySections lines through the
	// plaque's center, a degree apart, each at densityAcross even steps from
	// one edge to the other. Envelope is the study's derived curve in
	// millimeters, x and y in turn, NaN across a gap. Both travel with the
	// mesh, not in the JSON.
	Sections []float32 `json:"-"`
	Envelope []float32 `json:"-"`
	// length is the weighted length of the lines inside the plaque, in
	// millimeters, and mass the field's integral over it.
	length, mass float64
}

// densityLine is a weighted segment in millimeters.
type densityLine struct {
	a, b complex128
	w    float64
	// slot is its place in a family, and branch which of a slot's lines it is:
	// a circle family draws two radii at each center.
	slot, branch int
}

// lineKernel is one segment ready to integrate: its start, direction and
// length.
type lineKernel struct {
	a, e complex128
	l    float64
}

func (l densityLine) kernel() lineKernel {
	e := l.b - l.a
	n := cmplx.Abs(e)
	if n > 0 {
		e /= complex(n, 0)
	}
	return lineKernel{l.a, e, n}
}

// at is ∫ K_h(x − y) ds along the segment, over the part of its line within h
// of x: with d the distance from x to the line and c² = h² − d², the integral
// of (c² − u²)² over it.
func (k lineKernel) at(x complex128, h float64) float64 {
	r := x - k.a
	d := cross(k.e, r)
	c2 := h*h - float64(d*d)
	if c2 <= 0 || k.l == 0 {
		return 0
	}
	c := math.Sqrt(c2)
	u := -dot(r, k.e)
	lo, hi := math.Max(u, -c), math.Min(u+k.l, c)
	if hi <= lo {
		return 0
	}
	h6 := h * h * h * h * h * h
	if lo == -c && hi == c {
		return 16 / (5 * math.Pi) * c2 * c2 * c / h6
	}
	f := func(u float64) float64 { return u * (c2*c2 + u*u*(-2*c2/3+u*u/5)) }
	return math.Max(0, 3/math.Pi*(f(hi)-f(lo))/h6)
}

// lineDensity is the kernel's integral along one segment.
func lineDensity(x, a, b complex128, h float64) float64 {
	return densityLine{a: a, b: b}.kernel().at(x, h)
}

// densityAt is the field at one point.
func densityAt(lines []densityLine, x complex128, h float64) float64 {
	s := 0.0
	for _, l := range lines {
		s += l.w * l.kernel().at(x, h)
	}
	return s
}

// densityGrid is the field at the nodes of a square grid centered on the
// plaque, row by row, computed out to a radius.
type densityGrid struct {
	n    int
	step float64
	rho  []float64
}

func (g *densityGrid) at(i, j int) complex128 {
	m := float64(g.n-1) / 2
	return complex((float64(i)-m)*g.step, (float64(j)-m)*g.step)
}

// between is the field at a point by its cell's corners.
func (g *densityGrid) between(x complex128) float64 {
	mid := float64(g.n-1) / 2
	u, v := real(x)/g.step+mid, imag(x)/g.step+mid
	i, j := max(0, min(g.n-2, int(u))), max(0, min(g.n-2, int(v)))
	u, v = u-float64(i), v-float64(j)
	k := j*g.n + i
	return (1-v)*((1-u)*g.rho[k]+u*g.rho[k+1]) + v*((1-u)*g.rho[k+g.n]+u*g.rho[k+g.n+1])
}

// sampleDensity evaluates the field, exactly, at every node within radius of
// a grid of n nodes a side. Each line visits only the nodes its kernel
// reaches, row by row.
func sampleDensity(lines []densityLine, h, step, radius float64, n int) *densityGrid {
	g := &densityGrid{n: n, step: step, rho: make([]float64, n*n)}
	mid := float64(n-1) / 2
	index := func(v float64) float64 { return v/step + mid }
	for _, l := range lines {
		k := l.kernel()
		if k.l == 0 {
			continue
		}
		y0, y1 := math.Min(imag(l.a), imag(l.b))-h, math.Max(imag(l.a), imag(l.b))+h
		x0, x1 := math.Min(real(l.a), real(l.b))-h, math.Max(real(l.a), real(l.b))+h
		slant := math.Abs(imag(k.e))
		for j := max(0, int(math.Ceil(index(y0)))); j <= min(n-1, int(math.Floor(index(y1)))); j++ {
			y := (float64(j) - mid) * step
			if math.Abs(y) > radius {
				continue
			}
			half := math.Sqrt(radius*radius - y*y)
			lo, hi := math.Max(x0, -half), math.Min(x1, half)
			if slant > 1e-9 {
				// The strip within reach of the line crosses the row here.
				at := real(l.a) + (y-imag(l.a))*real(k.e)/imag(k.e)
				lo, hi = math.Max(lo, at-h/slant), math.Min(hi, at+h/slant)
			}
			for i := max(0, int(math.Ceil(index(lo)))); i <= min(n-1, int(math.Floor(index(hi)))); i++ {
				g.rho[j*n+i] += l.w * k.at(complex((float64(i)-mid)*step, y), h)
			}
		}
	}
	return g
}

// familyWeights are the shares of a family that lines at its slots stand for:
// half the way to each neighboring slot, as the trapezoid rule has it, in
// units of the mean way between slots. So evenly spaced lines count 1 each, a
// closed curve's repeated line a half twice, and a slot without a line takes
// its share with it. steps[i] is the way from slot i to the next, NaN across
// a gap.
func familyWeights(steps []float64) []float64 {
	w := make([]float64, len(steps)+1)
	sum := 0.0
	for i, d := range steps {
		if d > 0 && !math.IsInf(d, 0) {
			w[i] += d / 2
			w[i+1] += d / 2
			sum += d
		}
	}
	for i := range w {
		if sum == 0 {
			w[i] = 1
		} else {
			w[i] *= float64(len(steps)) / sum
		}
	}
	return w
}

// inDisk is the part of a segment inside |x| ≤ r, and whether there is any.
func inDisk(a, b complex128, r float64) (complex128, complex128, bool) {
	e := b - a
	A, B, C := dot(e, e), dot(a, e), dot(a, a)-r*r
	disc := B*B - A*C
	if A == 0 || disc <= 0 {
		return 0, 0, false
	}
	s := math.Sqrt(disc)
	lo, hi := math.Max(0, (-B-s)/A), math.Min(1, (-B+s)/A)
	if hi <= lo {
		return 0, 0, false
	}
	return a + complex(lo, 0)*e, a + complex(hi, 0)*e, true
}

// neighborSteps is how far apart a weighted family's neighbors lie inside the disk:
// how far one line's ends there stand from the line at the slot before, and,
// where both end there, how far apart they end. Beside an inflection an
// evolute's normals grow fast while they nearly coincide; across one they leave
// the curve on opposite sides, and only their lines are compared.
//
// widest is the widest step and pitch the widest of those within limit. loose
// is what one more line midway across each wider step would change: that line,
// less its share of the two beside it. At a cusp or a corner a family breaks,
// and more lines never close the step; they only make those beside it lighter.
func neighborSteps(lines []densityLine, r, limit float64) (widest, pitch float64, loose []densityLine) {
	before := map[int]densityLine{}
	for _, q := range lines {
		p, ok := before[q.branch]
		before[q.branch] = q
		if !ok || q.slot != p.slot+1 {
			continue
		}
		a, b, ok := inDisk(q.a, q.b, r)
		if !ok {
			continue
		}
		k := p.kernel()
		step := math.Max(math.Abs(cross(k.e, a-p.a)), math.Abs(cross(k.e, b-p.a)))
		if cmplx.Abs(p.b) <= r && cmplx.Abs(q.b) <= r {
			step = math.Max(step, cmplx.Abs(q.b-p.b))
		}
		widest = math.Max(widest, step)
		if step <= limit {
			pitch = math.Max(pitch, step)
		} else {
			w := (p.w + q.w) / 2
			loose = append(loose, densityLine{a: (p.a + q.a) / 2, b: (p.b + q.b) / 2, w: w},
				densityLine{a: p.a, b: p.b, w: -w / 2}, densityLine{a: q.a, b: q.b, w: -w / 2})
		}
	}
	return widest, pitch, loose
}

// evenDensity is the lines' weighted length inside a disk of radius r about c,
// over its area.
func evenDensity(lines []densityLine, c complex128, r float64) float64 {
	total := 0.0
	for _, l := range lines {
		if a, b, ok := inDisk(l.a-c, l.b-c, r*(1+1e-9)); ok {
			total += l.w * cmplx.Abs(b-a)
		}
	}
	return total / (math.Pi * r * r)
}

// strayShare is the most, as a share of the rise, that filling the loose steps
// moves the surface by at any one place, over the least full density can be and up the
// transfer's steepest.
func (d *Density) strayShare(loose []densityLine, r, even float64) float64 {
	if len(loose) == 0 {
		return 0
	}
	full, slope := even, 1.0
	if d.Full > 0 {
		full = d.Full * even
	}
	if d.Transfer == TransferLog {
		slope = logGain / math.Log1p(logGain)
	}
	step := math.Max(d.Blur/3, r/100)
	most := 0.0
	for _, v := range sampleDensity(loose, d.Blur, step, r, 2*int(math.Ceil(r/step))+1).rho {
		most = math.Max(most, math.Abs(v))
	}
	return most / full * slope
}

// studyLines are a study's lines in its own units, each at its slot of the
// notebook's Lines, with the way from each slot to the next along the curve
// they start from. Lines that all start from one point have none, and take the
// way their far ends move. framing is the drawing's, and envelope its derived
// curve, NaN across a gap.
func studyLines(q engine.Request) (lines []densityLine, steps []float64, framing [][]complex128, envelope []complex128, err error) {
	q.Diagnostics, q.Probe, q.Topology, q.Adaptive, q.View = false, nil, false, false, nil
	q.Dense = true
	res, err := engine.Compute(q)
	if err != nil {
		return nil, nil, nil, nil, err
	}
	// A construction on a derived curve starts there.
	start := res.Base
	if res.Input != nil {
		start = res.Input
	}
	slotOf := map[int]int{}
	last, way, size := 0, 0.0, 0.0
	for k := range q.Lines {
		at := int(math.Round(float64(k) * float64(q.Samples-1) / float64(q.Lines-1)))
		slotOf[at] = k
		if k > 0 {
			d := 0.0
			for i := last + 1; i <= at && i < len(start); i++ {
				p, o := start[i], start[i-1]
				if p == nil || o == nil {
					d = math.NaN()
					break
				}
				d += math.Hypot(p.X-o.X, p.Y-o.Y)
			}
			steps = append(steps, d)
			if d > 0 {
				way += d
			}
		}
		last = at
	}
	index := map[string]int{}
	for k, r := range res.Rays {
		index[fmt.Sprintf("m0/lines/%d", k)] = r.SampleIndex
	}
	ends := make([]complex128, q.Lines)
	for i := range ends {
		ends[i] = cmplx.NaN()
	}
	for _, p := range constructionLines(q, res, 0) {
		if at, ok := index[p.id]; ok && !p.circle {
			l := densityLine{a: p.points[0], b: p.points[1], w: 1, slot: slotOf[at]}
			if n := len(lines); n > 0 && lines[n-1].slot == l.slot {
				l.branch = lines[n-1].branch + 1
			}
			lines = append(lines, l)
			if l.branch == 0 {
				ends[l.slot] = l.b
			}
			size = math.Max(size, cmplx.Abs(l.b-l.a))
		}
	}
	if way <= 1e-9*size {
		for k := range steps {
			steps[k] = cmplx.Abs(ends[k+1] - ends[k])
		}
	}
	add := func(vs []*engine.Vec, virtual []bool) {
		var u []complex128
		for i, v := range vs {
			if v != nil && !(i < len(virtual) && virtual[i]) {
				u = append(u, complex(v.X, v.Y))
			}
		}
		framing = append(framing, u)
	}
	add(res.Base, nil)
	add(res.Derived, res.Virtual)
	add(res.Second, nil)
	for _, f := range res.Family {
		add(f.Points, nil)
	}
	for i, v := range res.Derived {
		if v == nil || i < len(res.Virtual) && res.Virtual[i] {
			envelope = append(envelope, cmplx.NaN())
		} else {
			envelope = append(envelope, complex(v.X, v.Y))
		}
	}
	return lines, steps, framing, envelope, nil
}

func (d *Density) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	if !(d.Blur >= minBlur) || d.Blur > maxBlur {
		return bad("density.blur", "The blur's radius must be 0.2–300 mm.")
	}
	if !(d.High > 0) || d.High > maxClimbHigh {
		return bad("density.high", fmt.Sprintf("The high rise must be above 0 and at most %s mm.", grouped(maxClimbHigh)))
	}
	if !(d.Full >= 0) || d.Full > maxFull {
		return bad("density.full", fmt.Sprintf("Full height must be above 0 and at most %s times even density, or automatic.", grouped(maxFull)))
	}
	if !slices.Contains([]string{"", CountFamily, CountLines}, d.Count) {
		return bad("density.count", "Lines are samples of a family, or a finite set.")
	}
	if !slices.Contains([]string{"", TransferLinear, TransferLog}, d.Transfer) {
		return bad("density.transfer", "Height is in proportion to density, or to its logarithm.")
	}
	switch {
	case q.Climb != nil:
		return bad("density", "Lines rise to their centers of curvature or where they crowd, not both.")
	case q.Source.Kind == PlanarGarden:
		return bad("density", "A garden's circles have no lines to crowd.")
	case len(q.Source.Circles) > 0:
		return bad("source.circles", "Density reads straight lines, not circles.")
	case q.Design.Treatment != Raised:
		return bad("design.treatment", "Only raised reliefs rise where lines crowd.")
	case !(q.Design.Floor > 0):
		return bad("design.floor", "A relief that rises where lines crowd needs a floor.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "A relief that rises where lines crowd prints face up.")
	case q.Design.Simplify:
		return bad("design.simplify", "A relief that rises where lines crowd has no lines to thin.")
	case q.Rim == RimFrame:
		return bad("rim", "A relief that rises where lines crowd has no frame.")
	}
	return nil
}

// share is a density's part of the high rise.
func (d *Density) share(q float64) float64 {
	q = math.Max(0, math.Min(1, q))
	if d.Transfer == TransferLog {
		return math.Log1p(logGain*q) / math.Log1p(logGain)
	}
	return q
}

// densityPlan is the source on the plaque: its lines in millimeters about the
// center, and where they came from.
type densityPlan struct {
	lines     []densityLine
	report    *DensityReport
	disk      PlanarDisk
	automatic bool
	scale     float64
	members   []PlanarMember
	points    int
	// studies are the source's, as Go read them.
	studies []engine.Request
}

// densitySource gathers the lines, the drawing's own disk filling the plaque
// out to rho unless the request names another. A family is evaluated at as
// many lines as the blur needs.
func densitySource(q PlanarSolidRequest, rho float64) (*densityPlan, error) {
	d := q.Density
	r := &DensityReport{Blur: d.Blur, High: d.High, Transfer: d.Transfer, Resolved: true}
	if r.Transfer == "" {
		r.Transfer = TransferLinear
	}
	s := &densityPlan{report: r}
	type family struct {
		study engine.Request
		lines []densityLine
		steps []float64
	}
	var families []family
	var framing [][]complex128
	var envelope []complex128
	if q.Source.Kind == PlanarPolylineKind {
		// Polylines are a finite set: each has its own weight, 1.
		for _, p := range q.Source.Polylines {
			pts := make([]complex128, len(p.Points))
			for k, v := range p.Points {
				pts[k] = complex(v[0], v[1])
			}
			if p.Closed {
				pts = append(pts, pts[0])
			}
			framing = append(framing, pts)
			for k := 1; k < len(pts); k++ {
				s.lines = append(s.lines, densityLine{a: pts[k-1], b: pts[k], w: 1})
			}
			s.points += len(pts)
		}
		r.Drawn = len(s.lines)
	} else {
		var err error
		if s.studies, err = decodeStudies(q.Source.Studies); err != nil {
			return nil, err
		}
		engraving := q.Source.Kind == PlanarEngraving
		for i, study := range s.studies {
			ls, steps, frame, env, err := studyLines(study)
			if err != nil {
				if !engraving {
					var fe *engine.FieldError
					if errors.As(err, &fe) {
						return nil, &FieldError{"source.studies.0." + fe.Field, "The study: " + fe.Message}
					}
					return nil, &FieldError{"source.studies.0", "The study: " + err.Error()}
				}
			} else {
				framing = append(framing, frame...)
			}
			if q.Source.Lines != nil && !slices.Contains(q.Source.Lines, i) {
				continue
			}
			m := PlanarMember{Index: i, Status: MemberKept, Paths: len(ls)}
			if i < len(q.Source.Labels) {
				m.Label = q.Source.Labels[i]
			}
			switch {
			case err != nil:
				m.Status, m.Detail = MemberUnavailable, err.Error()
			case len(ls) == 0:
				m.Status, m.Detail = MemberUnavailable, "it draws no straight construction line"
			default:
				families = append(families, family{study, ls, steps})
				envelope = append(append(envelope, cmplx.NaN()), env...)
				r.Drawn += len(ls)
				s.points += study.Samples
			}
			s.members = append(s.members, m)
		}
		if len(families) == 0 {
			return nil, &FieldError{"density", "The study draws no straight construction lines to crowd."}
		}
	}
	own, ok := autoDisk(framing)
	if !ok {
		return nil, &FieldError{"density", "The source draws nothing finite to make a relief of."}
	}
	s.disk, s.automatic = own, true
	if q.Disk != nil {
		s.disk, s.automatic = *q.Disk, false
	}
	s.scale = rho / s.disk.Radius
	c := complex(s.disk.X, s.disk.Y)
	mm := func(z complex128) complex128 { return (z - c) * complex(s.scale, 0) }
	place := func(ls []densityLine) {
		for i := range ls {
			ls[i].a, ls[i].b = mm(ls[i].a), mm(ls[i].b)
		}
	}
	place(s.lines)
	// The drawing's own disk on the plaque.
	oc, or := mm(complex(own.X, own.Y)), own.Radius*s.scale
	for _, f := range families {
		place(f.lines)
		if d.Count == CountLines || len(f.lines) < 2 {
			s.lines = append(s.lines, f.lines...)
			continue
		}
		// The number drawn is only the unit the family is counted in.
		study, drawn := f.study, f.study.Lines
		// A stack's normals run from its first offset to its last, however
		// many lie between.
		if study.Stack.Enabled {
			study.Stack.Count = 2
		}
		var widest, pitch, stray float64
		resolved := false
		// A small part of the drawing can fall between two of the lines drawn,
		// or between their neighbors: it takes as many more lines as it is
		// smaller, and none is found there only once four times that many miss
		// it.
		least := math.Min(maxFamilyLines, math.Floor(float64(drawn)*or/rho))
		for m := drawn; ; {
			w := familyWeights(f.steps)
			unit := float64(drawn-1) / float64(len(f.steps))
			for i := range f.lines {
				f.lines[i].w = w[f.lines[i].slot] * unit
			}
			var loose []densityLine
			widest, pitch, loose = neighborSteps(f.lines, rho, d.Blur/2)
			stray = d.strayShare(loose, rho, evenDensity(f.lines, oc, or))
			resolved = stray <= maxStray && float64(len(loose)/3) <= maxBreaks*float64(len(f.lines))
			enough := least
			if widest == 0 {
				enough = 4 * least
			}
			if resolved && float64(m) >= enough || m >= maxFamilyLines {
				break
			}
			next := math.Ceil(1.05 * float64(m) * widest / (d.Blur / 2))
			if widest == 0 {
				next = maxFamilyLines
			}
			m = int(math.Min(maxFamilyLines, math.Max(math.Max(least, 2*float64(m)), math.Min(8*float64(m), next))))
			study.Lines = m
			// Whole samples between slots, so that rounding never bunches
			// them.
			whole := max(4, (study.Samples+m-3)/(m-1))
			study.Samples = max(64, min(whole, max(1, (maxFamilyLines-1)/(m-1)))*(m-1)+1)
			var err error
			if f.lines, f.steps, _, _, err = studyLines(study); err != nil {
				return nil, &FieldError{"source.studies.0", "The study: " + err.Error()}
			}
			place(f.lines)
		}
		if !resolved {
			r.Resolved, pitch = false, widest
		}
		r.Pitch, r.Stray = math.Max(r.Pitch, pitch), math.Max(r.Stray, stray)
		s.lines = append(s.lines, f.lines...)
	}
	r.Lines = len(s.lines)
	for _, z := range envelope {
		z = mm(z)
		r.Envelope = append(r.Envelope, float32(real(z)), float32(imag(z)))
	}
	// Even density is the drawing's own, whatever part the plaque shows.
	r.Even = evenDensity(s.lines, oc, or)
	moved := make([]densityLine, len(s.lines))
	for i, l := range s.lines {
		moved[i] = densityLine{a: l.a - oc, b: l.b - oc, w: l.w}
	}
	r.Crowded = crowded(moved, or, d.Blur)
	return s, nil
}

// crowded is the density that crowdShare of the drawing's length lies above,
// over the disk that holds the drawing whatever part of it the plaque shows.
func crowded(lines []densityLine, r, h float64) float64 {
	step := math.Max(h/5, r/200)
	rho := sampleDensity(lines, h, step, r+h, 2*int(math.Ceil((r+h)/step))+1).rho
	slices.Sort(rho)
	sum := 0.0
	for _, v := range rho {
		sum += v
	}
	above, i := 0.0, len(rho)-1
	for i > 0 && above+rho[i] < crowdShare*sum {
		above += rho[i]
		i--
	}
	return rho[i]
}

// densityStep is the grid's step when a request leaves it out: a sixth of the
// blur, at most half a millimeter so that the plaque's edge stays round, and
// no finer than a flat relief's finest or than the nodes allow. A draft's is
// a quarter.
func densityStep(d *Density, diameter float64, lim Limits) float64 {
	step := math.Max(0.05, math.Min(0.5, d.Blur/6))
	if d.Draft {
		step = math.Max(step, math.Max(math.Min(0.6, d.Blur/4), diameter/400))
	}
	for n := densityNodes(diameter, step); n*n > lim.Nodes; n = densityNodes(diameter, step) {
		step *= 1.05
	}
	return math.Ceil(step*1000) / 1000
}

// densityNodes is the nodes a side of a grid that covers the plaque and a
// step more in whole tiles.
func densityNodes(diameter, step float64) int {
	return densityTile*2*int(math.Ceil((diameter/2/step+2)/densityTile)) + 1
}

// buildDensity prepares a line-density relief: a plaque whose top is the
// field's height over its floor.
func buildDensity(q PlanarSolidRequest, lim Limits) (*PlanarSolid, error) {
	if err := q.validate(); err != nil {
		return nil, err
	}
	d := q.Density
	clock := time.Now()
	millis := map[string]float64{}
	lap := func(name string) {
		now := time.Now()
		millis[name] += float64(now.Sub(clock).Microseconds()) / 1000
		clock = now
	}
	q.Version = SettingsVersion
	q.Rim = RimOpen
	R := q.Diameter / 2
	if q.Border == 0 {
		q.Border = math.Min(densityBorder, R/4)
	}
	if q.Grid == 0 {
		q.Grid = densityStep(d, q.Diameter, lim)
	}
	n := densityNodes(q.Diameter, q.Grid)
	if n*n > lim.Nodes {
		return nil, &FieldError{"grid", fmt.Sprintf("A %g mm grid step needs %s field nodes, more than %s: choose a coarser one.", q.Grid, grouped(float64(n*n)), grouped(float64(lim.Nodes)))}
	}
	rho := R - q.Border
	if rho < 4*q.Grid {
		return nil, &FieldError{"border", "The border leaves no room for the lines."}
	}
	// A seat grows the floor to its backing; the settings keep the floor
	// asked for.
	flat := q.Design.Floor
	q.Design.Floor = seatFloor(q.Mount, flat)
	src, err := densitySource(q, rho)
	if err != nil {
		return nil, err
	}
	for i, st := range src.studies {
		b, err := json.Marshal(st)
		if err != nil {
			return nil, err
		}
		q.Source.Studies[i] = b
	}
	lines, r := src.lines, src.report
	lap("source")
	g := sampleDensity(lines, d.Blur, q.Grid, R+2*q.Grid, n)
	lap("field")
	s := &PlanarSolid{Radius: R, Grid: q.Grid, Tolerance: q.Tolerance, Disk: src.disk, Automatic: src.automatic, Scale: src.scale, Clip: R, DensityReport: r,
		Levels: Levels{Rest: q.Design.Floor, Plan: q.Design.Floor + d.High},
		Checks: []CheckItem{}, Problems: []Cell{}, Paths: []PlanarPath{}, Members: src.members}
	s.Source = PlanarSourceReport{Kind: q.Source.Kind, Members: max(1, len(src.members)), Paths: r.Drawn, Points: src.points, Strokes: len(lines)}
	// What the plaque holds of the field, node by node.
	inside, empty := 0, 0
	each := func(f func(v float64)) {
		for j := range g.n {
			for i := range g.n {
				if cmplx.Abs(g.at(i, j)) <= R {
					f(g.rho[j*g.n+i])
				}
			}
		}
	}
	each(func(v float64) {
		inside++
		r.Peak = math.Max(r.Peak, v)
		r.mass += v * q.Grid * q.Grid
		if v == 0 {
			empty++
		}
	})
	for _, l := range lines {
		if a, b, ok := inDisk(l.a, l.b, R); ok {
			r.length += l.w * cmplx.Abs(b-a)
		}
	}
	r.Full = d.Full * r.Even
	if d.Full == 0 {
		r.Full = r.Crowded
	}
	if !(r.Peak > 0) || !(r.Full > 0) {
		field := "density"
		if q.Disk != nil {
			field = "disk"
		}
		return nil, &FieldError{field, "No line passes through the plaque."}
	}
	clipped := 0
	each(func(v float64) {
		if v > r.Full {
			clipped++
		}
	})
	r.Clipped, r.Empty = float64(clipped)/float64(inside), float64(empty)/float64(inside)
	r.Sections = make([]float32, 0, densitySections*densityAcross)
	for k := range densitySections {
		along := cmplx.Rect(R, float64(k)*math.Pi/densitySections)
		for i := range densityAcross {
			r.Sections = append(r.Sections, float32(g.between(along*complex(2*float64(i)/(densityAcross-1)-1, 0))))
		}
	}
	// From here the grid holds heights over the floor's top.
	for k, v := range g.rho {
		g.rho[k] = d.High * d.share(v/r.Full)
	}
	m, err := fieldSolid(g, R, q.Design.Floor, d.High/densityFine, lim)
	if err != nil {
		return nil, err
	}
	s.Top = q.Design.Floor + d.High*d.share(r.Peak/r.Full)
	s.Stats.Nodes = len(g.rho)
	g = nil
	runtime.GC()
	lap("solid")
	s.Stats.Deviation = d.High / densityFine
	s.Stats.Strokes = len(lines)
	s.Stats.Millis = millis
	s.Solid = m
	if d.Draft {
		s.Stats.Vertices, s.Stats.Triangles = len(m.V)/3, len(m.T)/3
		s.Mesh.Min, s.Mesh.Max = [3]float64{-R, -R, 0}, [3]float64{R, R, s.Top}
		s.Settings = json.RawMessage("{}")
		return s, nil
	}
	if q.Mount != nil {
		k, err := seatSolid(m, q.Mount, lim, q.Profile, q.Diameter, flat, q.Design.Floor)
		if err != nil {
			return nil, err
		}
		s.Keyhole = k
		lap("mount")
	}
	s.Stats.Vertices, s.Stats.Triangles = len(m.V)/3, len(m.T)/3
	s.Mesh = Check(m, lim)
	lap("check")
	asked := q
	asked.Design.Floor = flat
	if s.Settings, err = json.Marshal(asked); err != nil {
		return nil, err
	}
	name := q.Source.Name
	if name == "" {
		name = "Line density"
	}
	s.title = fmt.Sprintf("%s, density, %s mm", name, strconv.FormatFloat(q.Diameter, 'f', -1, 64))
	var pkg bytes.Buffer
	if err := Write3MF(&pkg, m, PackageInfo{Title: s.title, Settings: s.Settings,
		Translate: [2]float64{q.Profile.Envelope[0] / 2, q.Profile.Envelope[1] / 2}}, lim); err != nil {
		return nil, err
	}
	s.Package = pkg.Bytes()
	if s.Keyhole != nil && s.Keyhole.Bonded != nil {
		if s.Fitting, err = s.Keyhole.kitPackage(s.title, s.Settings, q.Profile.Envelope, lim); err != nil {
			return nil, err
		}
	}
	lap("package")
	s.Stats.MeshBytes, s.Stats.PackageBytes = 8*len(m.V)+4*len(m.T), len(s.Package)
	s.Stats.PairTests = s.Mesh.PairTests
	s.Checks = s.densityChecks(q)
	if s.Keyhole != nil {
		s.Checks = append(s.Checks, mountChecks(s.Keyhole, q.Mount, q.Profile)...)
	}
	s.Validated = true
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			s.Validated = false
		}
	}
	return s, nil
}

// ridgeShare is a lone line's width at half its height, in blurs: where
// (1 − d²/h²)^(5/2) is a half, on either side.
var ridgeShare = 2 * math.Sqrt(1-math.Pow(0.5, 0.4))

func (s *PlanarSolid) densityChecks(q PlanarSolidRequest) []CheckItem {
	d, p, r := q.Density, q.Profile, s.DensityReport
	out := []CheckItem{
		floorCheck(q.Design, p),
		{ID: "relief", Label: "Relief height", Required: true, Status: pass(d.High >= p.ZDetail), Evidence: Exact,
			Value: d.High, Limit: p.ZDetail, Hint: "Raise it to at least the finest height step."},
		{ID: "ridge", Label: "Narrowest ridge", Required: true, Status: pass(ridgeShare*d.Blur >= p.XYDetail), Evidence: Conservative,
			Value: ridgeShare * d.Blur, Limit: p.XYDetail, Detail: "a lone line's width at half its height; crowded lines make wider ones",
			Hint: "Widen the blur."},
		layerNote("layers-low", "Lower top in layers", s.Levels.Rest, p),
		layerNote("layers-high", "Upper top in layers", s.Top, p),
	}
	out = append(out, meshChecks(s.Mesh, "")...)
	if d.Count != CountLines && q.Source.Kind != PlanarPolylineKind {
		detail := fmt.Sprintf("%s lines, neighbors at most %.3g mm apart", grouped(float64(r.Lines)), r.Pitch)
		if r.Resolved && r.Stray > 0 {
			detail += fmt.Sprintf("; those beside a break, as at a cusp, move the surface by at most %.2g%% of its rise", 100*r.Stray)
		}
		out = append(out, CheckItem{ID: "resolved", Label: "Family fine enough for the blur", Required: true, Evidence: Sampled,
			Status: pass(r.Resolved), Value: r.Pitch, Limit: d.Blur / 2, Detail: detail, Hint: "Widen the blur, or choose a smaller plaque."})
	}
	out = append(out, CheckItem{ID: "resolution", Label: "Grid fine enough for the blur", Required: true, Evidence: Exact,
		Status: pass(q.Grid <= d.Blur/4*(1+1e-9)), Value: q.Grid, Limit: d.Blur / 4, Hint: "Widen the blur, or lower the grid step."})
	if len(s.Members) > 0 {
		out = append(out, membersCheck(s.Members))
	}
	return append(out, envelopeCheck(q, s.Top))
}
