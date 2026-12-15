// Package oloid is the oloid's geometry and its rolling contact on a
// fixed floor: the convex hull of two perpendicular unit circles, each
// through the other's center, as a ruled developable surface; the no-slip
// pose of every instant of a rolling cycle; and the strip its contact
// segments sweep on the floor. Lengths are in units of the circles'
// radius. Nothing here reads the interface, the camera or a printer.
//
// # Coordinates
//
// Circle C1 lies in z = 0 about Center1 = (−½, 0, 0); circle C2 lies in
// y = 0 about Center2 = (½, 0, 0). The body's centroid is the origin. A
// ruling joins P1(t) = (−½ + cos t, sin t, 0) on C1 to
// P2(s) = (½ + cos s, 0, sin s) on C2 where both circles share a
// supporting plane: cos s = cos t / (1 − cos t), t ∈ [π/3, 5π/3]. Every
// ruling is √3 long. P1 stays on C1's 240° arc away from C2, P2 on C2's
// arc away from C1; their ends E1± = (0, ±√3/2, 0) and E2± = (0, 0,
// ±√3/2) are the body's four corners, and M1 = (−3/2, 0, 0), M2 = (3/2,
// 0, 0) the arcs' midpoints.
//
// # The cycle
//
// One parameter φ runs once through every ruling. Each unit of φ is a
// sheet, a quarter of the surface, and sheet k is sheet 0 carried by
// Symmetry k times:
//
//	piece 0, φ ∈ [0, 1]: y ≥ 0, z ≥ 0, P1 from E1+ to M1, P2 from M2 to E2+
//	piece 1, φ ∈ [1, 2]: y ≤ 0, z ≥ 0, P1 from M1 to E1−, P2 from E2+ to M2
//	piece 2, φ ∈ [2, 3]: y ≤ 0, z ≤ 0, P1 from E1− to M1, P2 from M2 to E2−
//	piece 3, φ ∈ [3, 4]: y ≥ 0, z ≤ 0, P1 from M1 to E1+, P2 from E2− to M2
//
// At each whole φ one end of the ruling sits at a corner, tangent there to
// its circle, and stops while the other end passes its arc's midpoint.
// On sheet 0, t = π/3 + (2π/3)φ², so that s, and every quantity below, is
// analytic in φ on each sheet: in t itself s has a square-root
// singularity at the corners. The rate of φ along the surface jumps at
// the seams between sheets.
package oloid

import "math"

// Vec is a point or direction in space.
type Vec [3]float64

func sub(a, b Vec) Vec           { return Vec{a[0] - b[0], a[1] - b[1], a[2] - b[2]} }
func add(a, b Vec) Vec           { return Vec{a[0] + b[0], a[1] + b[1], a[2] + b[2]} }
func scale(a Vec, s float64) Vec { return Vec{a[0] * s, a[1] * s, a[2] * s} }
func dot(a, b Vec) float64       { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }
func norm(a Vec) float64         { return math.Sqrt(dot(a, a)) }
func cross(a, b Vec) Vec {
	return Vec{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
}

// The two circles: centers and unit normals of their planes.
var (
	Center1 = Vec{-0.5, 0, 0}
	Normal1 = Vec{0, 0, 1}
	Center2 = Vec{0.5, 0, 0}
	Normal2 = Vec{0, 1, 0}
)

// RulingLength is every ruling's length, √3.
var RulingLength = math.Sqrt(3)

// Support is the body's support function, the largest n·x over the two
// circles in closed form: a circle of center c and unit plane normal k
// reaches n·c + |n − (n·k)k| in the direction n.
func Support(n Vec) float64 {
	return math.Max(dot(n, Center1)+math.Hypot(n[0], n[1]), dot(n, Center2)+math.Hypot(n[0], n[2]))
}

// Ruling is the segment of the surface at one φ, with what the rolling
// contact needs of it. Derivatives are with respect to φ.
type Ruling struct {
	Phi   float64 `json:"phi"`
	Piece int     `json:"piece"`
	// T and S are the angles of P1 on C1 and P2 on C2; Sheet is the sign
	// of P2's z.
	T     float64 `json:"t"`
	S     float64 `json:"s"`
	Sheet int     `json:"sheet"`
	// P1 on C1 and P2 on C2; T1 and T2 their circles' unit tangents in the
	// direction of increasing t and s; DT and DS the rates dt/dφ, ds/dφ.
	P1, P2, T1, T2 Vec
	DT, DS         float64
	// Dir is the unit direction from P1 to P2, Normal the supporting
	// plane's outward unit normal, and W = Normal × Dir, the frame's third
	// axis, in the plane.
	Dir, Normal, W Vec
	// Kappa is the rate at which Dir turns within the plane, d(Dir)/dφ·W.
	// A and B are P1's velocity along Dir and W.
	Kappa, A, B float64
}

const third = math.Pi / 3

// RulingAt evaluates the ruling at φ, taken modulo 4.
func RulingAt(phi float64) Ruling {
	f := math.Mod(phi, 4)
	if f < 0 {
		f += 4
	}
	k := int(f)
	if k > 3 {
		k = 3
	}
	r := rulingIn(k, f-float64(k))
	r.Phi = phi
	return r
}

// rulingIn evaluates piece k at u ∈ [0, 1], so that a piece's end is
// evaluated as that piece's, never its neighbor's. Piece k is S^k of piece
// 0, Symmetry applied k times: the four sheets are congruent, and rulingIn
// at (k, u) is S^k of the ruling at (0, u). An odd power exchanges the
// circles, so it exchanges the ends too.
func rulingIn(k int, u float64) Ruling {
	p1, p2, dp1, dp2 := sheetZero(u)
	m := symmetryPower[k&3]
	if k&1 == 1 {
		p1, p2, dp1, dp2 = p2, p1, dp2, dp1
	}
	p1, p2, dp1, dp2 = m.Turn(p1), m.Turn(p2), m.Turn(dp1), m.Turn(dp2)
	r := Ruling{Piece: k & 3, P1: p1, P2: p2}
	r.T = math.Atan2(p1[1], p1[0]+0.5)
	if r.T < 0 {
		r.T += 2 * math.Pi
	}
	r.S = math.Atan2(p2[2], p2[0]-0.5)
	r.Sheet = 1
	if k&3 >= 2 {
		r.Sheet = -1
	}
	r.T1 = Vec{-math.Sin(r.T), math.Cos(r.T), 0}
	r.T2 = Vec{-math.Sin(r.S), 0, math.Cos(r.S)}
	r.DT, r.DS = dot(dp1, r.T1), dot(dp2, r.T2)
	diff := sub(p2, p1)
	l := norm(diff)
	r.Dir = scale(diff, 1/l)
	// The plane holds both tangents and the ruling; at a corner the ruling
	// runs along one circle's tangent, so take the other.
	n1, n2 := cross(r.T1, r.Dir), cross(r.T2, r.Dir)
	n := n1
	if dot(n2, n2) > dot(n1, n1) {
		n = n2
	}
	n = scale(n, 1/norm(n))
	if dot(n, p1) < 0 {
		n = scale(n, -1)
	}
	r.Normal = n
	r.W = cross(n, r.Dir)
	dd := scale(sub(dp2, dp1), 1/l)
	r.Kappa = dot(dd, r.W)
	r.A, r.B = dot(dp1, r.Dir), dot(dp1, r.W)
	return r
}

// sheetZero is piece 0 at u ∈ [0, 1]: P1, P2 and their velocities. Its
// corner end is P1 at E1+ (u = 0); t = π/3 + (2π/3)u².
func sheetZero(u float64) (p1, p2, dp1, dp2 Vec) {
	const span = 2 * math.Pi / 3
	t := third + span*u*u
	dt := 2 * span * u
	c, st := math.Cos(t), math.Sin(t)
	cs := math.Min(1, c/(1-c))
	// 1 − cs² = u²Q², written so nothing cancels at the corner:
	// 1 − 2cos t = 4 sin((t + π/3)/2) sin(span u²/2).
	g := math.Sin((t + third) / 2)
	x := span * u * u / 2
	sinc := 1 - x*x/6
	if x > 1e-4 {
		sinc = math.Sin(x) / x
	}
	q := math.Sqrt(2 * g * span * sinc * (1 + cs) / (1 - c))
	ss := u * q
	// sin s · ds = sin t · dt / (1 − cos t)², with sin s = u·q and dt
	// carrying the factor u.
	ds := st * 2 * span / ((1 - c) * (1 - c) * q)
	p1, p2 = Vec{-0.5 + c, st, 0}, Vec{0.5 + cs, 0, ss}
	dp1, dp2 = Vec{-st * dt, c * dt, 0}, Vec{-ss * ds, 0, cs * ds}
	return
}

// symmetryPower holds S^k, k = 0 … 3.
var symmetryPower = [4]Pose{
	{R: [9]float64{1, 0, 0, 0, 1, 0, 0, 0, 1}},
	{R: [9]float64{-1, 0, 0, 0, 0, -1, 0, 1, 0}},
	{R: [9]float64{1, 0, 0, 0, -1, 0, 0, 0, -1}},
	{R: [9]float64{-1, 0, 0, 0, 0, 1, 0, -1, 0}},
}

// Symmetry is the oloid's rotoreflection (x, y, z) ↦ (−x, −z, y): a
// quarter turn about the x axis and a reflection in x = 0. It carries the
// ruling at φ to the ruling at φ + 1, C1 to C2 and C2 to C1, with the
// direction of travel kept. Its square is a half turn about the x axis,
// carrying φ to φ + 2.
var Symmetry = Pose{R: [9]float64{-1, 0, 0, 0, 0, -1, 0, 1, 0}}
