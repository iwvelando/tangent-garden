package engine3

// #586 research: the largest admitted settings of each spatial family, and
// which budget stops them first. Presets edited to their ceilings, through
// the production evaluator. Run with
//
//	CAPACITY_REPORT=1 go test ./engine3 -run TestCapacity586Adversarial -v -timeout 60m
//
// Nothing from this branch merges.

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

// adversarial586 returns the boundary cases: a preset's request edited.
func adversarial586(t testing.TB) []struct {
	name string
	q    Request
} {
	f := loadCapacity586(t)
	get := func(name string) Request {
		var q Request
		if err := json.Unmarshal(f.Spatial[name], &q); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		return q
	}
	type c = struct {
		name string
		q    Request
	}
	var out []c
	for _, refine := range []int{0, 1, 2, 3} {
		q := get("A gyroid, cut open")
		q.Implicit.Cells, q.Implicit.Refine = 64, refine
		out = append(out, c{"gyroid, 64³ cells, refine " + string(rune('0'+refine)), q})
	}
	for _, refine := range []int{0, 3} {
		q := get("The tanglecube")
		q.Implicit.Cells, q.Implicit.Refine = 64, refine
		out = append(out, c{"tanglecube, 64³ cells, refine " + string(rune('0'+refine)), q})
	}
	{
		q := get("A double torus")
		q.Implicit.Cells, q.Implicit.Refine = 128, 3
		out = append(out, c{"double torus, 128 cells long side, refine 3", q})
	}
	{
		q := get("A Klein bottle in twenty-four slices")
		q.Implicit.Cells, q.Implicit.Refine = 64, 3
		out = append(out, c{"Klein bottle, 64 cells, refine 3, 24 sections", q})
	}
	{
		q := get("A deltoid of light beneath a monkey saddle")
		q.Rays.Receiver.Refine = 3
		out = append(out, c{"deltoid receiver, 960 bins, refine 3", q})
	}
	{
		q := get("A torus woven from one point")
		g := *q.Surface.Geodesics
		g.Samples = maxGeodesicPoints/g.Count - 1
		g.Length *= 20
		q.Surface.Geodesics = &g
		out = append(out, c{"torus fan, 32 threads at the point ceiling, 20× length", q})
	}
	return out
}

func TestCapacity586Adversarial(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 for the #586 capacity report")
	}
	var rows []row586
	for _, a := range adversarial586(t) {
		r := row586{name: a.name}
		Research586Reset()
		var e Engine
		start := time.Now()
		result, err := e.Compute(a.q)
		if err == nil && a.q.Format == "rays" {
			a.q.Rays.Receiver.At += 1e-3 * a.q.Rays.Receiver.Size
			Research586Reset()
			result, err = e.Compute(a.q)
		}
		r.ms = float64(time.Since(start).Microseconds()) / 1000
		if err != nil {
			r.refused = err.Error()
		} else {
			measure586(&r, a.q, result)
		}
		rows = append(rows, r)
	}
	report586(t, "Adversarial spatial settings", rows)
}
