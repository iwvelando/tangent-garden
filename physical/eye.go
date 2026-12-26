package physical

// A hanging eye grown from an openwork lace disk's rim (#764): a round
// opening a cord or hook passes through, so the piece hangs upright with
// its lace left open. Two styles:
//
//   - A tab grows above the rim: the hull of a root chord on the rim and
//     the eye's outer disk, its corners rounded and its joint with the
//     lace filleted, its opening cut through. By default it tapers to a
//     rounded point, a pendant's bail. It is placed on the lace that
//     survives the cutoff and simplifying, found within the eye's width
//     at the wall's top, and sinks half a line into it.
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
// The eye's footprint is planar, so a disk whose lines rise grows the same one,
// at its frame's height (grade.go).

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
// Root is a tab's root width, 0 for a rounded point. Band is a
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
// much smaller a crop draws its lace. Fillet is the radius of a tab's
// rounded corners and of the fillets joining it to the lace, Closed the
// area those fillets add, and Filled the area of the lace's openings the
// tab covers.
//
// Measured on the finished outline: Through when the opening is a hole of
// its own, of area Hole; Least the least material around it; Roots the
// material either side of it along the wall's horizontal; Joint a tab's
// narrowest cross-section between the lace and the opening, that
// level's material in segments JointAt (x0, y0, x1, y1, ...). Mass is the center of mass, assuming uniform density; Pivot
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
	Fillet   float64    `json:"fillet"`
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
// the opening's diameter, the material around it, a tab's root width, how
// far its root line sinks into the lace, and the radius of its rounded
// corners and the fillets joining it to the lace.
type eyeShape struct {
	up       complex128
	opening  float64
	material float64
	root     float64
	overlap  float64
	fillet   float64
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
		e.fillet = eyeFillet(e.material, e.outer(), GapNeed(q.Profile))
		e.root = q.Eye.Root
		if e.root == 0 {
			// A rounded point: the tab tapers from the eye to its foot.
			e.root = 2 * e.fillet
		}
	}
	return e
}

// eyeFillet is the radius of a tab's rounded corners and of the fillets
// joining it to the lace: three quarters of the material around the
// opening, so the joint's curves are a little tighter than the ring's; at
// least half the minimum gap, so every slit at the joint closes; at most
// half the eye's outer radius, so the tab keeps its shape.
func eyeFillet(material, outer, gap float64) float64 {
	return math.Min(math.Max(0.75*material, gap/2), outer/2)
}

// eyePlacement is where a tab goes on a sampled field: the opening's
// center, the top of the lace within the strip along the wall's up, and
// the root line's ends.
type eyePlacement struct {
	center complex128
	rim    float64
	root   [2]complex128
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
// line sunk the overlap into it.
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
	return p, nil
}

// tabField is the signed distance to a tab: the convex hull of the root
// and the eye's outer disk, every corner rounded to the fillet's radius
// rho. It is the hull of the disk shrunk by rho and the root's ends moved
// rho inward and up, grown by rho, so the root keeps its line and, when
// wider than 2·rho, its width; narrower, the tab tapers to a rounded
// point. The joint's concave corners are filleted after (cutEye).
func tabField(e eyeShape, p eyePlacement) func(x complex128) float64 {
	rho := e.fillet
	c, r := p.center, e.outer()-rho
	u, v := e.up, e.right()
	a := p.root[0] + complex(rho, 0)*(v+u)
	b := p.root[1] + complex(rho, 0)*(u-v)
	if e.root/2 <= rho {
		mid := (p.root[0]+p.root[1])/2 + complex(rho, 0)*u
		a, b = mid, mid
	}
	tangent := func(q complex128, side float64) complex128 {
		d := q - c
		th := math.Acos(math.Min(1, r/cmplx.Abs(d)))
		return c + d/complex(cmplx.Abs(d), 0)*cmplx.Rect(r, side*th)
	}
	// The tangent point beyond each end, away from the axis.
	pick := func(q complex128, out float64) complex128 {
		t1, t2 := tangent(q, 1), tangent(q, -1)
		d := func(t complex128) float64 { return out * (real(t-c)*real(v) + imag(t-c)*imag(v)) }
		if d(t1) > d(t2) {
			return t1
		}
		return t2
	}
	quad := []complex128{a, b, pick(b, 1), pick(a, -1)}
	return func(x complex128) float64 {
		return math.Min(cmplx.Abs(x-c)-r, convexDistance(quad, x)) - rho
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
// diameter d at c; the tab lies within the box from lo to hi. Outside the
// lace and within fillet of the tab it then fills what no disk of that
// radius reaches, as simplifying fills narrow gaps (Simplify): fillets in
// the joint's concave corners, and the slits a root leaves against
// rounded lace, which would print as hairlines. The lace's own openings
// keep their shape. It returns the area the fillets add and the area of
// the lace's openings (regions closed off from the grid's edge) the tab
// covers, and marks the nodes it changed.
func (g *Grid) cutEye(tab func(complex128) float64, c complex128, d float64, lo, hi complex128, fillet float64, changed []bool) (closed, filled float64) {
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
		// Fillets: the gaps within r of the tab keep only the points a disk
		// of radius r inside them reaches, a morphological closing as
		// simplifying fills narrow gaps, judged leniently at nodes so that
		// a gap of exactly 2r stays. The field is capped near the lace, so
		// clearances come from an exact distance transform of the window,
		// which reaches 3r past the tab: every core that decides, and the
		// material that decides it, lies inside.
		r := fillet
		allowance := g.H / math.Sqrt2
		i0, j0, i1, j1 = box(lo, hi, 3*r+3*g.H)
		nx, ny := i1-i0+1, j1-j0+1
		seed := make([]float64, nx*ny)
		for j := range ny {
			for i := range nx {
				seed[j*nx+i] = math.Inf(1)
				if g.F[(j+j0)*g.NX+i+i0] < 0 {
					seed[j*nx+i] = 0
				}
			}
		}
		// distanceTransform overwrites its input: the cores get their own.
		clear := distanceTransform(seed, nx, ny)
		core := make([]float64, nx*ny)
		for k := range core {
			core[k] = math.Inf(1)
			if math.Sqrt(clear[k])*g.H >= r-allowance {
				core[k] = 0
			}
		}
		d2 := distanceTransform(core, nx, ny)
		for j := range ny {
			for i := range nx {
				k := (j+j0)*g.NX + i + i0
				x := g.At(i+i0, j+j0)
				// Only outside the lace: its own openings keep their shape.
				if g.F[k] < 0 || tab(x) > r || !exterior[holes[k]] {
					continue
				}
				if dist := math.Sqrt(d2[j*nx+i]) * g.H; dist > r+allowance {
					closed += g.area(x)
					set(k, math.Min(r-dist, -snap*g.H))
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

// neck is the narrowest cross-section of the finished field across the
// tab's axis, between the root line and the opening's bottom, and below
// the root line as far as the fillets reach unless the lace there spans
// the window: at each level, half a step apart, the material's length
// within the tab's width and its fillets, sampled at an eighth of a step
// with each change of sign placed linearly. It is what joins the eye to the lace: a touch at
// a point, a thin line under the tab or a narrow root reads narrow. It
// returns the width and that level's material as segments.
func (g *Grid) neck(e eyeShape, p eyePlacement, axis float64) (float64, []complex128) {
	u, v := e.up, e.right()
	half := e.strip() + e.fillet
	bottom := dot(p.root[0], u)
	top := dot(p.center, u) - e.opening/2
	best, at := math.Inf(1), []complex128(nil)
	// level measures the material at t, and whether it spans the window:
	// lace running past both sides, as a frame band does.
	level := func(t float64) (spans bool) {
		mid := complex(axis, 0)*v + complex(t, 0)*u
		from, to := mid-complex(half, 0)*v, mid+complex(half, 0)*v
		n := max(2, int(math.Ceil(2*half/(g.H/8))))
		pt := func(k int) complex128 { return from + complex(float64(k)/float64(n), 0)*(to-from) }
		var segs []complex128
		width := 0.0
		var start complex128
		prev := g.value(pt(0))
		first := prev < 0
		if first {
			start = pt(0)
		}
		for k := 1; k <= n; k++ {
			x := pt(k)
			f := g.value(x)
			if (f < 0) != (prev < 0) {
				cross := pt(k-1) + complex(prev/(prev-f), 0)*(x-pt(k-1))
				if f < 0 {
					start = cross
				} else {
					segs = append(segs, start, cross)
					width += cmplx.Abs(cross - start)
				}
			}
			prev = f
		}
		if prev < 0 {
			segs = append(segs, start, to)
			width += cmplx.Abs(to - start)
		}
		if width < best {
			best, at = width, segs
		}
		return first && prev < 0
	}
	spans := false
	for t := bottom; t <= top; t += g.H / 2 {
		if s := level(t); t == bottom {
			spans = s
		}
	}
	// A root wider than its rounded corners ends in a flat foot, which at
	// the root line spans whatever it sits on: a line or a point under it
	// holds the tab below that line. So unless the lace there spans the
	// window, the levels continue down through the lace as far as the
	// fillets reach, and stop once the lace spans it.
	for t := bottom - g.H/2; !spans && t >= bottom-e.fillet-g.H; t -= g.H / 2 {
		spans = level(t)
	}
	if math.IsInf(best, 1) {
		best = 0
	}
	return best, at
}

// massCenter is the centroid of the field's material nodes: for openwork
// of one height, the piece's center of mass in plan to within the grid's
// resolution. Of several, height is the top's at a point, nil for one.
func (g *Grid) massCenter(height func(complex128) float64) complex128 {
	var sum complex128
	n := 0.0
	for j := range g.NY {
		for i := range g.NX {
			if g.F[j*g.NX+i] < 0 {
				x, w := g.At(i, j), 1.0
				if height != nil {
					w = height(x)
				}
				sum += x * complex(w, 0)
				n += w
			}
		}
	}
	if n == 0 {
		return 0
	}
	return sum / complex(n, 0)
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
	// A width has two sides, each placed within a quarter step.
	joint := CheckItem{ID: "eye-joint", Label: "The eye joins the lace", Required: true, Evidence: Sampled,
		Status: pass(r.Joint >= wall-2*allow), Value: r.Joint, Limit: wall,
		Detail: fmt.Sprintf("%s mm across at its narrowest between the opening and the lace, in %s, judged within %s mm for sampling; a touch at a point holds nothing", mm(r.Joint), places, mm(2*allow)),
		Hint:   "Turn the eye to where the lace is wider at the edge, widen the root, or choose a clean rim."}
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
// returns the report so far, the opening's center, a tab's own field, nil
// for a hole, and the nodes it changed. line is the frame's width without the eye, R the plaque's
// radius and height the top's at a point, nil where there is one height.
func growEye(g *Grid, q LaceSolidRequest, e eyeShape, plan Plan, line, R float64, height func(complex128) float64) (*EyeReport, complex128, func(complex128) float64, []bool, error) {
	u, v := e.up, e.right()
	// The eye lies on the line through the center of mass along the
	// wall's up.
	axis := dot(g.massCenter(height), v)
	lowU, top := g.extent(u)
	lowV, highV := g.extent(v)
	r := &EyeReport{Style: q.Eye.Style, Up: [2]float64{real(u), imag(u)}, Opening: e.opening, Material: e.material,
		Root: e.root, Frame: line, Top: top, Before: [2]float64{highV - lowV, top - lowU}}
	changed := make([]bool, len(g.F))
	var c complex128
	var tab func(complex128) float64
	switch q.Eye.Style {
	case EyeTab:
		p, err := placeEye(g, e, axis)
		if err != nil {
			return nil, 0, nil, nil, &FieldError{"eye.turn", "Nothing of the lace lies at the wall's top within the eye's width, so there is no rim to grow it from: turn it, or choose a clean rim or a crop."}
		}
		c, tab = p.center, tabField(e, p)
		r.Rim, r.Fillet = p.rim, e.fillet
		ro := complex(e.outer(), e.outer())
		lo, hi := c-ro, c+ro
		for _, x := range p.root {
			lo = complex(math.Min(real(lo), real(x)), math.Min(imag(lo), imag(x)))
			hi = complex(math.Max(real(hi), real(x)), math.Max(imag(hi), imag(x)))
		}
		if i, j := g.index(lo); i < 2 || j < 2 {
			return nil, 0, nil, nil, errors.New("the eye leaves the field's grid")
		}
		if i, j := g.index(hi); i >= g.NX-2 || j >= g.NY-2 {
			return nil, 0, nil, nil, errors.New("the eye leaves the field's grid")
		}
		r.Closed, r.Filled = g.cutEye(tab, c, e.opening, lo, hi, e.fillet, changed)
		var at []complex128
		r.Joint, at = g.neck(e, p, axis)
		r.JointAt = make([]float64, 0, 2*len(at))
		for _, x := range at {
			r.JointAt = append(r.JointAt, real(x), imag(x))
		}
	case EyeRim:
		frame := plan.Frame
		mid := plan.Clip + frame/2
		if math.Abs(axis) >= mid {
			return nil, 0, nil, nil, &FieldError{"eye.turn", "The center of mass lies outside the frame: the piece cannot hang from it."}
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
	return r, c, tab, changed, nil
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
