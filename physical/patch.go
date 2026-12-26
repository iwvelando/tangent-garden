package physical

import (
	"math"
	"math/cmplx"
)

// patch is a triangulated piece of a plan that takes points inside it: the
// triangles Triangulate fills it with, kept Delaunay by edge flips as points
// come, except along its border and the sides held. The border is never cut,
// so neighbors keep sharing it.
type patch struct {
	pts  []complex128
	tris [][3]int32
	// next is the triangle across each side, from corner k to the next, −1
	// at the border.
	next [][3]int32
	held map[[2]int32]bool
	// apart is how near a point may come to another, or to a side that may
	// not be cut.
	apart float64
	last  int32 // where the last point fell
}

func newPatch(pts []complex128, tris [][3]int32, apart float64) *patch {
	m := &patch{pts: pts, tris: tris, next: make([][3]int32, len(tris)), held: map[[2]int32]bool{}, apart: apart}
	side := make(map[[2]int32]int32, 3*len(tris))
	for i, t := range tris {
		for k := range 3 {
			side[[2]int32{t[k], t[(k+1)%3]}] = int32(i)
		}
	}
	for i, t := range tris {
		for k := range 3 {
			m.next[i][k] = -1
			if j, ok := side[[2]int32{t[(k+1)%3], t[k]}]; ok {
				m.next[i][k] = j
			}
		}
	}
	return m
}

func sideKey(a, b int32) [2]int32 { return [2]int32{min(a, b), max(a, b)} }

// fixed says whether side k of triangle t may not be flipped or cut.
func (m *patch) fixed(t int32, k int) bool {
	return m.next[t][k] < 0 || m.held[sideKey(m.tris[t][k], m.tris[t][(k+1)%3])]
}

// find is the triangle that holds x, or −1 outside the patch.
func (m *patch) find(x complex128) int32 {
	t := m.last
	for range 4*len(m.tris) + 8 {
		out := -1
		worst := 0.0
		for k := range 3 {
			a, b := m.pts[m.tris[t][k]], m.pts[m.tris[t][(k+1)%3]]
			if d := cross(b-a, x-a) / cmplx.Abs(b-a); d < worst {
				worst, out = d, k
			}
		}
		if out < 0 {
			return t
		}
		if m.next[t][out] < 0 {
			break // round a corner of the border, perhaps
		}
		t = m.next[t][out]
	}
	for i, t := range m.tris {
		a, b, c := m.pts[t[0]], m.pts[t[1]], m.pts[t[2]]
		if cross(b-a, x-a) >= 0 && cross(c-b, x-b) >= 0 && cross(a-c, x-c) >= 0 {
			return int32(i)
		}
	}
	return -1
}

// add puts a point in and returns it, or the one already beside it, or −1
// where it lies outside or against a side that may not be cut.
func (m *patch) add(x complex128) int32 {
	t := m.find(x)
	if t < 0 {
		return -1
	}
	m.last = t
	near, on := -1, math.Inf(1)
	for k := range 3 {
		if v := m.tris[t][k]; cmplx.Abs(m.pts[v]-x) < m.apart {
			return v
		}
		a, b := m.pts[m.tris[t][k]], m.pts[m.tris[t][(k+1)%3]]
		if d := cross(b-a, x-a) / cmplx.Abs(b-a); d < on {
			near, on = k, d
		}
	}
	if on < m.apart {
		if m.fixed(t, near) {
			if m.next[t][near] < 0 || on > 1e-9 {
				return -1
			}
			// On a held side, which stays held in two.
		}
		// The point across may be the one beside it.
		if u := m.next[t][near]; u >= 0 {
			for _, v := range m.tris[u] {
				if cmplx.Abs(m.pts[v]-x) < m.apart {
					return v
				}
			}
		}
	}
	m.pts = append(m.pts, x)
	v := int32(len(m.pts) - 1)
	if on < 1e-3*m.apart {
		m.cut(t, near, v)
	} else {
		m.fan(t, v)
	}
	return v
}

// point says triangle t's side toward u is now toward w.
func (m *patch) point(t, u, w int32) {
	if t < 0 {
		return
	}
	for k := range 3 {
		if m.next[t][k] == u {
			m.next[t][k] = w
			return
		}
	}
}

func (m *patch) push(t [3]int32, n [3]int32) int32 {
	m.tris, m.next = append(m.tris, t), append(m.next, n)
	return int32(len(m.tris) - 1)
}

// fan joins v, inside t, to its corners.
func (m *patch) fan(t, v int32) {
	a, b, c := m.tris[t][0], m.tris[t][1], m.tris[t][2]
	n := m.next[t]
	u := m.push([3]int32{b, c, v}, [3]int32{n[1], -1, t})
	w := m.push([3]int32{c, a, v}, [3]int32{n[2], t, u})
	m.next[u][1] = w
	m.tris[t], m.next[t] = [3]int32{a, b, v}, [3]int32{n[0], u, w}
	m.point(n[1], t, u)
	m.point(n[2], t, w)
	for _, i := range [3]int32{t, u, w} {
		m.legal(i, 0)
	}
}

// cut puts v on side k of t and joins it to the corners across.
func (m *patch) cut(t int32, k int, v int32) {
	u := m.next[t][k]
	a, b, c := m.tris[t][k], m.tris[t][(k+1)%3], m.tris[t][(k+2)%3]
	n1, n2 := m.next[t][(k+1)%3], m.next[t][(k+2)%3]
	if key := sideKey(a, b); m.held[key] {
		delete(m.held, key)
		m.held[sideKey(a, v)], m.held[sideKey(v, b)] = true, true
	}
	// Triangle u is b, a, d.
	j := 0
	for m.tris[u][j] != b {
		j++
	}
	d := m.tris[u][(j+2)%3]
	n3, n4 := m.next[u][(j+1)%3], m.next[u][(j+2)%3]
	// t: c, a, v; w: b, c, v; u: a, d, v; y: d, b, v.
	w := m.push([3]int32{b, c, v}, [3]int32{n1, t, -1})
	y := m.push([3]int32{d, b, v}, [3]int32{n4, w, u})
	m.next[w][2] = y
	m.tris[t], m.next[t] = [3]int32{c, a, v}, [3]int32{n2, u, w}
	m.tris[u], m.next[u] = [3]int32{a, d, v}, [3]int32{n3, y, t}
	m.point(n1, t, w)
	m.point(n4, u, y)
	for _, i := range [4]int32{t, w, u, y} {
		m.legal(i, 0)
	}
}

// flip turns side k of t to the quadrilateral's other diagonal, when both new
// triangles still turn left. Afterward t is c, a, d and its neighbor d, b, c.
func (m *patch) flip(t int32, k int) bool {
	u := m.next[t][k]
	a, b, c := m.tris[t][k], m.tris[t][(k+1)%3], m.tris[t][(k+2)%3]
	j := 0
	for m.tris[u][j] != b {
		j++
	}
	d := m.tris[u][(j+2)%3]
	pa, pb, pc, pd := m.pts[a], m.pts[b], m.pts[c], m.pts[d]
	least := 1e-9 * dot(pd-pc, pd-pc)
	if cross(pa-pc, pd-pc) <= least || cross(pb-pd, pc-pd) <= least {
		return false
	}
	bc, ca := m.next[t][(k+1)%3], m.next[t][(k+2)%3]
	ad, db := m.next[u][(j+1)%3], m.next[u][(j+2)%3]
	m.tris[t], m.next[t] = [3]int32{c, a, d}, [3]int32{ca, ad, u}
	m.tris[u], m.next[u] = [3]int32{d, b, c}, [3]int32{db, bc, t}
	m.point(bc, t, u)
	m.point(ad, u, t)
	return true
}

// legal flips side k of t, and those it uncovers, until each is Delaunay.
func (m *patch) legal(t int32, k int) {
	type side struct{ a, b, t int32 }
	stack := []side{{m.tris[t][k], m.tris[t][(k+1)%3], t}}
	for limit := 1000; len(stack) > 0 && limit > 0; limit-- {
		s := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		t, k := s.t, -1
		for i := range 3 {
			if m.tris[t][i] == s.a && m.tris[t][(i+1)%3] == s.b {
				k = i
			}
		}
		if k < 0 || m.fixed(t, k) {
			continue
		}
		u := m.next[t][k]
		var d int32
		for _, v := range m.tris[u] {
			if v != s.a && v != s.b {
				d = v
			}
		}
		if incircle(m.pts[s.a], m.pts[s.b], m.pts[m.tris[t][(k+2)%3]], m.pts[d]) <= 1e-12 || !m.flip(t, k) {
			continue
		}
		// The two sides of the quadrilateral across from the new point.
		stack = append(stack, side{m.tris[t][1], m.tris[t][2], t}, side{m.tris[u][0], m.tris[u][1], u})
	}
}

// hold makes the straight line from a to b a side of the triangles, by flips,
// and keeps it. It gives up at a border or a side already held.
func (m *patch) hold(a, b int32) bool {
	key := sideKey(a, b)
	pa, pb := m.pts[a], m.pts[b]
	// A triangle at a, by a walk to it.
	start := int32(-1)
	var around []int32
	for i, t := range m.tris {
		for k := range 3 {
			if t[k] == a {
				if t[(k+1)%3] == b || t[(k+2)%3] == b {
					m.held[key] = true
					return true
				}
				around = append(around, int32(i))
			}
		}
	}
	first := 0
	for _, i := range around {
		t := m.tris[i]
		k := 0
		for t[k] != a {
			k++
		}
		p, q := m.pts[t[(k+1)%3]], m.pts[t[(k+2)%3]]
		if cross(p-pa, pb-pa) > 0 && cross(q-pa, pb-pa) < 0 {
			start, first = i, (k+1)%3
		}
	}
	if start < 0 {
		return false
	}
	// The sides crossed on the way.
	type side struct{ a, b int32 }
	var crossed []side
	for t, k := start, first; ; {
		if m.fixed(t, k) {
			return false
		}
		s := side{m.tris[t][k], m.tris[t][(k+1)%3]}
		crossed = append(crossed, s)
		if len(crossed) > 200 {
			return false
		}
		u := m.next[t][k]
		j := 0
		for m.tris[u][j] != s.b {
			j++
		}
		d := m.tris[u][(j+2)%3]
		if d == b {
			break
		}
		// Side j runs from s.b to s.a; leave by the one the line meets.
		switch side := cross(pb-pa, m.pts[d]-pa); {
		case math.Abs(side) <= 1e-12*dot(pb-pa, pb-pa):
			return false
		case side > 0:
			// d is left of the line, as s.b is: on through a to d.
			k = (j + 1) % 3
		default:
			k = (j + 2) % 3
		}
		t = u
	}
	across := func(p, q int32) bool {
		if p == a || p == b || q == a || q == b {
			return false
		}
		return cross(pb-pa, m.pts[p]-pa) > 0 != (cross(pb-pa, m.pts[q]-pa) > 0)
	}
	for limit := 50 * len(crossed); len(crossed) > 0; limit-- {
		if limit == 0 {
			return false
		}
		s := crossed[0]
		crossed = crossed[1:]
		t, k := m.side(s.a, s.b)
		if t < 0 {
			continue
		}
		if !m.flip(t, k) {
			crossed = append(crossed, s)
			continue
		}
		if c, d := m.tris[t][0], m.tris[t][2]; across(c, d) {
			crossed = append(crossed, side{c, d})
		}
	}
	if t, _ := m.side(a, b); t < 0 {
		return false
	}
	m.held[key] = true
	return true
}

// side finds the triangle with a side from a to b.
func (m *patch) side(a, b int32) (int32, int) {
	for i, t := range m.tris {
		for k := range 3 {
			if t[k] == a && t[(k+1)%3] == b || t[k] == b && t[(k+1)%3] == a {
				return int32(i), k
			}
		}
	}
	return -1, 0
}
