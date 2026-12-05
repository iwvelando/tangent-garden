package physical

import "math"

// Sphere is a bowl's design sphere, of radius R millimeters: the sphere
// at the bottom of the relief, where its widths and gaps are narrowest
// (docs/mathematics.md, Printable lace bowls). Planar coordinates P are
// 2R·u, u the normalized disk, and the inverse stereographic map
//
//	n(u) = (2u, 1 − |u|²) / (1 + |u|²)
//
// carries them to the upper hemisphere: the center to the pole, the
// circle |P| = 2R to the equator. The map is conformal, with 1/(1+|u|²)
// finished millimeters per planar millimeter, so planar lengths are never
// shorter than the finished ones.
type Sphere struct{ R float64 }

// Unit is P's image on the unit sphere.
func (s Sphere) Unit(p complex128) vec3 {
	x, y := real(p)/(2*s.R), imag(p)/(2*s.R)
	q := x*x + y*y
	return vec3{2 * x / (1 + q), 2 * y / (1 + q), (1 - q) / (1 + q)}
}

// Radial is the geodesic distance, in millimeters on the design sphere,
// from the pole to a point at planar radius r; Planar is its inverse.
func (s Sphere) Radial(r float64) float64  { return 2 * s.R * math.Atan(r/(2*s.R)) }
func (s Sphere) Planar(rh float64) float64 { return 2 * s.R * math.Tan(rh/(2*s.R)) }

// Factor is the finished length of a planar millimeter at P.
func (s Sphere) Factor(p complex128) float64 {
	x, y := real(p)/(2*s.R), imag(p)/(2*s.R)
	return 1 / (1 + x*x + y*y)
}

// angle is the angle between unit vectors, accurate at every size.
func angle(a, b vec3) float64 { return math.Atan2(a.cross(b).norm(), a.dot(b)) }

// sphereArc is a stroke's image on the unit sphere: stereographic maps
// carry circles and lines to circles, so it is an arc from a to b of the
// circle at angle α about the axis n, turning through span from a about
// n. A stroke too short for its circle is its point a.
type sphereArc struct {
	a, b      vec3
	n, e1, e2 vec3
	alpha     float64
	span      float64
	point     bool
}

// arc maps a stroke to the unit sphere through its ends and midpoint.
func (s Sphere) arc(st Stroke) sphereArc {
	a, b, m := s.Unit(st.A), s.Unit(st.B), s.Unit(midpoint(st))
	out := sphereArc{a: a, b: b}
	n := m.sub(a).cross(b.sub(a))
	l := n.norm()
	if !(l > 0) || b.sub(a).norm() < 1e-13 {
		out.point = true
		return out
	}
	n = vec3{n[0] / l, n[1] / l, n[2] / l}
	d := n.dot(a)
	if d < 0 {
		n, d = vec3{-n[0], -n[1], -n[2]}, -d
	}
	// The in-plane frame, from a's offset from the circle's center d·n.
	e := a.sub(vec3{d * n[0], d * n[1], d * n[2]})
	r := e.norm()
	out.n, out.alpha = n, math.Atan2(r, d)
	out.e1 = vec3{e[0] / r, e[1] / r, e[2] / r}
	out.e2 = n.cross(out.e1)
	phase := func(x vec3) float64 {
		p := math.Atan2(x.dot(out.e2), x.dot(out.e1))
		if p < 0 {
			p += 2 * math.Pi
		}
		return p
	}
	pm, pb := phase(m), phase(b)
	if pm > pb {
		// The arc runs the other way about n: turn the frame over.
		out.e2 = vec3{-out.e2[0], -out.e2[1], -out.e2[2]}
		pb = 2*math.Pi - pb
	}
	out.span = pb
	return out
}

// distance is the angle from the unit vector x to the arc: to the
// nearest point of its circle when that point lies on the arc, else to
// the nearer end.
func (c sphereArc) distance(x vec3) float64 {
	if c.point {
		return angle(x, c.a)
	}
	px, py := x.dot(c.e1), x.dot(c.e2)
	if px != 0 || py != 0 {
		p := math.Atan2(py, px)
		if p < 0 {
			p += 2 * math.Pi
		}
		if p <= c.span {
			return math.Abs(angle(x, c.n) - c.alpha)
		}
	}
	return math.Min(angle(x, c.a), angle(x, c.b))
}

// distanceFromPole is a stroke's least geodesic distance from the pole,
// in millimeters: its nearest planar point is nearest on the sphere too,
// since the map's polar angle grows with the planar radius.
func (s Sphere) distanceFromPole(st Stroke) float64 { return s.Radial(st.Distance(0)) }

// farthestFromPole is a stroke's greatest geodesic distance from the pole.
func (s Sphere) farthestFromPole(st Stroke) float64 { return s.Radial(farthest(st)) }
