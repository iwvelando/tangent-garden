package physical

// Pre-colored stepped reliefs (#750). A stepped field-contour relief can
// be saved a second time with its filaments assigned, for Bambu Studio.
// The solid is the stack of slabs the stepped mesher builds (stepped.go):
// the floor, then each band's slab from the top below it to its own. Each
// slab is a part of one object, and Bambu Studio's per-part config,
// Metadata/model_settings.config, gives each its filament: the filaments
// cycle over the bands in the rise order, after the floor's own when it
// has one. A framed plaque's frame stands in the lowest band's slab; when
// the floor has a filament of its own, a modifier over the frame, an
// object of type other that no other slicer prints, gives the frame the
// floor's. Bambu Studio reads that config from a package another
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
)

// StepColors assigns filaments to a stepped relief's bands: Filaments
// cycle over them in the rise order, the lowest band taking the first;
// with Base, the floor (and the frame) take one more of their own, the
// first, and the bands' follow it.
type StepColors struct {
	Filaments int  `json:"filaments"`
	Base      bool `json:"base,omitempty"`
}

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

// ColorsReport is a pre-colored relief's filaments: how many the package
// uses, the floor's and the frame's (0 without one), each level's in the
// request's order, and the filament changes Bambu Studio makes going up
// the layers, starting each layer with the filament it ended the last on,
// with their purge in grams, least and most.
type ColorsReport struct {
	Filaments int        `json:"filaments"`
	Base      bool       `json:"base,omitempty"`
	Floor     int        `json:"floor"`
	Frame     int        `json:"frame"`
	Levels    []int      `json:"levels"`
	Changes   int        `json:"changes"`
	Purge     [2]float64 `json:"purge"`
}

// validateColors refuses filaments where they have no meaning, each
// refusal under its own field. It reads only the request.
func (q FractalSolidRequest) validateColors() error {
	c := q.Colors
	if c == nil {
		return nil
	}
	if q.Steps == nil {
		return &FieldError{Field: "colors", Message: "Only stepped levels take filaments of their own: turn on Step the levels, or turn filaments off."}
	}
	n := 0
	if q.Source.Contour != nil {
		n = len(q.Source.Contour.Levels)
	}
	if n < 2 {
		return &FieldError{Field: "colors.filaments", Message: "Filaments alternate over two or more levels: add a level, or turn filaments off."}
	}
	if c.Filaments < 2 || c.Filaments > n {
		return &FieldError{Field: "colors.filaments", Message: fmt.Sprintf("Filaments is a whole number from 2 to the number of levels, %d.", n)}
	}
	if c.Base && q.Design.Openwork() {
		return &FieldError{Field: "colors.base", Message: "Openwork has no floor to print in a filament of its own."}
	}
	if c.Base && c.Filaments+1 > MaxFilaments {
		return &FieldError{Field: "colors.filaments", Message: fmt.Sprintf("Bambu Studio holds at most %d filaments: choose at most %d for the levels beside the floor's own.", MaxFilaments, MaxFilaments-1)}
	}
	if c.Filaments > MaxFilaments {
		return &FieldError{Field: "colors.filaments", Message: fmt.Sprintf("Bambu Studio holds at most %d filaments.", MaxFilaments)}
	}
	return nil
}

// bandFilament is the filament of the band of rank r.
func (c StepColors) bandFilament(r int) int {
	f := 1 + r%c.Filaments
	if c.Base {
		f++
	}
	return f
}

// colorsReport assigns the filaments and counts the changes: the floor's
// layers in the floor's filament, then each band's layers in its own and,
// in the lowest band of a framed plaque whose floor has its own filament,
// the floor's as well, for the frame. A band the disk leaves empty, whose
// rank empty reports, prints nothing and makes no change.
func colorsReport(steps *StepsReport, c StepColors, framed bool, empty func(rank int) bool) *ColorsReport {
	r := &ColorsReport{Filaments: c.Filaments, Base: c.Base}
	if c.Base {
		r.Filaments++
	}
	if steps.Floor > 0 {
		r.Floor = 1
	}
	if framed {
		r.Frame = c.bandFilament(0)
		if c.Base {
			r.Frame = 1
		}
	}
	ranks := make([]LevelStep, len(steps.Levels))
	for _, l := range steps.Levels {
		r.Levels = append(r.Levels, c.bandFilament(l.Rank))
		ranks[l.Rank] = l
	}
	cur := 0
	use := func(set ...int) {
		// The one the last layer ended on first, when this layer has it.
		for k, f := range set {
			if f == cur && k > 0 {
				set[0], set[k] = set[k], set[0]
			}
		}
		for _, f := range set {
			if f != cur {
				if cur != 0 {
					r.Changes++
				}
				cur = f
			}
		}
	}
	for range steps.Floor {
		use(r.Floor)
	}
	for _, l := range ranks {
		if empty != nil && empty(l.Rank) {
			continue
		}
		for range l.Layer - l.From + 1 {
			if l.Rank == 0 && framed && c.Base {
				use(c.bandFilament(0), r.Frame)
			} else {
				use(c.bandFilament(l.Rank))
			}
		}
	}
	r.Purge = [2]float64{
		float64(r.Changes) * bambuFlushLow * plaDensity / 1000,
		float64(r.Changes) * bambuFlushHigh * plaDensity / 1000,
	}
	return r
}

// coloredPart is one part of a pre-colored package: its mesh and name,
// its filament, and whether it is a modifier rather than solid.
type coloredPart struct {
	mesh     *Mesh
	name     string
	filament int
	modifier bool
}

// coloredContentTypes adds Bambu Studio's config part to a core package's
// content types.
const coloredContentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="application/xml"/></Types>`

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
	model, err := writeModel(ps, info, lim)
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
	return writeParts(w, []packagePart{
		{"[Content_Types].xml", []byte(coloredContentTypes)},
		{"_rels/.rels", []byte(relationships)},
		{"3D/3dmodel.model", model},
		{"Metadata/model_settings.config", cfg.Bytes()},
	}, lim)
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
