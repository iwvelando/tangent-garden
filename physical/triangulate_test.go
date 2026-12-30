package physical

import (
	"math"
	"math/cmplx"
	"slices"
	"testing"
)

// checkFill requires triangles that tile the polygons: every one
// counterclockwise, their areas summing to the region's, each boundary
// edge used once in its own direction, every other edge twice in
// opposite directions, and no two overlapping.
func checkFill(t *testing.T, pts []complex128, polys []Polygon, tris [][3]int32) {
	t.Helper()
	want := 0.0
	boundary := map[[2]int32]bool{}
	for _, p := range polys {
		for _, l := range append([][]int32{p.Outer}, p.Holes...) {
			want += Area(pts, l)
			for k := range l {
				boundary[[2]int32{l[k], l[(k+1)%len(l)]}] = true
			}
		}
	}
	got := 0.0
	directed := map[[2]int32]int{}
	for _, tr := range tris {
		a := cross(pts[tr[1]]-pts[tr[0]], pts[tr[2]]-pts[tr[0]]) / 2
		if !(a > 0) {
			t.Fatalf("triangle %v %v has area %g", tr, []complex128{pts[tr[0]], pts[tr[1]], pts[tr[2]]}, a)
		}
		got += a
		for k := range 3 {
			directed[[2]int32{tr[k], tr[(k+1)%3]}]++
		}
	}
	if math.Abs(got-want) > 1e-9*math.Max(1, want) {
		t.Fatalf("triangles cover %.12g, region %.12g", got, want)
	}
	for e, n := range directed {
		if n != 1 {
			t.Fatalf("edge %v used %d times in one direction", e, n)
		}
		if boundary[e] {
			continue
		}
		if directed[[2]int32{e[1], e[0]}] != 1 {
			t.Fatalf("inner edge %v has no opposite", e)
		}
	}
	for e := range boundary {
		if directed[e] != 1 {
			t.Fatalf("boundary edge %v not used", e)
		}
	}
	if len(tris) <= 3000 {
		for i := range tris {
			for j := i + 1; j < len(tris); j++ {
				if trianglesOverlap(pts, tris[i], tris[j]) {
					t.Fatalf("triangles %v %v and %v %v overlap", tris[i], []complex128{pts[tris[i][0]], pts[tris[i][1]], pts[tris[i][2]]}, tris[j], []complex128{pts[tris[j][0]], pts[tris[j][1]], pts[tris[j][2]]})
				}
			}
		}
	}
}

func TestTriangulateSquareWithHole(t *testing.T) {
	pts := []complex128{0, 10, 10 + 10i, 10i, 3 + 3i, 3 + 6i, 6 + 6i, 6 + 3i}
	polys := []Polygon{{Outer: []int32{0, 1, 2, 3}, Holes: [][]int32{{4, 5, 6, 7}}}}
	tris, err := Triangulate(pts, polys[0])
	if err != nil {
		t.Fatal(err)
	}
	if len(tris) != 8 {
		t.Errorf("%d triangles, want n + 2·holes − 2 = 8", len(tris))
	}
	checkFill(t, pts, polys, tris)
}

// A plate with many round holes and a concave outline, from loops
// written directly.
func TestTriangulateManyHoles(t *testing.T) {
	var pts []complex128
	ring := func(c complex128, r float64, n int, cw bool) []int32 {
		var l []int32
		for k := range n {
			a := 2 * math.Pi * float64(k) / float64(n)
			if cw {
				a = -a
			}
			// A wavy radius makes the outline concave.
			rr := r * (1 + 0.15*math.Sin(5*a))
			if cw {
				rr = r
			}
			pts = append(pts, c+cmplx.Rect(rr, a))
			l = append(l, int32(len(pts)-1))
		}
		return l
	}
	p := Polygon{Outer: ring(0, 50, 400, false)}
	for i := -3; i <= 3; i++ {
		for j := -3; j <= 3; j++ {
			c := complex(float64(i)*10, float64(j)*10)
			if cmplx.Abs(c) > 34 {
				continue
			}
			p.Holes = append(p.Holes, ring(c, 3, 24, true))
		}
	}
	tris, err := Triangulate(pts, p)
	if err != nil {
		t.Fatal(err)
	}
	n := len(p.Outer)
	for _, h := range p.Holes {
		n += len(h)
	}
	if want := n + 2*len(p.Holes) - 2; len(tris) != want {
		t.Errorf("%d triangles, want %d", len(tris), want)
	}
	checkFill(t, pts, []Polygon{p}, tris)
}

// Contoured lace-like bands: islands inside holes, nested by Nest, and
// the complement nested from the reversed loops.
func TestNestAndTriangulateContours(t *testing.T) {
	strokes := append(Circle(0, 20, 1.5), Circle(0, 8, 1)...)
	for k := range 6 {
		a := cmplx.Rect(1, math.Pi*float64(k)/3)
		strokes = append(strokes, Stroke{A: 8 * a, B: 20 * a, Straight: true, Half: 0.8})
		strokes = append(strokes, Circle(14*a*cmplx.Rect(1, math.Pi/6), 2.5, 0.6)...)
	}
	g, err := Sample(Plan{Strokes: strokes, Outer: 30}, 0.2, 5, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	cs, err := g.Contour(DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	polys, orphans := Nest(cs.Points, cs.Loops)
	if len(orphans) != 0 {
		t.Fatalf("orphan holes %v", orphans)
	}
	// The web is one piece; each small ring's band is another, inside a
	// hole of the web.
	if len(polys) != 1+6 {
		t.Errorf("%d pieces, want 7", len(polys))
	}
	var all [][3]int32
	for _, p := range polys {
		tris, err := Triangulate(cs.Points, p)
		if err != nil {
			t.Fatal(err)
		}
		all = append(all, tris...)
	}
	checkFill(t, cs.Points, polys, all)
	// The complement inside a plaque circle.
	pts := append([]complex128(nil), cs.Points...)
	var loops [][]int32
	for _, l := range cs.Loops {
		r := make([]int32, len(l))
		for k := range l {
			r[k] = l[len(l)-1-k]
		}
		loops = append(loops, r)
	}
	var plaque []int32
	for k := range 600 {
		pts = append(pts, cmplx.Rect(28, 2*math.Pi*float64(k)/600))
		plaque = append(plaque, int32(len(pts)-1))
	}
	loops = append(loops, plaque)
	rest, orphans := Nest(pts, loops)
	if len(orphans) != 0 {
		t.Fatalf("orphan holes in the complement %v", orphans)
	}
	all = all[:0]
	for _, p := range rest {
		tris, err := Triangulate(pts, p)
		if err != nil {
			t.Fatal(err)
		}
		all = append(all, tris...)
	}
	checkFill(t, pts, rest, all)
}

// trianglesOverlap reports interiors that meet: an edge of one properly
// crossing an edge of the other, or a vertex of one strictly inside the
// other, or identical triangles.
func trianglesOverlap(pts []complex128, a, b [3]int32) bool {
	for i := range 3 {
		for j := range 3 {
			p, q := pts[a[i]], pts[a[(i+1)%3]]
			r, s := pts[b[j]], pts[b[(j+1)%3]]
			if segmentsCross(p, q, r, s) {
				return true
			}
		}
	}
	inside := func(x complex128, t [3]int32) bool {
		for k := range 3 {
			if cross(pts[t[(k+1)%3]]-pts[t[k]], x-pts[t[k]]) <= 0 {
				return false
			}
		}
		return true
	}
	for i := range 3 {
		if inside(pts[a[i]], b) || inside(pts[b[i]], a) {
			return true
		}
	}
	ca := (pts[a[0]] + pts[a[1]] + pts[a[2]]) / 3
	return inside(ca, b)
}

// After flipping, every inner edge is locally Delaunay: neither opposite
// vertex lies inside the other triangle's circumcircle beyond rounding.
func TestTriangulateIsLocallyDelaunay(t *testing.T) {
	var pts []complex128
	p := Polygon{}
	for k := range 300 {
		a := 2 * math.Pi * float64(k) / 300
		pts = append(pts, cmplx.Rect(40*(1+0.2*math.Sin(7*a)), a))
		p.Outer = append(p.Outer, int32(k))
	}
	for i := -2; i <= 2; i++ {
		var hole []int32
		for k := range 40 {
			a := -2 * math.Pi * float64(k) / 40
			pts = append(pts, complex(float64(i)*12, 0)+cmplx.Rect(3, a))
			hole = append(hole, int32(len(pts)-1))
		}
		p.Holes = append(p.Holes, hole)
	}
	tris, err := Triangulate(pts, p)
	if err != nil {
		t.Fatal(err)
	}
	checkFill(t, pts, []Polygon{p}, tris)
	edge := map[[2]int32]int{}
	for i, tr := range tris {
		for k := range 3 {
			edge[[2]int32{tr[k], tr[(k+1)%3]}] = i
		}
	}
	bad := 0
	for i, tr := range tris {
		for k := range 3 {
			a, b := tr[k], tr[(k+1)%3]
			j, ok := edge[[2]int32{b, a}]
			if !ok {
				continue
			}
			c := tr[(k+2)%3]
			var d int32
			for _, v := range tris[j] {
				if v != a && v != b {
					d = v
				}
			}
			if incircle(pts[a], pts[b], pts[c], pts[d]) > 1e-9 {
				bad++
				_ = i
			}
		}
	}
	if bad > 0 {
		t.Errorf("%d inner edges are not locally Delaunay", bad)
	}
}

// A triangle flat to rounding, which ear clipping makes where a loop runs
// straight through a point (#658: these are three of a foot cut's
// crossings along one wall) and the bounded flips may not reach, gives way
// to the other diagonal of its quadrilateral; the region and its boundary
// are kept.
func TestUnflattenFlipsFlatTriangles(t *testing.T) {
	pts := []complex128{
		complex(-13.21745863368018, 1.1705659714908543),
		complex(-13.230096779144253, 1.1740054053642979),
		complex(-13.333763070488162, 1.202217879654616),
		complex(-13.30, 1.07),
	}
	tris := [][3]int32{{0, 1, 2}, {0, 2, 3}}
	if !flat(pts, tris[0]) || flat(pts, tris[1]) {
		t.Fatal("the fixture's first triangle must be flat and its second not")
	}
	unflatten(pts, tris)
	checkFill(t, pts, []Polygon{{Outer: []int32{0, 1, 2, 3}}}, tris)
	for _, tr := range tris {
		if flat(pts, tr) {
			t.Errorf("triangle %v is still flat", tr)
		}
	}
	// Two flat triangles back to back with no neighbors stay: either
	// diagonal of their quadrilateral makes flat triangles, and neither
	// could then give way to another.
	pair := []complex128{0, complex(1, -1e-12), 2, complex(1, 1e-12)}
	back := [][3]int32{{0, 1, 2}, {0, 2, 3}}
	if !flat(pair, back[0]) || !flat(pair, back[1]) {
		t.Fatal("both triangles must be flat")
	}
	unflatten(pair, back)
	if back[0] != [3]int32{0, 1, 2} || back[1] != [3]int32{0, 2, 3} {
		t.Errorf("back-to-back flat triangles became %v", back)
	}
	// A flat triangle on the boundary has no neighbor to flip with, and
	// stays.
	alone := [][3]int32{{0, 1, 2}}
	unflatten(pts, alone)
	if alone[0] != [3]int32{0, 1, 2} {
		t.Errorf("a lone flat triangle became %v", alone[0])
	}
}

// A hole's bridge ray that meets another hole exactly at a vertex, as rows
// of a grid make them (#766, reduced from the ellipse relief). Both of that
// vertex's edges meet the ray there, and reaching it along the edge that
// ends there rounds an ulp short, which once let the bridge run on to the
// far side of the hole, through it, so that no ear was left.
func TestTriangulateBridgeMeetsAVertexOnItsRay(t *testing.T) {
	near, far := complex(0.2626764107345971, -68), complex(1.2479376374504794, -68)
	before := complex(-0.39135220666974935, -81.2)
	if x := real(before) + (real(near) - real(before)); x >= real(near) {
		t.Fatalf("the fixture must round short of its vertex: %g", x)
	}
	pts := []complex128{
		complex(-20, -100), complex(20, -100), complex(20, -50), complex(-20, -50),
		// The hole whose ray runs right along y = −68.
		complex(-1.7397770512948585, -68), complex(-1.8, -70), complex(-3, -69),
		// The hole in its way, with two corners on that row.
		before, near, complex(0.8, -67.6), far, complex(4.2, -87.8),
	}
	// The same figure under the row's mirror image, whose descending and
	// ascending edges change places.
	flipped := make([]complex128, len(pts))
	for k, p := range pts {
		flipped[k] = complex(real(p), -136-imag(p))
	}
	reverse := func(l []int32) []int32 {
		r := make([]int32, len(l))
		for k := range l {
			r[k] = l[len(l)-1-k]
		}
		return r
	}
	p := Polygon{Outer: []int32{0, 1, 2, 3}, Holes: [][]int32{{4, 5, 6}, {7, 8, 9, 10, 11}}}
	q := Polygon{Outer: reverse(p.Outer), Holes: [][]int32{reverse(p.Holes[0]), reverse(p.Holes[1])}}
	for _, c := range []struct {
		name string
		pts  []complex128
		p    Polygon
	}{{"as drawn", pts, p}, {"mirrored", flipped, q}} {
		if Area(c.pts, c.p.Outer) <= 0 || Area(c.pts, c.p.Holes[0]) >= 0 || Area(c.pts, c.p.Holes[1]) >= 0 {
			t.Fatalf("%s: the fixture's loops turn the wrong way", c.name)
		}
		tris, err := Triangulate(c.pts, c.p)
		if err != nil {
			t.Errorf("%s: %v", c.name, err)
			continue
		}
		if want := len(c.pts) + 2*2 - 2; len(tris) != want {
			t.Errorf("%s: %d triangles, want %d", c.name, len(tris), want)
		}
		checkFill(t, c.pts, []Polygon{c.p}, tris)
	}
}

// Flat triangles that share a straight run (#766: four of a frame's
// crossings along one edge): the first can give way only after its
// neighbor has, whatever their order.
func TestUnflattenFlipsNeighboringFlatTriangles(t *testing.T) {
	pts := []complex128{
		complex(12.300000000000004, -95.00505100897082),
		complex(12.660000000000005, -94.89576139417424),
		complex(12.900000000000006, -94.82290165097652),
		complex(13.620000000000005, -94.60432242138337),
		complex(12.7, -94),
	}
	outline := []Polygon{{Outer: []int32{0, 1, 2, 3, 4}}}
	// On the run 0–1–2–3: 1, 2, 3 lies under 0, 1, 3, which lies under the
	// triangle to the apex.
	tris := [][3]int32{{3, 1, 2}, {3, 0, 1}, {0, 3, 4}}
	for _, order := range [][3]int{{0, 1, 2}, {1, 0, 2}, {2, 0, 1}, {2, 1, 0}} {
		in := [][3]int32{tris[order[0]], tris[order[1]], tris[order[2]]}
		flats := 0
		for _, tr := range in {
			if flat(pts, tr) {
				flats++
			}
		}
		if flats != 2 {
			t.Fatalf("the fixture has %d flat triangles, want 2", flats)
		}
		unflatten(pts, in)
		for _, tr := range in {
			if flat(pts, tr) {
				t.Errorf("order %v: triangle %v is still flat", order, tr)
			}
		}
		checkFill(t, pts, outline, in)
	}
}

// The floor beside a joint of a turning curve (#972): corners 1, 2 and 3 lie on one
// line, 4 all but on it 9 mm away. Trading the flat triangle's long side leaves another as
// thin for its length, but with an area, which a solid can hold and the flat one cannot.
func TestUnflattenLeavesNoTriangleWithoutArea(t *testing.T) {
	pts := []complex128{
		0, complex(-37.991913142598364, -5.799999999999999),
		complex(-37.99393485694877, -5.7991833336789425), complex(-40, -4.988838469754213),
		complex(-28.584846851161974, -9.6),
	}
	outline := []Polygon{{Outer: []int32{4, 1, 2, 3}}}
	tris := [][3]int32{{1, 2, 3}, {4, 1, 3}}
	if Area(pts, outline[0].Outer) < 0 {
		t.Fatal("the fixture turns the wrong way")
	}
	area := func(x [3]int32) float64 { return cross(pts[x[1]]-pts[x[0]], pts[x[2]]-pts[x[0]]) / 2 }
	if a := area(tris[0]); a >= noArea {
		t.Fatalf("the fixture's flat triangle has %g mm²", a)
	}
	for _, order := range [][2]int{{0, 1}, {1, 0}} {
		in := [][3]int32{tris[order[0]], tris[order[1]]}
		unflatten(pts, in)
		for _, x := range in {
			if area(x) < noArea {
				t.Errorf("order %v: %v has %g mm²", order, x, area(x))
			}
		}
		checkFill(t, pts, outline, in)
	}
}

// Where the other diagonal would leave a triangle with no area too, the first stays: two
// corners of the run all but meet.
func TestUnflattenTradesNoneForNone(t *testing.T) {
	pts := []complex128{0, 10, complex(1e-13, 0), complex(5, -1)}
	tris := [][3]int32{{0, 1, 2}, {1, 0, 3}}
	in := slices.Clone(tris)
	unflatten(pts, in)
	if !slices.Equal(in, tris) {
		t.Errorf("%v became %v", tris, in)
	}
}

// Straight runs of a contour whose middle crossings lean left by rounding
// (#766, reduced from reliefs refused with no ear). An ear whose new side
// ran along such a crossing left the rest of the run as a sliver with no
// area and no ear.
func TestTriangulateStraightRunsThatLeanByRounding(t *testing.T) {
	for _, c := range []struct {
		name string
		pts  []complex128
	}{
		{"an ellipse's normal, grooved", []complex128{
			complex(2.1875097976312303, -43), complex(16.654805052596856, -64), complex(23.19953385841464, -73.5), complex(23.5, -73.85708060091063)}},
		{"a parabola's ray", []complex128{
			complex(1.9805062515873977, -16.200000000000003), complex(2.0182480819242823, -16.6), complex(3.018406585851728, -27.200000000000003), complex(3.5999999999999996, -32.867221405583535)}},
		{"a circle's ray", []complex128{
			complex(103.16094172152683, 7.5), complex(53.30779292628304, 92), complex(56.283124370374566, 85), complex(56.7081717195305, 84), complex(64.78407135349323, 65), complex(73.28501833661188, 45),
			complex(81.78596531973054, 25), complex(82, 24.487449684099186), complex(82.21101266888648, 24), complex(90.71195965200515, 4), complex(98.5, -14.322759484232758)}},
	} {
		p := Polygon{}
		for k := range c.pts {
			p.Outer = append(p.Outer, int32(k))
		}
		if Area(c.pts, p.Outer) <= 0 {
			t.Fatalf("%s: the fixture turns the wrong way", c.name)
		}
		tris, err := Triangulate(c.pts, p)
		if err != nil {
			t.Errorf("%s: %v", c.name, err)
			continue
		}
		for _, tr := range tris {
			if flat(c.pts, tr) {
				t.Errorf("%s: triangle %v is flat", c.name, tr)
			}
		}
		checkFill(t, c.pts, []Polygon{p}, tris)
	}
}

// A region of the crown at 80 terraces (#768), pinched where its two sides
// run along one straight line from opposite ends: four of its corners lie on
// that line, two on each side, and clipping covered the pinch with two flat
// triangles back to back, neither of which a neighbor of its own could
// replace. Every triangle must have an area.
func TestTriangulatePinchedOnOneLine(t *testing.T) {
	pts := []complex128{
		complex(3.0527676098900334, 66.54255106315604), complex(3.1335286123691088, 67.084292061918816),
		complex(0.39999999999999991, 67.491797699380882), complex(0.28249545976196372, 67.600000000000009),
		complex(0.27258593525572988, 67.799999999999997), complex(0.1999999999999999, 67.87294337350373),
		complex(-1.6000000000000001, 67.7837576529476), complex(-1.7072356144426195, 67.76196710764539),
		complex(-1.7572407496286135, 67.642320232331755), complex(-1.7394840668502232, 67.600000000000009),
		complex(-1.7100484777613112, 67.400000000000006), complex(-1.702076512437269, 67.239104987960616),
		complex(0.1999999999999999, 67.333348357024335), complex(0.30231450877443217, 67.200000000000003),
		complex(0.31222403328066656, 67), complex(0.39999999999999991, 66.938017110599432),
	}
	for turn := range pts {
		var p Polygon
		for k := range pts {
			p.Outer = append(p.Outer, int32((k+turn)%len(pts)))
		}
		tris, err := Triangulate(pts, p)
		if err != nil {
			t.Fatal(err)
		}
		area := 0.0
		for _, x := range tris {
			if flat(pts, x) {
				t.Errorf("from corner %d: %v is flat", turn, x)
			}
			area += cross(pts[x[1]]-pts[x[0]], pts[x[2]]-pts[x[0]]) / 2
		}
		if want := Area(pts, p.Outer); len(tris) != len(pts)-2 || math.Abs(area-want) > 1e-12 {
			t.Errorf("from corner %d: %d triangles of %g mm², want %d of %g", turn, len(tris), area, len(pts)-2, want)
		}
	}
}
