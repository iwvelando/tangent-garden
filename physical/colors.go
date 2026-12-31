package physical

// Pre-colored reliefs: a stepped field contour (#750) or a climb cut into
// landings (#770) can be saved a second time with its filaments assigned,
// for Bambu Studio. The solid is a stack of slabs (stepped.go, landings.go):
// the floor, then each level's from the top below it to its own, or each
// band of levels' with its steps. Each slab is a part of one object, and Bambu Studio's per-part config,
// Metadata/model_settings.config, gives each its filament. The filaments
// cycle over the levels in the rise order, after the floor's own when it
// has one, or neighboring levels share one as bands. A framed plaque's frame
// stands in the lowest level's slab; when the floor has a filament of its
// own, a modifier over the frame, an object of type other that no other
// slicer prints, gives the frame the floor's, unless the frame is asked to
// follow its layers. Bambu Studio reads that config from a package another
// application wrote and keeps each part's filament; it reads a project's
// layer changes only with its own project settings, which would replace
// the person's printer and filament presets, so neither those nor the
// filaments' colors are written. Docs: docs/mathematics.md, Filaments by
// band; docs/architecture.md, the pre-colored package.

import (
	"bytes"
	"fmt"
	"io"
	"math"
	"math/cmplx"
	"strconv"
	"strings"
)

// StepColors assigns filaments to a relief's levels, one of two ways.
//
//   - Filaments cycle over them in the rise order, the lowest taking the
//     first; with Base, the floor takes one more of its own, the first, and
//     the levels' follow it.
//   - Bands group them, lowest first, each band in the filament it names,
//     with Floor the floor's.
//
// A frame beside a floor whose filament differs from the lowest level's
// takes the floor's, unless Frame is FrameLayer.
type StepColors struct {
	Filaments int         `json:"filaments,omitempty"`
	Base      bool        `json:"base,omitempty"`
	Bands     []ColorBand `json:"bands,omitempty"`
	Floor     int         `json:"floor,omitempty"`
	Frame     string      `json:"frame,omitempty"`
}

// ColorBand is a run of levels in one filament, from the From-th, counted
// from 1 in the rise order, to the next band's first or the top. A climb
// counts the landings that print.
type ColorBand struct {
	From     int `json:"from"`
	Filament int `json:"filament"`
}

// FrameLayer has a frame print in the filament of its own layers, the
// lowest level's, so no layer holds two.
const FrameLayer = "layer"

// MaxFilaments is the most filaments Bambu Studio 2.9 holds
// (MAX_PHYSICAL_FILAMENT_COUNT in its Model.hpp): a part given a later one
// has none to print with.
const MaxFilaments = 32

// Bambu Studio's flush for one filament change, in mm³, and PLA's density
// in g/cm³, for a purge estimate: the least and most of the flush volumes
// Bambu Studio 2.9.2 computed for black, white, gray and green PLA Basic
// on the X1C (gray to white, and black to white), and PLA Basic's
// filament_density. The flush depends on the colors chosen there; its
// prime tower is extra.
const (
	bambuFlushLow  = 123.0
	bambuFlushHigh = 623.0
	plaDensity     = 1.26
)

// ColorsReport is a pre-colored relief's filaments: the highest the package
// uses, the floor's and the frame's (0 without one), each level's in the
// request's order, or each landing's that prints, and the filament changes
// Bambu Studio makes going up the layers, starting each layer with the
// filament it ended the last on, with their purge in grams, least and most.
//
// Cycles is how many filaments cycle, 0 with bands. At lists the changes
// between two layers, which a person can make by hand
// in the portable file. Within counts the layers that hold two filaments,
// the frame's beside the lowest level's, each a change more. Bands are the
// runs that print, lowest first, one a level when the filaments cycle, and
// Missing the bands, counted from 1, with no level to print. Layering is the
// first layer's height and the others', by which layers are counted.
type ColorsReport struct {
	Filaments int           `json:"filaments"`
	Base      bool          `json:"base,omitempty"`
	Cycles    int           `json:"cycles,omitempty"`
	Floor     int           `json:"floor"`
	Frame     int           `json:"frame"`
	Levels    []int         `json:"levels"`
	Changes   int           `json:"changes"`
	Purge     [2]float64    `json:"purge"`
	At        []ColorChange `json:"at"`
	Within    int           `json:"within"`
	Bands     []ColorRun    `json:"bands"`
	Missing   []int         `json:"missing,omitempty"`
	Layering  [2]float64    `json:"layering"`
	// FrameTo is the last landing, counted from 1, that a frame standing above
	// the lowest prints with, up from the floor (#776); Frame is then its top's
	// filament.
	FrameTo int `json:"frameTo,omitempty"`
	// FloorLayer is the layer the floor's top ends on, 0 without a floor.
	FloorLayer int `json:"floorLayer"`

	// inside is the part's top farthest from the end of its layer, and by
	// how much.
	inside, off float64
	// policy says how the filaments were assigned, for the package's record.
	policy string
}

// ColorChange is a change of filament before a layer, counted from 1, the
// first, whose bottom is Z millimeters above the bed.
type ColorChange struct {
	Layer int     `json:"layer"`
	Z     float64 `json:"z"`
	From  int     `json:"from"`
	To    int     `json:"to"`
	// Slope is how far, in millimeters, the change runs across sloped steps
	// (#948), which it leaves in two filaments: 0 where each lies in one.
	Slope float64 `json:"slope,omitempty"`
}

// ColorRun is a band that prints: its levels, From to To, counted from 1 in
// the rise order, its filament, its first and last layers and its top.
type ColorRun struct {
	From     int     `json:"from"`
	To       int     `json:"to"`
	Filament int     `json:"filament"`
	First    int     `json:"first"`
	Last     int     `json:"last"`
	Top      float64 `json:"top"`
}

// validateColors refuses filaments where they have no meaning, each
// refusal under its own field. It reads only the request.
func (q FractalSolidRequest) validateColors() error {
	if q.Colors == nil {
		return nil
	}
	if q.Steps == nil {
		return &FieldError{Field: "colors", Message: "Only stepped levels take filaments of their own: turn on Step the levels, or turn filaments off."}
	}
	n := 0
	if q.Source.Contour != nil {
		n = len(q.Source.Contour.Levels)
	}
	return q.Colors.validate(n, "level", q.Design.Openwork())
}

// validateColors refuses filaments a climb cannot take.
func (q *PlanarSolidRequest) validateColors() error {
	if q.Colors == nil {
		return nil
	}
	if q.Births != nil {
		return q.Colors.validate(q.Source.generations(), "landing", q.Design.Openwork())
	}
	if q.History != nil {
		return q.Colors.validate(q.History.Count, "landing", q.Design.Openwork())
	}
	if q.Field != nil {
		return q.Colors.validate(len(q.Field.Levels), "level", q.Design.Openwork())
	}
	if q.Visits != nil && q.Visits.Terraces > 0 {
		return q.Colors.validate(q.Visits.Terraces, "landing", q.Design.Openwork())
	}
	if q.Basins != nil && q.Basins.Terraces > 0 {
		return q.Colors.validate(q.Basins.Terraces, "landing", q.Design.Openwork())
	}
	if q.Light != nil && q.Light.Terraces > 0 {
		return q.Colors.validate(q.Light.Terraces, "landing", q.Design.Openwork())
	}
	if q.Climb == nil || q.Climb.Levels == 0 {
		return &FieldError{Field: "colors", Message: "Only landings take filaments of their own: cut the climb into terraces, or turn filaments off."}
	}
	return q.Colors.validate(q.Climb.Levels, "landing", q.Design.Openwork())
}

// validate checks an assignment over n levels, what each is called.
func (c *StepColors) validate(n int, what string, openwork bool) error {
	bad := func(field, format string, args ...any) error {
		return &FieldError{Field: field, Message: fmt.Sprintf(format, args...)}
	}
	if n < 2 {
		return bad("colors.filaments", "Filaments alternate over two or more %ss: add a %s, or turn filaments off.", what, what)
	}
	if c.Frame != "" && c.Frame != FrameLayer {
		return bad("colors.frame", "The frame follows its layers, or takes the floor's filament.")
	}
	if len(c.Bands) > 0 {
		if c.Filaments != 0 || c.Base {
			return bad("colors.bands", "Group the %ss in bands, or cycle filaments over them, not both.", what)
		}
		for i, b := range c.Bands {
			at := fmt.Sprintf("colors.bands.%d.", i)
			switch {
			case i == 0 && b.From != 1:
				return bad(at+"from", "The lowest band starts at %s 1.", what)
			case i > 0 && b.From <= c.Bands[i-1].From:
				return bad(at+"from", "Band %d must start above %s %d, where band %d does.", i+1, what, c.Bands[i-1].From, i)
			case b.From > maxClimbLevels:
				return bad(at+"from", "A band starts at %s 1–%s.", what, grouped(maxClimbLevels))
			case b.Filament < 1 || b.Filament > MaxFilaments:
				return bad(at+"filament", "Bambu Studio's filaments are 1–%d.", MaxFilaments)
			}
		}
		if openwork && c.Floor != 0 {
			return bad("colors.floor", "Openwork has no floor to print in a filament of its own.")
		}
		if !openwork && (c.Floor < 1 || c.Floor > MaxFilaments) {
			return bad("colors.floor", "Bambu Studio's filaments are 1–%d.", MaxFilaments)
		}
		return nil
	}
	if c.Floor != 0 {
		return bad("colors.floor", "The floor names its filament only beside bands.")
	}
	if c.Filaments < 2 || c.Filaments > n {
		return bad("colors.filaments", "Filaments is a whole number from 2 to the number of %ss, %d.", what, n)
	}
	if c.Base && openwork {
		return bad("colors.base", "Openwork has no floor to print in a filament of its own.")
	}
	if c.Base && c.Filaments+1 > MaxFilaments {
		return bad("colors.filaments", "Bambu Studio holds at most %d filaments: choose at most %d for the %ss beside the floor's own.", MaxFilaments, MaxFilaments-1, what)
	}
	if c.Filaments > MaxFilaments {
		return bad("colors.filaments", "Bambu Studio holds at most %d filaments.", MaxFilaments)
	}
	return nil
}

// filament is the filament of the level of rank r, from 0.
func (c StepColors) filament(r int) int {
	if len(c.Bands) > 0 {
		return c.Bands[c.band(r)].Filament
	}
	f := 1 + r%c.Filaments
	if c.Base {
		f++
	}
	return f
}

// band is the band that holds the level of rank r.
func (c StepColors) band(r int) int {
	b := 0
	for b+1 < len(c.Bands) && c.Bands[b+1].From <= r+1 {
		b++
	}
	return b
}

// runs are the levels each part of the package holds, of n in the rise order:
// a band's together, or one a level when the filaments cycle. A band that
// starts past the last has none.
func (c StepColors) runs(n int) []stepRun {
	var out []stepRun
	for r := range int32(n) {
		if k := len(out); k > 0 && len(c.Bands) > 0 && c.band(int(r)) == c.band(int(out[k-1].lo)) {
			out[k-1].hi = r
		} else {
			out = append(out, stepRun{r, r})
		}
	}
	return out
}

// floor is the floor's filament.
func (c StepColors) floor() int {
	if len(c.Bands) > 0 {
		return c.Floor
	}
	return 1
}

// frameApart says whether a frame over a floor of so many layers takes the
// floor's filament where the lowest level's differs.
func (c StepColors) frameApart(framed bool, floor int) bool {
	return framed && floor > 0 && c.Frame != FrameLayer && c.floor() != c.filament(0)
}

// colorLevel is a level's layers and its top; one that prints nothing has
// no last layer.
type colorLevel struct {
	first, last int
	top         float64
}

// colorsReport is a stepped contour's filaments. A band the disk leaves
// empty, whose rank empty reports, prints nothing and makes no change.
func colorsReport(steps *StepsReport, c StepColors, framed bool, empty func(rank int) bool, floor float64, p Profile) *ColorsReport {
	ranks := make([]colorLevel, len(steps.Levels))
	for _, l := range steps.Levels {
		if empty == nil || !empty(l.Rank) {
			ranks[l.Rank] = colorLevel{l.From, l.Layer, l.Top}
		}
	}
	r := c.report(colorLevel{1, steps.Floor, floor}, ranks, framed, p)
	r.Levels = nil
	for _, l := range steps.Levels {
		r.Levels = append(r.Levels, c.filament(l.Rank))
	}
	return r
}

// report assigns the filaments and counts the changes: the floor's layers in
// its filament, then each level's in its own and, in the lowest, the frame's
// as well when it takes the floor's.
func (c StepColors) report(floor colorLevel, ranks []colorLevel, framed bool, p Profile) *ColorsReport {
	r := &ColorsReport{Filaments: c.Filaments, Base: c.Base, Cycles: c.Filaments, At: []ColorChange{}, Bands: []ColorRun{},
		Layering: [2]float64{p.FirstLayer, p.LayerHeight}, FloorLayer: floor.last}
	parts := "each band's slab, from the top below it to its own, is a part in its band's filament, cycling over the bands in the rise order after the floor's own when it has one"
	if len(c.Bands) > 0 {
		parts = "each band, from its first level to the next band's, is a part in its own filament, from the top below it, its levels' tops kept"
	}
	frame := "a modifier over the frame gives it the floor's filament"
	if c.Frame == FrameLayer {
		frame = "the frame prints in its own layers' filament"
	}
	r.policy = parts + "; " + frame + "; filaments count from 1, the first"
	if c.Base {
		r.Filaments++
	}
	apart := c.frameApart(framed, floor.last)
	if floor.last > 0 {
		r.Floor = c.floor()
		r.Filaments = max(r.Filaments, r.Floor)
	}
	if framed {
		r.Frame = c.filament(0)
		if apart {
			r.Frame = r.Floor
		}
	}
	ends := func(l colorLevel) {
		if d := math.Abs(l.top - (p.FirstLayer + float64(l.last-1)*p.LayerHeight)); d > r.off {
			r.inside, r.off = l.top, d
		}
	}
	// The filament the last layer ended on, and the one beneath the level,
	// the frame aside.
	cur, below := r.Floor, r.Floor
	if floor.last > 0 {
		ends(floor)
	}
	held := make([]bool, len(c.Bands))
	for k, l := range ranks {
		f := c.filament(k)
		r.Levels = append(r.Levels, f)
		if l.last == 0 {
			continue
		}
		ends(l)
		r.Filaments = max(r.Filaments, f)
		if below != 0 && f != below {
			z := math.Round((p.FirstLayer+float64(l.first-2)*p.LayerHeight)*1e9) / 1e9
			r.At = append(r.At, ColorChange{Layer: l.first, Z: z, From: below, To: f})
		}
		below = f
		if k == 0 && apart {
			// Each layer starts with the filament it ended on, so holding
			// both costs one change, and the last may end on either.
			n := l.last - l.first + 1
			r.Within = n
			r.Changes += n
			if n%2 == 0 {
				cur = r.Floor
			} else {
				cur = f
			}
		} else if cur != f {
			if cur != 0 {
				r.Changes++
			}
			cur = f
		}
		if len(c.Bands) > 0 {
			if b := c.band(k); held[b] {
				last := &r.Bands[len(r.Bands)-1]
				last.To, last.Last, last.Top = k+1, l.last, l.top
				continue
			} else {
				held[b] = true
			}
		}
		r.Bands = append(r.Bands, ColorRun{From: k + 1, To: k + 1, Filament: f, First: l.first, Last: l.last, Top: l.top})
	}
	for b, ok := range held {
		if !ok {
			r.Missing = append(r.Missing, b+1)
		}
	}
	r.Purge = [2]float64{
		float64(r.Changes) * bambuFlushLow * plaDensity / 1000,
		float64(r.Changes) * bambuFlushHigh * plaDensity / 1000,
	}
	return r
}

// record is the assignment as the package's source record keeps it.
func (r *ColorsReport) record() map[string]any {
	return map[string]any{"filaments": r.Filaments, "floor": r.Floor, "frame": r.Frame, "levels": r.Levels, "policy": r.policy}
}

// check notes whether the parts meet between two layers. Where one ends
// inside a layer a slicer gives the whole layer to one filament.
func (r *ColorsReport) check() CheckItem {
	c := CheckItem{ID: "color-layers", Label: "Colors on whole layers", Evidence: Exact, Status: StatusPass, Value: r.off, Limit: 0,
		Detail: "each filament starts between two layers"}
	if r.off > 1e-6 {
		mm := func(v float64) string { return strconv.FormatFloat(v, 'g', 4, 64) }
		c.Status = StatusWarn
		c.Detail = fmt.Sprintf("a part ends at %s mm, %s mm from the end of its layer, so the slicer gives that layer to one filament", mm(r.inside), mm(r.off))
	}
	return c
}

// slopes notes the changes that fall partway up a sloped face, which then shows
// two filaments: one that runs past a landing without a stop, or down across
// one too narrow for its foot and cut. Nothing without one.
func (r *ColorsReport) slopes() []CheckItem {
	long, at := 0.0, []string{}
	for _, a := range r.At {
		if a.Slope > 0 {
			long += a.Slope
			at = append(at, fmt.Sprint(a.Layer))
		}
	}
	if long == 0 {
		return nil
	}
	before := "layer " + at[0]
	if len(at) > 1 {
		before = "layers " + strings.Join(at, ", ")
	}
	return []CheckItem{{ID: "color-slopes", Label: "Changes inside a slope", Evidence: Exact, Status: StatusWarn, Value: long,
		Detail: fmt.Sprintf("the filament changes partway up sloped faces, over %.3g mm, before %s: they show both", long, before)}}
}

// coloredPart is one part of a pre-colored package: its mesh and name,
// its filament, and whether it is a modifier rather than solid.
type coloredPart struct {
	mesh     *Mesh
	name     string
	filament int
	modifier bool
}

// writeColored3MF writes a pre-colored package: a core 3MF whose one
// object gathers the parts as components, a modifier as an object of type
// other, and Bambu Studio's Metadata/model_settings.config giving each
// part its subtype and filament. The writer stays Tangent Garden, so
// Bambu Studio opens it as geometry with its parts' filaments, keeping its
// own printer and filament presets.
func writeColored3MF(w io.Writer, parts []coloredPart, info PackageInfo, lim Limits) error {
	ps := make([]modelPart, len(parts))
	for k, p := range parts {
		ps[k] = modelPart{mesh: p.mesh, name: p.name, other: p.modifier}
	}
	model, long, err := writeModel(ps, info, lim)
	if err != nil {
		return err
	}
	var cfg bytes.Buffer
	cfg.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n<config>\n")
	cfg.WriteString(`  <object id="` + strconv.Itoa(len(parts)+1) + `">` + "\n")
	cfg.WriteString(`    <metadata key="name" value="` + escape(info.Title) + `"/>` + "\n")
	cfg.WriteString(`    <metadata key="extruder" value="` + strconv.Itoa(parts[0].filament) + `"/>` + "\n")
	for k, p := range parts {
		subtype := "normal_part"
		if p.modifier {
			subtype = "modifier_part"
		}
		cfg.WriteString(`    <part id="` + strconv.Itoa(k+1) + `" subtype="` + subtype + `">` + "\n")
		cfg.WriteString(`      <metadata key="name" value="` + escape(p.name) + `"/>` + "\n")
		cfg.WriteString(`      <metadata key="extruder" value="` + strconv.Itoa(p.filament) + `"/>` + "\n")
		cfg.WriteString("    </part>\n")
	}
	cfg.WriteString("  </object>\n</config>\n")
	return writePackage(w, model, long, lim, packagePart{"Metadata/model_settings.config", cfg.Bytes()})
}

// colored writes the pre-colored package of a relief whose slabs are sp,
// lowest first: the floor's, with the portable solid's seat, each band's or
// each level's that prints, called what, and the frame's modifier when it takes the floor's
// filament, from the floor's top to the lowest level's. The settings rebuild
// it and prov is the source's record, both with the filaments in them.
func (s *PlanarSolid) colored(sp *steppedParts, c StepColors, rep *ColorsReport, lowest float64, what string, mount *Mount, p Profile, settings, prov []byte, lim Limits) ([]byte, error) {
	var parts []coloredPart
	if sp.floor != nil {
		if s.Keyhole != nil && s.Keyhole.Bonded == nil {
			// The portable solid's seat, where it was placed, cut into the
			// floor's slab: the slabs above it stand on the grown floor.
			if _, err := cutKeyhole(sp.floor, placedMount(mount, s.Keyhole), lim, seatAsk{}); err != nil {
				return nil, err
			}
		}
		parts = append(parts, coloredPart{mesh: sp.floor, name: "Floor", filament: rep.Floor})
	}
	for i, run := range c.runs(len(sp.stands)) {
		m, t := sp.slabs[i], int(run.lo)
		name := what + " " + strconv.Itoa(t+1)
		if len(c.Bands) > 0 {
			name = "Band " + strconv.Itoa(c.band(t)+1)
		}
		// A disk can leave a level's lines out, and with them its band and
		// those above it: a part with no triangles is no solid.
		if len(m.T) > 0 {
			parts = append(parts, coloredPart{mesh: m, name: name, filament: c.filament(t)})
		}
	}
	if c.frameApart(s.framed, rep.Floor) {
		// From a grid step inside the frame to one past the plaque's edge,
		// each face passed by frameClearance.
		parts = append(parts, coloredPart{mesh: annulus(s.Clip-s.Grid, s.Radius+s.Grid, s.Levels.Rest-frameClearance, lowest+frameClearance, frameSides), name: "Frame", filament: rep.Frame, modifier: true})
	}
	var pkg bytes.Buffer
	if err := writeColored3MF(&pkg, parts, PackageInfo{Title: s.title, Settings: settings, Source: prov,
		Translate: [2]float64{p.Envelope[0] / 2, p.Envelope[1] / 2}}, lim); err != nil {
		return nil, err
	}
	return pkg.Bytes(), nil
}

// annulus is the ring between radii r0 < r1 about the origin from z0 to
// z1, as a closed prism of n sides on each circle.
func annulus(r0, r1, z0, z1 float64, n int) *Mesh {
	m := &Mesh{}
	for _, r := range []float64{r0, r1} {
		for _, z := range []float64{z0, z1} {
			for k := range n {
				p := cmplx.Rect(r, 2*math.Pi*float64(k)/float64(n))
				m.V = append(m.V, real(p), imag(p), z)
			}
		}
	}
	// Rings: inner bottom, inner top, outer bottom, outer top.
	at := func(ring, k int) int32 { return int32(ring*n + k%n) }
	quad := func(a, b, c, d int32) { m.T = append(m.T, a, b, c, a, c, d) }
	for k := range n {
		quad(at(2, k), at(2, k+1), at(3, k+1), at(3, k)) // outer wall, outward
		quad(at(0, k+1), at(0, k), at(1, k), at(1, k+1)) // inner wall, inward
		quad(at(3, k), at(3, k+1), at(1, k+1), at(1, k)) // top
		quad(at(0, k), at(0, k+1), at(2, k+1), at(2, k)) // bottom
	}
	return m
}

// frameClearance takes the frame's modifier this far past the floor's
// top and the frame's, in millimeters, so that its faces don't coincide
// with theirs, which Bambu Studio draws flickering through each other. It
// changes no layer: Bambu Studio slices each layer at its middle, at
// least 0.02 mm from its ends at its finest layers (0.04 mm, with a
// 0.2 mm nozzle). The floor beneath is the frame's filament already.
const frameClearance = 0.01

// frameSides is the modifier's sides on each circle: on a plaque as wide
// as the X1C's bed, 256 mm, its chords fall at most 0.003 mm inside the
// circle, far within the grid step it reaches past the frame by.
const frameSides = 512
