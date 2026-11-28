package physical

import (
	"math"
	"slices"
)

// The union field: f(x) = min over capsules of (distance to the segment −
// r), unioned with the base's exact signed distance, sampled at nodes
// o + h(i, j, k). Only blocks of unionBlock³ cells that a capsule or the
// base can reach are evaluated; every other node is farther than pad
// outside and takes the value pad. Values are clamped to pad, so a node
// shared by two blocks has one value whichever block evaluates it: a
// crossing edge, at most h√3 long, never has an endpoint beyond pad = 2h.
const unionBlock = 8

// unionSnap is the share of h within which a node value is pushed to +δ,
// so that no crossing vertex lies on or within about 10⁻³h of a node and no
// triangle degenerates. It moves the surface by at most 10⁻³h.
const unionSnap = 1e-3

type capsule struct {
	a, ab vec3
	l     float64
}

func (c capsule) distance(p vec3) float64 {
	ap := p.sub(c.a)
	t := 0.
	if c.l > 0 {
		t = math.Max(0, math.Min(1, ap.dot(c.ab)/c.l))
	}
	return ap.sub(c.ab.mul(t)).norm()
}

// disk is the base: a cylinder of radius R about the z axis, 0 ≤ z ≤ top.
type disk struct{ R, top float64 }

func (d disk) distance(p vec3) float64 {
	x := math.Hypot(p[0], p[1]) - d.R
	z := math.Max(p[2]-d.top, -p[2])
	in := math.Min(math.Max(x, z), 0)
	return in + math.Hypot(math.Max(x, 0), math.Max(z, 0))
}

// unionWork counts what the union evaluated.
type unionWork struct {
	blocks, nodes, evaluations int
}

// unionMesh builds the union of the members' capsules (and base) as a
// closed mesh by marching tetrahedra, with parts left empty.
func unionMesh(ms []*member, r, h float64, base *disk, lim PathLimits) (*Mesh, unionWork, error) {
	var work unionWork
	var caps []capsule
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	grow := func(p vec3, by float64) {
		for k := range 3 {
			lo[k], hi[k] = math.Min(lo[k], p[k]-by), math.Max(hi[k], p[k]+by)
		}
	}
	for _, m := range ms {
		for i := range m.segments() {
			a, b := m.segment(i)
			ab := b.sub(a)
			caps = append(caps, capsule{a, ab, ab.dot(ab)})
			grow(a, r)
			grow(b, r)
		}
	}
	if base != nil {
		grow(vec3{-base.R, -base.R, 0}, 0)
		grow(vec3{base.R, base.R, base.top}, 0)
	}
	pad := 2 * h
	o := lo.sub(vec3{2 * h, 2 * h, 2 * h})
	var n [3]int
	for k := range 3 {
		n[k] = int(math.Ceil((hi[k]-lo[k])/h)) + 5
	}
	var nb [3]int
	for k := range 3 {
		nb[k] = (n[k]-1)/unionBlock + 1
		// Node names run over the whole blocks, past the box's last node.
		n[k] = nb[k]*unionBlock + 1
	}
	size := float64(unionBlock) * h
	blockOf := func(x float64, k int) int {
		return max(0, min(nb[k]-1, int(math.Floor((x-o[k])/size))))
	}
	// Each capsule joins every block its box, grown by r and pad, meets.
	lists := map[int][]int32{}
	bkey := func(i, j, k int) int { return (i*nb[1]+j)*nb[2] + k }
	reach := r + pad
	for ci, c := range caps {
		b := c.a.add(c.ab)
		var bl, bh [3]int
		for k := range 3 {
			bl[k] = blockOf(math.Min(c.a[k], b[k])-reach, k)
			bh[k] = blockOf(math.Max(c.a[k], b[k])+reach, k)
		}
		for i := bl[0]; i <= bh[0]; i++ {
			for j := bl[1]; j <= bh[1]; j++ {
				for k := bl[2]; k <= bh[2]; k++ {
					key := bkey(i, j, k)
					lists[key] = append(lists[key], int32(ci))
				}
			}
		}
	}
	baseBlocks := map[int]bool{}
	if base != nil {
		for i := blockOf(-base.R-pad, 0); i <= blockOf(base.R+pad, 0); i++ {
			for j := blockOf(-base.R-pad, 1); j <= blockOf(base.R+pad, 1); j++ {
				for k := blockOf(-pad, 2); k <= blockOf(base.top+pad, 2); k++ {
					baseBlocks[bkey(i, j, k)] = true
				}
			}
		}
	}
	// The work is known before any of it is done.
	const per = (unionBlock + 1) * (unionBlock + 1) * (unionBlock + 1)
	var keys []int
	for key := range lists {
		keys = append(keys, key)
	}
	for key := range baseBlocks {
		if _, ok := lists[key]; !ok {
			keys = append(keys, key)
		}
	}
	slices.Sort(keys)
	work.blocks = len(keys)
	work.nodes = per * len(keys)
	for _, key := range keys {
		e := len(lists[key])
		if baseBlocks[key] {
			e++
		}
		work.evaluations += per * e
	}
	if work.nodes > lim.Nodes {
		return nil, work, limitError{"field nodes"}
	}
	if work.evaluations > lim.Evaluations {
		return nil, work, limitError{"field evaluations"}
	}
	mesh := &Mesh{}
	vertexOf := map[int64]int32{}
	delta := unionSnap * h
	values := make([]float64, per)
	at := func(i, j, k int) vec3 {
		return vec3{o[0] + float64(i)*h, o[1] + float64(j)*h, o[2] + float64(k)*h}
	}
	// Kuhn's six tetrahedra share the cube's main diagonal; corner c has
	// offset (c&1, c>>1&1, c>>2&1). Every edge runs from a corner to one
	// whose offset contains it, so it is named by its lower node and the
	// direction bits, the same in each cube that shares it.
	tets := [6][4]int{{0, 1, 3, 7}, {0, 1, 5, 7}, {0, 2, 3, 7}, {0, 2, 6, 7}, {0, 4, 5, 7}, {0, 4, 6, 7}}
	for _, key := range keys {
		bi, bj, bk := key/(nb[1]*nb[2]), key/nb[2]%nb[1], key%nb[2]
		list := lists[key]
		withBase := baseBlocks[key]
		i0, j0, k0 := bi*unionBlock, bj*unionBlock, bk*unionBlock
		for a := 0; a <= unionBlock; a++ {
			for b := 0; b <= unionBlock; b++ {
				for c := 0; c <= unionBlock; c++ {
					p := at(i0+a, j0+b, k0+c)
					f := pad
					for _, ci := range list {
						if d := caps[ci].distance(p) - r; d < f {
							f = d
						}
					}
					if withBase {
						if d := base.distance(p); d < f {
							f = d
						}
					}
					if f > -delta && f < delta {
						f = delta
					}
					values[(a*(unionBlock+1)+b)*(unionBlock+1)+c] = f
				}
			}
		}
		val := func(a, b, c int) float64 { return values[(a*(unionBlock+1)+b)*(unionBlock+1)+c] }
		for a := range unionBlock {
			for b := range unionBlock {
				for c := range unionBlock {
					var f [8]float64
					neg := 0
					for q := range 8 {
						f[q] = val(a+q&1, b+q>>1&1, c+q>>2&1)
						if f[q] < 0 {
							neg++
						}
					}
					if neg == 0 || neg == 8 {
						continue
					}
					gi, gj, gk := i0+a, j0+b, k0+c
					corner := func(q int) vec3 { return at(gi+q&1, gj+q>>1&1, gk+q>>2&1) }
					crossing := func(lo, hi int) int32 {
						dir := hi &^ lo
						node := int64((gi+lo&1)*n[1]+(gj+lo>>1&1))*int64(n[2]) + int64(gk+lo>>2&1)
						id := node*8 + int64(dir)
						if v, ok := vertexOf[id]; ok {
							return v
						}
						pl, ph := corner(lo), corner(hi)
						t := f[lo] / (f[lo] - f[hi])
						p := pl.add(ph.sub(pl).mul(t))
						v := int32(len(mesh.V) / 3)
						mesh.V = append(mesh.V, p[0], p[1], p[2])
						vertexOf[id] = v
						return v
					}
					edge := func(x, y int) int32 { return crossing(min(x, y), max(x, y)) }
					emit := func(a, b, c int32, toward vec3) error {
						pa := vec3{mesh.V[3*a], mesh.V[3*a+1], mesh.V[3*a+2]}
						pb := vec3{mesh.V[3*b], mesh.V[3*b+1], mesh.V[3*b+2]}
						pc := vec3{mesh.V[3*c], mesh.V[3*c+1], mesh.V[3*c+2]}
						if pb.sub(pa).cross(pc.sub(pa)).dot(toward) < 0 {
							b, c = c, b
						}
						mesh.T = append(mesh.T, a, b, c)
						if len(mesh.T)/3 > lim.Triangles {
							return limitError{"triangles"}
						}
						return nil
					}
					for _, tet := range tets {
						var in, out []int
						for _, q := range tet {
							if f[q] < 0 {
								in = append(in, q)
							} else {
								out = append(out, q)
							}
						}
						switch len(in) {
						case 1, 3:
							lone, rest := in[0], out
							if len(in) == 3 {
								lone, rest = out[0], in
							}
							// Outward is from the inside corners toward the
							// outside ones.
							toward := corner(lone).sub(corner(rest[0]).add(corner(rest[1])).add(corner(rest[2])).mul(1. / 3))
							if len(in) == 1 {
								toward = toward.mul(-1)
							}
							if err := emit(edge(lone, rest[0]), edge(lone, rest[1]), edge(lone, rest[2]), toward); err != nil {
								return nil, work, err
							}
						case 2:
							x, y, u, v := in[0], in[1], out[0], out[1]
							toward := corner(u).add(corner(v)).sub(corner(x)).sub(corner(y))
							// The quad xu, xv, yv, yu, split along xu–yv,
							// both halves turned the same way.
							q := [4]int32{edge(x, u), edge(x, v), edge(y, v), edge(y, u)}
							p := func(i int32) vec3 { return vec3{mesh.V[3*i], mesh.V[3*i+1], mesh.V[3*i+2]} }
							area := p(q[1]).sub(p(q[0])).cross(p(q[2]).sub(p(q[0]))).add(p(q[2]).sub(p(q[0])).cross(p(q[3]).sub(p(q[0]))))
							if area.dot(toward) < 0 {
								q[1], q[3] = q[3], q[1]
							}
							mesh.T = append(mesh.T, q[0], q[1], q[2], q[0], q[2], q[3])
							if len(mesh.T)/3 > lim.Triangles {
								return nil, work, limitError{"triangles"}
							}
						}
					}
				}
			}
		}
	}
	return mesh, work, nil
}
