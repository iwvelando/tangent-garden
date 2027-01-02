package physical

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"maps"
	"math"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"tangentgarden/engine/threebody"
)

// A foot is a closed prism: its volume is the D's area times its depth,
// less the chamfer's ring, within the arc's chords.
func TestFootIsAClosedPrism(t *testing.T) {
	f := footShape{c: [2]float64{3, -2}, n: [2]float64{0, 1}, a: 4, h: 2, depth: 1.6, chamfer: 0.3}
	m := footMesh(f, 3, 0.02)
	r := Check(m, Limits{PairTests: 1e7, Triangles: 1e6})
	if !r.Valid() {
		t.Fatalf("foot not valid: %+v", r)
	}
	area := func(a, h float64) float64 {
		al := math.Acos(h / a)
		return a*a*(math.Pi-al) + h*a*math.Sin(al)
	}
	// The prism above the chamfer, and the chamfer's frustum by Simpson's rule.
	c := f.chamfer
	want := area(f.a, f.h)*(f.depth-c) + c/6*(area(f.a, f.h)+4*area(f.a-c/2, f.h-c/2)+area(f.a-c, f.h-c))
	if math.Abs(r.Volume-want)/want > 3e-3 {
		t.Fatalf("volume %g, want %g", r.Volume, want)
	}
	if r.Min[2] != 3-1.6 || r.Max[2] != 3 {
		t.Fatalf("heights %g–%g", r.Min[2], r.Max[2])
	}
}

// The pocketed disk is one closed solid whose volume is the disk's less
// each pocket's and well's.
func TestPocketDiskIsClosed(t *testing.T) {
	feet := []footShape{
		{c: [2]float64{-8, 0}, n: [2]float64{-1, 0}, a: 3.5, h: 1.75, depth: 1.6, chamfer: 0.3},
		{c: [2]float64{8, 3}, n: [2]float64{0.6, 0.8}, a: 5, h: 2.5, depth: 1.6, chamfer: 0.3},
	}
	m, err := pocketDisk(20, 3, feet, 0.15, 0.2, 1, 0.02)
	if err != nil {
		t.Fatal(err)
	}
	r := Check(m, Limits{PairTests: 1e8, Triangles: 1e6})
	if !r.Valid() {
		t.Fatalf("disk not valid: %+v", r)
	}
	area := func(a, h float64) float64 {
		al := math.Acos(h / a)
		return a*a*(math.Pi-al) + h*a*math.Sin(al)
	}
	want := math.Pi * 20 * 20 * 3
	for _, f := range feet {
		want -= area(f.a+0.15, f.h+0.15)*1.6 + area(f.a-1, f.h-1)*0.2
	}
	if math.Abs(r.Volume-want)/want > 1e-3 {
		t.Fatalf("volume %g, want %g", r.Volume, want)
	}
}

// The three studies #639 starts from, unedited, printed separately at the
// issue's settings: automatic, 1 mm clearance, 0.02 mm path error, the
// X1C profile and a 3 mm disk reaching 4 mm past the tubes.
type separateStudy struct {
	name             string
	start, end, lift float64
	size, diameter   float64
}

var separateStudies = map[string]separateStudy{
	"hierarchical":    {"hierarchical", 0, 5, 0.5, 120, 3},
	"broken-triangle": {"broken-triangle", 0, 60, 0.2, 150, 3},
	"lagrange-routh":  {"lagrange-routh", 0, 12.9, 0.3, 120, 4},
}

func separateRequest(t *testing.T, name string, sep *PathSeparate) PathSolidRequest {
	t.Helper()
	st := separateStudies[name]
	q := pathRequest(PolicyAuto, st.size, st.diameter)
	plan := threebody.PathPlan{Start: st.start, End: st.end, Lift: st.lift, Tolerance: q.Tolerance / (st.size - st.diameter), Bodies: []int{0, 1, 2}}
	p, err := planarPaths(historyCase(name))(plan)
	if err != nil {
		t.Fatal(err)
	}
	q.Sources = []PathSource{orbitSource(p)}
	q.Base = &PathBase{Thickness: 3, Sink: st.diameter / 4, Margin: 4}
	q.Separate = sep
	return q
}

var separateCache sync.Map

// separateSolid builds a study printed separately once per test binary.
func separateSolid(t *testing.T, name string, sep PathSeparate) *PathSolid {
	t.Helper()
	key := fmt.Sprint(name, sep)
	if s, ok := separateCache.Load(key); ok {
		return s.(*PathSolid)
	}
	s := build(t, separateRequest(t, name, &sep))
	separateCache.Store(key, s)
	return s
}

var defaultSeparate = PathSeparate{Fit: 0.15, End: 0.2}

// The order a route seats the pieces, by their names.
func seatingOrder(s *PathSolid) string {
	var out []string
	for _, st := range s.Separate.Assembly.Steps {
		out = append(out, s.Separate.Pieces[st.Piece].Name)
	}
	return strings.Join(out, ", ")
}

// Lagrange's triangle with one heavy body prints as three strands and a
// disk: the light bodies' helices screw into place about the disk's
// center, the vertical through the center of mass, at the triangle's own
// pitch, 58 mm a turn, rising counterclockwise; the heavy body drops
// straight in.
func TestSeparateLagrangeAssembles(t *testing.T) {
	s := separateSolid(t, "lagrange-routh", defaultSeparate)
	if !s.Validated {
		t.Fatalf("not validated: %v", failing(s))
	}
	if got := seatingOrder(s); got != "Body 3, Body 2, Body 1" {
		t.Fatalf("order %s", got)
	}
	st := s.Separate.Assembly.Steps[1]
	if st.Screw.Hand != 1 || math.Abs(st.Screw.Pitch-58) > 0.6 || math.Hypot(st.Screw.Axis[0]-s.Offset[0], st.Screw.Axis[1]-s.Offset[1]) > 0.01 {
		t.Fatalf("body 2's screw %+v about the center of mass at (%g, %g)", st.Screw, s.Offset[0], s.Offset[1])
	}
	for _, st := range s.Separate.Assembly.Steps {
		if st.Lift != s.Separate.Depth+s.Settings.Profile.LayerHeight {
			t.Fatalf("seating %g mm, the foot %g deep", st.Lift, s.Separate.Depth)
		}
	}
	if len(s.Separate.Pieces) != 4 || !s.Separate.Pieces[3].Disk || len(s.PiecePackages) != 4 || len(s.Package) == 0 || !s.Separate.Together {
		t.Fatalf("pieces %+v, %d files", s.Separate.Pieces, len(s.PiecePackages))
	}
}

// The broken triangle seats body 3, then screws in body 1 and body 2,
// both turning counterclockwise as they rise at about the turning
// triangle's pitch (35 mm a turn), as the issue's probe found.
func TestSeparateBrokenTriangleAssembles(t *testing.T) {
	s := separateSolid(t, "broken-triangle", defaultSeparate)
	if !s.Validated {
		t.Fatalf("not validated: %v", failing(s))
	}
	if got := seatingOrder(s); got != "Body 3, Body 1, Body 2" {
		t.Fatalf("order %s", got)
	}
	for _, st := range s.Separate.Assembly.Steps[1:] {
		if st.Screw.Hand != 1 || st.Screw.Pitch < 33 || st.Screw.Pitch > 38 || st.Gap < s.Separate.Assembly.Need {
			t.Fatalf("step %+v", st)
		}
	}
}

// The hierarchical triple's inner binary interlocks: its feet crowd and
// no straight lift or screw separates its strands, and both checks say
// so. Printed together on one foot, the binary and the companion
// validate, and a note says why the binary shares a foot.
func TestSeparateHierarchicalBinaryInterlocks(t *testing.T) {
	s := separateSolid(t, "hierarchical", defaultSeparate)
	if s.Validated || check(s, "assembly").Status != StatusFail || check(s, "feet").Status != StatusFail {
		t.Fatalf("four pieces: %v", failing(s))
	}
	if b := s.Separate.Assembly.Blocked; fmt.Sprint(b) != "[0 1]" || !strings.Contains(check(s, "assembly").Detail, "Body 1 and Body 2") {
		t.Fatalf("blocked %v: %s", b, check(s, "assembly").Detail)
	}
	if check(s, "pocket").Status != StatusPass {
		t.Fatalf("pockets: %s", check(s, "pocket").Detail)
	}
	sep := defaultSeparate
	sep.Together = [][]string{{"body/1", "body/2"}}
	s = separateSolid(t, "hierarchical", sep)
	if !s.Validated {
		t.Fatalf("together: %v", failing(s))
	}
	if got := seatingOrder(s); got != "Body 3, Body 1 with Body 2" {
		t.Fatalf("order %s", got)
	}
	if tg := check(s, "together"); tg.Status != StatusWarn || !strings.Contains(tg.Detail, "no straight lift or screw separates them") {
		t.Fatalf("note %+v", tg)
	}
	if len(s.Separate.Feet) != 2 || fmt.Sprint(s.Separate.Feet[0].Members) != "[0 1]" {
		t.Fatalf("feet %+v", s.Separate.Feet)
	}
}

// Two linked strands are named however many free ones stand round them, without
// trying the free ones in every order: a route past many pieces is a route past
// fewer, so one that comes out can always go first.
func TestAssemblyNamesALinkAmongManyStrands(t *testing.T) {
	strand := func(ps ...vec3) routePiece {
		p := routeShape(ps, 1, 1, routeCylinder{z0: ps[0][2], z1: ps[0][2]})
		p.feet = nil
		return p
	}
	link := []routePiece{
		strand(vec3{-6, 0, 5}, vec3{6, 0, 5}, vec3{6, 0, 17}, vec3{-6, 0, 17}, vec3{-6, 0, 5}),
		strand(vec3{0, -6, 11}, vec3{0, 6, 11}, vec3{0, 6, 23}, vec3{0, -6, 23}, vec3{0, -6, 11}),
	}
	search := func(budget int, pieces []routePiece) (Assembly, bool) {
		rs := &routeSearch{need: 0.5, lift: 1, axes: [][2]float64{{0, 0}, {6, 0}}, budget: budget}
		return rs.assemble(pieces), rs.stopped
	}
	alone, _ := search(1_000_000_000, link)
	if alone.Found || !slices.Equal(alone.Blocked, []int{0, 1}) {
		t.Fatalf("the link alone: %+v", alone)
	}
	for _, free := range []int{1, 4, MaxSeparate - 2} {
		pieces := slices.Clone(link)
		for i := range free {
			s, c := math.Sincos(2 * math.Pi * float64(i) / float64(free))
			pieces = append(pieces, strand(vec3{40 * c, 40 * s, 1}, vec3{40 * c, 40 * s, 30}))
		}
		got, stopped := search(10*alone.Tests, pieces)
		if stopped || got.Found || !slices.Equal(got.Blocked, []int{0, 1}) {
			t.Errorf("%d free: stopped %v after %d tests, %d for the link alone: blocked %v", free, stopped, got.Tests, alone.Tests, got.Blocked)
		}
	}
	// A piece under others is held only until they go: the bar lies under a
	// lid wider than any turn could take it round.
	lid := routePiece{r: 1, lo: 19, hi: 21}
	for y := -30.; y <= 30; y += 2 {
		lid.seg = append(lid.seg, [2]vec3{{-30, y, 20}, {30, y, 20}})
	}
	under := []routePiece{strand(vec3{-5, 0, 5}, vec3{5, 0, 5}), lid, strand(vec3{40, 0, 1}, vec3{40, 0, 30}), strand(vec3{-40, 0, 1}, vec3{-40, 0, 30})}
	got, _ := search(1_000_000_000, under)
	if !got.Found || len(got.Steps) != 4 || slices.IndexFunc(got.Steps, func(s AssemblyStep) bool { return s.Piece == 0 }) > slices.IndexFunc(got.Steps, func(s AssemblyStep) bool { return s.Piece == 1 }) {
		t.Errorf("under a lid: %+v", got)
	}
}

// Every foot holds its tube's footprint and sits in a pocket of the disk
// with the fit on each side: the disk is one closed solid, each foot is,
// the walls between pockets keep the profile's wall, and the floor under
// each well keeps its floor.
func TestSeparateFeetAndPockets(t *testing.T) {
	for _, name := range []string{"lagrange-routh", "broken-triangle"} {
		s := separateSolid(t, name, defaultSeparate)
		sp := s.Separate
		p := s.Settings.Profile
		if sp.Web < WallNeed(p)-1e-9 || math.Abs(sp.Floor-p.Floor) > 1e-9 || sp.Depth != 1.6 {
			t.Fatalf("%s: web %g, floor %g, depth %g", name, sp.Web, sp.Floor, sp.Depth)
		}
		for _, f := range sp.Feet {
			if f.Radius < f.Footprint+p.XYDetail || f.Radius-f.Flat < p.XYDetail-1e-9 {
				t.Fatalf("%s: foot %+v", name, f)
			}
		}
		m, info, err := Read3MF(s.PiecePackages[len(s.PiecePackages)-1])
		if err != nil {
			t.Fatal(err)
		}
		if r := Check(m, Limits{PairTests: 1e8, Triangles: 1e6}); !r.Valid() || info.Parts != 1 {
			t.Fatalf("%s: disk %+v", name, r)
		}
	}
}

// The file of all pieces holds each as its own object and top-level build
// item, named, its parts the tube and the foot; translating each back by
// its item's translation returns it to the assembled solid. Each piece's
// own file holds that object alone, on the bed.
func TestSeparatePackages(t *testing.T) {
	s := separateSolid(t, "lagrange-routh", defaultSeparate)
	_, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	if len(info.Items) != 4 || !strings.Contains(info.Assembly, `"kind":"separate-pieces"`) {
		t.Fatalf("items %+v", info.Items)
	}
	byID := map[int]ReadObject{}
	for _, o := range info.Objects {
		byID[o.ID] = o
	}
	for k, it := range info.Items {
		o := byID[it.Object]
		pr := s.Separate.Pieces[k]
		if o.Name != pr.Name {
			t.Fatalf("item %d is %q, want %q", k, o.Name, pr.Name)
		}
		want := fmt.Sprintf("1 0 0 0 1 0 0 0 1 %s %s %s", num(pr.Print[0]), num(pr.Print[1]), num(pr.Print[2]))
		if it.Transform != want {
			t.Fatalf("%s placed %q, want %q", o.Name, it.Transform, want)
		}
		parts := o.Components
		if o.Mesh != nil {
			parts = []int{o.ID}
		}
		var names []string
		lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
		for _, id := range parts {
			names = append(names, byID[id].Name)
			for i := 0; i < len(byID[id].Mesh.V); i += 3 {
				for c := range 3 {
					lo[c] = math.Min(lo[c], byID[id].Mesh.V[i+c]+pr.Print[c])
				}
			}
		}
		if lo[2] != 0 || lo[0] < 0 || lo[1] < 0 {
			t.Fatalf("%s lowest point on the bed at %v", o.Name, lo)
		}
		if !pr.Disk && fmt.Sprint(names) != fmt.Sprintf("[%s, tube %s, foot]", pr.Name, pr.Name) {
			t.Fatalf("parts %v", names)
		}
	}
	for k, pkg := range s.PiecePackages {
		_, one, err := Read3MF(pkg)
		if err != nil || len(one.Items) != 1 {
			t.Fatalf("piece %d: %v %+v", k, err, one.Items)
		}
	}
	if !strings.Contains(info.Settings, `"separate":{"fit":0.15,"end":0.2}`) {
		t.Fatalf("settings %s", info.Settings)
	}
}

func num(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }

// An independent check of each route: every vertex of the moving piece's
// own meshes (its tube and foot as written), posed along the reported
// motion at most 0.2 mm of travel apart, keeps at least the gap the step
// reports from the pieces already in place, bounded as their tubes'
// capsules and their feet's cylinders (nearer than 4 mm, a gap is
// measured): the reported gap bounds the whole motion.
func TestSeparateRoutesKeepTheirGap(t *testing.T) {
	together := PathSeparate{Fit: 0.15, End: 0.2, Together: [][]string{{"body/1", "body/2"}}}
	for _, c := range []struct {
		name string
		sep  PathSeparate
	}{{"lagrange-routh", defaultSeparate}, {"broken-triangle", defaultSeparate}, {"hierarchical", together}} {
		name := c.name
		s := separateSolid(t, name, c.sep)
		sp := s.Separate
		placed := []int{}
		for _, st := range sp.Assembly.Steps {
			pr := sp.Pieces[st.Piece]
			_, info, err := Read3MF(s.PiecePackages[st.Piece])
			if err != nil {
				t.Fatal(err)
			}
			// The piece's vertices, back in the assembled frame.
			lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
			var pts []vec3
			for _, o := range info.Objects {
				if o.Mesh == nil {
					continue
				}
				for i := 0; i < len(o.Mesh.V); i += 3 {
					pts = append(pts, vec3{o.Mesh.V[i], o.Mesh.V[i+1], o.Mesh.V[i+2]})
				}
			}
			for _, q := range pts {
				lo = vec3{math.Min(lo[0], q[0]), math.Min(lo[1], q[1]), math.Min(lo[2], q[2])}
			}
			if math.Abs(lo[2]-(s.Settings.Base.Thickness-sp.Depth)) > 1e-9 {
				t.Fatalf("%s: %s's foot bottom at %g", name, pr.Name, lo[2])
			}
			var segs [][2]vec3
			var feet []FootReport
			for _, k := range placed {
				for _, i := range sp.Pieces[k].Members {
					m := s.members[i]
					for j := 0; j+1 < len(m.p); j++ {
						segs = append(segs, [2]vec3{m.p[j], m.p[j+1]})
					}
				}
				feet = append(feet, sp.Feet[k])
			}
			top := s.Settings.Base.Thickness
			least := math.Inf(1)
			// The placed segments in 4 mm cells, each in every cell its box
			// meets; a vertex looks in its own cell and its neighbors, so
			// every segment within 4 mm of it is seen.
			const cell = 4.
			key := func(v vec3) [3]int {
				return [3]int{int(math.Floor(v[0] / cell)), int(math.Floor(v[1] / cell)), int(math.Floor(v[2] / cell))}
			}
			grid := map[[3]int][]int{}
			for k, g := range segs {
				a, b := key(g[0]), key(g[1])
				for x := min(a[0], b[0]); x <= max(a[0], b[0]); x++ {
					for y := min(a[1], b[1]); y <= max(a[1], b[1]); y++ {
						for z := min(a[2], b[2]); z <= max(a[2], b[2]); z++ {
							grid[[3]int{x, y, z}] = append(grid[[3]int{x, y, z}], k)
						}
					}
				}
			}
			pose := func(theta, rise float64) {
				sn, cs := math.Sincos(theta)
				ax := st.Screw.Axis
				for _, q := range pts {
					x, y := q[0]-ax[0], q[1]-ax[1]
					v := vec3{ax[0] + cs*x - sn*y, ax[1] + sn*x + cs*y, q[2] + rise}
					c := key(v)
					for dx := -1; dx <= 1; dx++ {
						for dy := -1; dy <= 1; dy++ {
							for dz := -1; dz <= 1; dz++ {
								for _, k := range grid[[3]int{c[0] + dx, c[1] + dy, c[2] + dz}] {
									if d, _, _ := segmentDistance3(v, v, segs[k][0], segs[k][1]); d-s.Radius < least {
										least = d - s.Radius
									}
								}
							}
						}
					}
					for _, f := range feet {
						d := pointCylinder(v, routeCylinder{c: f.Center, a: f.Radius, z0: top - sp.Depth, z1: top})
						least = math.Min(least, d)
					}
				}
			}
			if len(placed) > 0 {
				for z := 0.; z <= st.Lift; z += 0.2 {
					pose(0, z)
				}
				if st.Screw.Hand != 0 {
					R := 0.
					for _, q := range pts {
						R = math.Max(R, math.Hypot(q[0]-st.Screw.Axis[0], q[1]-st.Screw.Axis[1]))
					}
					total := 2 * math.Pi * st.Turns
					n := int(math.Ceil(total * math.Hypot(R, st.Screw.Pitch/(2*math.Pi)) / 0.2))
					for k := 0; k <= n; k++ {
						th := total * float64(k) / float64(n)
						pose(float64(st.Screw.Hand)*th, st.Lift+st.Screw.Pitch*th/(2*math.Pi))
					}
				} else {
					// A straight drop rises on past its seating until its lowest
					// point is the gap above everything in place.
					above := top
					for _, g := range segs {
						above = math.Max(above, math.Max(g[0][2], g[1][2])+s.Radius)
					}
					for z := st.Lift; z <= above+sp.Assembly.Need-lo[2]+0.2; z += 0.2 {
						pose(0, z)
					}
				}
				// The reported gap bounds every moment of the motion, so it bounds
				// these poses too.
				if least < st.Gap-1e-9 || st.Gap < sp.Assembly.Need {
					t.Fatalf("%s: %s comes within %g mm, reported %g", name, pr.Name, least, st.Gap)
				}
			}
			placed = append(placed, st.Piece)
		}
	}
}

// Printing separately needs the base, no joints, a fit of 0–0.5 mm and an
// end clearance of 0–1 mm; a group names two or more pieces of the print,
// each once.
func TestSeparateRefusals(t *testing.T) {
	q := separateRequest(t, "lagrange-routh", &PathSeparate{Fit: 0.15, End: 0.2})
	cases := []struct {
		field  string
		change func(*PathSolidRequest)
	}{
		{"separate", func(q *PathSolidRequest) { q.Base = nil }},
		{"separate", func(q *PathSolidRequest) { q.Joints = [][2]int{{0, 1}} }},
		{"separate.fit", func(q *PathSolidRequest) { q.Separate.Fit = 0.6 }},
		{"separate.fit", func(q *PathSolidRequest) { q.Separate.Fit = -0.1 }},
		{"separate.end", func(q *PathSolidRequest) { q.Separate.End = 1.5 }},
		{"separate.together.0", func(q *PathSolidRequest) { q.Separate.Together = [][]string{{"body/1"}} }},
		{"separate.together.0", func(q *PathSolidRequest) { q.Separate.Together = [][]string{{"body/1", "body/9"}} }},
		{"separate.together.1", func(q *PathSolidRequest) {
			q.Separate.Together = [][]string{{"body/1", "body/2"}, {"body/2", "body/3"}}
		}},
		{"separate", func(q *PathSolidRequest) {
			// One more than the drawing can pose with the disk.
			pl := slices.Clone(q.Sources[0].Polylines)
			for k := len(pl); k <= MaxSeparate; k++ {
				extra := pl[0]
				extra.ID, extra.Points = fmt.Sprintf("body/%d", k+1), nil
				for _, p := range pl[0].Points {
					extra.Points = append(extra.Points, [3]float64{p[0] + 50*float64(k), p[1], p[2]})
				}
				pl = append(pl, extra)
			}
			q.Sources[0].Polylines = pl
		}},
	}
	for _, c := range cases {
		r := q
		sep := *q.Separate
		r.Separate = &sep
		c.change(&r)
		_, err := BuildPathSolid(r, DefaultPathLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", c.field, err)
		}
	}
}

// The joined print is unchanged: without separate, each study's package
// is the one main wrote before separate printing existed, bit for bit, as
// each platform computes it. The history's integration calls math.Exp and
// math.Pow, so amd64 has two results: CPUs with FMA (CI's runners) take
// their fused path, and CPUs without it (Rosetta) the plain one. arm64
// fuses multiply-adds, and WebAssembly, as the browser runs it, has its
// own.
var joinedGolden = map[string][]map[string]string{
	"amd64": {
		{"hierarchical": "d505908761c3a984", "broken-triangle": "3dfe9294d6abbabb", "lagrange-routh": "6fabc1d307bfbc1e"},
		{"hierarchical": "2225d33f193afad2", "broken-triangle": "d6a5af475a99665f", "lagrange-routh": "f1f61aa27ae041be"},
	},
	"arm64": {{"hierarchical": "155d5c2f970142b1", "broken-triangle": "e3b155158fbfb758", "lagrange-routh": "6518f92b5171385c"}},
	"wasm":  {{"hierarchical": "2341743a4e4f26ca", "broken-triangle": "066d0e68f65a4ea4", "lagrange-routh": "312a5f6281b0f07c"}},
}

func TestSeparateLeavesTheJoinedPrint(t *testing.T) {
	sets, ok := joinedGolden[runtime.GOARCH]
	if !ok {
		t.Skipf("no fingerprints recorded for %s", runtime.GOARCH)
	}
	got := map[string]string{}
	for name := range sets[0] {
		s := build(t, separateRequest(t, name, nil))
		got[name] = fmt.Sprintf("%x", sha256.Sum256(s.Package))[:16]
		if s.Separate != nil || s.PiecePackages != nil {
			t.Errorf("%s: separate pieces without asking", name)
		}
	}
	// Every study matches one platform's recorded set, the same one.
	if !slices.ContainsFunc(sets, func(want map[string]string) bool { return maps.Equal(got, want) }) {
		t.Errorf("%s fingerprints %v, recorded %v", runtime.GOARCH, got, sets)
	}
}

// The route's distances, against values worked by hand: capsule to
// capsule, a moving capsule over a seated foot, a moving foot beside a
// seated capsule, and foot to foot.
func TestRouteDistances(t *testing.T) {
	foot := routeCylinder{c: [2]float64{0, 0}, a: 2, z0: 1.4, z1: 3}
	seated := routePiece{seg: [][2]vec3{{{10, 0, 5}, {10, 0, 15}}}, r: 1, feet: []routeCylinder{foot}}
	f := newRouteField([]routePiece{seated}, 4)
	cases := []struct {
		name string
		seg  [][2]vec3
		feet []routeCylinder
		want float64
	}{
		// 10 − 6 between the axes, less both radii.
		{"capsules", [][2]vec3{{{6, -5, 8}, {6, 5, 8}}}, nil, 2},
		// A capsule 4.5 above the foot's top: 1.5 less its radius.
		{"over the foot", [][2]vec3{{{-1, 0, 4.5}, {1, 0, 4.5}}}, nil, 0.5},
		// A foot 3 from the seated capsule's axis, its top below the
		// capsule's end: 3 less the capsule's radius.
		{"foot beside the capsule", nil, []routeCylinder{{c: [2]float64{7, 0}, a: 0, z0: 6, z1: 7}}, 2},
		// Two feet 5 apart between their centers, radii 2 and 1.
		{"feet", nil, []routeCylinder{{c: [2]float64{5, 0}, a: 1, z0: 1.4, z1: 3}}, 2},
	}
	for _, c := range cases {
		if got := f.gap(c.seg, 1, c.feet, 10, -1); math.Abs(got-c.want) > 1e-6 {
			t.Errorf("%s: %g, want %g", c.name, got, c.want)
		}
	}
}

// A straight lift whose 2 mm poses all clear a rod above it, though the
// moving rod passes within 0.45 mm of it between them, is not taken: the
// search poses a route again at 0.25 mm before taking it.
func TestRouteVerifiedFinely(t *testing.T) {
	moving := routePiece{seg: [][2]vec3{{{-5, 0, 10}, {5, 0, 10}}}, r: 0.1, lo: 9.9, hi: 10.1}
	above := routePiece{seg: [][2]vec3{{{-5, 0.65, 11}, {5, 0.65, 11}}}, r: 0.1, lo: 10.9, hi: 11.1}
	f := newRouteField([]routePiece{above}, 4)
	if tr := tryRoute(moving, f, 0, Screw{}, 2, 0.5, 0.5, 3); !tr.Clear {
		t.Fatalf("coarse poses should clear: %+v", tr)
	}
	rs := &routeSearch{need: 0.5, axes: [][2]float64{{0, 0}}, budget: 1e9}
	if st, ok := rs.removal(moving, []routePiece{above}, nil); ok && st.Screw.Hand == 0 {
		t.Fatalf("took the straight lift that grazes: %+v", st)
	}
}
