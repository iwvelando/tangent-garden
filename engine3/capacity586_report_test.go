package engine3

// #586 research: how close every 3D preset, and each implicit preset's
// suggested scan, comes to each spatial ceiling, through the production
// evaluators. It reads the exact requests the page's worker sends
// (testdata/capacity586.json, from scripts/capacity586-fixtures.mjs) and
// the research-only peaks (research586.go). Run with
//
//	CAPACITY_REPORT=1 go test ./engine3 -run TestCapacity586 -v -timeout 30m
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

	"tangentgarden/engine/refine"
)

type capacityFixtures586 struct {
	Spatial map[string]json.RawMessage `json:"spatial"`
	Scans   map[string]ScanRequest     `json:"scans"`
}

func loadCapacity586(t testing.TB) capacityFixtures586 {
	t.Helper()
	b, err := os.ReadFile("testdata/capacity586.json")
	if err != nil {
		t.Fatal(err)
	}
	var f capacityFixtures586
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	return f
}

// A use of one ceiling by one study.
type use586 struct {
	ceiling string
	used    float64
	limit   float64
}

type row586 struct {
	name    string
	uses    []use586
	ms      float64
	bytes   int
	refused string
	notes   []string
}

func (r *row586) add(ceiling string, used, limit float64) {
	r.uses = append(r.uses, use586{ceiling, used, limit})
}

// walk calls visit for every object in a decoded JSON value, with its path.
func walk586(v any, path string, visit func(path string, o map[string]any)) {
	switch x := v.(type) {
	case map[string]any:
		visit(path, x)
		for k, c := range x {
			walk586(c, path+"."+k, visit)
		}
	case []any:
		for _, c := range x {
			walk586(c, path+"[]", visit)
		}
	}
}

func num586(o map[string]any, k string) float64 {
	f, _ := o[k].(float64)
	return f
}

// measure586 records one computed spatial result's uses of each ceiling.
func measure586(r *row586, q Request, result Result) {
	peaks := Research586Read()
	curve := q.Format != "surface" && q.Format != "rays" && q.Format != "implicit"
	if curve {
		r.add("curve samples (240–2,400)", float64(q.Samples), 2400)
		r.add("curve rulings (12–240)", float64(q.Lines), 240)
	}
	if q.Format == "surface" || q.Format == "rays" {
		s := q.Surface
		r.add("surface cells (14,400)", float64(s.USamples*s.VSamples), float64(maxSurfaceCells))
		r.add("surface samples per axis (240)", float64(max(s.USamples, s.VSamples)), float64(maxSurfaceSamples))
		r.add("surface grid curves (48)", float64(s.Curves), maxSurfaceCurves)
	}
	if curve {
		switch q.Construction {
		case "framed":
			r.add("frame strands (12)", float64(q.Frame.Strands), maxFrameStrands)
		case "canal":
			r.add("canal meridians (12)", float64(q.Canal.Meridians), maxMeridians)
		case "involute":
			if q.Involute.Family.Enabled {
				r.add("involute members (24)", float64(q.Involute.Family.Count), maxInvoluteCount)
				r.add("involute points (48,000)", float64(q.Involute.Family.Count*(q.Samples+1)), maxInvolutePoints)
			}
		}
	}
	if q.Format == "field" {
		r.add("field seeds (12)", float64(len(q.Field.Seeds)), maxSeeds)
	}
	if q.Format == "pursuit" {
		r.add("pursuers (16)", float64(len(q.Pursuit.Pursuers)), maxPursuers)
	}
	if g := q.Surface.Geodesics; q.Format == "surface" && g != nil {
		points := g.Count * (g.Samples + 1)
		if g.Transport != nil {
			points += g.Samples + 1 + g.Transport.extra()
			r.add("transport arrows (36)", float64(g.Transport.Arrows), maxTransportArrows)
			if g.Transport.Path == "polygon" {
				r.add("transport polygon vertices (12)", float64(len(g.Transport.Vertices)), maxPolygonVertices)
			}
		}
		r.add("geodesic threads (32)", float64(g.Count), float64(maxGeodesicThreads))
		r.add("geodesic samples per thread (20,000)", float64(g.Samples), maxGeodesicSamples)
		r.add("geodesic fan points (200,000)", float64(points), float64(maxGeodesicPoints))
	}
	if q.Format == "implicit" {
		m := q.Implicit
		n := m.Box.shape(m.Cells)
		r.add("implicit cells on the long side (128)", float64(m.Cells), maxImplicitCells)
		r.add("implicit grid cells (262,144)", float64(n[0]*n[1]*n[2]), float64(maxImplicitGrid))
		r.add("implicit refinement levels (3)", float64(m.Refine), maxImplicitRefine)
		r.add("implicit sections (24)", float64(m.Sections.Count), float64(maxSections))
		r.add("implicit edges searched (400,000)", float64(peaks.Crossings), float64(maxImplicitCrossings))
		if m.Refine > 0 {
			r.add("refined tetrahedra (100,000)", float64(peaks.RefinedTetrahedra), float64(maxRefinedTetrahedra))
		}
		r.add("crossing tetrahedra (50,000)", float64(peaks.CrossingTetrahedra), float64(maxCrossingTetrahedra))
		if m.Sections.Count > 0 {
			r.add("section contour points (131,072)", float64(peaks.SectionPoints), 131072)
			r.add("section contour crossings (65,536)", float64(peaks.SectionCrossings), 65536)
		}
		if im := result.Implicit; im != nil {
			r.add("implicit triangles (200,000)", float64(len(im.Triangles)/3), float64(maxImplicitTriangles))
			r.add("implicit marks (4,096)", float64(len(im.Marks)), maxImplicitMarks)
			if im.Refinement.Exhausted {
				r.notes = append(r.notes, "refinement exhausted")
			}
			if im.CrossingsExhausted {
				r.notes = append(r.notes, "crossings exhausted")
			}
			if im.Truncated {
				r.notes = append(r.notes, "sections truncated")
			}
		}
	}
	if rc := q.Rays.Receiver; q.Format == "rays" && rc.Plane != "none" && rc.Plane != "" {
		r.add("receiver bins per side (960)", float64(rc.Bins), maxReceiverBins)
		r.add("receiver refinement levels (3)", float64(rc.Refine), maxReceiverRefine)
		r.add("receiver queues (8 MiB)", float64(peaks.QueueBytes), float64(maxReceiverQueueBytes))
		r.add("receiver traces (16 MiB)", float64(peaks.TraceBytes), float64(maxReceiverTraceBytes))
		r.add("receiver landings (8 MiB)", float64(peaks.LandingBytes), float64(maxReceiverLandingBytes))
	}
	text, err := json.Marshal(result)
	if err != nil {
		r.notes = append(r.notes, "unencodable: "+err.Error())
		return
	}
	r.bytes = len(text)
	var tree any
	_ = json.Unmarshal(text, &tree)
	shares := 1
	if g := q.Surface.Geodesics; g != nil {
		shares = g.Count
		if g.Transport != nil && g.Transport.Path == "thread" {
			shares++
		}
	}
	var inserted, geoSteps, fieldSteps, cells float64
	var reasons = map[string]int{}
	walk586(tree, "", func(path string, o map[string]any) {
		if _, ok := o["inserted"]; ok {
			if _, ok := o["tolerance"]; ok {
				inserted = math.Max(inserted, num586(o, "inserted"))
				if o["exhausted"] == true {
					reasons["refinement exhausted"]++
				}
			}
		}
		if strings.Contains(path, "threads") {
			if _, ok := o["steps"]; ok {
				geoSteps = math.Max(geoSteps, num586(o, "steps"))
				if s, _ := o["reason"].(string); s != "end" && s != "" {
					reasons["geodesic "+s]++
				}
			}
		}
		if reason, ok := o["reason"].(string); ok && !strings.Contains(path, "threads") {
			if _, ok := o["steps"]; ok {
				fieldSteps = math.Max(fieldSteps, num586(o, "steps"))
				if reason != "end" {
					reasons["path "+reason]++
				}
			}
		}
		if strings.HasSuffix(path, "receiver") {
			// Refinement splits the surface's sample cells, not bins.
			cells = float64(q.Surface.USamples*q.Surface.VSamples) + 3*num586(o, "split")
			if o["exhausted"] == true {
				reasons["receiver exhausted"]++
			}
		}
	})
	if q.Adaptive {
		r.add("refinement points per path (16,384)", inserted, refine.Budget)
	}
	if q.Surface.Geodesics != nil && q.Format == "surface" {
		r.add("geodesic steps per thread share", geoSteps, float64(maxGeodesicSteps/shares))
	}
	if q.Format == "field" {
		r.add("field steps per path (50,000)", fieldSteps, float64(maxFieldSteps))
	}
	if q.Format == "pursuit" && result.Pursuit != nil && result.Pursuit.Exhausted {
		r.notes = append(r.notes, "chase steps exhausted")
	}
	if cells > 0 {
		r.add("receiver cells (524,288)", cells, float64(receiverCells))
	}
	for k, n := range reasons {
		r.notes = append(r.notes, fmt.Sprintf("%s ×%d", k, n))
	}
	sort.Strings(r.notes)
}

func TestCapacity586Spatial(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 for the #586 capacity report")
	}
	f := loadCapacity586(t)
	names := make([]string, 0, len(f.Spatial))
	for name := range f.Spatial {
		names = append(names, name)
	}
	sort.Strings(names)
	var rows []row586
	for _, name := range names {
		var q Request
		if err := json.Unmarshal(f.Spatial[name], &q); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		r := row586{name: name}
		Research586Reset()
		var e Engine
		start := time.Now()
		result, err := e.Compute(q)
		r.ms = float64(time.Since(start).Microseconds()) / 1000
		if rc := q.Rays.Receiver; err == nil && q.Format == "rays" && rc.Plane != "none" {
			// A receiver retains its traces once the family repeats, as
			// when its plane is dragged: measure that second frame.
			q.Rays.Receiver.At += 1e-3 * rc.Size
			Research586Reset()
			result, err = e.Compute(q)
			r.notes = append(r.notes, "receiver measured on a repeated frame")
		}
		if err != nil {
			r.refused = err.Error()
		} else {
			measure586(&r, q, result)
		}
		rows = append(rows, r)
	}
	report586(t, "3D presets", rows)
}

func TestCapacity586Scans(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 for the #586 capacity report")
	}
	f := loadCapacity586(t)
	names := make([]string, 0, len(f.Scans))
	for name := range f.Scans {
		names = append(names, name)
	}
	sort.Strings(names)
	var rows []row586
	for _, name := range names {
		for _, setting := range []struct {
			label          string
			samples, depth int
		}{{"panel defaults", 0, 0}, {"65 samples, depth 12", 65, 12}} {
			q := f.Scans[name]
			if setting.samples > 0 {
				q.Samples, q.Depth = setting.samples, setting.depth
			}
			r := row586{name: name + " · " + setting.label}
			start := time.Now()
			s, err := NewScan(q)
			if err != nil {
				r.refused = err.Error()
				rows = append(rows, r)
				continue
			}
			for s.Step() {
			}
			r.ms = float64(time.Since(start).Microseconds()) / 1000
			res := s.Result()
			r.add("scan mesher calls (1,024)", float64(res.Calls), float64(maxScanCalls))
			r.add("scan cells meshed (64,000,000)", float64(res.Cells), float64(maxScanCells))
			r.notes = append(r.notes, "stop "+res.Stop)
			if res.Curtailed {
				r.notes = append(r.notes, "curtailed")
			}
			if res.Unresolved > 0 {
				r.notes = append(r.notes, fmt.Sprintf("unresolved %d", res.Unresolved))
			}
			r.notes = append(r.notes, fmt.Sprintf("%d candidates", len(res.Candidates)))
			rows = append(rows, r)
		}
	}
	report586(t, "Implicit scans", rows)
}

// report586 prints, for each ceiling, the most any study uses and how many
// reach 90% and 100%, then each study's uses above half, its time and
// result size.
func report586(t *testing.T, title string, rows []row586) {
	type best struct {
		used, limit float64
		name        string
		near, full  int
		count       int
	}
	byCeiling := map[string]*best{}
	for _, r := range rows {
		for _, u := range r.uses {
			b := byCeiling[u.ceiling]
			if b == nil {
				b = &best{limit: u.limit}
				byCeiling[u.ceiling] = b
			}
			b.count++
			if u.used/u.limit > b.used/b.limit {
				b.used, b.limit, b.name = u.used, u.limit, r.name
			}
			if u.used >= 0.9*u.limit {
				b.near++
			}
			if u.used >= u.limit {
				b.full++
			}
		}
	}
	ceilings := make([]string, 0, len(byCeiling))
	for c := range byCeiling {
		ceilings = append(ceilings, c)
	}
	sort.Strings(ceilings)
	var out strings.Builder
	fmt.Fprintf(&out, "\n### %s: %d studies\n\n| Ceiling | Studies using it | Largest use | Share | By | ≥90%% | At cap |\n| --- | --- | --- | --- | --- | --- | --- |\n", title, len(rows))
	for _, c := range ceilings {
		b := byCeiling[c]
		fmt.Fprintf(&out, "| %s | %d | %.0f | %.1f%% | %s | %d | %d |\n", c, b.count, b.used, 100*b.used/b.limit, b.name, b.near, b.full)
	}
	fmt.Fprintf(&out, "\n| Study | Native ms | Result KB | Uses ≥ 50%% | Notes |\n| --- | --- | --- | --- | --- |\n")
	for _, r := range rows {
		var high []string
		for _, u := range r.uses {
			if u.used >= 0.5*u.limit {
				high = append(high, fmt.Sprintf("%s %.0f%%", u.ceiling, 100*u.used/u.limit))
			}
		}
		notes := strings.Join(r.notes, "; ")
		if r.refused != "" {
			notes = "REFUSED: " + r.refused
		}
		fmt.Fprintf(&out, "| %s | %.1f | %.0f | %s | %s |\n", r.name, r.ms, float64(r.bytes)/1024, strings.Join(high, ", "), notes)
	}
	t.Log(out.String())
}
