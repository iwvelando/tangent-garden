package shorten

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"
)

// #585's utilization report for the shortening presets, as the workspace
// asks for them (scripts/capacity-fixtures.mjs): the film's work against
// the solve ceilings, and the nest's frames.
//
//	CAPACITY_REPORT=1 go test ./engine/shorten -run TestCapacityShortenReport -v
func TestCapacityShortenReport(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 to print #585's shortening report")
	}
	data, err := os.ReadFile("../testdata/capacity-workspaces.json")
	if err != nil {
		t.Fatal(err)
	}
	var w struct {
		Shorten []struct {
			Title    string       `json:"title"`
			Contours int          `json:"contours"`
			Request  FrameRequest `json:"request"`
		} `json:"shorten"`
	}
	if err := json.Unmarshal(data, &w); err != nil {
		t.Fatal(err)
	}
	fmt.Printf("Ceilings: nodes %d, checkpoints %d, attempts %d, node updates %d\n\n", limits.Nodes, limits.Checkpoints, limits.Attempts, limits.NodeUpdates)
	fmt.Println("| Preset | Stop | Accepted | Attempted | Node updates | Checkpoints | Stride | Arm/samples | Solve ms | Nest frames ms | Nest bytes |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
	for _, p := range w.Shorten {
		start := time.Now()
		film, err := p.Request.Evolve()
		solve := float64(time.Since(start).Microseconds()) / 1000
		if err != nil {
			fmt.Printf("| %s | refused: %v |\n", p.Title, err)
			continue
		}
		head, err := film.Frames(nil)
		if err != nil {
			t.Fatal(err)
		}
		times := make([]float64, p.Contours)
		for j := range times {
			times[j] = head.End * float64(j) / float64(p.Contours)
		}
		start = time.Now()
		nest, err := film.Frames(times)
		frames := float64(time.Since(start).Microseconds()) / 1000
		if err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(nest)
		s := head.Stats
		arm := ""
		if a := head.Admission; a != nil {
			arm = fmt.Sprintf("%s/%d", a.Source, a.Samples)
		}
		fmt.Printf("| %s | %s | %d | %d | %d | %d | %d | %s | %.0f | %.1f | %d |\n", p.Title, head.Stop, s.Accepted, s.Attempted, s.NodeUpdates, s.Checkpoints, s.Stride, arm, solve, frames, len(b))
	}
}
