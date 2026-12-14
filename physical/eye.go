package physical

// A hanging eye grown from an openwork lace disk's rim (#764): a round
// opening a cord or hook passes through, so the piece hangs upright with
// its lace left open. Two styles:
//
//   - A tab grows above the rim: the hull of a root chord on the rim and
//     the eye's outer disk, its opening cut through. It is placed on the
//     lace that survives the cutoff and simplifying, found within the
//     eye's width at the wall's top, and sinks half a line into it.
//   - A hole in the rim cuts the opening through the frame band, which
//     widens all around to hold it with its material: outward on a clean
//     rim, keeping the lace's cut; inward on a crop, drawing the lace
//     smaller.
//
// The eye lies on the line through the center of mass along the wall's
// up, so the piece hangs as turned. Coordinates are the art's, in
// millimeters, seen from the front, as the keyhole's: the art hangs
// turned Turn degrees counterclockwise on the wall, so the wall's up is
// u = (sin Turn, cos Turn) and its right v = (cos Turn, −sin Turn). Both
// are added to the sampled field (min with the tab, max with the
// opening), so the solid is built, checked and packaged as the plaque is.
// The eye's footprint is planar: a later lace height field can reuse it.

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
)

// The eye's styles.
const (
	EyeTab = "tab"
	EyeRim = "rim"
)

// maxEyeLength bounds every length of an eye, mm. It defends against an
// untrusted link only, as the plaque's diameter does: an eye this size
// already passes the field's node ceiling with any plaque at the
// automatic step, and an unbounded one overflows the grid's node count.
const maxEyeLength = 300

// Eye is a hanging eye on an openwork disk. Opening is the aperture's
// diameter; Material the least material around it, 0 for the minimum
// wall. Turn is the art's turn on the wall, counterclockwise, in degrees.
// Root is a tab's root width, 0 for the eye's outside diameter. Band is a
// hole in the rim's frame width, 0 for the opening and its material.
type Eye struct {
	Style    string  `json:"style"`
	Turn     float64 `json:"turn,omitempty"`
	Opening  float64 `json:"opening"`
	Material float64 `json:"material,omitempty"`
	Root     float64 `json:"root,omitempty"`
	Band     float64 `json:"band,omitempty"`
}

// EyeReport is what the eye did and what was measured of it, in the art's
// millimeters. Up is the wall's up; Center the opening's center; Opening,
// Material, Root and Band the dimensions used (Root 0 for a hole in the
// rim; Band and Frame its frame's width with and without the eye). Rim is
// where the eye's footing tops out along Up, Top the piece's top without
// the eye and Added how far the eye reaches above it. Size is the piece's
// width and height as it hangs, Before without the eye; Shrink is how
// much smaller a crop draws its lace. Filled is the area of the lace's
// openings the tab covers, Closed the area of the slits beside it that
// the joint closes.
//
// Measured on the finished outline: Through when the opening is a hole of
// its own, of area Hole; Least the least material around it; Roots the
// material either side of it along the wall's horizontal; Joint the
// length of the root line on the lace, in segments JointAt (x0, y0, x1,
// y1, ...). Mass is the center of mass, assuming uniform density; Pivot
// where a cord bears, the opening's top; Drop how far the center hangs
// below it, and Tilt the angle the piece comes to rest at, degrees
// clockwise from the front, as the keyhole's.
type EyeReport struct {
	Style    string     `json:"style"`
	Up       [2]float64 `json:"up"`
	Center   [2]float64 `json:"center"`
	Opening  float64    `json:"opening"`
	Material float64    `json:"material"`
	Root     float64    `json:"root"`
	Band     float64    `json:"band"`
	Frame    float64    `json:"frame"`
	Rim      float64    `json:"rim"`
	Top      float64    `json:"top"`
	Added    float64    `json:"added"`
	Size     [2]float64 `json:"size"`
	Before   [2]float64 `json:"before"`
	Shrink   float64    `json:"shrink"`
	Filled   float64    `json:"filled"`
	Closed   float64    `json:"closed"`
	Through  bool       `json:"through"`
	Hole     float64    `json:"hole"`
	Least    float64    `json:"least"`
	Roots    [2]float64 `json:"roots"`
	Joint    float64    `json:"joint"`
	JointAt  []float64  `json:"jointAt"`
	Mass     [2]float64 `json:"mass"`
	Pivot    [2]float64 `json:"pivot"`
	Drop     float64    `json:"drop"`
	Tilt     float64    `json:"tilt"`
}

// eyeRefusal refuses an eye the request cannot carry, by its field.
func (q *LaceSolidRequest) eyeRefusal() error {
	e := q.Eye
	if e == nil {
		return nil
	}
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	switch {
	case q.Shape == ShapeBowl:
		return bad("eye", "A bowl keeps its hollow and its curved wall: an eye grows from a flat disk's rim.")
	case q.Design.Treatment == Recessed:
		return bad("eye", "An eye grows from raised openwork: a recessed plaque hangs by its back.")
	case q.Design.Floor > 0:
		return bad("eye", "An eye grows from open lace: set the floor to 0 for openwork, or hang this backed plaque by its back.")
	case q.Mount != nil:
		return bad("eye", "Hang the piece by one fitting: keep the back flat, or remove the eye.")
	}
	switch e.Style {
	case EyeTab, EyeRim:
	default:
		return bad("eye.style", "Choose a tab above the rim or a hole in the rim.")
	}
	if e.Style == EyeRim && q.Rim == RimMotif {
		return bad("eye.style", "Whole tiles have no frame to hold a hole: choose a clean rim or a crop, or a tab above the rim.")
	}
	if math.IsNaN(e.Turn) || math.IsInf(e.Turn, 0) {
		return bad("eye.turn", "The turn must be a number of degrees.")
	}
	for _, f := range []struct {
		field, label string
		v            float64
		optional     bool
	}{
		{"eye.opening", "The opening", e.Opening, false},
		{"eye.material", "The material around it", e.Material, true},
		{"eye.root", "The root", e.Root, true},
		{"eye.band", "The frame", e.Band, true},
	} {
		if f.optional && f.v == 0 {
			continue
		}
		if !(f.v > 0 && f.v <= maxEyeLength) {
			empty := ""
			if f.optional {
				empty = ", or automatic"
			}
			return bad(f.field, fmt.Sprintf("%s must be above 0 and at most %d mm%s.", f.label, maxEyeLength, empty))
		}
	}
	if e.Style == EyeTab && e.Band != 0 {
		return bad("eye.band", "A frame width belongs to a hole in the rim.")
	}
	if e.Style == EyeRim && e.Root != 0 {
		return bad("eye.root", "A root width belongs to a tab.")
	}
	if m := q.eyeMaterial(); e.Style == EyeRim && e.Band != 0 && e.Band < e.Opening+2*m {
		return bad("eye.band", fmt.Sprintf("The frame must hold the opening with %s mm around it: at least %s mm, or automatic.", mm(m), mm(e.Opening+2*m)))
	}
	return nil
}

// eyeMaterial is the material around the opening: as asked, or the
// minimum wall.
func (q *LaceSolidRequest) eyeMaterial() float64 {
	if q.Eye.Material > 0 {
		return q.Eye.Material
	}
	return WallNeed(q.Profile)
}

// eyeBand is a hole in the rim's frame width: as asked, or the opening
// with its material either side.
func (q *LaceSolidRequest) eyeBand() float64 {
	if q.Eye.Band > 0 {
		return q.Eye.Band
	}
	return q.Eye.Opening + 2*q.eyeMaterial()
}

// eyeShape is an eye's resolved geometry: the wall's up (a unit vector),
// the opening's diameter, the material around it, a tab's root width and
// how far its root line sinks into the lace.
type eyeShape struct {
	up       complex128
	opening  float64
	material float64
	root     float64
	overlap  float64
}

// right is the wall's right: up turned a quarter clockwise.
func (e eyeShape) right() complex128 { return -1i * e.up }

// outer is the eye's outside radius.
func (e eyeShape) outer() float64 { return e.opening/2 + e.material }

// strip is the half width within which a tab looks for its footing: the
// root's, or the eye's when that is wider, so that nothing of the lace
// lies under the eye's disk or beside its root.
func (e eyeShape) strip() float64 { return math.Max(e.root, 2*e.outer()) / 2 }

func (q *LaceSolidRequest) eyeShape() eyeShape {
	th := q.Eye.Turn * math.Pi / 180
	e := eyeShape{up: complex(math.Sin(th), math.Cos(th)), opening: q.Eye.Opening,
		material: q.eyeMaterial(), overlap: q.Design.Line / 2}
	if q.Eye.Style == EyeTab {
		e.root = q.Eye.Root
		if e.root == 0 {
			e.root = 2 * e.outer()
		}
	}
	return e
}

// eyePlacement is where a tab goes on a sampled field: the opening's
// center, the top of the lace within the strip along the wall's up, the
// root line's ends, and the length of that line on the lace, in
// segments (pairs of points).
type eyePlacement struct {
	center  complex128
	rim     float64
	root    [2]complex128
	joint   float64
	jointAt []complex128
}

// edgeCrossings calls f with every point where the field changes sign
// along a grid edge, placed by linear interpolation as the contour places
// its vertices.
func (g *Grid) edgeCrossings(f func(p complex128)) {
	for j := range g.NY {
		for i := range g.NX {
			k := j*g.NX + i
			a := g.F[k]
			for _, d := range [2][2]int{{1, 0}, {0, 1}} {
				x, y := i+d[0], j+d[1]
				if x >= g.NX || y >= g.NY {
					continue
				}
				b := g.F[y*g.NX+x]
				if (a < 0) == (b < 0) {
					continue
				}
				t := a / (a - b)
				p := g.At(i, j)
				f(p + complex(t*g.H*float64(d[0]), t*g.H*float64(d[1])))
			}
		}
	}
}

// placeEye places a tab on the field's material (F < 0), its axis the
// line along the wall's up at the given offset to its right: the lace's
// top within the strip, the opening the material above it, and the root
// line sunk the overlap into it, whose length on the lace is measured.
func placeEye(g *Grid, e eyeShape, axis float64) (eyePlacement, error) {
	u, v := e.up, e.right()
	a := e.strip()
	top, found := math.Inf(-1), false
	g.edgeCrossings(func(p complex128) {
		if math.Abs(dot(p, v)-axis) <= a {
			top, found = math.Max(top, dot(p, u)), true
		}
	})
	if !found {
		return eyePlacement{}, errors.New("no rim lies within the eye's width at the top")
	}
	foot := complex(axis, 0) * v
	p := eyePlacement{rim: top, center: foot + complex(top+e.outer(), 0)*u}
	line := foot + complex(top-e.overlap, 0)*u
	half := complex(e.root/2, 0) * v
	p.root = [2]complex128{line - half, line + half}
	// The root line on the lace, sampled at an eighth of a step and each
	// change of sign placed linearly.
	n := max(2, int(math.Ceil(e.root/(g.H/8))))
	at := func(k int) complex128 { return p.root[0] + complex(float64(k)/float64(n), 0)*(p.root[1]-p.root[0]) }
	var start complex128
	prev := g.value(at(0))
	if prev < 0 {
		start = at(0)
	}
	for k := 1; k <= n; k++ {
		x := at(k)
		f := g.value(x)
		if (f < 0) != (prev < 0) {
			cross := at(k-1) + complex(prev/(prev-f), 0)*(x-at(k-1))
			if f < 0 {
				start = cross
			} else {
				p.jointAt = append(p.jointAt, start, cross)
				p.joint += cmplx.Abs(cross - start)
			}
		}
		prev = f
	}
	if prev < 0 {
		p.jointAt = append(p.jointAt, start, at(n))
		p.joint += cmplx.Abs(at(n) - start)
	}
	return p, nil
}

// tabField is the signed distance to a tab: the union of the eye's outer
// disk and the quadrilateral from its root's ends to their tangent points
// on that disk, which together are their convex hull.
func tabField(e eyeShape, p eyePlacement) func(x complex128) float64 {
	c, r := p.center, e.outer()
	tangent := func(a complex128, side float64) complex128 {
		d := a - c
		th := math.Acos(math.Min(1, r/cmplx.Abs(d)))
		t := d / complex(cmplx.Abs(d), 0) * cmplx.Rect(r, side*th)
		return c + t
	}
	v := e.right()
	// The tangent point beyond each end, away from the axis.
	pick := func(a complex128, out float64) complex128 {
		t1, t2 := tangent(a, 1), tangent(a, -1)
		d := func(t complex128) float64 { return out * (real(t-c)*real(v) + imag(t-c)*imag(v)) }
		if d(t1) > d(t2) {
			return t1
		}
		return t2
	}
	quad := []complex128{p.root[0], p.root[1], pick(p.root[1], 1), pick(p.root[0], -1)}
	return func(x complex128) float64 {
		return math.Min(cmplx.Abs(x-c)-r, convexDistance(quad, x))
	}
}

// convexDistance is the signed distance from x to a convex polygon,
// counterclockwise: negative inside.
func convexDistance(poly []complex128, x complex128) float64 {
	inside := true
	best := math.Inf(1)
	for i := range poly {
		a, b := poly[i], poly[(i+1)%len(poly)]
		ab := b - a
		cross := real(ab)*imag(x-a) - imag(ab)*real(x-a)
		if cross < 0 {
			inside = false
		}
		best = math.Min(best, segmentDistance(x, a, b))
	}
	if inside {
		return -best
	}
	return best
}

// cutEye adds the tab (nil for none) to the field and cuts the opening of
// diameter d at c; the tab lies within the box from lo to hi. Beside the
// tab it then closes what no disk of the gap's diameter reaches, as
// simplifying fills narrow gaps (Simplify): the slits a flat root leaves
// against rounded lace, which would print as hairlines. It returns the
// area it closed and the area of the lace's openings (regions closed off
// from the grid's edge) the tab and closing filled, and marks the nodes
// it changed.
func (g *Grid) cutEye(tab func(complex128) float64, c complex128, d float64, lo, hi complex128, gap float64, changed []bool) (closed, filled float64) {
	var holes []int32
	exterior := map[int32]bool{}
	if tab != nil {
		holes, _ = label(g, func(k int) bool { return g.F[k] >= 0 }, func(k int) float64 { return g.F[k] }, false)
		for j := range g.NY {
			for _, i := range []int{0, g.NX - 1} {
				exterior[holes[j*g.NX+i]] = true
			}
		}
		for i := range g.NX {
			for _, j := range []int{0, g.NY - 1} {
				exterior[holes[j*g.NX+i]] = true
			}
		}
	}
	box := func(lo, hi complex128, pad float64) (i0, j0, i1, j1 int) {
		i0, j0 = g.index(lo - complex(pad, pad))
		i1, j1 = g.index(hi + complex(pad, pad))
		return max(i0, 0), max(j0, 0), min(i1+1, g.NX-1), min(j1+1, g.NY-1)
	}
	set := func(k int, v float64) {
		if math.Abs(v) < snap*g.H {
			v = math.Copysign(snap*g.H, v)
			if v == 0 {
				v = snap * g.H
			}
		}
		if v == g.F[k] {
			return
		}
		if tab != nil && v < 0 && g.F[k] >= 0 && !exterior[holes[k]] {
			filled += g.area(g.At(k%g.NX, k/g.NX))
		}
		g.F[k] = v
		if changed != nil {
			changed[k] = true
		}
	}
	if tab != nil {
		i0, j0, i1, j1 := box(lo, hi, 2*g.H)
		for j := j0; j <= j1; j++ {
			for i := i0; i <= i1; i++ {
				k := j*g.NX + i
				set(k, math.Min(g.F[k], tab(g.At(i, j))))
			}
		}
		// Closing: the gaps within a gap of the tab keep only the points a
		// disk of radius r inside them reaches, judged leniently at nodes
		// as simplifying's material is, so a gap at the minimum stays. The
		// window reaches r further, so every core that decides is in it.
		r := gap / 2
		allowance := g.H / math.Sqrt2
		i0, j0, i1, j1 = box(lo, hi, gap+r+3*g.H)
		nx, ny := i1-i0+1, j1-j0+1
		seed := make([]float64, nx*ny)
		for j := range ny {
			for i := range nx {
				seed[j*nx+i] = math.Inf(1)
				if g.F[(j+j0)*g.NX+i+i0] >= r-allowance {
					seed[j*nx+i] = 0
				}
			}
		}
		d2 := distanceTransform(seed, nx, ny)
		for j := range ny {
			for i := range nx {
				k := (j+j0)*g.NX + i + i0
				x := g.At(i+i0, j+j0)
				if g.F[k] < 0 || tab(x) > gap {
					continue
				}
				if dist := math.Sqrt(d2[j*nx+i]) * g.H; dist > r+allowance {
					closed += g.area(x)
					set(k, r-dist)
				}
			}
		}
	}
	ro := complex(d/2, d/2)
	i0, j0, i1, j1 := box(c-ro, c+ro, 2*g.H)
	for j := j0; j <= j1; j++ {
		for i := i0; i <= i1; i++ {
			k := j*g.NX + i
			set(k, math.Max(g.F[k], d/2-cmplx.Abs(g.At(i, j)-c)))
		}
	}
	return closed, filled
}

// massCenter is the centroid of the field's material nodes: for openwork
// of one height, the piece's center of mass in plan to within the grid's
// resolution.
func (g *Grid) massCenter() complex128 {
	var sum complex128
	n := 0
	for j := range g.NY {
		for i := range g.NX {
			if g.F[j*g.NX+i] < 0 {
				sum += g.At(i, j)
				n++
			}
		}
	}
	if n == 0 {
		return 0
	}
	return sum / complex(float64(n), 0)
}

// extent is the least and greatest projection of the field's outline on a
// direction.
func (g *Grid) extent(d complex128) (lo, hi float64) {
	lo, hi = math.Inf(1), math.Inf(-1)
	g.edgeCrossings(func(p complex128) {
		t := real(p)*real(d) + imag(p)*imag(d)
		lo, hi = math.Min(lo, t), math.Max(hi, t)
	})
	return lo, hi
}

// measureEye measures an opening of diameter d at c on the finished
// outline: the hole loop around it and its area, the least material
// between it and any other boundary, and the material either side of it
// along v.
func measureEye(cs *Contours, c complex128, d float64, v complex128) (through bool, hole, least float64, roots [2]float64) {
	own := -1
	for i, l := range cs.Loops {
		a := Area(cs.Points, l)
		if a < 0 && loopContains(cs.Points, l, c) {
			if own < 0 || -a < -Area(cs.Points, cs.Loops[own]) {
				own = i
			}
		}
	}
	if own >= 0 {
		hole = -Area(cs.Points, cs.Loops[own])
		// Its own hole: no lace opening joined it, which would at least
		// double its area.
		through = hole < 1.5*math.Pi*d*d/4
	}
	least = math.Inf(1)
	roots = [2]float64{math.Inf(1), math.Inf(1)}
	for i, l := range cs.Loops {
		if i == own {
			continue
		}
		for k := range l {
			a, b := cs.Points[l[k]], cs.Points[l[(k+1)%len(l)]]
			least = math.Min(least, segmentDistance(c, a, b)-d/2)
			for s, dir := range [2]complex128{-v, v} {
				if t, ok := rayToSegment(c, dir, a, b); ok {
					roots[s] = math.Min(roots[s], t-d/2)
				}
			}
		}
	}
	return through, hole, least, roots
}

// loopContains is whether x lies inside a loop, by the even-odd rule.
func loopContains(pts []complex128, loop []int32, x complex128) bool {
	in := false
	for k := range loop {
		a, b := pts[loop[k]], pts[loop[(k+1)%len(loop)]]
		if (imag(a) > imag(x)) != (imag(b) > imag(x)) {
			t := (imag(x) - imag(a)) / (imag(b) - imag(a))
			if real(a)+t*(real(b)-real(a)) > real(x) {
				in = !in
			}
		}
	}
	return in
}

// rayToSegment is the distance along the unit direction d from o to segment
// ab, if the ray meets it.
func rayToSegment(o, d, a, b complex128) (float64, bool) {
	e := b - a
	den := real(d)*imag(e) - imag(d)*real(e)
	if den == 0 {
		return 0, false
	}
	w := a - o
	t := (real(w)*imag(e) - imag(w)*real(e)) / den
	s := (real(w)*imag(d) - imag(w)*real(d)) / den
	if t < 0 || s < 0 || s > 1 {
		return 0, false
	}
	return t, true
}

// hang is how a piece with center of mass g hangs from a cord at pivot:
// the center's drop below it along the wall's up, and the tilt it comes
// to rest at, degrees clockwise from the front.
func hang(g, pivot, up complex128) (drop, tilt float64) {
	w := (g - pivot) * cmplx.Conj(-1i*up) // the wall's frame: right, up
	return -imag(w), math.Atan2(real(w), -imag(w)) * 180 / math.Pi
}

// eyeChecks are the eye's checks: the opening goes through and passes
// the minimum gap, the material around it and the joint hold the minimum
// wall, and the piece hangs as turned.
func eyeChecks(r *EyeReport, p Profile, h float64) []CheckItem {
	wall, gap := WallNeed(p), GapNeed(p)
	// The outline is placed by linear interpolation between nodes: a
	// quarter step forgives where it lies on a length that is exact by
	// construction.
	allow := h / 4
	opening := CheckItem{ID: "eye-opening", Label: "The eye's opening goes through", Required: true, Evidence: Measured,
		Status: pass(r.Through && r.Opening >= gap), Value: r.Opening, Limit: gap,
		Detail: fmt.Sprintf("%s mm across, a hole of its own of %s mm²", mm(r.Opening), mm(r.Hole)),
		Hint:   "Widen the opening to the minimum gap, or move it clear of the lace."}
	if !r.Through {
		opening.Detail = "the opening runs into the lace's own openings or is closed"
	}
	material := CheckItem{ID: "eye-material", Label: "Material around the opening", Required: true, Evidence: Sampled,
		Status: pass(r.Least >= wall-allow), Value: r.Least, Limit: wall,
		Detail: fmt.Sprintf("%s mm at its thinnest, judged within %s mm for sampling; %s and %s mm either side", mm(r.Least), mm(allow), mm(r.Roots[0]), mm(r.Roots[1])),
		Hint:   "Give the opening more material, or a wider frame."}
	places := "1 place"
	if n := len(r.JointAt) / 4; n != 1 {
		places = fmt.Sprintf("%d places", n)
	}
	joint := CheckItem{ID: "eye-joint", Label: "The eye joins the lace", Required: true, Evidence: Sampled,
		Status: pass(r.Joint >= wall-allow), Value: r.Joint, Limit: wall,
		Detail: fmt.Sprintf("along %s mm of its root line, in %s; a touch at a point holds nothing", mm(r.Joint), places),
		Hint:   "Widen the root, turn the eye to where the lace reaches the edge, or choose a clean rim."}
	if r.Style == EyeRim {
		joint.Detail = fmt.Sprintf("the frame runs %s mm either side of the opening along the wall", mm(math.Min(r.Roots[0], r.Roots[1])))
		joint.Value, joint.Status = math.Min(r.Roots[0], r.Roots[1]), pass(math.Min(r.Roots[0], r.Roots[1]) >= wall-allow)
	}
	ts := StatusPass
	if !(math.Abs(r.Tilt) <= keyholeLevel) {
		ts = StatusWarn
	}
	way := "clockwise"
	if r.Tilt < 0 {
		way = "counterclockwise"
	}
	hangs := fmt.Sprintf("hangs %.2g° %s of the turn asked", math.Abs(r.Tilt), way)
	if math.Abs(r.Tilt) < 0.005 {
		// The sampled outline's residue, far below anything visible.
		hangs = "hangs level as turned"
	}
	tilt := CheckItem{ID: "eye-tilt", Label: "The piece hangs as turned", Status: ts, Evidence: Exact,
		Value: math.Abs(r.Tilt), Limit: keyholeLevel,
		Detail: fmt.Sprintf("%s, the center of mass %s mm below the cord, assuming uniform density", hangs, mm(r.Drop)),
		Hint:   "This should not happen: please report the settings that made it."}
	return []CheckItem{opening, material, joint, tilt}
}

// growEye adds the request's eye to the sampled field: a tab placed on
// the surviving lace, or the opening cut through the widened frame. It
// returns the report so far, the opening's center and the nodes it
// changed. line is the frame's width without the eye and R the plaque's
// radius.
func growEye(g *Grid, q LaceSolidRequest, e eyeShape, plan Plan, line, R float64) (*EyeReport, complex128, []bool, error) {
	u, v := e.up, e.right()
	// The eye lies on the line through the center of mass along the
	// wall's up.
	axis := dot(g.massCenter(), v)
	lowU, top := g.extent(u)
	lowV, highV := g.extent(v)
	r := &EyeReport{Style: q.Eye.Style, Up: [2]float64{real(u), imag(u)}, Opening: e.opening, Material: e.material,
		Root: e.root, Frame: line, Top: top, Before: [2]float64{highV - lowV, top - lowU}}
	changed := make([]bool, len(g.F))
	var c complex128
	switch q.Eye.Style {
	case EyeTab:
		p, err := placeEye(g, e, axis)
		if err != nil {
			return nil, 0, nil, &FieldError{"eye.turn", "Nothing of the lace lies at the wall's top within the eye's width, so there is no rim to grow it from: turn it, or choose a clean rim or a crop."}
		}
		c = p.center
		r.Rim, r.Joint = p.rim, p.joint
		r.JointAt = make([]float64, 0, 2*len(p.jointAt))
		for _, x := range p.jointAt {
			r.JointAt = append(r.JointAt, real(x), imag(x))
		}
		ro := complex(e.outer(), e.outer())
		lo, hi := c-ro, c+ro
		for _, x := range p.root {
			lo = complex(math.Min(real(lo), real(x)), math.Min(imag(lo), imag(x)))
			hi = complex(math.Max(real(hi), real(x)), math.Max(imag(hi), imag(x)))
		}
		if i, j := g.index(lo); i < 2 || j < 2 {
			return nil, 0, nil, errors.New("the eye leaves the field's grid")
		}
		if i, j := g.index(hi); i >= g.NX-2 || j >= g.NY-2 {
			return nil, 0, nil, errors.New("the eye leaves the field's grid")
		}
		r.Closed, r.Filled = g.cutEye(tabField(e, p), c, e.opening, lo, hi, GapNeed(q.Profile), changed)
	case EyeRim:
		frame := plan.Frame
		mid := plan.Clip + frame/2
		if math.Abs(axis) >= mid {
			return nil, 0, nil, &FieldError{"eye.turn", "The center of mass lies outside the frame: the piece cannot hang from it."}
		}
		c = complex(axis, 0)*v + complex(math.Sqrt(mid*mid-axis*axis), 0)*u
		out := plan.Clip + frame
		r.Band, r.Rim = frame, math.Sqrt(out*out-axis*axis)
		// Without it: the same cut in a frame a line wide, or the crop's
		// lace at its full size.
		r.Before = [2]float64{2 * (plan.Clip + line), 2 * (plan.Clip + line)}
		if q.Rim == RimCrop {
			r.Before = [2]float64{2 * R, 2 * R}
			r.Shrink = 1 - (R-frame)/(R-line)
		}
		g.cutEye(nil, c, e.opening, c, c, 0, changed)
	}
	r.Center = [2]float64{real(c), imag(c)}
	pivot := c + complex(e.opening/2, 0)*u
	r.Pivot = [2]float64{real(pivot), imag(pivot)}
	if _, after := g.extent(u); q.Eye.Style == EyeTab {
		r.Added = math.Max(0, after-top)
	}
	return r, c, changed, nil
}

// hangFrom measures how the finished solid hangs from the eye's pivot,
// and its size as it hangs.
func (r *EyeReport) hangFrom(m *Mesh, e eyeShape) {
	g, _ := centerOfMass(m)
	r.Mass = [2]float64{g[0], g[1]}
	r.Drop, r.Tilt = hang(complex(g[0], g[1]), complex(r.Pivot[0], r.Pivot[1]), e.up)
	var lo, hi [2]float64
	lo, hi = [2]float64{math.Inf(1), math.Inf(1)}, [2]float64{math.Inf(-1), math.Inf(-1)}
	for i := 0; i < len(m.V); i += 3 {
		x := complex(m.V[i], m.V[i+1])
		for k, d := range [2]complex128{e.right(), e.up} {
			t := real(x)*real(d) + imag(x)*imag(d)
			lo[k], hi[k] = math.Min(lo[k], t), math.Max(hi[k], t)
		}
	}
	r.Size = [2]float64{hi[0] - lo[0], hi[1] - lo[1]}
}
