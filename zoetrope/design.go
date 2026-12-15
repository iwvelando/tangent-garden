package zoetrope

import (
	"errors"
	"math"
	"strings"

	"tangentgarden/engine"
	"tangentgarden/engine/threebody"
)

// Request asks for a drum that plays one period of a three-body history:
// the study's own initial state and duration, and about when the motion
// returns (0 when no period is known). The history's samples are not used.
type Request struct {
	History threebody.Request `json:"history"`
	Period  float64           `json:"period"`
	Drum    Design            `json:"drum"`
}

// Design is what a person chooses; Plan works out the drum from it.
// Lengths are millimeters.
type Design struct {
	// Start is the first picture's physical time in the history, within its
	// first period: later starts only repeat the same pictures.
	Start float64 `json:"start"`
	// Count is a whole number of pictures.
	Count float64 `json:"count"`
	// Radius is from the axis to the middle of a picture.
	Radius     float64 `json:"radius"`
	TileHeight float64 `json:"tileHeight"`
	// Gap is from the pictures' top to the slits.
	Gap        float64 `json:"gap"`
	Slit       float64 `json:"slit"`
	SlitHeight float64 `json:"slitHeight"`
	Wall       float64 `json:"wall"`
	// Distance and Height are the eye's, from the axis and above the
	// pictures' lower edge.
	Distance float64 `json:"distance"`
	Height   float64 `json:"height"`
	Upright  bool    `json:"upright"`
	Body     float64 `json:"body"`
	Line     float64 `json:"line"`
	Margin   float64 `json:"margin"`
	// Light is how many times brighter the inside is lit than the outside.
	Light float64 `json:"light"`
}

// tileRoom is left between a picture's corners and the slit wall, for the
// tile's own thickness and its fit. No tile has been modeled yet: the
// printed drum (#736) settles it, and the sightlines follow from its value.
const tileRoom = 3

// Opening is the design the study opens with.
func Opening() Design {
	return Design{
		Count: 16, Radius: 90, TileHeight: 52, Gap: 4, Slit: 3, SlitHeight: 40, Wall: 2,
		Distance: 350, Height: 145, Upright: true, Body: 7.5, Line: 1.2, Margin: 1.5, Light: 3,
	}
}

// drum is the drum the design describes.
func (q Design) drum() Drum {
	d := Drum{
		Count: int(q.Count), Radius: q.Radius, Wall: q.Wall, Slit: q.Slit,
		SlitBottom: q.TileHeight + q.Gap, SlitTop: q.TileHeight + q.Gap + q.SlitHeight,
		TileHeight: q.TileHeight, Distance: q.Distance, Height: q.Height,
	}
	d.Shell = d.reach() + tileRoom
	return d
}

// Build is a drum with its optics, its pictures drawn for them, the share
// of the marks' contrast the blur leaves, the light, and the display's
// table of sightlines.
type Build struct {
	Drum     Drum         `json:"drum"`
	Optics   Optics       `json:"optics"`
	Strip    *Strip       `json:"strip"`
	Distinct float64      `json:"distinct"`
	Light    Illumination `json:"light"`
	View     View         `json:"view"`
}

// Report is the loop the history makes, if it makes one, and then the drum
// that plays it. Without one the loop says why.
type Report struct {
	Loop  *threebody.Loop `json:"loop"`
	Build *Build          `json:"build,omitempty"`
}

// pathPoints draws the orbit within a 4,000th of a picture's height of
// itself, 0.01 mm in the opening drum.
const pathPoints = 240

// Plan works a design out. Refusals name the request's own fields.
func Plan(q Request) (*Report, error) {
	r, err := plan(q)
	var fe *engine.FieldError
	if errors.As(err, &fe) {
		group, name, ok := strings.Cut(fe.Field, ".")
		if !ok || (group != "drum" && group != "style" && group != "loop") {
			return nil, &engine.FieldError{Field: "history." + fe.Field, Message: fe.Message}
		}
		switch name {
		case "slitBottom":
			name = "gap"
		case "slitTop":
			name = "slitHeight"
		}
		return nil, &engine.FieldError{Field: "drum." + name, Message: fe.Message}
	}
	return r, err
}

// most bounds every length, in millimeters, and the light: a kilometer, far
// past any drum, and the range a study's link holds. The view is right at
// 10¹⁵ times the opening drum and breaks at 10¹⁸, where the squares of its
// lengths overflow the page's single precision.
const most = 1_000_000

func (q Design) bounded() error {
	for _, f := range []struct {
		name, label string
		v           float64
	}{
		{"radius", "The picture radius", q.Radius}, {"tileHeight", "The picture height", q.TileHeight},
		{"gap", "The gap", q.Gap}, {"slit", "The slit width", q.Slit}, {"slitHeight", "The slits' height", q.SlitHeight},
		{"wall", "The wall thickness", q.Wall}, {"distance", "The eye's distance", q.Distance},
		{"height", "The eye's height", q.Height}, {"body", "The marks' size", q.Body},
		{"line", "The orbit's line", q.Line}, {"margin", "The margin", q.Margin},
	} {
		if f.v > most {
			return fieldErr("drum."+f.name, "%s must be at most 1,000,000 mm.", f.label)
		}
	}
	if q.Light > most {
		return fieldErr("drum.light", "The light inside must be at most 1,000,000 times the light outside.")
	}
	return nil
}

func plan(q Request) (*Report, error) {
	d := q.Drum
	if err := d.bounded(); err != nil {
		return nil, err
	}
	if d.Count != math.Trunc(d.Count) || math.Abs(d.Count) > math.MaxInt32 {
		return nil, fieldErr("drum.count", "The number of pictures must be a whole number.")
	}
	if !(d.Light > 0) || math.IsInf(d.Light, 0) {
		return nil, fieldErr("drum.light", "The light inside must be above 0 times the light outside.")
	}
	if !(d.SlitHeight > 0) {
		return nil, fieldErr("drum.slitHeight", "The slits' height must be above 0.")
	}
	drum := d.drum()
	if err := drum.Validate(); err != nil {
		return nil, err
	}
	if !(q.Period > 0) {
		return &Report{Loop: &threebody.Loop{Reason: "No period is known for this motion, so there is no loop to cut into pictures."}}, nil
	}
	if d.Start >= q.Period {
		return nil, fieldErr("drum.start", "The first picture must come before one period, %.6g, has passed: later ones repeat.", q.Period)
	}
	loop, err := q.History.Loop(threebody.LoopPlan{Start: d.Start, Period: q.Period, Count: drum.Count, Path: pathPoints})
	if err != nil || !loop.Eligible {
		return &Report{Loop: loop}, err
	}
	b := &Build{Drum: drum, Optics: drum.Optics()}
	b.Strip, err = Draw(loop, drum, Style{Upright: d.Upright, Margin: d.Margin, Body: d.Body, Line: d.Line, Stretch: b.Optics.Stretch})
	if err != nil {
		return nil, err
	}
	b.Distinct = b.Strip.Distinct(b.Optics.Blur)
	b.Light = Light(b.Optics.Open, d.Light)
	b.View = drum.View(viewColumns)
	return &Report{Loop: loop, Build: b}, nil
}

// The shares of the light falling on them that surfaces send back: light
// and dark filament, and the drum's black outside. Nominal values, not
// measurements.
const (
	paperShade = 0.8
	inkShade   = 0.05
	blackShade = 0.05
)

// Illumination is the brightness an eye averages over many slits, as a
// share of the light falling on the outside: the pictures' light ground,
// their ink, and the drum's outside, which is what the eye sees while no
// slit is there. Veil is the last one's part. Contrast is
// (paper − ink)/(paper + ink).
type Illumination struct {
	Paper    float64 `json:"paper"`
	Ink      float64 `json:"ink"`
	Veil     float64 `json:"veil"`
	Contrast float64 `json:"contrast"`
}

// Light averages the picture and the drum's outside over the time.
func Light(open, inside float64) Illumination {
	l := Illumination{Veil: (1 - open) * blackShade}
	l.Paper, l.Ink = open*inside*paperShade+l.Veil, open*inside*inkShade+l.Veil
	l.Contrast = (l.Paper - l.Ink) / (l.Paper + l.Ink)
	return l
}

// SightStride is the numbers in one row of a View's table: the drum's
// turning when slit 0 opens the column's line of sight and when it shuts;
// where along the strip the line then meets the pictures, at the start,
// middle and end; and the depths of the pictures and of the wall's outside
// and inside. A column that never opens has both turnings 0.
const SightStride = 8

const viewColumns = 1024

// View is the drum's sightlines for a display: evenly spaced slopes from
// −Edge to Edge, the widest ever open, each at its column's middle.
type View struct {
	Columns int       `json:"columns"`
	Edge    float64   `json:"edge"`
	Table   []float64 `json:"table"`
}

// View tabulates the drum's lines of sight.
func (d Drum) View(columns int) View {
	v := View{Columns: columns, Edge: d.edge(), Table: make([]float64, 0, columns*SightStride)}
	for c := range columns {
		slope := -v.Edge + 2*v.Edge*(float64(c)+0.5)/float64(columns)
		w, ok := d.Window(slope)
		if !ok {
			v.Table = append(v.Table, make([]float64, SightStride)...)
			continue
		}
		a, b, e := d.Meet(slope, w.From), d.Meet(slope, w.middle()), d.Meet(slope, w.To)
		outside, _, _ := d.depths(slope, d.Shell+d.Wall)
		inside, _, _ := d.depths(slope, d.Shell)
		v.Table = append(v.Table, w.From, w.To, a.along, b.along, e.along, b.Depth, outside, inside)
	}
	return v
}
