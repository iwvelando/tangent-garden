package physical

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"math"
	"strconv"
	"strings"
	"testing"
)

// Pre-colored stepped reliefs (#750). A stepped relief can be saved a
// second time as parts that each carry a filament, for Bambu Studio: the
// floor's slab, then one slab per band from the top below it to the
// band's own top, and, when the floor has a filament of its own and the
// plaque is framed, a modifier that gives the frame the floor's. The
// expectations are independent of the writer: the package is unzipped and
// its model and Bambu Studio's per-part config read with encoding/xml, and
// the parts are measured against the core solid and the steps report.

func colored(q FractalSolidRequest, filaments int, base bool) FractalSolidRequest {
	q.Colors = &StepColors{Filaments: filaments, Base: base}
	return q
}

// A part as the pre-colored package holds it: the model's object, its
// 3MF type, and the subtype and filament Bambu Studio's config gives it.
type readPart struct {
	id                   int
	name, kind, subtype  string
	filament             int
	mesh                 *Mesh
	settingsName, object string
}

func readColored(t *testing.T, pkg []byte) ([]readPart, ReadInfo, map[string][]byte) {
	t.Helper()
	z, err := zip.NewReader(bytes.NewReader(pkg), int64(len(pkg)))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string][]byte{}
	for _, f := range z.File {
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		files[f.Name], err = io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
	}
	_, info, err := Read3MF(pkg)
	if err != nil {
		t.Fatal(err)
	}
	var model struct {
		Objects []struct {
			ID   int    `xml:"id,attr"`
			Type string `xml:"type,attr"`
		} `xml:"resources>object"`
	}
	if err := xml.Unmarshal(files["3D/3dmodel.model"], &model); err != nil {
		t.Fatal(err)
	}
	var cfg struct {
		Objects []struct {
			ID   int `xml:"id,attr"`
			Meta []struct {
				Key   string `xml:"key,attr"`
				Value string `xml:"value,attr"`
			} `xml:"metadata"`
			Parts []struct {
				ID      int    `xml:"id,attr"`
				Subtype string `xml:"subtype,attr"`
				Meta    []struct {
					Key   string `xml:"key,attr"`
					Value string `xml:"value,attr"`
				} `xml:"metadata"`
			} `xml:"part"`
		} `xml:"object"`
	}
	if err := xml.Unmarshal(files["Metadata/model_settings.config"], &cfg); err != nil {
		t.Fatalf("model_settings.config: %v", err)
	}
	if len(cfg.Objects) != 1 {
		t.Fatalf("%d configured objects", len(cfg.Objects))
	}
	types := map[int]string{}
	for _, o := range model.Objects {
		types[o.ID] = o.Type
	}
	objects := map[int]ReadObject{}
	for _, o := range info.Objects {
		objects[o.ID] = o
	}
	top := objects[cfg.Objects[0].ID]
	if len(info.Items) != 1 || info.Items[0].Object != top.ID || len(top.Components) != len(cfg.Objects[0].Parts) {
		t.Fatalf("build %+v, object %+v, %d configured parts", info.Items, top, len(cfg.Objects[0].Parts))
	}
	var parts []readPart
	for k, p := range cfg.Objects[0].Parts {
		if p.ID != top.Components[k] {
			t.Fatalf("configured part %d is %d, component %d", k, p.ID, top.Components[k])
		}
		cp := readPart{id: p.ID, name: objects[p.ID].Name, kind: types[p.ID], subtype: p.Subtype, mesh: objects[p.ID].Mesh, object: top.Name}
		for _, m := range p.Meta {
			switch m.Key {
			case "extruder":
				cp.filament, _ = strconv.Atoi(m.Value)
			case "name":
				cp.settingsName = m.Value
			}
		}
		parts = append(parts, cp)
	}
	return parts, info, files
}

// zRange is a mesh's lowest and highest z.
func zRange(m *Mesh) (float64, float64) {
	lo, hi := math.Inf(1), math.Inf(-1)
	for i := 2; i < len(m.V); i += 3 {
		lo, hi = math.Min(lo, m.V[i]), math.Max(hi, m.V[i])
	}
	return lo, hi
}

// The rabbit's ν = 3, 4, 5 as terraces two layers apart, three filaments
// cycling over the levels and the floor and frame in a fourth: the floor
// is its own slab, each band a slab from the top below it to its own top,
// and together they are the core solid, volume for volume; a modifier
// over the frame, which no other slicer prints, gives it the floor's
// filament. The core package is the uncolored relief's, byte for byte.
func TestColoredTerraceParts(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if raceDetector {
		t.Skip("pre-colored terrace builds")
	}
	plain := terraced(stepped(juliaSource(3, 4, 5), 2, false))
	q := colored(plain, 3, true)
	s := buildFractal(t, q)
	validated(t, s.PlanarSolid)
	if !bytes.Equal(s.Package, buildFractal(t, plain).Package) {
		t.Fatal("pre-coloring changed the core package")
	}
	if len(s.Project) == 0 {
		t.Fatal("no pre-colored package")
	}
	parts, info, files := readColored(t, s.Project)
	if info.Title != "" && parts[0].object != info.Title {
		t.Errorf("object %q, title %q", parts[0].object, info.Title)
	}
	if !strings.Contains(string(files["[Content_Types].xml"]), `Extension="config"`) {
		t.Errorf("content types %s", files["[Content_Types].xml"])
	}
	type want struct {
		subtype, kind string
		filament      int
		lo, hi        float64
	}
	wants := []want{
		{"normal_part", "model", 1, 0, 1.6},
		{"normal_part", "model", 2, 1.6, 2.8},
		{"normal_part", "model", 3, 2.8, 3.2},
		{"normal_part", "model", 4, 3.2, 3.6},
		// Off the faces it would share, so that Bambu Studio draws it
		// without flicker, by less than any layer's half.
		{"modifier_part", "other", 1, 1.6 - frameClearance, 2.8 + frameClearance},
	}
	if len(parts) != len(wants) {
		t.Fatalf("%d parts: %+v", len(parts), parts)
	}
	volume := 0.0
	for k, w := range wants {
		p := parts[k]
		if p.subtype != w.subtype || p.kind != w.kind || p.filament != w.filament || p.settingsName != p.name || p.name == "" {
			t.Errorf("part %d: %s %s %q filament %d, want %+v", k, p.subtype, p.kind, p.name, p.filament, w)
		}
		lo, hi := zRange(p.mesh)
		if math.Abs(lo-w.lo) > 1e-9 || math.Abs(hi-w.hi) > 1e-9 {
			t.Errorf("part %d spans %g to %g, want %g to %g", k, lo, hi, w.lo, w.hi)
		}
		r := Check(p.mesh, DefaultLimits)
		if !r.Closed || !r.Oriented || r.Nonmanifold != 0 || r.Degenerate != 0 || r.Volume <= 0 {
			t.Errorf("part %d: %+v", k, r)
		}
		if w.subtype == "normal_part" {
			volume += r.Volume
		}
	}
	if v := s.Mesh.Volume; math.Abs(volume-v) > 1e-9*v {
		t.Errorf("parts' volume %g, the solid's %g", volume, v)
	}
	// Each band's slab covers its own top and every top above it: its
	// top face's area is the core solid's tops at its height and above.
	tops := make([]float64, 3)
	for _, l := range s.Fractal.Steps.Levels {
		tops[l.Rank] = l.Top
	}
	for k, z := range tops {
		above := 0.0
		for h, a := range s.Mesh.Up {
			if h >= z-1e-9 {
				above += a
			}
		}
		if up := Check(parts[k+1].mesh, DefaultLimits).Up[z]; math.Abs(up-above) > 1e-6*above {
			t.Errorf("band %d's slab top %g mm², tops at and above %g mm²", k, up, above)
		}
	}
	// The modifier covers the frame: from inside the clip radius to
	// beyond the plaque's edge.
	inner, outer := math.Inf(1), 0.0
	m := parts[4].mesh
	for i := 0; i < len(m.V); i += 3 {
		r := math.Hypot(m.V[i], m.V[i+1])
		inner, outer = math.Min(inner, r), math.Max(outer, r)
	}
	if !(inner < s.Clip && inner > s.Clip-1 && outer > s.Radius) {
		t.Errorf("modifier from %g to %g mm, clip %g, radius %g", inner, outer, s.Clip, s.Radius)
	}
	// The report: the floor's and frame's filament, each level's, the
	// changes as layers go up, and their purge.
	c := s.Fractal.Colors
	if c == nil || c.Filaments != 4 || c.Floor != 1 || c.Frame != 1 || len(c.Levels) != 3 {
		t.Fatalf("colors %+v", c)
	}
	for k, l := range s.Fractal.Steps.Levels {
		if c.Levels[k] != 2+l.Rank {
			t.Errorf("level %d (rank %d): filament %d", k, l.Rank, c.Levels[k])
		}
	}
	// Floor on layers 1–8 (1); the lowest band, 9–14, beside the frame
	// (2 and 1 on each layer, one change each); then 3 and 4.
	if c.Changes != 6+2 {
		t.Errorf("%d changes", c.Changes)
	}
	if lo, hi := c.Purge[0], c.Purge[1]; math.Abs(lo-8*bambuFlushLow*plaDensity/1000) > 1e-12 || math.Abs(hi-8*bambuFlushHigh*plaDensity/1000) > 1e-12 {
		t.Errorf("purge %v", c.Purge)
	}
}

// The settings in the pre-colored package hold the colors and rebuild it
// byte for byte; the core package's settings leave them out.
func TestColoredRecord(t *testing.T) {
	q := colored(stepped(juliaSource(3, 4, 5), 2, false), 2, false)
	s := buildFractal(t, q)
	_, info, _ := readColored(t, s.Project)
	again, err := ParseFractalSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	if again.Colors == nil || *again.Colors != *q.Colors {
		t.Fatalf("recorded colors %+v", again.Colors)
	}
	if r := buildFractal(t, again); !bytes.Equal(r.Project, s.Project) || !bytes.Equal(r.Package, s.Package) {
		t.Error("the recorded settings build different packages")
	}
	_, core, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(core.Settings, "colors") {
		t.Errorf("core settings %s", core.Settings)
	}
	// Without colors there is no second package.
	if p := buildFractal(t, stepped(juliaSource(3, 4), 2, false)); p.Project != nil || p.Fractal.Colors != nil {
		t.Error("an uncolored relief has a pre-colored package")
	}
}

// Stepped lines, two filaments with the floor sharing the lowest level's:
// the levels alternate 1, 2, 1 and the floor and frame are 1, so no
// modifier is needed; the slabs are the solid. Openwork has no floor slab.
func TestColoredLinesAndOpenwork(t *testing.T) {
	nativeOnly(t)
	q := colored(stepped(juliaSource(3, 4, 5), 2, false), 2, false)
	s := buildFractal(t, q)
	parts, _, _ := readColored(t, s.Project)
	if len(parts) != 4 {
		t.Fatalf("%d parts", len(parts))
	}
	volume := 0.0
	for k, f := range []int{1, 1, 2, 1} {
		if parts[k].filament != f || parts[k].subtype != "normal_part" {
			t.Errorf("part %d: %+v", k, parts[k])
		}
		r := Check(parts[k].mesh, DefaultLimits)
		if !r.Closed || !r.Oriented || r.Nonmanifold != 0 {
			t.Errorf("part %d: %+v", k, r)
		}
		volume += r.Volume
	}
	if v := s.Mesh.Volume; math.Abs(volume-v) > 1e-9*v {
		t.Errorf("parts' volume %g, the solid's %g", volume, v)
	}
	c := s.Fractal.Colors
	if c.Filaments != 2 || c.Floor != 1 || c.Frame != 1 || c.Changes != 2 {
		t.Errorf("colors %+v", c)
	}

	// An open rim has no frame: the floor's own filament needs no
	// modifier.
	rim := colored(stepped(juliaSource(3, 4, 5), 2, false), 3, true)
	rim.Rim = RimOpen
	s = buildFractal(t, rim)
	parts, _, _ = readColored(t, s.Project)
	if len(parts) != 4 || parts[3].subtype != "normal_part" || s.Fractal.Colors.Frame != 0 || s.Fractal.Colors.Changes != 3 {
		t.Errorf("open rim: %d parts, colors %+v", len(parts), s.Fractal.Colors)
	}

	open := cutArcs()
	open.Design.Floor = 0
	s = buildFractal(t, colored(open, 3, false))
	parts, _, _ = readColored(t, s.Project)
	if len(parts) != 3 || s.Fractal.Colors.Floor != 0 {
		t.Fatalf("%d parts, colors %+v", len(parts), s.Fractal.Colors)
	}
	if lo, _ := zRange(parts[0].mesh); lo != 0 {
		t.Errorf("openwork's lowest slab starts at %g", lo)
	}
	volume = 0
	for _, p := range parts {
		volume += Check(p.mesh, DefaultLimits).Volume
	}
	if v := s.Mesh.Volume; math.Abs(volume-v) > 1e-9*v {
		t.Errorf("parts' volume %g, the solid's %g", volume, v)
	}
}

// filamentChanges counts the changes Bambu Studio makes going up the
// layers, starting each layer with the filament it ended on.
func TestFilamentChanges(t *testing.T) {
	steps := &StepsReport{Layers: 2, Floor: 8, Levels: []LevelStep{
		{Rank: 0, Layer: 14, From: 9}, {Rank: 1, Layer: 16, From: 15}, {Rank: 2, Layer: 18, From: 17}, {Rank: 3, Layer: 20, From: 19}}}
	for _, c := range []struct {
		filaments int
		base      bool
		framed    bool
		want      int
	}{
		{2, false, true, 3},     // 1 | 1 2 1 2
		{2, true, false, 4},     // 1 | 2 3 2 3
		{2, true, true, 6 + 3},  // 1 | 2+1 ×6 3 2 3
		{4, false, false, 3},    // 1 | 1 2 3 4
		{3, false, true, 3},     // 1 | 1 2 3 1
		{4, true, true, 6 + 3},  // 1 | 2+1 ×6 3 4 5
		{2, false, false, 3},    // frameless as framed without a base filament
		{3, true, false, 4},     // 1 | 2 3 4 2
		{4, true, false, 3 + 1}, // 1 | 2 3 4 5
	} {
		r := colorsReport(steps, StepColors{Filaments: c.filaments, Base: c.base}, c.framed, nil)
		if r.Changes != c.want {
			t.Errorf("%+v: %d changes", c, r.Changes)
		}
	}
	// Openwork: no floor layers.
	open := *steps
	open.Floor = 0
	open.Levels = append([]LevelStep(nil), steps.Levels...)
	open.Levels[0].From = 1
	if r := colorsReport(&open, StepColors{Filaments: 2}, true, nil); r.Changes != 3 || r.Floor != 0 {
		t.Errorf("openwork %+v", r)
	}
}

// Each refusal names its field: colors without steps, too few or too many
// filaments, a filament of the floor's own without a floor, and more
// filaments than Bambu Studio holds.
func TestColoredRefusals(t *testing.T) {
	levels := make([]float64, 32)
	for k := range levels {
		levels[k] = 3 + 0.1*float64(k)
	}
	open := stepped(juliaSource(3, 4, 5), 2, false)
	open.Design.Floor = 0
	for _, c := range []struct {
		name  string
		q     FractalSolidRequest
		field string
	}{
		{"unstepped", colored(fractalRequest(juliaSource(3, 4, 5)), 2, false), "colors"},
		{"one filament", colored(stepped(juliaSource(3, 4, 5), 2, false), 1, false), "colors.filaments"},
		{"more than the levels", colored(stepped(juliaSource(3, 4, 5), 2, false), 4, false), "colors.filaments"},
		{"no floor", colored(open, 2, true), "colors.base"},
		{"past Bambu Studio's", colored(stepped(juliaSource(levels...), 1, false), 32, true), "colors.filaments"},
		{"past Bambu Studio's without the floor's own", colored(stepped(juliaSource(append(levels, 6.5)...), 1, false), 33, false), "colors.filaments"},
	} {
		_, err := BuildFractalSolid(c.q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", c.name, err)
		}
	}
	// 31 filaments and the floor's are Bambu Studio's 32: admitted as far
	// as the colors go.
	if err := colored(stepped(juliaSource(levels...), 1, false), 31, true).validateColors(); err != nil {
		t.Errorf("32 filaments: %v", err)
	}
}

// A disk can leave out a level's lines: here the rabbit's ν = 5 lies
// outside a small disk in the corner of the view. Its band has nothing to
// print, so the package has no part for it, and the changes are those of
// the relief without that level, part for part.
func TestColoredLevelOutsideTheDisk(t *testing.T) {
	disk := &PlanarDisk{X: -1.2, Y: -0.4, Radius: 0.3}
	q := colored(stepped(juliaSource(3, 4, 5), 2, false), 2, true)
	q.Disk = disk
	s := buildFractal(t, q)
	without := colored(stepped(juliaSource(3, 4), 2, false), 2, true)
	without.Disk = disk
	w := buildFractal(t, without)
	parts, _, _ := readColored(t, s.Project)
	want, _, _ := readColored(t, w.Project)
	if len(parts) != len(want) {
		t.Fatalf("%d parts, %d without the level", len(parts), len(want))
	}
	for k, p := range parts {
		if len(p.mesh.T) == 0 {
			t.Errorf("part %d (%s) is empty", k, p.name)
		}
		if p.name != want[k].name || p.filament != want[k].filament || len(p.mesh.T) != len(want[k].mesh.T) {
			t.Errorf("part %d: %s, filament %d, %d triangles; without the level %s, %d, %d",
				k, p.name, p.filament, len(p.mesh.T), want[k].name, want[k].filament, len(want[k].mesh.T))
		}
	}
	if c, cw := s.Fractal.Colors, w.Fractal.Colors; c.Changes != cw.Changes || c.Purge != cw.Purge {
		t.Errorf("%d changes, %d without the level", c.Changes, cw.Changes)
	}
	// The level keeps its filament in the report.
	if l := s.Fractal.Colors.Levels; len(l) != 3 || l[2] != 2 {
		t.Errorf("levels' filaments %v", l)
	}
}
