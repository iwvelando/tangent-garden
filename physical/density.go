package physical

// Line density (#773, research): how much line stands near a point of the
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
// disk shows part of it.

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

// The kernels compared: the compact one above, a Gaussian of the same
// variance, and counting the bands of half width h over a point.
const (
	KernelCompact  = "compact"
	KernelGaussian = "gaussian"
	KernelStrokes  = "strokes"
)

// What lines are, and how density becomes height.
const (
	CountFamily = "family"
	CountLines  = "lines"

	TransferLinear = "linear"
	TransferLog    = "log"
)

// logGain is the logarithmic transfer's: it maps a tenth of full density to
// the share log(1 + 9.9)/log(100) of full height, a half.
const logGain = 99

// crowdShare is the share of the drawing's length that automatic full density
// lies below. The greatest density will not do: where lines pass through one
// point it grows without bound as the blur narrows, and everything else sinks.
// A tenth of the length is enough for a caustic's ridge and too little for a
// cusp, a hub or a crossing.
const crowdShare = 0.1

// maxFamilyLines is the engine's own most lines of a study (engine.go).
const maxFamilyLines = 2048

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
//   - Kernel is for the research's comparison: compact by default.
//   - AsDrawn keeps a family at the lines its study draws, not refined.
//   - Draft leaves out the mesh check and the package, for a preview that
//     follows a control.
type Density struct {
	Blur     float64 `json:"blur"`
	High     float64 `json:"high"`
	Full     float64 `json:"full,omitempty"`
	Count    string  `json:"count,omitempty"`
	Transfer string  `json:"transfer,omitempty"`
	Kernel   string  `json:"kernel,omitempty"`
	AsDrawn  bool    `json:"asDrawn,omitempty"`
	Draft    bool    `json:"draft,omitempty"`
	// Section is the direction of the report's section, in degrees.
	Section float64 `json:"section,omitempty"`
}

// DensityReport is what the field held. Densities are lines per millimeter.
type DensityReport struct {
	Blur float64 `json:"blur"`
	// Drawn is the study's lines and Lines those integrated; Pitch the
	// widest step between neighbors of a family inside the disk, in
	// millimeters, and Resolved whether it is at most half the blur.
	Drawn    int     `json:"drawn"`
	Lines    int     `json:"lines"`
	Pitch    float64 `json:"pitch"`
	Resolved bool    `json:"resolved"`
	// Even is the drawing's length over its own disk's area, Crowded the
	// density a tenth of its length lies above, Peak the greatest at a grid
	// node of the plaque and Full what stands at the high rise. Clipped is the plaque's share above Full, Empty the
	// share reading exactly 0.
	Even    float64 `json:"even"`
	Crowded float64 `json:"crowded"`
	Peak    float64 `json:"peak"`
	Full    float64 `json:"full"`
	Clipped float64 `json:"clipped"`
	Empty   float64 `json:"empty"`
	// Length is the weighted length of the lines inside the plaque, in
	// millimeters, and Mass the field's integral over it.
	Length float64 `json:"length"`
	Mass   float64 `json:"mass"`
	// Section is the density at evenly spaced points across the plaque through
	// its center, from one edge to the other, and Contacts where the study's
	// own envelope crosses it, in millimeters from the center.
	Section  []float64 `json:"section"`
	Contacts []float64 `json:"contacts,omitempty"`
	// envelope is the study's derived curve in millimeters.
	envelope []complex128
}

// densityLine is a weighted segment in millimeters.
type densityLine struct {
	a, b complex128
	w    float64
	// slot is its place in a family.
	slot int
}

// lineDensity is ∫ K_h(x − y) ds along the segment from a to b, over the part
// of its line within h of x: with d the distance from x to the line and
// c² = h² − d², the integral of (c² − u²)² over it.
func lineDensity(x, a, b complex128, h float64) float64 {
	e := b - a
	l := cmplx.Abs(e)
	if l == 0 {
		return 0
	}
	e /= complex(l, 0)
	d := cross(e, x-a)
	c2 := h*h - float64(d*d)
	if c2 <= 0 {
		return 0
	}
	c := math.Sqrt(c2)
	u := dot(a-x, e)
	lo, hi := math.Max(u, -c), math.Min(u+l, c)
	if hi <= lo {
		return 0
	}
	if lo == -c && hi == c {
		return 16 / (5 * math.Pi) * c2 * c2 * c / (h * h * h * h * h * h)
	}
	f := func(u float64) float64 { return u * (c2*c2 + u*u*(-2*c2/3+u*u/5)) }
	return math.Max(0, 3/math.Pi*(f(hi)-f(lo))/(h*h*h*h*h*h))
}

// gaussianDensity is the same with a Gaussian of the compact kernel's
// variance, h²/8 an axis.
func gaussianDensity(x, a, b complex128, h float64) float64 {
	e := b - a
	l := cmplx.Abs(e)
	if l == 0 {
		return 0
	}
	e /= complex(l, 0)
	s := h / math.Sqrt(8)
	d, u := cross(e, x-a)/s, dot(a-x, e)/s
	return math.Exp(-d*d/2) / (s * math.Sqrt(2*math.Pi)) * (math.Erf((u+l/s)/math.Sqrt2) - math.Erf(u/math.Sqrt2)) / 2
}

// strokeDensity counts a band: 1/(2h) within h of the segment.
func strokeDensity(x, a, b complex128, h float64) float64 {
	if segmentDistance(x, a, b) <= h {
		return 1 / (2 * h)
	}
	return 0
}

func kernelOf(kernel string) func(x, a, b complex128, h float64) float64 {
	switch kernel {
	case KernelGaussian:
		return gaussianDensity
	case KernelStrokes:
		return strokeDensity
	}
	return lineDensity
}

// densityGrid is the field at the nodes of a square grid centered on the
// plaque, row by row, computed out to radius.
type densityGrid struct {
	n      int
	step   float64
	radius float64
	rho    []float64
}

func (g *densityGrid) at(i, j int) complex128 {
	m := float64(g.n-1) / 2
	return complex((float64(i)-m)*g.step, (float64(j)-m)*g.step)
}

// sampleDensity evaluates the field, exactly, at every node within radius.
// Each line visits only the nodes its kernel reaches, row by row.
func sampleDensity(lines []densityLine, h, step, radius float64, kernel string) *densityGrid {
	n := 2*int(math.Ceil(radius/step)) + 1
	g := &densityGrid{n: n, step: step, radius: radius, rho: make([]float64, n*n)}
	of, reach := kernelOf(kernel), h
	if kernel == KernelGaussian {
		// Past 8 standard deviations it adds nothing a float64 keeps.
		reach = 8 * h / math.Sqrt(8)
	}
	mid := float64(n-1) / 2
	index := func(v float64) float64 { return v/step + mid }
	for _, l := range lines {
		y0, y1 := math.Min(imag(l.a), imag(l.b))-reach, math.Max(imag(l.a), imag(l.b))+reach
		x0, x1 := math.Min(real(l.a), real(l.b))-reach, math.Max(real(l.a), real(l.b))+reach
		e := l.b - l.a
		slant := math.Abs(imag(e)) / cmplx.Abs(e)
		for j := max(0, int(math.Ceil(index(y0)))); j <= min(n-1, int(math.Floor(index(y1)))); j++ {
			y := (float64(j) - mid) * step
			if math.Abs(y) > radius {
				continue
			}
			half := math.Sqrt(radius*radius - y*y)
			lo, hi := math.Max(x0, -half), math.Min(x1, half)
			if slant > 1e-9 {
				// The strip within reach of the line crosses the row here.
				at := real(l.a) + (y-imag(l.a))*real(e)/imag(e)
				lo, hi = math.Max(lo, at-reach/slant), math.Min(hi, at+reach/slant)
			}
			for i := max(0, int(math.Ceil(index(lo)))); i <= min(n-1, int(math.Floor(index(hi)))); i++ {
				g.rho[j*n+i] += l.w * of(complex((float64(i)-mid)*step, y), l.a, l.b, h)
			}
		}
	}
	return g
}

// densityAt is the field at one point.
func densityAt(lines []densityLine, x complex128, h float64) float64 {
	s := 0.0
	for _, l := range lines {
		s += l.w * lineDensity(x, l.a, l.b, h)
	}
	return s
}

// familyWeights are the shares of a family that lines at its slots stand for:
// half the way to each neighboring slot, along the curve they start from, as
// the trapezoid rule has it, in units of the mean way between slots. So
// evenly spaced lines count 1 each, a closed curve's repeated line a half
// twice, and a slot without a line takes its share with it. steps[i] is the
// way from slot i to the next, NaN across a gap in the curve.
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

// familyPitch is the widest step between neighbors: how far one line's ends
// inside the disk stand from the line at the slot before.
func familyPitch(lines []densityLine, r float64) float64 {
	widest := 0.0
	for i := 1; i < len(lines); i++ {
		p, q := lines[i-1], lines[i]
		if q.slot != p.slot+1 {
			continue
		}
		a, b, ok := inDisk(q.a, q.b, r)
		if !ok {
			continue
		}
		e := p.b - p.a
		e /= complex(cmplx.Abs(e), 0)
		widest = math.Max(widest, math.Max(math.Abs(cross(e, a-p.a)), math.Abs(cross(e, b-p.a))))
	}
	return widest
}

// studyLines are a study's lines in its own units, each at its slot of the
// notebook's Lines, with the way along the curve from each slot to the next.
func studyLines(q engine.Request) (lines []densityLine, steps []float64, framing [][]complex128, err error) {
	q.Diagnostics, q.Probe, q.Topology, q.Adaptive = false, nil, false, false
	res, err := engine.Compute(q)
	if err != nil {
		return nil, nil, nil, err
	}
	slotOf := map[int]int{}
	last := 0
	for k := range q.Lines {
		at := int(math.Round(float64(k) * float64(q.Samples-1) / float64(q.Lines-1)))
		slotOf[at] = k
		if k > 0 {
			d := 0.0
			for i := last + 1; i <= at && i < len(res.Base); i++ {
				p, o := res.Base[i], res.Base[i-1]
				if p == nil || o == nil {
					d = math.NaN()
					break
				}
				d += math.Hypot(p.X-o.X, p.Y-o.Y)
			}
			steps = append(steps, d)
		}
		last = at
	}
	index := map[string]int{}
	for k, r := range res.Rays {
		index[fmt.Sprintf("m0/lines/%d", k)] = r.SampleIndex
	}
	for _, p := range constructionLines(q, res, 0) {
		if at, ok := index[p.id]; ok && !p.circle {
			lines = append(lines, densityLine{p.points[0], p.points[1], 1, slotOf[at]})
		}
	}
	vecs := func(vs []*engine.Vec) {
		var u []complex128
		for _, v := range vs {
			if v != nil {
				u = append(u, complex(v.X, v.Y))
			}
		}
		framing = append(framing, u)
	}
	vecs(res.Base)
	vecs(res.Derived)
	vecs(res.Second)
	return lines, steps, framing, nil
}

func (d *Density) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{"density." + field, msg} }
	if !(d.Blur >= 0.2) || d.Blur > 50 {
		return bad("blur", "The blur's radius must be 0.2–50 mm.")
	}
	if !(d.High > 0) || d.High > maxClimbHigh {
		return bad("high", "The high rise must be above 0 and at most 2,000 mm.")
	}
	if !(d.Full >= 0) || d.Full > 1e6 {
		return bad("full", "Full density must be 0, for the drawing's greatest, or above.")
	}
	if !slices.Contains([]string{"", CountFamily, CountLines}, d.Count) {
		return bad("count", "Count lines or a family.")
	}
	if !slices.Contains([]string{"", TransferLinear, TransferLog}, d.Transfer) {
		return bad("transfer", "Choose linear or log.")
	}
	if !slices.Contains([]string{"", KernelCompact, KernelGaussian, KernelStrokes}, d.Kernel) {
		return bad("kernel", "Choose compact, gaussian or strokes.")
	}
	if q.Source.Kind != PlanarCurve && q.Source.Kind != PlanarPolylineKind {
		return &FieldError{"source.kind", "Density reads one study's lines, or polylines."}
	}
	if !(q.Design.Floor > 0) {
		return &FieldError{"design.floor", "A density relief needs a floor."}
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

// densitySource gathers the lines in millimeters about the plaque's center.
func densitySource(q PlanarSolidRequest, rho float64) (lines []densityLine, r *DensityReport, disk PlanarDisk, automatic bool, err error) {
	d := q.Density
	r = &DensityReport{Blur: d.Blur, Resolved: true}
	var steps []float64
	var framing [][]complex128
	var study engine.Request
	family := false
	if q.Source.Kind == PlanarCurve {
		studies, err := decodeStudies(q.Source.Studies)
		if err != nil {
			return nil, nil, disk, false, err
		}
		study = studies[0]
		if lines, steps, framing, err = studyLines(study); err != nil {
			return nil, nil, disk, false, &FieldError{"source.studies.0", "The study: " + err.Error()}
		}
		family = d.Count != CountLines
	} else {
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
				lines = append(lines, densityLine{pts[k-1], pts[k], 1, 0})
			}
		}
		// Polylines are a finite set: each has its own weight, 1.
	}
	r.Drawn = len(lines)
	own, ok := autoDisk(framing)
	if !ok {
		return nil, nil, disk, false, &FieldError{"source", "The source draws nothing finite to make a relief of."}
	}
	disk = own
	if q.Disk != nil {
		disk = *q.Disk
	} else {
		automatic = true
	}
	scale := rho / disk.Radius
	place := func(ls []densityLine) {
		c := complex(disk.X, disk.Y)
		for i := range ls {
			ls[i].a, ls[i].b = (ls[i].a-c)*complex(scale, 0), (ls[i].b-c)*complex(scale, 0)
		}
	}
	place(lines)
	if q.Source.Kind == PlanarCurve {
		for _, z := range framing[1] {
			r.envelope = append(r.envelope, (z-complex(disk.X, disk.Y))*complex(scale, 0))
		}
	}
	if family && len(lines) > 1 {
		// The family is evaluated at as many lines as the blur needs; the
		// number drawn is only the unit it is counted in.
		drawn := study.Lines
		m := drawn
		for {
			r.Pitch = familyPitch(lines, rho)
			r.Resolved = r.Pitch <= d.Blur/2
			if r.Resolved || d.AsDrawn || m >= maxFamilyLines {
				break
			}
			m = min(maxFamilyLines, max(2*m, int(math.Ceil(1.05*float64(m)*r.Pitch/(d.Blur/2)))))
			study.Lines = m
			// Whole samples between slots, so that rounding never bunches them.
			study.Samples = max(4, (study.Samples+m-3)/(m-1))*(m-1) + 1
			if lines, steps, _, err = studyLines(study); err != nil {
				return nil, nil, disk, false, &FieldError{"source.studies.0", "The study: " + err.Error()}
			}
			place(lines)
		}
		// The unit stays the drawing's: its own lines, evenly spread.
		w := familyWeights(steps)
		unit := float64(drawn-1) / float64(len(steps))
		for i := range lines {
			lines[i].w = w[lines[i].slot] * unit
		}
	}
	r.Lines = len(lines)
	// Even density is the drawing's own, whatever part the plaque shows.
	oc, or := (complex(own.X, own.Y)-complex(disk.X, disk.Y))*complex(scale, 0), own.Radius*scale
	total := 0.0
	for _, l := range lines {
		if a, b, ok := inDisk(l.a-oc, l.b-oc, or*(1+1e-9)); ok {
			total += l.w * cmplx.Abs(b-a)
		}
	}
	r.Even = total / (math.Pi * or * or)
	r.Crowded = crowded(lines, oc, or, d.Blur, d.Kernel)
	return lines, r, disk, automatic, nil
}

// crowded is the density that crowdShare of the drawing's length lies above,
// over the disk that holds the drawing whatever part of it the plaque shows.
func crowded(lines []densityLine, c complex128, r, h float64, kernel string) float64 {
	moved := make([]densityLine, len(lines))
	for i, l := range lines {
		moved[i] = densityLine{l.a - c, l.b - c, l.w, l.slot}
	}
	rho := sampleDensity(moved, h, math.Max(h/5, r/200), r+h, kernel).rho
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
	R := q.Diameter / 2
	if q.Grid == 0 {
		q.Grid = math.Max(0.25, math.Ceil(q.Diameter/400/0.05)*0.05)
	}
	if q.Border == 0 {
		q.Border = 3
	}
	rho := R - q.Border
	lines, r, disk, automatic, err := densitySource(q, rho)
	if err != nil {
		return nil, err
	}
	lap("source")
	g := sampleDensity(lines, d.Blur, q.Grid, R+q.Grid, d.Kernel)
	lap("field")
	s := &PlanarSolid{Radius: R, Levels: q.Design.Levels(), Grid: q.Grid, Disk: disk, Automatic: automatic, Scale: rho / disk.Radius, Clip: R, DensityReport: r}
	s.Source = PlanarSourceReport{Kind: q.Source.Kind, Members: 1, Paths: len(lines), Strokes: len(lines)}
	inside, empty := 0, 0
	for k, v := range g.rho {
		if cmplx.Abs(g.at(k%g.n, k/g.n)) > R {
			continue
		}
		inside++
		r.Peak = math.Max(r.Peak, v)
		r.Mass += v * q.Grid * q.Grid
		if v == 0 {
			empty++
		}
	}
	for _, l := range lines {
		if a, b, ok := inDisk(l.a, l.b, R); ok {
			r.Length += l.w * cmplx.Abs(b-a)
		}
	}
	r.Full = d.Full * r.Even
	if d.Full == 0 {
		r.Full = r.Crowded
	}
	if !(r.Peak > 0) || !(r.Full > 0) {
		return nil, &FieldError{"source", "No line passes through the plaque."}
	}
	clipped := 0
	for k, v := range g.rho {
		if v > r.Full && cmplx.Abs(g.at(k%g.n, k/g.n)) <= R {
			clipped++
		}
	}
	r.Clipped, r.Empty = float64(clipped)/float64(inside), float64(empty)/float64(inside)
	height := func(v float64) float64 { return q.Design.Floor + d.High*d.share(v/r.Full) }
	along := cmplx.Rect(1, d.Section*math.Pi/180)
	const sections = 480
	for i := range sections + 1 {
		x := along * complex(R*(2*float64(i)/sections-1), 0)
		v := 0.0
		for _, l := range lines {
			v += l.w * kernelOf(d.Kernel)(x, l.a, l.b, d.Blur)
		}
		r.Section = append(r.Section, v)
	}
	for i := 1; i < len(r.envelope); i++ {
		// The envelope's crossings of the section's line.
		a, b := r.envelope[i-1]/along, r.envelope[i]/along
		if imag(a) < 0 != (imag(b) < 0) && cmplx.Abs(b-a) < R/4 {
			t := imag(a) / (imag(a) - imag(b))
			if x := real(a) + t*real(b-a); math.Abs(x) <= R {
				r.Contacts = append(r.Contacts, x)
			}
		}
	}
	m, err := densitySolid(g, R, height, lim)
	if err != nil {
		return nil, err
	}
	s.Solid = m
	s.Top = height(r.Peak)
	g = nil
	runtime.GC()
	lap("solid")
	s.Stats.Vertices, s.Stats.Triangles = len(m.V)/3, len(m.T)/3
	s.Stats.Millis = millis
	if d.Draft {
		s.Settings = json.RawMessage("{}")
		return s, nil
	}
	s.Mesh = Check(m, lim)
	lap("check")
	if s.Settings, err = json.Marshal(q); err != nil {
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
	lap("package")
	s.Stats.MeshBytes, s.Stats.PackageBytes = 8*len(m.V)+4*len(m.T), len(s.Package)
	s.Stats.PairTests = s.Mesh.PairTests
	s.Checks = meshChecks(s.Mesh, "")
	s.Checks = append(s.Checks, CheckItem{ID: "resolved", Label: "Family fine enough for the blur", Required: true, Evidence: Sampled,
		Status: pass(r.Resolved || d.AsDrawn), Value: r.Pitch, Limit: d.Blur / 2,
		Detail: fmt.Sprintf("neighboring lines at most %.3g mm apart", r.Pitch), Hint: "Widen the blur."})
	env := q.Profile.Envelope
	s.Checks = append(s.Checks, CheckItem{ID: "envelope", Label: "Fits the build envelope", Required: true, Evidence: Exact,
		Status: pass(q.Diameter <= math.Min(env[0], env[1]) && s.Top <= env[2]), Value: q.Diameter, Limit: math.Min(env[0], env[1])})
	s.Validated = true
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			s.Validated = false
		}
	}
	return s, nil
}

// densitySolid is the solid under a height over the grid's nodes: the whole
// cells inside the plaque, a strip from their staircase edge out to the
// plaque's circle, the wall and the flat bottom. The staircase is seen in
// order from the center, so its points carried out along their radii are the
// rim's, in order.
func densitySolid(g *densityGrid, R float64, height func(float64) float64, lim Limits) (*Mesh, error) {
	n := g.n
	in := func(i, j int) bool {
		return i >= 0 && j >= 0 && i < n && j < n && cmplx.Abs(g.at(i, j)) <= R-g.step/2
	}
	cell := func(i, j int) bool { return in(i, j) && in(i+1, j) && in(i, j+1) && in(i+1, j+1) }
	m := &Mesh{}
	vert := func(x complex128, z float64) int32 {
		m.V = append(m.V, real(x), imag(x), z)
		return int32(len(m.V)/3 - 1)
	}
	node := make([]int32, n*n)
	for k := range node {
		node[k] = -1
	}
	at := func(i, j int) int32 {
		if k := j*n + i; node[k] < 0 {
			node[k] = vert(g.at(i, j), height(g.rho[k]))
		}
		return node[j*n+i]
	}
	next := map[int32]int32{}
	where := map[int32]complex128{}
	edge := func(i0, j0, i1, j1 int) {
		a, b := at(i0, j0), at(i1, j1)
		next[a] = b
		where[a] = g.at(i0, j0)
	}
	for j := range n - 1 {
		for i := range n - 1 {
			if !cell(i, j) {
				continue
			}
			a, b, c, e := at(i, j), at(i+1, j), at(i+1, j+1), at(i, j+1)
			// The diagonal that climbs less runs along the slope, not down it,
			// so that a ridge's side has no teeth.
			z := func(v int32) float64 { return m.V[3*v+2] }
			if math.Abs(z(a)-z(c)) <= math.Abs(z(b)-z(e)) {
				m.T = append(m.T, a, b, c, a, c, e)
			} else {
				m.T = append(m.T, a, b, e, b, c, e)
			}
			if !cell(i, j-1) {
				edge(i, j, i+1, j)
			}
			if !cell(i+1, j) {
				edge(i+1, j, i+1, j+1)
			}
			if !cell(i, j+1) {
				edge(i+1, j+1, i, j+1)
			}
			if !cell(i-1, j) {
				edge(i, j+1, i, j)
			}
		}
		if len(m.T)/3 > lim.Triangles {
			return nil, limitError{"number of triangles"}
		}
	}
	if len(next) == 0 {
		return nil, errors.New("the grid is too coarse for the plaque")
	}
	first := int32(math.MaxInt32)
	for a := range next {
		first = min(first, a)
	}
	var loop []int32
	for a := first; len(loop) <= len(next); {
		loop = append(loop, a)
		if a = next[a]; a == first {
			break
		}
	}
	if len(loop) != len(next) {
		return nil, errors.New("the grid's edge is not one loop")
	}
	// The rim takes the field where it stands, by its cell's corners.
	field := func(x complex128) float64 {
		mid := float64(n-1) / 2
		u, v := real(x)/g.step+mid, imag(x)/g.step+mid
		i, j := min(n-2, int(u)), min(n-2, int(v))
		u, v = u-float64(i), v-float64(j)
		return (1-v)*((1-u)*g.rho[j*n+i]+u*g.rho[j*n+i+1]) + v*((1-u)*g.rho[(j+1)*n+i]+u*g.rho[(j+1)*n+i+1])
	}
	top := make([]int32, len(loop))
	low := make([]int32, len(loop))
	for k, a := range loop {
		x := where[a]
		x *= complex(R/cmplx.Abs(x), 0)
		top[k] = vert(x, height(field(x)))
		low[k] = vert(x, 0)
	}
	for k := range loop {
		l := (k + 1) % len(loop)
		m.T = append(m.T, loop[k], top[k], top[l], loop[k], top[l], loop[l],
			top[k], low[k], low[l], top[k], low[l], top[l])
	}
	// The bottom in rings, each with every other point of the one outside it:
	// a fan from the center would give the mesh check a thousand triangles as
	// long as the plaque.
	for ring := low; ; {
		if len(ring) <= 16 {
			center := vert(0, 0)
			for k := range ring {
				m.T = append(m.T, center, ring[(k+1)%len(ring)], ring[k])
			}
			break
		}
		var in []int32
		for k := 0; k < len(ring); k += 2 {
			v := ring[k]
			in = append(in, vert(complex(0.8*m.V[3*v], 0.8*m.V[3*v+1]), 0))
		}
		for k := 0; k < len(ring); k += 2 {
			a, b := in[k/2], in[(k/2+1)%len(in)]
			o, p := ring[k], ring[(k+1)%len(ring)]
			m.T = append(m.T, a, p, o, a, b, p)
			if k+1 < len(ring) {
				m.T = append(m.T, b, ring[(k+2)%len(ring)], p)
			}
		}
		ring = in
	}
	if len(m.T)/3 > lim.Triangles {
		return nil, limitError{"number of triangles"}
	}
	return m, nil
}
