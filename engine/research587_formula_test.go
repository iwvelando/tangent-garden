package engine

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine/expr"
)

// #587's formula-weight report (research only; nothing from this branch
// merges). Admission by work (work.go) counts one evaluation of any
// expression curve as 1, however long. This measures what one evaluation
// of a curve's coordinates costs natively against what its compiled tree
// counts, for every preset formula and a ladder of generated formulas up
// to the 1,024-byte limit, and then times whole composed studies to check
// that study time follows the per-evaluation cost.
//
//	CAPACITY_REPORT=1 go test ./engine -run TestResearch587Formula -v -timeout 30m
func TestResearch587FormulaReport(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1 to print #587's formula-weight report")
	}
	type formula struct {
		name   string
		format string
		x, y   string // y alone for cartesian, x as r for polar
		a      float64
	}
	var corpus []formula
	seen := map[string]bool{}
	for _, p := range loadPresets(t) {
		c := p.Config.Curve
		var f formula
		switch c.Format {
		case "parametric":
			f = formula{p.Title, "parametric", c.X, c.Y, c.A}
		case "polar":
			f = formula{p.Title, "polar", c.R, "", c.A}
		case "cartesian":
			f = formula{p.Title, "cartesian", "t", c.Y, c.A}
		default:
			continue
		}
		if key := f.format + f.x + "|" + f.y; !seen[key] {
			seen[key] = true
			corpus = append(corpus, f)
		}
	}
	// Generated: harmonic sums (one sine or cosine per term) and
	// polynomials (whole powers, no functions), each coordinate grown
	// toward the 1,024-byte limit.
	harmonic := func(fn string, terms int, shift float64) string {
		var b strings.Builder
		for k := 1; k <= terms; k++ {
			if k > 1 {
				b.WriteString("+")
			}
			fmt.Fprintf(&b, "%.3f*%s(%d*t+%.2f)", 1/float64(k), fn, k, shift*float64(k))
		}
		return b.String()
	}
	polynomial := func(terms int, shift float64) string {
		var b strings.Builder
		b.WriteString("cos(t)")
		for k := 2; k <= terms+1; k++ {
			fmt.Fprintf(&b, "+%.4f*(t-%.2f)^%d", math.Pow(0.3, float64(k)), shift, k%9+2)
		}
		return b.String()
	}
	for _, n := range []int{1, 2, 4, 8, 16, 32, 40} {
		x, y := harmonic("cos", n, 0.1), harmonic("sin", n, 0.2)
		if len(x) <= 1024 && len(y) <= 1024 {
			corpus = append(corpus, formula{fmt.Sprintf("harmonic sum, %d terms", n), "parametric", x, y, 1})
		}
		px, py := polynomial(n, 0.5), polynomial(n, 1.5)
		if len(px) <= 1024 && len(py) <= 1024 {
			corpus = append(corpus, formula{fmt.Sprintf("polynomial, %d terms", n), "parametric", px, py, 1})
		}
	}

	type row struct {
		f     formula
		bytes int
		cost  expr.Cost
		ns    float64
	}
	cost := func(s string, a float64) expr.Cost {
		c, err := expr.CostOf(s, a)
		if err != nil {
			t.Fatalf("%q: %v", s, err)
		}
		return c
	}
	add := func(a, b expr.Cost) expr.Cost {
		return expr.Cost{Calls: a.Calls + b.Calls, Functions: a.Functions + b.Functions, Powers: a.Powers + b.Powers, Bytes: a.Bytes + b.Bytes}
	}
	var rows []row
	for _, f := range corpus {
		curve := Curve{Format: f.format, X: f.x, Y: f.y, R: f.x, A: f.a, Min: 0, Max: 2 * math.Pi}
		if f.format == "cartesian" {
			curve.X = ""
		}
		g, err := compile(curve)
		if err != nil {
			t.Fatalf("%s: %v", f.name, err)
		}
		var c expr.Cost
		switch f.format {
		case "parametric":
			c = add(cost(f.x, f.a), cost(f.y, f.a))
		case "polar":
			c = add(add(cost(f.x, f.a), cost(f.x, f.a)), expr.Cost{Functions: 2})
		case "cartesian":
			c = cost(f.y, f.a)
		}
		// The fastest of five passes over 100,000 parameters.
		const n = 100_000
		best := math.Inf(1)
		var sink float64
		for pass := 0; pass < 5; pass++ {
			start := time.Now()
			for i := 0; i < n; i++ {
				p := g(2 * math.Pi * float64(i) / n)
				sink += p.X + p.Y
			}
			best = math.Min(best, float64(time.Since(start).Nanoseconds())/n)
		}
		_ = sink
		rows = append(rows, row{f, len(f.x) + len(f.y), c, best})
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].ns < rows[j].ns })
	ref := 0.0
	for _, r := range rows {
		if r.f.x == "cos(t)" && r.f.y == "sin(t)" || ref == 0 && r.f.format == "parametric" {
			ref = r.ns
		}
	}
	// Least squares: ns ≈ c0 + c1·calls + c2·functions.
	var ata [3][3]float64
	var atb [3]float64
	for _, r := range rows {
		v := [3]float64{1, float64(r.cost.Calls), float64(r.cost.Functions)}
		for i := range 3 {
			atb[i] += v[i] * r.ns
			for j := range 3 {
				ata[i][j] += v[i] * v[j]
			}
		}
	}
	coef := solve3(ata, atb)
	fmt.Printf("\n#587 formula cost: native ns per curve evaluation (x and y), fastest of 5 passes\n")
	fmt.Printf("fit: ns ≈ %.2f + %.2f·calls + %.2f·functions\n\n", coef[0], coef[1], coef[2])
	fmt.Println("| Formula | Format | Bytes | Closures | Functions | Whole powers | ns | Fit ns | ns / shortest |")
	fmt.Println("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
	worst := 0.0
	for _, r := range rows {
		fit := coef[0] + coef[1]*float64(r.cost.Calls) + coef[2]*float64(r.cost.Functions)
		worst = math.Max(worst, math.Abs(fit-r.ns)/r.ns)
		fmt.Printf("| %s | %s | %d | %d | %d | %d | %.1f | %.1f | %.1f |\n", r.f.name, r.f.format, r.bytes, r.cost.Calls, r.cost.Functions, r.cost.Powers, r.ns, fit, r.ns/rows[0].ns)
	}
	fmt.Printf("\nlargest relative fit error: %.0f%%; shortest %.1f ns\n", 100*worst, rows[0].ns)

	// Whole composed studies: the diacaustic of a pedal, timed, against
	// the per-evaluation cost. Study time should follow it.
	base := Request{}
	for _, p := range loadPresets(t) {
		if p.Title == "Through a parabola" {
			base = p.Config
		}
	}
	if os.Getenv("CAPACITY_STUDIES") == "" {
		fmt.Println("\n(set CAPACITY_STUDIES=1 to time composed studies)")
		return
	}
	fmt.Printf("\nDiacaustic of the pedal, %d samples, unrefined\n\n", 4096)
	fmt.Println("| Formula | Bytes | Closures | Study ms | Estimated work (share of limit) | ms per eval ns |")
	fmt.Println("| --- | --- | --- | --- | --- | --- |")
	for _, r := range rows {
		if !strings.HasPrefix(r.f.name, "harmonic") && !strings.HasPrefix(r.f.name, "polynomial") && r.f.name != "Through a parabola" {
			continue
		}
		q := base
		q.Curve.Format, q.Curve.X, q.Curve.Y, q.Curve.A = r.f.format, r.f.x, r.f.y, r.f.a
		q.Input, q.Kind, q.Samples, q.Lines, q.Adaptive, q.View = "pedal", "diacaustic", 4096, min(q.Lines, 64), false, nil
		start := time.Now()
		_, err := Compute(q)
		ms := float64(time.Since(start).Microseconds()) / 1000
		if err != nil {
			fmt.Printf("| %s | %d | %d | refused: %v | | |\n", r.f.name, r.bytes, r.cost.Calls, err)
			continue
		}
		fmt.Printf("| %s | %d | %d | %.0f | %.1f%% | %.1f |\n", r.f.name, r.bytes, r.cost.Calls, ms, 100*q.work()/maxWork, ms/r.ns)
	}
}

func solve3(a [3][3]float64, b [3]float64) [3]float64 {
	for c := range 3 {
		p := c
		for r := c + 1; r < 3; r++ {
			if math.Abs(a[r][c]) > math.Abs(a[p][c]) {
				p = r
			}
		}
		a[c], a[p] = a[p], a[c]
		b[c], b[p] = b[p], b[c]
		for r := range 3 {
			if r != c {
				f := a[r][c] / a[c][c]
				for k := range 3 {
					a[r][k] -= f * a[c][k]
				}
				b[r] -= f * b[c]
			}
		}
	}
	return [3]float64{b[0] / a[0][0], b[1] / a[1][1], b[2] / a[2][2]}
}

// closureWeight is the candidate weight: one evaluation of an expression
// curve counts its compiled closures over perShort, at least 1. A polar
// curve evaluates r twice.
func closureWeight(t *testing.T, c Curve, perShort float64) float64 {
	n := 0
	count := func(s string) {
		k, err := expr.CostOf(s, c.A)
		if err != nil {
			t.Fatalf("%q: %v", s, err)
		}
		n += k.Calls
	}
	switch c.Format {
	case "parametric":
		count(c.X)
		count(c.Y)
	case "cartesian":
		count(c.Y)
	case "polar":
		count(c.R)
		count(c.R)
	default:
		return 1
	}
	return math.Max(1, float64(n)/perShort)
}

// Which presets, and which of their chains at 32,768 samples, a closure
// weight would refuse.
//
//	CAPACITY_REPORT=1 go test ./engine -run TestResearch587FormulaPresets -v
func TestResearch587FormulaPresets(t *testing.T) {
	if os.Getenv("CAPACITY_REPORT") == "" {
		t.Skip("set CAPACITY_REPORT=1")
	}
	for _, per := range []float64{4, 8, 12} {
		refusedOpen, refusedMax, weighted := 0, []string{}, 0
		worstOpen, worstName := 0.0, ""
		for _, p := range loadPresets(t) {
			q := p.Config
			if q.Curve.Format != "parametric" && q.Curve.Format != "polar" && q.Curve.Format != "cartesian" {
				continue
			}
			w := closureWeight(t, q.Curve, per)
			if w > 1 {
				weighted++
			}
			share := w * q.work() / maxWork
			if share > worstOpen {
				worstOpen, worstName = share, p.Title
			}
			if share > 1 {
				refusedOpen++
			}
			// The preset's own chain at the largest sample count, under
			// each admitted input.
			for _, input := range workInputs {
				r := q
				r.Input, r.Samples = input, 32768
				if validateInput(r.Input, r.Kind, r.Pole) != nil {
					continue
				}
				if w*r.work() > maxWork && r.work() <= maxWork {
					refusedMax = append(refusedMax, fmt.Sprintf("%s on %s (×%.1f)", p.Title, input, w))
				}
			}
		}
		fmt.Printf("\nweight = closures / %.0f: %d expression presets weighted above 1; %d refused as they open; worst %s at %.1f%%\n", per, weighted, refusedOpen, worstName, 100*worstOpen)
		fmt.Printf("chains newly refused at 32,768 samples: %d\n", len(refusedMax))
		for _, s := range refusedMax {
			fmt.Println("  ", s)
		}
	}
}

// Each preset's per-study work estimate (work.go), as a share of MaxWork,
// as it opens and refined, written as JSON for the browser-side family
// and atlas utilization report (tests/research587-utilization.spec.ts).
//
//	CAPACITY_REPORT=1 RESEARCH587_WORK=<file> go test ./engine -run TestResearch587PresetWork
func TestResearch587PresetWork(t *testing.T) {
	out := os.Getenv("RESEARCH587_WORK")
	if os.Getenv("CAPACITY_REPORT") == "" || out == "" {
		t.Skip("set CAPACITY_REPORT=1 and RESEARCH587_WORK")
	}
	rows := map[string][2]float64{}
	for _, p := range loadPresets(t) {
		q := p.Config
		r := q
		r.Adaptive = true
		rows[p.Title] = [2]float64{q.work() / maxWork, r.work() / maxWork}
	}
	data, err := json.Marshal(rows)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(out, data, 0o644); err != nil {
		t.Fatal(err)
	}
}
