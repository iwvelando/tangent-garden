package physical

import (
	"math"
	"slices"
)

// measureRays measures a closed mesh along each face's normal, from the
// face's center up to reach: inward to the next face (the local wall) and
// outward to the next face (the gap to the next part). Faces that share a
// vertex with the face are not hits. Edge-wall faces (kind 2) neither
// measure nor stop a wall, which is the band's thickness from wall to
// wall; they do measure and stop gaps. Where two parts of a smooth
// surface come closest, the segment between them is normal to both, so
// the face rays find it; at a band's rim, a corner, it need not be, so
// each rim vertex also casts a fan of five gap rays across its corner,
// from its wall's normal to its edge wall's. report is called for every
// measured wall ("wall") and gap ("gap"). The ray-triangle tests count
// against limit; past it the measurement stops, unresolved.
func measureRays(m *Mesh, kinds []int8, reach float64, limit int, report func(kind string, at vec3, d float64)) (wall, gap SurfaceMeasure, tests int, unresolved bool) {
	wall.Reach, gap.Reach = reach, reach
	wall.Min, gap.Min = math.Inf(1), math.Inf(1)
	nt := len(m.T) / 3
	if nt == 0 {
		return
	}
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	for i := 0; i < len(m.V); i += 3 {
		for k := range 3 {
			lo[k] = math.Min(lo[k], m.V[i+k])
		}
	}
	cs := reach / 2
	cell := func(x float64, k int) int64 { return int64(math.Floor((x - lo[k]) / cs)) }
	key := func(i, j, k int64) uint64 { return uint64(i)<<42 | uint64(j)<<21 | uint64(k) }
	type entry struct {
		key uint64
		t   int32
	}
	var entries []entry
	centers := make([]vec3, nt)
	normals := make([]vec3, nt)
	for t := range nt {
		a, b, c := m.vertex(m.T[3*t]), m.vertex(m.T[3*t+1]), m.vertex(m.T[3*t+2])
		centers[t] = a.add(b).add(c).mul(1.0 / 3)
		n := b.sub(a).cross(c.sub(a))
		if l := n.norm(); l > 0 {
			normals[t] = n.mul(1 / l)
		}
		var i0, i1 [3]int64
		for k := range 3 {
			i0[k] = cell(math.Min(a[k], math.Min(b[k], c[k])), k)
			i1[k] = cell(math.Max(a[k], math.Max(b[k], c[k])), k)
		}
		for i := i0[0]; i <= i1[0]; i++ {
			for j := i0[1]; j <= i1[1]; j++ {
				for k := i0[2]; k <= i1[2]; k++ {
					entries = append(entries, entry{key(i, j, k), int32(t)})
				}
			}
		}
	}
	slices.SortFunc(entries, func(x, y entry) int {
		if x.key != y.key {
			if x.key < y.key {
				return -1
			}
			return 1
		}
		return int(x.t - y.t)
	})
	keys := make([]uint64, len(entries))
	for i, e := range entries {
		keys[i] = e.key
	}
	var castFrom func(o, d vec3, skip func(int) bool, walls bool) float64
	shares := func(s, t int) bool {
		for a := range 3 {
			for b := range 3 {
				if m.T[3*s+a] == m.T[3*t+b] {
					return true
				}
			}
		}
		return false
	}
	cast := func(t int, d vec3, walls bool) float64 {
		return castFrom(centers[t], d, func(s int) bool { return s == t || shares(s, t) }, walls)
	}
	castFrom = func(o, d vec3, skip func(int) bool, walls bool) float64 {
		e := o.add(d.mul(reach))
		best := math.Inf(1)
		var i0, i1 [3]int64
		for k := range 3 {
			i0[k] = cell(math.Min(o[k], e[k]), k)
			i1[k] = cell(math.Max(o[k], e[k]), k)
		}
		for i := i0[0]; i <= i1[0]; i++ {
			for j := i0[1]; j <= i1[1]; j++ {
				for k := i0[2]; k <= i1[2]; k++ {
					at, _ := slices.BinarySearch(keys, key(i, j, k))
					for ; at < len(keys) && keys[at] == key(i, j, k); at++ {
						s := int(entries[at].t)
						if walls && kinds[s] == 2 || skip(s) {
							continue
						}
						tests++
						if h := rayHit(o, d, m, s); h > 1e-9 && h < best {
							best = h
						}
					}
				}
			}
		}
		return best
	}
	// The rims' corners: each vertex of an edge-wall face, with the mean
	// normal of its wall faces and of its edge-wall faces.
	type corner struct{ wall, edge vec3 }
	corners := map[int32]*corner{}
	for t := range nt {
		if kinds[t] != 2 {
			continue
		}
		for k := range 3 {
			v := m.T[3*t+k]
			if corners[v] == nil {
				corners[v] = &corner{}
			}
		}
	}
	for t := range nt {
		for k := range 3 {
			if c := corners[m.T[3*t+k]]; c != nil {
				if kinds[t] == 2 {
					c.edge = c.edge.add(normals[t])
				} else {
					c.wall = c.wall.add(normals[t])
				}
			}
		}
	}
	rim := make([]int32, 0, len(corners))
	for v := range corners {
		rim = append(rim, v)
	}
	slices.Sort(rim)
	for _, v := range rim {
		c := corners[v]
		w, e := c.wall, c.edge
		if w.norm() == 0 || e.norm() == 0 {
			continue
		}
		w, e = w.mul(1/w.norm()), e.mul(1/e.norm())
		o := m.vertex(v)
		touches := func(s int) bool { return m.T[3*s] == v || m.T[3*s+1] == v || m.T[3*s+2] == v }
		for k := range 5 {
			if tests > limit {
				break
			}
			phi := float64(k) * math.Pi / 8
			d := w.mul(math.Cos(phi)).add(e.mul(math.Sin(phi)))
			if l := d.norm(); l > 0 {
				d = d.mul(1 / l)
			}
			gap.Rays++
			if h := castFrom(o, d, touches, false); h <= reach {
				report("gap", o, h)
				if h < gap.Min {
					gap.Min, gap.At, gap.Found = h, o, true
				}
			}
		}
	}
	for t := range nt {
		if tests > limit {
			unresolved = true
			break
		}
		if normals[t] == (vec3{}) {
			continue
		}
		if kinds[t] != 2 {
			wall.Rays++
			if d := cast(t, normals[t].mul(-1), true); d <= reach {
				report("wall", centers[t], d)
				if d < wall.Min {
					wall.Min, wall.At, wall.Found = d, centers[t], true
				}
			}
		}
		gap.Rays++
		if d := cast(t, normals[t], false); d <= reach {
			report("gap", centers[t], d)
			if d < gap.Min {
				gap.Min, gap.At, gap.Found = d, centers[t], true
			}
		}
	}
	if !wall.Found {
		wall.Min = reach
	}
	if !gap.Found {
		gap.Min = reach
	}
	return
}

// rayHit is the distance along the unit direction d from o to triangle s,
// or +Inf when the ray misses it (Möller–Trumbore).
func rayHit(o, d vec3, m *Mesh, s int) float64 {
	a, b, c := m.vertex(m.T[3*s]), m.vertex(m.T[3*s+1]), m.vertex(m.T[3*s+2])
	e1, e2 := b.sub(a), c.sub(a)
	p := d.cross(e2)
	det := e1.dot(p)
	if math.Abs(det) < 1e-18 {
		return math.Inf(1)
	}
	inv := 1 / det
	tv := o.sub(a)
	u := tv.dot(p) * inv
	if u < 0 || u > 1 {
		return math.Inf(1)
	}
	q := tv.cross(e1)
	v := d.dot(q) * inv
	if v < 0 || u+v > 1 {
		return math.Inf(1)
	}
	return e2.dot(q) * inv
}
