package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"sync"
	"testing"

	"tangentgarden/engine/threebody"
	"tangentgarden/zoetrope"
)

// The zoetrope's print (#736), checked on what its files hold: every package
// is read back, its objects are carried to the drum by the files' own
// records, and lines of sight, sections and heights are found by the plain
// search below, not by the builder's. Where each body should stand comes
// from the study's history and the strip's documented transform.

func zoetropeSource(t testing.TB, name string) zoetrope.Request {
	t.Helper()
	for _, c := range threebody.Corpus() {
		if c.Name == name {
			return zoetrope.Request{History: threebody.Request{Bodies: c.Bodies, Duration: c.Duration, Samples: 20000}, Period: c.Period, Drum: zoetrope.Opening()}
		}
	}
	t.Fatalf("no configuration %s", name)
	return zoetrope.Request{}
}

func zoetropeRequest(t testing.TB) ZoetropeSolidRequest {
	return ZoetropeSolidRequest{Version: ZoetropeSettingsVersion, Source: zoetropeSource(t, "figure-eight"),
		Base: 2, Relief: 0.6, Fit: 0.3, Spindle: 12, Play: 0.4, Profile: DefaultProfiles()[0]}
}

func buildZoetrope(t testing.TB, q ZoetropeSolidRequest) *ZoetropeSolid {
	t.Helper()
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if raceDetector {
		t.Skip("a zoetrope build")
	}
	s, err := BuildZoetropeSolid(q)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// openingZoetrope is the opening print, built once: no test changes it.
var openingZoetrope = sync.OnceValues(func() (*ZoetropeSolid, error) {
	return BuildZoetropeSolid(zoetropeRequest(&testing.T{}))
})

func opening(t testing.TB) *ZoetropeSolid {
	t.Helper()
	if raceDetector {
		t.Skip("a zoetrope build")
	}
	s, err := openingZoetrope()
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// readZoetrope is every file reopened: each object's own mesh by name, the
// same carried to the drum, and where its item stands on the bed.
type readZoetrope struct {
	own, placed map[string]*Mesh
	record      ZoetropeAssembly
	names       [][]string
	onBed       []*Mesh
}

func reopen(t testing.TB, s *ZoetropeSolid) readZoetrope {
	t.Helper()
	out := readZoetrope{own: map[string]*Mesh{}, placed: map[string]*Mesh{}}
	for k, f := range s.Files {
		_, info, err := Read3MF(s.Packages[k])
		if err != nil {
			t.Fatal(err)
		}
		if info.Unit != "millimeter" {
			t.Errorf("%s is in %s", f.ID, info.Unit)
		}
		var rec ZoetropeAssembly
		if err := json.Unmarshal([]byte(info.Assembly), &rec); err != nil {
			t.Fatal(err)
		}
		out.record = rec
		var names []string
		bed := &Mesh{}
		for i, o := range info.Objects {
			names = append(names, o.Name)
			out.own[o.Name] = o.Mesh
			var a [12]float64
			if _, err := fmt.Sscan(info.Items[i].Transform, &a[0], &a[1], &a[2], &a[3], &a[4], &a[5], &a[6], &a[7], &a[8], &a[9], &a[10], &a[11]); err != nil {
				t.Fatal(err)
			}
			bed.append(moved(o.Mesh, a))
			for _, p := range rec.Parts {
				if p.Object == o.Name {
					out.placed[o.Name] = moved(o.Mesh, p.ToDrum)
				}
			}
			if out.placed[o.Name] == nil {
				t.Fatalf("no record places %s", o.Name)
			}
		}
		out.names, out.onBed = append(out.names, names), append(out.onBed, bed)
	}
	return out
}

// firstHit is the nearest triangle a ray meets, by trying them all: which
// mesh, how far along d, and its face's normal.
func firstHit(o, d vec3, ms ...*Mesh) (which int, at float64, n vec3) {
	which, at = -1, math.Inf(1)
	for k, m := range ms {
		for t := range len(m.T) / 3 {
			a, b, c := m.vertex(m.T[3*t]), m.vertex(m.T[3*t+1]), m.vertex(m.T[3*t+2])
			nn := b.sub(a).cross(c.sub(a))
			den := nn.dot(d)
			if den == 0 {
				continue
			}
			s := nn.dot(a.sub(o)) / den
			if s <= 1e-9 || s >= at {
				continue
			}
			p := vec3{o[0] + s*d[0], o[1] + s*d[1], o[2] + s*d[2]}
			if b.sub(a).cross(p.sub(a)).dot(nn) >= 0 && c.sub(b).cross(p.sub(b)).dot(nn) >= 0 && a.sub(c).cross(p.sub(c)).dot(nn) >= 0 {
				which, at, n = k, s, nn
			}
		}
	}
	return
}

// heightAt is a flat tile's height at a point of its face.
func heightAt(m *Mesh, x, y float64) float64 {
	_, s, _ := firstHit(vec3{x, y, 100}, vec3{0, 0, -1}, m)
	return 100 - s
}

func zcheck(t testing.TB, s *ZoetropeSolid, id string) CheckItem {
	t.Helper()
	for _, c := range s.Checks {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no check %s", id)
	return CheckItem{}
}

func turnedAbout(m *Mesh, angle float64) *Mesh {
	s, c := math.Sincos(angle)
	return moved(m, [12]float64{c, s, 0, -s, c, 0, 0, 0, 1, 0, 0, 0})
}
func slid(m *Mesh, x, y, z float64) *Mesh {
	return moved(m, [12]float64{1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, z})
}

func TestZoetropeOpeningPrint(t *testing.T) {
	s := opening(t)
	for _, c := range s.Checks {
		if c.Status != StatusPass {
			t.Errorf("%s is %s: %s", c.ID, c.Status, c.Detail)
		}
	}
	if !s.Validated {
		t.Error("not validated")
	}
	r := reopen(t, s)
	if len(s.Files) != 3 || len(r.names[0]) != 1 || len(r.names[1]) != 1 || len(r.names[2]) != 16 {
		t.Fatalf("the files hold %v", r.names)
	}
	// The study's drum: 193.526 mm across its slit wall, its slits' rim 102 mm
	// above the pictures' foot and a 3 mm floor below.
	lo, hi := extent(r.placed["Drum"])
	if math.Abs(hi[0]-lo[0]-193.526) > 0.03 || math.Abs(hi[2]-102) > 1e-9 || math.Abs(lo[2]+3) > 1e-9 {
		t.Errorf("the drum spans %v to %v", lo, hi)
	}
	for k, m := range r.onBed {
		lo, hi := extent(m)
		if lo[2] != 0 || lo[0] < 0 || lo[1] < 0 || hi[0] > 256 || hi[1] > 256 {
			t.Errorf("%s lies at %v to %v on the bed", s.Files[k].ID, lo, hi)
		}
		if rep := Check(m, BowlLimits); !rep.Valid() || rep.Components != len(r.names[k]) {
			t.Errorf("%s reads back as %+v", s.Files[k].ID, rep)
		}
	}
	// Ordered, each tile named by its number.
	for k, n := range r.names[2] {
		if n != fmt.Sprintf("Tile %02d", k+1) {
			t.Errorf("object %d is %s", k+1, n)
		}
	}
}

// Every tile is flat, its ink all at one height above one ground, and shows
// its own instant of the study: each body by its shape where the history
// puts it, from the first tile through the last.
func TestZoetropeTilesShowTheHistory(t *testing.T) {
	q := zoetropeRequest(t)
	s := opening(t)
	r := reopen(t, s)
	history, err := q.Source.History.Integrate()
	if err != nil {
		t.Fatal(err)
	}
	plan, err := zoetrope.Plan(q.Source)
	if err != nil {
		t.Fatal(err)
	}
	st, T := plan.Build.Strip, plan.Loop.Period
	for k := range 16 {
		m := r.own[fmt.Sprintf("Tile %02d", k+1)]
		for h := range shape(m).Up {
			if math.Abs(h-2) > 1e-9 && math.Abs(h-2.6) > 1e-9 {
				t.Fatalf("tile %d has a face at %g mm", k+1, h)
			}
		}
		state, ok := history.State(T * float64(k) / 16)
		if !ok {
			t.Fatal("the history stops first")
		}
		var at [3][2]float64
		for i := range at {
			u, v := -(state[2*i+1] - st.Center.Y), state[2*i]-st.Center.X
			at[i] = [2]float64{st.Style.Stretch * st.Scale * u, 26 + st.Scale*v}
		}
		w := 7.5 / 2 * st.Style.Stretch
		for _, c := range []struct {
			name   string
			body   int
			dx, dy float64
			ink    bool
		}{
			{"the disk's middle", 0, 0, 0, true}, {"the disk's side", 0, 0.9 * w, 0, true}, {"beside the disk", 0, 1.1 * w, 0, false},
			{"the ring's hole", 1, 0, 0, false}, {"the ring", 1, 0, 0.8 * 3.75, true}, {"the ring's other side", 1, -0.8 * w, 0, true},
			{"the triangle's middle", 2, 0, 0, true}, {"the triangle's tip", 2, 0, 0.85 * 3.75, true},
			{"below the triangle", 2, 0, -0.65 * 3.75, false}, {"the triangle's foot", 2, 0.7 * w, -0.4 * 3.75, true},
			{"beside its tip", 2, 0.5 * w, 0.5 * 3.75, false},
			{"inside the ring", 1, 0.63 * w, 0, true}, {"the hole's side", 1, 0.57 * w, 0, false},
		} {
			want := 2.0
			if c.ink {
				want = 2.6
			}
			if got := heightAt(m, at[c.body][0]+c.dx, at[c.body][1]+c.dy); math.Abs(got-want) > 1e-9 {
				t.Errorf("tile %d: %s stands at %g mm, not %g", k+1, c.name, got, want)
			}
		}
		// The disk is round as it looks, to 2% of its size, all the way about.
		for a := range 24 {
			sin, cos := math.Sincos(float64(a) * math.Pi / 12)
			for _, r := range []float64{0.98, 1.02} {
				if got := heightAt(m, at[0][0]+r*w*cos, at[0][1]+r*3.75*sin); (got > 2.3) != (r < 1) {
					t.Errorf("tile %d: the disk stands at %g mm at %g of its edge, %d°", k+1, got, r, 15*a)
				}
			}
		}
		// The orbit's line is drawn along the history, and left out within its
		// own width of each mark.
		lined, bare := 0, 0
		for j := range 120 {
			state, _ := history.State(T * (float64(j) + 0.5) / 120)
			x, y := -st.Style.Stretch*st.Scale*(state[1]-st.Center.Y), 26+st.Scale*(state[0]-st.Center.X)
			near := math.Inf(1)
			for _, b := range at {
				near = math.Min(near, math.Hypot((x-b[0])/st.Style.Stretch, y-b[1]))
			}
			switch got := heightAt(m, x, y); {
			case near > 3.75+1.2+0.1:
				lined++
				if got < 2.3 {
					t.Errorf("tile %d: no line at (%.2f, %.2f)", k+1, x, y)
				}
			case near > 3.75+0.1 && near < 3.75+1.2-0.1:
				bare++
				if got > 2.3 {
					t.Errorf("tile %d: the line runs on to a mark at (%.2f, %.2f)", k+1, x, y)
				}
			}
		}
		if lined < 40 || bare < 2 {
			t.Errorf("tile %d: %d points on the line, %d beside marks", k+1, lined, bare)
		}
	}
}

// From the study's eye, through the slit opposite it, each tile's bodies are
// seen on the assembled files' own solids, in order as the drum turns
// counterclockwise and on from the last to the first; the observer's right
// is the tile's right.
func TestZoetropeSightlines(t *testing.T) {
	q := zoetropeRequest(t)
	s := opening(t)
	r := reopen(t, s)
	plan, _ := zoetrope.Plan(q.Source)
	st := plan.Build.Strip
	eye := vec3{0, -350, 145}
	for slit := range 17 {
		k := slit % 16
		turned := 2 * math.Pi * float64(slit) / 16
		drum := turnedAbout(r.placed["Drum"], turned)
		tile := turnedAbout(r.placed[fmt.Sprintf("Tile %02d", k+1)], turned)
		near := turnedAbout(r.placed[fmt.Sprintf("Tile %02d", (k+8)%16+1)], turned)
		// Straight ahead: this column of the picture, whatever is drawn there.
		seen := 0
		for _, z := range []float64{2, 10, 18, 26, 34, 42, 50} {
			d := vec3{0, 440, z - 145}
			which, at, _ := firstHit(eye, d, tile, drum, near, r.placed["Stand"])
			if which != 0 {
				t.Errorf("picture %d at %g mm is hidden by part %d", k+1, z, which)
				continue
			}
			ink := heightAt(r.own[fmt.Sprintf("Tile %02d", k+1)], 0, 145+at*(z-145))
			if y := -350 + at*440; math.Abs(y-90-(2.6-ink)) > 1e-6 {
				t.Errorf("picture %d at %g mm is met %g mm from the axis", k+1, z, y)
			}
			seen++
		}
		if seen != 7 {
			t.Errorf("picture %d: %d of 7 heights seen", k+1, seen)
		}
		// Its right side, at x = +10, is to the observer's right.
		lo, hi := extent(slid(tile, 0, 0, 0))
		if lo[1] < 89 || math.Abs(lo[0]+hi[0]) > 1e-6 {
			t.Fatalf("picture %d stands at %v to %v", k+1, lo, hi)
		}
		if b := st.Places[k][0]; math.Abs(b.X) > 4 {
			which, at, _ := firstHit(vec3{b.X, 0, b.Y}, vec3{0, 1, 0}, tile)
			if which != 0 || math.Abs(at-90) > 1e-6 {
				t.Errorf("picture %d's disk is not at %g mm to the right", k+1, b.X)
			}
		}
	}
	if c := zcheck(t, s, "sight"); c.Value != 48 {
		t.Errorf("the print checks %g bodies of 48", c.Value)
	}
}

// A tile lifts straight out past its rails, and is held in every other
// direction: an overlap appears once it moves by more than its play.
func TestZoetropeTilesSlideAndStay(t *testing.T) {
	s := opening(t)
	r := reopen(t, s)
	drum, tile := r.placed["Drum"], r.placed["Tile 01"]
	cross := func(m *Mesh) int {
		n, touch, _, unresolved := intersections(oneMesh(drum, m), BowlLimits)
		if unresolved {
			t.Fatal("unresolved")
		}
		return n + touch
	}
	for _, z := range []float64{0.01, 1, 10, 26, 45, 52, 60, 101, 110} {
		if n := cross(slid(tile, 0, 0, z)); n != 0 {
			t.Errorf("raised %g mm the tile meets the drum %d times", z, n)
		}
	}
	for _, m := range []struct {
		x, y float64
		free bool
	}{{0.14, 0, true}, {-0.14, 0, true}, {0, 0.14, true}, {0, -0.14, true}, {0.17, 0, false}, {-0.17, 0, false}, {0, 0.17, false}, {0, -0.17, false}, {0, -3, false}} {
		if n := cross(slid(tile, m.x, m.y, 0.01)); (n == 0) != m.free {
			t.Errorf("moved by (%g, %g) the tile meets the drum %d times", m.x, m.y, n)
		}
	}
	// The floor is whole under every tile.
	for k := range 16 {
		lo, hi := extent(r.placed[fmt.Sprintf("Tile %02d", k+1)])
		if math.Abs(lo[2]) > 1e-9 {
			t.Errorf("tile %d stands at %g", k+1, lo[2])
		}
		which, at, _ := firstHit(vec3{(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, 0.5}, vec3{0, 0, -1}, drum)
		if which != 0 || math.Abs(at-0.5) > 1e-9 {
			t.Errorf("no floor under tile %d", k+1)
		}
	}
	// Upside down a tile stands on its grip, which is above its neighbors'
	// tops by the grip's own height.
	_, hi := extent(tile)
	if g := hi[2] - 52; math.Abs(g-3.5) > 1e-9 || math.Abs(s.Tile.Grip-3.5) > 1e-9 {
		t.Errorf("the grip is %g mm tall, reported %g", g, s.Tile.Grip)
	}
}

// The drum hangs on the spindle's tip: nothing else touches, it turns with
// its play all around, and lifts straight off. Its underside clears the
// stand even leaning as far as the sleeve lets it.
func TestZoetropeAxle(t *testing.T) {
	s := opening(t)
	r := reopen(t, s)
	drum, stand := r.placed["Drum"], r.placed["Stand"]
	_, top := extent(stand)
	// Straight up from the tip's rim the roof is at the rim itself.
	touching := math.Inf(1)
	for i := 0; i < len(stand.V); i += 3 {
		v := vec3{stand.V[i], stand.V[i+1], stand.V[i+2]}
		rad := math.Hypot(v[0], v[1])
		if v[2] < -2.5 {
			continue
		}
		if _, at, _ := firstHit(vec3{v[0], v[1], v[2] - 1e-3}, vec3{0, 0, 1}, drum); true {
			if rad > 0.5 && math.Abs(v[2]-top[2]) < 1e-9 {
				touching = math.Min(touching, at-1e-3)
			} else if at < 0.05 {
				t.Errorf("the spindle touches at radius %g, height %g", rad, v[2])
			}
		}
		if rad > 5.9 {
			if _, at, _ := firstHit(v, vec3{v[0] / rad, v[1] / rad, 0}, drum); at < 0.199 || at > 0.22 {
				t.Errorf("the sleeve is %g mm from the spindle", at)
			}
		}
	}
	if math.Abs(touching) > 0.02 {
		t.Errorf("the tip is %g mm from its seat", touching)
	}
	if n, touch, _, _ := intersections(oneMesh(slid(drum, 0, 0, 0.05), stand), BowlLimits); n+touch != 0 {
		t.Errorf("the drum meets the stand %d times", n+touch)
	}
	// Leaning until the sleeve stops it, the drum still clears the stand.
	a := s.Axle
	lean := math.Asin(0.2 / (a.Tip + 2.6))
	if math.Abs(a.Lean-lean*180/math.Pi) > 1e-6 {
		t.Errorf("the lean is %g°, reported %g", lean*180/math.Pi, a.Lean)
	}
	if lowest := 3 + a.Gap - 3 - s.Stand.Radius*math.Sin(lean); lowest < 1 {
		t.Errorf("leaning, the drum is %g mm above the stand", lowest)
	}
	// The hub stays under every line from the lowest useful eye to a picture.
	// The lowest passes the slits' foot, 56 mm up, at the wall's inside.
	low := 56 * 440 / (90 + 90/math.Cos(math.Pi/16) + 3)
	if line := low - low/440*(350+a.Hub); a.Top >= line {
		t.Errorf("the hub is %g mm tall, under a line at %g", a.Top, line)
	}
}

// Nothing in the drum needs supports: what faces down above the bed is the
// hub's steep cone, the slits' narrow roofs and the mouth's ledge.
func TestZoetropePrintsWithoutSupports(t *testing.T) {
	s := opening(t)
	m := reopen(t, s).own["Drum"]
	roofs := 0.0
	for t3 := range len(m.T) / 3 {
		a, b, c := m.vertex(m.T[3*t3]), m.vertex(m.T[3*t3+1]), m.vertex(m.T[3*t3+2])
		n := b.sub(a).cross(c.sub(a))
		area := n.norm() / 2
		down := -n[2] / n.norm()
		z := (a[2] + b[2] + c[2]) / 3
		if down < 1e-6 || z < -2.999 {
			continue
		}
		switch {
		case math.Abs(down-1) < 1e-9 && math.Abs(z-96) < 1e-9:
			roofs += area
		case math.Abs(down-1) < 1e-9 && z < -2.5 && math.Hypot(a[0], a[1]) < 7:
		case down < math.Cos(50*math.Pi/180):
		default:
			t.Fatalf("a face at %g mm leans %g° from upright", z, math.Asin(down)*180/math.Pi)
		}
	}
	// Sixteen bridges, 3 mm by the 2 mm wall.
	if math.Abs(roofs-16*3*2) > 0.1 {
		t.Errorf("the slits' roofs are %g mm²", roofs)
	}
}

// The number on a tile's back reads the right way with its grip up, and the
// floor before its pocket holds the same one.
func TestZoetropeNumbers(t *testing.T) {
	s := opening(t)
	r := reopen(t, s)
	glyph := map[string]string{
		"1": ".#.##..#..#.###", "2": "###..#####..###", "4": "#.##.####..#..#", "6": "####..####.####", "9": "####.####..####",
	}
	read := func(number string, cs float64, deep func(col, row float64) bool) bool {
		w := float64(4*len(number) - 1)
		for d := range number {
			g := glyph[number[d:d+1]]
			for c := range 15 {
				col, row := float64(4*d+c%3)+0.5-w/2, 2.5-float64(c/3)-0.5
				if deep(col*cs, row*cs) != (g[c] == '#') {
					return false
				}
			}
		}
		return true
	}
	for _, n := range []int{1, 2, 4, 9, 16} {
		number := fmt.Sprint(n)
		tile, drum := r.own[fmt.Sprintf("Tile %02d", n)], r.placed["Drum"]
		// Seen from behind, the tile's left and right trade.
		if !read(number, s.Tile.Digit, func(x, y float64) bool {
			_, at, _ := firstHit(vec3{-x, 26 + y, -1}, vec3{0, 0, 1}, tile)
			return at > 1.1
		}) {
			t.Errorf("tile %d's back does not read %s", n, number)
		}
		a := 2 * math.Pi * float64(n-1) / 16
		if !read(number, s.Drum.Digit, func(x, y float64) bool {
			u := s.Drum.Number + y
			px, py := x*math.Cos(a)+u*math.Sin(a), -x*math.Sin(a)+u*math.Cos(a)
			_, at, _ := firstHit(vec3{px, py, 0.5}, vec3{0, 0, -1}, drum)
			return at > 0.6
		}) {
			t.Errorf("the floor before pocket %d does not read %s", n, number)
		}
	}
}

// Other drums build and pass: odd and large counts, other motions, another
// printer, a clockwise-thin and a wide drum. Tiles past one bed take more
// plates, in order.
func TestZoetropeOtherDrums(t *testing.T) {
	for _, c := range []struct {
		name   string
		change func(*ZoetropeSolidRequest)
		files  int
	}{
		{"fifteen pictures", func(q *ZoetropeSolidRequest) { q.Source.Drum.Count = 15 }, 3},
		{"the Prusa", func(q *ZoetropeSolidRequest) { q.Profile = DefaultProfiles()[1] }, 3},
		{"a small bed", func(q *ZoetropeSolidRequest) { q.Profile.Envelope = [3]float64{200, 200, 200} }, 4},
		{"a lying figure", func(q *ZoetropeSolidRequest) { q.Source.Drum.Upright = false; q.Source.Drum.Body = 5 }, 3},
		{"no orbit", func(q *ZoetropeSolidRequest) { q.Source.Drum.Line = 0 }, 3},
		{"Lagrange's triangle", func(q *ZoetropeSolidRequest) {
			d := q.Source.Drum
			q.Source = zoetropeSource(t, "lagrange-equal")
			q.Source.Drum = d
		}, 3},
		{"a loose spindle", func(q *ZoetropeSolidRequest) { q.Play = 2 }, 3},
		{"thin tiles", func(q *ZoetropeSolidRequest) { q.Base, q.Relief = 1.2, 0.4 }, 3},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			q := zoetropeRequest(t)
			c.change(&q)
			s := buildZoetrope(t, q)
			for _, c := range s.Checks {
				if c.Required && c.Status != StatusPass {
					t.Errorf("%s: %s", c.ID, c.Detail)
				}
			}
			r := reopen(t, s)
			if len(s.Files) != c.files {
				t.Errorf("%d files", len(s.Files))
			}
			k := 0
			for _, names := range r.names[2:] {
				for _, n := range names {
					k++
					if n != fmt.Sprintf("Tile %02d", k) {
						t.Errorf("tile %d is %s", k, n)
					}
				}
			}
			if k != int(q.Source.Drum.Count) {
				t.Errorf("%d tiles", k)
			}
		})
	}
}

func TestZoetropeRefusals(t *testing.T) {
	for _, c := range []struct {
		field  string
		says   string
		change func(*ZoetropeSolidRequest)
	}{
		{"base", "", func(q *ZoetropeSolidRequest) { q.Base = 0 }},
		{"base", "2.35", func(q *ZoetropeSolidRequest) { q.Base = 2.6 }},
		{"relief", "", func(q *ZoetropeSolidRequest) { q.Relief = -1 }},
		{"fit", "", func(q *ZoetropeSolidRequest) { q.Fit = -0.1 }},
		// Nothing is left for the tile under so much ink, whatever its thickness.
		{"relief", "with this clearance", func(q *ZoetropeSolidRequest) { q.Relief = 3 }},
		{"fit", "margin", func(q *ZoetropeSolidRequest) { q.Fit = 1 }},
		{"fit", "", func(q *ZoetropeSolidRequest) { q.Fit, q.Source.Drum.Margin = 4, 8 }},
		{"profile.extrusionWidth", "1.2", func(q *ZoetropeSolidRequest) { q.Profile.ExtrusionWidth = 1.3 }},
		{"play", "", func(q *ZoetropeSolidRequest) { q.Play = 30 }},
		{"spindle", "", func(q *ZoetropeSolidRequest) { q.Spindle = 40 }},
		{"spindle", "", func(q *ZoetropeSolidRequest) { q.Spindle = 0 }},
		{"play", "", func(q *ZoetropeSolidRequest) { q.Play = 0 }},
		{"profile.wall", "", func(q *ZoetropeSolidRequest) { q.Profile.Wall = 0 }},
		{"source.drum.margin", "margin", func(q *ZoetropeSolidRequest) { q.Source.Drum.Margin = 0 }},
		{"source.drum.radius", "2,000", func(q *ZoetropeSolidRequest) { q.Source.Drum.Radius, q.Source.Drum.Distance = 1000, 4000 }},
		{"source.drum.slit", "", func(q *ZoetropeSolidRequest) { q.Source.Drum.Slit = 60 }},
		{"source.drum.count", "", func(q *ZoetropeSolidRequest) { q.Source.Drum.Count = 2.5 }},
	} {
		q := zoetropeRequest(t)
		c.change(&q)
		_, err := BuildZoetropeSolid(q)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field || !strings.Contains(fe.Message, c.says) {
			t.Errorf("want a refusal under %s saying %q, got %#v", c.field, c.says, err)
		}
	}
	// A motion that does not come back has no drum, and says why.
	q := zoetropeRequest(t)
	q.Source.History.Bodies[0].Position.X += 0.02
	if _, err := BuildZoetropeSolid(q); err == nil || !strings.Contains(err.Error(), "return") {
		t.Errorf("a near return gives %v", err)
	}
	if _, err := ParseZoetropeSolidRequest([]byte(`{"version":1,"extra":2}`)); err == nil {
		t.Error("an unknown field is read")
	}
}

// A refusal that names a value is mended by it, and no smaller than it need
// be: what it says fits, fits, and 5% past it does not. A margin alone may be
// more than it takes: ink that its height limits stands farther in.
func TestZoetropeRefusalsNameWhatFits(t *testing.T) {
	number := func(says, after string) float64 {
		t.Helper()
		_, rest, ok := strings.Cut(says, after)
		var v float64
		if _, err := fmt.Sscan(rest, &v); !ok || err != nil {
			t.Fatalf("no number after %q in %q", after, says)
		}
		return v
	}
	try := func(q ZoetropeSolidRequest) error {
		plan, err := zoetrope.Plan(q.Source)
		if err != nil {
			t.Fatal(err)
		}
		_, err = fitZoetrope(q, plan.Build)
		return err
	}
	for _, c := range []struct {
		name, after string
		refused     func(*ZoetropeSolidRequest)
		mend        func(*ZoetropeSolidRequest, float64)
	}{
		{"a thick tile", "it can be ", func(q *ZoetropeSolidRequest) { q.Base = 2.6 }, func(q *ZoetropeSolidRequest, v float64) { q.Base = v }},
		{"tall ink", "together can be ", func(q *ZoetropeSolidRequest) { q.Relief = 50 }, func(q *ZoetropeSolidRequest, v float64) { q.Relief, q.Base = v-2, 2 }},
		{"a loose groove", "it can be ", func(q *ZoetropeSolidRequest) { q.Fit = 1 }, func(q *ZoetropeSolidRequest, v float64) { q.Fit = v }},
		{"or a wider margin", "margin to ", func(q *ZoetropeSolidRequest) { q.Fit = 1 }, func(q *ZoetropeSolidRequest, v float64) { q.Source.Drum.Margin = v }},
		{"looser than a lip reaches", "it can be ", func(q *ZoetropeSolidRequest) { q.Fit, q.Base, q.Source.Drum.Margin = 4, 1.5, 8 }, func(q *ZoetropeSolidRequest, v float64) { q.Fit = v }},
		{"no margin", "margin to ", func(q *ZoetropeSolidRequest) { q.Source.Drum.Margin = 0 }, func(q *ZoetropeSolidRequest, v float64) { q.Source.Drum.Margin = v }},
	} {
		q := zoetropeRequest(t)
		c.refused(&q)
		err := try(q)
		if err == nil {
			t.Errorf("%s is not refused", c.name)
			continue
		}
		v := number(err.Error(), c.after)
		c.mend(&q, v)
		if again := try(q); again != nil {
			t.Errorf("%s: %v; and then: %v", c.name, err, again)
		}
		if c.after == "margin to " {
			continue
		}
		c.mend(&q, 1.05*v)
		if try(q) == nil {
			t.Errorf("%s: %v, but %g fits too", c.name, err, 1.05*v)
		}
	}
	// A margin is offered only where one would do.
	q := zoetropeRequest(t)
	q.Fit, q.Source.Drum.Margin = 4, 8
	if err := try(q); err == nil || strings.Contains(err.Error(), "margin") {
		t.Errorf("a groove looser than a lip reaches says %v", err)
	}
}

// The lowest eye the report gives sees the foot of the picture on the files'
// own solids, past the near tile's grip where a slit stands over one; and
// the heights a failing check asks for pass it.
func TestZoetropeEyeHeights(t *testing.T) {
	for _, c := range []struct{ count, gap float64 }{{16, 4}, {16, 8.5}, {16, 1}, {15, 1}, {15, 4}} {
		t.Run(fmt.Sprintf("%g pictures, gap %g", c.count, c.gap), func(t *testing.T) {
			t.Parallel()
			q := zoetropeRequest(t)
			q.Source.Drum.Count, q.Source.Drum.Gap = c.count, c.gap
			q.Source.Drum.Height = 60
			s := buildZoetrope(t, q)
			r := reopen(t, s)
			var parts []*Mesh
			for _, n := range append([]string{"Tile 01", "Drum", "Stand"}, r.names[2][1:]...) {
				parts = append(parts, r.placed[n])
			}
			// Just over the floor, which a line to the ground behind the ink
			// would meet first.
			foot := func(height float64) bool {
				which, _, _ := firstHit(vec3{0, -350, height}, vec3{0, 440, 0.3 - height}, parts...)
				return which == 0
			}
			if low := s.Optics.EyeLow; !foot(low+0.05) || foot(low-1) {
				t.Errorf("from %g mm the foot is seen %v, from 1 mm lower %v", low, foot(low+0.05), foot(low-1))
			}
			hint := zcheck(t, s, "sight").Hint
			_, text, _ := strings.Cut(hint, "between ")
			var low, high float64
			if _, err := fmt.Sscanf(text, "%g and %g mm", &low, &high); err != nil {
				t.Fatalf("%q: %v", hint, err)
			}
			for _, h := range []float64{low, high - 0.5} {
				q.Source.Drum.Height = h
				if c := zcheck(t, buildZoetrope(t, q), "sight"); c.Status != StatusPass {
					t.Errorf("told %q, %g mm gives %s: %s", hint, h, c.Status, c.Detail)
				}
			}
		})
	}
}

// An eye high enough to see over the rim sees the pictures rush past, not
// through the slits: the check fails, and the traced view shows none.
func TestZoetropeEyeOverTheRim(t *testing.T) {
	for _, h := range []float64{300, 400} {
		q := zoetropeRequest(t)
		q.Source.Drum.Height = h
		s := buildZoetrope(t, q)
		if c := zcheck(t, s, "sight"); c.Status != StatusFail || s.Validated || !strings.Contains(c.Detail, "over the rim") || !strings.Contains(c.Hint, "and 155 mm") {
			t.Errorf("from %g mm: %+v", h, c)
		}
		for _, p := range s.Look.Pixels {
			if p > ZoetropePartTile {
				t.Fatalf("from %g mm the traced view shows part %d", h, p-1)
			}
		}
	}
}

// What fails is said, and the files are still made.
func TestZoetropeFailingChecks(t *testing.T) {
	for _, c := range []struct {
		id     string
		change func(*ZoetropeSolidRequest)
	}{
		{"envelope-drum", func(q *ZoetropeSolidRequest) { q.Profile.Envelope[0] = 190 }},
		{"wall", func(q *ZoetropeSolidRequest) { q.Source.Drum.Wall = 1 }},
		{"line", func(q *ZoetropeSolidRequest) { q.Source.Drum.Line = 0.5 }},
		{"sight", func(q *ZoetropeSolidRequest) { q.Source.Drum.Height = 60 }},
		// The slits' foot hides the picture's, and none of the bodies.
		{"sight", func(q *ZoetropeSolidRequest) { q.Source.Drum.Height = 129 }},
		{"relief", func(q *ZoetropeSolidRequest) { q.Relief = 0.1 }},
		// With no clearance the tiles and their rails touch.
		{"assembly", func(q *ZoetropeSolidRequest) { q.Fit = 0 }},
		{"envelope-stand", func(q *ZoetropeSolidRequest) { q.Profile.Envelope[1] = 120 }},
		{"envelope-tiles", func(q *ZoetropeSolidRequest) { q.Profile.Envelope[1] = 50 }},
	} {
		t.Run(c.id, func(t *testing.T) {
			t.Parallel()
			q := zoetropeRequest(t)
			c.change(&q)
			s := buildZoetrope(t, q)
			if f := zcheck(t, s, c.id); f.Status != StatusFail || s.Validated || len(s.Packages) < 3 {
				t.Errorf("%+v, validated %v", f, s.Validated)
			}
		})
	}
}

// The slits are as wide as asked and opposite the pictures, over another
// picture's middle for an even count and over a joint for an odd one.
func TestZoetropeSlits(t *testing.T) {
	for _, n := range []int{15, 16} {
		q := zoetropeRequest(t)
		q.Source.Drum.Count = float64(n)
		m := reopen(t, buildZoetrope(t, q)).own["Drum"]
		open := func(angle, z float64) bool {
			sin, cos := math.Sincos(angle)
			// Along the slit's own middle line, beside it by what is asked.
			which, _, _ := firstHit(vec3{0, 0, z}, vec3{cos, sin, 0}, m)
			return which < 0
		}
		for k := range n {
			// Opposite picture k + 1.
			at := -math.Pi/2 - 2*math.Pi*float64(k)/float64(n)
			for _, c := range []struct {
				off  float64
				z    float64
				open bool
			}{{0, 76, true}, {1.4, 76, true}, {-1.4, 76, true}, {1.6, 76, false}, {-1.6, 76, false}, {0, 55.9, false}, {0, 56.1, true}, {0, 95.9, true}, {0, 96.1, false}, {18, 76, false}} {
				if got := open(at+c.off/95.76, c.z); got != c.open {
					t.Fatalf("%d pictures: slit %d, %g mm aside at %g mm, is open %v", n, k+1, c.off, c.z, got)
				}
			}
		}
	}
}

// The change comes after the layers of the ground: ten of 0.2 mm, or a first
// of 0.2 mm and twelve of 0.15 mm.
func TestZoetropeChangeLayer(t *testing.T) {
	for k, want := range []int{11, 14} {
		q := zoetropeRequest(t)
		q.Profile = DefaultProfiles()[k]
		if s := buildZoetrope(t, q); s.Tile.Layer != want {
			t.Errorf("%s changes before layer %d, not %d", q.Profile.Name, s.Tile.Layer, want)
		}
	}
}

// Tiles put round the drum in another order are seen, though each of them is
// whole.
func TestZoetropeSightKnowsTheOrder(t *testing.T) {
	q := zoetropeRequest(t)
	s := *opening(t)
	plan, _ := zoetrope.Plan(q.Source)
	g, err := fitZoetrope(q, plan.Build)
	if err != nil {
		t.Fatal(err)
	}
	tree := newRayTree(s.Assembled.Mesh)
	for _, swap := range []bool{false, true} {
		if swap {
			p := plan.Build.Strip.Places
			p[3], p[4] = p[4], p[3]
		}
		s.Checks = nil
		s.checkSight(&g, plan.Build, tree)
		c := zcheck(t, &s, "sight")
		if (c.Status == StatusFail) != swap || swap && !strings.Contains(c.Detail, "picture 4") {
			t.Errorf("swapped %v: %+v", swap, c)
		}
	}
}

// A full plate leaves the bed's front left corner clear, which the X1-Carbon
// keeps for itself, 18 by 28 mm: Bambu Studio refuses a tile there. The tiles
// stay in order, rows from the back and left to right, 5 mm apart.
func TestZoetropePlatesKeepTheCornerClear(t *testing.T) {
	g := zoetropeShape{n: 60, half: 14.84, grip: 3.5}
	g.drum.TileHeight = 44
	for _, env := range [][3]float64{{256, 256, 250}, {250, 210, 210}, {100, 60, 100}, {20, 20, 20}} {
		plate, at := g.plates(env)
		for k, p := range at {
			x0, y0, x1 := p[0]-g.half, p[1], p[0]+g.half
			if x0 < 18 && y0 < 28 && env[0] > 100 {
				t.Errorf("on %v tile %d stands over the corner at (%g, %g)", env, k+1, x0, y0)
			}
			if env[0] >= 100 && (x0 < 0 || x1 > env[0] || y0 < 0 || y0+47.5 > env[1]) {
				t.Errorf("on %v tile %d runs off the bed at (%g, %g)", env, k+1, x0, y0)
			}
			if k == 0 {
				continue
			}
			q := at[k-1]
			switch {
			case plate[k] == plate[k-1]+1:
			case plate[k] != plate[k-1]:
				t.Errorf("on %v tile %d is on plate %d after %d", env, k+1, plate[k], plate[k-1])
			case p[1] == q[1] && math.Abs(p[0]-q[0]-2*g.half-5) < 1e-9:
			case math.Abs(q[1]-p[1]-52.5) < 1e-9 && p[0] < q[0]+1e-9:
			default:
				t.Errorf("on %v tile %d at %v follows %v", env, k+1, p, q)
			}
		}
	}
}

// What a print does without is noted, not failed: a grip with no room under
// the slits, numbers too small to print, and a change between two layers,
// with the thickness that mends it.
func TestZoetropeNotes(t *testing.T) {
	for _, c := range []struct {
		id, says string
		change   func(*ZoetropeSolidRequest)
	}{
		{"grip", "1.5 mm", func(q *ZoetropeSolidRequest) { q.Source.Drum.Gap = 1 }},
		{"numbers", "larger drum", func(q *ZoetropeSolidRequest) { q.Profile.XYGap = 1.5 }},
		// Room across, but none through a thin tile.
		{"numbers", "1.2 mm", func(q *ZoetropeSolidRequest) { q.Base, q.Profile.Floor = 1, 0.8 }},
		{"change", "Set the tile thickness to 2 mm", func(q *ZoetropeSolidRequest) { q.Base = 2.08 }},
		{"clearance", "", func(q *ZoetropeSolidRequest) { q.Play = 0.1 }},
	} {
		t.Run(c.id, func(t *testing.T) {
			t.Parallel()
			q := zoetropeRequest(t)
			c.change(&q)
			s := buildZoetrope(t, q)
			if n := zcheck(t, s, c.id); n.Status != StatusWarn || n.Required || !strings.Contains(n.Hint, c.says) || !s.Validated {
				t.Errorf("%+v, validated %v", n, s.Validated)
			}
		})
	}
	// Without a grip the tile is the picture's height, and its ink one height.
	q := zoetropeRequest(t)
	q.Source.Drum.Gap = 1
	s := buildZoetrope(t, q)
	if _, hi := extent(reopen(t, s).own["Tile 01"]); math.Abs(hi[1]-52) > 1e-9 {
		t.Errorf("the tile is %g mm tall", hi[1])
	}
}

// The traced view agrees with the study's own table of sight lines: straight
// ahead stands picture 1, upright and unmirrored, its three bodies by shape.
func TestZoetropeLook(t *testing.T) {
	q := zoetropeRequest(t)
	s := opening(t)
	plan, _ := zoetrope.Plan(q.Source)
	b := plan.Build
	at := func(slope, rise float64) byte {
		w, h := s.Look.Width, s.Look.Height
		i := int((slope/b.Optics.Edge + 1) / 2 * float64(w))
		low, high := (-4-145.0)/440, (56-145.0)/440
		j := int((high - rise) / (high - low) * float64(h))
		return s.Look.Pixels[j*w+i]
	}
	if len(s.Look.Pixels) != s.Look.Width*s.Look.Height {
		t.Fatalf("%d pixels", len(s.Look.Pixels))
	}
	for body, want := range []byte{ZoetropePartInk + 1, ZoetropePartTile + 1, ZoetropePartInk + 1} {
		p := b.Strip.Places[0][body]
		// The picture looks as drawn with its stretch undone, 440 mm away.
		x, z := p.X/b.Optics.Stretch/440, (p.Y-145)/440
		if got := at(x, z); got != want {
			t.Errorf("body %d's middle shows part %d, not %d", body+1, got, want)
		}
		// The triangle has a tip above and none below; the ring and the disk
		// are ink on both sides of their middles.
		up, down := at(x, z+0.8*3.75/440), at(x, z-0.8*3.75/440)
		if up != ZoetropePartInk+1 || (down == ZoetropePartInk+1) == (body == 2) {
			t.Errorf("body %d shows parts %d above and %d below its middle", body+1, up, down)
		}
	}
}

// A detail of the axle keeps the files' own surface: every uncut corner is a
// corner of the whole drum or stand.
func TestZoetropeAxleDetail(t *testing.T) {
	s := opening(t)
	r := reopen(t, s)
	settings, _ := json.Marshal(s.Settings)
	d, err := CutDetail(s.Assembled.Mesh, s.Assembled.Parts, DetailRequest{Version: 1,
		Source: DetailSource{Title: "Zoetrope", Settings: settings, Pieces: []DetailSourcePiece{
			{Name: "Drum", Labels: []int32{ZoetropePartDrum}, Print: s.Files[0].Print}, {Name: "Stand", Labels: []int32{ZoetropePartStand}, Print: s.Files[1].Print},
			{Name: "Tiles", Labels: []int32{ZoetropePartTile, ZoetropePartInk}}}},
		Region: DetailRegion{Size: [2]float64{30, 30}}, Keep: []int{0, 1}}, DetailLimits)
	if err != nil {
		t.Fatal(err)
	}
	if !d.Validated {
		t.Errorf("the detail's checks: %+v", d.Checks)
	}
	own := map[vec3]bool{}
	for _, n := range []string{"Drum", "Stand"} {
		m := r.placed[n]
		for i := range len(m.V) / 3 {
			own[m.vertex(int32(i))] = true
		}
	}
	kept := 0
	for i := range len(d.Mesh.V) / 3 {
		v := d.Mesh.vertex(int32(i))
		if math.Abs(v[0]) < 15-1e-9 && math.Abs(v[1]) < 15-1e-9 {
			if !own[v] {
				t.Fatalf("the detail moves a corner to %v", v)
			}
			kept++
		}
	}
	if kept < 100 {
		t.Errorf("only %d corners kept", kept)
	}
}
