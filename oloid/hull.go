package oloid

import (
	"errors"
	"math"
)

// Face is a convex hull face: its vertices' indices, counterclockwise from
// outside, its outward unit normal and its plane's offset n·x.
type Face struct {
	V      [3]int  `json:"v"`
	Normal Vec     `json:"normal"`
	Offset float64 `json:"offset"`
}

// Hull is the convex hull of points sampled on the two circles, built by
// a general incremental algorithm that knows nothing of rulings: the
// independent body the analytic surface is compared with.
type Hull struct {
	Points  []Vec  `json:"-"`
	OnFirst []bool `json:"-"`
	Faces   []Face `json:"-"`
	Volume  float64
	Area    float64
}

// CircleHull samples n points on each whole circle, the second's offset
// in phase so that no symmetry makes four sample points coplanar, and
// returns their convex hull.
func CircleHull(n int) (*Hull, error) {
	if n < 3 {
		return nil, errors.New("oloid: a hull needs three points a circle")
	}
	pts := make([]Vec, 0, 2*n)
	first := make([]bool, 0, 2*n)
	for i := range n {
		a := 2 * math.Pi * (float64(i) + 0.318309886) / float64(n)
		pts = append(pts, Vec{-0.5 + math.Cos(a), math.Sin(a), 0})
		first = append(first, true)
	}
	for i := range n {
		a := 2 * math.Pi * (float64(i) + 0.707106781) / float64(n)
		pts = append(pts, Vec{0.5 + math.Cos(a), 0, math.Sin(a)})
		first = append(first, false)
	}
	faces, err := ConvexHull(pts)
	if err != nil {
		return nil, err
	}
	h := &Hull{Points: pts, OnFirst: first, Faces: faces}
	for _, f := range faces {
		a, b, c := pts[f.V[0]], pts[f.V[1]], pts[f.V[2]]
		x := cross(sub(b, a), sub(c, a))
		h.Area += norm(x) / 2
		h.Volume += dot(a, cross(b, c)) / 6
	}
	return h, nil
}

// ConvexHull is the incremental three-dimensional convex hull of points
// in general position: start from a tetrahedron, then add each point
// outside the hull, replacing the faces it sees by a fan from the
// horizon. A point within 10⁻¹² of the hull is treated as inside.
func ConvexHull(pts []Vec) ([]Face, error) {
	const eps = 1e-12
	if len(pts) < 4 {
		return nil, errors.New("oloid: a hull needs four points")
	}
	// The starting tetrahedron: far apart, then off the line, then off the
	// plane.
	i0 := 0
	i1, best := -1, 0.0
	for i, p := range pts {
		if d := norm(sub(p, pts[i0])); d > best {
			i1, best = i, d
		}
	}
	i2, best := -1, 0.0
	for i, p := range pts {
		if d := norm(cross(sub(pts[i1], pts[i0]), sub(p, pts[i0]))); d > best {
			i2, best = i, d
		}
	}
	i3, best := -1, 0.0
	nrm := cross(sub(pts[i1], pts[i0]), sub(pts[i2], pts[i0]))
	for i, p := range pts {
		if d := math.Abs(dot(nrm, sub(p, pts[i0]))); d > best {
			i3, best = i, d
		}
	}
	if i1 < 0 || i2 < 0 || i3 < 0 || best < eps {
		return nil, errors.New("oloid: the points are coplanar")
	}
	type face struct {
		v     [3]int
		n     Vec
		d     float64
		alive bool
	}
	var faces []face
	edges := map[[2]int]int{}
	inside := scale(add(add(pts[i0], pts[i1]), add(pts[i2], pts[i3])), 0.25)
	addFace := func(a, b, c int) {
		n := cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]))
		n = scale(n, 1/norm(n))
		faces = append(faces, face{[3]int{a, b, c}, n, dot(n, pts[a]), true})
		k := len(faces) - 1
		edges[[2]int{a, b}], edges[[2]int{b, c}], edges[[2]int{c, a}] = k, k, k
	}
	tet := [4][3]int{{i0, i1, i2}, {i0, i2, i3}, {i0, i3, i1}, {i1, i3, i2}}
	for _, t := range tet {
		a, b, c := t[0], t[1], t[2]
		n := cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]))
		if dot(n, sub(inside, pts[a])) > 0 {
			b, c = c, b
		}
		addFace(a, b, c)
	}
	for p := range pts {
		if p == i0 || p == i1 || p == i2 || p == i3 {
			continue
		}
		x := pts[p]
		var seen []int
		for k := range faces {
			if faces[k].alive && dot(faces[k].n, x)-faces[k].d > eps {
				seen = append(seen, k)
			}
		}
		if len(seen) == 0 {
			continue
		}
		visible := map[int]bool{}
		for _, k := range seen {
			visible[k] = true
		}
		var horizon [][2]int
		for _, k := range seen {
			v := faces[k].v
			for e := range 3 {
				a, b := v[e], v[(e+1)%3]
				if !visible[edges[[2]int{b, a}]] {
					horizon = append(horizon, [2]int{a, b})
				}
			}
		}
		for _, k := range seen {
			faces[k].alive = false
			v := faces[k].v
			for e := range 3 {
				delete(edges, [2]int{v[e], v[(e+1)%3]})
			}
		}
		for _, e := range horizon {
			addFace(e[0], e[1], p)
		}
	}
	var out []Face
	for _, f := range faces {
		if f.alive {
			out = append(out, Face{V: f.v, Normal: f.n, Offset: f.d})
		}
	}
	return out, nil
}
