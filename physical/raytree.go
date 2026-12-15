package physical

// The first triangle a line of sight meets, for many lines over one mesh.

import (
	"math"
	"slices"
)

// rayTree is a tree of boxes over a mesh's triangles, each split at its
// middle triangle along its longest side.
type rayTree struct {
	m     *Mesh
	order []int32
	nodes []rayNode
}

type rayNode struct {
	lo, hi vec3
	// A leaf holds order[from:to]; a branch's children are the next node and
	// right.
	from, to, right int32
	axis            int32
}

const rayLeaf = 6

func newRayTree(m *Mesh) *rayTree {
	nt := len(m.T) / 3
	r := &rayTree{m: m, order: make([]int32, nt)}
	mid := make([]vec3, nt)
	for t := range nt {
		r.order[t] = int32(t)
		a, b, c := m.vertex(m.T[3*t]), m.vertex(m.T[3*t+1]), m.vertex(m.T[3*t+2])
		for k := range 3 {
			mid[t][k] = a[k] + b[k] + c[k]
		}
	}
	var build func(from, to int)
	build = func(from, to int) {
		n := rayNode{lo: vec3{math.Inf(1), math.Inf(1), math.Inf(1)}, hi: vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}, from: int32(from), to: int32(to)}
		for _, t := range r.order[from:to] {
			for j := range int32(3) {
				v := m.vertex(m.T[3*t+j])
				for k := range 3 {
					n.lo[k], n.hi[k] = math.Min(n.lo[k], v[k]), math.Max(n.hi[k], v[k])
				}
			}
		}
		at := len(r.nodes)
		r.nodes = append(r.nodes, n)
		if to-from <= rayLeaf {
			return
		}
		axis := 0
		for k := range 3 {
			if n.hi[k]-n.lo[k] > n.hi[axis]-n.lo[axis] {
				axis = k
			}
		}
		slices.SortFunc(r.order[from:to], func(a, b int32) int {
			switch x, y := mid[a][axis], mid[b][axis]; {
			case x < y:
				return -1
			case x > y:
				return 1
			}
			return int(a - b)
		})
		r.nodes[at].axis = int32(axis)
		half := (from + to) / 2
		build(from, half)
		r.nodes[at].right = int32(len(r.nodes))
		build(half, to)
	}
	if nt > 0 {
		build(0, nt)
	}
	return r
}

// first is the nearest triangle from o along d, −1 for none, and how many
// times d it is away.
func (r *rayTree) first(o, d vec3) (int, float64) {
	hit, best := -1, math.Inf(1)
	if len(r.nodes) == 0 {
		return hit, best
	}
	inv := vec3{1 / d[0], 1 / d[1], 1 / d[2]}
	var stack [64]int32
	top := 1
	for top > 0 {
		top--
		at := stack[top]
		n := &r.nodes[at]
		near, far := 0.0, best
		for k := range 3 {
			if d[k] == 0 {
				if o[k] < n.lo[k] || o[k] > n.hi[k] {
					far = -1
				}
				continue
			}
			a, b := (n.lo[k]-o[k])*inv[k], (n.hi[k]-o[k])*inv[k]
			if a > b {
				a, b = b, a
			}
			near, far = math.Max(near, a), math.Min(far, b)
		}
		if near > far*(1+1e-12) {
			continue
		}
		if n.right == 0 {
			for _, t := range r.order[n.from:n.to] {
				if s := rayHit(o, d, r.m, int(t)); s > 1e-9 && s < best {
					hit, best = int(t), s
				}
			}
			continue
		}
		// The nearer half last, so that it is opened first.
		if d[n.axis] >= 0 {
			stack[top], stack[top+1] = n.right, at+1
		} else {
			stack[top], stack[top+1] = at+1, n.right
		}
		top += 2
	}
	return hit, best
}
