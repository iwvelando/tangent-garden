package physical

import (
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine"
)

// bent is a curve in closed form: its place and its signed curvature at each
// parameter, positive where it turns left.
type bent struct {
	x, y   string
	at     func(t float64) complex128
	k      func(t float64) float64
	lo, hi float64
}

func oval(a, b float64) bent {
	return bent{"a*cos(t)", "b*sin(t)", func(t float64) complex128 { return complex(a*math.Cos(t), b*math.Sin(t)) },
		func(t float64) float64 { return a * b / math.Pow(math.Hypot(a*math.Sin(t), b*math.Cos(t)), 3) }, 0, 2 * math.Pi}.with(a, b)
}

// with writes the numbers a and b into the formulas.
func (c bent) with(a, b float64) bent {
	r := strings.NewReplacer("a*", plainNumber(a)+"*", "b*", plainNumber(b)+"*")
	c.x, c.y = r.Replace(c.x), r.Replace(c.y)
	return c
}

var (
	// wave turns left, then right, with an inflection at 0.
	wave = bent{"t", "sin(t)", func(t float64) complex128 { return complex(t, math.Sin(t)) },
		func(t float64) float64 { return -math.Sin(t) / math.Pow(1+math.Cos(t)*math.Cos(t), 1.5) }, -math.Pi, math.Pi}
	// loops crosses itself at the origin, turning left on one side and right on
	// the other.
	loops = bent{"3*cos(t)", "1.2*sin(2*t)", func(t float64) complex128 { return complex(3*math.Cos(t), 1.2*math.Sin(2*t)) },
		func(t float64) float64 {
			x1, y1, x2, y2 := -3*math.Sin(t), 2.4*math.Cos(2*t), -3*math.Cos(t), -4.8*math.Sin(2*t)
			return (x1*y2 - y1*x2) / math.Pow(math.Hypot(x1, y1), 3)
		}, 0, 2 * math.Pi}
)

// turning asks for these curves rising with their curvature, from 1 mm to 9
// over a 1.6 mm floor.
func turning(t *testing.T, reading string, full float64, of ...bent) PlanarSolidRequest {
	t.Helper()
	var studies []engine.Request
	for _, c := range of {
		studies = append(studies, study(c.x, c.y, c.lo, c.hi))
	}
	kind := PlanarCurve
	if len(of) > 1 {
		kind = PlanarEngraving
	}
	q := planarRequest(t, kind, studies...)
	q.Roles = []string{RoleCurve}
	q.Design.Relief = 1
	q.Climb = &Climb{High: 9, Turns: reading, Full: full}
	return q
}

// said is a report without its trace.
func said(r *TurnReport) string {
	of := *r
	of.Trace = nil
	return fmt.Sprintf("%+v", of)
}

// turnTop is the height a curvature stands at, in millimeters above the bed.
func turnTop(reading string, k, full float64) float64 {
	if reading == TurnsSigned {
		return 1.6 + 1 + 8*(1+math.Max(-1, math.Min(1, k/full)))/2
	}
	return 1.6 + 1 + 8*math.Min(1, math.Abs(k)/full)
}

// turnTruth is the surface the closed forms give: at each point, the highest
// of the places on the curves that are nearest it in their own neighborhood and
// within a line's half width.
type turnTruth struct {
	s     *PlanarSolid
	of    []bent
	rim   float64
	top   func(k float64) float64
	pts   [][]complex128
	cells map[[2]int][][2]int
}

const turnSamples = 30000

func newTurnTruth(s *PlanarSolid, rim float64, top func(k float64) float64, of ...bent) *turnTruth {
	tr := &turnTruth{s: s, of: of, rim: rim, top: top, cells: map[[2]int][][2]int{}}
	for c, b := range of {
		var pts []complex128
		for i := range turnSamples + 1 {
			p := (b.at(b.lo+(b.hi-b.lo)*float64(i)/turnSamples) - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
			pts = append(pts, p)
			key := [2]int{int(math.Floor(real(p))), int(math.Floor(imag(p)))}
			tr.cells[key] = append(tr.cells[key], [2]int{c, i})
		}
		tr.pts = append(tr.pts, pts)
	}
	return tr
}

// at is the height at x and how far x lies from the nearest wall, or 0 where a
// turn is too tight for one nearest place.
func (tr *turnTruth) at(x complex128) (z, clear float64) {
	r := cmplx.Abs(x)
	clear = math.Abs(r - tr.s.Clip)
	if r > tr.s.Clip {
		return tr.rim, clear
	}
	z = 1.6
	for j := -2; j <= 2; j++ {
		for i := -2; i <= 2; i++ {
			for _, at := range tr.cells[[2]int{int(math.Floor(real(x))) + i, int(math.Floor(imag(x))) + j}] {
				b, pts, n := tr.of[at[0]], tr.pts[at[0]], at[1]
				d := cmplx.Abs(x - pts[n])
				before, after := n-1, n+1
				if pts[0] == pts[turnSamples] || cmplx.Abs(pts[0]-pts[turnSamples]) < 1e-9 {
					before, after = (n+turnSamples-1)%turnSamples, (n+1)%turnSamples
				}
				if before >= 0 && cmplx.Abs(x-pts[before]) < d || after <= turnSamples && cmplx.Abs(x-pts[after]) < d {
					continue
				}
				clear = math.Min(clear, math.Abs(d-1))
				if d > 1 {
					continue
				}
				k := b.k(b.lo + (b.hi-b.lo)*float64(n)/turnSamples)
				// Too tight for one nearest place, or drawn from past the disk.
				if math.Abs(k)/tr.s.Scale*d > 0.8 || cmplx.Abs(pts[n]) > tr.s.Clip {
					clear = 0
				}
				z = math.Max(z, tr.top(k))
			}
		}
	}
	return z, clear
}

// follows compares the package's own solid with the truth, away from walls.
func (tr *turnTruth) follows(t *testing.T, within float64) {
	t.Helper()
	m, _, err := Read3MF(tr.s.Package)
	if err != nil {
		t.Fatal(err)
	}
	const h, n = 0.4307, 226
	got := surface(m, h, n)
	probes, raised, worst := 0, 0, 0.0
	var where complex128
	for j := range n {
		for i := range n {
			x := complex((float64(i)-float64(n-1)/2)*h, (float64(j)-float64(n-1)/2)*h)
			if cmplx.Abs(x) > tr.s.Clip+1 {
				continue
			}
			want, clear := tr.at(x)
			if clear < 0.15 {
				continue
			}
			probes++
			if want > 1.6 && cmplx.Abs(x) < tr.s.Clip {
				raised++
			}
			if d := math.Abs(got[j*n+i] - want); d > worst {
				worst, where = d, x
			}
		}
	}
	if probes < 10000 || raised < 300 {
		t.Errorf("%d probes, %d of them on the curve", probes, raised)
	}
	if worst > within {
		want, _ := tr.at(where)
		t.Errorf("off by %.4f mm at %.2f, where the curve stands at %.4f", worst, where, want)
	}
}

// A circle of radius r has curvature 1/r wherever it is read, so it stands
// level, at that share of the full curvature asked for.
func TestTurnsCircleStandsAtOneOverItsRadius(t *testing.T) {
	for _, r := range []float64{0.25, 2, 40} {
		c := oval(r, r)
		s := buildPlanar(t, turning(t, TurnsMagnitude, 4/r, c))
		soundMesh(t, s.Solid)
		rep := s.ClimbReport.Turns
		if math.Abs(rep.Left*r-1) > 1e-6 || rep.Right != 0 || rep.Full != 4/r || rep.Automatic {
			t.Errorf("radius %g: %s", r, said(rep))
		}
		if math.Abs(s.Mesh.Max[2]-(1.6+1+2)) > 1e-5 || math.Abs(s.Top-s.Mesh.Max[2]) > 1e-9 {
			t.Errorf("radius %g stands %g mm high, reported as %g", r, s.Mesh.Max[2], s.Top)
		}
		// Nothing turns more sharply than the rest: full is its own curvature.
		s = buildPlanar(t, turning(t, TurnsMagnitude, 0, c))
		if rep := s.ClimbReport.Turns; !rep.Automatic || math.Abs(rep.Full*r-1) > 1e-6 || rep.Cut != 0 || math.Abs(s.Mesh.Max[2]-10.6) > 1e-5 {
			t.Errorf("radius %g alone: %s, %g mm", r, said(rep), s.Mesh.Max[2])
		}
	}
}

// The ellipse's ends turn at a/b², its sides at b/a², and nothing marks where
// its parameter starts. Its pace and its direction change nothing in magnitude.
func TestTurnsEllipse(t *testing.T) {
	const a, b = 3, 2
	paced := oval(a, b)
	paced.x, paced.y = "3*cos(t+0.6*sin(t))", "2*sin(t+0.6*sin(t))"
	back := oval(a, b)
	back.x, back.y = "3*cos(-t)", "2*sin(-t)"
	// Its ends meet on a slope, where a round end would show.
	turnedOn := oval(a, b)
	turnedOn.x, turnedOn.y = "3*cos(t+0.8)", "2*sin(t+0.8)"
	for name, c := range map[string]bent{"plain": oval(a, b), "paced": paced, "reversed": back, "started on a slope": turnedOn} {
		s := buildPlanar(t, turning(t, TurnsMagnitude, 0, c))
		soundMesh(t, s.Solid)
		rep := s.ClimbReport.Turns
		sharpest := math.Max(rep.Left, -rep.Right)
		if math.Abs(sharpest-3.0/4) > 1e-4 || math.Abs(rep.Full-3.0/4) > 1e-4 || rep.Neutral != 2.6 || len(rep.Places) != 0 {
			t.Errorf("%s: %s", name, said(rep))
		}
		if name == "reversed" && (rep.Left != 0 || rep.Right >= 0) {
			t.Errorf("reversed: turns left %g, right %g", rep.Left, rep.Right)
		}
		newTurnTruth(s, 2.6, func(k float64) float64 { return turnTop(TurnsMagnitude, k, 3.0/4) }, oval(a, b)).follows(t, 0.06)
	}
}

// Opposite turns stand above and below the neutral height, where the frame and
// the inflection do, and turning the parameter around exchanges them.
func TestTurnsSigned(t *testing.T) {
	back := wave
	back.x, back.y = "-t", "sin(-t)"
	const neutral = 1.6 + 5
	for i, c := range []bent{wave, back} {
		s := buildPlanar(t, turning(t, TurnsSigned, 0, c))
		soundMesh(t, s.Solid)
		rep := s.ClimbReport.Turns
		if math.Abs(rep.Full-1) > 1e-4 || math.Abs(rep.Left-1) > 1e-4 || math.Abs(rep.Right+1) > 1e-4 || math.Abs(rep.Neutral-neutral) > 1e-9 {
			t.Error(said(rep))
		}
		if f := s.ClimbReport.Roles[len(s.ClimbReport.Roles)-1]; f.Role != "frame" || f.From != rep.Neutral || f.To != rep.Neutral {
			t.Errorf("the frame stands at %+v", f)
		}
		sign := 1 - 2*float64(i)
		newTurnTruth(s, neutral, func(k float64) float64 { return turnTop(TurnsSigned, sign*k, 1) }, wave).follows(t, 0.06)
		// Residual material: no raised top is under the low rise.
		for k := 2; k < len(s.Solid.V); k += 3 {
			if z := s.Solid.V[k]; z > 1.6+1e-9 && z < 2.6-1e-9 {
				t.Fatalf("a raised top at %g mm", z)
			}
		}
	}
}

// knot is a Lissajous curve, whose crossings join places that turn unalike.
var knot = bent{"sin(3*t+0.2)", "sin(2*t)", func(t float64) complex128 { return complex(math.Sin(3*t+0.2), math.Sin(2*t)) },
	func(t float64) float64 {
		x1, y1, x2, y2 := 3*math.Cos(3*t+0.2), 2*math.Cos(2*t), -9*math.Sin(3*t+0.2), -4*math.Sin(2*t)
		return (x1*y2 - y1*x2) / math.Pow(math.Hypot(x1, y1), 3)
	}, 0, 2 * math.Pi}

// Where the curve crosses itself the higher stretch stands over its whole
// width, the left turn over the right one, and both keep their own heights
// beside it.
func TestTurnsSelfCrossing(t *testing.T) {
	for _, reading := range []string{TurnsMagnitude, TurnsSigned} {
		q := turning(t, reading, 1, loops)
		s := buildPlanar(t, q)
		soundMesh(t, s.Solid)
		rim := 2.6
		if reading == TurnsSigned {
			rim = 6.6
		}
		newTurnTruth(s, rim, func(k float64) float64 { return turnTop(reading, k, 1) }, loops).follows(t, 0.06)
		q = turning(t, reading, 6, knot)
		q.Tolerance = 0.01 // it climbs several millimeters in one
		s = buildPlanar(t, q)
		soundMesh(t, s.Solid)
		newTurnTruth(s, rim, func(k float64) float64 { return turnTop(reading, k, 6) }, knot).follows(t, 0.12)
		// Some of the curve lies under a higher stretch, and says so.
		under := 0
		for r, i := s.ClimbReport.Turns.Trace, 0; i < len(r); i += TurnValues {
			if r[i+3] > r[i+2]+0.1 {
				under++
			}
		}
		if under < 8 {
			t.Errorf("%s: %d readings under a higher stretch", reading, under)
		}
	}
}

// Moving, turning and enlarging the study moves the relief with it, and a crop
// changes no height.
func TestTurnsKeepTheirHeights(t *testing.T) {
	q := turning(t, TurnsSigned, 0, loops)
	whole := buildPlanar(t, q).ClimbReport.Turns
	far := loops
	far.x, far.y = "5000+100*(0.8*3*cos(t)-0.6*1.2*sin(2*t))", "-300+100*(0.6*3*cos(t)+0.8*1.2*sin(2*t))"
	if moved := buildPlanar(t, turning(t, TurnsSigned, 0, far)).ClimbReport.Turns; math.Abs(moved.Full*100/whole.Full-1) > 1e-3 || math.Abs(moved.Left*100/whole.Left-1) > 1e-3 {
		t.Errorf("moved: %s, before %s", said(moved), said(whole))
	}
	q.Disk = &PlanarDisk{X: 2, Y: 0.3, Radius: 1.4}
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	if s.ClimbReport.Turns.Full != whole.Full {
		t.Errorf("full curvature %g in a part, %g in the whole", s.ClimbReport.Turns.Full, whole.Full)
	}
	newTurnTruth(s, 6.6, func(k float64) float64 { return turnTop(TurnsSigned, k, whole.Full) }, loops).follows(t, 0.06)
	// Cut where it climbs evenly, in stretches a few millimeters long.
	q = turning(t, TurnsMagnitude, 0, oval(3, 2))
	q.Disk = &PlanarDisk{X: 3, Y: 0, Radius: 1.5}
	s = buildPlanar(t, q)
	soundMesh(t, s.Solid)
	newTurnTruth(s, 2.6, func(k float64) float64 { return turnTop(TurnsMagnitude, k, 0.75) }, oval(3, 2)).follows(t, 0.06)
}

// A cusp, a corner and a jump have no curvature of their own, and are never
// read as straight: each is a place the report names, and the sides keep the
// heights they have.
func TestTurnsPlacesWithoutCurvature(t *testing.T) {
	build := func(x, y string, lo, hi, full float64) *PlanarSolid {
		t.Helper()
		s := buildPlanar(t, turning(t, TurnsSigned, full, bent{x: x, y: y, lo: lo, hi: hi}))
		soundMesh(t, s.Solid)
		return s
	}
	only := func(name string, s *PlanarSolid, kind string, at complex128) {
		t.Helper()
		p := s.ClimbReport.Turns.Places
		want := (at - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
		if len(p) != 1 || p[0].Kind != kind || p[0].Open || cmplx.Abs(complex(p[0].At[0], p[0].At[1])-want) > 0.3 {
			t.Errorf("%s: %+v, want one %s at %.2f", name, p, kind, want)
		}
		if c := planarCheck(t, s, "turn-places"); c.Status != StatusWarn || c.Value != 1 || !strings.Contains(c.Detail, kind) {
			t.Errorf("%s: %+v", name, c)
		}
	}
	// A cusp's curvature grows without bound on both sides, turning left.
	cusp := build("t^2", "t^3", -1, 1, 2)
	only("cusp", cusp, PlaceCusp, 0)
	if cusp.ClimbReport.Turns.Cut <= 0 || math.Abs(cusp.Mesh.Max[2]-10.6) > 1e-9 {
		t.Errorf("a cusp: %s, %g mm", said(cusp.ClimbReport.Turns), cusp.Mesh.Max[2])
	}
	// A corner between straight sides has no turn to show, but is no zero.
	only("corner", build("t", "abs(t)+0.05*t^2", -1, 1, 1), PlaceCorner, 0)
	// Between samples too.
	only("corner between samples", build("t", "abs(t-0.12345)+0.05*t^2", -1, 1, 1), PlaceCorner, complex(0.12345, 0.05*0.12345*0.12345))
	// Curvature jumps from −2 to 2 while the curve runs straight on.
	jump := build("t", "t*abs(t)", -1, 1, 4)
	only("jump", jump, PlaceJump, 0)
	x := func(u float64) float64 {
		const h, n = 0.1, 1001
		p := (complex(u, u*math.Abs(u)) - complex(jump.Disk.X, jump.Disk.Y)) * complex(jump.Scale, 0)
		return surface(jump.Solid, h, n)[int(math.Round(imag(p)/h))*n+500*n+int(math.Round(real(p)/h))+500]
	}
	if a, b := x(-0.02), x(0.02); math.Abs(a-4.6) > 0.05 || math.Abs(b-8.6) > 0.05 {
		t.Errorf("beside the jump the line stands at %g and %g mm", a, b)
	}
	// An inflection is a true zero, not a place without curvature.
	if p := build("t", "t^3", -1, 1, 0).ClimbReport.Turns.Places; len(p) != 0 {
		t.Errorf("an inflection: %+v", p)
	}
	// Where a stretch's readings never settle, as under a hiss finer than any
	// spacing, no height is made up: it stays open to the floor.
	hiss := buildPlanar(t, turning(t, TurnsSigned, 2, bent{x: "t", y: "t^2/2+1e-7*(0.04-t^2+abs(0.04-t^2))*sin(1e9*t)", lo: -1, hi: 1}))
	open := 0
	for _, p := range hiss.ClimbReport.Turns.Places {
		if p.Kind != PlaceUnresolved || p.Open != (math.Abs(p.T) < 0.02) {
			t.Errorf("a hiss: %+v", p)
		}
		if p.Open {
			open++
		}
	}
	if k := planarCheck(t, hiss, "turn-places"); open != 1 || !strings.Contains(k.Detail, "1 left open") {
		t.Errorf("%d places open: %+v", open, k)
	}
	const h, n = 0.1, 1001
	up := surface(hiss.Solid, h, n)
	stand := func(u float64) float64 {
		p := (complex(u, u*u/2) - complex(hiss.Disk.X, hiss.Disk.Y)) * complex(hiss.Scale, 0)
		return up[(int(math.Round(imag(p)/h))+500)*n+int(math.Round(real(p)/h))+500]
	}
	if a, b := stand(0), stand(0.6); a != 1.6 || b < 6.6 {
		t.Errorf("under the hiss %g mm, beside it %g", a, b)
	}
	// The curve's own gap stays a gap.
	gap := build("t", "sqrt(t^2-0.25)", -1, 1, 0)
	if gap.Source.Pieces != 2 || gap.Source.Paths != 2 {
		t.Errorf("%+v", gap.Source)
	}
}

// Nothing rises where nothing turns, and a request the reading does not suit
// names its field.
func TestTurnsRefusals(t *testing.T) {
	line := bent{x: "t", y: "2*t+1", lo: 0, hi: 1}
	refused(t, turning(t, TurnsMagnitude, 0, line), "climb", "straight")
	refused(t, turning(t, TurnsSigned, 1, line), "climb", "straight")
	refused(t, turning(t, "sideways", 0, wave), "climb.turns")
	for _, full := range []float64{-1, math.Inf(1), math.NaN()} {
		refused(t, turning(t, TurnsSigned, full, wave), "climb.full")
	}
	q := turning(t, "", 1, wave)
	refused(t, q, "climb.full")
	q = turning(t, TurnsSigned, 0, wave)
	q.Roles = nil
	refused(t, q, "roles", "curve")
	q = turning(t, TurnsSigned, 0, wave, loops)
	q.Climb.Order, q.Source.Values = OrderUp, []float64{0, 1}
	refused(t, q, "climb.turns")
	q = turning(t, TurnsSigned, 0, wave)
	q.Design.Treatment = Recessed
	refused(t, q, "design.treatment")
}

// An engraving's members share one full curvature, and members that draw one
// curve are drawn once.
func TestTurnsEngraving(t *testing.T) {
	s := buildPlanar(t, turning(t, TurnsMagnitude, 0, oval(1, 1), oval(4, 4)))
	soundMesh(t, s.Solid)
	if r := s.ClimbReport.Turns; math.Abs(r.Full-1) > 1e-6 {
		t.Error(said(r))
	}
	newTurnTruth(s, 2.6, func(k float64) float64 { return turnTop(TurnsMagnitude, k, 1) }, oval(1, 1), oval(4, 4)).follows(t, 1e-4)
	one := buildPlanar(t, turning(t, TurnsSigned, 0, loops))
	twice := buildPlanar(t, turning(t, TurnsSigned, 0, loops, loops))
	if a, b := one.ClimbReport.Turns, twice.ClimbReport.Turns; !slices.Equal(one.Solid.V, twice.Solid.V) || b.Full != a.Full || len(b.Members) != 1 || b.Length != a.Length {
		t.Error("the same curve twice is another relief")
	}
}

// Landings cut the same climb, the frame at the neutral one, and a seat in the
// back keeps its skin under the deepest turn.
func TestTurnsLandingsAndSeat(t *testing.T) {
	q := turning(t, TurnsSigned, 0, wave)
	q.Climb.Levels = 5
	q.Colors = &StepColors{Bands: []ColorBand{{1, 2}, {3, 3}, {4, 4}}, Floor: 1}
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	r := s.ClimbReport
	if len(r.Landings) != 5 || r.Turns.Neutral != r.Landings[2].Top {
		t.Fatalf("%+v, neutral %g", r.Landings, r.Turns.Neutral)
	}
	top := func(k float64) float64 {
		return r.Landings[int(math.Floor(4*(1+math.Max(-1, math.Min(1, k/r.Turns.Full)))/2+0.5))].Top
	}
	m := s.Solid
	const h, n = 0.4307, 226
	got := surface(m, h, n)
	tr := newTurnTruth(s, r.Turns.Neutral, top, wave)
	off, probes := 0, 0
	for k, z := range got {
		x := complex((float64(k%n)-float64(n-1)/2)*h, (float64(k/n)-float64(n-1)/2)*h)
		if want, clear := tr.at(x); cmplx.Abs(x) < s.Clip+1 && clear > 0.15 {
			probes++
			if math.Abs(z-want) > 1e-6 {
				off++
			}
		}
	}
	// Along the steps' own edges a probe can fall on either side.
	if probes < 10000 || off > 20 {
		t.Errorf("%d of %d probes off their landing", off, probes)
	}
	// The frame stands through three landings, so it prints with its layers.
	if s.Colors.Within != 0 || s.Colors.FrameTo != 3 || s.Colors.Changes != 3 {
		t.Errorf("%+v", s.Colors)
	}
	q = turning(t, TurnsSigned, 0, wave)
	q.Diameter, q.Grid = 200, 0.5
	flat := buildPlanar(t, q)
	q.Mount = issueSeat(panHead)
	seated := buildPlanar(t, q)
	if !seated.Mesh.Valid() || planarCheck(t, seated, "mount-skin").Status != StatusPass {
		t.Errorf("%+v", planarCheck(t, seated, "mount-skin"))
	}
	if grown := seated.Keyhole.Backing.Growth; math.Abs(seated.ClimbReport.Turns.Neutral-flat.ClimbReport.Turns.Neutral-grown) > 1e-9 {
		t.Errorf("the neutral height rose from %g to %g over %g mm more floor", flat.ClimbReport.Turns.Neutral, seated.ClimbReport.Turns.Neutral, grown)
	}
}

// Turns tighter than the line is wide, ripples that hide between the samples
// and a curve that runs to infinity still make one sound solid at every
// height, and the full curvature is read between the samples too.
func TestTurnsTightTurns(t *testing.T) {
	for name, c := range map[string]struct {
		bent
		samples int
		full    float64
	}{
		"star":      {bent{x: "3*cos(t)+0.98*cos(3*t)", y: "3*sin(t)-0.98*sin(3*t)", lo: 0, hi: 4 * math.Pi}, 1000, 0},
		"ripples":   {bent{x: "(1+0.05*cos(40*t))*cos(t)", y: "(1+0.05*cos(40*t))*sin(t)", lo: 0, hi: 2 * math.Pi}, 81, 0},
		"hyperbola": {bent{x: "1/cos(t)", y: "tan(t)", lo: -math.Pi, hi: math.Pi}, 1000, 0},
		"petals":    {bent{x: "cos(t)+0.9*cos(9*t)", y: "sin(t)+0.9*sin(9*t)", lo: 0, hi: 2 * math.Pi}, 800, 2},
	} {
		for _, reading := range []string{TurnsMagnitude, TurnsSigned} {
			q := turning(t, reading, c.full, c.bent)
			st := study(c.x, c.y, c.lo, c.hi)
			st.Samples = c.samples
			q.Source.Studies[0] = raw(t, st)
			q.Design.Simplify = true
			s := buildPlanar(t, q)
			soundMesh(t, s.Solid)
			validated(t, s)
			// A ripple's crest and trough, r = 1 ± 0.05 with r″ = ∓80.
			crest, trough := (1.05+80)/(1.05*1.05), (0.95-80)/(0.95*0.95)
			// Its turning over its length, summed finely.
			turned, length := 0.0, 0.0
			const n = 200000
			at := func(i int) complex128 {
				u := 2 * math.Pi * float64(i) / n
				return cmplx.Rect(1+0.05*math.Cos(40*u), u)
			}
			for i := range n {
				a, b := at(i+1)-at(i), at(i+2)-at(i+1)
				turned, length = turned+math.Abs(cmplx.Phase(b/a)), length+cmplx.Abs(a)
			}
			if r := s.ClimbReport.Turns; name == "ripples" && (math.Abs(r.Even*length/turned-1) > 0.01 || math.Abs(r.Left/crest-1) > 1e-4 || math.Abs(r.Right/trough-1) > 1e-4 || math.Abs(r.Full/r.Even-turnEven) > 1e-9) {
				t.Errorf("%s: %s, want turns of %g and %g, and %g even", name, said(r), crest, trough, turned/length)
			}
		}
	}
}

// At 300 mm the loops upon loops turn so tightly that a stretch's two level
// lines cross within a line's width, where a border between two stretches can
// change its higher side without their heights ever meeting.
func TestTurnsCrossedLevelLines(t *testing.T) {
	names, studies := turnPresets(t)
	q := turning(t, TurnsSigned, 0, wave)
	q.Source.Studies[0] = raw(t, studies[slices.Index(names, "Loops upon loops")])
	q.Diameter, q.Design.Relief, q.Climb.High, q.Design.Simplify = 300, 1.2, 9.2, true
	soundMesh(t, buildPlanar(t, q).Solid)
}

// A straight stretch stands exactly at the neutral height, with the frame. An
// even count of landings leaves that height between two of them, where a
// rounding of its curvature once chose the landing.
func TestTurnsStraightStandsWithTheFrame(t *testing.T) {
	for _, c := range []bent{
		{x: "0.8*t-0.6*(t-abs(t))^2", y: "0.6*t+0.8*(t-abs(t))^2", lo: -1, hi: 1},
		{x: "0.3+0.7*t", y: "0.1+0.31*t+0.2*(t-0.1-abs(t-0.1))^3", lo: -1, hi: 1},
	} {
		for _, levels := range []int{0, 6} {
			q := turning(t, TurnsSigned, 0, c)
			q.Climb.Levels = levels
			s := buildPlanar(t, q)
			r := s.ClimbReport.Turns
			straight, off := 0, 0
			for i := 0; i < len(r.Trace); i += TurnValues {
				p := r.Trace[i : i+TurnValues]
				if !(p[5] > 0.15) || math.Hypot(p[0], p[1]) > s.Clip-1 {
					continue
				}
				straight++
				if math.Abs(p[2]-r.Neutral) > 1e-9 || math.Abs(p[3]-r.Neutral) > 1e-9 {
					off++
				}
			}
			if straight < 30 || off > 0 {
				t.Errorf("%s, %d landings: %d of %d straight readings off the neutral %g mm", c.y, levels, off, straight, r.Neutral)
			}
		}
	}
}

// evenOf is the full curvature an automatic one takes for a study, and the even
// one, before any plaque.
func evenOf(t *testing.T, x, y string, lo, hi float64, samples int) (full, even float64) {
	t.Helper()
	st := study(x, y, lo, hi)
	st.Samples = samples
	b, err := bendings([]engine.Request{st}, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	return evenTurning(b, PlanarDisk{Radius: 10})
}

// The even curvature is the turning of the curve between its corners, wherever
// a corner falls among the samples: one that lies between two of them once
// added its whole angle, and doubled the full curvature.
func TestTurnsEvenLeavesCornersOut(t *testing.T) {
	for _, corner := range []float64{0, 0.05, 0.12345, 0.3} {
		// A straight side with a bump in it, and another past the corner.
		turned, length := 0.0, 0.0
		const n = 200000
		for i := range n {
			u := -1 + 2*(float64(i)+0.5)/n
			g, v := 0.05*math.Exp(-200*(u+0.6)*(u+0.6)), u+0.6
			y1, y2 := math.Copysign(0.84, u-corner)-400*v*g, (160000*v*v-400)*g
			turned += math.Abs(y2) / (1 + y1*y1) * 2 / n
			length += math.Hypot(1, y1) * 2 / n
		}
		want := turned / length
		full, even := evenOf(t, "t", fmt.Sprintf("0.84*abs(t-%g)+0.05*exp(-200*(t+0.6)^2)", corner), -1, 1, 1000)
		if math.Abs(even/want-1) > 0.01 || math.Abs(full/(turnEven*want)-1) > 0.01 {
			t.Errorf("a corner at %g: even %g, full %g, want %g and %g", corner, even, full, want, turnEven*want)
		}
	}
	// A turn too tight for the samples is no corner.
	for _, tight := range []string{"1e-6", "1e-9", "1e-10"} {
		for _, at := range []string{"0.1", "0.1234567", "-0.333"} {
			full, even := evenOf(t, "t", "sqrt((t-("+at+"))^2+"+tight+")", -1, 1, 64)
			if want := math.Pi / 2 / (2 * math.Sqrt2); math.Abs(even/want-1) > 0.02 || math.Abs(full/(turnEven*want)-1) > 0.02 {
				t.Errorf("a turn at %s within %s: even %g, full %g, want %g even", at, tight, even, full, want)
			}
		}
	}
}

// Where a curve nearly stops, its readings are rounding and the stencil's own
// error: none of them is its sharpest turn. Here t^3 slows y = x^2, which turns
// by 2 at most.
func TestTurnsSharpestIsSure(t *testing.T) {
	for _, samples := range []int{64, 1000, 5000} {
		if full, _ := evenOf(t, "t^3", "t^6", -1, 1, samples); math.Abs(full/2-1) > 0.01 {
			t.Errorf("%d samples: full curvature %g, want 2", samples, full)
		}
	}
	// Nearly straight throughout, a curve has no reading that sure, and still
	// turns.
	if full, _ := evenOf(t, "t", "1e-9*sin(20*t)", -1, 1, 801); math.Abs(full/4e-7-1) > 0.01 {
		t.Errorf("nearly straight: full curvature %g, want 4e-7", full)
	}
}

// Many crossing curves take more border points than other reliefs, and the app
// builds them: these passed the default ceiling.
func TestTurnsCrowdedEngraving(t *testing.T) {
	q := turning(t, TurnsSigned, 0, wave)
	q.Source = PlanarSource{Kind: PlanarEngraving}
	for k := range 32 {
		q.Source.Studies = append(q.Source.Studies, raw(t, study(fmt.Sprintf("sin(3*t+%g)", 0.2+float64(k)*math.Pi/40), "sin(2*t)", 0, 2*math.Pi)))
	}
	q.Diameter, q.Design.Simplify = 240, true
	s, err := BuildPlanarSolid(q, PlanarLimits(q))
	if err != nil {
		t.Fatal(err)
	}
	if soundMesh(t, s.Solid); !s.Validated {
		validated(t, s)
	}
}

// Two stretches meet along the line that halves their angle, which stands at
// their joint's height on both sides of the curve, and neither lifts the other.
func TestTurnsJointsHalveTheAngle(t *testing.T) {
	for _, angle := range []float64{0.3, -1, 1.4} {
		a := climbStroke{a: -20, b: 0, s0: 0, s1: 0.5, chain: true, m0: 1, m1: 1, ends: [2]bool{true, true}}
		d := cmplx.Rect(1, angle)
		b := climbStroke{a: 0, b: 20 * d, s0: 0.5, s1: 1, chain: true, m0: d, m1: d, ends: [2]bool{true, true}}
		joint(&a, &b)
		c := newClimbField([]climbStroke{a, b}, 1, 28, 30, 1, true, 30, 1.6, 1, 9, 0, nil)
		for _, r := range []float64{-0.9, -0.3, 0.3, 0.9} {
			if _, z := c.winner(cmplx.Rect(r, angle/2+math.Pi/2)); math.Abs(z-6.6) > 1e-6 {
				t.Errorf("turning %g, the joint stands at %g mm %g to its left", angle, z, r)
			}
		}
		// A millimeter back the first stretch is still short of the joint.
		if _, z := c.winner(-1); math.Abs(z-(6.6-8*0.5/20)) > 1e-6 {
			t.Errorf("turning %g, %g mm behind the joint", angle, z)
		}
	}
}

// A smooth relief's curve keeps its width too (#949): where a side of the grid
// passes one stretch, a sliver of the next and then the floor, the outline is
// the curve's own edge, not where the first stretch ends, which left notches
// down the whole wall. Every corner of the outline is held to the closed form.
func TestTurnsLeaveNoNotchInTheOutline(t *testing.T) {
	flat := oval(2, 0.5)
	for name, of := range map[string]bent{"a wave": wave, "an oval": flat, "loops": loops, "a knot": knot} {
		for _, kind := range []string{TurnsMagnitude, TurnsSigned, "removed"} {
			t.Run(name+" "+kind, func(t *testing.T) {
				t.Parallel()
				q := turning(t, TurnsSigned, 0, of)
				if kind == "removed" {
					// Removal fills no corner where the curve crosses itself.
					q.Design.Simplify = true
				} else {
					q.Climb.Turns = kind
				}
				s := buildPlanar(t, q)
				validated(t, s)
				tr := newTurnTruth(s, 0, nil, of)
				seen := map[complex128]bool{}
				corners, worst, where := 0, 0.0, complex128(0)
				for i := 0; i < len(s.Solid.V); i += 3 {
					x := complex(s.Solid.V[i], s.Solid.V[i+1])
					if s.Solid.V[i+2] != s.Levels.Rest || seen[x] || cmplx.Abs(x) > s.Clip-0.3 {
						continue
					}
					seen[x] = true
					// The passes of the curve near it: where it crosses itself the
					// two edges meet in a corner of their own.
					d, passes, last := 9.0, 0, -turnSamples
					for k, p := range tr.pts[0] {
						e := cmplx.Abs(x - p)
						if d = math.Min(d, e); e < 1.05 {
							if k-last > 100 {
								passes++
							}
							last = k
						}
					}
					if passes > 1 {
						continue
					}
					corners++
					if e := math.Abs(d - 1); e > worst {
						worst, where = e, x
					}
				}
				if corners < 200 || worst > 0.025 {
					t.Errorf("of %d corners the worst lies %.4f mm off the curve's edge, at %.5g", corners, worst, where)
				}
			})
		}
	}
}

// Removal fills an opening too small to print, and nothing else: here a thin oval's
// inside, 0.6 mm across, which stands as high as the curve's lowest place beside it.
func TestTurnsFillOnlyClosedOpenings(t *testing.T) {
	q := turning(t, TurnsMagnitude, 0, oval(1, 0.0275))
	if c := planarCheck(t, buildPlanar(t, q), "cells"); c.Status != StatusFail {
		t.Errorf("open, %+v", c)
	}
	q.Design.Simplify = true
	s := buildPlanar(t, q)
	validated(t, s)
	if a := s.Simplified.FilledArea; a < 20 || a > 60 {
		t.Errorf("%g mm² filled", a)
	}
	if z := heightOver(s.Solid, 0); math.Abs(z-2.6) > .05 {
		t.Errorf("the inside stands %g mm high", z)
	}
	if c := planarCheck(t, s, "simplified"); !strings.Contains(c.Detail, "closed openings") {
		t.Errorf("%+v", c)
	}
	// One 1.4 mm across is large enough, and all of it stays, its narrow ends too.
	q = turning(t, TurnsMagnitude, 0, oval(1, 0.036))
	q.Design.Simplify = true
	s = buildPlanar(t, q)
	validated(t, s)
	if z := heightOver(s.Solid, 0); s.Simplified.FilledArea > 0 || math.Abs(z-1.6) > 1e-6 {
		t.Errorf("%g mm² of the larger opening filled, its middle at %g mm", s.Simplified.FilledArea, z)
	}
}

// Two closed curves that start at one place are linked there, the end of the first to
// the second. Following the first past its end goes round the second for good, and
// asking whose a wall is must still come to an end where all of that one is near: an
// endless walk fails here by the test run's time limit.
func TestTurnsSharedStartsEnd(t *testing.T) {
	ring := func(middle, from complex128, n int) (out []climbStroke) {
		at := func(k int) complex128 { return middle + from*cmplx.Rect(1, 2*math.Pi*float64(k%n)/float64(n)) }
		for k := range n {
			a, b := at(k), at(k+1)
			d := (b - a) / complex(cmplx.Abs(b-a), 0)
			out = append(out, climbStroke{a: a, b: b, s0: 1, s1: 1, chain: true, m0: d, m1: d})
		}
		return out
	}
	c := newClimbField(append(ring(2, 18, 200), ring(complex(20, -0.4), complex(0, 0.4), 12)...), 1, 45, 50, 1, true, 50, 1.6, 1, 9, 0, nil)
	e := &stepEnds{c: c, h: 0.2}
	both := 0
	for k := range 1600 {
		if e.shared(complex(19+float64(k%40)/20, -2+float64(k/40)/20)) {
			both++
		}
	}
	if both == 0 {
		t.Error("no wall is shared where the two curves lie on each other")
	}
}

// A jog beside a corner another wall comes to goes onto the straight way in its order, or
// stays: put past the far end, it would fold the wall over itself. The corner here cannot
// move, for a short border in its way.
func TestIronNeverFoldsAWall(t *testing.T) {
	c := &climbField{planes: []plane{{}, {z0: 3}, {z0: 6}}, cells: []int32{-1, -1, -1}, clip: 100}
	for _, corner := range []bool{false, true} {
		e := &stepEnds{c: c, h: 0.2, near: map[[2]int][]int32{},
			pts:  []complex128{0, .3 + .05i, .31 + .029i, .335 + .03i, 2 - .5i, .3 + 2i, .29 + .035i, .3015 + .036i},
			segs: []climbSeg{{0, 1, 1, 2}, {1, 2, 0, 2}, {2, 3, 0, 2}, {3, 4, 0, 2}}}
		if corner {
			e.segs = append(e.segs, climbSeg{1, 5, 1, 0}, climbSeg{6, 7, 1, 2})
		}
		e.at = make([][]int32, len(e.pts))
		for i, s := range e.segs {
			e.at[s.a], e.at[s.b] = append(e.at[s.a], int32(i)), append(e.at[s.b], int32(i))
			e.list(int32(i))
		}
		was := e.pts[2]
		e.iron()
		for k := 1; k < 4; k++ {
			if turn := turnAt(e.pts[k-1], e.pts[k], e.pts[k+1]); math.Abs(turn) > 2 {
				t.Errorf("corner %t: the wall turns back by %.2f at %.4f", corner, turn, e.pts[k])
			}
		}
		// Without the corner the jog is ironed out.
		if moved := e.pts[2] != was; moved == corner {
			t.Errorf("corner %t: the jog moved: %t", corner, moved)
		}
	}
}

// Where the curve runs close to itself its walls have no narrow stripe or tooth from
// top to bottom.
func TestTurnsWallsHaveNoStripes(t *testing.T) {
	for name, c := range map[string]struct {
		of             bent
		reading        string
		diameter, high float64
		levels         int
	}{
		"a knot":          {knot, TurnsSigned, 100, 9.2, 0},
		"in landings":     {bent{x: "1.4*cos(t)+0.7*cos(3*t+1)", y: "2*sin(2*t+0.6)", hi: 2 * math.Pi}, TurnsSigned, 100, 15, 6},
		"a crossed curve": {bent{x: "sin(3*t+pi/2)", y: "sin(2*t)", hi: 2 * math.Pi}, TurnsSigned, 100, 9.2, 0},
		// It runs beside itself, a little farther out and lower, past several joints.
		"a long approach": {bent{x: "2.511*cos(t)+cos(3*t+2.38)", y: "2.327*sin(4*t+0.552)+0.068*sin(t)", hi: 2 * math.Pi}, TurnsMagnitude, 160, 10.27, 0},
		"a fold":          {bent{x: "2.26*cos(2*t)+0.924*cos(2*t+1.24)", y: "1.534*sin(t+1.656)+0.119*sin(2*t)", hi: 2 * math.Pi}, TurnsSigned, 80, 19.23, 0},
	} {
		t.Run(name, func(t *testing.T) {
			q := turning(t, c.reading, 0, c.of)
			q.Diameter, q.Climb.High, q.Climb.Levels, q.Design.Simplify = c.diameter, c.high, c.levels, true
			s := buildPlanar(t, q)
			soundMesh(t, s.Solid)
			stripes, teeth, faces := roughWalls(s, 3, 10)
			for _, f := range stripes {
				t.Error("a stripe", f)
			}
			for _, f := range teeth {
				t.Error("a tooth", f)
			}
			if faces < 300 {
				t.Errorf("only %d wall faces", faces)
			}
		})
	}
}

// A thin line about a bend tighter than its half width: the edge its joints go
// out to turns a corner there, and a joint put past its neighbor on the outline
// folded the outline over itself, which left a triangle of no area.
func TestTurnsJointsNeverFoldTheOutline(t *testing.T) {
	for _, c := range []struct {
		x, y           string
		diameter, line float64
		high           float64
	}{
		{"1.1386*cos(t)+0.2302*cos(3*t)", "1.9791*sin(4*t+2.1474)-0.2302*sin(3*t)", 50, 0.84, 9},
		{"1.1386*cos(t)+0.2302*cos(3*t)", "1.9791*sin(4*t+2.1474)-0.2302*sin(3*t)", 50, 0.9, 9},
		{"2.8349*cos(t)+0.3006*cos(3*t)", "2.4117*sin(4*t+1.5661)-0.3006*sin(3*t)", 60, 1, 30},
	} {
		q := turning(t, TurnsSigned, 0, bent{x: c.x, y: c.y, hi: 2 * math.Pi})
		q.Diameter, q.Design.Line, q.Climb.High = c.diameter, c.line, c.high
		q.Profile.Wall, q.Profile.Strut = 0.84, 0.84
		soundMesh(t, buildPlanar(t, q).Solid)
	}
}

// Where two stretches meet on a straight part of the line's edge, the joint lies on that
// edge, 0.002 mm from the crossing beside it here, and the floor's outline runs straight
// on for 2 mm (#972). The floor beside it still has no triangle without area.
func TestTurnsJointOnAStraightEdge(t *testing.T) {
	q := turning(t, TurnsMagnitude, 0, bent{x: "2.443*cos(t) + 0.89*cos(4*t + 1.512)", y: "0.511*sin(3*t + 2.807) + 0.156*sin(3*t + 4.948)", lo: 0, hi: 2 * math.Pi})
	q.Diameter, q.Design.Line, q.Climb.High = 102.36536731947999, 2.7267991464202423, 24.622474172505395
	s := buildPlanar(t, q)
	if !s.Mesh.Valid() {
		t.Errorf("%+v", s.Mesh)
	}
	// Its joints still reach the line's own edge.
	on := false
	for i := 0; i < len(s.Solid.V); i += 3 {
		on = on || cmplx.Abs(complex(s.Solid.V[i], s.Solid.V[i+1])-complex(-37.99393485694877, -5.7991833336789425)) < 1e-6
	}
	if !on {
		t.Error("the joint has left the line's edge")
	}
}

// A joint stays off the line's edge where another border runs along it already (#972):
// here it would stand on that border, and the outline fold back through it.
func TestTurnsJointKeepsOffAnotherBorder(t *testing.T) {
	q := turning(t, TurnsMagnitude, 0, bent{x: "2.119*cos(t) + 0.737*cos(4*t + 0.029)", y: "1.968*sin(1*t + 6.160) + 0.316*sin(4*t + 3.460)", lo: 0, hi: 2 * math.Pi})
	q.Diameter, q.Design.Line, q.Climb.High = 167.60483715017543, 2.2023518922408365, 11.266334157047881
	if s := buildPlanar(t, q); !s.Mesh.Valid() {
		t.Errorf("%+v", s.Mesh)
	}
}
