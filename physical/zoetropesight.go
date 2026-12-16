package physical

// What the eye meets through the printed drum: lines of sight followed
// through the assembled solids, every one of which is in the files.

import (
	"fmt"
	"math"

	"tangentgarden/zoetrope"
)

// sightline is the line from the eye with a slope and a rise, per unit of
// depth, in the frame of a drum that has turned so far.
func (g *zoetropeShape) sightline(slope, rise, turned float64) (o, d vec3) {
	sin, cos := math.Sincos(turned)
	back := func(x, y float64) (float64, float64) { return x*cos + y*sin, y*cos - x*sin }
	o[0], o[1] = back(0, -g.drum.Distance)
	d[0], d[1] = back(slope, 1)
	o[2], d[2] = g.drum.Height, rise
	return
}

// overRim reports whether a line of sight passes over the drum's wall and not
// through a slit: the eye then sees the far side all the time, as a blur.
func (g *zoetropeShape) overRim(slope, rise float64) bool {
	depth, ok := g.drum.Enter(slope)
	return ok && g.drum.Height+depth*rise > g.drum.SlitTop+zoetropeRim
}

// zoetropeSights is the most pictures whose bodies are looked for, spread
// evenly through the order with the first and the last.
const zoetropeSights = 64

// checkSight looks through each slit at the opposite tile's three bodies:
// the disk's and the triangle's middles must show ink, and the ring's its
// hole, where the study puts them, as the drum turns forward; and over the
// whole of the first picture between its rails.
func (s *ZoetropeSolid) checkSight(g *zoetropeShape, b *zoetrope.Build, tree *rayTree) {
	parts := s.Assembled.Parts
	over := false
	// look is the part seen at a point of picture k, its face or the ink's
	// edge; −1 if something else stands before it.
	look := func(k int, x, z float64) int32 {
		slope, turned := b.Drum.Aim(k, x)
		m := b.Drum.Meet(slope, turned)
		rise := (z - g.drum.Height) / m.Depth
		if g.overRim(slope, rise) {
			over = true
			return -1
		}
		o, d := g.sightline(slope, rise, turned)
		t, at := tree.first(o, d)
		if t < 0 {
			return -1
		}
		// How far out along the picture's own middle the line has come.
		sin, cos := math.Sincos(math.Pi/2 - 2*g.alpha*float64(k))
		out := (o[0]+at*d[0])*cos + (o[1]+at*d[1])*sin
		if p := parts[t]; p >= ZoetropePartTile && out > g.drum.Radius-1e-6 && out < g.drum.Radius+g.relief+1e-6 {
			return p
		}
		return -1
	}
	n, seen, asked := g.n, 0, 0
	first := ""
	for i := range min(n, zoetropeSights) {
		k := i
		if n > zoetropeSights {
			k = i * (n - 1) / (zoetropeSights - 1)
		}
		for body, want := range [3]int32{ZoetropePartInk, ZoetropePartTile, ZoetropePartInk} {
			asked++
			p := b.Strip.Places[k][body]
			if look(k, p.X, p.Y) == want {
				seen++
			} else if first == "" {
				first = fmt.Sprintf("body %d of picture %d", body+1, k+1)
			}
		}
	}
	clear, all := 0, 0
	for i := range 13 {
		for j := range 21 {
			all++
			x, z := (g.lip-0.5)*(float64(i)/6-1), g.drum.TileHeight*(0.02+0.96*float64(j)/20)
			if look(0, x, z) >= 0 {
				clear++
			}
		}
	}
	c := CheckItem{ID: "sight", Label: "Sight lines", Required: true, Evidence: Measured, Status: pass(seen == asked && clear == all), Value: float64(seen), Limit: float64(asked),
		Detail: fmt.Sprintf("from the eye, through each slit, the three bodies of the picture opposite stand where the study puts them, in order from picture 1 to %d and on to 1", n)}
	if n > zoetropeSights {
		c.Detail += fmt.Sprintf("; %d pictures were looked at", zoetropeSights)
	}
	if c.Status != StatusPass {
		c.Detail = first + " is not seen where the study puts it"
		if clear < all {
			c.Detail = fmt.Sprintf("%s of the first picture is hidden from the eye", share(1-float64(clear)/float64(all)))
		}
		if over {
			c.Detail = "the eye looks over the rim at the pictures rushing past, not through the slits"
		}
		// A range narrower than its ends' rounding is none worth aiming for.
		if high := b.Optics.EyeHigh; high-g.eye > 0.02*high {
			c.Hint = fmt.Sprintf("Return to the zoetrope and set the eye's height between %s and %s mm.", atLeast(g.eye), atMost(high))
		} else {
			c.Hint = "Return to the zoetrope and make the slits taller."
		}
	}
	s.check(c)
}

func share(v float64) string { return fmt.Sprintf("%.0f%%", 100*v) }

// The traced view's width in pixels.
const zoetropeLookWide = 960

// look traces the steady view: each column holds what the last slit to cross
// its line of sight showed, as the drum stands at the study's start. Over the
// rim nothing is ever still, and the far side is drawn as the drum's.
func (s *ZoetropeSolid) look(g *zoetropeShape, b *zoetrope.Build, tree *rayTree) {
	d := b.Drum
	edge := b.Optics.Edge
	far := d.Distance + d.Radius
	// From a little under the pictures to a little over them, as tall for its
	// width as they look.
	low, high := (-4-d.Height)/far, (d.TileHeight+4-d.Height)/far
	w := zoetropeLookWide
	h := max(1, min(w, int(math.Round(float64(w)*(high-low)/(2*edge)))))
	px := make([]byte, w*h)
	pitch := 2 * g.alpha
	for i := range w {
		slope := edge * ((2*float64(i)+1)/float64(w) - 1)
		win, ok := d.Window(slope)
		if !ok {
			continue
		}
		mid := (win.From + win.To) / 2
		turned := mid + math.Floor((g.alpha-mid)/pitch)*pitch
		for j := range h {
			rise := high - (high-low)*(float64(j)+0.5)/float64(h)
			o, dir := g.sightline(slope, rise, turned)
			if t, _ := tree.first(o, dir); t >= 0 {
				part := s.Assembled.Parts[t]
				if g.overRim(slope, rise) {
					part = ZoetropePartDrum
				}
				px[j*w+i] = byte(1 + part)
			}
		}
	}
	s.Look = ZoetropeLook{Width: w, Height: h, Pixels: px}
}
