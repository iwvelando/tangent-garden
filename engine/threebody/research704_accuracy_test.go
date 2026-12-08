package threebody

import (
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

// Where each fixture leaves 10⁻⁶ and 10⁻³ of the double-double reference,
// and how far the reference itself can be trusted: where its order 30 at
// 10⁻²⁸ leaves its order 36 at 10⁻³¹ by 10⁻⁹. In WASM, as published:
//
//	CAPACITY_REPORT=1 GOOS=js GOARCH=wasm go test -exec "$(go env GOROOT)/lib/wasm/go_js_wasm_exec" \
//	  ./engine/threebody -run TestResearch704Accuracy -v -timeout 120m
//
// RESEARCH704_T sets the duration, RESEARCH704_CASES some of the cases.
func TestResearch704Accuracy(t *testing.T) {
	report704(t)
	T := 3000.0
	if s := os.Getenv("RESEARCH704_T"); s != "" {
		T, _ = strconv.ParseFloat(s, 64)
	}
	only := os.Getenv("RESEARCH704_CASES")
	fmt.Println("| case | ends | within 1e-6 until | within 1e-3 until | error at 100 | 300 | 1000 | 3000 | 10000 | reference good until | reference steps | time |")
	fmt.Println("|---|---|---|---|---|---|---|---|---|---|---|---|")
	for _, f := range fixtures704() {
		if only != "" && !strings.Contains(","+only+",", ","+f.name+",") {
			continue
		}
		start := time.Now()
		n := int(2*T) + 1
		times := Times(T, n)
		l := NewLong(f.sys.d, f.sys.m, f.y, T, LongTolerance, LongAttempts)
		p := l.at(times)
		if len(p) < 3 {
			continue
		}
		times = times[:len(p)]
		c := 3 * f.sys.d
		ref, stats := taylorRunIn(f.sys.d, ddFrom, f.sys.m, f.y, times, 1e-28, 30)
		fine, _ := taylorRunIn(f.sys.d, ddFrom, f.sys.m, f.y, times, 1e-31, 36)
		until := func(th float64, miss func(k int) float64) string {
			for k := range times {
				if miss(k) > th {
					return fmt.Sprintf("%.1f", times[max(0, k-1)])
				}
			}
			return "the end"
		}
		worst := make([]float64, len(p))
		w := 0.0
		miss := func(k int) float64 {
			d := 0.0
			for q := 0; q < c; q++ {
				d = math.Max(d, math.Abs(p[k].y[q]-fine[k][q].Float()))
			}
			return d
		}
		for k := range p {
			w = math.Max(w, miss(k))
			worst[k] = w
		}
		at := func(x float64) string {
			if k := int(2 * x); k < len(worst) {
				return fmt.Sprintf("%.1e", worst[k])
			}
			return "—"
		}
		good := until(1e-9, func(k int) float64 {
			d := 0.0
			for q := 0; q < c; q++ {
				d = math.Max(d, math.Abs(ref[k][q].Sub(fine[k][q]).Float()))
			}
			return d
		})
		fmt.Printf("| %s | %.1f | %s | %s | %s | %s | %s | %s | %s | %s | %d | %v |\n", f.name, times[len(times)-1], until(1e-6, miss), until(1e-3, miss),
			at(100), at(300), at(1000), at(3000), at(10000), good, stats.steps, time.Since(start).Round(time.Second))
	}
}
