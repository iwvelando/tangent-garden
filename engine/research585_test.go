package engine

import "testing"

// The research bench's setter accepts only the listed candidates, and the
// production ceilings refuse what a candidate admits until it is set.
func TestResearch585Caps(t *testing.T) {
	defer func() {
		if err := Research585(1000, 5_000_000); err != nil {
			t.Fatal(err)
		}
	}()
	q := LaceRequest{Tiling: "7,3", Depth: 8, MaxTiles: 2000, StarPoint: 0.3}
	if _, err := ComputeLace(q); err == nil {
		t.Fatal("production admitted 2,000 tiles")
	}
	for _, bad := range [][2]int{{1200, 5_000_000}, {1000, 6_000_000}, {0, 0}} {
		if err := Research585(bad[0], bad[1]); err == nil {
			t.Errorf("%v was accepted", bad)
		}
	}
	if LaceMaxTiles != 1000 || maxIterates != 5_000_000 {
		t.Fatalf("a refused candidate changed the ceilings: %d, %d", LaceMaxTiles, maxIterates)
	}
	if err := Research585(2000, 10_000_000); err != nil {
		t.Fatal(err)
	}
	r, err := ComputeLace(q)
	if err != nil || len(r.Center) != 2000 || r.Stopped != "count" {
		t.Fatalf("2,000-tile candidate: %d tiles, stopped %q, %v", len(r.Center), r.Stopped, err)
	}
	if LaceMaxCandidates != 20000 {
		t.Errorf("candidates %d, want ten per tile", LaceMaxCandidates)
	}
}
