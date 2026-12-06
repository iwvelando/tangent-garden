package escape

import (
	"math"
	"math/big"
)

// An independent reference for the tests: the orbit of z² + c in binary
// floating point of refBits bits, started from the same float64 numbers
// the production evaluator receives. It shares no code with the evaluator.
// It is evidence only: production arithmetic is float64.
const refBits = 1024

type bigComplex struct{ re, im *big.Float }

func newBig(x float64) *big.Float { return new(big.Float).SetPrec(refBits).SetFloat64(x) }

func bigOf(x, y float64) bigComplex { return bigComplex{newBig(x), newBig(y)} }

// step returns z² + c.
func (z bigComplex) step(c bigComplex) bigComplex {
	xx := new(big.Float).SetPrec(refBits).Mul(z.re, z.re)
	yy := new(big.Float).SetPrec(refBits).Mul(z.im, z.im)
	xy := new(big.Float).SetPrec(refBits).Mul(z.re, z.im)
	re := new(big.Float).SetPrec(refBits).Sub(xx, yy)
	re.Add(re, c.re)
	im := new(big.Float).SetPrec(refBits).Add(xy, xy)
	im.Add(im, c.im)
	return bigComplex{re, im}
}

// abs2 is |z|² rounded to float64; enough to compare with a radius.
func (z bigComplex) abs2() float64 {
	xx := new(big.Float).SetPrec(refBits).Mul(z.re, z.re)
	yy := new(big.Float).SetPrec(refBits).Mul(z.im, z.im)
	f, _ := xx.Add(xx, yy).Float64()
	return f
}

// refOrbit is the reference's account of one start: the first iterate
// beyond the escape radius (−1 if none within limit), and the first beyond
// radius, with ln|z| there, for smoothing.
type refOrbit struct {
	escape      int
	smoothAt    int
	smoothLogAb float64
	maxAbs      float64
}

func reference(zx, zy, cx, cy float64, escapeRadius, smoothRadius float64, limit int) refOrbit {
	z, c := bigOf(zx, zy), bigOf(cx, cy)
	out := refOrbit{escape: -1, smoothAt: -1}
	r2, s2 := escapeRadius*escapeRadius, smoothRadius*smoothRadius
	for n := 0; n <= limit; n++ {
		a := z.abs2()
		out.maxAbs = math.Max(out.maxAbs, math.Sqrt(a))
		// A hair above the radius: |z₁| = |c| exactly in the parameter
		// plane, and r2 is itself rounded.
		if out.escape < 0 && a > r2*(1+0x1p-40) {
			out.escape = n
		}
		if a > s2 {
			out.smoothAt = n
			out.smoothLogAb = 0.5 * math.Log(a)
			return out
		}
		if n < limit {
			z = z.step(c)
		}
	}
	return out
}
