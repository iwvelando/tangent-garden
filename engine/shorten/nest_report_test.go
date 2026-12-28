package shorten

import (
	"fmt"
	"math"
	"os"
	"testing"
	"time"
)

// The shipped studies (web/shorten/model.ts), as the app requests them.
type nestCase struct {
	name     string
	q        FrameRequest
	count    int
	spacing  string
	exact    []float64 // unused
	seedLoop Loop      // the same seed for the arclength solver
}

func shippedStudies(t testing.TB) []nestCase {
	flower := func(b Bloom) (FrameRequest, Loop) {
		b.Radius = 1
		return FrameRequest{Bloom: &BloomRequest{Seed: b, Nodes: 512, Tau: 0.0025, Horizon: 0.999}}, Loop{Terms: flowerTerms(b)}
	}
	mk := func(name string, b Bloom, count int, spacing string) nestCase {
		q, l := flower(b)
		return nestCase{name: name, q: q, count: count, spacing: spacing, seedLoop: l}
	}
	loop := func(name string, l Loop, count int, spacing string) nestCase {
		return nestCase{name: name, q: FrameRequest{Loop: &LoopRequest{Loop: l, Horizon: 0.999}}, count: count, spacing: spacing, seedLoop: l}
	}
	return []nestCase{
		mk("flower 5 0.3", Bloom{Petals: 5, Depth: 0.3}, 24, "early"),
		mk("trefoil 3 0.5", Bloom{Petals: 3, Depth: 0.5}, 24, "early"),
		mk("six petals 0.3", Bloom{Petals: 6, Depth: 0.3}, 24, "early"),
		mk("eight ruffled", Bloom{Petals: 8, Depth: 0.15, Ruffles: 32, Ruffle: 0.01, Phase: 0.4}, 24, "early"),
		loop("leaf outline", Loop{Points: exampleLeaf}, 24, "early"),
		loop("leaf 8 terms", Loop{Terms: leafTerms(t, 8)}, 24, "early"),
		{name: "convex 3 1/16", q: FrameRequest{Convex: &Request{Seed: Seed{Radius: 1, Mode: 3, Epsilon: 1.0 / 16}, Nodes: 256, Tau: 0.005, Horizon: 0.999}}, count: 16, spacing: "radius"},
	}
}

func spacedAt(f, end float64, spacing string) float64 {
	switch spacing {
	case "time":
		return end * f
	case "early":
		return end * f * f * f
	}
	return end * (1 - (1-f)*(1-f))
}

func studyTimes(end float64, n int, spacing string) []float64 {
	ts := make([]float64, n)
	for j := range ts {
		ts[j] = spacedAt(float64(j)/float64(n), end, spacing)
	}
	return ts
}

func sampleAll(t testing.TB, e Evolution, ts []float64) []Contour {
	t.Helper()
	var out []Contour
	for len(ts) > 0 {
		k := min(maxTimes, len(ts))
		r, err := e.Frames(ts[:k])
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, r.Contours...)
		ts = ts[k:]
	}
	return out
}

func minKappa(c Contour) float64 { return c.MinKappa }

// NEST_REPORT=1 prints #782's tables.
func TestNestReport(t *testing.T) {
	if os.Getenv("NEST_REPORT") == "" {
		t.Skip("set NEST_REPORT=1")
	}
	fmt.Println("study | spacing | adjacent inside/close/cross/outside | all pairs | first adjacent inside | oracle disagreements")
	for _, c := range shippedStudies(t) {
		e, err := c.q.Evolve()
		if err != nil {
			t.Fatal(err)
		}
		r, _ := e.Frames(nil)
		for _, spacing := range []string{"early", "radius", "time"} {
			start := time.Now()
			cs := sampleAll(t, e, studyTimes(r.End, c.count, spacing))
			took := time.Since(start)
			start = time.Now()
			adj, all := map[string]int{}, map[string]int{}
			firstIn, bad := -1, 0
			for i := range cs {
				for j := i + 1; j < len(cs); j++ {
					rel := Nest(cs[i], cs[j], 0).Relation
					all[rel]++
					if ex := exactRelation(cs[i], cs[j]); ex != rel && !(rel == NestClose && ex == NestInside) {
						bad++
					}
					if j == i+1 {
						adj[rel]++
						if rel == NestInside && firstIn < 0 {
							firstIn = i
						}
						if rel != NestInside {
							firstIn = -1
						}
					}
				}
			}
			show := func(m map[string]int) string {
				return fmt.Sprintf("%d/%d/%d/%d", m[NestInside], m[NestClose], m[NestCross], m[NestOutside])
			}
			fmt.Printf("%s | %s | %s | %s | %d (t=%.4fT) | %d | sample %v\n", c.name, spacing, show(adj), show(all), firstIn, cs[max(0, firstIn)].T/r.Extinction, bad, took.Round(time.Millisecond))
			_ = start
		}
	}
	fmt.Println("\nstudy | first time convex /T | area left then | radial ripple then | earliest t whose outline lies inside the seed /T | its ripple")
	for _, c := range shippedStudies(t) {
		e, _ := c.q.Evolve()
		r, _ := e.Frames(nil)
		at := func(x float64) Contour { return sampleAll(t, e, []float64{x})[0] }
		bisect := func(ok func(float64) bool) float64 {
			lo, hi := 0.0, r.End
			if ok(0) {
				return 0
			}
			for range 40 {
				m := (lo + hi) / 2
				if ok(m) {
					hi = m
				} else {
					lo = m
				}
			}
			return hi
		}
		tc := bisect(func(x float64) bool { k := at(x); return convexPolygon(k) })
		seed := at(0)
		ti := bisect(func(x float64) bool { return x > 0 && Nest(seed, at(x), 0).Relation == NestInside })
		a, b := at(tc), at(ti)
		fmt.Printf("%s | %.4f | %.3f | %.3f | %.4f | %.3f\n", c.name, tc/r.Extinction, a.Area/r.Area0, ripple(a), ti/r.Extinction, ripple(b))
	}
}

func convexPolygon(c Contour) bool {
	n := len(c.X)
	for i := range n {
		j, k := (i+1)%n, (i+2)%n
		if (c.X[j]-c.X[i])*(c.Y[k]-c.Y[j])-(c.Y[j]-c.Y[i])*(c.X[k]-c.X[j]) <= 0 {
			return false
		}
	}
	return true
}

// ripple is (greatest − least)/mean distance from the centroid.
func ripple(c Contour) float64 {
	lo, hi := math.Inf(1), 0.0
	for i := range c.X {
		d := math.Hypot(c.X[i]-c.CenterX, c.Y[i]-c.CenterY)
		lo, hi = min(lo, d), max(hi, d)
	}
	return (hi - lo) / ((hi + lo) / 2)
}
