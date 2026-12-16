package physical

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"math/rand/v2"
	"slices"
	"testing"

	"tangentgarden/engine"
)

// climbing is the reference ellipse with its normals rising from 1.2 mm at
// the curve to 9.2 mm at the evolute (#767).
func climbing(t *testing.T, grid float64, simplify bool, method string, levels int) PlanarSolidRequest {
	t.Helper()
	q := crown(t, grid, simplify)
	q.Climb = &Climb{High: 9.2, Method: method, Levels: levels}
	return q
}

// crownTruth is the crown's surface from closed forms alone: the ellipse
// (2 cos t, 3 sin t), its evolute (−2.5 cos³ t, 5/3 sin³ t) and, at the 48
// parameters the notebook draws, the segments between them, each 2 mm wide
// with round ends. Nothing of it comes from the engine, the strokes or the
// grid; only the disk's place and scale do.
type crownTruth struct {
	scale, clip, radius float64
	lines               [][2]complex128
	curve, evolute      map[[2]int][][2]complex128
	low, high, floor    float64
	level               func(s float64) float64
}

const truthCell = 4.0

func newCrownTruth(s *PlanarSolid, low, high, floor float64) *crownTruth {
	c := &crownTruth{scale: s.Scale, clip: s.Clip, radius: s.Radius, low: low, high: high, floor: floor,
		level: func(s float64) float64 { return s }}
	mm := func(x, y float64) complex128 { return complex((x-s.Disk.X)*s.Scale, (y-s.Disk.Y)*s.Scale) }
	on := func(t float64) complex128 { return mm(2*math.Cos(t), 3*math.Sin(t)) }
	center := func(t float64) complex128 {
		return mm(-2.5*math.Pow(math.Cos(t), 3), 5.0/3*math.Pow(math.Sin(t), 3))
	}
	for k := range 48 {
		t := 2 * math.Pi * math.Round(float64(k)*999/47) / 999
		c.lines = append(c.lines, [2]complex128{on(t), center(t)})
	}
	bucket := func(f func(float64) complex128) map[[2]int][][2]complex128 {
		out := map[[2]int][][2]complex128{}
		const n = 20000
		for k := range n {
			a, b := f(2*math.Pi*float64(k)/n), f(2*math.Pi*float64(k+1)/n)
			for i := -1; i <= 1; i++ {
				for j := -1; j <= 1; j++ {
					key := [2]int{int(math.Floor(real(a)/truthCell)) + i, int(math.Floor(imag(a)/truthCell)) + j}
					out[key] = append(out[key], [2]complex128{a, b})
				}
			}
		}
		return out
	}
	c.curve, c.evolute = bucket(on), bucket(center)
	return c
}

func truthDistance(b map[[2]int][][2]complex128, x complex128) float64 {
	d := math.Inf(1)
	for _, s := range b[[2]int{int(math.Floor(real(x) / truthCell)), int(math.Floor(imag(x) / truthCell))}] {
		d = math.Min(d, segmentDistance(x, s[0], s[1]))
	}
	return d
}

// height is the true surface at x, in millimeters above the bed.
func (c *crownTruth) height(x complex128) float64 {
	r := cmplx.Abs(x)
	if r > c.radius {
		return 0
	}
	if r > c.clip {
		return c.floor + c.low
	}
	rise := 0.0
	if truthDistance(c.curve, x) <= 1 {
		rise = c.low
	}
	if truthDistance(c.evolute, x) <= 1 {
		return c.floor + c.high
	}
	for _, l := range c.lines {
		d := l[1] - l[0]
		s := ((real(x)-real(l[0]))*real(d) + (imag(x)-imag(l[0]))*imag(d)) / (real(d)*real(d) + imag(d)*imag(d))
		s = math.Max(0, math.Min(1, s))
		if cmplx.Abs(x-(l[0]+complex(s, 0)*d)) <= 1 {
			rise = math.Max(rise, c.low+(c.high-c.low)*c.level(s))
		}
	}
	return c.floor + rise
}

// surface is a mesh's height over the nodes of an n × n grid of step h
// about the origin, from its own triangles: the greatest height of a
// triangle over each node, found by rasterizing every face that is not
// upright.
func surface(m *Mesh, h float64, n int) []float64 {
	out := make([]float64, n*n)
	x0 := -float64(n-1) / 2 * h
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		nx := (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
		if math.Abs(nx) < 1e-12 {
			continue
		}
		for j := int(math.Ceil((min(a[1], b[1], c[1]) - x0) / h)); float64(j)*h+x0 <= max(a[1], b[1], c[1]) && j < n; j++ {
			for i := int(math.Ceil((min(a[0], b[0], c[0]) - x0) / h)); float64(i)*h+x0 <= max(a[0], b[0], c[0]) && i < n; i++ {
				if i < 0 || j < 0 {
					continue
				}
				x, y := float64(i)*h+x0, float64(j)*h+x0
				u := ((x-a[0])*(c[1]-a[1]) - (y-a[1])*(c[0]-a[0])) / nx
				v := ((b[0]-a[0])*(y-a[1]) - (b[1]-a[1])*(x-a[0])) / nx
				if u < -1e-12 || v < -1e-12 || u+v > 1+1e-12 {
					continue
				}
				out[j*n+i] = math.Max(out[j*n+i], a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]))
			}
		}
	}
	return out
}

func soundMesh(t *testing.T, m *Mesh) Report {
	t.Helper()
	r := Check(m, DefaultLimits)
	if !r.Closed || !r.Oriented || r.Degenerate != 0 || r.SelfIntersections != 0 || r.Touching != 0 || r.Unresolved || r.Components != 1 {
		t.Errorf("mesh: closed %v, oriented %v, %d components, %d degenerate, %d crossings, %d contacts", r.Closed, r.Oriented, r.Components, r.Degenerate, r.SelfIntersections, r.Touching)
	}
	return r
}

// probe compares a built crown with the closed forms at points that are
// on no lattice of the build's. Where the true surface is continuous about
// a point its height error counts. A height the true surface does not take
// within 0.1 mm is a border out of place: lateral is then how far off the
// nearest point of that height, or of a wall through it, lies.
type probeResult struct {
	probes, level, moved int
	worst, rms, lateral  float64
}

func (c *crownTruth) probe(m *Mesh, skip func(complex128) bool) probeResult {
	var p probeResult
	const h, n = 0.4307, 455
	got := surface(m, h, n)
	x0 := -float64(n-1) / 2 * h
	// span is the range of the true heights on the circle of radius d.
	span := func(x complex128, d float64) (lo, hi float64) {
		lo, hi = math.Inf(1), math.Inf(-1)
		for k := range 16 {
			z := c.height(x + cmplx.Rect(d, math.Pi*float64(k)/8))
			lo, hi = math.Min(lo, z), math.Max(hi, z)
		}
		return
	}
	sum := 0.0
	for j := range n {
		for i := range n {
			x := complex(float64(i)*h+x0, float64(j)*h+x0)
			if cmplx.Abs(x) > c.radius-1 || skip(x) {
				continue
			}
			p.probes++
			want, z := c.height(x), got[j*n+i]
			e := math.Abs(z - want)
			if e > 0.02 {
				lo, hi := want, want
				d := 0.0
				for ; (z < lo-0.02 || z > hi+0.02) && d < 2; d += 0.02 {
					l, u := span(x, d)
					lo, hi = math.Min(lo, l), math.Max(hi, u)
				}
				p.lateral = math.Max(p.lateral, d)
				if d > 0.1 {
					p.moved++
				}
				continue
			}
			p.level++
			sum += e * e
			p.worst = math.Max(p.worst, e)
		}
	}
	p.rms = math.Sqrt(sum / float64(p.level))
	return p
}

func filledNear(s *PlanarSolid) func(complex128) bool {
	at := map[[2]int]bool{}
	for k := 0; k < len(s.SimplifiedAt); k += 2 {
		i, j := int(math.Floor(s.SimplifiedAt[k])), int(math.Floor(s.SimplifiedAt[k+1]))
		for a := -1; a <= 1; a++ {
			for b := -1; b <= 1; b++ {
				at[[2]int{i + a, j + b}] = true
			}
		}
	}
	return func(x complex128) bool {
		return at[[2]int{int(math.Floor(real(x))), int(math.Floor(imag(x)))}]
	}
}

// The crown against its closed forms: away from walls the partition's
// heights are the closed form's to a hundredth of a millimeter, with
// removal and without, and its outline is the flat relief's.
func TestClimbCrownMatchesClosedForms(t *testing.T) {
	nativeOnly(t)
	for _, simplify := range []bool{false, true} {
		t.Run(fmt.Sprint(simplify), func(t *testing.T) {
			s := buildPlanar(t, climbing(t, 0.2, simplify, ClimbPartition, 0))
			soundMesh(t, s.Solid)
			if simplify {
				validated(t, s)
			}
			if math.Abs(s.Top-10.8) > 1e-12 {
				t.Fatalf("top %.17g", s.Top)
			}
			p := newCrownTruth(s, 1.2, 9.2, 1.6).probe(s.Solid, filledNear(s))
			t.Logf("%+v", p)
			if p.probes < 100000 || p.probes-p.level > p.probes/200 || p.moved > 5 {
				t.Fatalf("%d of %d probes off the closed form, %d past 0.1 mm", p.probes-p.level, p.probes, p.moved)
			}
			if p.rms > 0.002 || p.lateral > s.Grid {
				t.Errorf("heights off by %g mm, borders by %g mm", p.rms, p.lateral)
			}
			flat := buildPlanar(t, crown(t, 0.2, simplify))
			if a, b := topArea(flat.Solid, flat.Levels.Rest), topArea(s.Solid, s.Levels.Rest); math.Abs(a-b) > 1e-6*a {
				t.Errorf("open floor %g mm², flat relief's %g", b, a)
			}
			if a, b := facePieces(s.Solid, s.Levels.Rest), facePieces(flat.Solid, flat.Levels.Rest); a != b || a < 91 {
				t.Errorf("%d openings, the flat relief has %d", a, b)
			}
		})
	}
}

// The evolute is one level crest: every point of it, its four cusps among
// them, stands at the high rise, and the curve stands at the low one
// wherever no line passes over it.
func TestClimbCrownKeepsItsCusps(t *testing.T) {
	nativeOnly(t)
	for _, method := range []string{ClimbPartition, ClimbSampled} {
		s := buildPlanar(t, climbing(t, 0.25, true, method, 0))
		mm := func(x, y float64) complex128 {
			return complex((x-s.Disk.X)*s.Scale, (y-s.Disk.Y)*s.Scale)
		}
		at := func(x complex128) float64 { return heightOver(s.Solid, x) }
		for k := range 720 {
			u := 2 * math.Pi * float64(k) / 720
			e := mm(-2.5*math.Pow(math.Cos(u), 3), 5.0/3*math.Pow(math.Sin(u), 3))
			if z := at(e); math.Abs(z-10.8) > 1e-3 {
				t.Fatalf("%s: the evolute at %g is %g mm high", method, u, z)
			}
			if z := at(mm(2*math.Cos(u), 3*math.Sin(u))); z < 2.8-1e-6 {
				t.Fatalf("%s: the curve at %g is %g mm high", method, u, z)
			}
		}
		// Between normals the curve is at its own low height. t = 0.05 is
		// beside the long normal at 0 and crossed by none.
		if z := at(mm(2*math.Cos(0.067), 3*math.Sin(0.067))); math.Abs(z-2.8) > 1e-6 {
			t.Errorf("%s: the curve between normals is %g mm high", method, z)
		}
	}
}

// heightOver is the mesh's height at one point.
func heightOver(m *Mesh, x complex128) float64 {
	z := 0.0
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		n := (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
		if math.Abs(n) < 1e-12 {
			continue
		}
		u := ((real(x)-a[0])*(c[1]-a[1]) - (imag(x)-a[1])*(c[0]-a[0])) / n
		v := ((b[0]-a[0])*(imag(x)-a[1]) - (b[1]-a[1])*(real(x)-a[0])) / n
		if u >= -1e-12 && v >= -1e-12 && u+v <= 1+1e-12 {
			z = math.Max(z, a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]))
		}
	}
	return z
}

// crossing is two climbing strokes on a 60 mm plaque, 1 mm per unit, their
// progress given at each end.
func climbCrossing(t *testing.T, method string, levels int, lines ...PlanarPolyline) PlanarSolidRequest {
	t.Helper()
	q := planarRequest(t, PlanarPolylineKind)
	q.Source.Polylines = lines
	q.Diameter, q.Grid, q.Design.Line = 60, 0.2, 2
	q.Disk = &PlanarDisk{Radius: 28} // the frame is 2 mm wide: 1 mm per unit
	q.Climb = &Climb{High: 9.2, Method: method, Levels: levels}
	return q
}

func climbLine(id string, s0, s1 float64, p ...[2]float64) PlanarPolyline {
	return PlanarPolyline{ID: id, Points: p, Climb: &[2]float64{s0, s1}}
}

// Two strokes cross where one is 30% and the other 80% of the way up: the
// higher wins over its whole width, the lower one's own height returns a
// millimeter beyond it, and neither depends on the order or the direction
// in which the strokes are given.
func TestClimbCrossingTakesTheHigherLine(t *testing.T) {
	// a runs along y = 0 from x = −20 (low) to 20; it is 0.3 up at x = −8.
	// b runs along x = −8, 0.8 up at y = 0.
	a := climbLine("a", 0, 1, [2]float64{-20, 0}, [2]float64{20, 0})
	b := climbLine("b", 0, 1, [2]float64{-8, -20}, [2]float64{-8, 5})
	ar := climbLine("a", 1, 0, [2]float64{20, 0}, [2]float64{-20, 0})
	br := climbLine("b", 1, 0, [2]float64{-8, 5}, [2]float64{-8, -20})
	rise := func(s float64) float64 { return 1.6 + 1.2 + 8*s }
	for _, method := range []string{ClimbPartition, ClimbSampled} {
		var first *Mesh
		for _, lines := range [][]PlanarPolyline{{a, b}, {b, a}, {ar, b}, {br, ar}} {
			s := buildPlanar(t, climbCrossing(t, method, 0, lines...))
			soundMesh(t, s.Solid)
			for _, c := range []struct {
				x, y, want float64
			}{
				{-8, 0.01, rise(20.01 / 25)},    // the crossing: b wins
				{-8.9, 0.01, rise(20.01 / 25)},  // to its edge
				{-7.1, -0.9, rise(19.1 / 25)},   // across a's whole width
				{-6.7, 0.1, rise(13.3 / 40)},    // past it, a is itself again
				{-9.3, 0.1, rise(10.7 / 40)},    // on both sides
				{-19.99, 0.01, rise(0.01 / 40)}, // a's start
				{0.01, 0.03, rise(20.01 / 40)},  // its midpoint
				{19.99, 0.01, rise(39.99 / 40)}, // its end
				{20.7, 0.01, rise(1)},           // its cap
				{-20.7, 0.01, rise(0)},          // the cap below
				{21.3, 0.01, 1.6},               // just outside
				{0.01, 1.3, 1.6},                //
				{-8, 5.7, rise(1)},              // b's cap
			} {
				if method == ClimbSampled && c.x == -8.9 {
					continue // within a grid step of b's edge, where it leans
				}
				if z := heightOver(s.Solid, complex(c.x, c.y)); math.Abs(z-c.want) > 2e-3 {
					t.Errorf("%s %s,%s: at (%g, %g) %g mm, want %g", method, lines[0].ID, lines[1].ID, c.x, c.y, z, c.want)
				}
			}
			if first == nil {
				first = s.Solid
			} else if v, w := volumeOf(first), volumeOf(s.Solid); math.Abs(v-w) > 1e-6*v {
				t.Errorf("%s: volume %g after reordering, %g before", method, w, v)
			}
		}
	}
}

func volumeOf(m *Mesh) float64 {
	v := 0.0
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		v += a.dot(b.cross(c)) / 6
	}
	return v
}

// A wall where the higher stroke ends is upright in the partition: no face
// of it leans, and the crossing's edges lie within a hundredth of a
// millimeter of the stroke's own edges. The sampled surface leans it over
// a grid step.
func TestClimbWallsAreUpright(t *testing.T) {
	a := climbLine("a", 0, 0, [2]float64{-20, 0.03}, [2]float64{20, 0.03})
	b := climbLine("b", 1, 1, [2]float64{0.07, -20}, [2]float64{0.07, 20})
	part := buildPlanar(t, climbCrossing(t, ClimbPartition, 0, a, b))
	samp := buildPlanar(t, climbCrossing(t, ClimbSampled, 0, a, b))
	if l := leaning(part.Solid); l != 0 {
		t.Errorf("the partition leans over %g mm²", l)
	}
	// Two walls of 8 mm, each 2 mm long, leaning over 0.2 mm.
	if l := leaning(samp.Solid); l < 0.5 || l > 1.1 {
		t.Errorf("the sampled surface leans over %g mm²", l)
	}
	for _, x := range []float64{1.07 - 0.01, 1.07 + 0.01, -0.93 + 0.01, -0.93 - 0.01} {
		want := 2.8
		if x < 1.07 && x > -0.93 {
			want = 10.8
		}
		if z := heightOver(part.Solid, complex(x, 0.5)); math.Abs(z-want) > 1e-9 {
			t.Errorf("at x = %g the partition is %g mm high, want %g", x, z, want)
		}
	}
}

// Where two climbing strokes overlap nearly side by side, the winner
// changes along the line where their planes meet. That crease is an edge
// of the partition: the surface there is continuous to a micrometer.
func TestClimbCreaseIsContinuous(t *testing.T) {
	a := climbLine("a", 0, 1, [2]float64{-20, -0.5}, [2]float64{20, 0.5})
	b := climbLine("b", 1, 0, [2]float64{-20, 0.5}, [2]float64{20, -0.5})
	s := buildPlanar(t, climbCrossing(t, ClimbPartition, 0, a, b))
	soundMesh(t, s.Solid)
	// Their planes meet on x = 0, each (800 + y)/1601 of the way up.
	for y := -0.8; y <= 0.8; y += 0.1 {
		l, r := heightOver(s.Solid, complex(-1e-4, y)), heightOver(s.Solid, complex(1e-4, y))
		if math.Abs(l-r) > 1e-3 || math.Abs(l-(6.8+8*y/1601)) > 2e-3 {
			t.Errorf("y = %g: %g and %g mm either side of the crease", y, l, r)
		}
	}
}

// Three lines 120 degrees apart, each halfway up where all three cross:
// about that point each wins a third of the plane, and the three creases
// meet there. The mesh has a corner at that very point, halfway up, and no
// sliver of wall around it.
func TestClimbCreasesMeetAtAPoint(t *testing.T) {
	at := complex(0.0713, 0.0371)
	var lines []PlanarPolyline
	for k := range 3 {
		d := cmplx.Rect(20, 0.2+2*math.Pi*float64(k)/3)
		a, b := at-d, at+d
		lines = append(lines, climbLine(fmt.Sprint(k), 0, 1, [2]float64{real(a), imag(a)}, [2]float64{real(b), imag(b)}))
	}
	s := buildPlanar(t, climbCrossing(t, ClimbPartition, 0, lines...))
	soundMesh(t, s.Solid)
	near, found := 0, false
	for i := int32(0); int(i) < len(s.Solid.V)/3; i++ {
		v := s.Solid.vertex(i)
		d := cmplx.Abs(complex(v[0], v[1]) - at)
		if d < 1e-6 && math.Abs(v[2]-6.8) < 1e-6 {
			found = true
		}
		if d < s.Grid {
			near++
		}
	}
	if !found || near != 1 {
		t.Errorf("corner found %v, %d corners about it", found, near)
	}
}

// A line drawn twice, its second copy a rounding away, as a closed curve's
// first and last normals are, stands as one: the same regions as once.
func TestClimbCoincidentLinesAreOne(t *testing.T) {
	rng := rand.New(rand.NewPCG(767, 2))
	for trial := range 12 {
		j := func() float64 { return (rng.Float64() - 0.5) * 4e-9 }
		y := rng.Float64()
		a := climbLine("a", 0, 1, [2]float64{-20, y}, [2]float64{20, y - 1})
		b := climbLine("b", 0, 1, [2]float64{-20 + j(), y + j()}, [2]float64{20 + j(), y - 1 + j()})
		c := climbLine("c", 0, 1, [2]float64{-8, -20}, [2]float64{-8, 5})
		once, twice := buildPlanar(t, climbCrossing(t, ClimbPartition, 0, a, c)), buildPlanar(t, climbCrossing(t, ClimbPartition, 0, a, b, c))
		soundMesh(t, twice.Solid)
		if once.ClimbReport.Regions != twice.ClimbReport.Regions {
			t.Fatalf("trial %d: %d regions once, %d twice", trial, once.ClimbReport.Regions, twice.ClimbReport.Regions)
		}
	}
}

// The crown cut by disks of its own: every cut is a sound solid.
func TestClimbCutCrowns(t *testing.T) {
	nativeOnly(t)
	for _, d := range []PlanarDisk{{X: 0.6, Y: 1.2, Radius: 2}, {X: -2.5, Radius: 1}, {Y: 1.6, Radius: 1.3}, {X: 0.31, Y: -0.17, Radius: 1.7}} {
		q := climbing(t, 0.25, true, ClimbPartition, 0)
		q.Diameter, q.Disk = 160, &d
		soundMesh(t, buildPlanar(t, q).Solid)
	}
}

// Degenerate sources. At an inflection the center is at infinity and the
// notebook draws no normal; beside it the normals are ever longer and, in
// what the disk shows of them, ever lower. A segment cut at the disk keeps
// the progress of the whole segment. A zero-length segment draws nothing.
func TestClimbDegenerateSources(t *testing.T) {
	// y = t³: the center lies (1 + 9t⁴)^{3/2}/6t along the unit normal
	// (−3t², 1)/√(1 + 9t⁴).
	cubic := func(lo, hi float64) *PlanarSolid {
		st := study("t", "t^3", lo, hi)
		st.Samples, st.Lines = 201, 3
		q := planarRequest(t, PlanarCurve, st)
		q.Roles = []string{RoleCurve, RoleConstructionLines}
		q.Disk = &PlanarDisk{Radius: 1.5}
		q.Climb = &Climb{High: 9.2}
		s := buildPlanar(t, q)
		soundMesh(t, s.Solid)
		return s
	}
	for _, c := range []struct{ lo, t, u float64 }{{-1, 1, 0.6}, {-1, -1, 0.6}, {0.1, 0.1, 1}, {0.01, 0.01, 1}, {0.001, 0.001, 1}} {
		s := cubic(c.lo, 1)
		f := math.Sqrt(1 + 9*math.Pow(c.t, 4))
		rho := f * f * f / (6 * math.Abs(c.t))
		up := math.Copysign(c.u, c.t)
		x := complex((c.t-up*3*c.t*c.t/f)*s.Scale, (c.t*c.t*c.t+up/f)*s.Scale)
		if z, want := heightOver(s.Solid, x), 1.6+1.2+8*c.u/rho; math.Abs(z-want) > 2e-3 {
			t.Errorf("the normal at %g, %g units long, is %g mm high %g along, want %g", c.t, rho, z, c.u, want)
		}
	}
	s := cubic(-1, 1)
	if len(s.ClimbReport.Lines) != 2 {
		t.Errorf("%d normals about an inflection", len(s.ClimbReport.Lines))
	}
	if z := heightOver(s.Solid, complex(0, 0.8*s.Scale)); z != 1.6 {
		t.Errorf("a normal stands at the inflection, %g mm high", z)
	}

	// A circle's normals all end at its center; a segment from a point to
	// itself has no direction and no progress, and is not drawn.
	res := engine.Result{Rays: []engine.Ray{{Origin: engine.Vec{X: 1}, Direction: engine.Vec{X: 1}, Target: &engine.Vec{X: 1}}}}
	if l := constructionLines(engine.Request{Kind: "evolute"}, res, 0); len(l) != 0 {
		t.Errorf("a zero-length segment draws %+v", l)
	}
}

// A true gap of the source stays a gap: nothing spans it, at any height.
func TestClimbKeepsTrueGaps(t *testing.T) {
	q := climbCrossing(t, ClimbPartition, 0,
		climbLine("a", 0, 0.5, [2]float64{-20, 0}, [2]float64{-3, 0}),
		climbLine("b", 0.6, 1, [2]float64{3, 0}, [2]float64{20, 0}))
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	for x := -1.9; x <= 1.9; x += 0.1 {
		if z := heightOver(s.Solid, complex(x, 0.01)); z != 1.6 {
			t.Fatalf("the gap is %g mm high at %g", z, x)
		}
	}
}

// Six terraces: every height is a floor, a frame or one of the six, each
// landing is the one nearest the smooth climb, and the two ends keep their
// own heights.
func TestClimbTerraces(t *testing.T) {
	rises := []float64{1.2, 2.8, 4.4, 6, 7.6, 9.2}
	s := buildPlanar(t, climbCrossing(t, ClimbPartition, 6, climbLine("a", 0, 1, [2]float64{-20, 0}, [2]float64{20, 0})))
	soundMesh(t, s.Solid)
	for x := -19.9; x < 20; x += 0.37 {
		p := (x + 20) / 40
		want := 1.6 + rises[int(math.Round(p*5))]
		if z := heightOver(s.Solid, complex(x, 0.01)); math.Abs(z-want) > 1e-9 {
			t.Fatalf("%g of the way: %g mm, want %g", p, z, want)
		}
	}
	for i := 2; i < len(s.Solid.V); i += 3 {
		z := s.Solid.V[i] - 1.6
		if z != -1.6 && z != 0 && !slices.ContainsFunc(rises, func(r float64) bool { return math.Abs(r-z) < 1e-9 }) {
			t.Fatalf("a vertex at %g mm", z+1.6)
		}
	}
}

const climbTrials = 60

// The terraces' slabs, each a prism of its own for a filament of its own,
// stack into the terraced solid: their volumes and the floor's make its.
func TestClimbSlabsStackIntoTheTerraces(t *testing.T) {
	q := climbCrossing(t, ClimbPartition, 6,
		climbLine("a", 0, 1, [2]float64{-20, -3}, [2]float64{20, 2}), climbLine("b", 1, 0, [2]float64{-9, -20}, [2]float64{5, 20}))
	s := buildPlanar(t, q)
	plan := Plan{Clip: 28, Frame: 2, Outer: 30, Plaque: 30}
	var climbs []climbStroke
	for _, l := range q.Source.Polylines {
		a, b := complex(l.Points[0][0], l.Points[0][1]), complex(l.Points[1][0], l.Points[1][1])
		climbs = append(climbs, climbStroke{a, b, l.Climb[0], l.Climb[1]})
		plan.Strokes = append(plan.Strokes, Stroke{A: a, B: b, Straight: true, Half: 1})
	}
	g, err := Sample(plan, 0.2, 1.4, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	slabs, err := newClimbField(climbs, 1, 28, 30, 1.6, 1.2, 9.2, 6).slabs(g, 1.6, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if len(slabs) != 6 {
		t.Fatalf("%d slabs", len(slabs))
	}
	total, last := 1.6*topArea(s.Solid, 1.6)+1.6*topArea(slabs[0], slabs[0].top()), math.Inf(1)
	for i, m := range slabs {
		r := Check(m, DefaultLimits)
		if !r.Closed || !r.Oriented || r.SelfIntersections != 0 || r.Touching != 0 {
			t.Errorf("slab %d: %+v", i, r)
		}
		area := topArea(m, m.top())
		if area >= last {
			t.Errorf("slab %d overhangs the one below: %g mm² over %g", i, area, last)
		}
		last = area
		total += r.Volume
	}
	if math.Abs(total-s.Mesh.Volume) > 1e-6*total {
		t.Errorf("the slabs hold %g mm³, the solid %g", total, s.Mesh.Volume)
	}
}

func (m *Mesh) top() float64 {
	z := math.Inf(-1)
	for i := 2; i < len(m.V); i += 3 {
		z = math.Max(z, m.V[i])
	}
	return z
}

// Random tangles of climbing strokes, crossing, overlapping, sharing ends
// and nearly parallel, always make one closed, oriented solid free of
// crossings, as high as the direct maximum away from its walls.
func TestClimbRandomTangles(t *testing.T) {
	rng := rand.New(rand.NewPCG(767, 1))
	trials := climbTrials
	if raceDetector {
		trials = 4
	}
	for trial := range trials {
		var lines []PlanarPolyline
		at := func() [2]float64 { return [2]float64{rng.Float64()*36 - 18, rng.Float64()*36 - 18} }
		hub := at()
		for k := range 3 + rng.IntN(12) {
			a, b := at(), at()
			switch rng.IntN(4) {
			case 0:
				a = hub
			case 1: // on grid rows, where signs are rounding
				a[1] = math.Round(a[1]*5) / 5
				b[1] = a[1]
			}
			s0, s1 := rng.Float64(), rng.Float64()
			if rng.IntN(3) == 0 {
				s0, s1 = 0, 1
			}
			lines = append(lines, climbLine(fmt.Sprint(k), s0, s1, a, b))
		}
		levels := 0
		if trial%4 == 3 {
			levels = 6
		}
		q := climbCrossing(t, ClimbPartition, levels, lines...)
		q.Design.Simplify = trial%2 == 1
		s := buildPlanar(t, q)
		if r := s.Mesh; !r.Valid() {
			t.Errorf("trial %d: %d crossings, %d contacts", trial, r.SelfIntersections, r.Touching)
		}
		soundMesh(t, s.Solid)
		if levels != 0 {
			continue
		}
		filled := filledNear(s)
		// rises is the greatest direct height within d of x, and the least.
		truth := func(x complex128) float64 {
			h := 1.6
			for _, l := range lines {
				a, b := complex(l.Points[0][0], l.Points[0][1]), complex(l.Points[1][0], l.Points[1][1])
				u := math.Max(0, math.Min(1, dot(x-a, b-a)/dot(b-a, b-a)))
				if cmplx.Abs(x-a-complex(u, 0)*(b-a)) <= 1 {
					h = math.Max(h, 1.6+1.2+8*(l.Climb[0]+u*(l.Climb[1]-l.Climb[0])))
				}
			}
			return h
		}
		const h, n = 0.317, 165
		got := surface(s.Solid, h, n)
		bad, seen := 0, 0
		for j := range n {
			for i := range n {
				x := complex((float64(i)-(n-1)/2)*h, (float64(j)-(n-1)/2)*h)
				if cmplx.Abs(x) > 27 || filled(x) {
					continue
				}
				lo, hi := truth(x), truth(x)
				for k := range 12 {
					z := truth(x + cmplx.Rect(0.15, math.Pi*float64(k)/6))
					lo, hi = math.Min(lo, z), math.Max(hi, z)
				}
				if z := got[j*n+i]; z < lo-0.03 || z > hi+0.03 {
					bad++
				}
				seen++
			}
		}
		// Wedges narrower than a grid step are lost to sampling.
		if bad > seen/500 {
			t.Errorf("trial %d: %d of %d probes off", trial, bad, seen)
		}
	}
}

// Settings a climb refuses, each under its own field.
func TestClimbRefusals(t *testing.T) {
	base := func() PlanarSolidRequest {
		return climbCrossing(t, ClimbPartition, 0, climbLine("a", 0, 1, [2]float64{-20, 0}, [2]float64{20, 0}))
	}
	for _, c := range []struct {
		field string
		edit  func(*PlanarSolidRequest)
	}{
		{"climb.high", func(q *PlanarSolidRequest) { q.Climb.High = 0 }},
		{"climb.high", func(q *PlanarSolidRequest) { q.Climb.High = math.NaN() }},
		{"climb.method", func(q *PlanarSolidRequest) { q.Climb.Method = "swept" }},
		{"climb.levels", func(q *PlanarSolidRequest) { q.Climb.Levels = 1 }},
		{"climb.levels", func(q *PlanarSolidRequest) { q.Climb.Levels, q.Climb.Method = 6, ClimbSampled }},
		{"design.treatment", func(q *PlanarSolidRequest) { q.Design.Treatment = Recessed }},
		{"design.floor", func(q *PlanarSolidRequest) { q.Design.Floor = 0 }},
		{"design.faceDown", func(q *PlanarSolidRequest) { q.Design.FaceDown = true }},
		{"source.polylines.0.climb", func(q *PlanarSolidRequest) { q.Source.Polylines[0].Climb = &[2]float64{0, 1.5} }},
	} {
		q := base()
		c.edit(&q)
		_, err := BuildPlanarSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", c.field, err)
		}
	}
	q := crown(t, 0.25, true)
	st := study("2*cos(t)", "3*sin(t)", 0, 2*math.Pi)
	st.Kind = "pedal"
	q.Source.Studies[0] = raw(t, st)
	q.Climb = &Climb{High: 9.2}
	var fe *FieldError
	if _, err := BuildPlanarSolid(q, DefaultLimits); !errors.As(err, &fe) || fe.Field != "source.studies.0.kind" {
		t.Errorf("a pedal climbs: %v", err)
	}
}
