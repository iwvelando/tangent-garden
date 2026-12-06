package engine

import (
	"math"
	"math/bits"
)

// fft replaces a, whose length is a power of two, by its discrete Fourier
// transform Σⱼ aⱼ e^{−2πijk/N}. Twiddles come from math.Sincos at each angle,
// not by repeated multiplication, so their error does not grow with N.
func fft(a []complex128) {
	n := len(a)
	if n&(n-1) != 0 {
		panic("fft length must be a power of two")
	}
	shift := 64 - bits.Len(uint(n)) + 1
	for i := range a {
		if j := int(bits.Reverse64(uint64(i)) >> shift); i < j {
			a[i], a[j] = a[j], a[i]
		}
	}
	twiddle := make([]complex128, n/2)
	for k := range twiddle {
		s, c := math.Sincos(-2 * math.Pi * float64(k) / float64(n))
		twiddle[k] = complex(c, s)
	}
	for size := 2; size <= n; size *= 2 {
		half, step := size/2, n/size
		for start := 0; start < n; start += size {
			for k := 0; k < half; k++ {
				w := twiddle[k*step] * a[start+k+half]
				a[start+k+half] = a[start+k] - w
				a[start+k] += w
			}
		}
	}
}
