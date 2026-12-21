package newton

import (
	"math"
	"math/rand/v2"
	"testing"

	"tangentgarden/engine"
	"tangentgarden/engine/escape"
)

// render runs a whole request through Step with the given step allowance
// and returns the fields indexed by sample, the total attempts and whether
// the budget stopped it.
func render(t *testing.T, q Request, allowance int) (fields, int, bool) {
	t.Helper()
	f := newFields(q.View.Width * q.View.Height)
	total := 0
	remaining := q.Remaining
	for _, level := range escape.Levels {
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
	class, iterate, root, period, attempts []int32
	smooth                                 []float64
}

func newFields(n int) fields {
	f := fields{make([]int32, n), make([]int32, n), make([]int32, n), make([]int32, n), make([]int32, n), make([]float64, n)}
	for i := range f.smooth {
		f.smooth[i] = math.NaN()
	}
	return f
}

func (f fields) apply(s *Step) {
	for k, idx := range s.Index {
		f.class[idx], f.iterate[idx], f.root[idx], f.period[idx] = s.Class[k], s.Iterate[k], s.Root[k], s.Period[k]
		f.attempts[idx], f.smooth[idx] = s.SampleAttempts[k], s.Smooth[k]
	}
}

func (f fields) set(idx int, s Sample) {
	f.class[idx], f.iterate[idx], f.root[idx], f.period[idx] = int32(s.Class), s.Iterate, s.Root, s.Period
	f.attempts[idx], f.smooth[idx] = s.Attempts, s.Smooth
}

func sameFields(t *testing.T, label string, a, b fields) {
	t.Helper()
	same := func(x, y float64) bool { return x == y || math.IsNaN(x) && math.IsNaN(y) }
	for i := range a.class {
		if a.class[i] != b.class[i] || a.iterate[i] != b.iterate[i] || a.root[i] != b.root[i] || a.period[i] != b.period[i] ||
			a.attempts[i] != b.attempts[i] || !same(a.smooth[i], b.smooth[i]) {
			t.Fatalf("%s: sample %d differs: class %d/%d iterate %d/%d root %d/%d smooth %v/%v", label, i,
				a.class[i], b.class[i], a.iterate[i], b.iterate[i], a.root[i], b.root[i], a.smooth[i], b.smooth[i])
		}
	}
}

var research = []Request{
	{Roots: rootsAt(unity(3, 1)...), View: escape.View{Span: 4, Width: 72, Height: 56}, Iterations: 256},
	{Roots: rootsAt(cycleRoots()...), View: escape.View{Center: engine.Vec{X: 0.4}, Span: 1.6, Width: 64, Height: 64}, Iterations: 1024},
	{Roots: corpus()["scattered"], View: escape.View{Span: 6, Width: 60, Height: 48}, Iterations: 64},
}

// At final quality the fields do not depend on the step allowance, on the
// level order, or on any spatial tiling: each sample is computed once from
// its global indices by the same evaluator.
func TestFieldsIndependentOfTilingAndOrder(t *testing.T) {
	for _, q := range research {
		q.Remaining = escape.MaxBudget
		a, _, stopped := render(t, q, 1)
		if stopped {
			t.Fatal("research view stopped by the budget")
		}
		for _, allowance := range []int{997, 1 << 20} {
			b, _, _ := render(t, q, allowance)
			sameFields(t, "allowance", a, b)
		}
		// Levels split into ranges that several workers share, finished in
		// reverse order.
		f := newFields(q.View.Width * q.View.Height)
		seen := make([]int, q.View.Width*q.View.Height)
		for _, level := range escape.Levels {
			n := escape.LevelCount(q.View, level)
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
		// Direct evaluation in shuffled tiles, through the same evaluator.
		r := rand.New(rand.NewPCG(560, 3))
		for _, tile := range []int{1, 7, 16} {
			e := NewEvaluator(q.Roots, q.Iterations)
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
// within the allowance by less than one sample's cap. The step reports the
// disks and traps its samples were decided by.
func TestStepAccounting(t *testing.T) {
	for k, q := range research {
		q.Level, q.Allowance, q.Remaining = 1, 5000, escape.MaxBudget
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
			t.Errorf("request %d: step reports %d attempts, its parts sum to %d", k, out.Attempts, sum)
		}
		if out.Attempts-out.Setup+sampleWork*out.Count >= q.Allowance+q.Iterations+sampleWork {
			t.Errorf("request %d: step spent %d beyond setup with an allowance of %d", k, out.Attempts-out.Setup, q.Allowance)
		}
		e := NewEvaluator(q.Roots, q.Iterations)
		if out.Setup != e.Setup() || len(out.Disks) != len(e.Disks()) || len(out.Traps) != len(e.Traps()) {
			t.Errorf("request %d: setup %d, %d disks, %d traps; the evaluator's %d, %d, %d", k, out.Setup, len(out.Disks), len(out.Traps), e.Setup(), len(e.Disks()), len(e.Traps()))
		}
		if out.Done || out.Next != len(out.Index) {
			t.Errorf("request %d: a partial first step reports done %v, next %d of %d", k, out.Done, out.Next, len(out.Index))
		}
		// With a generous allowance, a step stops at its remaining budget,
		// never past it.
		q.Allowance, q.Remaining = 1<<24, MaxSetup+300
		q.View.Width, q.View.Height = 400, 300
		out, err = q.Step()
		if err != nil {
			t.Fatal(err)
		}
		if !out.Stopped || out.Attempts > q.Remaining {
			t.Errorf("request %d: spent %d of %d remaining, stopped %v", k, out.Attempts, q.Remaining, out.Stopped)
		}
	}
}

// An aggregate budget smaller than the work stops the request: what was
// computed is exactly the final result at those samples, the rest stays
// pending, and the attempts never exceed the budget. A step reserves the
// most a trap search can take.
func TestBudgetStopsWithPartialQuality(t *testing.T) {
	q := research[1]
	q.Remaining = escape.MaxBudget
	full, total, _ := render(t, q, 4096)
	for _, budget := range []int{1, MaxSetup - 1, MaxSetup + 3000, total / 2, total - 1} {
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
			if c != full.class[i] || part.iterate[i] != full.iterate[i] || part.root[i] != full.root[i] {
				t.Fatalf("budget %d: sample %d is %d at %d, final %d at %d", budget, i, c, part.iterate[i], full.class[i], full.iterate[i])
			}
		}
		if budget > MaxSetup+2000 && done == 0 {
			t.Errorf("budget %d computed nothing", budget)
		}
		if budget < MaxSetup && spent != 0 {
			t.Errorf("budget %d below the setup reserve spent %d", budget, spent)
		}
	}
	q.Remaining = total + MaxSetup
	if _, _, stopped := render(t, q, 4096); stopped {
		t.Errorf("the needed budget with the setup reserve stopped")
	}
}

func TestRequestAdmission(t *testing.T) {
	ok := Request{Roots: rootsAt(1, -1, 1i), View: escape.View{Span: 3, Width: 32, Height: 32}, Iterations: 100, Level: 8, Allowance: 1000, Remaining: escape.MaxBudget}
	if _, err := ok.Step(); err != nil {
		t.Fatalf("ordinary request refused: %v", err)
	}
	cases := []struct {
		edit  func(*Request)
		field string
	}{
		{func(q *Request) { q.Roots = q.Roots[:1] }, "roots"},
		{func(q *Request) { q.Roots = []Root{q.Roots[0], {ID: 2, At: engine.Vec{X: 5}}} }, "roots.1.at.x"},
		{func(q *Request) { q.Iterations = 0 }, "iterations"},
		{func(q *Request) { q.Iterations = MaxIterations + 1 }, "iterations"},
		{func(q *Request) { q.Level = 3 }, "level"},
		{func(q *Request) { q.Start = -1 }, "start"},
		{func(q *Request) { q.Start = 17 }, "start"},
		{func(q *Request) { q.End = 17 }, "end"},
		{func(q *Request) { q.Start, q.End = 5, 3 }, "end"},
		{func(q *Request) { q.Allowance = 0 }, "allowance"},
		{func(q *Request) { q.Remaining = -1 }, "remaining"},
		{func(q *Request) { q.Remaining = escape.MaxBudget + 1 }, "remaining"},
		{func(q *Request) { q.View.Span = 0 }, "view.span"},
		{func(q *Request) { q.View.Width = 4000; q.View.Height = 4000 }, "view.height"},
	}
	for _, c := range cases {
		q := ok
		c.edit(&q)
		_, err := q.Step()
		assertField(t, err, c.field)
	}
	// No remaining budget stops at once.
	z := ok
	z.Remaining = 0
	out, err := z.Step()
	if err != nil || !out.Stopped || len(out.Index) != 0 {
		t.Errorf("no budget: %+v, %v", out, err)
	}
}

func assertField(t *testing.T, err error, field string) {
	t.Helper()
	fe, ok := err.(*engine.FieldError)
	if !ok || fe.Field != field {
		t.Errorf("got %v, want a refusal of %s", err, field)
	}
}

// A still is computed in row bands, each sample once from its global
// indices, so its fields are the whole view's at final quality.
func TestBandsMatchTheWholeView(t *testing.T) {
	for _, q := range research {
		q.Remaining = escape.MaxBudget
		whole, _, _ := render(t, q, 1<<20)
		for _, rows := range []int{1, 5, q.View.Height} {
			f := newFields(q.View.Width * q.View.Height)
			seen := make([]int, q.View.Width*q.View.Height)
			for r := 0; r < q.View.Height; r += rows {
				band := &escape.Band{Start: r, End: min(q.View.Height, r+rows)}
				start := 0
				for {
					step := q
					step.Band, step.Level, step.Start, step.Allowance = band, 1, start, 3000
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
					if out.Done {
						break
					}
					start = out.Next
				}
			}
			sameFields(t, "bands", whole, f)
			for idx, n := range seen {
				if n != 1 {
					t.Fatalf("bands of %d rows computed sample %d %d times", rows, idx, n)
				}
			}
		}
	}
	// A band admits a still beyond a whole view's samples, as escape's do.
	still := Request{Roots: rootsAt(1, -1), View: escape.View{Span: 3, Width: 4096, Height: 4096}, Iterations: 64, Level: 1,
		Band: &escape.Band{Start: 4000, End: 4096}, Allowance: 1000, Remaining: escape.MaxBudget}
	if _, err := still.Step(); err != nil {
		t.Fatalf("a still's band refused: %v", err)
	}
	for _, c := range []struct {
		edit  func(*Request)
		field string
	}{
		{func(q *Request) { q.Band = nil }, "view.height"},
		{func(q *Request) { q.Level = 2 }, "level"},
		{func(q *Request) { q.Band = &escape.Band{Start: -1, End: 2} }, "band.start"},
		{func(q *Request) { q.Band = &escape.Band{Start: 3, End: 3} }, "band.end"},
		{func(q *Request) { q.Band = &escape.Band{Start: 0, End: 507} }, "band.end"},
	} {
		q := still
		c.edit(&q)
		_, err := q.Step()
		assertField(t, err, c.field)
	}
}

// The orbit inspector reports the field's own sample, every computed
// iterate with its monic residual, and the disk or trap that decided it.
func TestOrbitMatchesItsSample(t *testing.T) {
	rng := rand.New(rand.NewPCG(23, 24))
	polys := corpus()
	for _, name := range names(polys) {
		rs := polys[name]
		e := NewEvaluator(rs, 512)
		for range 60 {
			x, y := rng.Float64()*6-3, rng.Float64()*6-3
			o := orbitOf(t, rs, complex(x, y), 512)
			if s := e.Sample(x, y, 512); !sameSample(s, o.Sample) {
				t.Fatalf("%s: orbit sample %+v, field %+v", name, o.Sample, s)
			}
			if o.Points[0].X != x || o.Points[0].Y != y {
				t.Fatalf("%s: orbit starts at %v", name, o.Points[0])
			}
			if len(o.Residuals) != len(o.Points) || len(o.Bounds) != min(int(o.Sample.Iterate)+1, len(o.Points)) {
				t.Fatalf("%s: %d points, %d residuals, %d bounds for iterate %d", name, len(o.Points), len(o.Residuals), len(o.Bounds), o.Sample.Iterate)
			}
			for k, p := range o.Points {
				want := refResidual(points(rs), complex(p.X, p.Y))
				if r := o.Residuals[k]; r == nil || math.Abs(*r-want) > 1e-12*want {
					t.Fatalf("%s: residual %v at %d, reference %v", name, r, k, want)
				}
			}
			switch o.Sample.Class {
			case Converged:
				if o.Disk == nil || o.Disk.ID != int(o.Sample.Root) || o.Trap != nil {
					t.Fatalf("%s: converged with disk %+v, trap %+v", name, o.Disk, o.Trap)
				}
			case Cycle:
				if o.Trap == nil || o.Disk != nil {
					t.Fatalf("%s: cycle with disk %+v, trap %+v", name, o.Disk, o.Trap)
				}
			default:
				if o.Disk != nil || o.Trap != nil {
					t.Fatalf("%s: %v with disk %+v, trap %+v", name, o.Sample.Class, o.Disk, o.Trap)
				}
			}
		}
	}
	for _, c := range []struct {
		q     OrbitRequest
		field string
	}{
		{OrbitRequest{Roots: rootsAt(1), Iterations: 10}, "roots"},
		{OrbitRequest{Roots: rootsAt(1, -1), Start: engine.Vec{X: 13}, Iterations: 10}, "start.x"},
		{OrbitRequest{Roots: rootsAt(1, -1), Start: engine.Vec{Y: math.Inf(1)}, Iterations: 10}, "start.y"},
		{OrbitRequest{Roots: rootsAt(1, -1), Iterations: 0}, "iterations"},
	} {
		_, err := c.q.Orbit()
		assertField(t, err, c.field)
	}
}
