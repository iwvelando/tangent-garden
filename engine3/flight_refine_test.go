package engine3

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"os"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
)

// flightStep is one state of a candidate's prefix: what a print that stops
// there would have.
type flightCandidate struct {
	Seed        Vec3
	End         float64
	Left, Right int
	Word        string
	Gap         float64 // least distance between strands, world units
	Extent      float64
	Ratio       float64 // Gap / Extent
	Length      float64
}

// flightPrefixes integrates a seed and returns, for each count of turns,
// the best normalized gap a prefix ending with it keeps. Strands nearer
// than sep along the path are one strand.
func flightPrefixes(seed Vec3, span, sep float64) []flightCandidate {
	return flightPrefixesFrom(seed, span, sep, 0.5)
}

// flightPrefixesFrom follows prefixes down to the given least gap.
func flightPrefixesFrom(seed Vec3, span, sep, least float64) []flightCandidate {
	const dt = 0.005
	v := FieldRequest{X: lorenzX, Y: lorenzY, Z: lorenzZ, A: 28}
	f, _, _ := v.system()
	r := newTrajectory(f.system(), seed, 0, span, 200, 1e-9)
	n := int(span / dt)
	p := make([]Vec3, n+1)
	s := make([]float64, n+1)
	for i := range p {
		p[i], _ = r.at(float64(i) * dt)
		if i > 0 {
			s[i] = s[i-1] + p[i].sub(p[i-1]).norm()
		}
	}
	gap := 2.5
	lo, hi := p[0], p[0]
	word := ""
	var out []flightCandidate
	for j := 1; j < n; j++ {
		for i := j - 1; i >= 0; i-- {
			d := p[i].sub(p[j])
			lim := gap + 2.6
			if math.Abs(d.X) > lim || math.Abs(d.Y) > lim || math.Abs(d.Z) > lim || s[j]-s[i+1] < sep {
				continue
			}
			gap = math.Min(gap, chordGap(p[i], p[i+1], p[j], p[j+1]))
		}
		if gap < least {
			break
		}
		lo = Vec3{math.Min(lo.X, p[j].X), math.Min(lo.Y, p[j].Y), math.Min(lo.Z, p[j].Z)}
		hi = Vec3{math.Max(hi.X, p[j].X), math.Max(hi.Y, p[j].Y), math.Max(hi.Z, p[j].Z)}
		a, b, c := p[j-1].X, p[j].X, p[j+1].X
		if b > 0 && b > a && b >= c {
			word += "R"
		} else if b < 0 && b < a && b <= c {
			word += "L"
		}
		e := hi.sub(lo)
		ext := math.Max(e.X, math.Max(e.Y, e.Z))
		x := flightCandidate{Seed: seed, End: float64(j) * dt, Left: strings.Count(word, "L"), Right: strings.Count(word, "R"), Word: word, Gap: gap, Extent: ext, Ratio: gap / ext, Length: s[j]}
		// The longest prefix at this count and gap.
		if k := len(out) - 1; k >= 0 && out[k].Word == word && out[k].Gap == gap {
			out[k] = x
		} else {
			out = append(out, x)
		}
	}
	return out
}

// FLIGHT_REFINE=<search.json> go test ./engine3 -run TestFlightRefine -v
//
// From the search's windows, seeds of two decimals near each one's first
// state, climbed toward the widest gap for each count of turns.
func TestFlightRefine(t *testing.T) {
	file := os.Getenv("FLIGHT_REFINE")
	if file == "" {
		t.Skip("set FLIGHT_REFINE to the search's results")
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	var found map[string][]struct {
		Seed Vec3
		End  float64
	}
	if err := json.Unmarshal(data, &found); err != nil {
		t.Fatal(err)
	}
	var seeds []Vec3
	for _, k := range []string{"0.6", "0.8", "1", "1.2", "1.5"} {
		last := Vec3{}
		m := 0
		for _, w := range found[k] {
			if w.Seed.sub(last).norm() < 2 {
				continue
			}
			last = w.Seed
			if seeds = append(seeds, w.Seed); m == 20 {
				break
			}
			m++
		}
	}
	// The attractor, as a long run past its transient: a seed farther than
	// 0.1 from it would open with a transient of its own.
	near := attractorDistance()
	round := func(x float64) float64 { return math.Round(x*100) / 100 }
	best := map[[2]int]flightCandidate{}
	var mu sync.Mutex
	key := func(c flightCandidate) [2]int { return [2]int{min(c.Left, c.Right), max(c.Left, c.Right)} }
	var wg sync.WaitGroup
	jobs := make(chan int)
	workers := max(1, runtime.NumCPU()-3)
	for w := range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rng := rand.New(rand.NewSource(int64(w + 1)))
			for j := range jobs {
				at := seeds[j%len(seeds)]
				if j >= len(seeds) {
					// Climb from a kept candidate or a window.
					mu.Lock()
					if rng.Intn(3) > 0 {
						ks := make([][2]int, 0, len(best))
						for k := range best {
							ks = append(ks, k)
						}
						slices.SortFunc(ks, func(a, b [2]int) int { return (a[0]*100 + a[1]) - (b[0]*100 + b[1]) })
						at = best[ks[rng.Intn(len(ks))]].Seed
					}
					mu.Unlock()
					size := []float64{0.02, 0.1, 0.5, 1.5}[rng.Intn(4)]
					at = Vec3{at.X + rng.NormFloat64()*size, at.Y + rng.NormFloat64()*size, at.Z + rng.NormFloat64()*size}
				}
				at = Vec3{round(at.X), round(at.Y), round(at.Z)}
				if near(at) > 0.1 {
					continue
				}
				cs := flightPrefixes(at, 9, 2)
				mu.Lock()
				for _, c := range cs {
					if min(c.Left, c.Right) < 3 {
						continue
					}
					if b, ok := best[key(c)]; !ok || c.Ratio > b.Ratio {
						best[key(c)] = c
					}
				}
				mu.Unlock()
			}
		}()
	}
	for j := range 60000 {
		jobs <- j
	}
	close(jobs)
	wg.Wait()
	var all []flightCandidate
	for _, c := range best {
		all = append(all, c)
	}
	slices.SortFunc(all, func(a, b flightCandidate) int {
		return (a.Left+a.Right)*100 + min(a.Left, a.Right) - (b.Left+b.Right)*100 - min(b.Left, b.Right)
	})
	for _, c := range all {
		// The size a 3 mm tube needs for a 1 mm gap.
		fmt.Printf("%dL %dR %-18s T %6.3f gap %.3f extent %.2f ratio %.5f size for 3 mm + 1: %.0f mm  length %.0f seed %v off the attractor %.3f\n", c.Left, c.Right, c.Word, c.End, c.Gap, c.Extent, c.Ratio, 4.04/c.Ratio+3, c.Length, c.Seed, near(c.Seed))
	}
}

// attractorDistance returns the distance from a point to a run of 3,000
// time units past its transient, up to 0.5.
func attractorDistance() func(Vec3) float64 {
	steps := maxFieldSteps
	maxFieldSteps = 1 << 30
	defer func() { maxFieldSteps = steps }()
	const span, dt, cell = 3000., 0.004, 0.5
	v := FieldRequest{X: lorenzX, Y: lorenzY, Z: lorenzZ, A: 28}
	f, _, _ := v.system()
	r := newTrajectory(f.system(), Vec3{1, 1, 20}, 0, span, 200, 1e-8)
	n := int(span / dt)
	p := make([]Vec3, 0, n)
	for i := int(20 / dt); i <= n; i++ {
		q, _ := r.at(float64(i) * dt)
		p = append(p, q)
	}
	key := func(q Vec3) [3]int {
		return [3]int{int(math.Floor(q.X / cell)), int(math.Floor(q.Y / cell)), int(math.Floor(q.Z / cell))}
	}
	grid := map[[3]int][]int32{}
	for i := 0; i+1 < len(p); i++ {
		// A chord is at most about a unit long: name it by points along it.
		last := [3]int{1 << 30}
		for u := 0.; u <= 1; u += 0.25 {
			if k := key(p[i].add(p[i+1].sub(p[i]).mul(u))); k != last {
				grid[k] = append(grid[k], int32(i))
				last = k
			}
		}
	}
	return func(q Vec3) float64 {
		best, k := cell, key(q)
		for a := -1; a <= 1; a++ {
			for b := -1; b <= 1; b++ {
				for c := -1; c <= 1; c++ {
					for _, i := range grid[[3]int{k[0] + a, k[1] + b, k[2] + c}] {
						best = math.Min(best, chordGap(p[i], p[i+1], q, q.add(Vec3{X: 1e-9})))
					}
				}
			}
		}
		return best
	}
}
