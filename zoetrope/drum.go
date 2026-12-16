// Package zoetrope sets one period of a three-body history around a slotted
// drum: the pictures, drawn for the drum's own optics, and what an observer
// outside sees of them through the slits passing in front. Mathematics only,
// in millimeters (docs/mathematics.md, A three-body zoetrope).
//
// The drum turns about the z axis and stands on z = 0, the pictures' lower
// edge. The eye is at (0, −Distance, Height), so +x is the observer's right
// and y runs away from them; azimuths are counterclockwise from +x as seen
// from above. Turned is the angle the drum has turned counterclockwise, as
// seen from above. Picture k's middle is at azimuth 90° − k·360°/N + Turned:
// facing the wall from inside, the strip reads from left to right. Slit j
// is at 270° − j·360°/N + Turned, opposite picture j. So a drum turning
// counterclockwise brings slit 0, 1, 2, … to the nearest point, showing
// picture 0, 1, 2, … straight ahead.
//
// A line of sight has slopes: lateral and vertical travel per unit of depth
// along y.
package zoetrope

import (
	"fmt"
	"math"

	"tangentgarden/engine"
)

// Drum is a drum and its observer.
type Drum struct {
	// Count is the number of pictures, and of slits.
	Count int `json:"count"`
	// Radius is from the axis to the middle of a picture's face. The
	// pictures are flat: the sides of a regular polygon.
	Radius float64 `json:"radius"`
	// The slits pass through a wall from Shell to Shell + Wall, their sides
	// parallel, Slit apart, from SlitBottom to SlitTop.
	Shell      float64 `json:"shell"`
	Wall       float64 `json:"wall"`
	Slit       float64 `json:"slit"`
	SlitBottom float64 `json:"slitBottom"`
	SlitTop    float64 `json:"slitTop"`
	TileHeight float64 `json:"tileHeight"`
	// The eye, from the axis and above the pictures' lower edge.
	Distance float64 `json:"distance"`
	Height   float64 `json:"height"`
}

func fieldErr(field, format string, args ...any) error {
	return &engine.FieldError{Field: field, Message: fmt.Sprintf(format, args...)}
}

// maxCount bounds the pictures an untrusted link can ask for, far past the
// 203 whose slits merge in the opening drum. With 100,000 the page worked the
// drum out in 0.3 s and drew its pictures flat in 7; drawing 300,000 flat
// froze it for over two minutes.
const maxCount = 100_000

// Validate refuses a drum that cannot be built or looked into.
func (d Drum) Validate() error {
	if d.Count < 3 || d.Count > maxCount {
		return fieldErr("drum.count", "A drum needs 3 to 100,000 pictures.")
	}
	for _, f := range []struct {
		name, label string
		v           float64
	}{
		{"drum.radius", "The picture radius", d.Radius}, {"drum.shell", "The slit wall's radius", d.Shell},
		{"drum.wall", "The wall thickness", d.Wall}, {"drum.slit", "The slit width", d.Slit},
		{"drum.slitBottom", "The slits' lower end", d.SlitBottom}, {"drum.slitTop", "The slits' upper end", d.SlitTop},
		{"drum.tileHeight", "The picture height", d.TileHeight}, {"drum.distance", "The eye's distance", d.Distance},
		{"drum.height", "The eye's height", d.Height},
	} {
		if !(f.v > 0) || math.IsInf(f.v, 0) {
			return fieldErr(f.name, "%s must be above 0.", f.label)
		}
	}
	if reach := d.reach(); d.Shell < reach*(1-1e-12) {
		return fieldErr("drum.shell", "The slit wall must clear the pictures: its inner radius must be at least %.4g mm.", reach)
	}
	if gap := 2 * d.Shell * math.Sin(math.Pi/float64(d.Count)); d.Slit >= gap {
		return fieldErr("drum.slit", "The slits leave no wall between them: at %d pictures the slit must be narrower than %.4g mm.", d.Count, gap)
	}
	if d.SlitBottom < d.TileHeight {
		return fieldErr("drum.slitBottom", "The slits must start at or above the pictures' top, %.4g mm, or the near pictures block them.", d.TileHeight)
	}
	if d.SlitTop <= d.SlitBottom {
		return fieldErr("drum.slitTop", "The slits must end above where they start.")
	}
	if d.Distance <= d.Shell+d.Wall {
		return fieldErr("drum.distance", "The eye must be outside the drum, more than %.4g mm from its axis.", d.Shell+d.Wall)
	}
	return nil
}

func (d Drum) step() float64 { return 2 * math.Pi / float64(d.Count) }

// reach is how far the pictures' corners are from the axis.
func (d Drum) reach() float64 { return d.Radius / math.Cos(d.step()/2) }

// TileWidth is the pitch along the pictures' faces.
func (d Drum) TileWidth() float64 { return 2 * d.Radius * math.Tan(d.step()/2) }

// OverJoints reports whether the slits stand above the joints between
// pictures rather than above their middles: the far side of the drum is
// half a turn on, which is a whole number of pitches only for even counts.
func (d Drum) OverJoints() bool { return d.Count%2 == 1 }

// Window is the range of Turned over which slit 0 leaves a line of sight
// open; slit j does so j pitches later.
type Window struct{ From, To float64 }

func (w Window) middle() float64 { return (w.From + w.To) / 2 }

// depths are where the line of sight crosses a circle about the axis.
func (d Drum) depths(slope, r float64) (near, far float64, ok bool) {
	a := 1 + slope*slope
	disc := d.Distance*d.Distance - a*(d.Distance*d.Distance-r*r)
	if disc < 0 {
		return 0, 0, false
	}
	far = (d.Distance + math.Sqrt(disc)) / a
	return (d.Distance*d.Distance - r*r) / (a * far), far, true
}

func (d Drum) azimuth(slope, depth float64) float64 {
	return math.Atan2(depth-d.Distance, depth*slope)
}

// Window is when the line of sight is open, if it ever is. A slit is a
// strip with parallel sides, so a line that lies between them where it
// enters the wall and where it leaves lies between them throughout.
func (d Drum) Window(slope float64) (Window, bool) {
	w := Window{math.Inf(-1), math.Inf(1)}
	for _, r := range []float64{d.Shell + d.Wall, d.Shell} {
		near, _, ok := d.depths(slope, r)
		if !ok {
			return Window{}, false
		}
		// Slit 0 is at 270° before the drum turns.
		a, half := math.Remainder(d.azimuth(slope, near)-1.5*math.Pi, 2*math.Pi), math.Asin(d.Slit/2/r)
		w.From, w.To = math.Max(w.From, a-half), math.Min(w.To, a+half)
	}
	return w, w.From < w.To
}

// Meeting is where a line of sight meets the far pictures: the picture,
// the offset from its middle toward the observer's right, and the depth.
type Meeting struct {
	Tile          int
	Offset, Depth float64
	// along is the strip coordinate from picture 0's middle, running on
	// turn after turn.
	along float64
}

// Meet follows a line of sight to the pictures of a drum turned so far.
func (d Drum) Meet(slope, turned float64) Meeting {
	step, width := d.step(), d.TileWidth()
	_, far, _ := d.depths(slope, d.reach())
	// The far side's azimuths run through 90° without a break.
	ahead := math.Remainder(d.azimuth(slope, far)-math.Pi/2, 2*math.Pi)
	place := turned - ahead
	k := math.Round(place / step)
	// A line that passes within Radius of the axis leaves by the side whose
	// corners its far crossing of their circle lies between: it slants to
	// that circle by at most 90° less half a side's angle.
	s, c := math.Sincos(math.Pi/2 - k*step + turned)
	m := Meeting{Depth: (d.Radius + d.Distance*s) / (c*slope + s)}
	m.Offset = m.Depth*slope*s - (m.Depth-d.Distance)*c
	m.Tile = ((int(k) % d.Count) + d.Count) % d.Count
	m.along = k*width + m.Offset
	return m
}

// seen is the slope at which slit 0's middle shows a point of the strip,
// offset from picture tile's middle.
func (d Drum) seen(tile int, offset float64) float64 {
	want := float64(tile)*d.TileWidth() + offset
	hi := d.edge()
	lo := -hi
	for range 200 {
		mid := (lo + hi) / 2
		w, _ := d.Window(mid)
		if d.Meet(mid, w.middle()).along < want {
			lo = mid
		} else {
			hi = mid
		}
	}
	return (lo + hi) / 2
}

// edge is the largest slope that is ever open and meets a picture: past it
// the wall is too thick for the slit at that slant, or the line passes
// between the wall and the pictures.
func (d Drum) edge() float64 {
	lo, hi := 0.0, d.Radius/math.Sqrt(d.Distance*d.Distance-d.Radius*d.Radius)
	for range 100 {
		mid := (lo + hi) / 2
		if _, ok := d.Window(mid); ok {
			lo = mid
		} else {
			hi = mid
		}
	}
	return lo
}

// Optics is what an observer gets from a drum, for the picture straight
// ahead.
type Optics struct {
	// Stretch is how much wider than tall the artwork must be drawn to look
	// as intended: the slit and the pictures move opposite ways, so the view
	// sweeps across each picture faster than the slit passes.
	Stretch float64 `json:"stretch"`
	// Blur is the length of picture that crosses one line of sight while a
	// slit leaves it open, along the strip. There is none up and down.
	Blur float64 `json:"blur"`
	// Open is the share of the time a line of sight is open.
	Open float64 `json:"open"`
	// The eye heights that see a whole picture, at this distance. None do
	// when the low end is above the high one.
	EyeLow  float64 `json:"eyeLow"`
	EyeHigh float64 `json:"eyeHigh"`
	// Edge is the widest slope ever open, and Pictures how many pictures
	// that shows side by side.
	Edge     float64 `json:"edge"`
	Pictures float64 `json:"pictures"`
	// The picture's width as it appears, in degrees, and its tile width.
	Degrees   float64 `json:"degrees"`
	TileWidth float64 `json:"tileWidth"`
	// Straight is the slope at which picture 0's middle is seen.
	Straight   float64 `json:"straight"`
	OverJoints bool    `json:"overJoints"`
}

// Optics measures the drum by its own lines of sight.
func (d Drum) Optics() Optics {
	o := Optics{TileWidth: d.TileWidth(), OverJoints: d.OverJoints(), Edge: d.edge()}
	o.Straight = d.seen(0, 0)
	w, _ := d.Window(o.Straight)
	a, b := d.Meet(o.Straight, w.From), d.Meet(o.Straight, w.To)
	o.Blur = math.Abs(b.along - a.along)
	o.Open = (w.To - w.From) / d.step()
	small := o.TileWidth * 1e-3
	across := (d.seen(0, small) - d.seen(0, -small)) / (2 * small)
	o.Stretch = 1 / (d.Meet(o.Straight, w.middle()).Depth * across)
	// Straight ahead the line to height z of a picture is at
	// Height + depth·(z − Height)/far. Its lowest must clear the slits' lower
	// end at the wall's inside and its highest the upper end on both sides.
	far := d.Distance + d.Radius
	in, out := (d.Distance-d.Shell)/far, (d.Distance-d.Shell-d.Wall)/far
	o.EyeLow = d.SlitBottom / (1 - in)
	o.EyeHigh = math.Min((d.SlitTop-d.TileHeight*in)/(1-in), (d.SlitTop-d.TileHeight*out)/(1-out))
	wm, _ := d.Window(o.Edge)
	wn, _ := d.Window(-o.Edge)
	o.Pictures = (d.Meet(o.Edge, wm.middle()).along - d.Meet(-o.Edge, wn.middle()).along) / o.TileWidth
	o.Degrees = (math.Atan(d.seen(0, o.TileWidth/2)) - math.Atan(d.seen(0, -o.TileWidth/2))) * 180 / math.Pi
	return o
}

// Aim is the line of sight that shows a point of picture tile, offset to the
// right from its middle, at the middle of the moment its slit leaves it open,
// and how far the drum has turned then.
func (d Drum) Aim(tile int, offset float64) (slope, turned float64) {
	slope = d.seen(0, offset)
	w, _ := d.Window(slope)
	return slope, w.middle() + float64(tile)*d.step()
}

// Enter is the depth at which a line of sight reaches the drum's outside, if
// it does.
func (d Drum) Enter(slope float64) (float64, bool) {
	near, _, ok := d.depths(slope, d.Shell+d.Wall)
	return near, ok
}
