package newton

import (
	"math"
	"math/big"
)

// An independent reference for the tests: Newton's method in binary
// floating point of refBits bits, with p and p′ evaluated from the roots by
// the product rule, p = ∏(z − r_j) and p′ = Σ_j ∏_{k≠j}(z − r_k), rather
// than the evaluator's sum of reciprocals. It starts from the same float64
// numbers the evaluator receives and shares no code with it. It is
// evidence only: production arithmetic is float64.
const refBits = 512

type bigComplex struct{ re, im *big.Float }

func newBig(x float64) *big.Float { return new(big.Float).SetPrec(refBits).SetFloat64(x) }

func bigOf(z complex128) bigComplex { return bigComplex{newBig(real(z)), newBig(imag(z))} }

func nb() *big.Float { return new(big.Float).SetPrec(refBits) }

func (a bigComplex) add(b bigComplex) bigComplex {
	return bigComplex{nb().Add(a.re, b.re), nb().Add(a.im, b.im)}
}

func (a bigComplex) sub(b bigComplex) bigComplex {
	return bigComplex{nb().Sub(a.re, b.re), nb().Sub(a.im, b.im)}
}

func (a bigComplex) mul(b bigComplex) bigComplex {
	re := nb().Sub(nb().Mul(a.re, b.re), nb().Mul(a.im, b.im))
	im := nb().Add(nb().Mul(a.re, b.im), nb().Mul(a.im, b.re))
	return bigComplex{re, im}
}

func (a bigComplex) div(b bigComplex) bigComplex {
	d := nb().Add(nb().Mul(b.re, b.re), nb().Mul(b.im, b.im))
	re := nb().Add(nb().Mul(a.re, b.re), nb().Mul(a.im, b.im))
	im := nb().Sub(nb().Mul(a.im, b.re), nb().Mul(a.re, b.im))
	return bigComplex{re.Quo(re, d), im.Quo(im, d)}
}

func (a bigComplex) isZero() bool { return a.re.Sign() == 0 && a.im.Sign() == 0 }

// abs is |a| rounded to float64: enough to compare with a radius.
func (a bigComplex) abs() float64 {
	d := nb().Add(nb().Mul(a.re, a.re), nb().Mul(a.im, a.im))
	f, _ := d.Sqrt(d).Float64()
	return f
}

// dist is |a − z| for a float64 point z, rounded to float64.
func (a bigComplex) dist(z complex128) float64 { return a.sub(bigOf(z)).abs() }

func (a bigComplex) complex() complex128 {
	x, _ := a.re.Float64()
	y, _ := a.im.Float64()
	return complex(x, y)
}

// refPoly is p and p′ at z, by the product rule over every root (repeated
// roots repeated).
func refPoly(rs []complex128, z bigComplex) (bigComplex, bigComplex) {
	p := bigOf(1)
	dp := bigOf(0)
	for _, r := range rs {
		w := z.sub(bigOf(r))
		dp = dp.mul(w).add(p)
		p = p.mul(w)
	}
	return p, dp
}

// refStep is N(z) = z − p(z)/p′(z); ok is false where p′(z) = 0 exactly.
func refStep(rs []complex128, z bigComplex) (bigComplex, bool) {
	p, dp := refPoly(rs, z)
	if dp.isZero() {
		return z, false
	}
	return z.sub(p.div(dp)), true
}

// refOrbit is the reference orbit of start for steps Newton steps, ending
// early where p′ vanishes exactly.
func refOrbit(rs []complex128, start complex128, steps int) []bigComplex {
	z := bigOf(start)
	out := []bigComplex{z}
	for k := 0; k < steps; k++ {
		next, ok := refStep(rs, z)
		if !ok {
			break
		}
		z = next
		out = append(out, z)
	}
	return out
}

// refResidual is |p(z)| for the monic p, rounded to float64.
func refResidual(rs []complex128, z complex128) float64 {
	p, _ := refPoly(rs, bigOf(z))
	return p.abs()
}

var _ = math.Inf
