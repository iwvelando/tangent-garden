package physical

import (
	"bytes"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"
)

// steps are the borders between the level tops of a square-stepped solid,
// read back from its mesh alone: the sides two horizontal upward triangles
// share in the plan at different heights, both above the floor.
type step struct {
	a, b    complex128
	lo, hi  float64
	onFrame bool
}

func stepsOf(m *Mesh, floor, clip float64) []step {
	type side struct{ a, b complex128 }
	seen := map[side][]float64{}
	for i := 0; i < len(m.T); i += 3 {
		p := [3]vec3{m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])}
		if p[0][2] != p[1][2] || p[1][2] != p[2][2] || p[0][2] <= floor+1e-9 {
			continue
		}
		var x [3]complex128
		for k := range 3 {
			x[k] = complex(p[k][0], p[k][1])
		}
		if cross(x[1]-x[0], x[2]-x[0]) <= 0 {
			continue
		}
		for k := range 3 {
			a, b := x[k], x[(k+1)%3]
			if real(a) > real(b) || real(a) == real(b) && imag(a) > imag(b) {
				a, b = b, a
			}
			seen[side{a, b}] = append(seen[side{a, b}], p[0][2])
		}
	}
	var out []step
	for s, z := range seen {
		if len(z) == 2 && z[0] != z[1] {
			lo, hi := min(z[0], z[1]), max(z[0], z[1])
			out = append(out, step{a: s.a, b: s.b, lo: lo, hi: hi, onFrame: cmplx.Abs(s.a) > clip-1e-3 && cmplx.Abs(s.b) > clip-1e-3})
		}
	}
	return out
}

// lattice is a solid's height at any point, from a bucket of its upward
// triangles.
type lattice struct {
	m    *Mesh
	r    float64
	n    int
	cell [][]int32
}

func newLattice(m *Mesh, r float64) *lattice {
	l := &lattice{m: m, r: r, n: int(2 * r)}
	l.cell = make([][]int32, l.n*l.n)
	at := func(v float64) int { return min(max(int((v+r)/(2*r)*float64(l.n)), 0), l.n-1) }
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		if (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]) <= 1e-12 {
			continue
		}
		for y := at(min(a[1], b[1], c[1])); y <= at(max(a[1], b[1], c[1])); y++ {
			for x := at(min(a[0], b[0], c[0])); x <= at(max(a[0], b[0], c[0])); x++ {
				l.cell[y*l.n+x] = append(l.cell[y*l.n+x], int32(i))
			}
		}
	}
	return l
}

func (l *lattice) height(x complex128) float64 {
	at := func(v float64) int { return min(max(int((v+l.r)/(2*l.r)*float64(l.n)), 0), l.n-1) }
	part := &Mesh{V: l.m.V}
	for _, i := range l.cell[at(imag(x))*l.n+at(real(x))] {
		part.T = append(part.T, l.m.T[i:i+3]...)
	}
	return heightOver(part, x)
}

// riserTruth is a profile's height over a lattice of the plan, by its
// definition alone, from the square solid and the steps read back from it: the
// distance to a step runs along the lines, straight where nothing but line
// lies between, and otherwise by the shortest way over the lattice, which is
// never shorter than the true one and a little longer.
type riserTruth struct {
	n           int
	h, x0       float64
	square, top []float64
	face, round []bool // whether a step shapes the surface there, and whether round a corner
}

func (r *riserTruth) at(k int) complex128 {
	return complex(r.x0+float64(k%r.n)*r.h, r.x0+float64(k/r.n)*r.h+0.013)
}

func newRiserTruth(square *lattice, steps []step, riser string, d, floor, clip, h float64) *riserTruth {
	n := int(2*square.r/h) + 1
	r := &riserTruth{n: n, h: h, x0: -float64(n-1)/2*h + 0.017, square: make([]float64, n*n), top: make([]float64, n*n), face: make([]bool, n*n), round: make([]bool, n*n)}
	const fine = 0.04
	m := int(2*square.r/fine) + 1
	raster := surface(square.m, fine, m)
	line := func(x complex128) bool {
		at := func(v float64) int { return int(math.Round(v/fine + float64(m-1)/2)) }
		return cmplx.Abs(x) <= clip && raster[at(imag(x))*m+at(real(x))] > floor+1e-9
	}
	clear := func(x, y complex128) bool {
		// A way along an outline grazes the raster's pixels.
		parts, off := math.Ceil(cmplx.Abs(y-x)/fine), 0
		for k := 1.0; k < parts; k++ {
			if line(x + complex(k/parts, 0)*(y-x)) {
				off = 0
			} else if off++; off > 2 {
				return false
			}
		}
		return true
	}
	const cell = 4.0
	place := func(v float64) int { return int(math.Floor(v / cell)) }
	near := map[[2]int][]step{}
	for _, s := range steps {
		if s.onFrame {
			continue
		}
		far := 2 * d
		if riser == RiserSlope {
			far = s.hi - floor
		}
		for y := place(min(imag(s.a), imag(s.b)) - far); y <= place(max(imag(s.a), imag(s.b))+far); y++ {
			for x := place(min(real(s.a), real(s.b)) - far); x <= place(max(real(s.a), real(s.b))+far); x++ {
				near[[2]int{x, y}] = append(near[[2]int{x, y}], s)
			}
		}
	}
	for k := range r.square {
		if x := r.at(k); cmplx.Abs(x) < square.r {
			r.square[k] = square.height(x)
		}
	}
	on := func(k int) bool { return r.square[k] > floor+1e-9 && cmplx.Abs(r.at(k)) <= clip }
	// highest is the greatest of from(s) less the way to s, over the steps from
	// admits.
	highest := func(from func(s step) (float64, bool)) (high []float64, round []bool) {
		high, round = make([]float64, n*n), make([]bool, n*n)
		var order []int
		for k := range high {
			high[k] = math.Inf(-1)
			if !on(k) {
				continue
			}
			x := r.at(k)
			for _, s := range near[[2]int{place(real(x)), place(imag(x))}] {
				base, ok := from(s)
				if !ok || base-segmentDistance(x, s.a, s.b) <= high[k] {
					continue
				}
				e := s.b - s.a
				if y := s.a + complex(math.Max(0, math.Min(1, dot(x-s.a, e)/dot(e, e))), 0)*e; clear(x, y) {
					high[k] = base - cmplx.Abs(x-y)
				}
			}
			if !math.IsInf(high[k], -1) {
				order = append(order, k)
			}
		}
		const reach = 3
		for len(order) > 0 {
			var next []int
			for _, k := range order {
				for j := -reach; j <= reach; j++ {
					for i := -reach; i <= reach; i++ {
						q := k + j*n + i
						if q < 0 || q >= n*n || !on(q) {
							continue
						}
						if v := high[k] - cmplx.Abs(r.at(q)-r.at(k)); v > high[q]+1e-3 && clear(r.at(k), r.at(q)) {
							high[q], round[q] = v, true
							next = append(next, q)
						}
					}
				}
			}
			order = next
		}
		return high, round
	}
	copy(r.top, r.square)
	take := func(high []float64, round []bool, on func(k int) (float64, bool)) {
		for k := range high {
			if z, ok := on(k); ok {
				r.top[k], r.face[k], r.round[k] = z, true, r.round[k] || round[k]
			}
		}
	}
	if riser == RiserSlope {
		high, round := highest(func(s step) (float64, bool) { return s.hi, true })
		take(high, round, func(k int) (float64, bool) { return high[k], high[k] > r.top[k] })
		return r
	}
	tops := map[float64]bool{}
	for _, s := range steps {
		tops[s.lo], tops[s.hi] = true, true
	}
	for top := range tops {
		if riser == RiserBoth {
			down, round := highest(func(s step) (float64, bool) { return 0, s.hi == top })
			take(down, round, func(k int) (float64, bool) { return top - d - down[k], r.square[k] == top && -down[k] < d })
		}
		up, round := highest(func(s step) (float64, bool) { return 0, s.lo == top })
		take(up, round, func(k int) (float64, bool) { z := top + d + up[k]; return z, r.square[k] == top && z > r.top[k] })
	}
	return r
}

// The reference crown's crossings, acute joins, clipped ends and skipped
// landings, each profile against its definition worked over every step of the
// square crown's own file. The frame and the walls to the floor stay.
func TestRiserCrown(t *testing.T) {
	ask := func(riser string, chamfer int) PlanarSolidRequest {
		q := risen(climbing(t, 0.2, true, 6), riser, chamfer)
		q.Diameter = 140
		return q
	}
	plain := buildPlanar(t, ask("", 0))
	square := newLattice(plain.Solid, plain.Radius)
	steps := stepsOf(plain.Solid, plain.Levels.Rest, plain.Clip)
	skipped, all := 0.0, 0.0
	for _, s := range steps {
		long := cmplx.Abs(s.b - s.a)
		all += long
		if s.hi-s.lo > 1.7 {
			skipped += long
		}
	}
	if skipped < 100 {
		t.Fatalf("%.0f of %.0f mm of steps skip a landing", skipped, all)
	}
	for _, k := range riserKinds[2:] {
		if k.chamfer == 1 || k.chamfer == 7 {
			continue
		}
		t.Run(fmt.Sprint(k.riser, " ", k.chamfer), func(t *testing.T) {
			t.Parallel()
			s := buildPlanar(t, ask(k.riser, k.chamfer))
			validated(t, s)
			soundMesh(t, s.Solid)
			got := newLattice(s.Solid, s.Radius)
			want := newRiserTruth(square, steps, k.riser, 0.2*float64(k.chamfer), s.Levels.Rest, s.Clip, 0.25)
			faces, rounded, off, worst := 0, 0, 0, 0.0
			for k := range want.top {
				x := want.at(k)
				if cmplx.Abs(x) > s.Radius-0.01 {
					continue
				}
				z := got.height(x)
				if (want.square[k] <= s.Levels.Rest+1e-9 || cmplx.Abs(x) > s.Clip+1e-3) && math.Abs(z-want.square[k]) > 1e-6 {
					t.Fatalf("the frame or floor at %.4g stands at %g mm, square %g", x, z, want.square[k])
				}
				most := 0.03
				if want.face[k] {
					faces++
				}
				if want.round[k] {
					rounded++
					most = 0.2 // the lattice's own way round is that much longer
				}
				if e := math.Abs(z - want.top[k]); e > most {
					off++
					if e > worst {
						worst = e
						t.Logf("at %.5g: %.4g mm, want %.4g over %.4g, round %v", x, z, want.top[k], want.square[k], want.round[k])
					}
				}
			}
			t.Logf("%d places on faces, %d round corners, %d off, worst %.3g mm", faces, rounded, off, worst)
			if faces < 2000 || off > faces/500 {
				t.Errorf("%d places, %d on faces, are off by up to %g mm", off, faces, worst)
			}
		})
	}
}

// Each refusal names its field, and one of size the most that fits: the least
// step that is drawn decides, not the least two landings could make.
func TestRiserRefusals(t *testing.T) {
	for _, c := range []struct {
		name, field, says string
		q                 PlanarSolidRequest
	}{
		{"an unknown profile", "climb.riser", "", risen(flight(t, 6), "round", 1)},
		{"a size on square steps", "climb.chamfer", "", risen(flight(t, 6), "", 2)},
		{"a size on a full slope", "climb.chamfer", "", risen(flight(t, 6), RiserSlope, 2)},
		{"no size on a foot", "climb.chamfer", "", risen(flight(t, 6), RiserFoot, 0)},
		{"a size below none", "climb.chamfer", "", risen(flight(t, 6), RiserBoth, -1)},
		{"a smooth climb", "climb.riser", "", risen(flight(t, 0), RiserFoot, 2)},
		{"a foot as tall as its step", "climb.chamfer", "8 layers, 1.6 mm: a foot fits at most 7 layers", risen(flight(t, 6), RiserFoot, 8)},
		{"a foot and cut as tall as their step", "climb.chamfer", "at most 3 layers", risen(flight(t, 6), RiserBoth, 4)},
		{"a foot on steps of one layer", "climb.riser", "1 layer, 0.2 mm", risen(flight(t, 41), RiserFoot, 1)},
		{"a foot and cut on steps of two", "climb.riser", "2 layers, 0.4 mm", risen(flight(t, 21), RiserBoth, 1)},
	} {
		_, err := BuildPlanarSolid(c.q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field || !strings.Contains(fe.Message, c.says) {
			t.Errorf("%s: %v", c.name, err)
		}
	}
	// Two lines two landings apart have steps of 16 layers between them, though
	// the landings are 8 apart.
	q := climbCrossing(t, 6, climbLine("low", 0.2, 0.2, [2]float64{-20, 0}, [2]float64{20, 0}), climbLine("high", 0.6, 0.6, [2]float64{0, -20}, [2]float64{0, 20}))
	s := buildPlanar(t, risen(q, RiserFoot, 15))
	if s.ClimbReport.Riser.Least != 16 {
		t.Errorf("the least step rises %d layers", s.ClimbReport.Riser.Least)
	}
	// A full slope takes steps of one layer.
	soundMesh(t, buildPlanar(t, risen(flight(t, 41), RiserSlope, 0)).Solid)
}

// A landing shorter than its step's reach loses its flat, and the report says
// which: 11 landings along 12 mm are 1.2 mm each and rise 0.8 mm, against a
// finest wall of 0.84 mm.
func TestRiserTakesNarrowFlats(t *testing.T) {
	line := climbLine("a", 0, 1, [2]float64{-6, 0}, [2]float64{6, 0})
	for _, c := range []struct {
		riser   string
		chamfer int
		lost    int
	}{{"", 0, 0}, {RiserFoot, 1, 0}, {RiserFoot, 3, 9}, {RiserBoth, 1, 0}, {RiserSlope, 0, 9}} {
		q := risen(climbCrossing(t, 11, line), c.riser, c.chamfer)
		q.Design.Relief, q.Climb.High = 1.2, 9.2
		s := buildPlanar(t, q)
		soundMesh(t, s.Solid)
		if c.riser == "" {
			if s.ClimbReport.Riser != nil {
				t.Error("square steps report a profile")
			}
			continue
		}
		r := s.ClimbReport.Riser
		if len(r.Lost) != c.lost || math.Abs(r.Length-20) > 0.05 || r.Least != 4 {
			t.Errorf("%s %d: %+v", c.riser, c.chamfer, r)
		}
		check := planarCheck(t, s, "riser-flats")
		if check.Required || (check.Status == StatusWarn) != (c.lost > 0) || check.Value != float64(c.lost) {
			t.Errorf("%s %d: %+v", c.riser, c.chamfer, check)
		}
		// Every landing still stands, on its own layers.
		if n := len(s.ClimbReport.Landings); n != 11 {
			t.Errorf("%s %d: %d landings", c.riser, c.chamfer, n)
		}
		validated(t, s)
	}
	// A full slope over landings of its own length is one face from end to end.
	s := buildPlanar(t, risen(climbCrossing(t, 11, climbLine("a", 0, 1, [2]float64{-4, 0}, [2]float64{4, 0})), RiserSlope, 0))
	for x := -3.6; x < 3.5; x += 0.0713 {
		if z, want := heightOver(s.Solid, complex(x, 0.003)), 2.8+x+4.4; math.Abs(z-want) > 2e-3 {
			t.Fatalf("at %.3f: %g mm, want %g", x, z, want)
		}
	}
}

// Every source of landings takes a profile: rays, members in either order
// (reversed, the same steps fall the other way), and a curve by its curvature,
// signed, with a frame between its ends. So do a first layer unlike the
// others, a thick back and a hidden seat. Each is one sound solid whose parts
// by filament make it up, with the changes a square step has.
func TestRiserSources(t *testing.T) {
	for name, ask := range riserSources(t) {
		for _, k := range []struct {
			riser   string
			chamfer int
		}{{RiserFoot, 2}, {RiserBoth, 1}, {RiserSlope, 0}} {
			t.Run(name+" "+k.riser, func(t *testing.T) {
				t.Parallel()
				q := ask(t)
				q.Colors = banded(1, 3)
				square := buildPlanar(t, q)
				s := buildPlanar(t, risen(q, k.riser, k.chamfer))
				if r := Check(s.Solid, PlanarLimits(q)); !r.Valid() || r.Components != 1 {
					t.Errorf("solid %+v", r)
				}
				if s.Validated != square.Validated {
					t.Errorf("validated %v, square %v", s.Validated, square.Validated)
				}
				parts, _, _ := readColored(t, s.Project)
				partsStack(t, s, parts)
				if !slices.Equal(changesOf(s.Colors), changesOf(square.Colors)) || s.Colors.Frame != square.Colors.Frame {
					t.Errorf("changes %+v, square %+v", s.Colors.At, square.Colors.At)
				}
				for i, l := range s.ClimbReport.Landings {
					if w := square.ClimbReport.Landings[i]; l.Top != w.Top || l.Layer != w.Layer || math.Abs(l.Plan-w.Area) > 1e-3*w.Area {
						t.Errorf("landing %+v, square %+v", l, w)
					}
				}
				if s.ClimbReport.Riser.Length < 5 {
					t.Errorf("%g mm of steps", s.ClimbReport.Riser.Length)
				}
				if s.Mesh.Max != square.Mesh.Max || s.Mesh.Min != square.Mesh.Min {
					t.Errorf("box %v to %v, square %v to %v", s.Mesh.Min, s.Mesh.Max, square.Mesh.Min, square.Mesh.Max)
				}
				q.Colors = nil
				if !bytes.Equal(s.Package, buildPlanar(t, risen(q, k.riser, k.chamfer)).Package) {
					t.Error("filaments changed the portable package")
				}
			})
		}
	}
}

func riserSources(t *testing.T) map[string]func(*testing.T) PlanarSolidRequest {
	t.Helper()
	six := func(q PlanarSolidRequest) PlanarSolidRequest {
		q.Climb.Levels = 6
		return q
	}
	return map[string]func(*testing.T) PlanarSolidRequest{
		"rays": func(t *testing.T) PlanarSolidRequest {
			q := six(lit(t, opticStudy(optic{angle: 0, at: func(t float64) complex128 { return cmplx.Rect(1, t) }, along: func(t float64) float64 { return t + math.Pi/2 }}, "cos(t)", "sin(t)", 0, 2*math.Pi, 24)))
			q.Diameter = 100
			return q
		},
		"members": func(t *testing.T) PlanarSolidRequest {
			return six(lace(t, OrderUp, 6, 9, RoleCurve, RoleConstruction, RoleConstructionLines))
		},
		"members falling": func(t *testing.T) PlanarSolidRequest {
			return six(lace(t, OrderDown, 6, 9, RoleCurve, RoleConstruction, RoleConstructionLines))
		},
		"curvature": func(t *testing.T) PlanarSolidRequest { return six(turning(t, TurnsMagnitude, 0, loops)) },
		"signed curvature": func(t *testing.T) PlanarSolidRequest {
			q := turning(t, TurnsSigned, 0, loops)
			q.Climb.Levels = 5
			return q
		},
		"first layer": func(t *testing.T) PlanarSolidRequest { q := sixLandings(t, nil); q.Profile.FirstLayer = 0.28; return q },
		"thick back":  func(t *testing.T) PlanarSolidRequest { q := sixLandings(t, nil); q.Design.Floor = 6.6; return q },
		"open rim":    func(t *testing.T) PlanarSolidRequest { q := sixLandings(t, nil); q.Rim = RimOpen; return q },
		"hidden seat": func(t *testing.T) PlanarSolidRequest {
			q := six(climbing(t, 0.4, true, 6))
			q.Mount = issueSeat(panHead)
			return q
		},
	}
}

// Arrangements nobody chose, many lines through one point, along the grid's
// rows, steep and short: each is still one closed solid that crosses itself
// nowhere, its parts still make it up, and its walls to the floor stay.
func TestRiserTangles(t *testing.T) {
	for seed := uint64(2); seed < 34; seed++ {
		if seed%4 < 2 {
			continue // smooth
		}
		t.Run(fmt.Sprint(seed), func(t *testing.T) {
			t.Parallel()
			q := climbTangle(t, seed)
			q.Grid = max(q.Grid, 0.2)
			square := buildPlanar(t, q)
			for _, k := range riserKinds[1:] {
				ask := risen(q, k.riser, k.chamfer)
				if q.Rim != RimOpen || seed%8 < 4 {
					ask.Colors = &StepColors{Filaments: 2, Base: true, Frame: FrameLayer}
				}
				s, err := BuildPlanarSolid(ask, DefaultLimits)
				var fe *FieldError
				if errors.As(err, &fe) && strings.HasPrefix(fe.Field, "climb.") {
					continue // it does not fit
				}
				if errors.Is(err, ErrLimit) && ask.Colors != nil && q.Climb.Levels > 20 {
					continue // a part for each of so many landings, as upright ones are refused
				}
				if err != nil {
					t.Fatalf("%s %d: %v", k.riser, k.chamfer, err)
				}
				if r := s.Mesh; !r.Valid() || r.Components != square.Mesh.Components {
					t.Errorf("%s %d: %+v", k.riser, k.chamfer, r)
				}
				if ask.Colors != nil {
					parts, _, _ := readColored(t, s.Project)
					partsStack(t, s, parts)
				}
			}
		})
	}
}

// A landing too narrow for both its foot and its cut is one face at 45
// degrees from the top of the one to the foot of the other: 1.15 mm landings
// under chamfers of 0.6 mm, against the face worked by hand.
func TestRiserNarrowLandingIsOneFace(t *testing.T) {
	q := climbCrossing(t, 6, climbLine("a", 0, 1, [2]float64{-2.875, 0}, [2]float64{2.875, 0}))
	s := buildPlanar(t, risen(q, RiserBoth, 3))
	soundMesh(t, s.Solid)
	for k := 1; k < 5; k++ {
		// Landing k + 1 runs up to its step at this edge.
		edge, top := -2.875+1.15*(float64(k)+0.5), 2.8+1.6*float64(k)
		for a := 0.01; a < 1.14; a += 0.0373 {
			if z := heightOver(s.Solid, complex(edge-a, 0.003)); math.Abs(z-(top+0.6-a)) > 1e-3 {
				t.Fatalf("landing %d, %.3g mm from its step: %g mm, want %g", k+1, a, z, top+0.6-a)
			}
		}
	}
	// Each face passes its own landing's top, so a filament that starts there
	// crosses it over the line's width.
	for i, want := range []float64{0, 2, 2, 2, 2} {
		if got := s.ClimbReport.Riser.Crossed[i]; math.Abs(got-want) > 0.01 {
			t.Errorf("above landing %d: %g mm crossed, want %g", i+1, got, want)
		}
	}
}

// The same over a long rise: three landings 4 mm apart, the middle one 3 mm
// long under chamfers of 1.8 mm.
func TestRiserTallNarrowLandingIsOneFace(t *testing.T) {
	q := climbCrossing(t, 3, climbLine("a", 0, 1, [2]float64{-3, 0}, [2]float64{3, 0}))
	s := buildPlanar(t, risen(q, RiserBoth, 9))
	soundMesh(t, s.Solid)
	for a := 0.01; a < 2.99; a += 0.0737 {
		if z := heightOver(s.Solid, complex(1.5-a, 0.003)); math.Abs(z-(8.6-a)) > 1e-3 {
			t.Fatalf("%.3g mm from its step: %g mm, want %g", a, z, 8.6-a)
		}
	}
}

// A part whose top comes down to its bottom inside its own ground, at a point
// or along a line, keeps a hair of thickness there; on its outline it may end.
func TestRiserPartsKeepAWeb(t *testing.T) {
	tri := func(a, b, c int32, za, zb, zc float64) risenTriangle {
		return risenTriangle{1, [3]int32{a, b, c}, [3]float64{za, zb, zc}}
	}
	pts := []complex128{0, 1, 1i, -1, -1i}
	bowl := []risenTriangle{tri(0, 1, 2, 5, 6, 6), tri(0, 2, 3, 5, 6, 6), tri(0, 3, 4, 5, 6, 6), tri(0, 4, 1, 5, 6, 5)}
	if _, _, web := webbed(bowl, pts, 5); len(web) != 1 || !web[0] {
		t.Errorf("a bowl's lowest point: %v", web)
	}
	valley := []risenTriangle{tri(1, 2, 3, 5, 6, 5), tri(3, 4, 1, 5, 6, 5)}
	cut, all, web := webbed(valley, pts, 5)
	if len(cut) != 4 || len(all) != 6 || all[5] != 0 || len(web) != 1 || !web[5] {
		t.Errorf("a valley from edge to edge: %v at %v, %v", cut, all, web)
	}
}

// A change that runs exactly along a face's own sides is counted once where
// the surface passes it, and not where it only comes down to it.
func TestRiserCrossedAlongASide(t *testing.T) {
	tri := func(a, b, c int32, za, zb, zc float64) risenTriangle {
		return risenTriangle{1, [3]int32{a, b, c}, [3]float64{za, zb, zc}}
	}
	pts := []complex128{0, 3, 1 + 2i, 1 - 2i}
	passes := &risenTop{pts: pts, tris: []risenTriangle{tri(0, 1, 2, 5, 5, 6), tri(1, 0, 3, 5, 5, 4)}}
	if got := passes.crossed([]float64{5}); len(got) != 1 || got[0] != 3 {
		t.Errorf("a slope through its own side: %v", got)
	}
	for name, z := range map[string]float64{"a valley": 6, "a flat": 5} {
		rests := &risenTop{pts: pts, tris: []risenTriangle{tri(0, 1, 2, 5, 5, 6), tri(1, 0, 3, 5, 5, z)}}
		if got := rests.crossed([]float64{5}); got != nil {
			t.Errorf("%s: %v", name, got)
		}
	}
	through := &risenTop{pts: pts, tris: []risenTriangle{tri(0, 1, 2, 4, 6, 6)}}
	if got := through.crossed([]float64{5}); len(got) != 1 || math.Abs(got[0]-math.Sqrt2) > 1e-6 {
		t.Errorf("a slope cut across: %v", got)
	}
}

// A step against the frame stays upright, and nothing of a profile reaches it:
// a high line cut by the disk keeps its whole top to the frame, whose own top
// is level all round.
func TestRiserLeavesTheFrame(t *testing.T) {
	line := climbLine("a", 0, 1, [2]float64{0, 0}, [2]float64{0, 32})
	for _, k := range riserKinds {
		s := buildPlanar(t, risen(climbCrossing(t, 6, line), k.riser, k.chamfer))
		soundMesh(t, s.Solid)
		for x := -0.7; x < 0.8; x += 0.35 {
			for _, r := range []float64{28.02, 28.5, 29.9} {
				if z := heightOver(s.Solid, complex(x, math.Sqrt(r*r-x*x))); math.Abs(z-2.8) > 1e-9 {
					t.Fatalf("%s %d: the frame stands at %g mm beside the line", k.riser, k.chamfer, z)
				}
			}
			// The last landing before it starts 3.2 mm in, more than its step.
			for _, r := range []float64{27.97, 27.7, 27.4} {
				if z := heightOver(s.Solid, complex(x, math.Sqrt(r*r-x*x))); math.Abs(z-9.2) > 1e-9 {
					t.Fatalf("%s %d: the line stands at %g mm beside the frame", k.riser, k.chamfer, z)
				}
			}
		}
	}
}

// A chamfer is ordinary layers high whatever the first one is, and what is
// read along a line, a member or a curve is the solid's own top.
func TestRiserHeightsAreTheSolids(t *testing.T) {
	q := flight(t, 6)
	q.Profile.FirstLayer = 0.28
	s := buildPlanar(t, risen(q, RiserFoot, 2))
	if z := heightOver(s.Solid, -8.1+0.003i); math.Abs(z-(4.48+0.3)) > 1e-3 || s.ClimbReport.Riser.Size != 0.4 {
		t.Errorf("0.1 mm from a step after a first layer of 0.28 mm: %g mm, a foot of %g", z, s.ClimbReport.Riser.Size)
	}
	compare := func(name string, s *PlanarSolid, each func(read func(x complex128, z float64))) {
		n, off, sloped := 0, 0, 0
		square := map[float64]bool{}
		for _, l := range s.ClimbReport.Landings {
			square[l.Top] = true
		}
		top := newLattice(s.Solid, s.Radius)
		each(func(x complex128, z float64) {
			if n++; !square[z] {
				sloped++
			}
			if math.Abs(top.height(x)-z) > 2*riserFlat {
				off++
			}
		})
		// A reading on an edge may fall to either side.
		if n < 200 || sloped < n/50 || off > n/50 {
			t.Errorf("%s: %d of %d readings off the solid, %d on slopes", name, off, n, sloped)
		}
	}
	s = buildPlanar(t, risen(sixLandings(t, nil), RiserSlope, 0))
	compare("lines", s, func(read func(complex128, float64)) {
		for i, l := range s.ClimbReport.Lines {
			for k := range ClimbSamples {
				u := float64(k) / (ClimbSamples - 1)
				read(complex(l.From[0]+u*(l.To[0]-l.From[0]), l.From[1]+u*(l.To[1]-l.From[1])), s.ClimbReport.Profiles[i*ClimbSamples+k])
			}
		}
	})
	sources := riserSources(t)
	m := buildPlanar(t, risen(sources["members"](t), RiserSlope, 0))
	compare("members", m, func(read func(complex128, float64)) {
		for r, i := m.ClimbReport.Trace, 0; i < len(r); i += 3 {
			if z := float64(r[i+2]); !math.IsNaN(z) {
				// To the picometer again, from 32 bits.
				read(complex(float64(r[i]), float64(r[i+1])), math.Round(z*1e5)/1e5)
			}
		}
	})
	// A curve that crosses itself nowhere has no higher stretch over it, however
	// its own steps slope.
	w := turning(t, TurnsMagnitude, 0, wave)
	w.Climb.Levels = 6
	raised := 0
	for r, i := buildPlanar(t, risen(w, RiserSlope, 0)).ClimbReport.Turns.Trace, 0; i < len(r); i += TurnValues {
		if r[i+3] > r[i+2]+climbSame {
			t.Fatalf("a stretch at %g mm stands over one at %g", r[i+3], r[i+2])
		}
		if r[i+6] > r[i+2]+0.03 {
			raised++
		}
	}
	if raised < 5 {
		t.Errorf("%d readings on slopes", raised)
	}
	c := buildPlanar(t, risen(sources["curvature"](t), RiserSlope, 0))
	compare("a curve", c, func(read func(complex128, float64)) {
		for r, i := c.ClimbReport.Turns.Trace, 0; i < len(r); i += TurnValues {
			if !math.IsNaN(r[i]) {
				read(complex(r[i], r[i+1]), r[i+6])
			}
		}
	})
}
