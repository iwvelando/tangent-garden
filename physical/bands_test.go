package physical

import (
	"bytes"
	"errors"
	"math"
	"slices"
	"strings"
	"testing"
)

// Color bands (#770): neighboring landings of a climb, or levels of a
// stepped contour, share one filament. The expectations are the layer
// arithmetic worked by hand and the packages read back (colors_test.go,
// readColored), never the writer's own tables.

// banded asks for a ground in filament 1 and bands from the given landings
// in filaments 2, 3, …, the frame following its layers.
func banded(from ...int) *StepColors {
	c := &StepColors{Floor: 1, Frame: FrameLayer}
	for i, f := range from {
		c.Bands = append(c.Bands, ColorBand{From: f, Filament: i + 2})
	}
	return c
}

// sixLandings is a small climb whose two crossing lines stand at every one
// of six landings.
func sixLandings(t *testing.T, c *StepColors) PlanarSolidRequest {
	t.Helper()
	q := climbCrossing(t, 6,
		climbLine("a", 0, 1, [2]float64{-20, -3}, [2]float64{20, 2}), climbLine("b", 1, 0, [2]float64{-9, -20}, [2]float64{5, 20}))
	q.Colors = c
	return q
}

type change struct{ layer, from, to int }

func changesOf(r *ColorsReport) []change {
	var out []change
	for _, a := range r.At {
		out = append(out, change{a.Layer, a.From, a.To})
	}
	return out
}

// partsStack checks that the package's solid parts are closed, stand one on
// another from the bed to the top, and sum to the solid's volume.
func partsStack(t *testing.T, s *PlanarSolid, parts []readPart) {
	t.Helper()
	volume, below := 0.0, 0.0
	for _, p := range parts {
		if p.subtype != "normal_part" {
			continue
		}
		r := Check(p.mesh, DefaultLimits)
		if !r.Closed || !r.Oriented || r.Nonmanifold != 0 || r.Degenerate != 0 || r.SelfIntersections != 0 {
			t.Errorf("%s: %+v", p.name, r)
		}
		lo, hi := zRange(p.mesh)
		if math.Abs(lo-below) > 1e-9 {
			t.Errorf("%s starts at %g, over a top at %g", p.name, lo, below)
		}
		below = hi
		volume += r.Volume
	}
	if v := s.Mesh.Volume; math.Abs(volume-v) > 1e-6*v {
		t.Errorf("the parts hold %g mm³, the solid %g", volume, v)
	}
}

// A ground and three bands over six landings change filament before layers
// 9, 31 and 47 alone, and each part holds the filament of its band. The
// portable package is the uncolored climb's, byte for byte.
func TestBandedClimb(t *testing.T) {
	s := buildPlanar(t, sixLandings(t, banded(1, 4, 6)))
	validated(t, s)
	if !bytes.Equal(s.Package, buildPlanar(t, sixLandings(t, nil)).Package) {
		t.Fatal("filaments changed the portable package")
	}
	c := s.Colors
	if c == nil {
		t.Fatal("no filaments reported")
	}
	if got, want := changesOf(c), []change{{9, 1, 2}, {31, 2, 3}, {47, 3, 4}}; !slices.Equal(got, want) {
		t.Errorf("changes %v, want %v", got, want)
	}
	for i, z := range []float64{1.6, 6, 9.2} {
		if math.Abs(c.At[i].Z-z) > 1e-9 {
			t.Errorf("change %d at %g mm, want %g", i, c.At[i].Z, z)
		}
	}
	if c.Changes != 3 || c.Within != 0 || c.Filaments != 4 || c.Floor != 1 || c.Frame != 2 {
		t.Errorf("colors %+v", c)
	}
	if !slices.Equal(c.Levels, []int{2, 2, 2, 3, 3, 4}) {
		t.Errorf("landings' filaments %v", c.Levels)
	}
	type span struct{ from, to, filament, first, last int }
	var spans []span
	for _, b := range c.Bands {
		spans = append(spans, span{b.From, b.To, b.Filament, b.First, b.Last})
	}
	if want := []span{{1, 3, 2, 9, 30}, {4, 5, 3, 31, 46}, {6, 6, 4, 47, 54}}; !slices.Equal(spans, want) {
		t.Errorf("bands %v, want %v", spans, want)
	}
	parts, info, _ := readColored(t, s.Project)
	var names []string
	var filaments []int
	for _, p := range parts {
		names, filaments = append(names, p.name), append(filaments, p.filament)
	}
	if want := []string{"Floor", "Band 1", "Band 2", "Band 3"}; !slices.Equal(names, want) {
		t.Errorf("parts %q", names)
	}
	if want := []int{1, 2, 3, 4}; !slices.Equal(filaments, want) {
		t.Errorf("parts' filaments %v", filaments)
	}
	partsStack(t, s, parts)

	// The settings in the package rebuild both files.
	again, err := ParsePlanarSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	if r := buildPlanar(t, again); !bytes.Equal(r.Project, s.Project) || !bytes.Equal(r.Package, s.Package) {
		t.Error("the recorded settings build different packages")
	}
	if strings.Contains(string(s.Settings), "colors") {
		t.Errorf("portable settings %s", s.Settings)
	}
	if buildPlanar(t, sixLandings(t, nil)).Project != nil {
		t.Error("an uncolored climb has a second package")
	}
}

// The changes follow the layers the print has: over a 6.6 mm back before
// 34, 56 and 72, with a first layer of 0.28 mm where they were, and at
// 0.4 mm layers where levels share layers, at the landings left.
func TestBandedLayers(t *testing.T) {
	check := func(name string, floor int, layers []int, z []float64, edit func(*PlanarSolidRequest)) {
		q := sixLandings(t, banded(1, 4, 6))
		edit(&q)
		c := buildPlanar(t, q).Colors
		if c.FloorLayer != floor || len(c.At) != len(layers) {
			t.Fatalf("%s: a ground of %d layers, changes %+v", name, c.FloorLayer, c.At)
		}
		for i, a := range c.At {
			if a.Layer != layers[i] || math.Abs(a.Z-z[i]) > 1e-9 {
				t.Errorf("%s: change %d before layer %d at %g mm, want %d at %g", name, i, a.Layer, a.Z, layers[i], z[i])
			}
		}
	}
	check("over 6.6 mm", 33, []int{34, 56, 72}, []float64{6.6, 11, 14.2}, func(q *PlanarSolidRequest) { q.Design.Floor = 6.6 })
	check("after a 0.28 mm first layer", 8, []int{9, 31, 47}, []float64{1.68, 6.08, 9.28}, func(q *PlanarSolidRequest) { q.Profile.FirstLayer = 0.28 })

	// Eleven levels in 0.4 mm layers over 2 mm: 1.2 + 0.2k above 1.6 mm
	// end, a half going up, on layers 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13:
	// six landings. A band from the fourth starts just past layer 10.
	q := sixLandings(t, banded(1, 4))
	q.Climb = &Climb{High: 3.2, Levels: 11}
	q.Profile.LayerHeight, q.Profile.FirstLayer = 0.4, 0.2
	s := buildPlanar(t, q)
	if n := len(s.ClimbReport.Landings); n != 6 {
		t.Fatalf("%d landings: %+v", n, s.ClimbReport.Landings)
	}
	l := s.ClimbReport.Landings[3]
	if c := s.Colors; len(c.At) != 2 || c.At[1].Layer != l.First || c.Bands[0].To != 3 || c.Bands[1].From != 4 {
		t.Errorf("colors %+v with the fourth landing on layer %d", c, l.First)
	}
	parts, _, _ := readColored(t, s.Project)
	partsStack(t, s, parts)
}

// A band is one part however many landings it holds, its steps those of the
// solid, so a crown with a landing in every layer has a second file too: a
// part for each of its 41 landings would pass the mesh's ceiling.
func TestBandedLandingInEveryLayer(t *testing.T) {
	q := crown(t, 0.4, true)
	q.Climb = &Climb{High: 9.2, Levels: 41}
	q.Colors = banded(1, 21, 35)
	s := buildPlanar(t, q)
	parts, _, _ := readColored(t, s.Project)
	if len(parts) != 4 {
		t.Fatalf("%d parts", len(parts))
	}
	partsStack(t, s, parts)
	triangles := 0
	for i, p := range parts {
		triangles += len(p.mesh.T) / 3
		if i == 0 {
			continue
		}
		// Every landing's top shows on its band's part as on the solid.
		b := s.Colors.Bands[i-1]
		up := Check(p.mesh, DefaultLimits).Up
		for k := b.From; k < b.To; k++ {
			z := s.ClimbReport.Landings[k-1].Top
			if math.Abs(up[z]-s.Mesh.Up[z]) > 1e-6*s.Mesh.Up[z] {
				t.Errorf("landing %d shows %g mm² on its band, %g on the solid", k, up[z], s.Mesh.Up[z])
			}
		}
	}
	if whole := len(s.Solid.T) / 3; triangles > 3*whole {
		t.Errorf("%d triangles in the parts, %d in the solid", triangles, whole)
	}
}

// Filaments come in any order, neighbors in one filament make no change,
// and a band past the last landing prints nothing.
func TestBandAssignments(t *testing.T) {
	c := &StepColors{Floor: 4, Frame: FrameLayer, Bands: []ColorBand{{1, 2}, {3, 2}, {5, 1}, {9, 3}}}
	s := buildPlanar(t, sixLandings(t, c))
	r := s.Colors
	if got, want := changesOf(r), []change{{9, 4, 2}, {39, 2, 1}}; !slices.Equal(got, want) {
		t.Errorf("changes %v, want %v", got, want)
	}
	if len(r.Bands) != 3 || !slices.Equal(r.Missing, []int{4}) || r.Changes != 2 {
		t.Errorf("bands %+v, missing %v, %d changes", r.Bands, r.Missing, r.Changes)
	}
	parts, _, _ := readColored(t, s.Project)
	var filaments []int
	for _, p := range parts {
		filaments = append(filaments, p.filament)
	}
	if want := []int{4, 2, 2, 1}; !slices.Equal(filaments, want) {
		t.Errorf("parts' filaments %v, want %v", filaments, want)
	}
	partsStack(t, s, parts)

	// The ground's own filament on the lowest band leaves two changes.
	same := banded(1, 4, 6)
	same.Floor = 2
	if r := buildPlanar(t, sixLandings(t, same)).Colors; !slices.Equal(changesOf(r), []change{{31, 2, 3}, {47, 3, 4}}) || r.Within != 0 {
		t.Errorf("ground as the lowest: %+v", r)
	}
}

// A frame in the ground's filament holds two filaments on each of the
// lowest landing's six layers: a modifier part, and six more changes.
func TestBandedFrameWithinLayers(t *testing.T) {
	c := banded(1, 4, 6)
	c.Frame = ""
	s := buildPlanar(t, sixLandings(t, c))
	r := s.Colors
	if r.Frame != 1 || r.Within != 6 || len(r.At) != 3 || r.Changes != 9 {
		t.Errorf("colors %+v", r)
	}
	parts, _, _ := readColored(t, s.Project)
	last := parts[len(parts)-1]
	if len(parts) != 5 || last.subtype != "modifier_part" || last.kind != "other" || last.filament != 1 {
		t.Fatalf("last of %d parts %+v", len(parts), last)
	}
	if lo, hi := zRange(last.mesh); math.Abs(lo-(1.6-frameClearance)) > 1e-9 || math.Abs(hi-(2.8+frameClearance)) > 1e-9 {
		t.Errorf("modifier from %g to %g mm", lo, hi)
	}
	// One filament for both, or no frame, needs no modifier.
	c.Floor = 2
	if s := buildPlanar(t, sixLandings(t, c)); s.Colors.Within != 0 {
		t.Errorf("one filament: %+v", s.Colors)
	}
	q := sixLandings(t, banded(1, 4, 6))
	q.Colors.Frame, q.Rim = "", RimOpen
	if s := buildPlanar(t, q); s.Colors.Within != 0 || s.Colors.Frame != 0 || s.Colors.Changes != 3 {
		t.Errorf("open rim: %+v", s.Colors)
	}
}

// Cycling over every landing is offered on a climb as on a contour, with
// the frame in the ground's filament or in its layers'.
func TestCycledClimb(t *testing.T) {
	// Six changes in the lowest landing's six layers, which end on the
	// ground's filament, then one before each of the five landings above.
	s := buildPlanar(t, sixLandings(t, &StepColors{Filaments: 3, Base: true}))
	if r := s.Colors; !slices.Equal(r.Levels, []int{2, 3, 4, 2, 3, 4}) || len(r.At) != 6 || r.Within != 6 || r.Changes != 11 {
		t.Errorf("cycling: %+v", r)
	}
	parts, _, _ := readColored(t, s.Project)
	partsStack(t, s, parts)
	if len(parts) != 8 || parts[6].name != "Landing 6" || parts[6].filament != 4 {
		t.Errorf("cycling: %d parts, %+v", len(parts), parts[6])
	}
	s = buildPlanar(t, sixLandings(t, &StepColors{Filaments: 3, Base: true, Frame: FrameLayer}))
	if r := s.Colors; r.Within != 0 || r.Changes != 6 || r.Frame != 2 {
		t.Errorf("cycling, the frame in its layers: %+v", r)
	}
}

// A stepped contour's levels band as landings do, in the rise order, and
// its cycle can leave the frame to its layers too.
func TestBandedContour(t *testing.T) {
	q := terraced(stepped(juliaSource(3, 4, 5), 2, false))
	q.Colors = banded(1, 3)
	s := buildFractal(t, q)
	r := s.Fractal.Colors
	if got, want := changesOf(r), []change{{9, 1, 2}, {17, 2, 3}}; len(got) != 2 || got[0] != want[0] || got[1] != want[1] {
		t.Errorf("changes %v, want %v", got, want)
	}
	if !slices.Equal(r.Levels, []int{2, 2, 3}) || r.Within != 0 {
		t.Errorf("colors %+v", r)
	}
	parts, _, _ := readColored(t, s.Project)
	partsStack(t, s.PlanarSolid, parts)
	if len(parts) != 3 || parts[1].name != "Band 1" || parts[2].filament != 3 {
		t.Errorf("parts %+v", parts)
	}
	away := q
	away.Steps = &LevelSteps{Layers: 2, Away: true, Terraces: true}
	if r := buildFractal(t, away).Fractal.Colors; !slices.Equal(r.Levels, []int{3, 2, 2}) {
		t.Errorf("rising outward: %v", r.Levels)
	}
	cycle := colored(terraced(stepped(juliaSource(3, 4, 5), 2, false)), 3, true)
	cycle.Colors.Frame = FrameLayer
	s = buildFractal(t, cycle)
	parts, _, _ = readColored(t, s.Project)
	if r := s.Fractal.Colors; r.Changes != 3 || r.Within != 0 || len(parts) != 4 {
		t.Errorf("cycling, the frame in its layers: %d parts, %+v", len(parts), r)
	}
}

// A hidden seat grows the ground, and its opening is cut into the ground's
// part: the bands start above it, and the parts still sum to the solid.
func TestBandedSeat(t *testing.T) {
	q := crown(t, 0.4, true)
	q.Climb = &Climb{High: 9.2, Levels: 6}
	q.Colors = banded(1, 4, 6)
	q.Mount = issueSeat(panHead)
	s := buildPlanar(t, q)
	if s.Keyhole == nil {
		t.Fatal("no seat")
	}
	parts, _, _ := readColored(t, s.Project)
	partsStack(t, s, parts)
	floor := int(math.Round(s.Levels.Rest / 0.2))
	for i, d := range []int{1, 23, 39} {
		if got := s.Colors.At[i].Layer; got != floor+d {
			t.Errorf("change %d before layer %d over a ground of %d layers", i, got, floor)
		}
	}
}

// Parts that meet inside a layer are said to: a 1.75 mm ground ends
// three quarters of the way up the ninth 0.2 mm layer.
func TestBandsMeetInsideALayer(t *testing.T) {
	q := sixLandings(t, banded(1, 4, 6))
	if c := planarCheck(t, buildPlanar(t, q), "color-layers"); c.Status != StatusPass || c.Required {
		t.Errorf("whole layers: %+v", c)
	}
	q.Design.Floor = 1.75
	if c := planarCheck(t, buildPlanar(t, q), "color-layers"); c.Status != StatusWarn || !strings.Contains(c.Detail, "1.75 mm") {
		t.Errorf("a ground ending inside a layer: %+v", c)
	}
}

// Each refusal names its field.
func TestBandRefusals(t *testing.T) {
	with := func(edit func(*StepColors)) *StepColors {
		c := banded(1, 4, 6)
		edit(c)
		return c
	}
	for _, c := range []struct {
		name, field string
		colors      *StepColors
		edit        func(*PlanarSolidRequest)
	}{
		{"both ways", "colors.bands", with(func(c *StepColors) { c.Filaments = 3 }), nil},
		{"neither way", "colors.filaments", &StepColors{}, nil},
		{"a first band past the first landing", "colors.bands.0.from", with(func(c *StepColors) { c.Bands[0].From = 2 }), nil},
		{"bands out of order", "colors.bands.2.from", with(func(c *StepColors) { c.Bands[2].From = 4 }), nil},
		{"a landing past any climb", "colors.bands.2.from", with(func(c *StepColors) { c.Bands[2].From = 1001 }), nil},
		{"no filament", "colors.bands.1.filament", with(func(c *StepColors) { c.Bands[1].Filament = 0 }), nil},
		{"a 33rd filament", "colors.bands.1.filament", with(func(c *StepColors) { c.Bands[1].Filament = 33 }), nil},
		{"a ground without a filament", "colors.floor", with(func(c *StepColors) { c.Floor = 0 }), nil},
		{"an unknown frame", "colors.frame", with(func(c *StepColors) { c.Frame = "own" }), nil},
		{"a ground's filament in a cycle", "colors.floor", &StepColors{Filaments: 3, Floor: 2}, nil},
		{"more filaments than landings", "colors.filaments", &StepColors{Filaments: 7}, nil},
		{"smooth slopes", "colors", banded(1, 4), func(q *PlanarSolidRequest) { q.Climb.Levels = 0 }},
		{"one height", "colors", banded(1, 4), func(q *PlanarSolidRequest) { q.Climb = nil }},
	} {
		q := sixLandings(t, c.colors)
		if c.edit != nil {
			c.edit(&q)
		}
		_, err := BuildPlanarSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", c.name, err)
		}
	}
	open := cutArcs()
	open.Design.Floor = 0
	open.Colors = banded(1, 2)
	_, err := BuildFractalSolid(open, DefaultLimits)
	var fe *FieldError
	if !errors.As(err, &fe) || fe.Field != "colors.floor" {
		t.Errorf("openwork's ground: %v", err)
	}
}

// sectionAt is a mesh's cross-section area at height z, from its triangles
// alone: Green's theorem along where they cross it.
func sectionAt(m *Mesh, z float64) float64 {
	area := 0.0
	for i := 0; i < len(m.T); i += 3 {
		var on [2][2]float64
		n := 0
		var up bool
		for k := range 3 {
			a, b := m.vertex(m.T[i+k]), m.vertex(m.T[i+(k+1)%3])
			if (a[2] > z) == (b[2] > z) {
				continue
			}
			u := (z - a[2]) / (b[2] - a[2])
			on[n] = [2]float64{a[0] + u*(b[0]-a[0]), a[1] + u*(b[1]-a[1])}
			if n == 0 {
				up = b[2] > z
			}
			n++
		}
		if n != 2 {
			continue
		}
		if up {
			on[0], on[1] = on[1], on[0]
		}
		area += (on[0][0]*on[1][1] - on[1][0]*on[0][1]) / 2
	}
	return math.Abs(area)
}

// Each profile's parts are the portable solid cut level at the band planes:
// closed, stacked, summing to it, and with its cross-section at the middle of
// every layer, each layer in one part. The changes stay where the square
// steps make them, before the first sloped layer, and the portable file is
// the uncolored one's, whatever the filaments.
func TestRiserBands(t *testing.T) {
	for _, k := range riserKinds[2:] {
		t.Run(k.riser+" "+string(rune('0'+k.chamfer)), func(t *testing.T) {
			t.Parallel()
			plain := buildPlanar(t, risen(sixLandings(t, nil), k.riser, k.chamfer))
			for _, colors := range []*StepColors{banded(1, 4, 6), {Filaments: 3, Base: true}} {
				s := buildPlanar(t, risen(sixLandings(t, colors), k.riser, k.chamfer))
				if !bytes.Equal(s.Package, plain.Package) {
					t.Error("filaments changed the portable package")
				}
				square := buildPlanar(t, sixLandings(t, colors))
				if !slices.Equal(changesOf(s.Colors), changesOf(square.Colors)) || s.Colors.Changes != square.Colors.Changes {
					t.Errorf("changes %v, square %v", s.Colors.At, square.Colors.At)
				}
				parts, _, _ := readColored(t, s.Project)
				partsStack(t, s, parts)
				for z := 0.1; z < s.Top; z += 0.2 {
					whole, held, sum := sectionAt(s.Solid, z), 0, 0.0
					for _, p := range parts {
						if p.subtype != "normal_part" {
							continue
						}
						if a := sectionAt(p.mesh, z); a > 0 {
							held++
							sum += a
						}
					}
					if held != 1 || math.Abs(sum-whole) > 1e-6*whole {
						t.Fatalf("at %.1f mm %d parts hold %g mm², the solid %g", z, held, sum, whole)
					}
				}
			}
		})
	}
}

// Landing 3 ends on layer 30 and the filament above it takes every layer of
// the rise to landing 4: a foot or a full slope starts in the new one. The
// band's lowest layer is already wider than its landings, by what the profile
// adds half a layer up.
func TestRiserStartsInTheNewFilament(t *testing.T) {
	line := climbLine("a", 0, 1, [2]float64{-20, 0}, [2]float64{20, 0})
	area := func(riser string, chamfer int) []float64 {
		q := risen(climbCrossing(t, 6, line), riser, chamfer)
		q.Colors = banded(1, 4, 6)
		s := buildPlanar(t, q)
		parts, _, _ := readColored(t, s.Project)
		var out []float64
		for layer := 31; layer <= 38; layer++ {
			z := 0.2*float64(layer) - 0.1
			if below := sectionAt(parts[1].mesh, z); below != 0 {
				t.Errorf("%s: the band below still prints %g mm² on layer %d", riser, below, layer)
			}
			out = append(out, sectionAt(parts[2].mesh, z))
		}
		return out
	}
	square := area("", 0)
	for _, c := range []struct {
		riser   string
		chamfer int
		wider   [8]float64 // how far out each layer reaches, 31 to 38
	}{
		{RiserFoot, 2, [8]float64{0.3, 0.1}},
		{RiserBoth, 2, [8]float64{0.3, 0.1, 0, 0, 0, 0, -0.1, -0.3}},
		{RiserSlope, 0, [8]float64{1.5, 1.3, 1.1, 0.9, 0.7, 0.5, 0.3, 0.1}},
	} {
		for i, a := range area(c.riser, c.chamfer) {
			// Over the line's width as drawn, 2 mm but for the grid's rounding.
			if got := (a - square[i]) / 2; math.Abs(got-c.wider[i]) > 4e-3 {
				t.Errorf("%s: layer %d reaches %.4f mm past the square step, want %g", c.riser, 31+i, got, c.wider[i])
			}
		}
	}
}

// Where a line at landing 5 crosses one at landing 2, a full slope runs
// through the change above landing 3: the parts are cut level there, the
// schedule stays, and the report says how much of the slope the change cuts.
func TestRiserSlopeAcrossSkippedLandings(t *testing.T) {
	ask := func(riser string, chamfer int, colors *StepColors) *PlanarSolid {
		q := climbCrossing(t, 6,
			climbLine("low", 0.2, 0.2, [2]float64{-20, 0}, [2]float64{20, 0}), climbLine("high", 0.8, 0.8, [2]float64{0, -20}, [2]float64{0, 20}),
			climbLine("rest", 0, 1, [2]float64{-20, 15}, [2]float64{-4, 15}))
		q = risen(q, riser, chamfer)
		q.Colors = colors
		return buildPlanar(t, q)
	}
	s := ask(RiserSlope, 0, banded(1, 4, 6))
	validated(t, s)
	parts, _, _ := readColored(t, s.Project)
	partsStack(t, s, parts)
	// The line is 2 mm wide and the slope leaves both sides of the crossing.
	at := s.Colors.At
	if len(at) != 3 || at[1].Layer != 31 || math.Abs(at[1].Slope-4) > 0.01 || at[0].Slope != 0 || at[2].Slope != 0 {
		t.Errorf("changes %+v", at)
	}
	if c := planarCheck(t, s, "color-slopes"); c.Required || c.Status != StatusWarn || math.Abs(c.Value-4) > 0.01 {
		t.Errorf("slope note %+v", c)
	}
	// A foot stays in the band above, and bands that start elsewhere miss it.
	for name, s := range map[string]*PlanarSolid{"a foot": ask(RiserFoot, 2, banded(1, 4, 6)), "square": ask("", 0, banded(1, 4, 6)), "other bands": ask(RiserSlope, 0, banded(1, 3))} {
		for _, a := range s.Colors.At {
			if a.Slope != 0 {
				t.Errorf("%s: %+v", name, a)
			}
		}
	}
}
