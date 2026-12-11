package quaternion

import (
	"math"
	"math/rand/v2"
	"testing"
)

// The units' products, from i² = j² = k² = ijk = −1 alone.
func TestUnitProducts(t *testing.T) {
	one, i, j, k := Quat{1, 0, 0, 0}, Quat{0, 1, 0, 0}, Quat{0, 0, 1, 0}, Quat{0, 0, 0, 1}
	neg := func(q Quat) Quat { return Quat{-q[0], -q[1], -q[2], -q[3]} }
	cases := []struct {
		name       string
		p, q, want Quat
	}{
		{"1·1", one, one, one}, {"1·i", one, i, i}, {"i·1", i, one, i},
		{"i²", i, i, neg(one)}, {"j²", j, j, neg(one)}, {"k²", k, k, neg(one)},
		{"ij", i, j, k}, {"jk", j, k, i}, {"ki", k, i, j},
		{"ji", j, i, neg(k)}, {"kj", k, j, neg(i)}, {"ik", i, k, neg(j)},
	}
	for _, c := range cases {
		if got := Mul(c.p, c.q); got != c.want {
			t.Errorf("%s = %v, want %v", c.name, got, c.want)
		}
	}
	if got := Mul(Mul(i, j), k); got != neg(one) {
		t.Errorf("ijk = %v, want −1", got)
	}
}

// leftMatrix is left multiplication by p as a 4 × 4 real matrix, written
// out from the unit table rather than from Mul: column c is p times unit c.
func leftMatrix(p Quat) [4][4]float64 {
	a, b, c, d := p[0], p[1], p[2], p[3]
	return [4][4]float64{
		{a, -b, -c, -d},
		{b, a, -d, c},
		{c, d, a, -b},
		{d, -c, b, a},
	}
}

func randomQuat(r *rand.Rand, scale float64) Quat {
	return Quat{scale * (2*r.Float64() - 1), scale * (2*r.Float64() - 1), scale * (2*r.Float64() - 1), scale * (2*r.Float64() - 1)}
}

func near(a, b Quat, tol float64) bool {
	for k := range a {
		if math.Abs(a[k]-b[k]) > tol {
			return false
		}
	}
	return true
}

func TestProductAgreesWithMatrixAndAlgebra(t *testing.T) {
	r := rand.New(rand.NewPCG(5, 66))
	for n := 0; n < 2000; n++ {
		p, q, s := randomQuat(r, 3), randomQuat(r, 3), randomQuat(r, 3)
		m := leftMatrix(p)
		var want Quat
		for row := range 4 {
			for col := range 4 {
				want[row] += m[row][col] * q[col]
			}
		}
		if got := Mul(p, q); !near(got, want, 1e-13) {
			t.Fatalf("p q = %v, matrix gives %v", got, want)
		}
		if a, b := Mul(Mul(p, q), s), Mul(p, Mul(q, s)); !near(a, b, 1e-12) {
			t.Fatalf("(pq)s = %v, p(qs) = %v", a, b)
		}
		if a, b := Norm(Mul(p, q)), Norm(p)*Norm(q); math.Abs(a-b) > 1e-13*b {
			t.Fatalf("|pq| = %v, |p||q| = %v", a, b)
		}
		if a, b := Square(p), Mul(p, p); !near(a, b, 1e-13) {
			t.Fatalf("Square(p) = %v, p·p = %v", a, b)
		}
	}
}

// The plane follows the 4D notebook's sections: a drawn point (x, y, z)
// lies at w = h in the rotated space, whose source is R⁻¹(x, y, z, h).
// rotateForward applies the six rotations in order to a point, written
// independently of the package as a product of matrices.
func rotateForward(v Quat, angles [6]float64) Quat {
	planes := [6][2]int{{0, 1}, {0, 2}, {1, 2}, {0, 3}, {1, 3}, {2, 3}}
	m := [4][4]float64{{1, 0, 0, 0}, {0, 1, 0, 0}, {0, 0, 1, 0}, {0, 0, 0, 1}}
	for k, ij := range planes {
		g := [4][4]float64{{1, 0, 0, 0}, {0, 1, 0, 0}, {0, 0, 1, 0}, {0, 0, 0, 1}}
		s, c := math.Sin(angles[k]), math.Cos(angles[k])
		i, j := ij[0], ij[1]
		g[i][i], g[i][j], g[j][i], g[j][j] = c, -s, s, c
		var next [4][4]float64
		for a := range 4 {
			for b := range 4 {
				for e := range 4 {
					next[a][b] += g[a][e] * m[e][b]
				}
			}
		}
		m = next
	}
	var out Quat
	for a := range 4 {
		for b := range 4 {
			out[a] += m[a][b] * v[b]
		}
	}
	return out
}

func TestPlaneFollowsTheNotebookSection(t *testing.T) {
	r := rand.New(rand.NewPCG(7, 566))
	for n := 0; n < 200; n++ {
		var angles [6]float64
		for k := range angles {
			angles[k] = 7 * (2*r.Float64() - 1)
		}
		h := 3 * (2*r.Float64() - 1)
		p, err := NewPlane(angles, h)
		if err != nil {
			t.Fatal(err)
		}
		x, y, z := 2*r.Float64()-1, 2*r.Float64()-1, 2*r.Float64()-1
		q := p.At(x, y, z)
		if got, want := rotateForward(q, angles), (Quat{x, y, z, h}); !near(got, want, 1e-12) {
			t.Fatalf("R·At(%v, %v, %v) = %v, want %v", x, y, z, got, want)
		}
		// Orthonormal and positively oriented: the frame and the normal
		// form a rotation, determinant +1.
		basis := [4]Quat{p.Frame[0], p.Frame[1], p.Frame[2], p.Normal}
		for a := range 4 {
			for b := range 4 {
				d := 0.0
				for k := range 4 {
					d += basis[a][k] * basis[b][k]
				}
				if want := map[bool]float64{true: 1, false: 0}[a == b]; math.Abs(d-want) > 1e-14 {
					t.Fatalf("frame dot %d·%d = %v", a, b, d)
				}
			}
		}
		if d := det4(basis); math.Abs(d-1) > 1e-13 {
			t.Fatalf("frame determinant %v, want +1", d)
		}
		if got := p.Origin; !near(got, Quat{h * p.Normal[0], h * p.Normal[1], h * p.Normal[2], h * p.Normal[3]}, 1e-15) {
			t.Fatalf("origin %v is not h·normal", got)
		}
	}
	// Unrotated, the slice w = h is span{1, i, j} + h k.
	p, _ := NewPlane([6]float64{}, 0.5)
	if got := p.At(0.25, -1, 2); got != (Quat{0.25, -1, 2, 0.5}) {
		t.Fatalf("unrotated At = %v", got)
	}
}

func det4(m [4]Quat) float64 {
	// Laplace expansion along the first row.
	minor := func(skip int) float64 {
		var rows [3][3]float64
		for r := 1; r < 4; r++ {
			c := 0
			for k := 0; k < 4; k++ {
				if k == skip {
					continue
				}
				rows[r-1][c] = m[r][k]
				c++
			}
		}
		return rows[0][0]*(rows[1][1]*rows[2][2]-rows[1][2]*rows[2][1]) - rows[0][1]*(rows[1][0]*rows[2][2]-rows[1][2]*rows[2][0]) + rows[0][2]*(rows[1][0]*rows[2][1]-rows[1][1]*rows[2][0])
	}
	d := 0.0
	for k := 0; k < 4; k++ {
		s := 1.0
		if k%2 == 1 {
			s = -1
		}
		d += s * m[0][k] * minor(k)
	}
	return d
}

func TestPlaneRefusesNonfiniteInput(t *testing.T) {
	if _, err := NewPlane([6]float64{0, 0, 0, math.NaN(), 0, 0}, 0); err == nil {
		t.Fatal("a NaN angle was accepted")
	}
	if _, err := NewPlane([6]float64{}, math.Inf(1)); err == nil {
		t.Fatal("an infinite offset was accepted")
	}
}
