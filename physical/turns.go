package physical

// A curve that rises with its own curvature (#776): how sharply it turns, or
// how sharply and which way.
//
// Curvature is the probe's, κ = (r′ × r″)/|r′|³ in the study's units, positive
// where the curve turns left as its parameter grows. It is read from the study
// before the disk, the scale or any view, and becomes a height by one stated
// transfer. With q = κ/κ₁ and κ₁ the full curvature,
//
//	magnitude: s = min(1, |q|)
//	signed:    s = (1 + max(−1, min(1, q)))/2
//
// and a top stands at floor + low + (high − low)·s. So a straight stretch is
// low in magnitude and halfway in the signed reading, whose frame stands there
// too, and the sharpest right turn still has the low rise and the floor under
// it.
//
// The curve is a chain of stretches (climbStroke), refined until position and
// height are both within the tolerance between their ends. Where curvature has
// no value nothing is made up: each side keeps its own height up to the place,
// which the report names. Docs: docs/mathematics.md, Curvature as height.

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strings"

	"tangentgarden/engine"
	"tangentgarden/engine/refine"
)

// The readings of a curve's curvature.
const (
	// TurnsMagnitude raises the curve by how sharply it turns.
	TurnsMagnitude = "magnitude"
	// TurnsSigned raises left turns above a neutral height, a straight
	// stretch's, and sinks right turns below it.
	TurnsSigned = "signed"
)

// The kinds of place where a curve has no curvature.
const (
	// PlaceCusp is where the curve stops and turns back or on.
	PlaceCusp = "cusp"
	// PlaceCorner is where its tangent turns at once.
	PlaceCorner = "corner"
	// PlaceJump is where the tangent runs on and the curvature jumps.
	PlaceJump = "jump"
	// PlaceUnresolved is where the samples do not settle one.
	PlaceUnresolved = "unresolved"
)

const (
	// turnEven is the most an automatic full curvature may exceed the even one,
	// the curve's whole turning over its length. An ellipse twice as long as it
	// is wide turns 3.1 times its even curvature at its ends; beside a cusp
	// curvature has no bound, and everything else would sink to nothing.
	turnEven = 4
	// turnSure is the most a reading may be uncertain, as a share of itself, to
	// stand as the sharpest turn: where a curve nearly stops, some are only the
	// stencil's own error.
	turnSure = 0.01
	// turnStep is the longest stretch read without a reading between, in
	// millimeters, which is also how closely the view can follow the curve.
	turnStep = 1.0
	// turnAngle is the most a stretch may turn, in radians: its two ends then
	// leave no more of a line's edge between them than a grid step.
	turnAngle = 0.2
	// turnGap is the closest two readings either side of a place without
	// curvature are brought, in millimeters.
	turnGap = 0.01
	// turnDepth halves a sample's step to the last bits of its parameter.
	turnDepth = 44
	// maxTurnPlaces is how many places a report lists; it counts them all.
	maxTurnPlaces = 500
	// TurnValues is how many numbers the trace holds for each point.
	TurnValues = 7
)

func (c *Climb) validateTurns(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	switch c.Turns {
	case "":
		if c.Full != 0 {
			return bad("climb.full", "A full curvature needs a curve that rises with its curvature.")
		}
		return nil
	case TurnsMagnitude, TurnsSigned:
	default:
		return bad("climb.turns", "Read curvature by its magnitude, or signed.")
	}
	if c.Order != "" {
		return bad("climb.turns", "Members rise in their order or with their curvature, not both.")
	}
	if q.Source.Kind != PlanarCurve && q.Source.Kind != PlanarEngraving {
		return bad("climb.turns", "Only a study's curve rises with its curvature.")
	}
	if c.Full != 0 && !(c.Full > 0 && !math.IsInf(c.Full, 1)) {
		return bad("climb.full", "The curvature at full height must be above 0 and finite.")
	}
	if len(q.Roles) != 1 || q.Roles[0] != RoleCurve {
		return bad("roles", "Only the curve rises with its curvature: draw it alone.")
	}
	return nil
}

// TurnReport is what a curve that rises with its curvature did, curvatures in
// the study's units.
//
//   - Full stands at full height, Automatic says whether it was chosen here,
//     and Even is the drawing's whole turning over its length.
//   - Left and Right are the sharpest turns each way that the plaque shows, 0
//     or above and 0 or below.
//   - Neutral is a straight stretch's top, in millimeters above the bed.
//   - Length is the curve's in the disk, in millimeters, Cut the share of it
//     past full height, cut off level, and Straight the share with none.
//   - Places are where it has no curvature, Count all of them.
//
// Trace, TurnValues numbers a point, runs along each member: x and y, the
// curve's own top and that of the highest stretch over it, the curvature, the
// parameter and the solid's own top, which a step's profile (risers.go) can
// raise or cut; NaN between two pieces and where curvature has no value. Members says which
// points are each one's, from one to before another. It travels with the mesh.
type TurnReport struct {
	Reading   string       `json:"reading"`
	Full      float64      `json:"full"`
	Automatic bool         `json:"automatic"`
	Even      float64      `json:"even"`
	Left      float64      `json:"left"`
	Right     float64      `json:"right"`
	Neutral   float64      `json:"neutral"`
	Length    float64      `json:"length"`
	Cut       float64      `json:"cut"`
	Straight  float64      `json:"straight"`
	Count     int          `json:"count"`
	Places    []TurnPlace  `json:"places,omitempty"`
	Members   []TurnMember `json:"members"`
	Trace     []float64    `json:"-"`
	peak      float64
}

// TurnPlace is a place without curvature: where it lies in millimeters, its
// parameter, and whether the curve is left open there, wider than the line's
// two ends close.
type TurnPlace struct {
	Kind   string     `json:"kind"`
	Member int        `json:"member"`
	At     [2]float64 `json:"at"`
	T      float64    `json:"t"`
	Open   bool       `json:"open,omitempty"`
}

// TurnMember is a member's part of the trace.
type TurnMember struct {
	Index int    `json:"index"`
	Trace [2]int `json:"trace"`
}

// turnShare is how far up a curvature stands, 0–1.
func turnShare(reading string, k, full float64) float64 {
	q := k / full
	if reading == TurnsSigned {
		return (1 + math.Max(-1, math.Min(1, q))) / 2
	}
	return math.Min(1, math.Abs(q))
}

// turnPoint is one reading of a curve, in millimeters, with its height as a
// share of the rise. A place without curvature has known false.
type turnPoint struct {
	engine.Bend
	x     complex128
	s     float64
	known bool
}

func (p turnPoint) dir() complex128 { return complex(p.Tangent.X, p.Tangent.Y) }

// turnLeg is a run of readings whose height is continuous. The next leg, if
// joined, starts where it ends, at a height of its own.
type turnLeg struct {
	points []turnPoint
	joined bool
}

// turnPiece is a piece of a curve between two gaps. A closed one's last leg
// meets its first, joined if both say so.
type turnPiece struct {
	legs   []turnLeg
	closed bool
}

// turnLine is a member's curve.
type turnLine struct {
	member     int
	pieces     []turnPiece
	places     []TurnPlace
	err        float64 // the refinement's, in millimeters
	unresolved bool
	stopped    bool
	again      bool
}

// turnsBetween is how far b's curve turns from p to r, in radians, without the
// corner that may lie between them: where halving toward the greater turn ends
// on one its curvatures do not explain, only what they do explain counts.
func turnsBetween(b *engine.Bending, p, r engine.Bend) float64 {
	turn := func(p, r engine.Bend) float64 {
		return math.Abs(cmplx.Phase(complex(r.Tangent.X, r.Tangent.Y) / complex(p.Tangent.X, p.Tangent.Y)))
	}
	run := func(p, r engine.Bend) float64 { return math.Hypot(r.Point.X-p.Point.X, r.Point.Y-p.Point.Y) }
	whole, least := turn(p, r), (math.Abs(*p.Curvature)+math.Abs(*r.Curvature))/2*run(p, r)
	for range turnDepth {
		if !sharper(turn(p, r), *p.Curvature, *r.Curvature, run(p, r)) {
			return whole
		}
		mid := b.At((p.T + r.T) / 2)
		if mid.Curvature == nil || mid.T <= p.T || mid.T >= r.T {
			break
		}
		if turn(p, mid) >= turn(mid, r) {
			r = mid
		} else {
			p = mid
		}
	}
	return math.Min(whole, least)
}

// sharper says whether a turn, in radians, is more than the curvatures k0 and
// k1 at its ends make over the run between them: a corner's.
func sharper(turn, k0, k1, run float64) bool {
	return turn > 0.02+2*math.Max(math.Abs(k0), math.Abs(k1))*run
}

// evenTurning finds the full curvature an automatic one takes: the sharpest
// turn inside the drawing's own disk, or, where that is far past the even one,
// turnEven times it. It returns the even one too, both 0 where nothing turns. A
// corner has no curvature, so its turn is in neither.
func evenTurning(bent []*engine.Bending, disk PlanarDisk) (full, even float64) {
	inside := func(b engine.Bend) bool {
		return math.Hypot(b.Point.X-disk.X, b.Point.Y-disk.Y) <= disk.Radius*(1+1e-9)
	}
	sharpest, unsure, turned, length := 0.0, 0.0, 0.0, 0.0
	for _, b := range bent {
		if b == nil {
			continue
		}
		var last *engine.Bend
		best, at := 0.0, 0
		// The refined curve, since ripples can hide between its samples.
		for i, p := range b.Path.Points {
			if p == nil {
				last = nil
				continue
			}
			here := b.At(b.T(b.Path.At[i]))
			if here.Curvature != nil && here.Flat {
				*here.Curvature = 0
			}
			if here.Curvature == nil || !inside(here) {
				last = nil
				continue
			}
			if k := math.Abs(*here.Curvature); here.Within > turnSure*k {
				unsure = math.Max(unsure, k)
			} else if k > best {
				best, at = k, i
			}
			if last != nil {
				a := complex(last.Tangent.X, last.Tangent.Y)
				if d := math.Abs(cmplx.Phase(complex(here.Tangent.X, here.Tangent.Y) / a)); d < math.Pi/2 {
					turned += turnsBetween(b, *last, here)
					length += math.Hypot(here.Point.X-last.Point.X, here.Point.Y-last.Point.Y)
				}
			}
			last = &here
		}
		// The sharpest turn lies between the points beside its own.
		read := func(u float64) float64 {
			if h := b.At(b.T(u)); h.Curvature != nil && inside(h) && h.Within <= turnSure*math.Abs(*h.Curvature) {
				return math.Abs(*h.Curvature)
			}
			return 0
		}
		if best == 0 {
			continue
		}
		beside := b.Path.At
		for lo, hi, n := beside[max(0, at-1)], beside[min(len(beside)-1, at+1)], 0; n < 60; n++ {
			u, v := lo+(hi-lo)/3, hi-(hi-lo)/3
			ku, kv := read(u), read(v)
			best = math.Max(best, math.Max(ku, kv))
			if ku < kv {
				lo = u
			} else {
				hi = v
			}
		}
		sharpest = math.Max(sharpest, best)
	}
	if sharpest == 0 {
		sharpest = unsure // a curve so nearly straight that no reading is sure
	}
	if length > 0 {
		even = turned / length
	}
	if even > 0 && sharpest > turnEven*even {
		return turnEven * even, even
	}
	return sharpest, even
}

// turnWalk reads one curve, placed on the plaque.
type turnWalk struct {
	b       *engine.Bending
	mm      func(engine.Vec) complex128
	reading string
	full    float64
	rise    float64 // from low to high, in millimeters
	clip    float64
	half    float64
	eps     float64 // the most a height may be off between two readings
	left    int     // the readings left to take
}

func (w *turnWalk) read(t float64) turnPoint {
	w.left--
	p := turnPoint{Bend: w.b.At(t)}
	p.x = w.mm(p.Point)
	if p.Curvature != nil && p.Point.Valid() {
		p.known, p.s = true, turnShare(w.reading, *p.Curvature, w.full)
		// A curvature that may be none is none: its rounding would choose between
		// two landings the neutral height lies halfway between.
		if none := turnShare(w.reading, 0, w.full); p.Flat && math.Abs(p.s-none)*w.rise <= w.eps/2 {
			p.s = none
		}
	}
	return p
}

// between appends the readings a stretch from a to b still needs, in order.
func (w *turnWalk) between(out []turnPoint, a, b turnPoint, depth int) ([]turnPoint, error) {
	long := cmplx.Abs(b.x - a.x)
	if depth == 0 || segmentDistance(0, a.x, b.x) > w.clip+2*w.half {
		return out, nil
	}
	split := long > turnStep
	var mid turnPoint
	read := false
	if !split && long > turnGap {
		if a.known && b.known {
			if split = math.Abs(cmplx.Phase(b.dir()/a.dir())) > turnAngle; !split {
				mid, read = w.read((a.T+b.T)/2), true
				split = !mid.known || math.Abs(mid.s-(a.s+b.s)/2)*w.rise > w.eps
			}
		} else {
			split = true
		}
	}
	if !split {
		return out, nil
	}
	if !read {
		mid = w.read((a.T + b.T) / 2)
	}
	if w.left < 0 {
		return nil, limitError{"number of source points"}
	}
	if !mid.Point.Valid() || mid.T <= a.T || mid.T >= b.T {
		return out, nil
	}
	out, err := w.between(out, a, mid, depth-1)
	if err != nil {
		return nil, err
	}
	return w.between(append(out, mid), mid, b, depth-1)
}

// path is how far the curve runs from t0 to t1, in millimeters.
func (w *turnWalk) path(t0, t1 float64) float64 {
	const n = 64
	sum := 0.0
	last := w.mm(w.b.At(t0).Point)
	for i := 1; i <= n; i++ {
		x := w.mm(w.b.At(t0 + (t1-t0)*float64(i)/n).Point)
		sum += cmplx.Abs(x - last)
		last = x
	}
	return sum
}

// settled says whether the curve runs from reading a to b, too close to print
// apart, through curvatures it has: halving toward the greater change ends on a
// small one, not on a place without a value.
func (w *turnWalk) settled(a, b turnPoint) bool {
	change := func(p, r turnPoint) float64 {
		return math.Abs(p.s-r.s)*w.rise/w.eps + math.Abs(cmplx.Phase(r.dir()/p.dir()))/turnAngle
	}
	for range turnDepth {
		if change(a, b) <= 1 {
			return true
		}
		if b.T <= a.T {
			return false // over a closed curve's ends
		}
		mid := w.read((a.T + b.T) / 2)
		if !mid.known || mid.T <= a.T || mid.T >= b.T {
			return false
		}
		if change(a, mid) >= change(mid, b) {
			b = mid
		} else {
			a = mid
		}
	}
	return false
}

// kind says what lies between two readings a and b with none between them, the
// parameter going from a to b, or, around a closed curve, over its ends.
func (w *turnWalk) kind(a, b turnPoint) (string, float64, float64) {
	spans := [][2]float64{{a.T, b.T}}
	if b.T < a.T {
		spans = [][2]float64{{a.T, w.b.Max}, {w.b.Min, b.T}}
	}
	run, over := 0.0, 0.0
	for _, s := range spans {
		if s[1] > s[0] {
			run += w.path(s[0], s[1])
			over += s[1] - s[0]
		}
	}
	turn := math.Abs(cmplx.Phase(b.dir() / a.dir()))
	scale := cmplx.Abs(w.mm(engine.Vec{X: 1}) - w.mm(engine.Vec{}))
	// Toward a cusp the curve slows to a stop, so it runs well short of what
	// its speed on either side would take it.
	if fast := (a.Speed + b.Speed) / 2 * over * scale; over > 0 && run < 0.75*fast {
		return PlaceCusp, turn, run
	}
	if sharper(turn, *a.Curvature/scale, *b.Curvature/scale, run) {
		return PlaceCorner, turn, run
	}
	if math.Abs(a.s-b.s)*w.rise > w.eps || math.Abs(*a.Curvature-*b.Curvature) > 0.05*w.full {
		return PlaceJump, turn, run
	}
	return PlaceUnresolved, turn, run
}

// pieceOf reads one unbroken piece of the refined curve: its legs, and the
// places without curvature between them.
func (w *turnWalk) pieceOf(line *turnLine, ts []float64) error {
	var all []turnPoint
	for i, t := range ts {
		p := w.read(t)
		if i > 0 {
			var err error
			if all, err = w.between(all, all[len(all)-1], p, turnDepth); err != nil {
				return err
			}
		}
		all = append(all, p)
	}
	n := len(all)
	closed := cmplx.Abs(all[0].x-all[n-1].x) < climbSame && ts[0] == w.b.Min && ts[len(ts)-1] == w.b.Max
	// A place's own reading can chance on a value, as the mean of a jump's two
	// sides; nothing beside it agrees.
	apart := func(a, b turnPoint) bool {
		return !b.known || !a.known || cmplx.Abs(b.x-a.x) <= turnGap && !w.settled(a, b)
	}
	lone := func(i int) bool {
		return all[i].known && i > 0 && i+1 < n && cmplx.Abs(all[i+1].x-all[i-1].x) < w.half && apart(all[i-1], all[i]) && apart(all[i], all[i+1])
	}
	var known []int
	for i := range all {
		if all[i].known && !lone(i) {
			known = append(known, i)
		}
	}
	place := func(kind string, at turnPoint, open bool) {
		line.places = append(line.places, TurnPlace{Kind: kind, Member: line.member, At: [2]float64{real(at.x), imag(at.x)}, T: at.T, Open: open})
	}
	if len(known) == 0 {
		place(PlaceUnresolved, all[n/2], true)
		return nil
	}
	// middle is the point the curve passes between readings a and b.
	middle := func(a, b turnPoint) turnPoint {
		if b.T > a.T {
			return w.read((a.T + b.T) / 2)
		}
		if w.b.Max-a.T > b.T-w.b.Min {
			return w.read((a.T + w.b.Max) / 2)
		}
		return w.read((w.b.Min + b.T) / 2)
	}
	// meet closes leg against the next reading b across a place, if there is
	// one, and returns the point both sides share and whether they are joined.
	meet := func(a, b turnPoint, apart bool) (at turnPoint, found, joined bool) {
		if !apart && cmplx.Abs(b.x-a.x) > turnGap {
			return at, false, true
		}
		if !apart && w.settled(a, b) {
			return at, false, true
		}
		kind, turn, _ := w.kind(a, b)
		at = middle(a, b)
		open := cmplx.Abs(b.x-a.x) > 2*w.half
		place(kind, at, open)
		return at, true, !open && turn < math.Pi/2 && kind != PlaceCusp
	}
	leg := turnLeg{points: []turnPoint{all[known[0]]}}
	piece := turnPiece{}
	hold := func(at turnPoint, of turnPoint) turnPoint {
		// The place itself, at one side's height.
		at.s, at.known, at.Tangent, at.Curvature, at.Flat = of.s, true, of.Tangent, of.Curvature, of.Flat
		return at
	}
	for i := 1; i < len(known); i++ {
		a, b := all[known[i-1]], all[known[i]]
		at, found, joined := meet(a, b, known[i] != known[i-1]+1)
		if !found {
			leg.points = append(leg.points, b)
			continue
		}
		next := turnLeg{joined: joined}
		if open := line.places[len(line.places)-1].Open; !open {
			leg.points = append(leg.points, hold(at, a))
			next.points = append(next.points, hold(at, b))
		}
		piece.legs = append(piece.legs, leg)
		next.points = append(next.points, b)
		leg = next
	}
	first, last := all[known[0]], all[known[len(known)-1]]
	cut := known[0] > 0 || known[len(known)-1] < n-1
	switch {
	case closed:
		if at, found, joined := meet(last, first, cut); !found {
			piece.closed = true
			leg.points[len(leg.points)-1].x = first.x
		} else {
			piece.closed = joined
			if !line.places[len(line.places)-1].Open {
				leg.points = append(leg.points, hold(at, last))
				if len(piece.legs) == 0 {
					leg.points = append([]turnPoint{hold(at, first)}, leg.points...)
				} else {
					piece.legs[0].points = append([]turnPoint{hold(at, first)}, piece.legs[0].points...)
				}
			}
		}
	case cut:
		// The curve starts or ends where it has no curvature.
		for _, e := range [][2]turnPoint{{all[0], first}, {all[n-1], last}} {
			if e[0].T == e[1].T {
				continue
			}
			kind, run := PlaceUnresolved, w.path(math.Min(e[0].T, e[1].T), math.Max(e[0].T, e[1].T))
			if scale := cmplx.Abs(w.mm(engine.Vec{X: 1}) - w.mm(engine.Vec{})); run < 0.75*e[1].Speed*math.Abs(e[1].T-e[0].T)*scale {
				kind = PlaceCusp
			}
			place(kind, e[0], cmplx.Abs(e[1].x-e[0].x) > w.half)
		}
	}
	piece.legs = append(piece.legs, leg)
	line.pieces = append(line.pieces, piece)
	return nil
}

// thin keeps a leg's two ends and the fewest readings between that leave every
// one dropped within eps of the chord, and within rise of the height it gives
// there, by Douglas–Peucker. It returns the largest distance.
func (l turnLeg) thin(eps, rise, heights float64) ([]turnPoint, float64) {
	p := l.points
	n := len(p)
	along := make([]float64, n)
	for i := 1; i < n; i++ {
		along[i] = along[i-1] + cmplx.Abs(p[i].x-p[i-1].x)
	}
	keep := make([]bool, n)
	keep[0], keep[n-1] = true, true
	worst := 0.0
	stack := [][2]int{{0, n - 1}}
	for len(stack) > 0 {
		a, b := stack[len(stack)-1][0], stack[len(stack)-1][1]
		stack = stack[:len(stack)-1]
		far, at, off := -1.0, -1, 0.0
		for i := a + 1; i < b; i++ {
			d := segmentDistance(p[i].x, p[a].x, p[b].x)
			u := 0.5
			if along[b] > along[a] {
				u = (along[i] - along[a]) / (along[b] - along[a])
			}
			z := math.Abs(p[i].s-p[a].s-u*(p[b].s-p[a].s)) * heights
			if v := math.Max(d/eps, z/rise); v > far {
				far, at = v, i
			}
			off = math.Max(off, d)
		}
		// A loop's chord has no length to follow, and one that turns back on
		// itself is no chord of the curve.
		if at >= 0 && (far > 1 || cmplx.Abs(p[b].x-p[a].x) < 0.5*(along[b]-along[a]) && along[b]-along[a] > eps) {
			keep[at] = true
			stack = append(stack, [2]int{a, at}, [2]int{at, b})
			continue
		}
		worst = math.Max(worst, off)
	}
	var out []turnPoint
	for i, k := range keep {
		if k && (len(out) == 0 || out[len(out)-1].x != p[i].x) {
			out = append(out, p[i])
		}
	}
	return out, worst
}

// strokes are the piece's centerlines inside the disk with a chained stretch
// for each of their segments, whether the disk cut any, and how far they lie
// from the readings.
func (piece *turnPiece) strokes(clip, eps, rise float64) (lines [][]complex128, climbs [][]climbStroke, cut bool, dev float64) {
	var whole []climbStroke
	start := 0 // where the run joined together began
	for _, leg := range piece.legs {
		pts, d := leg.thin(eps, eps, rise)
		dev = math.Max(dev, d)
		if !leg.joined {
			start = len(whole)
		}
		for k := 1; k < len(pts); k++ {
			a, b := pts[k-1], pts[k]
			u := (b.x - a.x) / complex(cmplx.Abs(b.x-a.x), 0)
			whole = append(whole, climbStroke{a: a.x, b: b.x, s0: a.s, s1: b.s, chain: true, m0: u, m1: u, ends: [2]bool{true, true}})
			if n := len(whole); n-1 > start {
				joint(&whole[n-2], &whole[n-1])
			}
		}
	}
	if n := len(whole); piece.closed && n > 2 {
		joint(&whole[n-1], &whole[0])
	}
	var run []complex128
	var up []climbStroke
	flush := func() {
		if len(up) > 0 {
			lines, climbs = append(lines, run), append(climbs, up)
		}
		run, up = nil, nil
	}
	for i, s := range whole {
		if i > 0 && whole[i-1].b != s.a {
			flush()
		}
		parts, off := clipLine([]complex128{s.a, s.b}, clip)
		cut = cut || off
		if len(parts) == 0 {
			flush()
			continue
		}
		t, along := s, (s.b-s.a)/complex(cmplx.Abs(s.b-s.a), 0)
		t.a, t.b = parts[0][0], parts[0][len(parts[0])-1]
		if t.a != s.a {
			flush()
			w, _ := s.between(t.a)
			t.s0, t.m0, t.ends[0], t.cuts[0] = s.progress(w), along, true, true
		}
		if t.b != s.b {
			w, _ := s.between(t.b)
			t.s1, t.m1, t.ends[1], t.cuts[1] = s.progress(w), along, true, true
		}
		if len(run) == 0 {
			run = append(run, t.a)
		}
		run, up = append(run, t.b), append(up, t)
		if t.b != s.b {
			flush()
		}
	}
	flush()
	return lines, climbs, cut, dev
}

// joint lets two stretches meet along the line that halves their angle, unless
// the curve turns back there: then each keeps its own round end. Each measures
// how far the line lies along itself, so its height is even along its middle.
func joint(a, b *climbStroke) {
	u, v := a.m1, b.m0 // free, each stretch's own way
	if dot(u, v) <= 0 {
		return
	}
	m := u + v
	a.m1, b.m0, a.ends[1], b.ends[0] = m/complex(dot(m, u), 0), m/complex(dot(m, v), 0), false, false
}

// turnLines reads every study's curve as the plaque holds it.
func turnLines(q *PlanarSolidRequest, bent []*engine.Bending, full float64, mm func(engine.Vec) complex128, scale, clip float64) ([]*turnLine, error) {
	var out []*turnLine
	left := MaxPlanarPoints
	for i, b := range bent {
		if b == nil {
			continue
		}
		line := &turnLine{member: i}
		line.err, line.unresolved = refinedBound(b.Path)
		line.err *= scale
		line.stopped = b.Path.Stopped
		w := &turnWalk{b: b, mm: mm, reading: q.Climb.Turns, full: full, rise: q.Climb.High - q.Design.Relief,
			clip: clip, half: q.Design.Line / 2, eps: q.Tolerance / 4, left: left}
		var ts []float64
		flush := func() error {
			if len(ts) > 1 {
				if err := w.pieceOf(line, ts); err != nil {
					return err
				}
			}
			ts = nil
			return nil
		}
		for k, p := range b.Path.Points {
			if p == nil {
				if err := flush(); err != nil {
					return nil, err
				}
				continue
			}
			if t := b.T(b.Path.At[k]); len(ts) == 0 || t > ts[len(ts)-1] {
				ts = append(ts, t)
			}
		}
		if err := flush(); err != nil {
			return nil, err
		}
		left = w.left
		line.again = slices.ContainsFunc(out, func(o *turnLine) bool { return o.same(line) })
		out = append(out, line)
	}
	return out, nil
}

// same says whether two members draw one curve at one height.
func (l *turnLine) same(o *turnLine) bool {
	return slices.EqualFunc(l.pieces, o.pieces, func(a, b turnPiece) bool {
		return a.closed == b.closed && slices.EqualFunc(a.legs, b.legs, func(c, d turnLeg) bool {
			return c.joined == d.joined && slices.EqualFunc(c.points, d.points, func(p, r turnPoint) bool { return p.x == r.x && p.s == r.s })
		})
	})
}

// turned reports the curves c holds, from their readings inside the disk.
func (r *ClimbReport) turned(c *climbField, q *PlanarSolidRequest, lines []*turnLine, full, even float64, neutral float64) {
	t := &TurnReport{Reading: q.Climb.Turns, Full: full, Even: even, Automatic: q.Climb.Full == 0, Neutral: neutral, peak: neutral}
	r.Turns = t
	// zero is a curvature that is none: the readings cannot tell it from 0, nor
	// could a print.
	zero := func(p *turnPoint) bool { return p.Flat && math.Abs(*p.Curvature) < 1e-3*full }
	put := func(p *turnPoint) {
		if p == nil {
			for range TurnValues {
				t.Trace = append(t.Trace, math.NaN())
			}
			return
		}
		z := c.top(p.s)
		_, over := c.winner(p.x)
		k := *p.Curvature
		if zero(p) {
			k = 0
		}
		t.Trace = append(t.Trace, real(p.x), imag(p.x), z, over, k, p.T, c.surface(p.x))
		t.peak = math.Max(t.peak, z)
		t.Left, t.Right = math.Max(t.Left, *p.Curvature), math.Min(t.Right, *p.Curvature)
	}
	count := func() int { return len(t.Trace) / TurnValues }
	cut, straight := 0.0, 0.0
	for _, l := range lines {
		if l.again {
			continue
		}
		m := TurnMember{Index: l.member, Trace: [2]int{count(), 0}}
		gap := false
		for _, piece := range l.pieces {
			for _, leg := range piece.legs {
				var last *turnPoint
				for i := range leg.points {
					p := &leg.points[i]
					if cmplx.Abs(p.x) > c.clip {
						last = nil
						continue
					}
					if last == nil && gap {
						put(nil)
					}
					put(p)
					gap = true
					if last != nil {
						d := cmplx.Abs(p.x - last.x)
						t.Length += d
						if math.Min(math.Abs(*p.Curvature), math.Abs(*last.Curvature)) > full*(1+1e-6) {
							cut += d
						}
						if zero(p) && zero(last) {
							straight += d
						}
					}
					last = p
				}
			}
		}
		m.Trace[1] = count()
		t.Members = append(t.Members, m)
		for _, p := range l.places {
			if math.Hypot(p.At[0], p.At[1]) > c.clip {
				continue
			}
			t.Count++
			if len(t.Places) < maxTurnPlaces {
				t.Places = append(t.Places, p)
			}
		}
	}
	if t.Length > 0 {
		t.Cut, t.Straight = cut/t.Length, straight/t.Length
	}
}

// turnChecks are the notes of a curve that rises with its curvature: how much
// of it is cut off at full height, and the places without curvature.
func (r *ClimbReport) turnChecks() []CheckItem {
	t := r.Turns
	var out []CheckItem
	if t.Cut > 0 {
		out = append(out, CheckItem{ID: "turn-cut", Label: "Turns past full height", Evidence: Sampled, Status: StatusWarn, Value: t.Cut, Limit: 0,
			Detail: fmt.Sprintf("%.2g%% of the curve turns more sharply than a radius of %.4g and is cut off level", 100*t.Cut, 1/t.Full),
			Hint:   "Enter a greater curvature at full height to bring it back."})
	}
	if t.Count > 0 {
		counts := map[string]int{}
		open := 0
		for _, p := range t.Places {
			counts[p.Kind]++
			if p.Open {
				open++
			}
		}
		kinds := []struct{ kind, one, many string }{
			{PlaceCusp, "1 cusp", "%d cusps"},
			{PlaceCorner, "1 corner", "%d corners"},
			{PlaceJump, "1 jump in curvature", "%d jumps in curvature"},
			{PlaceUnresolved, "1 unresolved place", "%d unresolved places"},
		}
		var says []string
		for _, k := range kinds {
			switch n := counts[k.kind]; {
			case n == 1:
				says = append(says, k.one)
			case n > 1:
				says = append(says, fmt.Sprintf(k.many, n))
			}
		}
		detail := strings.Join(says, ", ") + ": the curve has no curvature there, and each side keeps its own height"
		if open > 0 {
			detail += fmt.Sprintf("; %d left open", open)
		}
		out = append(out, CheckItem{ID: "turn-places", Label: "Places without a curvature", Evidence: Sampled, Status: StatusWarn, Value: float64(t.Count), Detail: detail})
	}
	return out
}

// bendings are the studies' curves, sampled, and refined under a view when
// there is one; errs names the members that could not be.
func bendings(studies []engine.Request, view *engine.View, errs map[int]string) ([]*engine.Bending, error) {
	out := make([]*engine.Bending, len(studies))
	for i, st := range studies {
		st.View = view
		b, err := engine.ComputeBending(st)
		if err != nil {
			if len(studies) == 1 {
				var fe *engine.FieldError
				if errors.As(err, &fe) {
					return nil, &FieldError{"source.studies.0." + fe.Field, "The study: " + fe.Message}
				}
				return nil, &FieldError{"source.studies.0", "The study: " + err.Error()}
			}
			errs[i] = err.Error()
			continue
		}
		out[i] = b
	}
	return out, nil
}

// prepareTurns places the curves on the plaque and reads them: the disk, asked
// for or automatic, about the curves alone, since they alone are drawn, and
// their lines at the scale it gives.
func (s *PlanarSolid) prepareTurns(q *PlanarSolidRequest, studies []engine.Request, rho, margin float64, errs map[int]string) (lines []*turnLine, full, even float64, err error) {
	plain, err := bendings(studies, nil, errs)
	if err != nil {
		return nil, 0, 0, err
	}
	var framing [][]complex128
	for _, b := range plain {
		if b == nil {
			continue
		}
		var f []complex128
		for _, p := range b.Samples {
			if p != nil {
				f = append(f, complex(p.X, p.Y))
			}
		}
		framing = append(framing, f)
	}
	own, ok := autoDisk(framing)
	if !ok {
		return nil, 0, 0, &FieldError{"source.studies", "The curve draws nothing finite to make a relief of."}
	}
	auto, even := evenTurning(plain, own)
	if auto == 0 {
		return nil, 0, 0, &FieldError{"climb", "Nothing rises here: the curve is straight wherever its curvature is known. Choose another height."}
	}
	full = cmp.Or(q.Climb.Full, auto)
	disk := q.Disk
	if disk == nil {
		own.Radius = rho / ((rho - margin) / own.Radius)
		disk, s.Automatic = &own, true
	}
	s.Disk, s.Scale = *disk, rho/disk.Radius
	clear(errs)
	bent, err := bendings(studies, &engine.View{X0: disk.X - disk.Radius, Y0: disk.Y - disk.Radius, X1: disk.X + disk.Radius, Y1: disk.Y + disk.Radius,
		Radius: q.Tolerance / 2 / s.Scale / refine.Epsilon}, errs)
	if err != nil {
		return nil, 0, 0, err
	}
	mm := func(v engine.Vec) complex128 { return complex((v.X-disk.X)*s.Scale, (v.Y-disk.Y)*s.Scale) }
	lines, err = turnLines(q, bent, full, mm, s.Scale, rho)
	return lines, full, even, err
}

// paths are the curves' pieces as a relief lists them, in the source's units.
func turnPaths(lines []*turnLine, scale float64) []planarPath {
	var out []planarPath
	for _, l := range lines {
		for k := range l.pieces {
			p := planarPath{id: fmt.Sprintf("m%d/curve/%d", l.member, k), role: RoleCurve, member: l.member, err: l.err / scale,
				unresolved: l.unresolved, stopped: l.stopped, turns: &l.pieces[k], again: l.again}
			for _, leg := range l.pieces[k].legs {
				for _, r := range leg.points {
					p.points = append(p.points, complex(r.Point.X, r.Point.Y))
				}
			}
			out = append(out, p)
		}
	}
	return out
}

// strokeBands holds, by place, the stretches whose own bands reach it, in a
// given order, as flatStrokes does for level ones (order.go), whose arithmetic
// stays its own: its borders are pinned to the last bit.
type strokeBands struct {
	x0, cell float64
	n        int
	buckets  [][]int32
}

func newStrokeBands(c *climbField, order []int32) strokeBands {
	f := strokeBands{cell: math.Max(c.half/2, c.radius/300)}
	f.x0 = -c.radius - f.cell
	f.n = int(math.Ceil(2*(c.radius+f.cell)/f.cell)) + 1
	f.buckets = make([][]int32, f.n*f.n)
	at := func(v float64) int { return min(max(int((v-f.x0)/f.cell), 0), f.n-1) }
	reach := c.half + f.cell*math.Sqrt2/2
	for _, k := range order {
		s := c.strokes[k]
		i0, i1 := at(math.Min(real(s.a), real(s.b))-c.half), at(math.Max(real(s.a), real(s.b))+c.half)
		j0, j1 := at(math.Min(imag(s.a), imag(s.b))-c.half), at(math.Max(imag(s.a), imag(s.b))+c.half)
		for j := j0; j <= j1; j++ {
			for i := i0; i <= i1; i++ {
				mid := complex(f.x0+(float64(i)+0.5)*f.cell, f.x0+(float64(j)+0.5)*f.cell)
				if segmentDistance(mid, s.a, s.b) <= reach+1e-9 {
					f.buckets[j*f.n+i] = append(f.buckets[j*f.n+i], k)
				}
			}
		}
	}
	return f
}

// at is what reaches x, nil outside the grid.
func (f *strokeBands) at(x complex128) []int32 {
	i, j := int((real(x)-f.x0)/f.cell), int((imag(x)-f.x0)/f.cell)
	if i < 0 || j < 0 || i >= f.n || j >= f.n {
		return nil
	}
	return f.buckets[j*f.n+i]
}
