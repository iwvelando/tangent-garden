package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine"
)

// optic is a mirror, or a refracting face, worked out from angles alone: the
// curve and its tangent's direction from their closed forms, the outgoing ray
// by the law of reflection or by Snell's law, and a contact with the caustic
// where the rays beside it cross it. Nothing of it comes from the engine.
type optic struct {
	at    func(t float64) complex128
	along func(t float64) float64 // the tangent's direction
	lamp  *complex128             // nil for parallel light
	angle float64                 // the parallel light's direction
	eta   float64                 // n₁/n₂, or 0 for a mirror
}

func (o optic) incident(t float64) float64 {
	if o.lamp != nil {
		return cmplx.Phase(o.at(t) - *o.lamp)
	}
	return o.angle
}

// ray is the outgoing ray's start and unit direction, and whether a refracted
// one is totally reflected instead.
func (o optic) ray(t float64) (p, d complex128, reflected bool) {
	in, along := o.incident(t), o.along(t)
	p = o.at(t)
	mirror := cmplx.Rect(1, 2*along-in)
	if o.eta == 0 {
		return p, mirror, false
	}
	// The normal the light runs with, and the angles from it.
	normal := along + math.Pi/2
	from := math.Remainder(in-normal, 2*math.Pi)
	if math.Abs(from) > math.Pi/2 {
		normal += math.Pi
		from = math.Remainder(in-normal, 2*math.Pi)
	}
	sin := o.eta * math.Sin(from)
	if math.Abs(sin) > 1 {
		return p, mirror, true
	}
	return p, cmplx.Rect(1, normal+math.Asin(sin)), false
}

// contact is how far along the ray at t its neighbors cross it, behind the
// curve where negative: the mean of the crossings on either side, which errs
// by the square of their distance. It is infinite for a parallel ray and NaN
// for a totally reflected one.
func (o optic) contact(t float64) float64 {
	p, d, reflected := o.ray(t)
	if reflected {
		return math.NaN()
	}
	const step = 1e-5
	inverse := 0.0
	for _, s := range []float64{-step, step} {
		q, e, _ := o.ray(t + s)
		inverse += cross(d, e) / cross(q-p, e) / 2
	}
	if math.Abs(inverse) < 1e-7 {
		return math.Inf(1)
	}
	return 1 / inverse
}

func circleOptic(o optic) optic {
	o.at = func(t float64) complex128 { return cmplx.Rect(1, t) }
	o.along = func(t float64) float64 { return t + math.Pi/2 }
	return o
}

// opticStudy asks the engine for the same study.
func opticStudy(o optic, x, y string, lo, hi float64, lines int) engine.Request {
	st := study(x, y, lo, hi)
	st.Kind, st.Samples, st.Lines = "catacaustic", 801, lines
	if o.eta != 0 {
		st.Kind, st.NIncident, st.NTransmitted = "diacaustic", o.eta, 1
	}
	st.Source = engine.Source{Kind: "parallel", Angle: o.angle * 180 / math.Pi}
	if o.lamp != nil {
		st.Source = engine.Source{Kind: "point", Position: engine.Vec{X: real(*o.lamp), Y: imag(*o.lamp)}}
	}
	return st
}

func lit(t *testing.T, studies ...engine.Request) PlanarSolidRequest {
	t.Helper()
	kind := PlanarCurve
	if len(studies) > 1 {
		kind = PlanarEngraving
	}
	q := planarRequest(t, kind, studies...)
	q.Diameter = 160
	q.Roles = []string{RoleCurve, RoleConstruction, RoleConstructionLines}
	q.Climb = &Climb{High: 9.2}
	return q
}

type opticCase struct {
	name   string
	o      optic
	x, y   string
	lo, hi float64
	lines  int
	// What its rays do: real, virtual and totally reflected, at least.
	real, virtual, reflected int
}

func lamp(z complex128) *complex128 { return &z }

func opticCases() []opticCase {
	const turn = 2 * math.Pi
	parabola := optic{angle: -1.3,
		at:    func(t float64) complex128 { return complex(t, t*t/2) },
		along: func(t float64) float64 { return math.Atan2(t, 1) }}
	backwards := circleOptic(optic{eta: 1 / 1.5})
	backwards.at = func(t float64) complex128 { return cmplx.Rect(1, -t) }
	backwards.along = func(t float64) float64 { return -t - math.Pi/2 }
	return []opticCase{
		// Sunlight in a cup: the nephroid's half that light reaches.
		{"sunlit cup", circleOptic(optic{}), "cos(t)", "sin(t)", 0, turn, 48, 20, 20, 0},
		// A lamp off the cup's center folds the caustic into four cusps.
		{"lamp in a cup", circleOptic(optic{lamp: lamp(0.4 + 0.2i)}), "cos(t)", "sin(t)", 0, turn, 40, 40, 0, 0},
		{"oblique light on a parabola", parabola, "t", "t^2/2", -1.6, 1.6, 21, 15, 0, 0},
		{"light into glass", circleOptic(optic{eta: 1 / 1.5}), "cos(t)", "sin(t)", 0.55 * math.Pi, 1.45 * math.Pi, 25, 25, 0, 0},
		// The same face in water: a longer throw.
		{"light into water", circleOptic(optic{eta: 1 / 1.333}), "cos(t)", "sin(t)", 0.55 * math.Pi, 1.45 * math.Pi, 25, 25, 0, 0},
		{"the glass traced backwards", backwards, "cos(t)", "-sin(t)", 0.55 * math.Pi, 1.45 * math.Pi, 25, 25, 0, 0},
		// Out of glass through a round face: past the critical angle the
		// light stays in.
		{"light out of glass", circleOptic(optic{eta: 1.5}), "cos(t)", "sin(t)", -0.45 * math.Pi, 0.45 * math.Pi, 25, 13, 0, 10},
	}
}

// place maps the study's plane to the plaque, in millimeters.
func place(s *PlanarSolid) func(complex128) complex128 {
	return func(z complex128) complex128 {
		return (z - complex(s.Disk.X, s.Disk.Y)) * complex(s.Scale, 0)
	}
}

func param(c opticCase, k int) float64 {
	return c.lo + (c.hi-c.lo)*math.Round(float64(k)*800/float64(c.lines-1))/800
}

// causticTruth is the surface the case should have: its climbing rays, its
// real caustic, and everything that stays low.
func causticTruth(c opticCase, s *PlanarSolid) *crownTruth {
	mm := place(s)
	truth := &crownTruth{scale: s.Scale, clip: s.Clip, radius: s.Radius, low: 1.2, high: 9.2, floor: 1.6,
		level: func(s float64) float64 { return s },
		curve: map[[2]int][][2]complex128{}, evolute: map[[2]int][][2]complex128{}}
	put := func(b map[[2]int][][2]complex128, p, q complex128) {
		for i := -1; i <= 1; i++ {
			for j := -1; j <= 1; j++ {
				key := [2]int{int(math.Floor(real(p)/truthCell)) + i, int(math.Floor(imag(p)/truthCell)) + j}
				b[key] = append(b[key], [2]complex128{p, q})
			}
		}
	}
	// A low line, in pieces short enough for the buckets.
	low := func(p, d complex128, from, to float64) {
		for u := from; u < to; u += 0.5 {
			if a, b := p+d*complex(u, 0), p+d*complex(math.Min(u+0.5, to), 0); cmplx.Abs(a) < s.Clip+2 {
				put(truth.curve, a, b)
			}
		}
	}
	const n = 20000
	far := 4 * s.Radius
	var last *complex128
	for k := range n + 1 {
		t := c.lo + (c.hi-c.lo)*float64(k)/n
		if k < n {
			put(truth.curve, mm(c.o.at(t)), mm(c.o.at(t+(c.hi-c.lo)/n)))
		}
		p, d, _ := c.o.ray(t)
		reach := c.o.contact(t)
		if !(reach > 0) || math.IsInf(reach, 1) {
			last = nil
			continue
		}
		z := mm(p + d*complex(reach, 0))
		if cmplx.Abs(z) > s.Clip+5 {
			last = nil
			continue
		}
		if last != nil && cmplx.Abs(z-*last) < 2 {
			put(truth.evolute, *last, z)
		}
		last = &z
	}
	for k := range c.lines {
		t := param(c, k)
		p, d, _ := c.o.ray(t)
		from := mm(p)
		if reach := c.o.contact(t); reach > 0 && !math.IsInf(reach, 1) {
			truth.lines = append(truth.lines, [2]complex128{from, mm(p + d*complex(reach, 0))})
		} else {
			low(from, d, 0, far)
		}
		if c.o.lamp != nil {
			a := mm(*c.o.lamp)
			low(a, (from-a)/complex(cmplx.Abs(from-a), 0), 0, cmplx.Abs(from-a))
		} else {
			low(from, -cmplx.Rect(1, c.o.angle), 0, far)
		}
	}
	return truth
}

// Each ray climbs from the curve to where its neighbors really cross it, by
// crossings worked out apart from the engine; one whose neighbors cross it
// only behind the curve, or whose light is totally reflected, stays low and
// says so.
func TestCausticRaysClimbToTheirNeighborsCrossing(t *testing.T) {
	for _, c := range opticCases() {
		t.Run(c.name, func(t *testing.T) {
			q := lit(t, opticStudy(c.o, c.x, c.y, c.lo, c.hi, c.lines))
			q.Grid = 0.4
			s := buildPlanar(t, q)
			mm := place(s)
			r := s.ClimbReport
			if len(r.Lines) != c.lines || r.Omitted != 0 || len(r.Profiles) != c.lines*ClimbSamples {
				t.Fatalf("%d of %d rays listed, %d omitted, %d heights", len(r.Lines), c.lines, r.Omitted, len(r.Profiles))
			}
			climbing, behind, reflected := 0, 0, 0
			for k, l := range r.Lines {
				at := param(c, k)
				p, d, inside := c.o.ray(at)
				reach := c.o.contact(at)
				from := complex(l.From[0], l.From[1])
				if l.ID != fmt.Sprintf("m0/lines/%d", k) || cmplx.Abs(from-mm(p)) > 1e-6 {
					t.Fatalf("ray %d is %s, from %v, want %v", k, l.ID, from, mm(p))
				}
				slack := 1e-3 + 1e-5*math.Abs(reach*s.Scale)
				profile := r.Profiles[k*ClimbSamples : (k+1)*ClimbSamples]
				want := engine.ContactReal
				switch {
				case inside:
					want = engine.ContactReflected
					reflected++
				case reach < 0:
					want = engine.ContactVirtual
					behind++
					if math.Abs(l.Length+reach*s.Scale) > slack {
						t.Errorf("ray %d: its neighbors cross it %g mm behind, want %g", k, l.Length, -reach*s.Scale)
					}
				default:
					climbing++
					if to := complex(l.To[0], l.To[1]); cmplx.Abs(to-mm(p+d*complex(reach, 0))) > slack || math.Abs(l.Length-reach*s.Scale) > slack {
						t.Errorf("ray %d ends at %v, %g mm along, want %v, %g", k, to, l.Length, mm(p+d*complex(reach, 0)), reach*s.Scale)
					}
				}
				if l.Contact != want {
					t.Errorf("ray %d: contact %q, want %q", k, l.Contact, want)
				}
				if want == engine.ContactReal {
					if z := profile[ClimbSamples-1]; z != 0 && math.Abs(z-10.8) > 1e-9 {
						t.Errorf("ray %d meets the caustic %g mm high", k, z)
					}
					continue
				}
				// A low ray is listed along the way it shows, forward to the
				// disk's edge.
				to := complex(l.To[0], l.To[1])
				if n := cmplx.Abs(to - from); n == 0 || math.Abs(cross(to-from, d))/n > 1e-6 || dot(to-from, d) < 0 {
					t.Errorf("low ray %d runs from %v to %v, not along %v", k, from, to, d)
				}
				if cmplx.Abs(from) >= s.Clip {
					continue
				}
				if e := cmplx.Abs(to); math.Abs(e-s.Clip) > 1e-6 {
					t.Errorf("low ray %d ends %g mm from the center, the disk %g", k, e, s.Clip)
				}
				for i, z := range profile {
					if z < 2.8-1e-9 {
						t.Errorf("low ray %d is %g mm high at %d of its way", k, z, i)
						break
					}
				}
			}
			if climbing < c.real || behind < c.virtual || reflected < c.reflected {
				t.Errorf("%d climb, %d behind, %d reflected", climbing, behind, reflected)
			}
			// What each role rises between, whichever ray comes first.
			want := []ClimbRole{{RoleCurve, 2.8, 2.8}, {RoleConstruction, 10.8, 10.8}, {RoleConstructionLines, 2.8, 10.8}, {"frame", 2.8, 2.8}}
			for _, w := range want {
				found := false
				for _, g := range r.Roles {
					found = found || g.Role == w.Role && math.Abs(g.From-w.From) < 1e-9 && math.Abs(g.To-w.To) < 1e-9
				}
				if !found {
					t.Errorf("no role %+v in %+v", w, r.Roles)
				}
			}
			// The count of those that stay low is a note, with why.
			if behind+reflected == 0 {
				for _, k := range s.Checks {
					if k.ID == "climb-low" {
						t.Errorf("a note of low rays: %+v", k)
					}
				}
			} else if k := planarCheck(t, s, "climb-low"); k.Required || k.Value != float64(behind+reflected) ||
				!strings.Contains(k.Detail, fmt.Sprintf("%d of %d rays", behind+reflected, c.lines)) {
				t.Errorf("note %+v", k)
			}
		})
	}
}

// The saved solid is the one the optics call for: at every probe the highest
// of the rays, the real caustic and the low lines, and nothing at the top but
// the caustic. So no wall joins the caustic across a gap, where its rays turn
// parallel, pass behind the curve or are totally reflected.
func TestCausticReliefMatchesTheOptics(t *testing.T) {
	for _, c := range opticCases() {
		t.Run(c.name, func(t *testing.T) {
			s := buildPlanar(t, lit(t, opticStudy(c.o, c.x, c.y, c.lo, c.hi, c.lines)))
			soundMesh(t, s.Solid)
			saved, info, err := Read3MF(s.Package)
			if err != nil || len(info.Objects) != 1 {
				t.Fatalf("%d bodies saved: %v", len(info.Objects), err)
			}
			truth := causticTruth(c, s)
			p := truth.probe(saved, func(complex128) bool { return false })
			t.Logf("%+v", p)
			if p.probes < 80000 || p.probes-p.level > p.probes/200 || p.moved > p.probes/1000 {
				t.Errorf("%d of %d probes off the optics, %d past 0.1 mm", p.probes-p.level, p.probes, p.moved)
			}
			if p.rms > 0.003 {
				t.Errorf("heights off by %g mm", p.rms)
			}
			const h, n = 0.1903, 841
			top, crest := surface(saved, h, n), 0
			for k, z := range top {
				if z < 10.79 {
					continue
				}
				crest++
				x := complex((float64(k%n)-(n-1)/2)*h, (float64(k/n)-(n-1)/2)*h)
				if d := truthDistance(truth.evolute, x); d > 1+0.25 {
					t.Fatalf("%v stands at the top, %g mm from the caustic", x, d)
				}
			}
			if crest < 1000 {
				t.Errorf("%d points of crest", crest)
			}
		})
	}
}

// A part of the drawing keeps each ray's own climb: cut anywhere, it stands
// where the whole ray does.
func TestCausticCropKeepsTheWholeRay(t *testing.T) {
	c := opticCases()[3]
	for _, d := range []PlanarDisk{{X: -0.4, Radius: 0.5}, {X: 0.9, Y: 0.1, Radius: 0.7}} {
		q := lit(t, opticStudy(c.o, c.x, c.y, c.lo, c.hi, c.lines))
		q.Disk = &d
		s := buildPlanar(t, q)
		soundMesh(t, s.Solid)
		p := causticTruth(c, s).probe(s.Solid, func(complex128) bool { return false })
		if p.probes-p.level > p.probes/200 || p.rms > 0.003 {
			t.Errorf("%+v: %+v", d, p)
		}
		for k, l := range s.ClimbReport.Lines {
			if want := c.o.contact(param(c, k)) * s.Scale; math.Abs(l.Length-want) > 1e-3*want {
				t.Errorf("ray %d is %g mm long, want %g", k, l.Length, want)
			}
		}
	}
}

// Sources at the edge of what climbs. Each builds one sound solid.
func TestCausticDegenerateSources(t *testing.T) {
	const turn = 2 * math.Pi
	sun := circleOptic(optic{})
	build := func(t *testing.T, q PlanarSolidRequest) *PlanarSolid {
		t.Helper()
		s := buildPlanar(t, q)
		soundMesh(t, s.Solid)
		return s
	}
	t.Run("grazing", func(t *testing.T) {
		// The second and fourth of five rays graze the cup, where the caustic
		// meets it: their climb has all but no length.
		s := build(t, lit(t, opticStudy(sun, "cos(t)", "sin(t)", 0, turn, 5)))
		if top := s.Mesh.Max[2]; math.Abs(top-10.8) > 1e-9 {
			t.Errorf("top %g", top)
		}
	})
	t.Run("grazing glass", func(t *testing.T) {
		glass := circleOptic(optic{eta: 1 / 1.5})
		s := build(t, lit(t, opticStudy(glass, "cos(t)", "sin(t)", 0, turn, 5)))
		unsettled := 0
		for _, l := range s.ClimbReport.Lines {
			if l.Contact == engine.ContactUnsettled {
				unsettled++
			}
		}
		if k := planarCheck(t, s, "climb-low"); unsettled != 2 || !strings.Contains(k.Detail, "2 ") {
			t.Errorf("%d unsettled rays: %+v", unsettled, k)
		}
	})
	t.Run("inflection", func(t *testing.T) {
		// y = t³ lit from above: rising light for t > 0, spreading for t < 0,
		// and between them one ray whose neighbors run parallel.
		s := build(t, lit(t, opticStudy(optic{angle: -math.Pi / 2}, "t", "t^3", -1, 1, 21)))
		l := s.ClimbReport.Lines
		if len(l) != 21 || l[10].Contact != engine.ContactParallel || l[9].Contact != engine.ContactVirtual || l[20].Contact != engine.ContactReal {
			t.Errorf("rays %+v", l)
		}
		if k := planarCheck(t, s, "climb-low"); k.Value != 11 || !strings.Contains(k.Detail, "parallel") || !strings.Contains(k.Detail, "behind") {
			t.Errorf("note %+v", k)
		}
	})
	t.Run("focus", func(t *testing.T) {
		// A lamp at one focus of an ellipse sends every ray to the other: the
		// caustic is a point, and the rays a cone.
		s := build(t, lit(t, opticStudy(optic{lamp: lamp(0.75)}, "1.25*cos(t)", "sin(t)", 0, turn, 32)))
		if z := heightOver(s.Solid, place(s)(-0.75)); math.Abs(z-10.8) > 1e-6 {
			t.Errorf("the focus stands at %g mm", z)
		}
	})
	t.Run("a contact out of reach", func(t *testing.T) {
		// A hollow of radius 10¹⁰ focuses sunlight 5·10⁹ away: too far to
		// place, and as good as parallel. The ray is drawn, low, not lost;
		// beside it a cup's rays climb.
		flat := opticStudy(optic{angle: -math.Pi / 2}, "t", "t^2/2e10", -1, 1, 3)
		cup := opticStudy(sun, "cos(t)", "sin(t)", 0, turn, 8)
		s := build(t, lit(t, cup, flat))
		seen := 0
		for _, l := range s.ClimbReport.Lines {
			if strings.HasPrefix(l.ID, "m1/") {
				seen++
				if l.Contact != engine.ContactParallel || l.Length != 0 {
					t.Errorf("%+v", l)
				}
			}
		}
		if seen != 3 {
			t.Errorf("%d of 3 rays listed", seen)
		}
	})
}

// Nothing rises where no ray has a real contact, and Heights says so with
// what became of the rays. Without the rays or the caustic there is nothing
// to say.
func TestCausticWithNoRealContactIsRefused(t *testing.T) {
	for _, c := range []struct {
		name string
		st   engine.Request
		says []string
	}{
		{"sunlight on the outside of a cup", opticStudy(circleOptic(optic{}), "cos(t)", "sin(t)", 0.6*math.Pi, 1.4*math.Pi, 9), []string{"All 9 would meet their neighbors only behind the curve."}},
		{"a straight mirror", opticStudy(optic{angle: -1}, "t", "t/3", -1, 1, 9), []string{"All 9 run parallel to their neighbors."}},
		{"glass out through a hollow", opticStudy(circleOptic(optic{eta: 1.5}), "cos(t)", "sin(t)", 0.55*math.Pi, 1.45*math.Pi, 41), []string{"Of 41 rays, ", "behind the curve", "totally reflected"}},
	} {
		_, err := BuildPlanarSolid(lit(t, c.st), DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "climb" {
			t.Errorf("%s: %v", c.name, err)
			continue
		}
		for _, w := range c.says {
			if !strings.Contains(fe.Message, w) {
				t.Errorf("%s: %q does not say %q", c.name, fe.Message, w)
			}
		}
		q := lit(t, c.st)
		q.Roles = []string{RoleCurve}
		if _, err := BuildPlanarSolid(q, DefaultLimits); err != nil {
			t.Errorf("%s: the curve alone: %v", c.name, err)
		}
	}
}

// The caustic without its rays rises, and an evolute with no center to rise to
// still builds, at its low rise.
func TestCausticAloneRises(t *testing.T) {
	q := lit(t, opticStudy(circleOptic(optic{}), "cos(t)", "sin(t)", 0, 2*math.Pi, 24))
	q.Roles = []string{RoleConstruction}
	if s := buildPlanar(t, q); math.Abs(s.Mesh.Max[2]-10.8) > 1e-9 {
		t.Errorf("the caustic alone is %g mm high", s.Mesh.Max[2])
	}
	line := study("t", "t/3", -1, 1)
	s := buildPlanar(t, lit(t, line))
	if s.Mesh.Max[2] != 2.8 {
		t.Errorf("a straight line's plaque is %g mm high", s.Mesh.Max[2])
	}
}

// Landings cut a ray's climb as they do a normal's, and an engraving's
// members climb together, the low ones beside them.
func TestCausticLandingsAndEngravings(t *testing.T) {
	sun := circleOptic(optic{})
	q := lit(t, opticStudy(sun, "cos(t)", "sin(t)", 0, 2*math.Pi, 24))
	q.Climb.Levels = 5
	s := buildPlanar(t, q)
	soundMesh(t, s.Solid)
	if n := len(s.ClimbReport.Landings); n != 5 {
		t.Errorf("%d landings", n)
	}
	if len(s.ClimbReport.Smooth) != len(s.ClimbReport.Profiles) || len(s.ClimbReport.Lines) != 24 {
		t.Errorf("%d smooth heights, %d heights, %d rays", len(s.ClimbReport.Smooth), len(s.ClimbReport.Profiles), len(s.ClimbReport.Lines))
	}
	low := opticStudy(sun, "cos(t)", "sin(t)", 0.6*math.Pi, 1.4*math.Pi, 9)
	s = buildPlanar(t, lit(t, opticStudy(sun, "cos(t)", "sin(t)", -1, 1, 9), low))
	soundMesh(t, s.Solid)
	if k := planarCheck(t, s, "climb-low"); k.Value != 9 {
		t.Errorf("%+v", k)
	}
}

// The flat relief of a caustic is what it was: every ray as far as before, at
// one height, with nothing said of climbing.
func TestCausticFlatReliefIsUnchanged(t *testing.T) {
	q := lit(t, opticStudy(circleOptic(optic{}), "cos(t)", "sin(t)", 0, 2*math.Pi, 48))
	q.Climb = nil
	s := buildPlanar(t, q)
	if s.ClimbReport != nil || s.Mesh.Max[2] != s.Levels.Plan {
		t.Errorf("a flat relief %g mm high with a climb %+v", s.Mesh.Max[2], s.ClimbReport)
	}
	for _, k := range s.Checks {
		if strings.HasPrefix(k.ID, "climb") {
			t.Errorf("%+v", k)
		}
	}
}

// The caustic climb's evidence (#772), not part of the suite:
//
//	CLIMB_REPORT=1 CLIMB_OUT=<dir> go test ./physical -run TestCausticReport -v
//
// It prints each case's agreement with the optics and its cost, and writes
// its package with the caustic's own points, for scripts/climb-slices.mjs.
func TestCausticReport(t *testing.T) {
	if os.Getenv("CLIMB_REPORT") == "" {
		t.Skip("set CLIMB_REPORT=1")
	}
	out := os.Getenv("CLIMB_OUT")
	for _, c := range opticCases() {
		q := lit(t, opticStudy(c.o, c.x, c.y, c.lo, c.hi, c.lines))
		q.Design.Simplify = true
		start := time.Now()
		s := buildPlanar(t, q)
		took := time.Since(start).Seconds()
		truth := causticTruth(c, s)
		p := truth.probe(s.Solid, filledNear(s))
		fmt.Printf("%-28s validated %-5v %6d triangles %5.2f s  rms %.1e mm  %d of %d probes off\n", c.name, s.Validated, len(s.Solid.T)/3, took, p.rms, p.probes-p.level, p.probes)
		if out == "" {
			continue
		}
		// The crest inside the disk, every 0.03 mm or so, and where it turns
		// back on itself, begins or ends.
		var crest, marks [][2]float64
		mm := place(s)
		const n = 200000
		var before, last *complex128
		put := func(z complex128) [2]float64 { return [2]float64{real(z), imag(z)} }
		for k := range n + 1 {
			at := c.lo + (c.hi-c.lo)*float64(k)/n
			reach := c.o.contact(at)
			var here *complex128
			if reach > 0 && !math.IsInf(reach, 1) {
				p, d, _ := c.o.ray(at)
				if z := mm(p + d*complex(reach, 0)); cmplx.Abs(z) < s.Clip {
					here = &z
				}
			}
			switch {
			case here == nil && last != nil:
				marks = append(marks, put(*last))
			case here != nil && last == nil:
				marks = append(marks, put(*here))
			case here != nil && before != nil && dot(*here-*last, *last-*before) < 0:
				marks = append(marks, put(*last))
			}
			if here != nil && (len(crest) == 0 || cmplx.Abs(*here-complex(crest[len(crest)-1][0], crest[len(crest)-1][1])) > 0.03) {
				crest = append(crest, put(*here))
			}
			before, last = last, here
		}
		if last != nil {
			marks = append(marks, put(*last))
		}
		name := strings.ReplaceAll(c.name, " ", "-")
		b, err := json.Marshal(map[string]any{"crest": crest, "marks": marks})
		if err == nil {
			err = os.WriteFile(filepath.Join(out, name+".crest.json"), b, 0o644)
		}
		if err == nil {
			err = os.WriteFile(filepath.Join(out, name+".3mf"), s.Package, 0o644)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
}
