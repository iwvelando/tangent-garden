package physical

import "math"

// carry transports the normal u at (x0, t0) to (x1, t1) by the double
// reflection of Wang, Jüttler, Zheng and Liu, as engine3's frames do:
// reflect in the plane bisecting the chord, then in the plane taking the
// reflected tangent to t1. The result is projected onto t1's normal plane
// only to remove rounding.
func carry(u, x0, t0, x1, t1 vec3) vec3 {
	v1 := x1.sub(x0)
	if c1 := v1.dot(v1); c1 > 0 {
		u = u.sub(v1.mul(2 / c1 * v1.dot(u)))
		t0 = t0.sub(v1.mul(2 / c1 * v1.dot(t0)))
	}
	if v2 := t1.sub(t0); v2.dot(v2) > 0 {
		u = u.sub(v2.mul(2 / v2.dot(v2) * v2.dot(u)))
	}
	return u.sub(t1.mul(u.dot(t1))).unit()
}

// turn rotates v about the unit axis by angle (Rodrigues).
func turn(v, axis vec3, angle float64) vec3 {
	s, c := math.Sincos(angle)
	return v.mul(c).add(axis.cross(v).mul(s)).add(axis.mul(axis.dot(v) * (1 - c)))
}

// sweepFrames is the member's rotation-minimizing normal at each sample,
// starting from ref projected onto the first normal plane (or the axis
// least aligned with the tangent when ref is within 10⁻⁶ of it). On a
// closed member the transported normal returns turned by the holonomy α,
// recorded on the member; each frame is turned back by α·s/L, so the frame
// after the last sample is the first one and no twist seam remains.
func sweepFrames(m *member, ref vec3) []vec3 {
	n := len(m.p)
	t0 := m.tan[0]
	u := ref.sub(t0.mul(ref.dot(t0)))
	if u.norm() < 1e-6*ref.norm() || ref.norm() == 0 {
		k := 0
		for j := 1; j < 3; j++ {
			if math.Abs(t0[j]) < math.Abs(t0[k]) {
				k = j
			}
		}
		var axis vec3
		axis[k] = 1
		u = axis.sub(t0.mul(axis.dot(t0)))
	}
	f := make([]vec3, n)
	f[0] = u.unit()
	for i := 1; i < n; i++ {
		f[i] = carry(f[i-1], m.p[i-1], m.tan[i-1], m.p[i], m.tan[i])
	}
	m.holonomy = 0
	if m.closed {
		back := carry(f[n-1], m.p[n-1], m.tan[n-1], m.p[0], m.tan[0])
		m.holonomy = math.Atan2(f[0].cross(back).dot(t0), f[0].dot(back))
		for i := 1; i < n; i++ {
			f[i] = turn(f[i], m.tan[i], -m.holonomy*m.s[i]/m.length)
		}
	}
	return f
}

// sweepSides is the ring's side count: the least multiple of four, at
// least 12, whose inscribed polygon lies within eps of the circle of
// radius r.
func sweepSides(r, eps float64) int {
	n := 12
	if eps < r {
		n = max(n, int(math.Ceil(math.Pi/math.Acos(1-eps/r))))
	}
	return (n + 3) / 4 * 4
}

// sweepMesh builds each member as a polygonal tube of the given sides,
// with hemispherical caps of sides/4 latitude steps on an open member. Its
// vertices lie exactly r from the centerline's samples (the caps' from the
// ends), so the tube is inscribed in the r-neighborhood.
func sweepMesh(ms []*member, r float64, sides int, lim PathLimits) (*Mesh, error) {
	lat := sides / 4
	total := 0
	for _, m := range ms {
		total += 2 * sides * m.segments()
		if !m.closed {
			total += 2 * (2*sides*(lat-1) + sides)
		}
	}
	if total > lim.Triangles {
		return nil, limitError{"triangles"}
	}
	mesh := &Mesh{T: make([]int32, 0, 3*total)}
	for _, m := range ms {
		f := sweepFrames(m, vec3{0, 0, 1})
		ring := func(c, u, v vec3, radius float64) []int32 {
			out := make([]int32, sides)
			for k := range sides {
				s, cs := math.Sincos(2 * math.Pi * float64(k) / float64(sides))
				p := c.add(u.mul(radius * cs)).add(v.mul(radius * s))
				out[k] = int32(len(mesh.V) / 3)
				mesh.V = append(mesh.V, p[0], p[1], p[2])
			}
			return out
		}
		point := func(p vec3) []int32 {
			i := int32(len(mesh.V) / 3)
			mesh.V = append(mesh.V, p[0], p[1], p[2])
			out := make([]int32, sides)
			for k := range out {
				out[k] = i
			}
			return out
		}
		var rings [][]int32
		n := len(m.p)
		capRings := func(end int, sign float64) [][]int32 {
			t, u := m.tan[end].mul(sign), f[end]
			v := m.tan[end].cross(u)
			var out [][]int32
			for j := 1; j < lat; j++ {
				s, c := math.Sincos(math.Pi / 2 * float64(j) / float64(lat))
				out = append(out, ring(m.p[end].add(t.mul(r*s)), u, v, r*c))
			}
			return append(out, point(m.p[end].add(t.mul(r))))
		}
		if !m.closed {
			start := capRings(0, -1)
			for j := len(start) - 1; j >= 0; j-- {
				rings = append(rings, start[j])
			}
		}
		for i := range n {
			rings = append(rings, ring(m.p[i], f[i], m.tan[i].cross(f[i]), r))
		}
		if m.closed {
			rings = append(rings, rings[0])
		} else {
			rings = append(rings, capRings(n-1, 1)...)
		}
		for i := 0; i+1 < len(rings); i++ {
			a, b := rings[i], rings[i+1]
			for k := range sides {
				l := (k + 1) % sides
				if a[k] != a[l] {
					mesh.T = append(mesh.T, a[k], a[l], b[k])
				}
				if b[k] != b[l] {
					mesh.T = append(mesh.T, a[l], b[l], b[k])
				}
			}
		}
	}
	return mesh, nil
}
