package physical

import (
	"fmt"
	"math"

	"tangentgarden/engine3"
)

// patchSample is the patch's local geometry at one parameter point, in
// millimeters: the point, its unit normal n (the study's, Reverse
// included), the area element |X_u × X_v| du dv per unit du dv, and the
// principal curvatures toward n (κ > 0 where the surface bends toward n,
// the engine's convention). Singular is set where X_u × X_v vanishes, and
// nothing but P is then defined.
type patchSample struct {
	U, V     float64
	P, N     vec3
	Area     float64
	K1, K2   float64
	Singular bool
}

func ev(v engine3.Vec3) vec3 { return vec3{v.X, v.Y, v.Z} }

// patchGeometry evaluates a patch in millimeters: world X ↦ scale·(X − c).
type patchGeometry struct {
	p     engine3.Patch
	scale float64
	c     vec3
	tiny  float64 // the area element below which the chart is singular
	evals int
}

func (g *patchGeometry) at(u, v float64) patchSample {
	g.evals++
	x, xu, xv, xuu, xuv, xvv := g.p.At(u, v)
	s := g.scale
	X, Xu, Xv := ev(x).sub(g.c).mul(s), ev(xu).mul(s), ev(xv).mul(s)
	N := Xu.cross(Xv)
	area := N.norm()
	out := patchSample{U: u, V: v, P: X, Area: area}
	E, F, G := Xu.dot(Xu), Xu.dot(Xv), Xv.dot(Xv)
	if !(area > 1e-12*math.Sqrt(E*G)) || !(area > g.tiny) {
		out.Singular = true
		return out
	}
	n := N.mul(1 / area)
	if g.p.Flip {
		n = n.mul(-1)
	}
	out.N = n
	L, M, Nn := ev(xuu).mul(s).dot(n), ev(xuv).mul(s).dot(n), ev(xvv).mul(s).dot(n)
	det := float64(E*G) - float64(F*F)
	K := (float64(L*Nn) - float64(M*M)) / det
	H := (float64(E*Nn) - float64(2*F*M) + float64(G*L)) / (2 * det)
	root := math.Sqrt(math.Max(0, float64(H*H)-K))
	out.K1, out.K2 = H+root, H-root
	return out
}

// patchGrid is the print grid: nu × nv cells of the parameter domain,
// with the samples at its nodes. Column nu is column 0 on a u seam, row
// nv row 0 on a v seam, and a pole row is one sample.
type patchGrid struct {
	g      *patchGeometry
	nu, nv int
	nodes  []patchSample // (nu+1)·(nv+1), i + (nu+1)·j
}

func (pg *patchGrid) uv(i, j float64) (float64, float64) {
	p := pg.g.p
	return p.UMin + (p.UMax-p.UMin)*i/float64(pg.nu), p.VMin + (p.VMax-p.VMin)*j/float64(pg.nv)
}

func (pg *patchGrid) node(i, j int) *patchSample { return &pg.nodes[i+(pg.nu+1)*j] }

// pole reports whether row j is a pole.
func (pg *patchGrid) pole(j int) bool {
	return j == 0 && pg.g.p.PoleMin || j == pg.nv && pg.g.p.PoleMax
}

// sample evaluates the nodes. A pole row takes the point of its first
// node and the normal across it, X_v(u₁) × X_v(u₂) for u a quarter turn
// apart, turned to agree with the next row's normals.
func (pg *patchGrid) sample() {
	pg.nodes = make([]patchSample, (pg.nu+1)*(pg.nv+1))
	for j := 0; j <= pg.nv; j++ {
		for i := 0; i <= pg.nu; i++ {
			u, v := pg.uv(float64(i), float64(j))
			*pg.node(i, j) = pg.g.at(u, v)
		}
	}
	for _, j := range []int{0, pg.nv} {
		if !pg.pole(j) {
			continue
		}
		next := 1
		if j == pg.nv {
			next = pg.nv - 1
		}
		_, v := pg.uv(0, float64(j))
		u0, _ := pg.uv(0, 0)
		_, _, a, _, _, _ := pg.g.p.At(u0, v)
		_, _, b, _, _, _ := pg.g.p.At(u0+math.Pi/2, v)
		n := ev(a).cross(ev(b))
		pole := pg.node(0, j)
		if l := n.norm(); l > 0 {
			n = n.mul(1 / l)
			var sum vec3
			for i := 0; i <= pg.nu; i++ {
				sum = sum.add(pg.node(i, next).N)
			}
			if n.dot(sum) < 0 {
				n = n.mul(-1)
			}
			pole.N, pole.Singular = n, false
			// The pole's curvatures are the limit of its neighbors'.
			k1, k2 := 0.0, 0.0
			for i := 0; i <= pg.nu; i++ {
				k1 += pg.node(i, next).K1
				k2 += pg.node(i, next).K2
			}
			pole.K1, pole.K2 = k1/float64(pg.nu+1), k2/float64(pg.nu+1)
		} else {
			pole.Singular = true
		}
		for i := 1; i <= pg.nu; i++ {
			*pg.node(i, j) = *pole
		}
	}
}

// chord measures, for a wall at offset s, the largest distance between the
// exact offset point and the triangulated grid's point at the same
// parameters: each edge's midpoint against its chord, each cell's center
// against its diagonal's midpoint. It returns the u-edge, v-edge and
// center maxima, the samples evaluated (for the curvature check), and the
// number of evaluations made.
func (pg *patchGrid) chord(walls []float64, visit func(patchSample)) (eu, ev, ec float64) {
	w := func(p patchSample, s float64) vec3 { return p.P.add(p.N.mul(s)) }
	for j := 0; j <= pg.nv; j++ {
		for i := 0; i <= pg.nu; i++ {
			if i < pg.nu && !(pg.pole(j)) {
				u, v := pg.uv(float64(i)+0.5, float64(j))
				m := pg.g.at(u, v)
				visit(m)
				a, b := pg.node(i, j), pg.node(i+1, j)
				for _, s := range walls {
					eu = math.Max(eu, w(m, s).sub(w(*a, s).add(w(*b, s)).mul(0.5)).norm())
				}
			}
			if j < pg.nv {
				u, v := pg.uv(float64(i), float64(j)+0.5)
				m := pg.g.at(u, v)
				visit(m)
				a, b := pg.node(i, j), pg.node(i, j+1)
				for _, s := range walls {
					ev = math.Max(ev, w(m, s).sub(w(*a, s).add(w(*b, s)).mul(0.5)).norm())
				}
			}
			if i < pg.nu && j < pg.nv {
				u, v := pg.uv(float64(i)+0.5, float64(j)+0.5)
				m := pg.g.at(u, v)
				visit(m)
				a, b, c, d := pg.node(i, j), pg.node(i+1, j), pg.node(i+1, j+1), pg.node(i, j+1)
				ac := pg.diagonalAC(i, j)
				for _, s := range walls {
					mid := w(*b, s).add(w(*d, s)).mul(0.5)
					if ac {
						mid = w(*a, s).add(w(*c, s)).mul(0.5)
					}
					ec = math.Max(ec, w(m, s).sub(mid).norm())
				}
			}
		}
	}
	return eu, ev, ec
}

// diagonalAC says whether cell (i, j) is split along a–c, from (i, j) to
// (i+1, j+1), rather than b–d: the shorter of the two on the surface, a
// pole's cell always along a–c.
func (pg *patchGrid) diagonalAC(i, j int) bool {
	a, b, c, d := pg.node(i, j), pg.node(i+1, j), pg.node(i+1, j+1), pg.node(i, j+1)
	return c.P.sub(a.P).norm() <= d.P.sub(b.P).norm()
}

// mesh builds the walls at the given offsets, each with its own vertices:
// a wall faces +n when front[k], else −n. A seam's last column (row) is
// its first, and a pole row is one vertex. Each triangle's kind is its
// wall's index.
func (pg *patchGrid) mesh(walls []float64, front []bool) (*Mesh, []int8) {
	m := &Mesh{}
	var kinds []int8
	ids := make([]int32, (pg.nu+1)*(pg.nv+1))
	p := pg.g.p
	for k, s := range walls {
		for j := 0; j <= pg.nv; j++ {
			for i := 0; i <= pg.nu; i++ {
				switch {
				case i == pg.nu && p.PeriodicU:
					ids[i+(pg.nu+1)*j] = ids[(pg.nu+1)*j]
				case j == pg.nv && p.PeriodicV:
					ids[i+(pg.nu+1)*j] = ids[i]
				case i > 0 && pg.pole(j):
					ids[i+(pg.nu+1)*j] = ids[(pg.nu+1)*j]
				default:
					q := pg.node(i, j)
					w := q.P.add(q.N.mul(s))
					ids[i+(pg.nu+1)*j] = int32(len(m.V) / 3)
					m.V = append(m.V, w[0], w[1], w[2])
				}
			}
		}
		// Counterclockwise in (u, v) faces X_u × X_v, which is n unless
		// the study is reversed.
		forward := front[k] != p.Flip
		id := func(i, j int) int32 { return ids[i+(pg.nu+1)*j] }
		tri := func(a, b, c int32) {
			if a == b || b == c || a == c {
				return
			}
			if !forward {
				b, c = c, b
			}
			m.T = append(m.T, a, b, c)
			kinds = append(kinds, int8(k))
		}
		for j := 0; j < pg.nv; j++ {
			for i := 0; i < pg.nu; i++ {
				a, b, c, d := id(i, j), id(i+1, j), id(i+1, j+1), id(i, j+1)
				if pg.diagonalAC(i, j) {
					tri(a, b, c)
					tri(a, c, d)
				} else {
					tri(a, b, d)
					tri(b, c, d)
				}
			}
		}
	}
	return m, kinds
}

// edgeWalls closes a band between two walls built by mesh with equal
// layouts (the back wall's vertices following the front's): each
// boundary edge a → b of the front wall gains the quad b, a, a′, b′ of
// normal segments, the band's exact edge at its vertices.
func edgeWalls(m *Mesh, kinds []int8, perWall int32) []int8 {
	key := func(a, b int32) uint64 { return uint64(uint32(a))<<32 | uint64(uint32(b)) }
	count := map[uint64]int{}
	var front [][2]int32
	for t := range len(m.T) / 3 {
		if kinds[t] != 1 {
			continue
		}
		for k := range 3 {
			a, b := m.T[3*t+k], m.T[3*t+(k+1)%3]
			lo, hi := min(a, b), max(a, b)
			count[key(lo, hi)]++
			front = append(front, [2]int32{a, b})
		}
	}
	for _, e := range front {
		a, b := e[0], e[1]
		if count[key(min(a, b), max(a, b))] != 1 {
			continue
		}
		ab, bb := a-perWall, b-perWall
		m.T = append(m.T, b, a, ab, b, ab, bb)
		kinds = append(kinds, 2, 2)
	}
	return kinds
}

// patchRefusal turns an engine refusal of the patch into the request's
// field.
func engineField(err error, prefix string) error {
	if fe, ok := err.(*engine3.FieldError); ok {
		field := fe.Field
		for _, p := range []string{"surface.", "implicit."} {
			if len(field) > len(p) && field[:len(p)] == p {
				field = field[len(p):]
			}
		}
		return &FieldError{prefix + "." + field, fe.Message}
	}
	return &FieldError{prefix, err.Error()}
}

// uvText names a parameter point in a detail.
func uvText(u, v float64) string { return fmt.Sprintf("(u, v) = (%.4g, %.4g)", u, v) }
