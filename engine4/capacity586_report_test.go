package engine4

// #586 research: how close every 4D preset comes to each 4D ceiling,
// through the production evaluator. It reads the exact requests the page's
// worker sends (testdata/capacity586.json, from
// scripts/capacity586-fixtures.mjs) and the research-only peaks
// (research586.go). Run with
//
//	CAPACITY_REPORT=1 go test ./engine4 -run TestCapacity586 -v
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

type use586 struct {
	ceiling     string
	used, limit float64
}

func TestCapacity586Tesseract(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 for the #586 capacity report")
	}
	b, err := os.ReadFile("testdata/capacity586.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures map[string]json.RawMessage
	if err := json.Unmarshal(b, &fixtures); err != nil {
		t.Fatal(err)
	}
	names := make([]string, 0, len(fixtures))
	for n := range fixtures {
		names = append(names, n)
	}
	sort.Strings(names)
	type best struct {
		used, limit float64
		name        string
		count, near int
	}
	byCeiling := map[string]*best{}
	var lines strings.Builder
	fmt.Fprintf(&lines, "\n| Study | Object · mode | Native ms | Result KB | Evaluations | Uses ≥ 50%% |\n| --- | --- | --- | --- | --- | --- |\n")
	for _, name := range names {
		var q Request
		if err := json.Unmarshal(fixtures[name], &q); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		Research586Reset()
		start := time.Now()
		r, err := Compute(q)
		ms := float64(time.Since(start).Microseconds()) / 1000
		if err != nil {
			fmt.Fprintf(&lines, "| %s | %s · %s | %.1f | | | REFUSED: %v |\n", name, q.Object, q.Mode, ms, err)
			continue
		}
		p := Research586Read()
		var uses []use586
		add := func(c string, used, limit float64) { uses = append(uses, use586{c, used, limit}) }
		add("points emitted (65,536)", float64(r.EmittedPoints), float64(maxPoints))
		if p.Planned > 0 {
			add("points planned by the budget check (65,536)", float64(p.Planned), float64(maxPoints))
		}
		switch {
		case q.Object == "ball" || q.Object == "tube":
			add("curved sections (25)", float64(q.Count), 25)
			add("curved curves per direction (16)", float64(q.Curves), 16)
			add("curved samples (256)", float64(q.Samples), 256)
			add("curved family curves (512)", float64(p.Curves), maxCurves)
		case q.Mode == "section":
			add("sections (25)", float64(q.Count), 25)
		}
		if w := q.Weave; w != nil {
			if q.Mode == "paired" {
				add("paired fibers (32)", float64(q.Curves), 32)
				if w.Nearby != nil {
					add("nearby fibers (32)", float64(*w.Nearby), maxNearby)
				}
				if w.Path == "polygon" {
					add("sphere polygon vertices (12)", float64(len(w.Vertices)), maxPolygonVertices)
				}
			} else {
				add("weave latitudes (9)", float64(q.Count), 9)
				add("weave curves per latitude (16)", float64(q.Curves), 16)
			}
			add("weave samples (256)", float64(q.Samples), 256)
		}
		if rt := q.Root; rt != nil {
			add("root path intervals (4,096)", float64(q.Samples), rootMaxIntervals)
			add("root radius (0.25–4)", rt.Radius, rootMaxRadius)
			add("root center offset (3)", rt.Offset, rootMaxOffset)
			deg := rt.Degree
			if deg == 0 {
				deg = 2
			}
			add("root degree (6)", deg, rootMaxDegree)
			if rt.Path == "fourier" {
				add("root Fourier terms (16)", float64(len(rt.Terms)), rootMaxTerms)
				f := 0.
				for _, term := range rt.Terms {
					f = math.Max(f, math.Abs(float64(term.Frequency)))
				}
				add("root Fourier frequency (64)", f, rootMaxTermFrequency)
			}
			if rt.Path == "ripple" {
				add("root ripple amplitude (3)", rt.Ripple, rootMaxRipple)
				add("root ripple frequency (12)", math.Abs(rt.Frequency), rootMaxRippleFrequency)
			}
			if rt.Path != "" {
				add("root certification evaluations (1,048,576)", float64(p.Certify), rootCertifyBudget)
			}
		}
		text, _ := json.Marshal(r)
		var high []string
		for _, u := range uses {
			bb := byCeiling[u.ceiling]
			if bb == nil {
				bb = &best{limit: u.limit}
				byCeiling[u.ceiling] = bb
			}
			bb.count++
			if u.used/u.limit > bb.used/bb.limit {
				bb.used, bb.limit, bb.name = u.used, u.limit, name
			}
			if u.used >= 0.9*u.limit {
				bb.near++
			}
			if u.used >= 0.5*u.limit {
				high = append(high, fmt.Sprintf("%s %.0f%%", u.ceiling, 100*u.used/u.limit))
			}
		}
		fmt.Fprintf(&lines, "| %s | %s · %s | %.1f | %.0f | %d | %s |\n", name, q.Object, q.Mode, ms, float64(len(text))/1024, r.Evaluations, strings.Join(high, ", "))
	}
	ceilings := make([]string, 0, len(byCeiling))
	for c := range byCeiling {
		ceilings = append(ceilings, c)
	}
	sort.Strings(ceilings)
	var out strings.Builder
	fmt.Fprintf(&out, "\n### 4D presets: %d studies\n\n| Ceiling | Studies using it | Largest use | Share | By | ≥90%% |\n| --- | --- | --- | --- | --- | --- |\n", len(names))
	for _, c := range ceilings {
		bb := byCeiling[c]
		fmt.Fprintf(&out, "| %s | %d | %.4g | %.1f%% | %s | %d |\n", c, bb.count, bb.used, 100*bb.used/bb.limit, bb.name, bb.near)
	}
	t.Log(out.String() + lines.String())
}
