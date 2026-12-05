package escape

import (
	"math"
	"math/rand/v2"
	"testing"

	"tangentgarden/engine"
)

// The interlaced levels visit every sample exactly once, coarsest first.
func TestLevelsPartitionTheView(t *testing.T) {
	for _, size := range [][2]int{{1, 1}, {7, 5}, {64, 48}, {100, 1}, {1, 33}, {17, 17}} {
		v := View{Span: 1, Width: size[0], Height: size[1]}
		seen := make([]int, v.Width*v.Height)
		for _, level := range Levels {
			n := LevelCount(v, level)
			for k := 0; k < n; k++ {
				i, j := LevelSample(v, level, k)
				if i%level != 0 || j%level != 0 {
					t.Fatalf("%v level %d sample %d at (%d,%d) is off the level's grid", size, level, k, i, j)
				}
				seen[j*v.Width+i]++
			}
		}
		for idx, n := range seen {
			if n != 1 {
				t.Fatalf("%v: sample %d visited %d times", size, idx, n)
			}
		}
	}
}

// render runs a whole request through Step with the given step allowance
// and returns the fields indexed by sample, the total attempts and whether
// the budget stopped it.
func render(t *testing.T, q Request, allowance int) (fields, int, bool) {
	t.Helper()
	f := newFields(q.View.Width * q.View.Height)
	total := 0
	remaining := q.Remaining
	for _, level := range Levels {
		start := 0
		for {
			step := q
			step.Level, step.Start, step.Allowance, step.Remaining = level, start, allowance, remaining
			out, err := step.Step()
			if err != nil {
				t.Fatalf("step: %v", err)
			}
			f.apply(out)
			total += out.Attempts
			remaining -= out.Attempts
			if out.Stopped {
				return f, total, true
			}
			if out.Done {
				break
			}
			start = out.Next
		}
	}
	return f, total, false
}

type fields struct {
	class, iterate, period, attempts []int32
	smooth, distance                 []float64
}

func newFields(n int) fields {
	f := fields{make([]int32, n), make([]int32, n), make([]int32, n), make([]int32, n), make([]float64, n), make([]float64, n)}
	for i := range f.smooth {
		f.smooth[i], f.distance[i] = math.NaN(), math.NaN()
	}
	return f
}

func (f fields) apply(s *Step) {
	for k, idx := range s.Index {
		f.class[idx], f.iterate[idx], f.period[idx], f.attempts[idx] = s.Class[k], s.Iterate[k], s.Period[k], s.SampleAttempts[k]
		f.smooth[idx], f.distance[idx] = s.Smooth[k], s.Distance[k]
	}
}

func (f fields) set(idx int, s Sample) {
	f.class[idx], f.iterate[idx], f.period[idx], f.attempts[idx] = int32(s.Class), s.Iterate, s.Period, s.Attempts
	f.smooth[idx], f.distance[idx] = s.Smooth, s.Distance
}

func sameFields(t *testing.T, label string, a, b fields) {
	t.Helper()
	same := func(x, y float64) bool { return x == y || math.IsNaN(x) && math.IsNaN(y) }
	for i := range a.class {
		if a.class[i] != b.class[i] || a.iterate[i] != b.iterate[i] || a.period[i] != b.period[i] ||
			a.attempts[i] != b.attempts[i] || !same(a.smooth[i], b.smooth[i]) || !same(a.distance[i], b.distance[i]) {
			t.Fatalf("%s: sample %d differs: class %d/%d iterate %d/%d smooth %v/%v", label, i, a.class[i], b.class[i], a.iterate[i], b.iterate[i], a.smooth[i], b.smooth[i])
		}
	}
}

var research = []Request{
	{Plane: Parameter, View: View{Center: engine.Vec{X: -0.75}, Span: 3, Width: 96, Height: 64}, Iterations: 512},
	{Plane: Dynamical, C: engine.Vec{X: -0.123, Y: 0.745}, View: View{Span: 3.2, Width: 80, Height: 72}, Iterations: 512},
	{Plane: Dynamical, C: engine.Vec{X: -0.8, Y: 0.156}, View: View{Center: engine.Vec{X: 0.1}, Span: 0.8, Width: 64, Height: 64}, Iterations: 1024},
}

// At final quality the fields do not depend on the step allowance, on the
// level order, or on any spatial tiling: each sample is computed once from
// its global indices by the same evaluator.
func TestFieldsIndependentOfTilingAndOrder(t *testing.T) {
	for _, q := range research {
		q.Remaining = MaxBudget
		a, total, stopped := render(t, q, 1)
		if stopped {
			t.Fatal("research view stopped by the budget")
		}
		for _, allowance := range []int{997, 1 << 20, MaxBudget} {
			b, other, _ := render(t, q, allowance)
			sameFields(t, "allowance", a, b)
			// The work differs only by how often the trap is found again.
			if q.Plane == Parameter && other != total {
				t.Errorf("attempts %d with allowance %d, %d with 1", other, allowance, total)
			}
		}
		// Levels split into ranges that several workers share, finished in
		// reverse order.
		f := newFields(q.View.Width * q.View.Height)
		seen := make([]int, q.View.Width*q.View.Height)
		for _, level := range Levels {
			n := LevelCount(q.View, level)
			for end := n; end > 0; end -= 97 {
				start := max(0, end-97)
				for start < end {
					step := q
					step.Level, step.Start, step.End, step.Allowance = level, start, end, 5000
					out, err := step.Step()
					if err != nil {
						t.Fatal(err)
					}
					f.apply(out)
					for _, idx := range out.Index {
						seen[idx]++
					}
					start = out.Next
				}
			}
		}
		sameFields(t, "ranges", a, f)
		for idx, n := range seen {
			if n != 1 {
				t.Fatalf("ranges computed sample %d %d times", idx, n)
			}
		}
		// Direct evaluation in tiles of several sizes, visited in shuffled
		// order, through the same evaluator.
		r := rand.New(rand.NewPCG(558, 3))
		for _, tile := range []int{1, 7, 16, 64} {
			e := NewEvaluator(q.Plane, q.C, q.Iterations)
			f := newFields(q.View.Width * q.View.Height)
			var tiles [][2]int
			for ty := 0; ty < q.View.Height; ty += tile {
				for tx := 0; tx < q.View.Width; tx += tile {
					tiles = append(tiles, [2]int{tx, ty})
				}
			}
			r.Shuffle(len(tiles), func(i, j int) { tiles[i], tiles[j] = tiles[j], tiles[i] })
			for _, at := range tiles {
				for j := at[1]; j < min(at[1]+tile, q.View.Height); j++ {
					for i := at[0]; i < min(at[0]+tile, q.View.Width); i++ {
						x, y := q.View.Point(i, j)
						f.set(j*q.View.Width+i, e.Sample(x, y, q.Iterations))
					}
				}
			}
			sameFields(t, "tiles", a, f)
		}
	}
}

// Each step's attempts are its samples' attempts plus its setup, and stay
// within the allowance by less than one sample's cap.
func TestStepAccounting(t *testing.T) {
	for _, q := range research {
		q.Level, q.Allowance, q.Remaining = 1, 5000, MaxBudget
		out, err := q.Step()
		if err != nil {
			t.Fatal(err)
		}
		sum := out.Setup
		for _, a := range out.SampleAttempts {
			if int(a) > q.Iterations {
				t.Fatalf("a sample spent %d attempts with a cap of %d", a, q.Iterations)
			}
			sum += int(a)
		}
		if sum != out.Attempts {
			t.Errorf("%s: step reports %d attempts, its parts sum to %d", q.Plane, out.Attempts, sum)
		}
		if out.Attempts-out.Setup+sampleWork*out.Count >= q.Allowance+q.Iterations+sampleWork {
			t.Errorf("%s: step spent %d beyond setup with an allowance of %d", q.Plane, out.Attempts-out.Setup, q.Allowance)
		}
		if (q.Plane == Dynamical) != (out.Setup > 0) {
			t.Errorf("%s: setup %d", q.Plane, out.Setup)
		}
		if out.Done || out.Next != len(out.Index) {
			t.Errorf("%s: a partial first step reports done %v, next %d of %d", q.Plane, out.Done, out.Next, len(out.Index))
		}
	}
}

// An aggregate budget smaller than the work stops the request: what was
// computed is exactly the final result at those samples, the rest stays
// pending, and the attempts never exceed the budget.
func TestBudgetStopsWithPartialQuality(t *testing.T) {
	q := research[0]
	q.Remaining = MaxBudget
	full, total, _ := render(t, q, 4096)
	for _, budget := range []int{1, 5000, total / 3, total - 1} {
		q.Remaining = budget
		part, spent, stopped := render(t, q, 4096)
		if !stopped {
			t.Fatalf("budget %d of %d did not stop", budget, total)
		}
		if spent > budget {
			t.Fatalf("spent %d of a budget of %d", spent, budget)
		}
		done := 0
		for i, c := range part.class {
			if Class(c) == Pending {
				continue
			}
			done++
			if c != full.class[i] || part.iterate[i] != full.iterate[i] || part.attempts[i] != full.attempts[i] {
				t.Fatalf("budget %d: sample %d is %d at %d, final %d at %d", budget, i, c, part.iterate[i], full.class[i], full.iterate[i])
			}
		}
		if budget > 5000 && done == 0 {
			t.Errorf("budget %d computed nothing", budget)
		}
	}
	// Cut short within the finest level, the missing samples are thinned
	// across the view, not left as one band: both the top and the bottom
	// quarter keep some and lack some.
	q.Remaining = total - total/5
	part, _, _ := render(t, q, 4096)
	w, h := q.View.Width, q.View.Height
	for _, band := range [][2]int{{0, h / 4}, {h - h/4, h}} {
		have, lack := 0, 0
		for j := band[0]; j < band[1]; j++ {
			for i := 0; i < w; i++ {
				if Class(part.class[j*w+i]) == Pending {
					lack++
				} else {
					have++
				}
			}
		}
		if have == 0 || lack == 0 {
			t.Errorf("rows %v: %d computed, %d pending; the cut should thin the whole view", band, have, lack)
		}
	}
	// A dynamical step reserves its trap search: a budget smaller than
	// that stops at once rather than overspending.
	for _, budget := range []int{1, 1000, MaxSetup - 1} {
		d := research[1]
		d.Remaining = budget
		if _, spent, stopped := render(t, d, 4096); !stopped || spent > budget {
			t.Errorf("dynamical budget %d: spent %d, stopped %v", budget, spent, stopped)
		}
	}
	q.Remaining = total
	if _, _, stopped := render(t, q, 4096); stopped {
		t.Errorf("exactly the needed budget (%d) stopped", total)
	}
}

func TestRequestAdmission(t *testing.T) {
	ok := Request{Plane: Dynamical, C: engine.Vec{X: -0.5}, View: View{Span: 3, Width: 32, Height: 32}, Iterations: 100, Level: 8, Allowance: 1000, Remaining: 1000}
	if _, err := ok.Step(); err != nil {
		t.Fatalf("ordinary request refused: %v", err)
	}
	cases := []struct {
		edit  func(*Request)
		field string
	}{
		{func(q *Request) { q.Plane = "both" }, "plane"},
		{func(q *Request) { q.C.X = math.NaN() }, "c.x"},
		{func(q *Request) { q.C.Y = math.Inf(-1) }, "c.y"},
		{func(q *Request) { q.C = engine.Vec{X: 3, Y: 3} }, "c"},
		{func(q *Request) { q.Iterations = 0 }, "iterations"},
		{func(q *Request) { q.Iterations = MaxIterations + 1 }, "iterations"},
		{func(q *Request) { q.Level = 3 }, "level"},
		{func(q *Request) { q.Start = -1 }, "start"},
		{func(q *Request) { q.Start = 17 }, "start"},
		{func(q *Request) { q.End = 17 }, "end"},
		{func(q *Request) { q.Start, q.End = 5, 3 }, "end"},
		{func(q *Request) { q.Allowance = 0 }, "allowance"},
		{func(q *Request) { q.Remaining = -1 }, "remaining"},
		{func(q *Request) { q.Remaining = MaxBudget + 1 }, "remaining"},
		{func(q *Request) { q.View.Span = 0 }, "view.span"},
	}
	for _, c := range cases {
		q := ok
		c.edit(&q)
		_, err := q.Step()
		assertField(t, err, c.field)
	}
	// The parameter plane ignores c.
	p := ok
	p.Plane, p.C = Parameter, engine.Vec{X: math.NaN()}
	if _, err := p.Step(); err != nil {
		t.Errorf("parameter plane refused an unused c: %v", err)
	}
	// No remaining budget stops at once.
	z := ok
	z.Remaining = 0
	out, err := z.Step()
	if err != nil || !out.Stopped || len(out.Index) != 0 {
		t.Errorf("no budget: %+v, %v", out, err)
	}
}

// bandFields computes a view in row bands of the given height, each band
// in steps of the given allowance, and records how often each sample came.
func bandFields(t *testing.T, q Request, rows, allowance int) (fields, []int) {
	t.Helper()
	f := newFields(q.View.Width * q.View.Height)
	seen := make([]int, q.View.Width*q.View.Height)
	for r := 0; r < q.View.Height; r += rows {
		band := &Band{Start: r, End: min(q.View.Height, r+rows)}
		start := 0
		for {
			step := q
			step.Band, step.Level, step.Start, step.Allowance, step.Remaining = band, 1, start, allowance, MaxBudget
			out, err := step.Step()
			if err != nil {
				t.Fatalf("band step: %v", err)
			}
			f.apply(out)
			for _, idx := range out.Index {
				if int(idx) < band.Start*q.View.Width || int(idx) >= band.End*q.View.Width {
					t.Fatalf("band %+v returned sample %d outside its rows", *band, idx)
				}
				seen[idx]++
			}
			if out.Stopped {
				t.Fatalf("band %+v stopped with a whole share", *band)
			}
			if out.Done {
				break
			}
			start = out.Next
		}
	}
	return f, seen
}

// A still is computed in row bands, each sample once from its global
// indices, so its fields are the whole view's at final quality.
func TestBandsMatchTheWholeView(t *testing.T) {
	for _, q := range research {
		q.Remaining = MaxBudget
		whole, _, _ := render(t, q, 1<<20)
		for _, rows := range []int{1, 5, q.View.Height} {
			for _, allowance := range []int{3000, 1 << 20} {
				f, seen := bandFields(t, q, rows, allowance)
				sameFields(t, "bands", whole, f)
				for idx, n := range seen {
					if n != 1 {
						t.Fatalf("bands of %d rows computed sample %d %d times", rows, idx, n)
					}
				}
			}
		}
	}
}

// A band admits a view beyond a whole view's samples, up to 4096 on a side,
// as long as the band itself holds at most MaxSamples; its rows lie within
// the view, and it is computed at level 1.
func TestBandAdmission(t *testing.T) {
	still := View{Center: engine.Vec{X: -0.5}, Span: 3, Width: 4096, Height: 4096}
	ok := Request{Plane: Parameter, View: still, Iterations: 64, Level: 1, Band: &Band{Start: 4000, End: 4096}, Allowance: 1000, Remaining: 1000}
	if _, err := ok.Step(); err != nil {
		t.Fatalf("a still's band refused: %v", err)
	}
	whole := ok
	whole.Band = nil
	assertField(t, whole.Validate(), "view.height")
	cases := []struct {
		edit  func(*Request)
		field string
	}{
		{func(q *Request) { q.View.Width = 4097 }, "view.width"},
		{func(q *Request) { q.Level = 2 }, "level"},
		{func(q *Request) { q.Band = &Band{Start: -1, End: 2} }, "band.start"},
		{func(q *Request) { q.Band = &Band{Start: 3, End: 3} }, "band.end"},
		{func(q *Request) { q.Band = &Band{Start: 4000, End: 4097} }, "band.end"},
		// 507 rows of 4096 is past 2,073,600 samples; 506 is not.
		{func(q *Request) { q.Band = &Band{Start: 0, End: 507} }, "band.end"},
		{func(q *Request) { q.Start = 96*4096 + 1 }, "start"},
		{func(q *Request) { q.End = 96*4096 + 1 }, "end"},
	}
	for _, c := range cases {
		q := ok
		c.edit(&q)
		_, err := q.Step()
		assertField(t, err, c.field)
	}
	most := ok
	most.Band = &Band{Start: 0, End: 506}
	if err := most.Validate(); err != nil {
		t.Errorf("a band of 506 rows refused: %v", err)
	}
}
