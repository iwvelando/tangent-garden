package physical

import (
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"math/cmplx"
	"os"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
)

// chasing asks for these pursuers' arms, 1 mm to 21 over a 1.6 mm floor.
func chasing(t *testing.T, p []engine.Pursuer, capture, lo, hi float64) PlanarSolidRequest {
	t.Helper()
	st := study("", "", lo, hi)
	st.Curve = engine.Curve{Format: "pursuit", Pursuit: engine.Pursuit{Pursuers: p, Capture: capture}, Min: lo, Max: hi}
	q := planarRequest(t, PlanarPursuit, st)
	q.Design.Relief = 1
	q.Diameter = 120
	q.Climb = &Climb{High: 21}
	return q
}

func regularStart(n int, center complex128, r0, alpha, v float64) []engine.Pursuer {
	out := make([]engine.Pursuer, n)
	for j := range out {
		z := center + cmplx.Rect(r0, alpha+2*math.Pi*float64(j)/float64(n))
		out[j] = engine.Pursuer{X: real(z), Y: imag(z), Speed: v}
	}
	return out
}

// spiral is where pursuer j of a regular chase is, in closed form.
func spiralAt(n, j int, center complex128, r0, alpha, v, t float64) complex128 {
	s := math.Pi / float64(n)
	r := r0 - v*math.Sin(s)*t
	return center + cmplx.Rect(r, alpha+2*math.Pi*float64(j)/float64(n)+math.Log(r0/r)/math.Tan(s))
}

// chased is a report without its moments.
func chased(r *ChaseReport) string {
	of := *r
	of.Moments = nil
	return fmt.Sprintf("%+v", of)
}

// rk4 follows the pursuit law with a plain fixed-step method, apart from the
// engine's: each pursuer's places at n + 1 even moments from lo to hi.
func rk4(p []engine.Pursuer, lo, hi float64, n, sub int) [][]complex128 {
	law := func(z []complex128) []complex128 {
		out := make([]complex128, len(z))
		for i := range z {
			d := z[(i+1)%len(z)] - z[i]
			out[i] = d * complex(p[i].Speed/cmplx.Abs(d), 0)
		}
		return out
	}
	add := func(z, d []complex128, h float64) []complex128 {
		out := make([]complex128, len(z))
		for i := range z {
			out[i] = z[i] + d[i]*complex(h, 0)
		}
		return out
	}
	z := make([]complex128, len(p))
	for i, q := range p {
		z[i] = complex(q.X, q.Y)
	}
	h := (hi - lo) / float64(n*sub)
	out := [][]complex128{z}
	for range n {
		for range sub {
			a := law(z)
			b := law(add(z, a, h/2))
			c := law(add(z, b, h/2))
			d := law(add(z, c, h))
			next := make([]complex128, len(z))
			for i := range z {
				next[i] = z[i] + (a[i]+2*b[i]+2*c[i]+d[i])*complex(h/6, 0)
			}
			z = next
		}
		out = append(out, z)
	}
	return out
}

// armTruth is the surface the arms should make: at a point, the latest moment
// whose place on an arm is nearest it in its own neighborhood and within a line's
// half width. arms are dense places in millimeters, one row a moment.
//
// own, when there is one, gives each arm a height of its own at each moment. A place
// that is not a number is a moment the arm has no part in.
type armTruth struct {
	at   []float64 // each moment's height
	own  [][]float64
	arms [][]complex128
	half float64
	edge float64             // how near an arm's edge is left alone, 0.12 mm when 0
	near map[[2]int][][2]int // the moments and arms by place, in squares as wide as a line
}

func (a *armTruth) cell(x complex128) [2]int {
	return [2]int{int(math.Floor(real(x) / (2 * a.half))), int(math.Floor(imag(x) / (2 * a.half)))}
}

// at x: the height, 0 where no arm reaches, and whether nothing changes nearby.
func (a *armTruth) height(x complex128) (z float64, sure bool) {
	near := cmp.Or(a.edge, 0.12)
	if a.near == nil {
		a.near = map[[2]int][][2]int{}
		for k, row := range a.arms {
			for j, y := range row {
				if cmplx.IsNaN(y) {
					continue
				}
				a.near[a.cell(y)] = append(a.near[a.cell(y)], [2]int{k, j})
			}
		}
	}
	in, out := 0.0, 0.0
	last := len(a.arms) - 1
	at := a.cell(x)
	for c := range 9 {
		for _, m := range a.near[[2]int{at[0] + c%3 - 1, at[1] + c/3 - 1}] {
			k, j := m[0], m[1]
			d := cmplx.Abs(x - a.arms[k][j])
			if d > a.half+near || k > 0 && cmplx.Abs(x-a.arms[k-1][j]) < d || k < last && cmplx.Abs(x-a.arms[k+1][j]) < d {
				continue
			}
			z := 0.0
			if a.own != nil {
				z = a.own[k][j]
			} else {
				z = a.at[k]
			}
			out = math.Max(out, z)
			if d <= a.half-near {
				in = math.Max(in, z)
			}
		}
	}
	return in, out-in < 1e-9
}

// follows compares the solid's top with the truth over the whole plaque.
func (a *armTruth) follows(t *testing.T, s *PlanarSolid, within float64) {
	t.Helper()
	const h, n = 0.37, 321
	top := surface(s.Solid, h, n)
	seen, worst := 0, 0.0
	var where complex128
	for k, z := range top {
		x := complex((float64(k%n)-float64(n-1)/2)*h, (float64(k/n)-float64(n-1)/2)*h)
		if cmplx.Abs(x) > s.Clip-a.half-0.3 {
			continue // where a line outside the disk would still reach in
		}
		want, sure := a.height(x)
		if !sure {
			continue
		}
		if want == 0 {
			want = s.Levels.Rest
		}
		seen++
		if d := math.Abs(z - want); d > worst {
			worst, where = d, x
		}
	}
	if seen < 2000 || worst > within {
		w, _ := a.height(where)
		t.Errorf("%d points: the solid is %g mm off at %v, %g for %g", seen, worst, where, heightOver(s.Solid, where), w)
	}
}

// Seven equal pursuers from a regular heptagon, at a speed that is not 1: every
// arm is as high as the clock says, r(t) = r₀ − v t sin(π/7) wherever it is, and
// the solid ends where the chase does.
func TestChaseRegularArmsKeepOneClock(t *testing.T) {
	const n, v, r0, eps = 7, 1.3, 1.5, 2e-3
	center := complex(.4, -.7)
	s := buildPlanar(t, chasing(t, regularStart(n, center, r0, .3, v), eps, 0, 10))
	soundMesh(t, s.Solid)
	r := s.ClimbReport.Chase
	sin := math.Sin(math.Pi / n)
	end := (r0 - eps/(2*sin)) / (v * sin)
	if math.Abs(r.End-end) > 1e-8 || r.From != 0 || r.To != r.End || r.Stop != ChaseCaptured || !r.Together {
		t.Errorf("the chase: %s, want an end at %g", chased(r), end)
	}
	if d := cmplx.Abs(complex(s.Disk.X, s.Disk.Y) - center); d > 1e-6 {
		t.Errorf("the disk is %g off the center", d)
	}
	if a := s.Approximation; !(a.Source > r.Solver) || !(r.Solver > 0) {
		t.Errorf("the solver's %g mm is no part of the source's %g", r.Solver, a.Source)
	}
	// The arms wind over one another at the center alone, alike.
	for j, a := range r.Arms {
		if a.Shown < .85 || a.Shown > .97 || math.Abs(a.Shown-r.Arms[0].Shown) > .02 {
			t.Errorf("%g of arm %d shows, and %g of the first", a.Shown, j+1, r.Arms[0].Shown)
		}
	}
	mm := func(z complex128) complex128 {
		return (z - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
	}
	// Heights at a distance from the center, from the speed law alone.
	for j := range n {
		for _, u := range []float64{.02, .3, .55, .8} {
			at := u * end
			x := mm(spiralAt(n, j, center, r0, .3, v, at))
			radial := (r0 - cmplx.Abs(x)/s.Scale) / (r0 - eps/(2*sin))
			if z, want := heightOver(s.Solid, x), 2.6+20*radial; math.Abs(z-want) > 0.02 {
				t.Errorf("pursuer %d at t = %g stands %g mm high, want %g", j+1, at, z, want)
			}
		}
	}
	truth := &armTruth{half: 1}
	for k := range 6001 {
		at := end * (1 - math.Pow(1-float64(k)/6000, 2))
		row := make([]complex128, n)
		for j := range row {
			row[j] = mm(spiralAt(n, j, center, r0, .3, v, at))
		}
		truth.at, truth.arms = append(truth.at, 2.6+20*at/end), append(truth.arms, row)
	}
	truth.follows(t, s, 0.05)
	// The summit is the end of the chase, and nothing stands above or past it.
	if z := s.Solid.top(); math.Abs(z-22.6) > 1e-9 {
		t.Errorf("the summit is at %g", z)
	}
	if z := heightOver(s.Solid, 0.003i); math.Abs(z-22.6) > 0.02 {
		t.Errorf("the solid stands %g mm high at the meeting", z)
	}
}

// A chase stopped well before the center leaves the center open.
func TestChaseIsNeverRunToTheCenter(t *testing.T) {
	s := buildPlanar(t, chasing(t, regularStart(7, 0, 1, 0, 1), .3, 0, 10))
	r := s.ClimbReport.Chase
	if r.Stop != ChaseCaptured || r.Together {
		t.Errorf("a wide capture reads as %s", chased(r))
	}
	at := .3 / (2 * math.Sin(math.Pi/7)) * s.Scale // where the arms end
	if math.Abs(r.Spread-2*at*math.Cos(math.Pi/14)) > 1e-3 {
		t.Errorf("the ends span %g mm, want %g", r.Spread, 2*at*math.Cos(math.Pi/14))
	}
	for _, x := range []complex128{0, complex(at-1.6, 0), complex(0, 1.6-at)} {
		if z := heightOver(s.Solid, x); math.Abs(z-1.6) > 1e-9 {
			t.Errorf("%g mm of material at %v, past every arm", z, x)
		}
	}
	// Equal speeds would close it, no later than the polygon does.
	if want := 1 / math.Sin(math.Pi/7); r.MeetsBy == nil || math.Abs(*r.MeetsBy-want) > 1e-8 {
		t.Errorf("met by %v, want %g", r.MeetsBy, want)
	}
}

// uneven is a square whose pursuers run at their own speeds.
var uneven = []engine.Pursuer{{X: 1, Y: 1, Speed: 1}, {X: -1, Y: 1, Speed: 1.25}, {X: -1, Y: -1, Speed: 1}, {X: 1, Y: -1, Speed: .8}}

// Unequal speeds: arms of different lengths in one time, each as high as the
// clock says against a separate integration, and captured apart.
func TestChaseUnequalSpeedsShareTheClock(t *testing.T) {
	s := buildPlanar(t, chasing(t, uneven, .01, 0, 2.5))
	soundMesh(t, s.Solid)
	r := s.ClimbReport.Chase
	if r.Stop != ChaseCaptured || r.Pair != [2]int{2, 3} || r.MeetsBy != nil {
		t.Errorf("the chase: %s", chased(r))
	}
	for i, a := range r.Arms {
		if want := uneven[i].Speed * r.End; math.Abs(a.Distance-want) > 1e-6 || math.Abs(a.Length-want*s.Scale) > 0.05 {
			t.Errorf("pursuer %d ran %g (%g mm), want %g", i+1, a.Distance, a.Length, want)
		}
		if a.Top != r.Arms[0].Top {
			t.Errorf("pursuer %d ends %g mm high, the first %g", i+1, a.Top, r.Arms[0].Top)
		}
	}
	until := .9999 * r.End
	truth := &armTruth{half: 1}
	for k, row := range rk4(uneven, 0, until, 4000, 5) {
		at := make([]complex128, len(row))
		for j, z := range row {
			at[j] = (z - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
		}
		truth.at, truth.arms = append(truth.at, 2.6+20*until*float64(k)/4000/r.End), append(truth.arms, at)
	}
	truth.follows(t, s, 0.05)
}

// A capture far from the others is no meeting.
func TestChaseCaptureIsNotAMeeting(t *testing.T) {
	s := buildPlanar(t, chasing(t, []engine.Pursuer{{X: 0, Y: 0, Speed: 1}, {X: 1, Y: 0, Speed: .1}, {X: 3, Y: 3, Speed: 1}}, .01, 0, 10))
	soundMesh(t, s.Solid)
	r := s.ClimbReport.Chase
	if r.Stop != ChaseCaptured || r.Pair != [2]int{0, 1} || r.Together || r.Spread < 20 {
		t.Errorf("the chase: %s", chased(r))
	}
	if c := planarCheck(t, s, "chase-end"); c.Status != StatusWarn || !strings.Contains(c.Detail, "nothing is drawn between them") {
		t.Errorf("%+v", c)
	}
}

// A small push to one start changes the arms and no height at a moment.
func TestChasePerturbedStartKeepsTheClock(t *testing.T) {
	p := regularStart(7, 0, 1, 0, 1)
	p[2].X, p[2].Y = 1.35*p[2].X, 1.35*p[2].Y
	q := chasing(t, p, 1e-3, 0, 10)
	to := 2.0
	q.Climb.To = &to
	s := buildPlanar(t, q)
	r := s.ClimbReport.Chase
	if r.Stop != ChaseCut || r.End != 2 {
		t.Errorf("the chase: %s", chased(r))
	}
	truth := &armTruth{half: 1}
	for k, row := range rk4(p, 0, 2, 4000, 5) {
		at := make([]complex128, len(row))
		for j, z := range row {
			at[j] = (z - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
		}
		truth.at, truth.arms = append(truth.at, 2.6+20*float64(k)/4000), append(truth.arms, at)
	}
	truth.follows(t, s, 0.05)
}

// The starting frame stands low and the chosen end high, whether or not the
// chase lasts as long.
func TestChaseInterval(t *testing.T) {
	const n = 5
	p := regularStart(n, 0, 1, 0, 1)
	sin := math.Sin(math.Pi / n)
	last := (1 - 1e-3/(2*sin)) / sin
	for _, c := range []struct {
		from, to float64 // 0 leaves it out
		stop     string
		end      float64
	}{
		{0, 0, ChaseCaptured, last},
		{.5, 0, ChaseCaptured, last},
		{.5, 1.2, ChaseCut, 1.2},
		{0, 3, ChaseCaptured, last},
	} {
		q := chasing(t, p, 1e-3, 0, 10)
		if c.from != 0 {
			q.Climb.From = &c.from
		}
		to := last
		if c.to != 0 {
			q.Climb.To, to = &c.to, c.to
		}
		s := buildPlanar(t, q)
		r := s.ClimbReport.Chase
		if r.Stop != c.stop || math.Abs(r.End-c.end) > 1e-8 || r.From != c.from || math.Abs(r.To-to) > 1e-8 {
			t.Errorf("%+v: %s", c, chased(r))
		}
		if d := r.Arms[1].Distance; math.Abs(d-(c.end-c.from)) > 1e-8 {
			t.Errorf("%+v: a pursuer ran %g, want %g", c, d, c.end-c.from)
		}
		rise := func(at float64) float64 { return 2.6 + 20*(at-c.from)/(to-c.from) }
		for _, u := range []float64{.01, .4, .7} {
			at := c.from + u*(c.end-c.from)
			x := (spiralAt(n, 1, 0, 1, 0, 1, at) - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
			if z := heightOver(s.Solid, x); math.Abs(z-rise(at)) > 0.03 {
				t.Errorf("%+v: %g mm high at t = %g, want %g", c, z, at, rise(at))
			}
		}
		if z := s.Solid.top(); math.Abs(z-rise(c.end)) > 1e-6 || math.Abs(s.Top-z) > 1e-9 {
			t.Errorf("%+v: the highest is %g, reported as %g, want %g", c, z, s.Top, rise(c.end))
		}
	}
}

// A chase the study's domain ends, and one whose solver runs out, say so.
func TestChaseSaysHowItEnds(t *testing.T) {
	note := func(s *PlanarSolid) CheckItem { return planarCheck(t, s, "chase-end") }
	s := buildPlanar(t, chasing(t, regularStart(5, 0, 1, 0, 1), 1e-3, 0, 1))
	if r := s.ClimbReport.Chase; r.Stop != ChaseDomain || r.End != 1 {
		t.Errorf("a short domain: %s", chased(r))
	}
	if c := note(s); c.Status != StatusWarn || !strings.Contains(c.Detail, "study's own end") {
		t.Errorf("a short domain: %+v", c)
	}
	s = buildPlanar(t, chasing(t, regularStart(5, 0, 1, 0, 1), 1e-3, 0, 10))
	if c := note(s); c.Status != StatusPass {
		t.Errorf("a meeting: %+v", c)
	}
	// Cut with everyone within a line's width, it is still no meeting.
	near := .99 / math.Sin(math.Pi/5)
	q := chasing(t, regularStart(5, 0, 1, 0, 1), 1e-3, 0, 10)
	q.Climb.To = &near
	s = buildPlanar(t, q)
	if r := s.ClimbReport.Chase; r.Stop != ChaseCut || r.Spread > 2 || r.Together {
		t.Errorf("a chase cut close: %s", chased(r))
	}
	// Four that wind round one another faster and faster, for the solver to follow
	// to a millionth.
	tight := []engine.Pursuer{{X: .8, Y: 1.6, Speed: 1}, {X: 1.1, Y: 2.5, Speed: 1}, {X: 1, Y: 2.2, Speed: 1}, {X: .9, Y: 0, Speed: 1}}
	s = buildPlanar(t, chasing(t, tight, 1e-6, 0, 50))
	if r := s.ClimbReport.Chase; r.Stop != ChaseExhausted || r.Together {
		t.Errorf("an exhausted solver: %s", chased(r))
	}
	if c := note(s); c.Status != StatusWarn || !strings.Contains(c.Detail, "ran out of steps") {
		t.Errorf("an exhausted solver: %+v", c)
	}
}

// A disk that cuts the arms leaves what is inside at its own time.
func TestChaseClipped(t *testing.T) {
	const n = 7
	q := chasing(t, regularStart(n, 0, 1, 0, 1), 1e-3, 0, 10)
	q.Disk = &PlanarDisk{X: .1, Y: .2, Radius: .6}
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	if c := planarCheck(t, s, "clipped"); c.Value == 0 {
		t.Errorf("no arm is cut: %+v", c)
	}
	end := s.ClimbReport.Chase.End
	truth := &armTruth{half: 1}
	for k := range 6001 {
		at := end * (1 - math.Pow(1-float64(k)/6000, 2))
		row := make([]complex128, n)
		for j := range row {
			row[j] = (spiralAt(n, j, 0, 1, 0, 1, at) - complex(.1, .2)) * complex(s.Scale, 0)
		}
		truth.at, truth.arms = append(truth.at, 2.6+20*at/end), append(truth.arms, row)
	}
	truth.follows(t, s, 0.05)
}

// A small disk in the thick of the winding still holds every arm that passes
// through it, however far each runs outside between two even steps of time.
func TestChaseSmallDiskKeepsEveryArm(t *testing.T) {
	const n = 16
	sin := math.Sin(math.Pi / n)
	end := (1 - 1e-4/(2*sin)) / sin
	for _, u := range []float64{.95, .97, .98} {
		q := chasing(t, regularStart(n, 0, 1, 0, 1), 1e-4, 0, 50)
		middle := spiralAt(n, 0, 0, 1, 0, 1, u*end)
		q.Disk = &PlanarDisk{X: real(middle), Y: imag(middle), Radius: .1 * (1 - u)}
		s, err := BuildPlanarSolid(q, PlanarLimits(q))
		if err != nil {
			t.Errorf("around t = %g: %v", u*end, err)
			continue
		}
		seen, last := 0, -1.0
		for k := range 40001 {
			at := end * float64(k) / 40000
			for j := range n {
				x := (spiralAt(n, j, 0, 1, 0, 1, at) - middle) * complex(s.Scale, 0)
				if cmplx.Abs(x) > s.Clip-1.5 || at-last < 1e-4*end {
					continue
				}
				seen, last = seen+1, at
				if z, want := heightOver(s.Solid, x), 2.6+20*at/end; z < want-.1 {
					t.Errorf("around t = %g: pursuer %d at t = %g stands %g mm high, want %g or more", u*end, j+1, at, z, want)
				}
			}
		}
		if seen < 8 {
			t.Errorf("around t = %g: only %d places looked at", u*end, seen)
		}
	}
}

// The highest top is one the plaque holds: a disk that leaves the end out stops
// lower. A scale of time as long as a link may ask for still makes a report.
func TestChaseTopIsThePlaques(t *testing.T) {
	q := chasing(t, regularStart(7, 0, 1, 0, 1), 1e-3, 0, 10)
	q.Disk = &PlanarDisk{X: 1, Radius: .3}
	s := buildPlanar(t, q)
	if z := s.Solid.top(); z > 15 || math.Abs(s.Top-z) > .1 {
		t.Errorf("the highest top is %g, reported as %g", z, s.Top)
	}
	if r := s.ClimbReport.Chase; math.Abs(r.Arms[0].Top-22.6) > 1e-9 {
		t.Errorf("the clock ends at %g", r.Arms[0].Top)
	}
	to := 1.7e308
	q.Disk, q.Climb.To = nil, &to
	s = buildPlanar(t, q)
	if _, err := json.Marshal(s.Checks); err != nil {
		t.Error(err)
	}
}

// The lowest contact is where two arms' sides first touch, going in: outside it
// the solid's arms are apart, and inside they are one.
func TestChaseLowestContact(t *testing.T) {
	const n = 7
	s := buildPlanar(t, chasing(t, regularStart(n, 0, 1, 0, 1), 1e-3, 0, 10))
	c := s.ClimbReport.Chase.Contact
	if c == nil {
		t.Fatal("no contact")
	}
	at := complex(c.At[0], c.At[1])
	if z := heightOver(s.Solid, at); math.Abs(z-c.Top) > 0.05 {
		t.Errorf("the contact is reported at %g mm, and the solid stands %g there", c.Top, z)
	}
	// Arms apart, from the triangles: raised nodes outside a radius, joined to
	// their neighbors.
	const h, m = 0.1, 1201
	top := surface(s.Solid, h, m)
	pieces := func(beyond float64) int {
		raised := func(k int) bool {
			r := math.Hypot((float64(k%m)-float64(m-1)/2)*h, (float64(k/m)-float64(m-1)/2)*h)
			return top[k] > 1.7 && r > beyond && r < s.Clip-0.3
		}
		seen, count := make([]bool, m*m), 0
		for k := range top {
			if seen[k] || !raised(k) {
				continue
			}
			size, stack := 0, []int{k}
			seen[k] = true
			for len(stack) > 0 {
				a := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				size++
				for _, b := range []int{a - 1, a + 1, a - m, a + m} {
					if b >= 0 && b < m*m && !seen[b] && raised(b) {
						seen[b] = true
						stack = append(stack, b)
					}
				}
			}
			if size > 20 {
				count++
			}
		}
		return count
	}
	r := cmplx.Abs(at)
	if out, in := pieces(r+1.2), pieces(r-1.2); out != n || in != 1 {
		t.Errorf("%d pieces past the contact, %.2f mm from the center, and %d within it", out, r, in)
	}
}

// A still pursuer is a post as high as the last moment.
func TestChaseStillPursuerIsAPost(t *testing.T) {
	p := []engine.Pursuer{{X: 0, Y: 0, Speed: 1}, {X: 3, Y: 1, Speed: 0}}
	s := buildPlanar(t, chasing(t, p, .5, 0, 10))
	soundMesh(t, s.Solid)
	r := s.ClimbReport.Chase
	if !r.Arms[1].Post || r.Arms[0].Post || r.Arms[1].Length != 0 || r.Pair != [2]int{0, 1} {
		t.Errorf("the arms: %+v", r.Arms)
	}
	x := (3 + 1i - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
	for _, d := range []complex128{0, .8, -.8, .8i, -.8i} {
		if z := heightOver(s.Solid, x+d); math.Abs(z-22.6) > 1e-9 {
			t.Errorf("the post is %g mm high %v from its middle", z, d)
		}
	}
}

// One that hardly moves is a post along the way it ran, so its place is as sure
// as any arm's, at any tolerance.
func TestChaseSlowPursuerIsAPostWhereItRan(t *testing.T) {
	for _, c := range []struct{ speed, tolerance float64 }{{0, .001}, {.0001, .05}, {.0017, .05}} {
		q := chasing(t, []engine.Pursuer{{X: 0, Y: 0, Speed: 1}, {X: 1, Y: 2, Speed: c.speed}}, .01, 0, 10)
		q.Tolerance = c.tolerance
		s := buildPlanar(t, q)
		soundMesh(t, s.Solid)
		r := s.ClimbReport.Chase
		if !r.Arms[1].Post {
			t.Errorf("%+v: no post: %+v", c, r.Arms[1])
		}
		if check := planarCheck(t, s, "approximation"); check.Status != StatusPass {
			t.Errorf("%+v: %+v", c, check)
		}
		// Straight at the first, from where it began.
		for _, ran := range []float64{0, r.Arms[1].Distance} {
			x := (1 + 2i) * complex(1-ran/math.Sqrt(5), 0)
			x = (x - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
			for _, d := range []complex128{0, .8, -.8, .8i, -.8i} {
				if z := heightOver(s.Solid, x+d); math.Abs(z-22.6) > 1e-9 {
					t.Errorf("%+v: the post is %g mm high %v from where it was after %g", c, z, d, ran)
				}
			}
		}
	}
}

// Every moment holds each pursuer at one height, on the solid itself.
func TestChaseMoments(t *testing.T) {
	for _, levels := range []int{0, 5, -5} {
		q := chasing(t, uneven, .01, 0, 2.5)
		if q.Climb.Levels = levels; levels < 0 {
			// Steps with a slope, whose own surface is between two landings.
			levels = -levels
			q.Climb.Levels, q.Climb.Riser = levels, RiserSlope
		}
		s := buildPlanar(t, q)
		r := s.ClimbReport.Chase
		if len(r.Moments) != (chaseMoments+1)*(2+4*len(uneven)) {
			t.Fatalf("%d numbers", len(r.Moments))
		}
		wide := 2 + 4*len(uneven)
		for k := 0; k <= chaseMoments; k += 40 {
			row := r.Moments[k*wide : (k+1)*wide]
			at := r.End * float64(k) / chaseMoments
			want := 2.6 + 20*at/r.End
			if levels > 0 {
				lv := s.ClimbReport.Landings
				want = lv[int(math.Floor(float64(levels-1)*at/r.End+.5))].Top
			}
			if math.Abs(row[0]-at) > 1e-12 || math.Abs(row[1]-want) > 1e-6 {
				t.Errorf("%d levels, moment %d: t = %g at %g mm, want %g at %g", levels, k, row[0], row[1], at, want)
			}
			for j := range uneven {
				x, over, surf := complex(row[2+4*j], row[3+4*j]), row[4+4*j], row[5+4*j]
				if over < row[1]-1e-3 || cmplx.Abs(x) < s.Clip-1 && math.Abs(heightOver(s.Solid, x)-surf) > 0.05 {
					t.Errorf("%d levels, moment %d, pursuer %d: %g over %g, and the solid at %g", levels, k, j+1, over, row[1], heightOver(s.Solid, x))
				}
			}
		}
	}
}

// Many arms, wound tight and very close at the end, still make a solid.
func TestChaseCloseArms(t *testing.T) {
	for _, n := range []int{2, 3, 16} {
		for _, simplify := range []bool{false, true} {
			q := chasing(t, regularStart(n, 0, 1, .1, 1), 1e-4, 0, 50)
			q.Design.Simplify = simplify
			s := buildPlanar(t, q)
			soundMesh(t, s.Solid)
			if c := planarCheck(t, s, "approximation"); c.Status != StatusPass {
				t.Errorf("n = %d: %+v", n, c)
			}
			if z := s.Solid.top(); math.Abs(z-22.6) > 1e-9 {
				t.Errorf("n = %d: the summit is at %g", n, z)
			}
		}
	}
}

// shippedChases are the gallery's two chases as they open, and the first in landings.
func shippedChases(t *testing.T) map[string]PlanarSolidRequest {
	raw, err := os.ReadFile("../engine/testdata/presets.json")
	if err != nil {
		t.Fatal(err)
	}
	var presets []struct {
		Title  string
		Config engine.Request
	}
	if err := json.Unmarshal(raw, &presets); err != nil {
		t.Fatal(err)
	}
	at := slices.IndexFunc(presets, func(p struct {
		Title  string
		Config engine.Request
	}) bool {
		return p.Title == "Seven pursuers & an evolute"
	})
	if at < 0 {
		t.Fatal("the preset is gone")
	}
	c := presets[at].Config.Curve
	seven := chasing(t, c.Pursuit.Pursuers, c.Pursuit.Capture, c.Min, c.Max)
	slow := slices.Clone(c.Pursuit.Pursuers)
	slow[2] = engine.Pursuer{X: -.3, Y: 1.32, Speed: .8}
	caught := chasing(t, slow, c.Pursuit.Capture, c.Min, c.Max)
	to := 2.3021
	caught.Climb.To = &to
	landings := seven
	landings.Climb = &Climb{Levels: 6}
	out := map[string]PlanarSolidRequest{"seven climb as one": seven, "the slow one is caught": caught, "in landings": landings}
	for name, q := range out {
		q.Profile = DefaultProfiles()[0]
		q.Design.Relief, q.Design.Simplify, q.Climb.High = 1.2, true, 25.2
		out[name] = q
	}
	return out
}

// Nothing stands between two arms that close in on each other: the slit narrows to
// where they meet, as their paths do, and the plaque is still valid.
func TestChaseSlitsStayOpen(t *testing.T) {
	for name, q := range shippedChases(t) {
		t.Run(name, func(t *testing.T) {
			s := buildPlanar(t, q)
			validated(t, s)
			if c := planarCheck(t, s, "separate"); c.Required || !strings.Contains(c.Detail, "open") {
				t.Errorf("%+v", c)
			}
			st, err := chaseStudy(q.Source.Studies)
			if err != nil {
				t.Fatal(err)
			}
			run, err := engine.RunChase(st.Curve)
			if err != nil {
				t.Fatal(err)
			}
			truth := &armTruth{half: 1}
			for k := range 6001 {
				var row []complex128
				for _, p := range run.At(s.ClimbReport.Chase.End * (1 - math.Pow(1-float64(k)/6000, 2))) {
					row = append(row, s.at(complex(p.X, p.Y)))
				}
				truth.at, truth.arms = append(truth.at, 1), append(truth.arms, row)
			}
			// Between the arms, a tenth of a millimeter or more from any.
			const h, n = 0.11, 1001
			top := surface(s.Solid, h, n)
			slit, raised := 0, 0
			for k, z := range top {
				x := complex((float64(k%n)-float64(n-1)/2)*h, (float64(k/n)-float64(n-1)/2)*h)
				if cmplx.Abs(x) > 20 {
					continue
				}
				if over, sure := truth.height(x); over == 0 && sure {
					if slit++; z > s.Levels.Rest+.01 {
						raised++
					}
				}
			}
			if slit < 1000 || raised > 0 {
				t.Errorf("%d of %d places between the arms are raised", raised, slit)
			}
		})
	}
}

// Where arms run into each other they share a wall, and it has no narrow stripe or
// tooth from top to bottom, in what the gallery opens.
func TestChaseWallsHaveNoStripes(t *testing.T) {
	for name, q := range shippedChases(t) {
		t.Run(name, func(t *testing.T) {
			s := buildPlanar(t, q)
			soundMesh(t, s.Solid)
			stripes, teeth, faces := roughWalls(s, 6, 10)
			for _, f := range stripes {
				t.Error("a stripe", f)
			}
			for _, f := range teeth {
				t.Error("a tooth", f)
			}
			if faces < 300 {
				t.Errorf("only %d wall faces", faces)
			}
			if q.Climb.Levels == 0 {
				return
			}
			// The way from the smooth climb to its landings starts at that climb's walls.
			q.Climb = &Climb{High: q.Climb.High}
			smooth := buildPlanar(t, q)
			at := map[[3]float32]bool{}
			for b := s.ClimbReport.Between; len(b) >= 4; b = b[4:] {
				at[[3]float32{b[0], b[1], b[2]}] = true
			}
			missing := 0
			for v := smooth.Solid.V; len(v) >= 3; v = v[3:] {
				if !at[[3]float32{float32(v[0]), float32(v[1]), float32(v[2])}] {
					missing++
				}
			}
			if missing > 0 {
				t.Errorf("%d of the smooth climb's %d corners are not where its landings start from", missing, len(smooth.Solid.V)/3)
			}
		})
	}
}

// Smoothing the walls that lines share puts nothing beside them: the outline of the
// plan lies nowhere farther off every line than a place on a wall may move. An arm
// that starts beside another keeps its round end, and a curve its bends. A streamline
// goes over onto one it runs into, by as much as the report says and no more.
func TestSharedWallsStayOnTheLines(t *testing.T) {
	const most = ironWithin + endRim
	// The outline's farthest place from the lines' own edge, of its corners and its
	// sides' middles. The lines are places on them close together, and 2 mm wide.
	farthest := func(s *PlanarSolid, line []complex128) (off float64, at complex128, sides int) {
		key := func(x complex128) [2]int { return [2]int{int(math.Floor(real(x))), int(math.Floor(imag(x)))} }
		near := map[[2]int][]complex128{}
		for _, x := range line {
			near[key(x)] = append(near[key(x)], x)
		}
		m := s.Solid
		for i := 0; i < len(m.T); i += 3 {
			for k := range 3 {
				a, b, o := m.vertex(m.T[i+k]), m.vertex(m.T[i+(k+1)%3]), m.vertex(m.T[i+(k+2)%3])
				x, y := complex(a[0], a[1]), complex(b[0], b[1])
				if a[2] != s.Levels.Rest || b[2] != s.Levels.Rest || o[2] <= a[2] || cmplx.Abs(x) > s.Clip-1.5 || cmplx.Abs(y) > s.Clip-1.5 {
					continue
				}
				sides++
				for _, x := range [2]complex128{x, (x + y) / 2} {
					d, c := 3.0, key(x)
					for n := range 49 {
						for _, y := range near[[2]int{c[0] + n%7 - 3, c[1] + n/7 - 3}] {
							d = math.Min(d, cmplx.Abs(x-y))
						}
					}
					if d-1 > off {
						off, at = d-1, x
					}
				}
			}
		}
		return off, at, sides
	}
	for _, levels := range []int{0, 12} {
		// Every other pursuer starts nearer the middle, where its neighbor runs past.
		p := regularStart(14, 0, 2, .1, 1)
		for j := range p {
			if j%2 == 1 {
				p[j].X, p[j].Y = p[j].X*.8, p[j].Y*.8
			}
		}
		q := chasing(t, p, .001, 0, 3)
		q.Climb = &Climb{High: 12, Levels: levels}
		t.Run(fmt.Sprintf("arms, %d landings", levels), func(t *testing.T) {
			s := buildPlanar(t, q)
			soundMesh(t, s.Solid)
			st, err := chaseStudy(q.Source.Studies)
			if err != nil {
				t.Fatal(err)
			}
			run, err := engine.RunChase(st.Curve)
			if err != nil {
				t.Fatal(err)
			}
			var line []complex128
			for k := range 6001 {
				for _, x := range run.At(s.ClimbReport.Chase.End * float64(k) / 6000) {
					line = append(line, s.at(complex(x.X, x.Y)))
				}
			}
			if off, at, sides := farthest(s, line); off > most || sides < 1000 {
				t.Errorf("of %d sides the farthest is %.3f mm off the arms, at %.2f", sides, off, at)
			}
		})
	}
	for name, c := range map[string]struct {
		a, b, c, d, f, g, h float64
		p, q, u, v          int
		reading             string
		diameter            float64
		levels              int
	}{
		"a bend in landings": {1.091, .929, 1.637, 1, 1.845, 5.985, 4.370, 3, 5, 2, 3, TurnsMagnitude, 120, 12},
		"a close crossing":   {1.804, 1.047, 1.171, .877, 1.129, 1.744, 1.560, 2, 4, 1, 3, TurnsSigned, 90, 0},
	} {
		t.Run(name, func(t *testing.T) {
			q := turning(t, c.reading, 0, bent{lo: 0, hi: 2 * math.Pi,
				x: fmt.Sprintf("%g*cos(%d*t)+%g*cos(%d*t+%g)", c.a, c.p, c.b, c.q, c.f),
				y: fmt.Sprintf("%g*sin(%d*t+%g)+%g*sin(%d*t+%g)", c.c, c.u, c.g, c.d, c.v, c.h)})
			q.Diameter, q.Climb.Levels = c.diameter, c.levels
			s := buildPlanar(t, q)
			soundMesh(t, s.Solid)
			var line []complex128
			for k := range 40000 {
				a := 2 * math.Pi * float64(k) / 40000
				line = append(line, s.at(complex(c.a*math.Cos(float64(c.p)*a)+c.b*math.Cos(float64(c.q)*a+c.f), c.c*math.Sin(float64(c.u)*a+c.g)+c.d*math.Sin(float64(c.v)*a+c.h))))
			}
			if off, at, sides := farthest(s, line); off > most || sides < 500 {
				t.Errorf("of %d sides the farthest is %.3f mm off the curve, at %.2f", sides, off, at)
			}
		})
	}
	for name, c := range map[string]struct {
		reading, x, y string
		seeds         []engine.Seed
		hi            float64
	}{
		"a whirl":           {FlowSpeed, "y", "x-x^3-0.143*y", []engine.Seed{{X: 1.199, Y: -1.947}, {X: .354, Y: 1.742}}, 34.113},
		"six to one center": {FlowSpeed, "-0.413*x-2*y", "2*x-0.413*y", []engine.Seed{{X: -1.589, Y: .41}, {X: 1.499, Y: .509}, {X: -1.225, Y: 1.326}, {X: -.997, Y: -1.207}, {X: .255, Y: 1.198}, {X: 1.689, Y: .189}}, 6.3525},
	} {
		t.Run(name, func(t *testing.T) {
			s, r := buildFlow(t, flowing(t, c.reading, c.x, c.y, c.seeds, 10, 0, c.hi))
			run, err := engine.RunFlow(engine.Curve{Format: "field", Field: engine.VectorField{X: c.x, Y: c.y, Seeds: c.seeds, Escape: 10}, Max: c.hi}, 0, c.hi)
			if err != nil {
				t.Fatal(err)
			}
			var line []complex128
			for k := range 12001 {
				for _, l := range run.Lines {
					if x, _, ok := l.At(c.hi * float64(k) / 12000); ok {
						line = append(line, s.at(complex(x.X, x.Y)))
					}
				}
			}
			if off, at, sides := farthest(s, line); off > most+r.Eased || sides < 500 {
				t.Errorf("of %d sides the farthest is %.3f mm off the lines, %.3f of it theirs, at %.2f", sides, off, r.Eased, at)
			}
		})
	}
}

// What smooths the wall two arms share takes nothing from either's top, nor from a
// curve's where it runs beside itself: wherever a line stands alone or over the rest, the
// solid is as high. One drawn out along a taller one's wall went on past where the line
// below climbs over it, whose top was then cut down to it. Nor does it raise one: a strip
// drawn straight past a hollow in the wall buried the lower top there. A place no farther
// from a line's edge than a wall may move does not count.
func TestSharedWallsLeaveTheTopsWhole(t *testing.T) {
	const edge = ironWithin + endRim
	whole := func(t *testing.T, s *PlanarSolid, line, within float64, places int, height func(complex128) (z float64, sure bool)) {
		t.Helper()
		soundMesh(t, s.Solid)
		const h = .1
		n := 2*int(s.Clip/h) + 5
		seen, off, worst, where := 0, 0, 0.0, complex128(0)
		for k, z := range surface(s.Solid, h, n) {
			x := complex(float64(k%n-(n-1)/2)*h, float64(k/n-(n-1)/2)*h)
			if cmplx.Abs(x) > s.Clip-line || z == 0 {
				continue
			}
			want, sure := height(x)
			if !sure || want <= s.Levels.Rest {
				continue
			}
			seen++
			if d := z - want; math.Abs(d) > within {
				if off++; math.Abs(d) > math.Abs(worst) {
					worst, where = d, x
				}
			}
		}
		if off > 0 || seen < places {
			t.Errorf("at %d of %d places the solid is not as high as the line, by %+.2f mm at %.2f", off, seen, worst, where)
		}
	}
	for name, c := range map[string]struct {
		p                             []engine.Pursuer
		hi, diameter, line, low, high float64
		within                        float64
		places                        int
	}{
		"eight pursuers": {[]engine.Pursuer{
			{X: 1.84, Y: -1.79, Speed: .59}, {X: -.37, Y: 1.38, Speed: 1}, {X: .18, Y: .19, Speed: .72}, {X: -.84, Y: -1.02, Speed: 1.11},
			{X: .99, Y: -.16, Speed: .89}, {X: 1.99, Y: -.67, Speed: .64}, {X: .38, Y: -.87, Speed: .54}, {X: -1.3, Y: 1.95, Speed: .79},
		}, 4.35, 66, 2.8, 1.8, 25, .6, 15000},
		// Over almost at once: each arm climbs 12.6 mm within a millimeter or so.
		"six steep arms": {[]engine.Pursuer{
			{X: -.0341580654086866, Y: -1.999482938262808, Speed: 1.0884793616644426}, {X: .02626773458352094, Y: -1.9863159991938377, Speed: .5534853822167035},
			{X: -1.8622824267489508, Y: -.02771476987761967, Speed: .7173693062096498}, {X: 1.1091574578392338, Y: -1.2824046254581216, Speed: .7776956985009863},
			{X: -1.2354922658059717, Y: .8179434322566674, Speed: .9015482127792419}, {X: -1.9771931783009302, Y: -1.9262776402656063, Speed: 1.0886397469773403},
		}, 3.922037235718088, 100.59895947733364, 2.522274193034206, 1, 13.581103328973825, 1.2, 2500},
		"nine about a hollow": {[]engine.Pursuer{
			{X: .8448, Y: -.69246, Speed: .68795}, {X: .12684, Y: .4489, Speed: .78423}, {X: -1.81082, Y: -.19937, Speed: 1.0053},
			{X: .94391, Y: -.90501, Speed: 1.02237}, {X: -1.67643, Y: .29833, Speed: .86009}, {X: -1.85972, Y: 1.8422, Speed: .95314},
			{X: -.39036, Y: 1.41345, Speed: 1.17262}, {X: -1.96215, Y: -.1437, Speed: 1.17072}, {X: .01617, Y: .34507, Speed: .63348},
		}, 5.49117, 88.779, 2.5011, 1.31045, 27.1706, .6, 10000},
	} {
		t.Run(name, func(t *testing.T) {
			q := chasing(t, c.p, .001, 0, c.hi)
			q.Profile = DefaultProfiles()[0]
			q.Diameter, q.Design.Line, q.Design.Relief, q.Climb.High, q.Design.Simplify = c.diameter, c.line, c.low, c.high, true
			s := buildPlanar(t, q)
			st, err := chaseStudy(q.Source.Studies)
			if err != nil {
				t.Fatal(err)
			}
			run, err := engine.RunChase(st.Curve)
			if err != nil {
				t.Fatal(err)
			}
			r, truth := s.ClimbReport.Chase, &armTruth{half: c.line / 2, edge: edge}
			for k := range 6001 {
				at := math.Min(r.End, r.From+(r.End-r.From)*float64(k)/6000)
				var row []complex128
				for _, p := range run.At(at) {
					row = append(row, s.at(complex(p.X, p.Y)))
				}
				truth.at, truth.arms = append(truth.at, s.Levels.Rest+c.low+(c.high-c.low)*(at-r.From)/(r.To-r.From)), append(truth.arms, row)
			}
			whole(t, s, c.line, c.within, c.places, truth.height)
		})
	}
	t.Run("a curve beside itself", func(t *testing.T) {
		const high = 19
		of := bent{hi: 2 * math.Pi,
			x: "0.59*cos(3*t)+0.27*cos(3*t+4.81)",
			y: "2.34*sin(2*t+2.87)+0.19*sin(4*t+2.83)",
			at: func(t float64) complex128 {
				return complex(.59*math.Cos(3*t)+.27*math.Cos(3*t+4.81), 2.34*math.Sin(2*t+2.87)+.19*math.Sin(4*t+2.83))
			},
			k: func(t float64) float64 {
				x1, y1 := -1.77*math.Sin(3*t)-.81*math.Sin(3*t+4.81), 4.68*math.Cos(2*t+2.87)+.76*math.Cos(4*t+2.83)
				x2, y2 := -5.31*math.Cos(3*t)-2.43*math.Cos(3*t+4.81), -9.36*math.Sin(2*t+2.87)-3.04*math.Sin(4*t+2.83)
				return (x1*y2 - y1*x2) / math.Pow(math.Hypot(x1, y1), 3)
			}}
		q := turning(t, TurnsMagnitude, 0, of)
		q.Profile = DefaultProfiles()[0]
		q.Diameter, q.Climb.High, q.Design.Simplify = 120, high, true
		s := buildPlanar(t, q)
		truth := newTurnTruth(s, 0, func(k float64) float64 {
			return s.Levels.Rest + 1 + (high-1)*turnShare(TurnsMagnitude, k, s.ClimbReport.Turns.Full)
		}, of)
		whole(t, s, 2, .6, 20000, func(x complex128) (float64, bool) {
			z, clear := truth.at(x)
			return z, clear > edge
		})
	})
}

// Landings, a step's profile, filaments and a seat apply to the arms as to any
// climb, and the package's own settings build it again.
func TestChaseLandingsFilamentsAndSeat(t *testing.T) {
	q := chasing(t, regularStart(7, 0, 1, 0, 1), 1e-3, 0, 10)
	q.Design.Simplify = true
	q.Diameter = 200
	q.Climb.Levels, q.Climb.Riser, q.Climb.Chamfer = 5, RiserFoot, 2
	q.Colors = &StepColors{Floor: 1, Bands: []ColorBand{{From: 1, Filament: 2}, {From: 4, Filament: 3}}}
	q.Mount = issueSeat(panHead)
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	if _, ok := s.sourceRecord["chase"]; !ok {
		t.Error("the file does not say how the chase ended")
	}
	if len(s.ClimbReport.Landings) != 5 || len(s.Project) == 0 || s.Keyhole == nil {
		t.Errorf("%d landings, a %d byte project", len(s.ClimbReport.Landings), len(s.Project))
	}
	again, err := ParsePlanarSolidRequest(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if b := buildPlanar(t, again); !slices.Equal(b.Package, s.Package) {
		t.Error("the package's settings build another file")
	}
}

func TestChaseRefusals(t *testing.T) {
	ptr := func(v float64) *float64 { return &v }
	good := regularStart(3, 0, 1, 0, 1)
	for name, c := range map[string]struct {
		change func(q *PlanarSolidRequest)
		field  string
		says   string
	}{
		"no climb":      {func(q *PlanarSolidRequest) { q.Climb = nil }, "climb", "time"},
		"before":        {func(q *PlanarSolidRequest) { q.Climb.From = ptr(-1) }, "climb.from", "starts at t = 0"},
		"after":         {func(q *PlanarSolidRequest) { q.Climb.From = ptr(5) }, "climb.from", "over at t ="},
		"backward":      {func(q *PlanarSolidRequest) { q.Climb.From, q.Climb.To = ptr(1), ptr(.5) }, "climb.to", "after the start"},
		"infinite":      {func(q *PlanarSolidRequest) { q.Climb.To = ptr(math.Inf(1)) }, "climb.to", "finite"},
		"in order":      {func(q *PlanarSolidRequest) { q.Climb.Order = OrderUp }, "climb.order", ""},
		"turning":       {func(q *PlanarSolidRequest) { q.Climb.Turns = TurnsMagnitude }, "climb.turns", ""},
		"another curve": {func(q *PlanarSolidRequest) { q.Source.Studies[0] = raw(t, study("t", "t", 0, 1)) }, "source.studies.0.curve.format", "pursuit"},
		"other role":    {func(q *PlanarSolidRequest) { q.Roles = []string{RoleCurve} }, "roles", ""},
		"grooves":       {func(q *PlanarSolidRequest) { q.Design.Treatment = Recessed }, "design.treatment", ""},
		"nobody moves": {func(q *PlanarSolidRequest) {
			still := regularStart(3, 0, 1, 0, 0)
			*q = chasing(t, still, 1e-3, 0, 10)
		}, "source.studies.0.curve.pursuit.pursuers", "still"},
		"caught at once": {func(q *PlanarSolidRequest) { *q = chasing(t, good, 5, 0, 10) }, "source.studies.0.curve.pursuit.capture", "starts"},
	} {
		q := chasing(t, good, 1e-3, 0, 10)
		c.change(&q)
		t.Run(name, func(t *testing.T) { refused(t, q, c.field, c.says) })
	}
	// Times belong to a chase.
	q := climbCrossing(t, 0, climbLine("a", 0, 1, [2]float64{-20, 0}, [2]float64{20, 0}))
	q.Climb.From = ptr(0)
	refused(t, q, "climb.from", "pursuit")
}

// A tighter and a looser solver agree within what the report allows for them.
func TestChaseSolverIsRefined(t *testing.T) {
	p := regularStart(5, 0, 1, 0, 1)
	p[1].X += .4
	s := buildPlanar(t, chasing(t, p, 1e-3, 0, 10))
	r := s.ClimbReport.Chase
	if !(r.Solver >= 0) || r.Solver > 0.001 {
		t.Errorf("the two solutions are %g mm apart", r.Solver)
	}
	until := .98 * r.End
	exact := rk4(p, 0, until, 50, 4000)
	run, err := engine.RunChase(engine.Curve{Format: "pursuit", Pursuit: engine.Pursuit{Pursuers: p, Capture: 1e-3}, Max: 10})
	if err != nil {
		t.Fatal(err)
	}
	for k, row := range exact {
		for j, at := range run.At(until * float64(k) / 50) {
			if d := cmplx.Abs(complex(at.X, at.Y)-row[j]) * s.Scale; d > r.Solver+1e-4 {
				t.Errorf("moment %d, pursuer %d: %g mm off", k, j+1, d)
			}
		}
	}
}
