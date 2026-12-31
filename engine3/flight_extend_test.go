package engine3

import (
	"fmt"
	"math/rand"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

// FLIGHT_EXTEND=1 go test ./engine3 -run TestFlightExtend -v
//
// The hero followed further, turn by turn: the gap left and the smallest size
// that keeps a 1 mm clearance for two tubes. Then how ordinary the hero's
// window is: the same length and tube from places drawn evenly in time.
func TestFlightExtend(t *testing.T) {
	if os.Getenv("FLIGHT_EXTEND") == "" {
		t.Skip("set FLIGHT_EXTEND=1 to follow the hero further")
	}
	last := flightCandidate{Gap: 9}
	for _, c := range flightPrefixesFrom(Vec3{-1.32, -2.43, 13.43}, 9, 2, 0.05) {
		if c.Word == last.Word && c.Gap > 0.85*last.Gap {
			continue
		}
		last = c
		fmt.Printf("to t %.3f  %-12s gap %.3f  size for 6 mm %.0f, for 2 mm %.0f\n", c.End, c.Word, c.Gap, 7.04/c.Ratio+6, 3.04/c.Ratio+2)
	}
	rng := rand.New(rand.NewSource(1))
	steps := maxFieldSteps
	maxFieldSteps = 1 << 30
	defer func() { maxFieldSteps = steps }()
	v := FieldRequest{X: lorenzX, Y: lorenzY, Z: lorenzZ, A: 28}
	f, _, _ := v.system()
	r := newTrajectory(f.system(), Vec3{1, 1, 20}, 0, 3000, 200, 1e-8)
	const n = 4000
	for _, span := range []float64{3, 4.5, 7.9} {
		starts := make([]Vec3, n)
		for i := range starts {
			starts[i], _ = r.at(20 + rng.Float64()*2970)
		}
		var open, both, wings atomic.Int32
		var wg sync.WaitGroup
		for w := range 8 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for i := w; i < n; i += 8 {
					cs := flightPrefixesFrom(starts[i], span+0.02, 2, 0.05)
					c := cs[len(cs)-1]
					ok := c.Ratio >= 7.04/174
					three := min(strings.Count(c.Word, "L"), strings.Count(c.Word, "R")) >= 3
					if ok {
						open.Add(1)
					}
					if three {
						wings.Add(1)
					}
					if ok && three {
						both.Add(1)
					}
				}
			}()
		}
		wg.Wait()
		fmt.Printf("%d windows of %.2f: %d keep 6 mm + 1 at 180 mm, %d turn three times on each wing, %d do both\n", n, span, open.Load(), wings.Load(), both.Load())
	}
}
