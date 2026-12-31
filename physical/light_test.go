package physical

import (
	"encoding/json"
	"math"
	"math/cmplx"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine3"
)

// flatGlass lets parallel light fall straight down through a flat square interface
// between like media onto z = −1: a uniform beam, 1 everywhere it lands, over x0 ≤ x ≤ x1
// and y0 ≤ y ≤ y1.
func flatGlass(x0, x1, y0, y1 float64) *ReceiverSource {
	return &ReceiverSource{
		Surface: engine3.SurfaceRequest{Kind: "paraboloid", UMin: x0, UMax: x1, VMin: y0, VMax: y1, USamples: 24, VSamples: 24, Curves: 3},
		Rays: engine3.RaysRequest{Interaction: "refract", N1: 1, N2: 1, Light: "parallel", Elevation: -90, Length: 1,
			Receiver: engine3.ReceiverRequest{Plane: "z", At: -1, Size: 2, Bins: 32}},
	}
}

// monkeyGlass is A deltoid of light beneath a monkey saddle, and domeGlass A glass dome's
// luminous ring, close up (web/spatial/presets.ts).
func monkeyGlass() *ReceiverSource {
	s := flatGlass(-.5, .5, -.5, .5)
	s.Surface.Kind, s.Surface.A, s.Surface.USamples, s.Surface.VSamples = "monkey", 1.2, 120, 120
	s.Rays.N2 = 1.5
	s.Rays.Receiver = engine3.ReceiverRequest{Plane: "z", At: -1.6, Size: 1.2, Bins: 960, Refine: 2}
	return s
}

func domeGlass() *ReceiverSource {
	s := flatGlass(0, 2*math.Pi, .6, math.Pi/2)
	s.Surface.Kind, s.Surface.A, s.Surface.B, s.Surface.C, s.Surface.USamples, s.Surface.VSamples = "ellipsoid", 1.5, 1.5, 1.5, 150, 60
	s.Rays.N2 = 1.5
	s.Rays.Receiver = engine3.ReceiverRequest{Plane: "z", At: -1.9, Size: .5, Bins: 64, Refine: 2, RefineView: true}
	return s
}

func lightRequest(s *ReceiverSource, l Light) PlanarSolidRequest {
	if l.High == 0 {
		l.High = 5
	}
	if l.Blur == 0 {
		l.Blur = 1.5
	}
	if l.Transfer == "" {
		l.Transfer = LightLinear
	}
	return PlanarSolidRequest{
		Source:   PlanarSource{Kind: PlanarReceiver, Name: "Light", Receiver: s},
		Diameter: 120, Design: Design{Treatment: Raised, Line: 2, Floor: 1.6, Relief: 1.2}, Profile: DefaultProfiles()[0], Light: &l,
	}
}

func builtLight(t testing.TB, q PlanarSolidRequest) *PlanarSolid {
	t.Helper()
	s, err := BuildPlanarSolid(q, PlanarLimits(q))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// tallAt is heightsOf with the triangles found by where they lie, for tests that ask of
// many places.
func tallAt(m *Mesh) func(x complex128) (float64, bool) {
	const cell = 2.0
	where := map[[2]int][]int{}
	at := func(v float64) int { return int(math.Floor(v / cell)) }
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		if (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]) <= 0 {
			continue // upright, or the bottom
		}
		for u := at(min(a[0], b[0], c[0])); u <= at(max(a[0], b[0], c[0])); u++ {
			for v := at(min(a[1], b[1], c[1])); v <= at(max(a[1], b[1], c[1])); v++ {
				where[[2]int{u, v}] = append(where[[2]int{u, v}], i)
			}
		}
	}
	return func(x complex128) (float64, bool) {
		near := &Mesh{V: m.V}
		for _, i := range where[[2]int{at(real(x)), at(imag(x))}] {
			near.T = append(near.T, m.T[i:i+3]...)
		}
		return heightsOf(near)(x)
	}
}

// say is a report without its places.
func say(r *LightReport) string {
	b, _ := json.Marshal(r)
	return string(b)
}

// A uniform beam stands level at the height its irradiance asks for, by either transfer,
// and the light it brings is accounted for to the last unit, on the plaque and off it.
func TestLightUniform(t *testing.T) {
	for _, c := range []struct {
		name string
		l    Light
		want float64
	}{
		{"linear", Light{Full: 2, Levels: 4}, 1.6 + 5*.5},
		{"logarithm", Light{Transfer: LightLog, Contrast: .25, Full: 4, Levels: 4}, 1.6 + 5*math.Log(5)/math.Log(17)},
		{"by itself", Light{Transfer: LightLog, Levels: 4}, 1.6 + 5},
		{"wide", Light{Full: 2, Levels: 4, Blur: 9}, 1.6 + 5*.5},
	} {
		s := builtLight(t, lightRequest(flatGlass(-1.5, 1.5, -1.5, 1.5), c.l))
		z := tallAt(s.Solid)
		for _, x := range []complex128{0, 30 + 20i, -50i, 58, -41 + 41i} {
			if got, ok := z(x); !ok || math.Abs(got-c.want) > .01 {
				t.Fatalf("%s at %v: %v mm, want %v", c.name, x, got, c.want)
			}
		}
		if !s.Validated {
			t.Fatalf("%s: %+v", c.name, s.Checks)
		}
		r := s.LightReport
		if math.Abs(r.Peak-1) > .002 || r.Dark != 0 || r.Unresolved != 0 || r.Point {
			t.Fatalf("%s: %s", c.name, say(r))
		}
		// 57 mm is a radius of 1, and the beam is 9 across the plane.
		if want := math.Pi * 3600 / (57 * 57); math.Abs(r.Emitted-9) > 1e-9 || math.Abs(r.On-want) > .01*want {
			t.Fatalf("%s: %v of %v on the plaque, want %v of 9", c.name, r.On, r.Emitted, want)
		}
		if got := r.On + r.Past + r.Away + r.Total + r.Edge; math.Abs(got-r.Emitted) > 1e-9*r.Emitted || r.Past <= 0 {
			t.Fatalf("%s: %v accounted of %v", c.name, got, r.Emitted)
		}
	}
}

// Before any transfer the plaque's bins hold what the study's own receiver counts over
// the same window, and all that is lost is what it loses.
func TestLightIsTheStudys(t *testing.T) {
	for name, src := range map[string]*ReceiverSource{"deltoid": monkeyGlass(), "ring": domeGlass()} {
		out, err := engine3.Compute(engine3.Request{Format: "rays", Surface: src.Surface, Rays: src.Rays})
		if err != nil {
			t.Fatal(err)
		}
		g := out.Rays.Receiver
		l := &Light{High: 5, Blur: 1, Transfer: LightLinear, Levels: 6}
		q := lightRequest(src, *l)
		q.Grid = .15
		read, err := l.light(&q, 60, 57, nil)
		if err != nil {
			t.Fatal(err)
		}
		f := read.field
		if f.Disk != (PlanarDisk{Radius: src.Rays.Receiver.Size / 2}) || !read.auto {
			t.Fatalf("%s: %+v", name, f.Disk)
		}
		// Of the same disk, by the bins' middles.
		held, want := 0.0, 0.0
		for k, v := range f.Flux {
			if f.Holds(k%f.Side, k/f.Side) {
				held += v
			}
		}
		bin := g.Size / float64(len(g.Irradiance))
		r := 60 / f.Scale
		for a, column := range g.Irradiance {
			for b, e := range column {
				if math.Hypot(-g.Size/2+(float64(a)+.5)*bin, -g.Size/2+(float64(b)+.5)*bin) <= r {
					want += e * bin * bin
				}
			}
		}
		// The disk reaches 5% past the window's sides, where the study has no bins; the
		// ring's light is all inside, and the deltoid's is told by the sum of all.
		if name == "ring" && math.Abs(held-want) > 2e-3*want {
			t.Fatalf("%s: %v on the plaque, the study's %v", name, held, want)
		}
		if math.Abs(f.On-held) > 1e-12 {
			t.Fatalf("%s: %v on, %v held", name, f.On, held)
		}
		if math.Abs(f.Emitted-g.Emitted) > 1e-3*g.Emitted || math.Abs(f.On+f.Past-g.Received-g.Outside) > 1e-3*g.Emitted {
			t.Fatalf("%s: %v emitted, %v landed, the study's %v, %v", name, f.Emitted, f.On+f.Past, g.Emitted, g.Received+g.Outside)
		}
	}
}

// A mark that no turn or mirror takes to itself: a small beam up and to the right on the
// receiver's own axes. It stands there on the plaque seen from the normal's side, on
// every plane and however it is turned, and to the left seen from the other.
func TestLightHandedness(t *testing.T) {
	src := flatGlass(.5, .7, .2, .3)
	src.Rays.Azimuth, src.Rays.Elevation = 20, -60
	for _, c := range []struct {
		plane    string
		at, tilt float64
	}{{"z", -1, 0}, {"z", -1, 25}, {"x", 1.2, 0}, {"x", 1.2, 30}, {"y", .8, 0}, {"y", .8, -20}} {
		for _, back := range []bool{false, true} {
			s := *src
			s.Rays.Receiver = engine3.ReceiverRequest{Plane: c.plane, At: c.at, Size: 8, Bins: 16, Tilt: c.tilt}
			r := builtLight(t, lightRequest(&s, Light{Blur: 2, Levels: 6, Back: back}))
			// The middle of what stands.
			z := tallAt(r.Solid)
			var x complex128
			sum := 0.0
			for i := -58.0; i <= 58; i++ {
				for j := -58.0; j <= 58; j++ {
					if h, ok := z(complex(i, j)); ok {
						x, sum = x+complex((h-1.6)*i, (h-1.6)*j), sum+h-1.6
					}
				}
			}
			x /= complex(sum, 0)
			f := r.LightReport
			if d := cross3(f.Right, f.Up); dist3(d, f.Normal) > 1e-12 {
				t.Fatalf("%s: right × up is %v, not %v", c.plane, d, f.Normal)
			}
			at := func(k float64, a, b engine3.Vec3) engine3.Vec3 {
				return engine3.Vec3{X: a.X + k*b.X, Y: a.Y + k*b.Y, Z: a.Z + k*b.Z}
			}
			got := at(imag(x)/r.Scale, at(real(x)/r.Scale, f.Center, f.Right), f.Up)
			// The ray through the patch's middle, on the plane.
			az, el := 20*math.Pi/180, -60*math.Pi/180
			dir := engine3.Vec3{X: math.Cos(el) * math.Cos(az), Y: math.Cos(el) * math.Sin(az), Z: math.Sin(el)}
			mark := engine3.Vec3{X: .6, Y: .25}
			from := at(-1, f.Center, mark)
			want := at(dot3(from, f.Normal)/dot3(dir, f.Normal), mark, dir)
			if dist3(got, want) > .02 {
				t.Fatalf("%s turned %v°, back %v: the mark stands at %v, want %v", c.plane, c.tilt, back, got, want)
			}
			if side := dot3(f.Normal, unitAxis(c.plane)); (side < 0) != back {
				t.Fatalf("%s back %v: raised toward %v", c.plane, back, f.Normal)
			}
		}
	}
}

func dot3(a, b engine3.Vec3) float64 { return a.X*b.X + a.Y*b.Y + a.Z*b.Z }
func cross3(a, b engine3.Vec3) engine3.Vec3 {
	return engine3.Vec3{X: a.Y*b.Z - a.Z*b.Y, Y: a.Z*b.X - a.X*b.Z, Z: a.X*b.Y - a.Y*b.X}
}
func dist3(a, b engine3.Vec3) float64 {
	d := engine3.Vec3{X: a.X - b.X, Y: a.Y - b.Y, Z: a.Z - b.Z}
	return math.Sqrt(dot3(d, d))
}
func unitAxis(p string) engine3.Vec3 {
	return map[string]engine3.Vec3{"x": {X: 1}, "y": {Y: 1}, "z": {Z: 1}}[p]
}

// The plaque's center is its disk's, to rounding, wherever the disk is, whichever way the
// plane is turned and from either side, though the bins stand off it; and the light at a
// place of the study is the same from both.
func TestLightCropsAboutItsDisk(t *testing.T) {
	src := monkeyGlass()
	src.Rays.Receiver.C1, src.Rays.Receiver.C2, src.Rays.Receiver.Tilt = .1, -.05, 20
	var from [2]*LightField
	for k, back := range []bool{false, true} {
		l := &Light{High: 5, Blur: 2, Transfer: LightLinear, Levels: 5, Back: back}
		q := lightRequest(src, *l)
		q.Grid = .3
		own, err := l.light(&q, 60, 57, nil)
		if err != nil {
			t.Fatal(err)
		}
		if own.disk != (PlanarDisk{X: .1, Y: -.05, Radius: .6}) {
			t.Fatalf("the window's disk is %+v", own.disk)
		}
		q.Disk = &PlanarDisk{X: -.05, Y: .02, Radius: .3}
		read, err := l.light(&q, 60, 57, nil)
		if err != nil {
			t.Fatal(err)
		}
		f := read.field
		from[k] = f
		// (−.05, .02) from the window's center, on the turned axes.
		sin, cos := math.Sincos(20 * math.Pi / 180)
		want := engine3.Vec3{X: -.05, Y: -.05 + .07*cos, Z: -1.6 + .07*sin}
		if dist3(f.Center, want) > 1e-12 {
			t.Fatalf("back %v: the center is %v, want %v", back, f.Center, want)
		}
	}
	a, b := from[0].irradiance(from[0].Flux, 2, .3, 401), from[1].irradiance(from[1].Flux, 2, .3, 401)
	most := 0.0
	for x := -50.0; x <= 50; x += 3.1 {
		for y := -50.0; y <= 50; y += 2.7 {
			v, w := a.between(complex(x, y)), b.between(complex(-x, y))
			if most = math.Max(most, v); math.Abs(v-w) > .05 {
				t.Fatalf("at %v, %v: %v from the front, %v from behind", x, y, v, w)
			}
		}
	}
	if most < 5 {
		t.Fatalf("at most %v", most)
	}
}

// Under a wide blur a draft's fine bins are taken together, which moves nothing.
func TestLightTakesBinsTogether(t *testing.T) {
	f, err := collectLight(monkeyGlass(), PlanarDisk{Radius: .6}, 60, 95, .3, 79, 1, offMiddle(.3), 4, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	if binSteps(9, .3) != 5 {
		t.Fatalf("%d bins together", binSteps(9, .3))
	}
	together := f.irradiance(f.Flux, 9, .3, 401)
	each := spreadBins(func(b int) float64 { return f.Flux[b] }, f.Side, f.Bin, f.Off, 9, .3, 401, f.Scale*f.Scale)
	peak := slices.Max(each.rho)
	for x := -55.0; x <= 55; x += 5 {
		for y := -55.0; y <= 55; y += 5 {
			if a, b := together.between(complex(x, y)), each.between(complex(x, y)); math.Abs(a-b) > .01*peak {
				t.Fatalf("at %v, %v: %v together, %v apart (peak %v)", x, y, a, b, peak)
			}
		}
	}
}

// The dome's ring stands where its rim's rays land, by Snell's law written out: the
// caustic's own circle, brightest at its edge and with nothing past it.
func TestLightRing(t *testing.T) {
	s := builtLight(t, lightRequest(domeGlass(), Light{Blur: 1, Levels: 6}))
	// The farthest from the axis any ray lands on the plane.
	far := 0.0
	for v := .6; v < math.Pi/2; v += 1e-5 {
		x, h := 1.5*math.Cos(v), 1.5*math.Sin(v)
		in := math.Pi/2 - v // from the normal
		out := math.Asin(math.Sin(in) / 1.5)
		far = math.Max(far, math.Abs(x-(h+1.9)*math.Tan(in-out)))
	}
	far *= s.Scale
	z := tallAt(s.Solid)
	for _, a := range []float64{0, .7, 2, 4.4} {
		best, at := 0.0, 0.0
		for r := 20.0; r < 58; r += .05 {
			if h, _ := z(cmplx.Rect(r, a)); h > best {
				best, at = h, r
			}
		}
		if at > far || at < far-1 {
			t.Fatalf("toward %v the ring stands %v mm out, the light ends at %v", a, at, far)
		}
		if h, _ := z(cmplx.Rect(far+1.5, a)); h != 1.6 {
			t.Fatalf("%v mm out stands at %v", far+1.5, h)
		}
	}
	if s.LightReport.Dark < .1 {
		t.Fatalf("%v dark", s.LightReport.Dark)
	}
}

// Heights mean the same under finer bins, finer sampling and a closer crop, each changed
// alone, once full height is chosen.
func TestLightMeansTheSame(t *testing.T) {
	src := monkeyGlass()
	// Several beams, away from where the light is cut off.
	base := Light{Transfer: LightLog, Contrast: 1, Full: 12, Levels: 5, Blur: 2}
	q := lightRequest(src, base)
	q.Grid = .3
	was := builtLight(t, q)
	at := []complex128{0, 10i, 12 - 8i, -20 + 5i, 30, -6 - 25i, 25 + 20i}
	heights := func(s *PlanarSolid, k float64) []float64 {
		z := tallAt(s.Solid)
		out := make([]float64, len(at))
		for i, x := range at {
			h, ok := z(x * complex(k, 0))
			if !ok {
				t.Fatalf("nothing at %v", x)
			}
			out[i] = h
		}
		return out
	}
	want := heights(was, 1)
	if slices.Max(want)-slices.Min(want) < 1 {
		t.Fatalf("a flat place says nothing: %v", want)
	}
	alike := func(name string, got []float64) {
		for i := range got {
			if math.Abs(got[i]-want[i]) > .05 {
				t.Fatalf("%s: %v mm at %v, was %v", name, got[i], at[i], want[i])
			}
		}
	}
	fine := q
	fine.Grid = .15
	alike("bins", heights(builtLight(t, fine), 1))
	deep := q
	l := base
	l.High, l.Levels = 5, 7
	src2 := *src
	src2.Surface.USamples, src2.Surface.VSamples = 60, 60
	deep.Source.Receiver, deep.Light = &src2, &l
	alike("sampling", heights(builtLight(t, deep), 1))
	// Half the disk: twice the scale, so twice the blur is the same patch of light.
	crop := q
	l2 := base
	l2.High, l2.Blur = 5, 4
	crop.Light, crop.Disk = &l2, &PlanarDisk{Radius: .3}
	at = at[:4]
	alike("crop", heights(builtLight(t, crop), 2))
}

// Terraces take the nearest of even heights, on whole layers, and a tie the higher.
func TestLightInTerraces(t *testing.T) {
	q := lightRequest(flatGlass(-1.5, 1.5, -1.5, 1.5), Light{Full: 2, Levels: 4, Terraces: 5})
	// Half of five terraces is halfway between the second and the third.
	s := builtLight(t, q)
	c := s.ClimbReport
	if len(c.Landings) != 1 || c.Landings[0].From != 3 {
		t.Fatalf("%+v", c)
	}
	if z, _ := tallAt(s.Solid)(10); math.Abs(z-c.Landings[0].Top) > 1e-9 || math.Abs(z-(1.6+3)) > .1+1e-9 {
		t.Fatalf("stands at %v", z)
	}
	ring := lightRequest(domeGlass(), Light{Transfer: LightLog, Levels: 6, Terraces: 4})
	ring.Colors = &StepColors{Floor: 1, Bands: []ColorBand{{1, 2}, {3, 3}}}
	smooth := ring
	l := *ring.Light
	l.Terraces = 0
	smooth.Light, smooth.Colors = &l, nil
	a, b := builtLight(t, ring), builtLight(t, smooth)
	if !a.Validated || a.Project == nil || a.Colors == nil {
		t.Fatalf("%v, %d bytes: %+v", a.Validated, len(a.Project), a.Checks)
	}
	za, zb := tallAt(a.Solid), tallAt(b.Solid)
	tops := []float64{1.6}
	for _, l := range a.ClimbReport.Landings {
		tops = append(tops, l.Top)
	}
	checked := 0
	for i := -50.0; i <= 50; i += 2.5 {
		for j := -50.0; j <= 50; j += 2.5 {
			x := complex(i+.3, j+.1)
			if cmplx.Abs(x) > 55 {
				continue
			}
			h, _ := za(x)
			low, _ := zb(x)
			at := (low - 1.6) / 5 * 4
			if math.Abs(at-math.Floor(at)-.5) < .15 {
				continue // too near a step to say
			}
			if want := tops[int(math.Round(at))]; math.Abs(h-want) > 1e-9 {
				t.Fatalf("at %v stands %v, want %v (smooth %v)", x, h, want, low)
			}
			checked++
		}
	}
	if checked < 500 {
		t.Fatalf("only %d places", checked)
	}
	// The section tells the terraces as they stand, and the floor where none does.
	r := a.LightReport
	n := len(r.Sections) / visitTurns / lightValues
	told := map[float64]int{}
	for i := 6; i < n-6; i += 3 {
		x := cmplx.Rect(60*(2*float64(i)/float64(n-1)-1), 0)
		h := r.Sections[lightValues*(0*n+i)+1]
		if was, _ := za(x); math.Abs(was-h) > 1e-9 {
			before, _ := za(x - .3)
			after, _ := za(x + .3)
			if before == after {
				t.Fatalf("at %v the section says %v, %v stands", x, h, was)
			}
		}
		told[h]++
	}
	if len(told) < 4 {
		t.Fatalf("the section tells only %v", told)
	}
}

// What is dark, what is unresolved and what never landed are three things. Dark is a
// measured nothing; coarse cells are marked where their light lies; and rays that miss
// are only counted.
func TestLightUnknowns(t *testing.T) {
	coarse := domeGlass()
	coarse.Surface.USamples, coarse.Surface.VSamples = 24, 12
	s := builtLight(t, lightRequest(coarse, Light{Levels: 0}))
	r := s.LightReport
	if r.Unresolved < .3 || r.Dark < .05 || r.WideShare < .5 {
		t.Fatalf("unresolved %v, dark %v, wide %v", r.Unresolved, r.Dark, r.WideShare)
	}
	count := map[uint8]int{}
	z := tallAt(s.Solid)
	n := r.Map.Side
	for k, m := range r.Marks {
		x := complex((float64(k%n)-float64(n-1)/2)*r.Map.Step+r.Map.Off[0], (float64(k/n)-float64(n-1)/2)*r.Map.Step+r.Map.Off[1])
		if cmplx.Abs(x) > 58 {
			continue
		}
		count[m]++
		if h, _ := z(x); m == MarkDark && h > 1.6+.02 {
			t.Fatalf("dark at %v stands %v", x, h)
		}
	}
	if count[MarkDark] == 0 || count[MarkUnresolved] == 0 {
		t.Fatalf("marks %v", count)
	}
	warned := func(s *PlanarSolid, id string) string {
		k := slices.IndexFunc(s.Checks, func(c CheckItem) bool { return c.ID == id })
		if k < 0 {
			t.Fatalf("no check %s", id)
		}
		if s.Checks[k].Status == StatusPass {
			return ""
		}
		return s.Checks[k].Detail
	}
	if !strings.Contains(warned(s, "resolved"), "%") {
		t.Fatalf("%+v", s.Checks)
	}
	for _, c := range []struct {
		v, w float64
		want uint8
	}{{0, 0, MarkDark}, {1e-9, 0, MarkLit}, {2, .9, MarkLit}, {2, 1.1, MarkUnresolved}} {
		if got := lightMark(c.v, c.w); got != c.want {
			t.Errorf("light %v, %v of it wide, is marked %d", c.v, c.w, got)
		}
	}
	fine := builtLight(t, lightRequest(domeGlass(), Light{Levels: 6}))
	if fine.LightReport.Unresolved != 0 || warned(fine, "resolved") != "" || slices.Contains(fine.LightReport.Marks, MarkUnresolved) {
		t.Fatal(say(fine.LightReport))
	}
	// Glass to air past the critical angle at the dome's skirts.
	out := domeGlass()
	out.Rays.N1, out.Rays.N2, out.Surface.VMin = 1.5, 1, .1
	out.Rays.Receiver.Size, out.Rays.Receiver.At = 6, -4
	lost := builtLight(t, lightRequest(out, Light{Levels: 4})).LightReport
	if lost.Total <= 0 || math.Abs(lost.On+lost.Past+lost.Away+lost.Total+lost.Edge-lost.Emitted) > 1e-9*lost.Emitted {
		t.Fatal(say(lost))
	}
}

// A section tells the light at each place and the surface's height there.
func TestLightSection(t *testing.T) {
	s := builtLight(t, lightRequest(monkeyGlass(), Light{Transfer: LightLog, Contrast: 1, Full: 10, Levels: 6}))
	r, z := s.LightReport, tallAt(s.Solid)
	n := len(r.Sections) / visitTurns / lightValues
	if n < 100 {
		t.Fatalf("%d places", n)
	}
	for _, turn := range []int{0, 37, 90, 151} {
		for i := 4; i < n-4; i += 7 {
			x := cmplx.Rect(60*(2*float64(i)/float64(n-1)-1), float64(turn)*math.Pi/180)
			row := r.Sections[lightValues*(turn*n+i):]
			h, _ := z(x)
			if math.Abs(row[1]-h) > .03 {
				t.Fatalf("turn %d place %d: %v mm told, %v stands", turn, i, row[1], h)
			}
			if want := 1.6 + 5*math.Min(1, math.Log1p(row[0])/math.Log(11)); math.Abs(row[1]-want) > .02 {
				t.Fatalf("turn %d place %d: %v beams stands %v, want %v", turn, i, row[0], row[1], want)
			}
		}
	}
}

// Automatic full height is what all but the brightest hundredth of the plaque reaches,
// and an automatic contrast a tenth of it.
func TestLightAutomatic(t *testing.T) {
	r := builtLight(t, lightRequest(monkeyGlass(), Light{Transfer: LightLog, Levels: 6})).LightReport
	if !r.AutomaticFull || !r.AutomaticContrast || math.Abs(r.Contrast-r.Full/10) > 1e-12 {
		t.Fatal(say(r))
	}
	if !(r.Peak > r.Full) || math.Abs(r.Clipped-.01) > .002 {
		t.Fatalf("full %v, peak %v, %v clipped", r.Full, r.Peak, r.Clipped)
	}
	chosen := builtLight(t, lightRequest(monkeyGlass(), Light{Transfer: LightLog, Contrast: r.Contrast, Full: r.Full, Levels: 6}))
	if chosen.LightReport.AutomaticFull || chosen.LightReport.Clipped != r.Clipped {
		t.Fatal(say(chosen.LightReport))
	}
}

// A draft shows what the solid will, and keeps the light while a control moves.
func TestLightDraft(t *testing.T) {
	q := lightRequest(monkeyGlass(), Light{Transfer: LightLog, Contrast: 1, Full: 10, Levels: 6, Draft: true, Blur: 2})
	s := builtLight(t, q)
	if s.Package != nil || s.Validated || len(s.Checks) != 0 {
		t.Fatalf("a draft has %d bytes and %d checks", len(s.Package), len(s.Checks))
	}
	// Its coarser bins leave none of the light unplaced that the solid places, at any blur.
	for _, blur := range []float64{.5, 1, 1.5, 3, 2, 1.05} {
		l := *q.Light
		l.Blur, l.Levels = blur, 8
		narrow := q
		narrow.Light = &l
		if r := builtLight(t, narrow).LightReport; r.Unresolved != 0 || r.WideShare != 0 || r.Widest > blur/2 {
			t.Errorf("a draft at %v mm leaves %v unresolved, %v mm at most", blur, r.Unresolved, r.Widest)
		}
	}
	whole := q
	l := *q.Light
	l.Draft = false
	whole.Light = &l
	a, b := tallAt(s.Solid), tallAt(builtLight(t, whole).Solid)
	for _, x := range []complex128{0, 10i, -20 + 5i, 30, 25 + 20i} {
		h, _ := a(x)
		g, _ := b(x)
		if math.Abs(h-g) > .1 {
			t.Fatalf("at %v the draft stands %v, the solid %v", x, h, g)
		}
	}
	builtLight(t, q) // a finished solid keeps no light
	before := collections.Load()
	for _, change := range []func(l *Light){
		func(l *Light) { l.Blur = 1.7 }, func(l *Light) { l.Contrast = 3 }, func(l *Light) { l.Full = 4 },
		func(l *Light) { l.Transfer = LightLinear }, func(l *Light) { l.Terraces = 4 }, func(l *Light) { l.Terraces = 0 },
	} {
		change(q.Light)
		builtLight(t, q)
	}
	if n := collections.Load() - before; n != 0 {
		t.Fatalf("%d collections for controls that leave the light alone", n)
	}
	// The other side is the mirror's, not the last one's.
	front, _ := tallAt(builtLight(t, q).Solid)(25)
	q.Light.Back = true
	behind := tallAt(builtLight(t, q).Solid)
	if h, _ := behind(-25); math.Abs(h-front) > .1 {
		t.Fatalf("%v from the front, %v from behind", front, h)
	}
	if h, _ := behind(25); math.Abs(h-front) < .1 {
		t.Fatalf("both sides stand %v there", h)
	}
	before = collections.Load()
	moved := monkeyGlass()
	moved.Rays.Receiver.At = -2.2
	q.Source.Receiver = moved
	if h := builtLight(t, q).LightReport; collections.Load() != before+1 || h.Center.Z != -2.2 {
		t.Fatalf("another plane kept the last one's light, at z = %v", h.Center.Z)
	}
}

// The package holds the study, so that it can be made again, and names its light.
func TestLightRecordsItsSource(t *testing.T) {
	s := builtLight(t, lightRequest(domeGlass(), Light{Levels: 3, Blur: 2, Back: true}))
	var q PlanarSolidRequest
	if err := json.Unmarshal(s.Settings, &q); err != nil {
		t.Fatal(err)
	}
	if q.Source.Receiver == nil || q.Source.Receiver.Rays.Receiver.At != -1.9 || !q.Light.Back {
		t.Fatalf("%s", s.Settings)
	}
	again := builtLight(t, q)
	if !slices.Equal(again.Package, s.Package) {
		t.Fatal("the recorded settings make another file")
	}
}

func TestLightWithASeat(t *testing.T) {
	q := lightRequest(domeGlass(), Light{Levels: 4, Blur: 2, Terraces: 3})
	mount := *issueSeat(panHead)
	mount.Seat, mount.Thicken = nil, true
	q.Mount = &mount
	s := builtLight(t, q)
	validated(t, s)
	if s.Keyhole == nil || !(s.Levels.Rest > 1.6) {
		t.Fatalf("%+v %+v", s.Keyhole, s.Levels)
	}
}

func TestLightRefusals(t *testing.T) {
	good := func() PlanarSolidRequest { return lightRequest(domeGlass(), Light{Levels: 2}) }
	for _, c := range []struct {
		field, says string
		change      func(q *PlanarSolidRequest)
	}{
		{"light", "high", func(q *PlanarSolidRequest) { q.Light = nil }},
		{"source.receiver", "study", func(q *PlanarSolidRequest) { q.Source.Receiver = nil }},
		{"light.high", "above 0", func(q *PlanarSolidRequest) { q.Light.High = -1 }},
		{"light.blur", "0.2", func(q *PlanarSolidRequest) { q.Light.Blur = .1 }},
		{"light.transfer", "linear", func(q *PlanarSolidRequest) { q.Light.Transfer = "sqrt" }},
		{"light.contrast", "above 0", func(q *PlanarSolidRequest) { q.Light.Contrast = -1 }},
		{"light.full", "above 0", func(q *PlanarSolidRequest) { q.Light.Full = math.NaN() }},
		{"light.levels", "0–", func(q *PlanarSolidRequest) { q.Light.Levels = -1 }},
		{"light.levels", "0–", func(q *PlanarSolidRequest) { q.Light.Levels = 1000 }},
		{"light.terraces", "1–", func(q *PlanarSolidRequest) { q.Light.Terraces = -1 }},
		{"light.terraces", "layer", func(q *PlanarSolidRequest) { q.Light.Terraces = 200 }},
		{"rim", "frame", func(q *PlanarSolidRequest) { q.Rim = RimFrame }},
		{"design.floor", "floor", func(q *PlanarSolidRequest) { q.Design.Floor = 0 }},
		{"disk", "No light", func(q *PlanarSolidRequest) { q.Disk = &PlanarDisk{X: 9, Radius: .1} }},
		{"source.receiver.rays.receiver.plane", "receiver", func(q *PlanarSolidRequest) { q.Source.Receiver.Rays.Receiver.Plane = "none" }},
		{"source.receiver.surface.uSamples", "samples", func(q *PlanarSolidRequest) { q.Source.Receiver.Surface.USamples = 3 }},
	} {
		q := good()
		c.change(&q)
		refusedAt(t, q, c.field, c.says)
	}
	q := visitsRequest(t, cliffordMap(), Visits{High: 5, Blur: 1})
	q.Light = good().Light
	refusedAt(t, q, "light", "receiver")
}

// Smooth or cut, no seam of the mesh runs through the plaque's middle.
func TestLightKeepsSeamsOffTheMiddle(t *testing.T) {
	keepsSeamsOffTheMiddle(t, builtLight(t, lightRequest(domeGlass(), Light{Levels: 4, Blur: 2})))
}
