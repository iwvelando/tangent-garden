package physical

import (
	"math"
	"testing"
)

// cube appends an axis-aligned box with outward triangles.
func cube(m *Mesh, x, y, z, s float64) {
	base := int32(len(m.V) / 3)
	for k := range 8 {
		m.V = append(m.V, x+s*float64(k&1), y+s*float64(k>>1&1), z+s*float64(k>>2&1))
	}
	quads := [][4]int32{{0, 2, 3, 1}, {4, 5, 7, 6}, {0, 1, 5, 4}, {2, 6, 7, 3}, {0, 4, 6, 2}, {1, 3, 7, 5}}
	for _, q := range quads {
		m.T = append(m.T, base+q[0], base+q[1], base+q[2], base+q[0], base+q[2], base+q[3])
	}
}

func TestCheckAcceptsAClosedCube(t *testing.T) {
	var m Mesh
	cube(&m, 1, 2, 3, 2)
	r := Check(&m, DefaultLimits)
	if !r.Closed || !r.Oriented || r.Components != 1 || r.SelfIntersections != 0 || r.Touching != 0 || r.Degenerate != 0 {
		t.Fatalf("%+v", r)
	}
	if math.Abs(r.Volume-8) > 1e-12 || math.Abs(r.Area-24) > 1e-12 {
		t.Errorf("volume %g area %g", r.Volume, r.Area)
	}
	if r.Min != [3]float64{1, 2, 3} || r.Max != [3]float64{3, 4, 5} {
		t.Errorf("bounds %v %v", r.Min, r.Max)
	}
	if up := r.Up[5]; math.Abs(up-4) > 1e-12 {
		t.Errorf("upward area at z = 5: %g", up)
	}
}

func TestCheckFindsFaults(t *testing.T) {
	flipped := func() *Mesh {
		var m Mesh
		cube(&m, 0, 0, 0, 1)
		m.T[0], m.T[1] = m.T[1], m.T[0]
		return &m
	}
	open := func() *Mesh {
		var m Mesh
		cube(&m, 0, 0, 0, 1)
		m.T = m.T[3:]
		return &m
	}
	inverted := func() *Mesh {
		var m Mesh
		cube(&m, 0, 0, 0, 1)
		for k := 0; k < len(m.T); k += 3 {
			m.T[k], m.T[k+1] = m.T[k+1], m.T[k]
		}
		return &m
	}
	overlapping := func() *Mesh {
		var m Mesh
		cube(&m, 0, 0, 0, 1)
		cube(&m, 0.5, 0.25, 0.25, 1)
		return &m
	}
	touching := func() *Mesh {
		var m Mesh
		cube(&m, 0, 0, 0, 1)
		cube(&m, 1, 0.25, 0.25, 0.5)
		return &m
	}
	bowtie := func() *Mesh {
		var m Mesh
		cube(&m, 0, 0, 0, 1)
		cube(&m, 1, 1, 1, 1)
		// Share the corner vertex: the second cube's first vertex is the
		// first cube's last.
		for k := range m.T {
			if m.T[k] == 8 {
				m.T[k] = 7
			}
		}
		return &m
	}
	inside := func() *Mesh {
		var m Mesh
		cube(&m, 0, 0, 0, 3)
		cube(&m, 1, 1, 1, 1)
		return &m
	}
	cases := []struct {
		name string
		m    *Mesh
		bad  func(Report) bool
	}{
		{"flipped", flipped(), func(r Report) bool { return !r.Oriented || !r.Closed }},
		{"open", open(), func(r Report) bool { return !r.Closed && r.Boundary > 0 }},
		{"inverted", inverted(), func(r Report) bool { return !r.Oriented && r.Volume < 0 }},
		{"overlapping", overlapping(), func(r Report) bool { return r.SelfIntersections > 0 }},
		{"touching", touching(), func(r Report) bool { return r.Touching > 0 }},
		{"bowtie", bowtie(), func(r Report) bool { return r.NonmanifoldVertices > 0 }},
		// A closed shell inside another is a void or a stray body: its
		// components are counted and the inner one's nesting reported.
		{"inside", inside(), func(r Report) bool { return r.Components == 2 && r.Nested == 1 }},
	}
	for _, c := range cases {
		r := Check(c.m, DefaultLimits)
		if !c.bad(r) {
			t.Errorf("%s: not detected: %+v", c.name, r)
		}
		if r.Valid() {
			t.Errorf("%s: reported valid", c.name)
		}
	}
}

// Each condition of Valid refuses a solid on its own (#944): every mesh here
// has one fault and no other, so its report is valid once that fault alone
// is taken out of it.
func TestCheckRefusesEachFaultAlone(t *testing.T) {
	cases := []struct {
		name   string
		build  func(*Mesh)
		tests  int
		repair func(*Report)
	}{
		// A cube turned inside out beside a larger sound one, which keeps
		// the whole volume positive.
		{"one piece inside out", func(m *Mesh) {
			cube(m, 3, 0, 0, 1)
			for k := 0; k < len(m.T); k += 3 {
				m.T[k], m.T[k+1] = m.T[k+1], m.T[k]
			}
			cube(m, 0, 0, 0, 2)
		}, 0, func(r *Report) { r.Oriented = true }},
		{"two cubes sharing one corner", func(m *Mesh) {
			cube(m, 0, 0, 0, 1)
			cube(m, 1, 1, 1, 1)
			for k := range m.T {
				if m.T[k] == 8 {
					m.T[k] = 7
				}
			}
		}, 0, func(r *Report) { r.NonmanifoldVertices = 0 }},
		{"faces too small to have area", func(m *Mesh) { cube(m, 0, 0, 0, 1e-7) }, 0, func(r *Report) { r.Degenerate = 0 }},
		// An upright bar through a level one: no corner of either lies in the
		// other, and no edge meets one of the other's.
		{"surfaces that only cross", func(m *Mesh) {
			slab(m, 0, 0, 0, 3, 1, 1)
			slab(m, 1.15, 0.2, -1, 0.6, 0.5, 3.3)
		}, 0, func(r *Report) { r.SelfIntersections = 0 }},
		// Two cubes standing edge to edge.
		{"surfaces that only touch", func(m *Mesh) {
			cube(m, 0, 0, 0, 1)
			cube(m, 1, 1, 0.25, 0.5)
		}, 0, func(r *Report) { r.Touching = 0 }},
		{"one piece inside another", func(m *Mesh) {
			cube(m, 0, 0, 0, 3)
			cube(m, 1, 1, 1, 1)
		}, 0, func(r *Report) { r.Nested = 0 }},
		{"a check stopped at its ceiling", func(m *Mesh) { cube(m, 0, 0, 0, 1) }, 1, func(r *Report) { r.Unresolved = false }},
	}
	for _, c := range cases {
		var m Mesh
		c.build(&m)
		lim := DefaultLimits
		if c.tests > 0 {
			lim.PairTests = c.tests
		}
		r := Check(&m, lim)
		if r.Valid() {
			t.Errorf("%s: reported valid: %+v", c.name, r)
		}
		c.repair(&r)
		if !r.Valid() {
			t.Errorf("%s: another fault hides this one: %+v", c.name, r)
		}
	}

	// These three are spoiled in a report directly. Check calls a mesh
	// oriented only when every edge is paired, so an open or nonmanifold one
	// is never oriented, and only when every piece encloses positive volume,
	// so the whole's could fall to zero by rounding alone.
	var m Mesh
	cube(&m, 0, 0, 0, 1)
	sound := Check(&m, DefaultLimits)
	if !sound.Valid() {
		t.Fatalf("a cube: %+v", sound)
	}
	for name, spoil := range map[string]func(*Report){
		"not closed":        func(r *Report) { r.Closed = false },
		"nonmanifold edges": func(r *Report) { r.Nonmanifold = 1 },
		"no volume":         func(r *Report) { r.Volume = 0 },
	} {
		r := sound
		spoil(&r)
		if r.Valid() {
			t.Errorf("a report with %s: valid", name)
		}
	}
}

func TestCheckRefusesPastPairCeiling(t *testing.T) {
	var m Mesh
	for k := range 20 {
		cube(&m, float64(k)*0.01, 0, 0, 1)
	}
	lim := DefaultLimits
	lim.PairTests = 50
	r := Check(&m, lim)
	if !r.Unresolved {
		t.Errorf("the self-intersection check ran past its ceiling: %d tests", r.PairTests)
	}
}

// slab appends an axis-aligned box of sides sx, sy, sz with outward
// triangles.
func slab(m *Mesh, x, y, z, sx, sy, sz float64) {
	base := int32(len(m.V) / 3)
	for k := range 8 {
		m.V = append(m.V, x+sx*float64(k&1), y+sy*float64(k>>1&1), z+sz*float64(k>>2&1))
	}
	quads := [][4]int32{{0, 2, 3, 1}, {4, 5, 7, 6}, {0, 1, 5, 4}, {2, 6, 7, 3}, {0, 4, 6, 2}, {1, 3, 7, 5}}
	for _, q := range quads {
		m.T = append(m.T, base+q[0], base+q[1], base+q[2], base+q[0], base+q[2], base+q[3])
	}
}

// A few triangles far longer than the rest, as a large plaque's plain
// regions have, are still tested against everything their boxes meet:
// the check finishes, finds nothing where nothing crosses, and finds the
// crossing where a long triangle cuts a small one.
func TestCheckTestsLongTriangles(t *testing.T) {
	small := func() *Mesh {
		var m Mesh
		for i := range 20 {
			for j := range 20 {
				cube(&m, 3*float64(i), 3*float64(j), 0, 1)
			}
		}
		return &m
	}
	apart := small()
	slab(apart, -10, -10, 10, 200, 200, 0.5)
	r := Check(apart, DefaultLimits)
	if r.Unresolved || r.SelfIntersections != 0 || r.Touching != 0 || r.Components != 401 || r.PairTests == 0 {
		t.Errorf("apart: %+v", r)
	}
	crossing := small()
	slab(crossing, -10, -10, 0.25, 200, 200, 0.5)
	r = Check(crossing, DefaultLimits)
	if r.Unresolved || r.SelfIntersections == 0 {
		t.Errorf("crossing: unresolved %v, crossings %d", r.Unresolved, r.SelfIntersections)
	}
	// The pair-test ceiling still bounds the long triangles' pass.
	lim := DefaultLimits
	lim.PairTests = 10
	if r := Check(crossing, lim); !r.Unresolved {
		t.Error("past the pair ceiling: resolved")
	}
}

// Faces pressed together, opposite and sharing no vertex, touch but do
// not cross; facing the same way they overlap. And two long triangles
// crossing each other are found, not only long against small.
func TestCheckPressedFacesAndLongPairs(t *testing.T) {
	m := &Mesh{
		V: []float64{0, 0, 0, 4, 0, 0, 0, 4, 0, 1, 1, 0, 1, 3, 0, 3, 1, 0},
		T: []int32{0, 1, 2, 3, 4, 5},
	}
	// Either way round: the smaller lies inside the larger, so only its
	// own edges find the overlap.
	for _, order := range [][2]int{{0, 1}, {1, 0}} {
		m.T = []int32{0, 1, 2, 3, 4, 5}
		if got := pair(m, order[0], order[1]); got != 1 {
			t.Errorf("opposite faces pressed together %v: %d, want touching", order, got)
		}
		m.T = []int32{0, 1, 2, 3, 5, 4}
		if got := pair(m, order[0], order[1]); got != 2 {
			t.Errorf("faces overlapping the same way %v: %d, want crossing", order, got)
		}
	}
	var long Mesh
	for i := range 20 {
		for j := range 20 {
			cube(&long, 3*float64(i), 3*float64(j), 0, 1)
		}
	}
	// Two lone long triangles crossing each other between the rows of
	// cubes, a horizontal one and an upright one: only a long pair can
	// find this crossing.
	base := int32(len(long.V) / 3)
	long.V = append(long.V,
		-10, -10, 20, 190, -10, 20, -10, 190, 20,
		-10, 50, 0, 190, 50, 0, -10, 50, 120)
	long.T = append(long.T, base, base+1, base+2, base+3, base+4, base+5)
	r := Check(&long, DefaultLimits)
	if r.Unresolved || r.SelfIntersections == 0 {
		t.Errorf("long slabs crossing: unresolved %v, crossings %d", r.Unresolved, r.SelfIntersections)
	}
}

// Two edges of one straight run, apart along it (#766, from a relief's
// floor beside a normal): all four orientations are zero but for rounding,
// and chance signs are no crossing. Moved along the run until they overlap
// they touch, and turned across each other they cross.
func TestSegmentMeetApartOnOneLine(t *testing.T) {
	p, q := complex(1.8262710571108873, -49.400000000000006), complex(6.2446693225595356, -55)
	a, b := complex(6.560269198663015, -55.400000000000006), complex(9.24286814554255, -58.800000000000004)
	if orient2(p, q, a)*orient2(p, q, b) >= 0 || orient2(a, b, p)*orient2(a, b, q) >= 0 {
		t.Fatal("the fixture's rounding must give both edges chance signs")
	}
	for _, s := range [][4]complex128{{p, q, a, b}, {q, p, a, b}, {a, b, p, q}, {b, a, q, p}} {
		if got := segmentMeet(s[0], s[1], s[2], s[3]); got != 0 {
			t.Errorf("segments apart on one line meet: %d", got)
		}
	}
	if got := segmentMeet(p, q, q, b); got != 1 {
		t.Errorf("segments sharing an end: %d, want 1", got)
	}
	if got := segmentMeet(p, b, q+1, q-1); got != 2 {
		t.Errorf("segments crossing: %d, want 2", got)
	}
	// Level with an axis, boxes overlap on one axis only.
	if got := segmentMeet(0, 1, 2, 3); got != 0 {
		t.Errorf("level segments apart: %d, want 0", got)
	}
	if got := segmentMeet(0, 2, 1, 3); got != 1 {
		t.Errorf("level segments overlapping: %d, want 1", got)
	}
}

// Triangles of one tilted plane are apart, though rounding puts a sliver's
// stored corners either side of it: a corner nearer a plane than the
// rounding of its own coordinates is not off it (#767, from the climbing
// crown at 0.2 mm). A corner a nanometer through a tilted face still
// crosses it.
func TestTiltedPlaneNeighborsAreApart(t *testing.T) {
	sliver := []float64{-2.7951195878167598, 59, 9.2683467929773968, -2.7951683919385921, 58.999953773899207, 9.2683527068629346, -2.6682355150580408, 58.800000000000004, 9.3086159939390374}
	for _, beside := range [][]float64{
		{-2.7324042816754974, 59.200000000000003, 9.236312694148106, -2.5970345482230188, 58.600000000000001, 9.3464666423347982, -1.452400840818882, 62.200000000000003, 8.7705373084797156},
	} {
		m := &Mesh{T: []int32{0, 1, 2, 3, 4, 5}, V: append(append([]float64(nil), sliver...), beside...)}
		if k := pair(m, 0, 1); k != 0 {
			t.Errorf("apart in one plane, read as %d", k)
		}
	}
	// Sharing the sliver's last corner.
	m := &Mesh{T: []int32{0, 1, 2, 3, 2, 4}, V: append(append([]float64(nil), sliver...),
		-2.7324042816754974, 59.200000000000003, 9.236312694148106, -2.5970345482230188, 58.600000000000001, 9.3464666423347982)}
	if k := pair(m, 0, 1); k != 0 {
		t.Errorf("fans about one corner read as %d", k)
	}
	// Two faces of one line, corners a nanometer off its plane: every edge of
	// the one lies in the plane of the other, so the plane decides, and there
	// they are 0.3 mm apart.
	m = &Mesh{T: []int32{0, 1, 2, 3, 4, 5}, V: []float64{
		19.800000000000001, -1.7383332407377534, 10.764998438232041, 19.975014639675706, -1.742435189069989, 10.799999999999999, 19.99357551936135, -1.0000000000000004, 10.799999999999999,
		20, 0.25729166249632596, 10.795001561763662, -6.8000000000000007, 0.92729166163650223, 5.435001561767959, 6.4000000000000004, -1.4033332407377535, 8.0849984382320415}}
	if k := pair(m, 0, 1); k != 0 {
		t.Errorf("faces of one line read as %d", k)
	}
	// Two long slivers of one tilted plane fanning apart from one corner
	// (#768): every sign is rounding, but the far side of each lies 4 mm
	// from the other.
	m = &Mesh{T: []int32{0, 1, 2, 2, 3, 4}, V: []float64{
		-21.800000000000004, 5.0906291783297801, 5.7234388480883922, -4.6000000000000032, -1.7893708216666986, 3.8523636421872802,
		-4.400000000000003, -1.7153122447456943, 3.8355360779519994,
		-2.886579864025407e-15, -3.1819789114140291, 3.3662741678921213, 0.00019999999999711343, -3.0000000000000031, 3.3720774122680042}}
	if k := pair(m, 0, 1); k != 0 {
		t.Errorf("slivers fanning apart read as %d", k)
	}
	// Two faces of one line either side of its middle, half a millimeter
	// apart, their boxes overlapping (#768).
	m = &Mesh{T: []int32{0, 1, 2, 3, 4, 5}, V: []float64{
		-16.949999999999999, -9.4066441673167986, 3.6587319642420999, -11.164886262701661, -5.7325586145197178, 10.799999999999999,
		-17.37807153377144, -9.1499999999999986, 3.3962538498175445,
		-16.428628642006707, -10.049999999999997, 3.8119742925310436, -16.401662221059716, -10.199999999999998, 3.7611653991831453,
		-10.201007731513757, -7.4849678638433588, 10.799999999999999}}
	if k := pair(m, 0, 1); k != 0 {
		t.Errorf("faces half a millimeter apart read as %d", k)
	}
	m = &Mesh{T: []int32{0, 1, 2, 3, 4, 5}, V: []float64{60, 60, 2, 61, 60, 2.1, 60, 61, 2.2,
		60.2, 60.2, 2.06 - 1e-9, 60.3, 60.2, 3, 60.2, 60.3, 3}}
	if k := pair(m, 0, 1); k != 2 {
		t.Errorf("a corner through a tilted face reads as %d", k)
	}
}
