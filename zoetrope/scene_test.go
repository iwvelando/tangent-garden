package zoetrope

import "math"

// The observer the tests look with, independent of the page's drawing: what
// the light along a line of sight holds while a slit passes it.

// Scene is a drum with its pictures in place.
type Scene struct {
	Drum  Drum
	Strip *Strip
	line  []bool
}

// The orbit's line is the same in every picture: a mask of cells this wide.
const maskCell = 0.1

func (s Scene) maskSize() (int, int) {
	return int(math.Ceil(s.Strip.TileWidth / maskCell)), int(math.Ceil(s.Strip.TileHeight / maskCell))
}

// NewScene puts a strip in a drum.
func NewScene(d Drum, s *Strip) Scene {
	sc := Scene{Drum: d, Strip: s}
	nx, ny := sc.maskSize()
	sc.line = make([]bool, nx*ny)
	half := s.Style.Line / 2
	for _, path := range s.Paths {
		for k, a := range path {
			b := path[(k+1)%len(path)]
			x0, x1 := math.Min(a.X, b.X)-half+s.TileWidth/2, math.Max(a.X, b.X)+half+s.TileWidth/2
			y0, y1 := math.Min(a.Y, b.Y)-half, math.Max(a.Y, b.Y)+half
			for i := max(0, int(x0/maskCell)); i < nx && float64(i)*maskCell <= x1; i++ {
				for j := max(0, int(y0/maskCell)); j < ny && float64(j)*maskCell <= y1; j++ {
					p := [2]float64{(float64(i)+0.5)*maskCell - s.TileWidth/2, (float64(j) + 0.5) * maskCell}
					ex, ey := b.X-a.X, b.Y-a.Y
					t := 0.0
					if l := ex*ex + ey*ey; l > 0 {
						t = math.Max(0, math.Min(1, ((p[0]-a.X)*ex+(p[1]-a.Y)*ey)/l))
					}
					if math.Hypot(p[0]-a.X-t*ex, p[1]-a.Y-t*ey) <= half {
						sc.line[i*ny+j] = true
					}
				}
			}
		}
	}
	return sc
}

// Ink is what is drawn at a point of picture k: 0 nothing, 1 to 3 a body,
// 4 the orbit, which stops a line's width short of each body.
func (s Scene) Ink(k int, x, y float64) int {
	st := s.Strip.Style
	clear := false
	for i, c := range s.Strip.Places[k] {
		dx, dy := x-c.X, y-c.Y
		if s.Strip.inBody(i+1, dx, dy) {
			return i + 1
		}
		clear = clear || math.Hypot(dx/st.Stretch, dy) <= st.Body/2+st.Line
	}
	nx, ny := s.maskSize()
	i, j := int(math.Floor((x+s.Strip.TileWidth/2)/maskCell)), int(math.Floor(y/maskCell))
	if !clear && i >= 0 && i < nx && j >= 0 && j < ny && s.line[i*ny+j] {
		return 4
	}
	return 0
}

// Expose is what reaches the eye along a line of sight while slit pass
// crosses it, as shares of that time by ink. It reports whether the line
// ever opens and clears the slits' ends.
func (s Scene) Expose(pass int, slope, vertical float64, samples int) ([5]float64, bool) {
	var light [5]float64
	w, ok := s.Drum.Window(slope)
	if !ok || !s.Drum.through(slope, vertical) {
		return light, false
	}
	for q := range samples {
		turned := w.From + (w.To-w.From)*(float64(q)+0.5)/float64(samples) + float64(pass)*s.Drum.step()
		m := s.Drum.Meet(slope, turned)
		if z := s.Drum.Height + m.Depth*vertical; z >= 0 && z <= s.Drum.TileHeight {
			light[s.Ink(m.Tile, m.Offset, z)] += 1 / float64(samples)
		}
	}
	return light, true
}

// through reports whether a line of sight clears the slits' ends.
func (d Drum) through(slope, vertical float64) bool {
	for _, r := range []float64{d.Shell + d.Wall, d.Shell} {
		near, _, ok := d.depths(slope, r)
		if z := d.Height + near*vertical; !ok || z < d.SlitBottom || z > d.SlitTop {
			return false
		}
	}
	return true
}
