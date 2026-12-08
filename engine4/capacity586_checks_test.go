package engine4

// #586 research: an independent check of the 4D point budget's
// candidates, in the evaluator's own geometry. Run with
//
//	CAPACITY_REPORT=1 go test ./engine4 -run TestCapacity586Check -v
//
// Nothing from this branch merges.

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sort"
	"strings"
	"testing"
	"time"
)

// A root journey drawn at 4,096 intervals, admitted by a larger point
// budget, against the same journey at 2,048: both are drawn within
// 2·10⁻⁴ of the path's scale, so every lifted 4D point of the finer
// drawing must lie within twice that of the coarser polyline, found by
// parameter. The scale here is the drawing's radius.
func TestCapacity586CheckRootPoints(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1")
	}
	b, err := os.ReadFile("testdata/capacity586.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures map[string]json.RawMessage
	if err := json.Unmarshal(b, &fixtures); err != nil {
		t.Fatal(err)
	}
	defer Research586Caps(65536, 32)
	var out strings.Builder
	fmt.Fprintf(&out, "\n| Journey | Intervals | Point budget | Emitted | Largest gap to the 2,048 drawing / radius | Native ms |\n| --- | --- | --- | --- | --- | --- |\n")
	for _, name := range []string{"A ripple that grazes zero", "Twelve ripples", "Twice around zero", "A drawn leaf around zero"} {
		run := func(samples, points int) (Result, time.Duration, error) {
			var q Request
			json.Unmarshal(fixtures[name], &q)
			q.Samples = samples
			if err := Research586Caps(points, 32); err != nil {
				t.Fatal(err)
			}
			start := time.Now()
			r, err := Compute(q)
			return r, time.Since(start), err
		}
		coarse, _, err := run(2048, 65536)
		if err != nil {
			t.Fatal(err)
		}
		lifted := map[string]Path{}
		for _, p := range coarse.Paths {
			if len(p.FourPoints) > 0 {
				lifted[p.Source] = p
			}
		}
		for _, points := range []int{65536, 98304, 131072} {
			fine, took, err := run(4096, points)
			if err != nil {
				fmt.Fprintf(&out, "| %s | 4,096 | %d | refused: %v | | |\n", name, points, err)
				continue
			}
			gap := 0.
			for _, p := range fine.Paths {
				c, ok := lifted[p.Source]
				if !ok || len(p.FourPoints) == 0 {
					continue
				}
				for i, x := range p.FourPoints {
					s := p.Parameters[i]
					j := sort.SearchFloat64s(c.Parameters, s)
					j = max(1, min(len(c.Parameters)-1, j))
					a, d := c.FourPoints[j-1], c.FourPoints[j]
					gap = math.Max(gap, segment4(x, a, d))
				}
			}
			fmt.Fprintf(&out, "| %s | 4,096 | %d | %d | %.1e | %.1f |\n", name, points, fine.EmittedPoints, gap/fine.Radius, float64(took.Microseconds())/1000)
		}
	}
	t.Log(out.String())
}

func segment4(x, a, d Vec4) float64 {
	var v, w [4]float64
	for k := range 4 {
		v[k], w[k] = d[k]-a[k], x[k]-a[k]
	}
	n, dot := 0., 0.
	for k := range 4 {
		n += v[k] * v[k]
		dot += w[k] * v[k]
	}
	s := 0.
	if n > 0 {
		s = math.Max(0, math.Min(1, dot/n))
	}
	sum := 0.
	for k := range 4 {
		e := w[k] - s*v[k]
		sum += e * e
	}
	return math.Sqrt(sum)
}
