package engine

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"
)

// The standalone workspaces' preset requests, as their builders give them
// to the worker (scripts/capacity-fixtures.mjs).
type capacityWorkspaces struct {
	Lace []struct {
		Title   string      `json:"title"`
		Request LaceRequest `json:"request"`
	} `json:"lace"`
	Garden []struct {
		Title   string        `json:"title"`
		Request GardenRequest `json:"request"`
	} `json:"garden"`
	Loom []struct {
		Title   string      `json:"title"`
		Request LoomRequest `json:"request"`
	} `json:"loom"`
}

func loadCapacityWorkspaces(t *testing.T) capacityWorkspaces {
	t.Helper()
	data, err := os.ReadFile("testdata/capacity-workspaces.json")
	if err != nil {
		t.Fatal(err)
	}
	var w capacityWorkspaces
	if err := json.Unmarshal(data, &w); err != nil {
		t.Fatal(err)
	}
	return w
}

func millis(start time.Time) float64 { return float64(time.Since(start).Microseconds()) / 1000 }

// #585's utilization report for the lace, garden and loom presets, and for
// each lace tiling at its deepest admitted depth: which ceiling ends each
// generation and how close the others come.
//
//	CAPACITY_REPORT=1 go test ./engine -run TestCapacityWorkspaceReport -v
func TestCapacityWorkspaceReport(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 to print #585's workspace report")
	}
	w := loadCapacityWorkspaces(t)

	fmt.Println("### Lace presets")
	fmt.Println("| Preset | Tiling | Depth | Tiles | Strokes | Stopped | Pending | Processed | Omitted depth/precision | Bytes | Native ms |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
	lace := func(title string, q LaceRequest) {
		start := time.Now()
		r, err := ComputeLace(q)
		ms := millis(start)
		if err != nil {
			fmt.Printf("| %s | %s | %d | refused: %v |\n", title, q.Tiling, q.Depth, err)
			return
		}
		b, _ := json.Marshal(r)
		fmt.Printf("| %s | %s | %d | %d | %d | %s | %d | %d | %d/%d | %d | %.1f |\n", title, q.Tiling, q.Depth,
			len(r.Center), len(r.ArcRadius), r.Stopped, r.Pending, r.Processed, r.Omitted.Depth, r.Omitted.Precision, len(b), ms)
	}
	for _, p := range w.Lace {
		lace(p.Title, p.Request)
	}
	fmt.Println()
	fmt.Println("### Each tiling at its deepest admitted depth, star and loop motifs")
	fmt.Println("| Request | Tiling | Depth | Tiles | Strokes | Stopped | Pending | Processed | Omitted depth/precision | Bytes | Native ms |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
	loop := w.Lace[len(w.Lace)-2].Request.Loop
	for _, tiling := range []string{"7,3", "5,4", "4,5", "3,7"} {
		depth := LaceMaxDepth
		if tiling == "3,7" {
			depth = LaceMaxDepthTriangles
		}
		lace("star", LaceRequest{Tiling: tiling, Depth: depth, MaxTiles: LaceMaxTiles, StarPoint: 0.3})
		lace("drawn leaf", LaceRequest{Tiling: tiling, Depth: depth, MaxTiles: LaceMaxTiles, StarPoint: 0.3, Motif: "loop", Size: 1, Loop: loop})
	}

	fmt.Println()
	fmt.Println("### Garden presets")
	fmt.Println("| Preset | Circles | Stopped | Pending | Processed | Omitted radius/depth/view | Bytes | Native ms |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- |")
	garden := func(title string, q GardenRequest) {
		start := time.Now()
		r, err := ComputeGarden(q)
		ms := millis(start)
		if err != nil {
			fmt.Printf("| %s | refused: %v |\n", title, err)
			return
		}
		b, _ := json.Marshal(r)
		fmt.Printf("| %s | %d | %s | %d | %d | %d/%d/%d | %d | %.1f |\n", title, len(r.Radius), r.Stopped, r.Pending, r.Processed,
			r.Omitted.Radius, r.Omitted.Depth, r.Omitted.View, len(b), ms)
	}
	for _, p := range w.Garden {
		garden(p.Title, p.Request)
	}
	// The finest circle the controls admit, unwindowed.
	q := w.Garden[0].Request
	q.MinRadius = 1e-4
	garden("rose window, min radius 1e-4", q)

	fmt.Println()
	fmt.Println("### Loom presets")
	fmt.Println("| Preset | Map | Members | Points | Evaluations | Numeric entries | Exhausted | Bytes | Native ms |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
	loom := func(title string, q LoomRequest) {
		start := time.Now()
		r, err := ComputeLoom(q)
		ms := millis(start)
		if err != nil {
			fmt.Printf("| %s | %s | refused: %v |\n", title, q.Map, err)
			return
		}
		b, _ := json.Marshal(r)
		fmt.Printf("| %s | %s | %d | %d | %d | %d | %v | %d | %.1f |\n", title, q.Map, len(r.Members), r.Points, r.Evaluations, r.NumericEntries, r.Exhausted, len(b), ms)
	}
	for _, p := range w.Loom {
		loom(p.Title, p.Request)
	}
	// Each preset at the finest controls: 1,024 samples, the finest tolerance.
	for _, p := range w.Loom {
		q := p.Request
		q.Samples, q.Tolerance = 1024, 1e-6
		loom(p.Title+" (1,024 samples, tolerance 1e-6)", q)
	}
}
