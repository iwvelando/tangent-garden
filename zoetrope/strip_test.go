package zoetrope

import (
	"errors"
	"math"
	"math/rand"
	"testing"

	"tangentgarden/engine"
	"tangentgarden/engine/threebody"
)

// eight is the production figure-eight's loop of n phases, with its path.
func eight(t testing.TB, n int) *threebody.Loop {
	t.Helper()
	for _, c := range threebody.Corpus() {
		if c.Name == "figure-eight" {
			l, err := threebody.Request{Bodies: c.Bodies, Duration: 1.5 * c.Period, Samples: 2}.Loop(threebody.LoopPlan{Period: c.Period, Count: n, Path: 240})
			if err != nil || !l.Eligible {
				t.Fatal(err, l)
			}
			return l
		}
	}
	t.Fatal("no figure-eight")
	return nil
}

func style(d Drum) Style {
	return Style{Upright: true, Margin: 1.5, Body: 7.5, Line: 1.2, Stretch: d.Optics().Stretch}
}

func scene(t testing.TB, d Drum, s Style) Scene {
	t.Helper()
	strip, err := Draw(eight(t, d.Count), d, s)
	if err != nil {
		t.Fatal(err)
	}
	return NewScene(d, strip)
}

// Every picture holds its bodies and the orbit inside the margins, all at
// one scale about one center.
func TestStripKeepsOneFrame(t *testing.T) {
	for _, upright := range []bool{true, false} {
		d := printed()
		st := style(d)
		st.Upright = upright
		l := eight(t, d.Count)
		s, err := Draw(l, d, st)
		if err != nil {
			t.Fatal(err)
		}
		const slack = 1e-9
		touched := 0.0
		for k, f := range s.Places {
			for i, p := range f {
				halfW, halfH := st.Body/2*st.Stretch, st.Body/2
				if math.Abs(p.X)+halfW > d.TileWidth()/2-st.Margin+slack || p.Y-halfH < st.Margin-slack || p.Y+halfH > d.TileHeight-st.Margin+slack {
					t.Errorf("upright %v, picture %d: body %d at %v leaves the margins", upright, k, i+1, p)
				}
				// Undoing the one scale gives the loop's own differences.
				q, r := l.Frames[k].Positions[i], l.Frames[0].Positions[0]
				dx, dy := (p.X-s.Places[0][0].X)/st.Stretch/s.Scale, (p.Y-s.Places[0][0].Y)/s.Scale
				wx, wy := q.X-r.X, q.Y-r.Y
				if upright {
					wx, wy = -wy, wx
				}
				if math.Hypot(dx-wx, dy-wy) > 1e-12 {
					t.Fatalf("picture %d body %d is drawn at %g,%g, want %g,%g", k, i+1, dx, dy, wx, wy)
				}
			}
		}
		for _, p := range s.Paths[0] {
			touched = math.Max(touched, math.Max((math.Abs(p.X)+st.Body/2*st.Stretch)/(d.TileWidth()/2-st.Margin), (math.Abs(p.Y-d.TileHeight/2)+st.Body/2)/(d.TileHeight/2-st.Margin)))
		}
		if touched < 0.999 || touched > 1.001 {
			t.Errorf("upright %v: the orbit fills %g of the room", upright, touched)
		}
	}
}

// A drum turning counterclockwise shows the phases forward in time straight
// ahead, the last followed by the first; turning clockwise, backward.
func TestTurningOrder(t *testing.T) {
	for name, d := range drums() {
		step := 2 * math.Pi / float64(d.Count)
		at := d.seen(0, 0)
		w, _ := d.Window(at)
		const fine = 400
		var order []int
		was := false
		for k := 0; k < 2*fine*d.Count; k++ {
			turned := (float64(k) - fine/2) * step / fine
			// Open when some slit is at the line: the slits are a pitch apart.
			into := math.Mod(turned-w.From+4*math.Pi, step)
			open := into < w.To-w.From
			if open && !was {
				order = append(order, d.Meet(at, turned).Tile)
			}
			was = open
		}
		if len(order) < 2*d.Count-1 {
			t.Fatalf("%s: %d pictures in two turns", name, len(order))
		}
		for k := 1; k < len(order); k++ {
			if order[k] != (order[k-1]+1)%d.Count {
				t.Fatalf("%s: turning counterclockwise shows %v", name, order)
			}
		}
	}
}

// What the observer is exposed to, slit after slit, is the production
// orbit: each body's inked center, measured from the light alone, stands
// where the history puts that body, in proportion and the right way up and
// round, through the wrap.
func TestObserverSeesTheOrbit(t *testing.T) {
	for name, d := range drums() {
		if name == "thick" {
			continue
		}
		st := style(d)
		sc := scene(t, d, st)
		l := eight(t, d.Count)
		far := d.Distance + d.Radius
		left, right := d.seen(0, -d.TileWidth()/2), d.seen(0, d.TileWidth()/2)
		low, high := -d.Height/far, (d.TileHeight-d.Height)/far
		worst := 0.0
		var origin [2]float64
		for pass := 0; pass <= d.Count; pass++ {
			const nx, ny = 160, 160
			var sum, sx, sy [5]float64
			for a := 0; a < nx; a++ {
				slope := left + (right-left)*(float64(a)+0.5)/nx
				for b := 0; b < ny; b++ {
					v := low + (high-low)*(float64(b)+0.5)/ny
					light, ok := sc.Expose(pass, slope, v, 8)
					if !ok {
						t.Fatalf("%s: the picture is hidden at %g,%g", name, slope, v)
					}
					for m := 1; m <= 3; m++ {
						sum[m] += light[m]
						sx[m] += light[m] * slope
						sy[m] += light[m] * v
					}
				}
			}
			f := l.Frames[pass%d.Count]
			for i, p := range f.Positions {
				// Upright: the orbit turned a quarter turn counterclockwise.
				x, y := -p.Y*sc.Strip.Scale, p.X*sc.Strip.Scale
				gx, gy := sx[i+1]/sum[i+1]*far, sy[i+1]/sum[i+1]*far
				if pass == 0 && i == 0 {
					origin = [2]float64{gx - x, gy - y}
				}
				worst = math.Max(worst, math.Hypot(gx-x-origin[0], gy-y-origin[1]))
			}
		}
		// Within a fifth of a body, on an orbit 40 mm tall.
		if worst > 0.2*st.Body {
			t.Errorf("%s: an observed body is %g mm from the orbit", name, worst)
		}
	}
}

// The eight alone cannot show a strip put in wrong. Mirrored, it is the
// same orbit half a period on; upside down, the same orbit run backward.
// Body 3's triangle tells: it points up only when the picture does.
func TestWrongStripsStillDrawAnEight(t *testing.T) {
	const n = 24
	l := eight(t, n)
	for k := range n {
		for i := range 3 {
			p := l.Frames[k].Positions[i]
			half := l.Frames[(k+n/2)%n].Positions[i]
			if math.Hypot(-p.X-half.X, p.Y-half.Y) > 2e-8 {
				t.Errorf("phase %d body %d mirrored is %g,%g, half a period on %g,%g", k, i+1, -p.X, p.Y, half.X, half.Y)
			}
			// At t = 0 body 3 passes the center with bodies 1 and 2 opposite,
			// so running back trades those two.
			j := []int{1, 0, 2}[i]
			back := l.Frames[(n-k)%n].Positions[j]
			if math.Hypot(-p.X-back.X, -p.Y-back.Y) > 2e-8 {
				t.Errorf("phase %d body %d upside down is %g,%g, backward %g,%g", k, i+1, -p.X, -p.Y, back.X, back.Y)
			}
		}
	}
	s := scene(t, printed(), style(printed())).Strip
	half := s.Style.Body / 2
	if up, down := s.inBody(3, 0.8*half, -0.45*half), s.inBody(3, 0.8*half, 0.45*half); !up || down {
		t.Errorf("body 3's mark is not a triangle pointing up: %v %v", up, down)
	}
}

// Enough pictures that each body's next mark is its own: the nearest mark
// in the following picture. Twelve from a symmetric phase tie exactly: the
// orbit's twelve symmetric moments put another body just as near.
func TestEnoughPicturesToFollow(t *testing.T) {
	var leaps []float64
	for _, n := range []int{8, 9, 12, 15, 16, 18, 24} {
		leaps = append(leaps, Leap(eight(t, n)))
	}
	for i := 1; i < len(leaps); i++ {
		if leaps[i] >= leaps[i-1] {
			t.Errorf("leaps do not shrink: %v", leaps)
		}
	}
	if leaps[0] < 2 || math.Abs(leaps[2]-1) > 1e-7 || leaps[4] > 0.9 {
		t.Errorf("leaps %v: 8 pictures lose the bodies, 12 tie and 16 keep them", leaps)
	}
}

// The ring is told from the disk by its hole, which keeps its full
// contrast while the blur fits inside it and hole/blur of it past that.
func TestMarksStayDistinct(t *testing.T) {
	s := scene(t, printed(), style(printed())).Strip
	hole := RingHole * s.Style.Body * s.Style.Stretch
	for _, share := range []float64{0, 0.5, 0.95, 1.25, 2, 4} {
		want := 1.0
		if share > 1 {
			want = 1 / share
		}
		if v := s.Distinct(share * hole); math.Abs(v-want) > 0.04 {
			t.Errorf("blur %g of the hole: %g of the contrast is left, want %g", share, v, want)
		}
	}
}

// The outlines handed to the page and the printer enclose the same ink the
// simulated observer sees.
func TestOutlinesHoldTheInk(t *testing.T) {
	s := scene(t, printed(), style(printed())).Strip
	rng := rand.New(rand.NewSource(2))
	for i, mark := range s.Marks {
		differ := 0
		for range 20000 {
			x, y := (rng.Float64()-0.5)*s.Style.Body*s.Style.Stretch, (rng.Float64()-0.5)*s.Style.Body
			inside := false
			for _, c := range mark {
				for k, a := range c {
					b := c[(k+1)%len(c)]
					if (a.Y > y) != (b.Y > y) && x < a.X+(y-a.Y)/(b.Y-a.Y)*(b.X-a.X) {
						inside = !inside
					}
				}
			}
			if inside != s.inBody(i+1, x, y) {
				differ++
			}
		}
		// A circle's chords cut off a thousandth of it.
		if differ > 100 {
			t.Errorf("mark %d: the outline and the ink differ at %d of 20000 points", i+1, differ)
		}
	}
}

// Clearance is the white left between the two closest marks' circles.
func TestClearance(t *testing.T) {
	s := scene(t, printed(), style(printed())).Strip
	least := math.Inf(1)
	for _, f := range s.Places {
		for i := range f {
			for j := range i {
				least = math.Min(least, math.Hypot((f[i].X-f[j].X)/s.Style.Stretch, f[i].Y-f[j].Y))
			}
		}
	}
	if math.Abs(s.Clearance-(least-s.Style.Body)) > 1e-9 || s.Clearance < 3 {
		t.Errorf("clearance %g between marks %g apart", s.Clearance, least)
	}
}

func TestDrawRefuses(t *testing.T) {
	d := printed()
	l := eight(t, d.Count)
	for field, change := range map[string]func(*Style){
		"style.body":    func(s *Style) { s.Body = 40 },
		"style.line":    func(s *Style) { s.Line = -1 },
		"style.margin":  func(s *Style) { s.Margin = 30 },
		"style.stretch": func(s *Style) { s.Stretch = 0 },
	} {
		s := style(d)
		change(&s)
		_, err := Draw(l, d, s)
		var fe *engine.FieldError
		if !errors.As(err, &fe) || fe.Field != field {
			t.Errorf("%s: %v", field, err)
		}
	}
}
