package threebody

import (
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
	"testing"
)

// TestLongReport prints how long each case, followed past 100 time units,
// stays near the double-double reference, and where the reference itself
// can be trusted to: where its order 30 at 10⁻²⁸ and its order 36 at 10⁻³¹
// part by 10⁻⁹. The corpus's figures are the WASM build's:
//
//	THREEBODY_REPORT=1 GOOS=js GOARCH=wasm go test -exec "$(go env GOROOT)/lib/wasm/go_js_wasm_exec" \
//	  ./engine/threebody -run TestLongReport -v -timeout 180m
//
// THREEBODY_T sets the duration, 1,000 otherwise (10,000 takes hours), and
// THREEBODY_CASES names some of the cases, separated by commas.
func TestLongReport(t *testing.T) {
	if os.Getenv("THREEBODY_REPORT") == "" {
		t.Skip("set THREEBODY_REPORT=1 to print the three-body evidence")
	}
	T := 1000.0
	if s := os.Getenv("THREEBODY_T"); s != "" {
		T, _ = strconv.ParseFloat(s, 64)
	}
	only := os.Getenv("THREEBODY_CASES")
	fmt.Println("| case | ends | within 10⁻⁶ until | 10⁻⁵ | 10⁻³ | largest error by the end | reference good until |")
	fmt.Println("|---|---|---|---|---|---|---|")
	report := func(name string, d int, m, y0 []float64) {
		if only != "" && !strings.Contains(","+only+",", ","+name+",") {
			return
		}
		l := newKeeping(d, m, y0, T, maxRetained)
		for !l.advance(math.MaxInt) {
		}
		// The error swings with the orbits, so a coarse plan steps over its
		// first crossing: 32 times a unit, as far as WASM's memory goes.
		times := Times(T, int(math.Min(32*T, 160000))+1)
		for len(times) > 0 && times[len(times)-1] > l.r.h.End {
			times = times[:len(times)-1]
		}
		v := newRevisiting(l, times)
		for !v.advance(math.MaxInt) {
		}
		rough, _ := taylorRunIn(d, ddFrom, m, y0, times, 1e-28, 30)
		ref, _ := taylorRunIn(d, ddFrom, m, y0, times, 1e-31, 36)
		until := func(th float64, miss func(k, q int) float64) float64 {
			for k := range times {
				for q := 0; q < 3*d; q++ {
					if miss(k, q) > th {
						return times[max(0, k-1)]
					}
				}
			}
			return times[len(times)-1]
		}
		off := func(k, q int) float64 { return math.Abs(v.nodes[k].y[q] - ref[k][q].Float()) }
		worst := 0.0
		for k := range times {
			for q := 0; q < 3*d; q++ {
				worst = math.Max(worst, off(k, q))
			}
		}
		fmt.Printf("| %s | %.4g | %.1f | %.1f | %.1f | %.1e | %.1f |\n", name, l.r.h.End, until(1e-6, off), until(1e-5, off), until(1e-3, off), worst,
			until(1e-9, func(k, q int) float64 { return math.Abs(rough[k][q].Sub(ref[k][q]).Float()) }))
	}
	for _, c := range Corpus() {
		q := Request{Bodies: c.Bodies}
		report(c.Name, 2, q.masses(), q.initial())
	}
	for _, c := range SpatialCorpus() {
		q := SpatialRequest{Bodies: c.Bodies}
		report(c.Name, 3, q.masses(), q.initial())
	}
}
