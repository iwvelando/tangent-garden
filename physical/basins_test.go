package physical

import (
	"bytes"
	"encoding/json"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
	"tangentgarden/engine/newton"
)

func rootsAt(zs ...complex128) []newton.Root {
	out := make([]newton.Root, len(zs))
	for k, z := range zs {
		out[k] = newton.Root{ID: k + 1, At: engine.Vec{X: real(z), Y: imag(z)}}
	}
	return out
}

// unityRoots are the roots of zⁿ − 1.
func unityRoots(n int) []complex128 {
	out := make([]complex128, n)
	for k := range out {
		out[k] = cmplx.Rect(1, 2*math.Pi*float64(k)/float64(n))
	}
	return out
}

// Roots of z³ − 2z + 2, for which 0 and 1 change places under Newton's method.
var stolenRoots = []complex128{-1.7692923542386314, .8846461771193157 + .5897428050222055i, .8846461771193157 - .5897428050222055i}

func basinsRequest(roots []newton.Root, b Basins) PlanarSolidRequest {
	return PlanarSolidRequest{
		Source: PlanarSource{Kind: PlanarNewton, Name: "Basins", Newton: &NewtonSource{
			Roots: roots, Iterations: 256, View: PlaneView{Span: 4.2}}},
		Diameter: 120, Design: Design{Treatment: Raised, Line: 2, Floor: 1.6, Relief: 1.2}, Profile: DefaultProfiles()[0], Basins: &b,
	}
}

func builtBasins(t testing.TB, q PlanarSolidRequest) *PlanarSolid {
	t.Helper()
	s, err := BuildPlanarSolid(q, PlanarLimits(q))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func classified(t testing.TB, roots []newton.Root, cap int, disk PlanarDisk, step float64) *BasinField {
	t.Helper()
	f, err := classifyBasins(roots, cap, disk, 60, 57/disk.Radius, step, 62, offMiddle(step), nil)
	if err != nil {
		t.Fatal(err)
	}
	f.Trace(nil)
	return f
}

// newtonOrbit follows z − p/p′ with p multiplied out, and gives the root it ends at,
// counted from 1, or 0, with every point on the way.
func newtonOrbit(roots []complex128, z complex128) (int, []complex128) {
	p := []complex128{1}
	for _, r := range roots {
		next := make([]complex128, len(p)+1)
		for k, c := range p {
			next[k] += c
			next[k+1] -= c * r
		}
		p = next
	}
	path := []complex128{z}
	for range 200 {
		var v, d complex128
		for _, c := range p {
			d = d*z + v
			v = v*z + c
		}
		z -= v / d
		path = append(path, z)
		for k, r := range roots {
			if cmplx.Abs(z-r) < 1e-12 {
				return k + 1, path
			}
		}
	}
	return 0, path
}

// stepsTo is the smoothed count of steps until an orbit is within a sixteenth of its
// root's contraction disk, where the logarithm of the distance crosses it.
func stepsTo(roots, path []complex128, root int) float64 {
	r, sep := roots[root-1], math.Inf(1)
	for k, o := range roots {
		if k != root-1 {
			sep = math.Min(sep, cmplx.Abs(o-r))
		}
	}
	tau := sep / float64(3*(len(roots)-1)+1) / 16
	for m, z := range path {
		if d := cmplx.Abs(z - r); d < tau {
			if m == 0 {
				return 0
			}
			before := math.Log(cmplx.Abs(path[m-1] - r))
			return float64(m-1) + (before-math.Log(tau))/(before-math.Log(d))
		}
	}
	return math.NaN()
}

// Every sample's root and step count against the method written out again.
func TestBasinsAreClassified(t *testing.T) {
	for name, roots := range map[string][]complex128{
		"cube": unityRoots(3), "five": unityRoots(5), "close": {.8, .81 + .003i, -1}, "stolen": stolenRoots,
	} {
		disk := PlanarDisk{X: .1, Y: -.05, Radius: 1.6}
		f := classified(t, rootsAt(roots...), 256, disk, .9)
		same, cycles := 0, 0
		for j := range f.Side {
			for i := range f.Side {
				k, x := j*f.Side+i, f.At(i, j)
				z := complex(disk.X, disk.Y) + x*complex(disk.Radius/57, 0)
				root, path := newtonOrbit(roots, z)
				switch f.Class[k] {
				case newton.Converged:
					if int(f.Root[k]) != root {
						// Beside a border a rounding apart ends elsewhere.
						if root == 0 {
							t.Fatalf("%s at %v: certified for %d, but the method goes nowhere", name, z, f.Root[k])
						}
						continue
					}
					same++
					if want := stepsTo(roots, path, root); math.Abs(float64(f.Steps[k])-want) > 1e-3 {
						t.Fatalf("%s at %v: %g steps, want %g", name, z, f.Steps[k], want)
					}
				case newton.Cycle:
					cycles++
					if root != 0 || f.Root[k] != 0 || !math.IsNaN(float64(f.Steps[k])) {
						t.Fatalf("%s at %v: a cycle, but root %d", name, z, root)
					}
				}
			}
		}
		if n := f.Side * f.Side; float64(same) < .9*float64(n) || (cycles > 0) != (name == "stolen") {
			t.Fatalf("%s: %d of %d agree, %d cycles", name, same, n, cycles)
		}
	}
}

// Two roots divide the plane at the line midway between them: every border point lies on
// it, and the ridge falls away from it by the distance alone.
func TestBasinsBorderOfTwoRoots(t *testing.T) {
	a, b := complex(-.7, .2), complex(.9, -.4)
	q := basinsRequest(rootsAt(a, b), Basins{Reading: ReadBorders, High: 4, Width: 3})
	s := builtBasins(t, q)
	if !s.Validated {
		t.Fatalf("%+v", s.Checks)
	}
	mid, along := (a+b)/2, (b-a)/complex(cmplx.Abs(b-a), 0)
	away := func(x complex128) float64 { // signed, in millimeters from the line
		z := x/complex(s.Scale, 0) + complex(s.Disk.X, s.Disk.Y)
		return real((z-mid)*cmplx.Conj(along)) * s.Scale
	}
	f, err := q.Basins.field(&q, 60, 57, s.Grid, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(f.field.Borders) < 300 {
		t.Fatalf("%d border points", len(f.field.Borders))
	}
	for _, p := range f.field.Borders {
		if d := away(p.At); math.Abs(d) > basinPlace/2 {
			t.Fatalf("a border point %g mm off the line", d)
		}
	}
	on := 0
	for _, p := range f.field.Borders {
		if cmplx.Abs(p.At) <= 60 {
			on++
		}
	}
	if s.BasinReport.Borders != on || on == len(f.field.Borders) {
		t.Fatalf("%d border points told, %d of %d on the plaque", s.BasinReport.Borders, on, len(f.field.Borders))
	}
	// Half as high a width across, and nothing past where the kernel ends.
	reach := 1.5 / math.Sqrt(1-math.Sqrt(.5))
	top := heightsOf(s.Solid)
	for i := range 60 {
		x := cmplx.Rect(float64(i%7)*8, 1.1*float64(i))
		d := away(x) / reach
		want := 1.6
		if math.Abs(d) < 1 {
			want += 4 * math.Pow(1-d*d, 2)
		}
		if z, ok := top(x); !ok || math.Abs(z-want) > .06 {
			t.Fatalf("%g mm from the line: %g high, want %g", away(x), z, want)
		}
	}
	if r := s.BasinReport; len(r.Outcomes) != 2 || r.Bridged != 0 || math.Abs(r.Outcomes[0].Share+r.Outcomes[1].Share-1) > .01 || r.Unsettled > 0 {
		t.Fatalf("%+v", r)
	}
}

// A border outside the plaque still raises the ridge's flank inside it: the height is a
// function of the distance to the nearest border, wherever that lies.
func TestBasinsBorderPastTheRim(t *testing.T) {
	q := basinsRequest(rootsAt(-1-1i, 1+1i), Basins{Reading: ReadBorders, High: 4, Width: 20})
	q.Disk = &PlanarDisk{X: 1.36, Y: 1.36, Radius: 2} // the border runs 55 mm from the middle
	s := builtBasins(t, q)
	top, reach, flank := heightsOf(s.Solid), 10/math.Sqrt(1-math.Sqrt(.5)), 0
	for i := range 90 {
		x := cmplx.Rect(59, float64(4*i)*math.Pi/180)
		z := x/complex(s.Scale, 0) + 1.36 + 1.36i
		away := (real(z) + imag(z)) / math.Sqrt2 * s.Scale
		want := 1.6
		if d := away / reach; math.Abs(d) < 1 {
			want += 4 * math.Pow(1-d*d, 2)
			if foot := x - complex(away, away)/math.Sqrt2; cmplx.Abs(foot) > 62 {
				flank++
			}
		}
		if h, ok := top(x); !ok || math.Abs(h-want) > .06 {
			t.Errorf("at %v, %g mm from the border: %g high, want %g", x, away, h, want)
		}
	}
	if flank < 5 {
		t.Fatalf("%d places by a border past the rim", flank)
	}
}

// A lattice whose samples fall on the border itself, where no orbit settles: the two
// sides are still told apart, across the samples between them.
func TestBasinsBorderThroughUnresolvedSamples(t *testing.T) {
	f, err := classifyBasins(rootsAt(-1, 1), 64, PlanarDisk{Radius: 1.5}, 60, 57/1.5, .5, 62, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	f.Trace(nil)
	// The same border lying the other way.
	g, err := classifyBasins(rootsAt(-1i, 1i), 64, PlanarDisk{Radius: 1.5}, 60, 57/1.5, .5, 62, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	if g.Trace(nil); len(g.Borders) != g.Side || slices.ContainsFunc(g.Borders, func(p BasinBorder) bool { return !p.Through || math.Abs(imag(p.At)) > 1e-9 }) {
		t.Fatalf("%d of %d columns", len(g.Borders), g.Side)
	}
	mid := (f.Side - 1) / 2
	through := 0
	for _, p := range f.Borders {
		if math.Abs(real(p.At)) > 1e-9 {
			t.Fatalf("a border at %v", p.At)
		}
		if p.Through {
			through++
		}
	}
	for j := range f.Side {
		if c := f.Class[j*f.Side+mid]; c == newton.Converged || c == newton.Cycle {
			t.Fatalf("row %d is certified on the border", j)
		}
	}
	if through != f.Side || len(f.Borders) != f.Side {
		t.Fatalf("%d of %d rows", through, f.Side)
	}
	// An unresolved band two samples wide is no border: nothing says where it lies.
	for j := range f.Side {
		f.Class[j*f.Side+mid+1], f.Root[j*f.Side+mid+1] = newton.Undecided, 0
	}
	f.traced = false
	if f.Trace(nil); len(f.Borders) != 0 {
		t.Fatalf("%d borders across a band", len(f.Borders))
	}
}

// A third of a turn takes z³ − 1 to itself: each basin to the next, and the steps,
// borders and heights unchanged.
func TestBasinsTurnWithTheirRoots(t *testing.T) {
	turn := cmplx.Rect(1, 2*math.Pi/3)
	disk := PlanarDisk{Radius: 1.6}
	roots := unityRoots(3)
	f := classified(t, rootsAt(roots...), 256, disk, .3)
	e := newton.NewEvaluator(rootsAt(roots...), 256)
	n := 0
	for k := 0; k < len(f.Class); k += 97 {
		x := f.At(k%f.Side, k/f.Side)
		if f.Class[k] != newton.Converged || f.Steps[k] > 12 {
			continue
		}
		z := turn * x * complex(1.6/57, 0)
		s := e.Sample(real(z), imag(z), 256)
		if s.Class != newton.Converged || int(s.Root) != int(f.Root[k])%3+1 || math.Abs(s.Smooth-float64(f.Steps[k])) > 1e-3 {
			t.Fatalf("at %v: root %d after %g, turned %d after %g", x, f.Root[k], f.Steps[k], s.Root, s.Smooth)
		}
		n++
	}
	if n < 1000 {
		t.Fatalf("%d places", n)
	}
	for _, b := range []Basins{{Reading: ReadBorders, High: 4, Width: 3}, {Reading: ReadSteps, High: 6, Blur: 3, Full: 14}} {
		s := builtBasins(t, basinsRequest(rootsAt(roots...), b))
		if math.Abs(s.BasinReport.Outcomes[0].Share-s.BasinReport.Outcomes[2].Share) > .002 {
			t.Fatalf("%+v", s.BasinReport.Outcomes)
		}
		top := heightsOf(s.Solid)
		for i := range 40 {
			x := cmplx.Rect(50*math.Sqrt(float64(i)/40), 2.4*float64(i))
			u, _ := top(x)
			v, _ := top(turn * x)
			if math.Abs(u-v) > .25 {
				t.Fatalf("%s: %g at %v, %g a third of a turn on", b.Reading, u, x, v)
			}
		}
	}
}

// At a root nothing is left to do, and at the origin of z³ − 1 there is no step to take.
func TestBasinsAtRootsAndTheOrigin(t *testing.T) {
	f, err := classifyBasins(rootsAt(unityRoots(3)...), 256, PlanarDisk{Radius: 1.5}, 60, 38, .5, 62, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	mid := (f.Side - 1) / 2
	if k := mid*f.Side + mid; f.Class[k] != newton.Critical || f.Root[k] != 0 || !math.IsNaN(float64(f.Steps[k])) {
		t.Fatalf("the origin: %v, root %d", f.Class[k], f.Root[k])
	}
	if k := mid*f.Side + mid + 76; f.At(mid+76, mid) != 38 || f.Class[k] != newton.Converged || f.Root[k] != 1 || f.Steps[k] != 0 {
		t.Fatalf("root 1: %v, root %d, %g steps", f.Class[k], f.Root[k], f.Steps[k])
	}
	// All three basins meet at the origin, so the border comes within a cell of it.
	near := math.Inf(1)
	f.Trace(nil)
	for _, p := range f.Borders {
		near = math.Min(near, cmplx.Abs(p.At))
	}
	if near > .5*math.Sqrt2 {
		t.Fatalf("the nearest border is %g mm from the origin", near)
	}
	s := builtBasins(t, basinsRequest(rootsAt(unityRoots(3)...), Basins{Reading: ReadSteps, High: 6, Blur: .8}))
	top := heightsOf(s.Solid)
	if z, _ := top(complex(s.Scale, 0)); z > 1.75 {
		t.Fatalf("root 1 stands at %g", z)
	}
	if s.BasinReport.From != 0 || !s.BasinReport.AutomaticFrom {
		t.Fatalf("the floor stands for %g steps", s.BasinReport.From)
	}
}

// The numbers and the order of the roots name them and nothing else.
func TestBasinsForgetTheRootsNumbers(t *testing.T) {
	roots := rootsAt(stolenRoots...)
	other := []newton.Root{{ID: 7, At: roots[2].At}, {ID: 2, At: roots[0].At}, {ID: 5, At: roots[1].At}}
	name := map[uint8]uint8{0: 0, 1: 2, 2: 5, 3: 7}
	disk := PlanarDisk{X: .3, Radius: .8}
	f, g := classified(t, roots, 256, disk, .4), classified(t, other, 256, disk, .4)
	for k := range f.Class {
		if f.Class[k] != g.Class[k] || name[f.Root[k]] != g.Root[k] || math.Float32bits(f.Steps[k]) != math.Float32bits(g.Steps[k]) {
			t.Fatalf("sample %d: %v %d, renamed %v %d", k, f.Class[k], f.Root[k], g.Class[k], g.Root[k])
		}
	}
	for _, b := range []Basins{{Reading: ReadBorders, High: 4, Width: 2}, {Reading: ReadSteps, High: 6, Blur: 1.5, Terraces: 6}} {
		a, c := builtBasins(t, basinsRequest(roots, b)), builtBasins(t, basinsRequest(other, b))
		if !slices.Equal(a.Solid.V, c.Solid.V) || !slices.Equal(a.Solid.T, c.Solid.T) {
			t.Fatalf("%s: another solid", b.Reading)
		}
	}
}

// Roots a hair apart keep their own basins, with a border between them. Two in one place
// are one root, and leave no border.
func TestBasinsOfCloseRoots(t *testing.T) {
	q := basinsRequest(rootsAt(.4, .4+1e-3i, -1), Basins{Reading: ReadBorders, High: 4, Width: 2})
	s := builtBasins(t, q)
	if r := s.BasinReport; len(r.Outcomes) != 3 || r.Outcomes[0].Share < .1 || r.Outcomes[1].Share < .1 {
		t.Fatalf("%+v", r.Outcomes)
	}
	at := (complex(.4, .0005) - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
	if z, _ := heightsOf(s.Solid)(at); z < 5.3 {
		t.Fatalf("%g high between the two", z)
	}
	q = basinsRequest(rootsAt(.4, .4, -1), Basins{Reading: ReadBorders, High: 4, Width: 2})
	s = builtBasins(t, q)
	if r := s.BasinReport; len(r.Outcomes) != 2 || !slices.Equal(r.Outcomes[0].Members, []int{1, 2}) {
		t.Fatalf("%+v", r.Outcomes)
	}
	if z, _ := heightsOf(s.Solid)((.4 - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)); z != 1.6 {
		t.Fatalf("a border %g high inside a double root", z)
	}
	refusedAt(t, basinsRequest(rootsAt(.4, .4), Basins{Reading: ReadBorders, High: 4, Width: 2}), "disk", "No border")
	refusedAt(t, basinsRequest(rootsAt(.4, .4), Basins{Reading: ReadSteps, High: 4, Blur: 2}), "source.newton.roots", "one place")
}

// An attracting cycle is no root: it is counted apart, bordered, and stands where asked.
func TestBasinsAroundACycle(t *testing.T) {
	roots := rootsAt(stolenRoots...)
	request := func(b Basins) PlanarSolidRequest {
		q := basinsRequest(roots, b)
		q.Source.Newton.View = PlaneView{X: .3, Span: 2}
		return q
	}
	s := builtBasins(t, request(Basins{Reading: ReadBorders, High: 4, Width: 2}))
	r := s.BasinReport
	sum := r.Cycle + r.Undecided + r.Precision + r.Critical
	for _, o := range r.Outcomes {
		sum += o.Share
	}
	if len(r.Outcomes) != 3 || r.Cycle < .01 || math.Abs(sum-1) > 1e-9 || !slices.Equal(r.Periods, []int{2}) || r.CycleBorders == 0 || r.CycleBorders >= r.Borders {
		t.Fatalf("%+v", r)
	}
	middle := -.3 * complex(s.Scale, 0) // 0, which the cycle passes through
	if z, _ := heightsOf(s.Solid)(middle); z != 1.6 {
		t.Fatalf("the cycle's basin stands at %g", z)
	}
	for _, c := range []struct {
		where    string
		terraces int
		want     float64
	}{{UnsettledFull, 0, 7.6}, {UnsettledFloor, 0, 1.6}, {UnsettledFull, 6, 7.6}, {UnsettledFloor, 6, 1.6}} {
		s := builtBasins(t, request(Basins{Reading: ReadSteps, High: 6, Blur: 1, Unsettled: c.where, Terraces: c.terraces}))
		if !s.Validated || s.BasinReport.Unsettled < .01 || s.BasinReport.Unsettled > .1 {
			t.Fatalf("%+v: %+v", c, s.BasinReport)
		}
		top := heightsOf(s.Solid)
		if z, _ := top(middle); math.Abs(z-c.want) > 1e-9 {
			t.Fatalf("%+v: the cycle's basin stands at %g", c, z)
		}
		// One wall at its edge, from the floor to the slow places beside it.
		for d := 0.0; c.want == 1.6 && c.terraces > 0; d += .02 {
			if z, _ := top(middle + complex(d, .013)); z != 1.6 {
				if z < 5 {
					t.Fatalf("a terrace %g high at the cycle's edge", z)
				}
				break
			}
		}
	}
}

// A larger cap decides more samples and moves none already decided.
func TestBasinsUnderALargerCap(t *testing.T) {
	disk := PlanarDisk{Radius: 1.6}
	roots := rootsAt(unityRoots(3)...)
	small, large := classified(t, roots, 8, disk, .5), classified(t, roots, 256, disk, .5)
	open, still := 0, 0
	for k := range small.Class {
		if small.Class[k] == newton.Undecided {
			open++
			if small.Root[k] != 0 || !math.IsNaN(float64(small.Steps[k])) {
				t.Fatal("an undecided sample has a root or a count")
			}
		} else if small.Class[k] != large.Class[k] || small.Root[k] != large.Root[k] {
			t.Fatalf("sample %d: %v %d, then %v %d", k, small.Class[k], small.Root[k], large.Class[k], large.Root[k])
		} else if v := small.Steps[k]; !math.IsNaN(float64(v)) && v != large.Steps[k] {
			t.Fatalf("sample %d: %g steps, then %g", k, v, large.Steps[k])
		}
		if large.Class[k] == newton.Undecided {
			still++
		}
	}
	if open < 1000 || still > 2 {
		t.Fatalf("%d undecided under 8 steps, %d under 256", open, still)
	}
	q := basinsRequest(roots, Basins{Reading: ReadSteps, High: 6, Blur: 1})
	q.Source.Newton.Iterations = 8
	s := builtBasins(t, q)
	i := slices.IndexFunc(s.Checks, func(c CheckItem) bool { return c.ID == "starts" })
	if s.BasinReport.Undecided < .02 || i < 0 || s.Checks[i].Status != StatusWarn || !strings.Contains(s.Checks[i].Detail, "undecided") {
		t.Fatalf("%+v", s.Checks)
	}
}

// Finer samples find more of a fractal border and lose none of it, and the heights
// settle.
func TestBasinsUnderRefinement(t *testing.T) {
	disk := PlanarDisk{Radius: 1.6}
	roots := rootsAt(unityRoots(3)...)
	coarse, fine := classified(t, roots, 256, disk, .4), classified(t, roots, 256, disk, .1)
	near := newNearest(fine.Borders, 1)
	if len(fine.Borders) < 2*len(coarse.Borders) {
		t.Fatalf("%d border points, then %d", len(coarse.Borders), len(fine.Borders))
	}
	for _, p := range coarse.Borders {
		if cmplx.Abs(p.At) < 59 && near.to(p.At, 10) > .2 {
			t.Fatalf("the border at %v is lost", p.At)
		}
	}
	places := make([]complex128, 200)
	for i := range places {
		places[i] = cmplx.Rect(55*math.Sqrt(float64(i)/200), 2.4*float64(i))
	}
	b := Basins{Reading: ReadBorders, High: 1, Width: 3}
	ridges := func(step float64) (out []float64) {
		near := newNearest(classified(t, roots, 256, disk, step).Borders, 1)
		for _, x := range places {
			out = append(out, b.ridge(near.to(x, 60)))
		}
		return out
	}
	steps := func(step float64) (out []float64) {
		q := basinsRequest(roots, Basins{Reading: ReadSteps, High: 1, Blur: 3, Full: 14})
		q.Grid = step
		top := heightsOf(builtBasins(t, q).Solid)
		for _, x := range places {
			z, _ := top(x)
			out = append(out, z)
		}
		return out
	}
	for name, c := range map[string]struct {
		read               func(float64) []float64
		finest, step, most float64
		// A ridge this wide falls by at most .56 of its rise a millimeter: .07 is an eighth.
	}{"borders": {ridges, .05, .2, .07}, "steps": {steps, .1, .2, .02}} {
		far := func(step float64) (worst float64) {
			a, b := c.read(step), c.read(c.finest)
			for i := range a {
				worst = math.Max(worst, math.Abs(a[i]-b[i]))
			}
			return worst
		}
		if wide, fine := far(4*c.step), far(c.step); fine > c.most || name == "borders" && fine > wide/2 {
			t.Fatalf("%s: off by up to %g of the rise, then %g", name, wide, fine)
		}
	}
}

// Along the real axis past root 1 every start settles there: the section tells its
// steps, its root and the surface over them.
func TestBasinsSection(t *testing.T) {
	roots := unityRoots(3)
	q := basinsRequest(rootsAt(roots...), Basins{Reading: ReadSteps, High: 6, Blur: .8, From: ptr(0.0), Full: 12})
	s := builtBasins(t, q)
	r := s.BasinReport
	n := len(r.Sections) / visitTurns / basinValues
	top := heightsOf(s.Solid)
	checked := 0
	for i := range n {
		x := complex(60*(2*float64(i)/float64(n-1)-1), 0)
		p := r.Sections[basinValues*i:][:basinValues]
		z := x / complex(s.Scale, 0)
		if real(z) < .6 || real(x) > 55 {
			continue
		}
		root, path := newtonOrbit(roots, z)
		want := stepsTo(roots, path, root)
		if root != 1 || p[1] != 1 || math.Abs(p[0]-want) > .25 {
			t.Fatalf("at %v: %g steps to root %g, want %g", z, p[0], p[1], want)
		}
		if h, _ := top(x); math.Abs(h-p[3]) > .06 || math.Abs(h-(1.6+want/2)) > .2 {
			t.Fatalf("at %v: %g high, told %g, want %g", z, h, p[3], 1.6+want/2)
		}
		checked++
	}
	if checked < 50 {
		t.Fatalf("%d places", checked)
	}
	// The distance to the border, against all of its points.
	q.Basins = &Basins{Reading: ReadBorders, High: 6, Width: 2}
	s = builtBasins(t, q)
	r = s.BasinReport
	n = len(r.Sections) / visitTurns / basinValues
	f, err := q.Basins.field(&q, 60, 57, s.Grid, nil)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < n; i += 11 {
		x, far := complex(60*(2*float64(i)/float64(n-1)-1), 0), math.Inf(1)
		for _, b := range f.field.Borders {
			far = math.Min(far, cmplx.Abs(b.At-x))
		}
		if got := r.Sections[basinValues*i+2]; math.Abs(got-far) > 1e-9 {
			t.Fatalf("at %v: %g mm from the border, want %g", x, got, far)
		}
	}
}

// A terrace holds the places that need more steps than the one below it stands for and no
// more than its own; a ridge's takes the nearest level.
func TestBasinsInTerraces(t *testing.T) {
	roots := rootsAt(unityRoots(3)...)
	smooth := basinsRequest(roots, Basins{Reading: ReadSteps, High: 6, Blur: 2, Full: 12})
	over := heightsOf(builtBasins(t, smooth).Solid)
	q := basinsRequest(roots, Basins{Reading: ReadSteps, High: 6, Blur: 2, Full: 12, Terraces: 6})
	s := builtBasins(t, q)
	if !s.Validated || s.BasinReport.Each != 2 || s.ClimbReport == nil || len(s.ClimbReport.Landings) != 6 {
		t.Fatalf("%+v %+v", s.BasinReport, s.ClimbReport)
	}
	at, seen := heightsOf(s.Solid), map[int]int{}
	for i := range 700 {
		x := cmplx.Rect(56*math.Sqrt((float64(i)+.5)/700), 2.399963*float64(i))
		z, _ := at(x)
		h, _ := over(x)
		steps := (h - 1.6) * 2
		if d := steps/2 - math.Round(steps/2); math.Abs(d) < .06 {
			continue // on a step's edge
		}
		k := int(math.Ceil(steps / 2))
		if want := 1.6 + float64(k); math.Abs(z-want) > 1e-9 {
			seen[-1]++
			continue
		}
		seen[k]++
	}
	if seen[-1] > 7 || seen[1] < 100 || seen[2] < 50 || seen[4] < 5 {
		t.Fatalf("places by terrace: %v", seen)
	}
	// Left to itself, a terrace stands for a whole number of steps, enough to hold
	// all but the slowest places.
	q.Basins.Full = 0
	if r := builtBasins(t, q).BasinReport; r.Each != math.Trunc(r.Each) || !r.AutomaticFull || r.Clipped > basinTail || r.Full-6 >= r.Peak {
		t.Fatalf("%+v", r)
	}
	// A place already at its root needs none, and stays on the floor.
	q.Disk = &PlanarDisk{X: 1, Radius: .05}
	if z, _ := heightsOf(builtBasins(t, q).Solid)(0); z != 1.6 {
		t.Fatalf("root 1 stands at %g", z)
	}
	// The section stands where the solid does, on the bare floor past the border too, and
	// islands too small to print are gone.
	r := s.BasinReport
	n, floor := len(r.Sections)/visitTurns/basinValues, 0
	for i := range n {
		x := complex(60*(2*float64(i)/float64(n-1)-1), 0)
		if math.Abs(real(x)) > 57.5 && math.Abs(real(x)) < 60 {
			if z, _ := at(x); z != 1.6 || r.Sections[basinValues*i+3] != z {
				t.Fatalf("at %v: %g high, told %g", x, z, r.Sections[basinValues*i+3])
			}
			floor++
		}
	}
	fine := *q.Basins
	fine.Blur, q.Basins, q.Disk = 1, &fine, nil
	if r := builtBasins(t, q).BasinReport; floor < 4 || r.Removed < 5 || r.Filled < 5 || !(r.Changed > 0) || r.Changed > .02 {
		t.Fatalf("%d places past the border; %d islands, %d pits, %g of the plaque", floor, r.Removed, r.Filled, r.Changed)
	}
	ridge := basinsRequest(rootsAt(-1, 1), Basins{Reading: ReadBorders, High: 4, Width: 6, Terraces: 2})
	s = builtBasins(t, ridge)
	top := heightsOf(s.Solid)
	reach := 3 / math.Sqrt(1-math.Sqrt(.5))
	for i := range 80 {
		x := complex(float64(i-40)*.15+.01, 7)
		share := 0.0
		if u := real(x) / reach; math.Abs(u) < 1 {
			share = math.Pow(1-u*u, 2)
		}
		if math.Abs(share*2-math.Floor(share*2)-.5) < .05 {
			continue
		}
		if z, _ := top(x); math.Abs(z-(1.6+2*math.Floor(share*2+.5))) > 1e-9 {
			t.Fatalf("%g mm from the border: %g high, a share of %g", real(x), z, share)
		}
	}
}

// Where no place needs full height's steps the solid ends lower, and says so.
func TestBasinsUnderFullHeight(t *testing.T) {
	s := builtBasins(t, basinsRequest(rootsAt(unityRoots(3)...), Basins{Reading: ReadSteps, High: 6, Blur: 2, Full: 60}))
	if want := 1.6 + 6*s.BasinReport.Peak/60; math.Abs(s.Top-want) > 1e-9 || s.Top > 5 || math.Abs(s.Mesh.Max[2]-want) > .02 {
		t.Fatalf("the top is told at %g, stands at %g, want %g", s.Top, s.Mesh.Max[2], want)
	}
}

// A floor above every count leaves nothing to stand, but for places without a count.
func TestBasinsFloorAboveEveryCount(t *testing.T) {
	for _, b := range []Basins{{Full: 40}, {Full: 40, Terraces: 4}, {Terraces: 4}, {}} {
		b.Reading, b.High, b.Blur, b.From = ReadSteps, 6, 1, ptr(30.0)
		q := basinsRequest(rootsAt(unityRoots(3)...), b)
		q.Diameter = 40
		refusedAt(t, q, "basins.from", "No place needs more than")
	}
	q := basinsRequest(rootsAt(stolenRoots...), Basins{Reading: ReadSteps, High: 6, Blur: 1, From: ptr(200.0), Full: 210})
	q.Source.Newton.View, q.Diameter = PlaneView{X: .3, Span: 2}, 40
	if s := builtBasins(t, q); math.Abs(s.Top-7.6) > 1e-9 || math.Abs(s.Mesh.Max[2]-7.6) > 1e-9 {
		t.Fatalf("the cycle's basin: top %g, mesh %g", s.Top, s.Mesh.Max[2])
	}
	q.Basins.Unsettled = UnsettledFloor
	refusedAt(t, q, "basins.from", "No place needs more than")
}

// A floor of 0 steps is a choice, not the automatic one.
func TestBasinsFloorAtZero(t *testing.T) {
	q := basinsRequest(rootsAt(unityRoots(3)...), Basins{Reading: ReadSteps, High: 6, Blur: 1, Full: 12})
	q.Disk, q.Diameter = &PlanarDisk{X: -3, Radius: 1}, 40
	if r := builtBasins(t, q).BasinReport; r.From != 3 || !r.AutomaticFrom {
		t.Fatalf("automatic: %g steps", r.From)
	}
	q.Basins.From = ptr(0.0)
	s := builtBasins(t, q)
	if r := s.BasinReport; r.From != 0 || r.AutomaticFrom {
		t.Fatalf("0 asked for: %g steps", r.From)
	}
	again, err := ParsePlanarSolidRequest(s.Settings)
	if err != nil || again.Basins.From == nil || *again.Basins.From != 0 {
		t.Fatalf("the settings keep %v, %v", again.Basins.From, err)
	}
}

// Starts past the evaluator's own range are followed no further, and told as undecided.
func TestBasinsPastTheEvaluatorsRange(t *testing.T) {
	q := basinsRequest(rootsAt(unityRoots(3)...), Basins{Reading: ReadSteps, High: 6, Blur: 2})
	q.Disk = &PlanarDisk{X: 4, Radius: 8}
	o, err := q.Basins.field(&q, 60, 57, .5, nil)
	if err != nil {
		t.Fatal(err)
	}
	past := 0
	for k, c := range o.field.Class {
		x, _ := o.field.place(o.field.At(k%o.field.Side, k/o.field.Side))
		if far := x > 12; far != (c == newton.Pending) {
			t.Fatalf("at x = %g: %v", x, c)
		} else if far {
			past++
		}
	}
	if s := builtBasins(t, q); past == 0 || !(s.BasinReport.Undecided > 0) {
		t.Fatalf("%d starts past the range, %g told", past, s.BasinReport.Undecided)
	}
}

// Full height cuts slower places off level, and says how much of the plaque.
func TestBasinsSaturate(t *testing.T) {
	r := builtBasins(t, basinsRequest(rootsAt(unityRoots(3)...), Basins{Reading: ReadSteps, High: 6, Blur: 1, From: ptr(2.0), Full: 6})).BasinReport
	if r.AutomaticFull || r.AutomaticFrom || r.Clipped < .05 || r.Clipped > .5 || r.Below < .05 || r.Peak < 12 || r.Least > .5 {
		t.Fatalf("%+v", r)
	}
}

// Left to itself, full height is what all but the slowest hundredth of the plaque needs:
// the spikes beside a border would otherwise flatten everything else.
func TestBasinsAutomaticFullHeight(t *testing.T) {
	q := basinsRequest(rootsAt(unityRoots(3)...), Basins{Reading: ReadSteps, High: 6, Blur: 1})
	s := builtBasins(t, q)
	r := s.BasinReport
	if !r.AutomaticFull || !r.AutomaticFrom || math.Abs(r.Clipped-.01) > .001 || r.Full > .8*r.Peak || r.Full < 10 || math.Abs(s.Top-7.6) > 1e-9 {
		t.Fatalf("full %g of %g, %g cut off, top %g", r.Full, r.Peak, r.Clipped, s.Top)
	}
	// Two roots far apart: a plaque where every place takes about as long still rises.
	q.Disk = &PlanarDisk{X: 1, Y: 0, Radius: .1}
	if r := builtBasins(t, q).BasinReport; !(r.Full > r.From) {
		t.Fatalf("%+v", r)
	}
}

// A draft reads the same field on a coarser lattice, keeps it for the next, and makes no
// file.
func TestBasinsDraft(t *testing.T) {
	q := basinsRequest(rootsAt(unityRoots(3)...), Basins{Reading: ReadSteps, High: 6, Blur: 1.5, Full: 14, Draft: true})
	before := classifications.Load()
	s := builtBasins(t, q)
	b := *q.Basins
	b.High, b.Full = 5, 9
	q.Basins = &b
	builtBasins(t, q)
	c := b
	c.Reading, c.Width = ReadBorders, 1.5
	q.Basins = &c
	ridge := builtBasins(t, q)
	// The distances kept for the next width are the border's, though steps were read first.
	d := c
	d.Width = 1.4
	q.Basins = &d
	for name, s := range map[string]*PlanarSolid{"first": ridge, "next": builtBasins(t, q)} {
		near := newNearest(lastBasins.field.Borders, 1)
		n := len(s.BasinReport.Sections) / visitTurns / basinValues
		for k, x := range acrossPlaque(60, 1.5) {
			if got := s.BasinReport.Sections[basinValues*k+2]; k%71 == 0 && (n != 257 || got != near.to(x, 200)) {
				t.Fatalf("%s: %g mm from the border at %v, want %g", name, got, x, near.to(x, 200))
			}
		}
	}
	// Another cap, or other roots, are another field.
	other := q
	src := *q.Source.Newton
	src.Roots = rootsAt(-1, 1)
	other.Source.Newton = &src
	if r := builtBasins(t, other).BasinReport; len(r.Outcomes) != 2 {
		t.Fatalf("%+v", r.Outcomes)
	}
	// Under 6 steps too many starts beside the border are undecided to say where it lies.
	src.Iterations = 6
	refusedAt(t, other, "disk", "Undecided starts lie between")
	if n := classifications.Load() - before; n != 3 || s.Package != nil || ridge.Package != nil || s.BasinReport.Peak == 0 {
		t.Fatalf("%d classifications", n)
	}
	whole := basinsRequest(rootsAt(unityRoots(3)...), Basins{Reading: ReadSteps, High: 6, Blur: 1.5, Full: 14})
	full := heightsOf(builtBasins(t, whole).Solid)
	top := heightsOf(s.Solid)
	for i := range 50 {
		x := cmplx.Rect(50*math.Sqrt(float64(i)/50), 2.4*float64(i))
		u, _ := top(x)
		v, _ := full(x)
		if math.Abs(u-v) > .6 {
			t.Fatalf("at %v: %g in the draft, %g prepared", x, u, v)
		}
	}
}

// The steps at a node are the kernel's own mean over the samples that have a count, and
// the outcomes there its own sample's.
func TestBasinsAverageTheirSteps(t *testing.T) {
	roots := rootsAt(stolenRoots...)
	f := classified(t, roots, 256, PlanarDisk{X: .3, Radius: .8}, .2)
	const n, blur = 257, 2.0
	mean, none := f.counts(blur, .4, n, 2, 60)
	marks, mixed := f.marks(n, 2), 0
	for k := 0; k < n*n; k += 1231 {
		x := mean.at(k%n, k/n)
		if cmplx.Abs(x) > 50 {
			continue
		}
		var v, w, all float64
		for l := range f.Class {
			q := 1 - math.Pow(cmplx.Abs(f.At(l%f.Side, l/f.Side)-x)/blur, 2)
			if q <= 0 {
				continue
			}
			all += q * q
			if s := float64(f.Steps[l]); !math.IsNaN(s) {
				v, w = v+q*q*s, w+q*q
			}
		}
		if math.Abs(none.rho[k]-(1-w/all)) > 1e-9 || w > 0 && math.Abs(mean.rho[k]-v/w) > 1e-9 {
			t.Fatalf("at %v: %g steps, %g without; want %g, %g", x, mean.rho[k], none.rho[k], v/w, 1-w/all)
		}
		if w < all && w > 0 {
			mixed++
		}
		if marks[k] != f.markAt(x) {
			t.Fatalf("at %v: marked %d, want %d", x, marks[k], f.markAt(x))
		}
	}
	if mixed < 3 {
		t.Fatalf("%d places beside the cycle's basin", mixed)
	}
}

// At the edge of a place without a count each side keeps its own height, so that one wall
// stands there.
func TestBasinsKeepOneWallBesideNoCount(t *testing.T) {
	g := &densityGrid{n: 3, step: 1, rho: []float64{1, .2, .4, 1, .2, .4, 1, .2, .4}}
	none := &densityGrid{n: 3, step: 1, rho: []float64{.9, .1, 0, .9, .1, 0, .9, .1, 0}}
	for _, c := range []struct {
		x    complex128
		want float64
	}{{-1, 1}, {-.51 + .3i, 1}, {-.49 + .3i, .2}, {.5, .3}, {1, .4}} {
		if got := g.beside(none, c.x); math.Abs(got-c.want) > 1e-12 {
			t.Errorf("at %v: %g, want %g", c.x, got, c.want)
		}
	}
}

// The files record the frozen polynomial and how each start was read, and the settings
// build the same solid again.
func TestBasinsRecordTheirSource(t *testing.T) {
	for _, b := range []Basins{{Reading: ReadBorders, High: 4, Width: 2, Terraces: 2}, {Reading: ReadSteps, High: 6, Blur: 1.5}} {
		q := basinsRequest(rootsAt(stolenRoots...), b)
		s := builtBasins(t, q)
		again, err := ParsePlanarSolidRequest(s.Settings)
		if err != nil {
			t.Fatal(err)
		}
		if got := builtBasins(t, again); !bytes.Equal(got.Package, s.Package) {
			t.Fatalf("%s: another file from its own settings", b.Reading)
		}
		record, _ := json.Marshal(s.sourceRecord)
		for _, want := range []string{newton.Version, `"iterations":256`, `"cycle":`, `"undecided":`} {
			if !strings.Contains(string(record), want) {
				t.Fatalf("no %s in %s", want, record)
			}
		}
		if b.Terraces == 0 {
			keepsSeamsOffTheMiddle(t, s)
		}
	}
}

func TestBasinsRefusals(t *testing.T) {
	base := Basins{Reading: ReadSteps, High: 6, Blur: 1.5}
	for _, c := range []struct {
		field, says string
		change      func(q *PlanarSolidRequest)
	}{
		{"basins", "Choose", func(q *PlanarSolidRequest) { q.Basins = nil }},
		{"basins.reading", "borders or steps", func(q *PlanarSolidRequest) { q.Basins.Reading = "speed" }},
		{"basins.high", "at most 2,000", func(q *PlanarSolidRequest) { q.Basins.High = 0 }},
		{"basins.blur", "0.2–300", func(q *PlanarSolidRequest) { q.Basins.Blur = .1 }},
		{"basins.width", "0.2–300", func(q *PlanarSolidRequest) { q.Basins.Reading = ReadBorders }},
		{"basins.from", "0–2,048", func(q *PlanarSolidRequest) { q.Basins.From = ptr(-1.0) }},
		{"basins.full", "above", func(q *PlanarSolidRequest) { q.Basins.From, q.Basins.Full = ptr(5.0), 5 }},
		{"basins.unsettled", "full height or the floor", func(q *PlanarSolidRequest) { q.Basins.Unsettled = "hidden" }},
		{"basins.terraces", "1–1,000", func(q *PlanarSolidRequest) { q.Basins.Terraces = 1001 }},
		{"basins.terraces", "a layer each", func(q *PlanarSolidRequest) { q.Basins.Terraces = 200 }},
		{"design.treatment", "raised", func(q *PlanarSolidRequest) { q.Design.Treatment = Recessed }},
		{"design.floor", "floor", func(q *PlanarSolidRequest) { q.Design.Floor = 0 }},
		{"source.newton.roots.1.at.x", "±4", func(q *PlanarSolidRequest) { q.Source.Newton.Roots[1].At.X = 5 }},
		{"source.newton.iterations", "1 to 2048", func(q *PlanarSolidRequest) { q.Source.Newton.Iterations = 4096 }},
		{"source.newton.view.span", "above 0", func(q *PlanarSolidRequest) { q.Source.Newton.View.Span = 0 }},
		{"source.newton", "roots", func(q *PlanarSolidRequest) { q.Source.Newton = nil }},
		{"disk.radius", "at most 8", func(q *PlanarSolidRequest) { q.Disk = &PlanarDisk{Radius: 9} }},
		{"disk.x", "within ±4", func(q *PlanarSolidRequest) { q.Disk = &PlanarDisk{X: 5, Radius: 1} }},
		{"disk.radius", "precision", func(q *PlanarSolidRequest) { q.Disk = &PlanarDisk{X: 1, Radius: 1e-12} }},
		{"grid", "coarse", func(q *PlanarSolidRequest) { q.Grid = 1; q.Diameter = 10 }},
	} {
		b := base
		q := basinsRequest(rootsAt(unityRoots(3)...), b)
		c.change(&q)
		_, err := BuildPlanarSolid(q, DensityLimits)
		fe, ok := err.(*FieldError)
		if !ok || fe.Field != c.field || !strings.Contains(fe.Message, c.says) {
			t.Errorf("got %v, want %s: …%s…", err, c.field, c.says)
		}
	}
	// A disk inside one basin has no border to raise, and no other source has basins.
	q := basinsRequest(rootsAt(unityRoots(3)...), Basins{Reading: ReadBorders, High: 4, Width: 2})
	q.Disk = &PlanarDisk{X: 1, Radius: .2}
	refusedAt(t, q, "disk", "No border")
	// Nor does a basin that reaches only the corners around the plaque give it one.
	corner := basinsRequest(rootsAt(-1-1i, 1+1i), Basins{Reading: ReadBorders, High: 4, Width: 2})
	corner.Disk = &PlanarDisk{X: .85, Y: .85, Radius: 1}
	refusedAt(t, corner, "disk", "No border")
	v := visitsRequest(t, cliffordMap(), Visits{High: 6, Blur: 2})
	v.Basins = &base
	refusedAt(t, v, "basins", "Newton")
}
