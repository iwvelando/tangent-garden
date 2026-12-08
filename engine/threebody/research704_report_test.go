package threebody

import (
	"fmt"
	"math"
	"os"
	"sort"
	"testing"
	"time"
)

func report704(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 to print the #704 evidence")
	}
}

// Every fixture at rising durations with the step budget lifted to 20
// million: how it ends, what it costs, what keeping every step would take
// and what the kept steps take.
//
//	CAPACITY_REPORT=1 go test ./engine/threebody -run TestResearch704Durations -v -timeout 30m
func TestResearch704Durations(t *testing.T) {
	report704(t)
	fmt.Println("| case | duration | ends | attempts | time | energy error | every step | kept steps | kept |")
	fmt.Println("|---|---|---|---|---|---|---|---|---|")
	for _, f := range fixtures704() {
		for _, d := range []float64{100, 300, 1000, 3000, 10000, 30000} {
			l := NewLong(f.sys.d, f.sys.m, f.y, d, LongTolerance, LongAttempts)
			start := time.Now()
			for !l.Advance(20000) {
			}
			el := time.Since(start)
			w := 8 * (2 + 2*f.sys.d*3)
			fmt.Printf("| %s | %g | %s (%s) at %.1f | %d | %v | %.1e | %.0f MiB | %d | %.1f MiB |\n", f.name, d, l.Terminal().Reason, l.Terminal().Check, l.Time(), l.Attempts(),
				el.Round(time.Millisecond), l.diag.EnergyError, float64(l.h.Accepted*w)/(1<<20), len(l.nodes), float64(l.bytes())/(1<<20))
			if l.Terminal().Reason != "end" || el > 30*time.Second {
				break
			}
		}
	}
}

// How far each sampling's drawing strays from the history, in page pixels
// at zoom 1 (1000 × 760, the whole history framed): 20,000 even samples
// joined by chords, as the study draws; the study's present density, 200 a
// time unit; and the kept steps joined by their cubics.
//
//	CAPACITY_REPORT=1 go test ./engine/threebody -run TestResearch704Sampling -v -timeout 30m
func TestResearch704Sampling(t *testing.T) {
	report704(t)
	fmt.Println("| case | duration | 20,000 even: max / p99 px | 200 a unit: samples | max / p99 px | kept 1e-4 | max / p99 px | kept 1e-5 | max / p99 px | kept 1e-6 | max / p99 px |")
	fmt.Println("|---|---|---|---|---|---|---|---|---|---|---|")
	for _, f := range fixtures704() {
		for _, dur := range []float64{100, f.long} {
			set := DefaultSettings()
			set.MaxAttempts = LongAttempts
			h := integrate(f.sys, 0, f.y, dur, set)
			if h.Terminal.Reason == "encounter" && h.End < 1 {
				break
			}
			c := f.sys.d * 3
			lo, hi := [3]float64{math.Inf(1), math.Inf(1), math.Inf(1)}, [3]float64{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
			for _, y := range h.ys {
				for i := 0; i < c; i++ {
					lo[i%f.sys.d], hi[i%f.sys.d] = math.Min(lo[i%f.sys.d], y[i]), math.Max(hi[i%f.sys.d], y[i])
				}
			}
			px := .9 * math.Min(1000/(hi[0]-lo[0]), 760/(hi[1]-lo[1]))
			if f.sys.d == 3 {
				px = 760 / (1.16 * math.Sqrt((hi[0]-lo[0])*(hi[0]-lo[0])+(hi[1]-lo[1])*(hi[1]-lo[1])+(hi[2]-lo[2])*(hi[2]-lo[2])))
			}
			stat := func(v []float64) string {
				sort.Float64s(v)
				return fmt.Sprintf("%.2g / %.2g", v[len(v)-1], v[len(v)*99/100])
			}
			point := func(y []float64, i int) [3]float64 {
				d := f.sys.d
				return [3]float64{px * y[d*i], px * y[d*i+1], px * z(d, y, d*i)}
			}
			// Each step's middle against the chord of the samples around
			// it, at most 20,000 of them.
			stride := max(1, len(h.ts)/20000)
			even := func(n int) string {
				ts := Times(dur, n)
				var miss []float64
				for j := stride; j < len(h.ts); j += stride {
					at := (h.ts[j-1] + h.ts[j]) / 2
					k := min(n-2, int(at/dur*float64(n-1)))
					if ts[k+1] > h.End {
						break
					}
					a, _ := h.State(ts[k])
					b, _ := h.State(ts[k+1])
					y, _ := h.State(at)
					w := 0.0
					for i := 0; i < 3; i++ {
						w = math.Max(w, segmentDistance(point(y, i), point(a, i), point(b, i)))
					}
					miss = append(miss, w)
				}
				return stat(miss)
			}
			dense := max(20000, int(200*dur))
			line := fmt.Sprintf("| %s | %g | %s | %d | %s |", f.name, h.End, even(20000), dense, even(dense))
			for _, tol := range []float64{1e-4, 1e-5, 1e-6} {
				l := NewLong(f.sys.d, f.sys.m, f.y, dur, tol, LongAttempts)
				for !l.Advance(20000) {
				}
				var miss []float64
				k := 0
				for j := stride; j < len(h.ts); j += stride {
					at := (h.ts[j-1] + h.ts[j]) / 2
					for k+2 < len(l.nodes) && l.nodes[k+1].t < at {
						k++
					}
					y, _ := h.State(at)
					miss = append(miss, px*cubicMiss(c, l.nodes[k], l.nodes[k+1], at, y))
				}
				line += fmt.Sprintf(" %d | %s |", len(l.nodes), stat(miss))
			}
			fmt.Println(line)
		}
	}
}
