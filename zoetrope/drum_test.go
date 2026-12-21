package zoetrope

import (
	"errors"
	"math"
	"math/rand"
	"slices"
	"testing"

	"tangentgarden/engine"
)

// printed is the representative drum: flat pictures inside a thicker wall.
func printed() Drum {
	return Drum{Count: 16, Radius: 90, Shell: 95, Wall: 2, Slit: 3, SlitBottom: 56, SlitTop: 96, TileHeight: 52, Distance: 350, Height: 145}
}

func drums() map[string]Drum {
	odd, thin, thick := printed(), printed(), printed()
	odd.Count = 15
	thin.Wall = 0.3
	thick.Wall = 6
	return map[string]Drum{"printed": printed(), "odd": odd, "thin": thin, "thick": thick}
}

// names lists a map's keys in sorted order. A test that draws from one
// seeded generator across several drums takes them in this order, so every
// run tries the same lines on the same drum (#907): Go's map order would
// pair them differently each time.
func names[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	return keys
}

type xy = [2]float64

// crosses reports whether segments ab and cd cross.
func crosses(a, b, c, d xy) bool {
	side := func(p, q, r xy) float64 { return (q[0]-p[0])*(r[1]-p[1]) - (q[1]-p[1])*(r[0]-p[0]) }
	return side(a, b, c)*side(a, b, d) < 0 && side(c, d, a)*side(c, d, b) < 0
}

// wallOutline is the solid between slits j and j+1 as a polygon, built from
// the drum's dimensions alone: the two slit faces, parallel to each slit's
// own middle line, joined by arcs.
func wallOutline(d Drum, j int, turned float64) []xy {
	step := 2 * math.Pi / float64(d.Count)
	mid := func(j int) float64 { return 1.5*math.Pi - float64(j)*step + turned }
	in, out := d.Shell, d.Shell+d.Wall
	// Slit j+1 lies clockwise of slit j.
	from, to := mid(j+1), mid(j)
	half := func(r float64) float64 { return math.Asin(d.Slit / 2 / r) }
	var pts []xy
	const n = 60
	for i := 0; i <= n; i++ {
		a := (from + half(out)) + (to-from-2*half(out))*float64(i)/n
		pts = append(pts, xy{out * math.Cos(a), out * math.Sin(a)})
	}
	for i := n; i >= 0; i-- {
		a := (from + half(in)) + (to-from-2*half(in))*float64(i)/n
		pts = append(pts, xy{in * math.Cos(a), in * math.Sin(a)})
	}
	return pts
}

// A line of sight is open exactly when the segment from the eye to the
// tile it meets crosses no part of the near wall.
func TestSightAgainstTheWallsOutline(t *testing.T) {
	rng := rand.New(rand.NewSource(734))
	all := drums()
	for _, name := range names(all) {
		d := all[name]
		eye := xy{0, -d.Distance}
		opened, closed := 0, 0
		for range 6000 {
			slope := (rng.Float64() - 0.5) * 0.36
			turned := rng.Float64() * 2 * math.Pi
			w, ok := d.Window(slope)
			if !ok {
				continue
			}
			// Near an edge the outline's chords and the arcs disagree.
			step := 2 * math.Pi / float64(d.Count)
			into := math.Mod(turned-w.From+8*math.Pi, step)
			open := into < w.To-w.From
			edge := math.Min(math.Abs(into-(w.To-w.From)), math.Min(into, step-into))
			if edge < 2e-4 {
				continue
			}
			h := d.Meet(slope, turned)
			p := xy{h.Depth * slope, -d.Distance + h.Depth}
			blocked := false
			for j := range d.Count {
				pts := wallOutline(d, j, turned)
				for i := range pts {
					// Only the near wall stands before the tile.
					a, b := pts[i], pts[(i+1)%len(pts)]
					if a[1] < 0 && crosses(eye, p, a, b) {
						blocked = true
					}
				}
			}
			if blocked == open {
				t.Fatalf("%s: slope %g turned %g: open %v, blocked %v", name, slope, turned, open, blocked)
			}
			if open {
				opened++
			} else {
				closed++
			}
		}
		if opened < 100 || closed < 1000 {
			t.Errorf("%s: only %d open and %d closed lines tried", name, opened, closed)
		}
	}
}

// The point met lies on the tile named, at the offset given, with the
// tile's own right on the observer's right and its face toward the axis.
func TestMeetLiesOnItsTile(t *testing.T) {
	rng := rand.New(rand.NewSource(1))
	// With few sides a slanted line can leave by another than the one its
	// direction points to.
	all, few := drums(), printed()
	few.Count = 3
	all["few"] = few
	for _, name := range names(all) {
		d := all[name]
		step := 2 * math.Pi / float64(d.Count)
		for range 2000 {
			slope, turned := (rng.Float64()-0.5)*0.4, rng.Float64()*20-10
			h := d.Meet(slope, turned)
			x, y := h.Depth*slope, -d.Distance+h.Depth
			mid := math.Pi/2 - float64(h.Tile)*step + turned
			// The face's middle, then along it clockwise: rightward for
			// someone facing the far wall from inside.
			px := d.Radius*math.Cos(mid) + h.Offset*math.Sin(mid)
			py := d.Radius*math.Sin(mid) - h.Offset*math.Cos(mid)
			if math.Hypot(px-x, py-y) > 1e-9 {
				t.Fatalf("%s: slope %g turned %g: met %g,%g, tile %d holds %g,%g", name, slope, turned, x, y, h.Tile, px, py)
			}
			if h.Tile < 0 || h.Tile >= d.Count || math.Abs(h.Offset) > d.TileWidth()/2+1e-9 {
				t.Fatalf("%s: tile %d at %g", name, h.Tile, h.Offset)
			}
		}
	}
}

// With the slit at the nearest point the picture straight ahead is the one
// opposite, whichever slit it is. Opposite a slit stands another slit when
// the count is even, and the middle of the wall between two when it is odd.
func TestSlitsFaceTheirTiles(t *testing.T) {
	for _, count := range []int{10, 11, 12, 13} {
		d := printed()
		d.Count = count
		step := 2 * math.Pi / float64(count)
		w, ok := d.Window(0)
		if !ok {
			t.Fatal("the line straight ahead never opens")
		}
		for j := range count {
			turned := (w.From+w.To)/2 + float64(j)*step
			h := d.Meet(0, turned)
			if h.Tile != j || math.Abs(h.Offset) > 1e-9 {
				t.Errorf("count %d, slit %d: tile %d at %g", count, j, h.Tile, h.Offset)
			}
		}
		// Slit 0 from tile centers, in pitches around the drum.
		off := math.Mod(math.Pi/step, 1)
		wantJoint := count%2 == 1
		if joint := math.Abs(off-0.5) < 1e-9; joint != wantJoint || d.OverJoints() != wantJoint {
			t.Errorf("count %d: slits over joints %v", count, d.OverJoints())
		}
	}
}

// A narrow slit in a thin wall narrows the picture by a closed form, and
// the blur is the slit's own width carried to the tile.
func TestNarrowingClosedForm(t *testing.T) {
	for _, c := range []struct{ radius, shell, distance float64 }{{90, 92, 350}, {90, 120, 350}, {60, 62, 200}, {90, 95, 5000}} {
		d := printed()
		d.Radius, d.Shell, d.Distance = c.radius, c.shell, c.distance
		d.Wall, d.Slit = 1e-6, 1e-3
		// A slit's point moves Shell per radian one way while the picture
		// moves Radius per radian the other.
		want := d.Distance * (d.Shell + d.Radius) / (d.Shell * (d.Distance + d.Radius))
		got := d.Optics()
		if math.Abs(got.Stretch-want) > 1e-5 {
			t.Errorf("%+v: stretch %g, want %g", c, got.Stretch, want)
		}
		if b := d.Slit * d.Radius / d.Shell; math.Abs(got.Blur-b) > 1e-6*b+1e-8 {
			t.Errorf("%+v: blur %g, want %g", c, got.Blur, b)
		}
		if s := d.Slit / (2 * math.Pi * d.Shell / float64(d.Count)); math.Abs(got.Open-s) > 1e-5*s {
			t.Errorf("%+v: open %g, want %g", c, got.Open, s)
		}
	}
	// Far away the picture is half as wide as it is drawn.
	far := printed()
	far.Distance = 1e6
	far.Shell, far.Slit, far.Wall = far.Radius, 1e-3, 1e-6
	if s := far.Optics().Stretch; math.Abs(s-2) > 1e-3 {
		t.Errorf("from far away the stretch is %g, not 2", s)
	}
}

// Both eyes place a picture at the drum's axis: the directions in which an
// eye a little to either side sees one tile point cross there, though the
// tile is on the far wall.
func TestThePictureStandsAtTheAxis(t *testing.T) {
	d := printed()
	d.Shell, d.Slit, d.Wall = 92, 0.01, 1e-6
	const half = 32.0
	for _, offset := range []float64{-8, 0, 8} {
		var lines [2][2]float64
		for n, side := range []float64{-half, half} {
			// An eye beside the middle is one farther off, with the drum
			// seen turned: the same tile point passes it at another moment.
			v := d
			v.Distance = math.Hypot(d.Distance, side)
			bearing := math.Atan2(side, d.Distance)
			// A tile point stands still in the picture: find its slope from
			// this eye as the slit passes near the middle line.
			slope := v.seen(0, offset)
			// The eye at (side, −D) looks along its own middle line, turned
			// by the bearing, then off by the slope.
			a := bearing + math.Atan(-slope)
			lines[n] = [2]float64{side, -math.Tan(a)}
		}
		// x = side + depth·slope for both.
		depth := (lines[0][0] - lines[1][0]) / (lines[1][1] - lines[0][1])
		if math.Abs(depth-d.Distance) > 0.02*d.Distance {
			t.Errorf("a point at %g stands %g away; the axis is %g away", offset, depth, d.Distance)
		}
	}
}

// Between the two eye heights a whole tile shows through the slit, and just
// outside them part of it does not.
func TestEyeHeightsThatSeeAWholeTile(t *testing.T) {
	for name, d := range drums() {
		o := d.Optics()
		if !(o.EyeLow < o.EyeHigh) {
			t.Fatalf("%s: no eye height sees a whole tile: %g to %g", name, o.EyeLow, o.EyeHigh)
		}
		whole := func(height float64) bool {
			v := d
			v.Height = height
			far := d.Distance + d.Radius
			for _, z := range []float64{0, d.TileHeight} {
				if !v.through(0, (z-height)/far) {
					return false
				}
			}
			return true
		}
		for _, c := range []struct {
			height float64
			want   bool
		}{{o.EyeLow + 0.01, true}, {o.EyeHigh - 0.01, true}, {o.EyeLow - 0.01, false}, {o.EyeHigh + 0.01, false}} {
			if whole(c.height) != c.want {
				t.Errorf("%s: at height %g the whole tile shows: %v", name, c.height, !c.want)
			}
		}
	}
}

// Across the whole view the strip runs on without a jump, however far to
// the side a slit shows it, and however far the drum has turned.
func TestTheStripNeverJumpsAcrossTheView(t *testing.T) {
	wide := printed()
	wide.Slit = 10
	all := drums()
	all["wide"] = wide
	for name, d := range all {
		v := d.View(1001)
		for c := 1; c < v.Columns; c++ {
			a, b := v.Table[(c-1)*SightStride:], v.Table[c*SightStride:]
			for q := 2; q <= 4; q++ {
				if step := b[q] - a[q]; step <= -1e-9 || step > d.TileWidth() {
					t.Fatalf("%s: from column %d to the next the strip moves %g", name, c, step)
				}
			}
		}
		if o := d.Optics(); o.Pictures < 3 {
			t.Errorf("%s: %g pictures in view", name, o.Pictures)
		}
		for _, turns := range []float64{-3, 1, 40} {
			a, b := d.Meet(0.1, 0.2), d.Meet(0.1, 0.2+turns*2*math.Pi)
			if want := turns * float64(d.Count) * d.TileWidth(); math.Abs(b.along-a.along-want) > 1e-6 || a.Tile != b.Tile {
				t.Errorf("%s: %g turns move the strip %g, want %g", name, turns, b.along-a.along, want)
			}
		}
	}
}

func TestDrumNamesItsFields(t *testing.T) {
	for field, change := range map[string]func(*Drum){
		"drum.count":      func(d *Drum) { d.Count = 2 },
		"drum.radius":     func(d *Drum) { d.Radius = 0 },
		"drum.shell":      func(d *Drum) { d.Shell = 60 },
		"drum.slit":       func(d *Drum) { d.Slit = 38 },
		"drum.slitBottom": func(d *Drum) { d.SlitBottom = 40 },
		"drum.slitTop":    func(d *Drum) { d.SlitTop = 50 },
		"drum.distance":   func(d *Drum) { d.Distance = 80 },
		"drum.height":     func(d *Drum) { d.Height = math.NaN() },
	} {
		d := printed()
		change(&d)
		err := d.Validate()
		var fe *engine.FieldError
		if err == nil || !errors.As(err, &fe) || fe.Field != field {
			t.Errorf("%s: %v", field, err)
		}
	}
	for name, d := range drums() {
		if err := d.Validate(); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// The count's bound is its own: a drum at it stands, and one past it does
// not, though its slits leave wall either way.
func TestTheMostPictures(t *testing.T) {
	d := printed()
	d.Slit = 1e-3
	if d.Count = maxCount; d.Validate() != nil {
		t.Error(d.Validate())
	}
	var fe *engine.FieldError
	if d.Count++; !errors.As(d.Validate(), &fe) || fe.Field != "drum.count" {
		t.Errorf("%d pictures: %v", d.Count, d.Validate())
	}
}
