package zoetrope

import (
	"fmt"
	"math"

	"tangentgarden/engine"
	"tangentgarden/engine/threebody"
)

// Style is how the pictures are drawn. Upright turns the orbit a quarter
// turn counterclockwise, so that a lying eight stands. Body is a mark's
// height and Line the orbit's drawn width (0 leaves it out); Margin is kept
// clear inside each picture's edges. Stretch widens the artwork, marks and
// orbit alike, so that the observer sees it in proportion.
type Style struct {
	Upright bool    `json:"upright"`
	Margin  float64 `json:"margin"`
	Body    float64 `json:"body"`
	Line    float64 `json:"line"`
	Stretch float64 `json:"stretch"`
}

// Strip is the pictures in order, laid flat: each TileWidth by TileHeight,
// its points measured from the middle of its lower edge, rightward and up
// as the observer sees them. All share one transform: a point p of the
// history is drawn at (Stretch·Scale·u, TileHeight/2 + Scale·v), where
// (u, v) is p − Center, turned a quarter turn counterclockwise when upright.
type Strip struct {
	Style      Style   `json:"style"`
	TileWidth  float64 `json:"tileWidth"`
	TileHeight float64 `json:"tileHeight"`
	// IDs name the pictures and Times are their physical times. Places[k][i]
	// is body i's center in picture k.
	IDs    []string       `json:"ids"`
	Times  []float64      `json:"times"`
	Places [][]engine.Vec `json:"places"`
	// Paths are the bodies' closed paths over the period.
	Paths [3][]engine.Vec `json:"paths"`
	// Marks are the bodies' outlines about their centers, each a list of
	// contours; a contour inside another is a hole. They differ in shape,
	// so the bodies are told apart without color.
	Marks [3][][]engine.Vec `json:"marks"`
	// Center is the point of the history drawn at a picture's middle, and
	// Scale is millimeters of height per length of the history.
	Center engine.Vec `json:"center"`
	Scale  float64    `json:"scale"`
	// Size is how tall the orbit looks.
	Size float64 `json:"size"`
	// Clearance is the smallest gap between two marks in any picture, as
	// the observer sees it, in millimeters of height.
	Clearance float64 `json:"clearance"`
	// Leap compares each body's step to the next picture with the distance
	// to the nearest other body there (see Leap).
	Leap float64 `json:"leap"`
}

// RingHole is the ring's hole as a share of its height. The marks, in half
// heights, are a disk, a ring and a triangle pointing up.
const RingHole = 0.6

var triangle = [3]engine.Vec{{X: 0, Y: 1}, {X: -math.Sqrt(3) / 2, Y: -0.5}, {X: math.Sqrt(3) / 2, Y: -0.5}}

// Draw lays a loop's phases out as a drum's pictures, all at one scale
// about one center, as large as the margins allow.
func Draw(l *threebody.Loop, d Drum, s Style) (*Strip, error) {
	if !(s.Margin >= 0) || 2*s.Margin >= math.Min(d.TileHeight, d.TileWidth()) {
		return nil, fieldErr("style.margin", "The margin must leave room inside a %.4g by %.4g mm picture.", d.TileWidth(), d.TileHeight)
	}
	if !(s.Line >= 0) || math.IsInf(s.Line, 0) {
		return nil, fieldErr("style.line", "The orbit's line must be 0 or wider.")
	}
	if !(s.Stretch > 0) || math.IsInf(s.Stretch, 0) {
		return nil, fieldErr("style.stretch", "The stretch must be above 0.")
	}
	if !(s.Body > 0) {
		return nil, fieldErr("style.body", "The marks must be taller than 0.")
	}
	turn := func(p engine.Vec) engine.Vec {
		if s.Upright {
			return engine.Vec{X: -p.Y, Y: p.X}
		}
		return p
	}
	lo, hi := engine.Vec{X: math.Inf(1), Y: math.Inf(1)}, engine.Vec{X: math.Inf(-1), Y: math.Inf(-1)}
	reach := func(p engine.Vec) {
		q := turn(p)
		lo.X, hi.X = math.Min(lo.X, q.X), math.Max(hi.X, q.X)
		lo.Y, hi.Y = math.Min(lo.Y, q.Y), math.Max(hi.Y, q.Y)
	}
	for _, f := range l.Frames {
		for _, p := range f.Positions {
			reach(p)
		}
	}
	for _, path := range l.Paths {
		for _, p := range path {
			reach(p)
		}
	}
	room := [2]float64{(d.TileWidth()-2*s.Margin)/s.Stretch - s.Body, d.TileHeight - 2*s.Margin - s.Body}
	scale := math.Min(room[0]/(hi.X-lo.X), room[1]/(hi.Y-lo.Y))
	if !(scale > 0) || math.IsInf(scale, 0) {
		return nil, fieldErr("style.body", "The marks leave the orbit no room: make them smaller than %.4g mm.", s.Body+math.Min(room[0], room[1]))
	}
	mid := engine.Vec{X: (lo.X + hi.X) / 2, Y: (lo.Y + hi.Y) / 2}
	place := func(p engine.Vec) engine.Vec {
		q := turn(p)
		return engine.Vec{X: (q.X - mid.X) * scale * s.Stretch, Y: (q.Y-mid.Y)*scale + d.TileHeight/2}
	}
	out := &Strip{Style: s, TileWidth: d.TileWidth(), TileHeight: d.TileHeight, Center: mid, Scale: scale, Size: (hi.Y - lo.Y) * scale, Clearance: math.Inf(1), Leap: Leap(l)}
	if s.Upright {
		out.Center = engine.Vec{X: mid.Y, Y: -mid.X}
	}
	for k, f := range l.Frames {
		row := make([]engine.Vec, len(f.Positions))
		for i, p := range f.Positions {
			row[i] = place(p)
			for _, q := range f.Positions[:i] {
				out.Clearance = math.Min(out.Clearance, math.Hypot(p.X-q.X, p.Y-q.Y)*scale-s.Body)
			}
		}
		out.IDs, out.Times, out.Places = append(out.IDs, fmt.Sprintf("picture/%d", k+1)), append(out.Times, f.Time), append(out.Places, row)
	}
	for i, path := range l.Paths {
		for _, p := range path {
			out.Paths[i] = append(out.Paths[i], place(p))
		}
	}
	h := s.Body / 2
	circle := func(r float64) []engine.Vec {
		pts := make([]engine.Vec, 72)
		for k := range pts {
			y, x := math.Sincos(2 * math.Pi * float64(k) / float64(len(pts)))
			pts[k] = engine.Vec{X: r * x * s.Stretch, Y: r * y}
		}
		return pts
	}
	out.Marks[0] = [][]engine.Vec{circle(h)}
	out.Marks[1] = [][]engine.Vec{circle(h), circle(h * RingHole)}
	var tri []engine.Vec
	for _, p := range triangle {
		tri = append(tri, engine.Vec{X: p.X * h * s.Stretch, Y: p.Y * h})
	}
	out.Marks[2] = [][]engine.Vec{tri}
	return out, nil
}

// Leap is the largest ratio, over the pictures and bodies, of a body's step
// to the next picture to the distance from where it is to the nearest other
// body there. Below 1 the nearest mark in the next picture is always the
// same body, so an eye that joins nearest marks follows the bodies; above 1
// it can join different ones.
func Leap(l *threebody.Loop) float64 {
	worst := 0.0
	for k, f := range l.Frames {
		next := l.Frames[(k+1)%len(l.Frames)].Positions
		for i, p := range f.Positions {
			other := math.Inf(1)
			for j, q := range next {
				if j != i {
					other = math.Min(other, math.Hypot(q.X-p.X, q.Y-p.Y))
				}
			}
			worst = math.Max(worst, math.Hypot(next[i].X-p.X, next[i].Y-p.Y)/other)
		}
	}
	return worst
}

// inBody reports whether a point, offset from body i's center along the
// strip and up, is inside its mark (i from 1).
func (s *Strip) inBody(i int, dx, dy float64) bool {
	h := s.Style.Body / 2
	x, y := dx/s.Style.Stretch/h, dy/h
	switch r := math.Hypot(x, y); i {
	case 1:
		return r <= 1
	case 2:
		return r <= 1 && r >= RingHole
	}
	return y >= -0.5 && math.Abs(x) <= (1-y)/math.Sqrt(3)
}

// Distinct is how much of the contrast between the two most alike marks
// is left once they are blurred along the strip: for each two marks, the
// largest difference in ink at any one point, and of those the least. It
// is 1 while some point still shows one mark's ink and the other's bare
// paper.
func (s *Strip) Distinct(blur float64) float64 {
	const nx, ny, nb = 160, 49, 64
	w := s.Style.Body*s.Style.Stretch + blur
	var apart [3][3]float64
	for a := range nx + 1 {
		for b := range ny {
			x, y := w*(float64(a)/nx-0.5), s.Style.Body*((float64(b)+0.5)/ny-0.5)
			var ink [3]float64
			for i := range ink {
				for q := range nb {
					if s.inBody(i+1, x+blur*((float64(q)+0.5)/nb-0.5), y) {
						ink[i] += 1.0 / nb
					}
				}
			}
			for i := range ink {
				for j := range i {
					apart[i][j] = math.Max(apart[i][j], math.Abs(ink[i]-ink[j]))
				}
			}
		}
	}
	return math.Min(apart[1][0], math.Min(apart[2][0], apart[2][1]))
}
