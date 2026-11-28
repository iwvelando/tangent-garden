// Package threebody integrates the Newtonian problem of three point masses,
// G = 1, as one coupled system, in the plane or in space: positions then
// velocities, body by body, twelve state components in the plane and
// eighteen in space. It is the history behind the three-body study
// (docs/mathematics.md#three-bodies) and its spatial research
// (docs/mathematics.md#three-bodies-in-space).
//
// The driver is written for any small number of bodies so the analytic
// two-body (Kepler) problem can test it; requests admit exactly three.
package threebody

import "math"

// system is the gravitational field of n point masses in d = 2 or 3
// dimensions. The pair table lists every unordered pair once, (1,2),
// (1,3), (2,3) for three bodies, and each pair contributes equal and
// opposite accelerations. Body i's position is y[d·i : d·i+d] and its
// velocity y[d·n+d·i : …]; in the plane this is the planar layout.
//
// The spatial arithmetic adds each z term after the planar expression,
// never inside it, so a state with every z coordinate and velocity zero
// steps bit for bit as the planar system does on the same build: a z of
// zero adds exactly nothing, and math.Hypot(h, 0) is h.
type system struct {
	n, d  int
	m     []float64
	pairs [][2]int
}

func newSystem(m []float64) *system { return newSystemIn(2, m) }

func newSystemIn(d int, m []float64) *system {
	s := &system{n: len(m), d: d, m: append([]float64{}, m...)}
	for i := 0; i < s.n; i++ {
		for j := i + 1; j < s.n; j++ {
			s.pairs = append(s.pairs, [2]int{i, j})
		}
	}
	return s
}

// norm is the length of a d-vector: math.Hypot in the plane, and in space
// the planar length's hypot with z.
func norm(d int, x, y, z float64) float64 {
	h := math.Hypot(x, y)
	if d == 3 {
		h = math.Hypot(h, z)
	}
	return h
}

// z is component 2 of the d-vector at y[at], 0 in the plane.
func z(d int, y []float64, at int) float64 {
	if d == 3 {
		return y[at+2]
	}
	return 0
}

// separation is the distance between bodies i and j.
func (s *system) separation(y []float64, i, j int) float64 {
	d := s.d
	a, b := d*i, d*j
	return norm(d, y[b]-y[a], y[b+1]-y[a+1], z(d, y, b)-z(d, y, a))
}

// accel writes the accelerations of the positions in y (the first d·n
// components) into a, and reports whether every one is finite.
func (s *system) accel(y, a []float64) bool {
	d := s.d
	for q := range a[:d*s.n] {
		a[q] = 0
	}
	for _, p := range s.pairs {
		i, j := d*p[0], d*p[1]
		mi, mj := s.m[p[0]], s.m[p[1]]
		dx, dy := y[j]-y[i], y[j+1]-y[i+1]
		r2 := dx*dx + dy*dy
		var dz float64
		if d == 3 {
			dz = y[j+2] - y[i+2]
			r2 += dz * dz
		}
		inv := 1 / (r2 * math.Sqrt(r2))
		a[i] += mj * dx * inv
		a[i+1] += mj * dy * inv
		a[j] -= mi * dx * inv
		a[j+1] -= mi * dy * inv
		if d == 3 {
			a[i+2] += mj * dz * inv
			a[j+2] -= mi * dz * inv
		}
	}
	for _, v := range a[:d*s.n] {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return false
		}
	}
	return true
}

// deriv is the first-order system: positions move with the velocities, and
// velocities with the accelerations.
func (s *system) deriv(_ float64, y, out []float64) {
	k := s.d * s.n
	copy(out[:k], y[k:2*k])
	s.accel(y, out[k:2*k])
}

// energy is the kinetic plus potential energy.
func (s *system) energy(y []float64) float64 {
	d, k := s.d, s.d*s.n
	e := 0.0
	for i, m := range s.m {
		vx, vy := y[k+d*i], y[k+d*i+1]
		v2 := vx*vx + vy*vy
		if d == 3 {
			vz := y[k+d*i+2]
			v2 += vz * vz
		}
		e += m * v2 / 2
	}
	for _, p := range s.pairs {
		e -= s.m[p[0]] * s.m[p[1]] / s.separation(y, p[0], p[1])
	}
	return e
}

// momentum is the total linear momentum, z = 0 in the plane.
func (s *system) momentum(y []float64) [3]float64 {
	d, k := s.d, s.d*s.n
	var p [3]float64
	for i, m := range s.m {
		p[0] += m * y[k+d*i]
		p[1] += m * y[k+d*i+1]
		if d == 3 {
			p[2] += m * y[k+d*i+2]
		}
	}
	return p
}

// angular is the total angular momentum about the origin, Σ m r × v. In
// the plane only its z component, Σ m (x v_y − y v_x), is nonzero.
func (s *system) angular(y []float64) [3]float64 {
	d, k := s.d, s.d*s.n
	var l [3]float64
	for i, m := range s.m {
		x, yy, vx, vy := y[d*i], y[d*i+1], y[k+d*i], y[k+d*i+1]
		l[2] += m * (x*vy - yy*vx)
		if d == 3 {
			zz, vz := y[d*i+2], y[k+d*i+2]
			l[0] += m * (yy*vz - zz*vy)
			l[1] += m * (zz*vx - x*vz)
		}
	}
	return l
}

// center is the center of mass, for a total mass of 1 or not.
func (s *system) center(y []float64) [3]float64 {
	d := s.d
	var c [3]float64
	total := 0.0
	for i, m := range s.m {
		c[0] += m * y[d*i]
		c[1] += m * y[d*i+1]
		if d == 3 {
			c[2] += m * y[d*i+2]
		}
		total += m
	}
	return [3]float64{c[0] / total, c[1] / total, c[2] / total}
}

// closest is the smallest pair separation and its index in the pair table.
func (s *system) closest(y []float64) (float64, int) {
	best, at := math.Inf(1), -1
	for k, p := range s.pairs {
		if r := s.separation(y, p[0], p[1]); r < best || at < 0 {
			best, at = r, k
		}
	}
	return best, at
}
