package physical

// A packing that climbs by generation (#777): each of a garden's circles
// stands level at a height set by the generation it was born in, so the
// plaque keeps the order in which the gaps were filled.
//
// A circle's rank is the generation the engine first makes it in
// (engine/apollonian.go), 0 for every seed circle. Neither its size, its number
// nor how it is drawn enters, and an inversive view, which changes every size,
// changes no rank. Each generation is a landing (landings.go) a whole number of
// the printer's layers past the one before. So another generation, a finer
// cutoff or a larger plaque adds steps at the end and moves none: climbing up,
// no circle moves at all, and turned around, where the last generation that
// prints has the low rise, all of them rise together.
//
// The circle that holds the rest is one of the packing's, not a frame. It has
// its own generation's height like any other.
//
// Every circle enters the climb whole, as a ring at one height (climbStroke),
// so the climb's rule holds at each contact: the higher circle stands over its
// whole width, and the lower one's own walls run on past it (nested.go). Docs: docs/mathematics.md, Circles that rise by generation.

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"

	"tangentgarden/engine"
)

// Births asks for a garden whose circles climb by generation.
//
//   - Order is OrderUp, the seed circles low, or OrderDown, the seed circles
//     high.
//   - Layers is how many of the printer's ordinary layers each generation
//     stands past the one before.
//   - Riser and Chamfer shape the steps where circles meet, as a climb's
//     (risers.go).
//
// The design's relief is the lowest generation's rise.
type Births struct {
	Order   string `json:"order"`
	Layers  int    `json:"layers"`
	Riser   string `json:"riser,omitempty"`
	Chamfer int    `json:"chamfer,omitempty"`
}

// BirthNumbers is how many numbers BirthReport.Circles has for each circle.
const BirthNumbers = 9

// BirthReport is what a climb by generation did. Rim is the place in Circles of
// the circle that holds the rest, and Generations lists every generation of the
// packing, whether or not any of it prints.
//
// Circles has nine numbers for each circle that prints, in the order of the
// relief's paths, which is the order of birth: its number in the packing, from
// 0; its generation; its curvature in the seed's units; its center and radius
// in millimeters; and the numbers of the three circles it was born between, −1
// for a seed's and for a side no circle draws. It travels with the mesh.
type BirthReport struct {
	Order       string            `json:"order"`
	Layers      int               `json:"layers"`
	Rim         int               `json:"rim"`
	Generations []BirthGeneration `json:"generations"`
	Circles     []float64         `json:"-"`
}

// BirthGeneration is a generation's circles that print, those the whole-circle
// cutoff left out, and the top the first of them stand at, in millimeters above
// the bed, 0 where none prints.
type BirthGeneration struct {
	Generation int     `json:"generation"`
	Circles    int     `json:"circles"`
	Left       int     `json:"left"`
	Top        float64 `json:"top"`
}

func (b *Births) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	switch {
	case q.Source.Kind != PlanarGarden:
		return bad("births", "Only a garden's circles are born in generations.")
	case q.Climb != nil || q.Density != nil:
		return bad("births", "Choose one height: circles that rise by generation, or another climb.")
	case b.Order != OrderUp && b.Order != OrderDown:
		return bad("births.order", "Choose which generations stand low: up from the first, or down from it.")
	case b.Layers < 1:
		return bad("births.layers", "Layers per generation is a whole number, 1 or more.")
	case q.Design.Treatment != Raised:
		return bad("design.treatment", "Only raised lines climb.")
	case q.Design.Floor == 0:
		return bad("design.floor", "A climbing relief needs a floor.")
	case q.Design.FaceDown:
		return bad("design.faceDown", "A climbing relief prints face up.")
	}
	return bornField((&Climb{Levels: 2, Riser: b.Riser, Chamfer: b.Chamfer}).validateRiser())
}

// bornField names a climb's field as this request has it.
func bornField(err error) error { return renamedClimb(err, "births.", "more layers per generation") }

// renamedClimb gives a climb's field the name it has under prefix, where a taller
// step takes what rather than fewer landings.
func renamedClimb(err error, prefix, what string) error {
	var fe *FieldError
	if errors.As(err, &fe) {
		if rest, ok := strings.CutPrefix(fe.Field, "climb."); ok {
			fe.Field = prefix + rest
			fe.Message = strings.Replace(fe.Message, "fewer landings", what, 1)
		}
	}
	return err
}

// generations is how many a garden's request may grow, its seeds the first.
func (src *PlanarSource) generations() int {
	var g engine.GardenRequest
	if json.Unmarshal(src.Garden, &g) != nil {
		return 0
	}
	return g.Depth + 1
}

// climb is the climb these births make, latest the last generation that
// prints: a level for each generation, whole layers apart.
func (b *Births) climb(latest int, low float64, p Profile) (*Climb, error) {
	if latest == 0 {
		return nil, &FieldError{"births", "Nothing climbs here: only the seed circles print, and they are one generation. Enlarge the plaque, add generations, or choose one height."}
	}
	// To the picometer, as landings are.
	step := math.Round(float64(b.Layers)*p.LayerHeight*1e9) / 1e9
	high := low + float64(latest)*step
	if high > maxClimbHigh {
		return nil, &FieldError{"births.layers", fmt.Sprintf("At %d layers each, %d generations rise past %s mm. Use fewer layers per generation.", b.Layers, latest+1, grouped(maxClimbHigh))}
	}
	return &Climb{High: high, Levels: latest + 1, Riser: b.Riser, Chamfer: b.Chamfer}, nil
}

// place is how far up the climb a generation stands, 0–1.
func (b *Births) place(generation, latest int) float64 {
	if b.Order == OrderDown {
		generation = latest - generation
	}
	return float64(generation) / float64(latest)
}

// report lists the circles printed, kept saying which by their places in the
// packing.
func (b *Births) report(c *climbField, g engine.GardenResult, rim int, kept []bool, paths []planarPath, mm func(complex128) complex128, scale float64, latest int) *BirthReport {
	r := &BirthReport{Order: b.Order, Layers: b.Layers}
	for i, p := range paths {
		generation := int(g.Generation[i])
		for len(r.Generations) <= generation {
			r.Generations = append(r.Generations, BirthGeneration{Generation: len(r.Generations)})
		}
		of := &r.Generations[generation]
		if !kept[i] {
			of.Left++
			continue
		}
		of.Circles++
		of.Top = c.top(b.place(generation, latest))
		if i == rim {
			r.Rim = len(r.Circles) / BirthNumbers
		}
		at := mm(p.center)
		r.Circles = append(r.Circles, float64(i), g.Generation[i], g.Curvature[i], real(at), imag(at), p.radius*scale)
		for _, k := range g.Parents[i] {
			r.Circles = append(r.Circles, math.Max(k, -1))
		}
	}
	return r
}

// check notes the generations that print nothing.
func (r *BirthReport) check() CheckItem {
	c := CheckItem{ID: "births", Label: "Generations that print", Evidence: Exact, Status: StatusPass, Limit: float64(len(r.Generations))}
	var none []int
	for _, g := range r.Generations {
		if g.Circles > 0 {
			c.Value++
		} else {
			none = append(none, g.Generation)
		}
	}
	c.Detail = fmt.Sprintf("all %d, the seed circles' first", len(r.Generations))
	if len(none) > 0 {
		c.Status = StatusWarn
		are := "generation"
		if len(none) > 1 {
			are = "generations"
		}
		c.Detail = fmt.Sprintf("%g of %d: every circle of %s %s after the seeds is too small", c.Value, len(r.Generations), are, spread(none))
	}
	return c
}
