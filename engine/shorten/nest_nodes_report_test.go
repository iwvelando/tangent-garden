package shorten

import (
	"fmt"
	"math"
	"os"
	"testing"
)

// NEST_NODES=1 prints the stated uncertainty of a flower's early outlines, in
// millimeters at #782's 200 mm plaque, on more nodes than a request may ask.
func TestNestNodesReport(t *testing.T) {
	if os.Getenv("NEST_NODES") == "" {
		t.Skip("set NEST_NODES=1")
	}
	// The frame's clip less its margin, over the seed's reach.
	for _, c := range []struct {
		name string
		q    FrameRequest
		mm   float64
	}{{"flower 5 0.3", bloomRequest(5, 0.3), 95 / 1.3}, {"trefoil 3 0.5", bloomRequest(3, 0.5), 95 / 1.5}} {
		for _, n := range []int{512, 1024, 2048} {
			b := *c.q.Bloom
			b.Nodes = n
			film, err := solveBloom(b)
			if err != nil {
				t.Fatal(err)
			}
			head, _ := film.Frames(nil)
			x := &Tracer{q: FrameRequest{Bloom: &b}, film: film, head: head}
			for _, count := range []int{6, 24} {
				var shares []float64
				for _, s := range studyTimes(0.9975, count, "early") {
					shares = append(shares, s)
				}
				tr, err := x.Trace(shares)
				if err != nil {
					t.Fatal(err)
				}
				worst := 0.0
				for _, e := range tr.Errors {
					worst = math.Max(worst, e*c.mm)
				}
				fmt.Printf("%-14s %4d nodes, %2d early outlines: stated within %.4f mm\n", c.name, n, count, worst)
			}
		}
	}
}
