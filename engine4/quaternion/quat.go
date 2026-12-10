// Package quaternion iterates the quaternion quadratic family q² + c in
// float64 and samples its three-dimensional slices: escape, certified
// interior and unresolved classifications in four real coordinates, a
// smoothed escape field, and the equipotential shell extracted from it.
// The conventions follow engine/escape's complex evaluator (escape/1),
// derived again for quaternions: every decision is certified against a
// rigorous forward error bound, and a finite orbit that neither escapes nor
// enters a verified trap ball is never called a member.
package quaternion

import (
	"fmt"
	"math"
)

// Quat is q₀ + q₁i + q₂j + q₃k, real part first. Its four components are
// the 4D notebook's (x, y, z, w).
type Quat [4]float64

// Mul is the Hamilton product pq, with i² = j² = k² = ijk = −1, so ij = k,
// jk = i and ki = j: (p₀q₀ − p·q, p₀q + q₀p + p × q) for the vector parts
// in the order (i, j, k).
func Mul(p, q Quat) Quat {
	return Quat{
		p[0]*q[0] - p[1]*q[1] - p[2]*q[2] - p[3]*q[3],
		p[0]*q[1] + p[1]*q[0] + p[2]*q[3] - p[3]*q[2],
		p[0]*q[2] + p[2]*q[0] + p[3]*q[1] - p[1]*q[3],
		p[0]*q[3] + p[3]*q[0] + p[1]*q[2] - p[2]*q[1],
	}
}

// Square is q², (q₀² − |v|², 2q₀v), the map's own arithmetic. A quaternion
// commutes with itself, so q² needs no order.
func Square(q Quat) Quat {
	t := 2 * q[0]
	return Quat{q[0]*q[0] - q[1]*q[1] - q[2]*q[2] - q[3]*q[3], t * q[1], t * q[2], t * q[3]}
}

// Norm is |q|, which is multiplicative: |pq| = |p||q|.
func Norm(q Quat) float64 { return math.Sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3]) }

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

// Plane is a 3-plane in R⁴: Origin + x·Frame[0] + y·Frame[1] +
// z·Frame[2], with Normal completing a positively oriented orthonormal
// basis and Origin = h·Normal.
type Plane struct {
	Origin Quat    `json:"origin"`
	Frame  [3]Quat `json:"frame"`
	Normal Quat    `json:"normal"`
}

// NewPlane is the 4D notebook's section w = h of the rotated space, for
// the six rotation angles in the planes xy, xz, yz, xw, yw, zw, in that
// order: a drawn point (x, y, z) has the source R⁻¹(x, y, z, h).
func NewPlane(angles [6]float64, h float64) (Plane, error) {
	for k, a := range angles {
		if !finite(a) {
			return Plane{}, fmt.Errorf("angle %d must be finite", k)
		}
	}
	if !finite(h) {
		return Plane{}, fmt.Errorf("the slice offset must be finite")
	}
	var p Plane
	for k := range 3 {
		var e Quat
		e[k] = 1
		p.Frame[k] = unrotate(e, angles)
	}
	p.Normal = unrotate(Quat{0, 0, 0, 1}, angles)
	for k := range 4 {
		p.Origin[k] = h * p.Normal[k]
	}
	return p, nil
}

// rotationPlanes are the notebook's rotation planes, in order.
var rotationPlanes = [6][2]int{{0, 1}, {0, 2}, {1, 2}, {0, 3}, {1, 3}, {2, 3}}

// unrotate is R⁻¹v: the six plane rotations undone in reverse order.
func unrotate(v Quat, angles [6]float64) Quat {
	for k := 5; k >= 0; k-- {
		s, c := math.Sincos(angles[k])
		i, j := rotationPlanes[k][0], rotationPlanes[k][1]
		v[i], v[j] = c*v[i]+s*v[j], -s*v[i]+c*v[j]
	}
	return v
}

// At is the source quaternion of the drawn point (x, y, z).
func (p Plane) At(x, y, z float64) Quat {
	var q Quat
	for k := range 4 {
		q[k] = p.Origin[k] + x*p.Frame[0][k] + y*p.Frame[1][k] + z*p.Frame[2][k]
	}
	return q
}
