package physical

import (
	"encoding/json"
	"errors"
	"math"
	"sort"
	"strconv"
	"strings"
	"testing"

	"tangentgarden/oloid"
)

// The oloid's print (#733), checked on what the file holds: each package is
// read back, its objects carried to the body's frame by the file's own
// record, and compared with the two circles' closed-form support function,
// written out here. No expectation reads the builder's intermediate values.

func oloidSolidRequest(strategy string, radius float64) OloidSolidRequest {
	return OloidSolidRequest{
		Version: OloidSettingsVersion, Source: oloid.Source{Version: oloid.Version, Radius: 1},
		Radius: radius, Tolerance: 0.01, Strategy: strategy, Rest: OloidRestMiddle,
		Fit: 0.3, Support: 30, Profile: DefaultProfiles()[0],
	}
}

func buildOloidSolid(t *testing.T, q OloidSolidRequest) *OloidSolid {
	t.Helper()
	s, err := BuildOloidSolid(q)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// bodySupport is the oloid's support function at radius r, from its
// definition: the farther of two circles' reaches along n.
func bodySupport(n vec3, r float64) float64 {
	return r * math.Max(-n[0]/2+math.Hypot(n[0], n[1]), n[0]/2+math.Hypot(n[0], n[2]))
}

func meshSupport(m *Mesh, n vec3) float64 {
	h := math.Inf(-1)
	for i := 0; i < len(m.V); i += 3 {
		h = math.Max(h, vec3{m.V[i], m.V[i+1], m.V[i+2]}.dot(n))
	}
	return h
}

// moved carries a mesh by a 3MF transform: rows of the rotation acting on
// row vectors, then the translation.
func moved(m *Mesh, a [12]float64) *Mesh {
	out := &Mesh{V: make([]float64, len(m.V)), T: m.T}
	for i := 0; i < len(m.V); i += 3 {
		x, y, z := m.V[i], m.V[i+1], m.V[i+2]
		for k := range 3 {
			out.V[i+k] = x*a[k] + y*a[3+k] + z*a[6+k] + a[9+k]
		}
	}
	return out
}

func oneMesh(ms ...*Mesh) *Mesh {
	out := &Mesh{}
	for _, m := range ms {
		out.append(m)
	}
	return out
}

type readOloid struct {
	info     ReadInfo
	assembly OloidAssembly
	// The objects carried to the body's frame, by name.
	placed map[string][]*Mesh
}

// readHalves reopens a halves package and carries each object to the
// body's frame as many times as its record says.
func readHalves(t *testing.T, data []byte) readOloid {
	t.Helper()
	_, info, err := Read3MF(data)
	if err != nil {
		t.Fatal(err)
	}
	out := readOloid{info: info, placed: map[string][]*Mesh{}}
	if err := json.Unmarshal([]byte(info.Assembly), &out.assembly); err != nil {
		t.Fatal(err)
	}
	for _, p := range out.assembly.Parts {
		found := false
		for _, o := range info.Objects {
			if o.Name == p.Object {
				out.placed[p.Role] = append(out.placed[p.Role], moved(o.Mesh, p.ToBody))
				found = true
			}
		}
		if !found {
			t.Fatalf("the assembly names %q, which the file does not hold", p.Object)
		}
	}
	return out
}

// directions spreads n unit directions over the sphere.
func directions(n int) []vec3 {
	out := make([]vec3, n)
	for i := range out {
		z := 1 - (2*float64(i)+1)/float64(n)
		a := float64(i) * math.Pi * (3 - math.Sqrt(5))
		s := math.Sqrt(1 - z*z)
		out[i] = vec3{s * math.Cos(a), s * math.Sin(a), z}
	}
	return out
}

func item(t *testing.T, s *OloidSolid, id string) CheckItem {
	t.Helper()
	for _, c := range s.Checks {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no check %q", id)
	return CheckItem{}
}

func TestOloidHalvesReassembleTheBody(t *testing.T) {
	for _, r := range []float64{12, 15, 30, 50} {
		q := oloidSolidRequest(OloidHalves, r)
		s := buildOloidSolid(t, q)
		if !s.Validated {
			t.Fatalf("r %v: not validated: %+v", r, s.Checks)
		}
		f := readHalves(t, s.Package)
		if f.info.Unit != "millimeter" {
			t.Fatalf("unit %q", f.info.Unit)
		}
		halves, pins := f.placed["half"], f.placed["pin"]
		if len(halves) != 2 || len(pins) != 2 {
			t.Fatalf("r %v: %d halves and %d pins", r, len(halves), len(pins))
		}
		for _, m := range append(append([]*Mesh{}, halves...), pins...) {
			if rep := Check(m, DefaultLimits); !rep.Valid() {
				t.Fatalf("r %v: a part is not a closed solid: %+v", r, rep)
			}
		}
		body := oneMesh(halves...)
		// In every direction the assembled body reaches no farther than the
		// circles' hull, and no more than the tolerance less.
		for _, n := range directions(2000) {
			d := bodySupport(n, r) - meshSupport(body, n)
			if d < -1e-9 || d > q.Tolerance {
				t.Fatalf("r %v: the assembly misses the body by %v along %v", r, d, n)
			}
		}
		// The seam closes: each half's cut face lies in z = 0, one above and
		// one below, and their rims are the same points.
		rim := func(m *Mesh, sign float64) [][2]float64 {
			var out [][2]float64
			for i := 0; i < len(m.V); i += 3 {
				if sign*m.V[i+2] < -1e-12 {
					t.Fatalf("r %v: a half crosses the seam at %v", r, m.V[i+2])
				}
				on := math.Abs(math.Hypot(m.V[i]+r/2, m.V[i+1])-r) < 1e-9 || math.Abs(m.V[i]-1.5*r) < 1e-9
				if math.Abs(m.V[i+2]) < 1e-12 && on {
					out = append(out, [2]float64{m.V[i], m.V[i+1]})
				}
			}
			return out
		}
		a, b := rim(halves[0], 1), rim(halves[1], -1)
		if len(a) != len(b) || len(a) < 50 {
			t.Fatalf("r %v: rims of %d and %d points", r, len(a), len(b))
		}
		for _, p := range a {
			near := math.Inf(1)
			for _, w := range b {
				near = math.Min(near, math.Hypot(p[0]-w[0], p[1]-w[1]))
			}
			if near > 1e-9 {
				t.Fatalf("r %v: the halves' rims miss by %v at %v", r, near, p)
			}
		}
		// The pins sit inside their holes: the material removed holds the
		// pins with the clearance, and nothing overlaps.
		for _, h := range halves {
			if crossing, touching, _, _ := intersections(oneMesh(h, pins[0], pins[1]), DefaultLimits); crossing+touching != 0 {
				t.Fatalf("r %v: a pin meets its half %d times", r, crossing+touching)
			}
		}
		// Each pin reaches into both halves, and stops short of both holes'
		// ends so the halves meet first.
		depth := s.Joint.Depth
		for _, p := range pins {
			rep := shape(p)
			if rep.Max[2] >= depth || rep.Min[2] <= -depth || rep.Max[2] < 0.5*depth || rep.Min[2] > -0.5*depth {
				t.Fatalf("r %v: a pin spans %v to %v in holes %v deep", r, rep.Min[2], rep.Max[2], depth)
			}
		}
	}
}

// The file's two halves are one part, turned: no left and right.
func TestOloidHalvesAreOnePart(t *testing.T) {
	s := buildOloidSolid(t, oloidSolidRequest(OloidHalves, 30))
	f := readHalves(t, s.Package)
	var meshes []*Mesh
	for _, o := range f.info.Objects {
		if strings.HasPrefix(o.Name, "Half") {
			meshes = append(meshes, o.Mesh)
		}
	}
	if len(meshes) != 2 || len(meshes[0].V) != len(meshes[1].V) {
		t.Fatalf("%d halves", len(meshes))
	}
	for i := range meshes[0].V {
		if meshes[0].V[i] != meshes[1].V[i] {
			t.Fatal("the halves differ")
		}
	}
	// Each stands on its flat cut face with every other face leaning up or
	// upright, so it needs no support.
	m := meshes[0]
	for k := 0; k < len(m.T); k += 3 {
		a, b, c := m.vertex(m.T[k]), m.vertex(m.T[k+1]), m.vertex(m.T[k+2])
		if a[2] == 0 && b[2] == 0 && c[2] == 0 {
			continue
		}
		n := b.sub(a).cross(c.sub(a))
		// The holes' roofs alone face down above the bed.
		roof := a[2] == s.Joint.Depth && b[2] == a[2] && c[2] == a[2]
		if n[2] < -1e-9*n.norm() && !roof {
			t.Fatalf("a face above the bed faces down: %v", n)
		}
	}
}

// Posed by the roll, the file's body rests on the floor and has the
// analytic body's height, breadth and length at every phase, the seams
// and either side of them included.
func TestOloidPrintRollsAsTheBody(t *testing.T) {
	for _, strategy := range []string{OloidHalves, OloidWhole} {
		q := oloidSolidRequest(strategy, 30)
		s := buildOloidSolid(t, q)
		var body *Mesh
		if strategy == OloidHalves {
			body = oneMesh(readHalves(t, s.Package).placed["half"]...)
		} else {
			m, info, err := Read3MF(s.Package)
			if err != nil {
				t.Fatal(err)
			}
			var rec OloidRecord
			if err := json.Unmarshal([]byte(info.Source), &rec); err != nil {
				t.Fatal(err)
			}
			body = moved(m, rec.ToBody)
		}
		roll := oloid.NewRoll(oloid.DefaultPanels)
		for i := range 101 {
			phi := 4 * float64(i) / 100
			p := roll.FrameAt(phi).Pose
			for axis := range 3 {
				for _, side := range []float64{-1, 1} {
					// The world axis in the body's frame: Rᵀe.
					n := vec3{side * p.R[3*axis], side * p.R[3*axis+1], side * p.R[3*axis+2]}
					d := bodySupport(n, q.Radius) - meshSupport(body, n)
					if d < -1e-9 || d > q.Tolerance {
						t.Fatalf("%s φ %v axis %d: off by %v", strategy, phi, axis, d)
					}
					if axis == 2 && side < 0 {
						// The floor: T_z − h(−Rᵀz) = 0.
						if low := q.Radius*p.T[2] - meshSupport(body, n); low < -1e-9 || low > q.Tolerance {
							t.Fatalf("%s φ %v: lowest point at %v", strategy, phi, low)
						}
					}
				}
			}
		}
		if s.Roll.Phases < 33 || s.Roll.Height > q.Tolerance || s.Roll.Extent > q.Tolerance || s.Roll.Height <= 0 {
			t.Fatalf("%s: reported roll %+v", strategy, s.Roll)
		}
	}
}

func TestOloidWholeRestsOnOneLine(t *testing.T) {
	for _, c := range []struct {
		rest   string
		height float64
	}{{OloidRestSeam, 2}, {OloidRestMiddle, math.Sqrt2}} {
		q := oloidSolidRequest(OloidWhole, 30)
		q.Rest = c.rest
		s := buildOloidSolid(t, q)
		m, _, err := Read3MF(s.Package)
		if err != nil {
			t.Fatal(err)
		}
		rep := Check(m, DefaultLimits)
		if !rep.Valid() || rep.Min[2] != 0 {
			t.Fatalf("%s: %+v", c.rest, rep)
		}
		var low []vec3
		for i := 0; i < len(m.V); i += 3 {
			if m.V[i+2] < 1e-9 {
				low = append(low, vec3{m.V[i], m.V[i+1], m.V[i+2]})
			}
		}
		if len(low) != 2 || math.Abs(low[0].sub(low[1]).norm()-math.Sqrt(3)*q.Radius) > 1e-9 {
			t.Fatalf("%s: on the bed: %v", c.rest, low)
		}
		if math.Abs(rep.Max[2]-c.height*q.Radius) > 0.02 {
			t.Fatalf("%s: %v mm tall, want %v", c.rest, rep.Max[2], c.height*q.Radius)
		}
	}
}

// The marks on the rolling track. A contact line keeps one supporting
// plane, so supported surface is whole lines. Each mark is checked against
// the body's normals, posed here.
func TestOloidSupportMarksAreTheLinesFacingDown(t *testing.T) {
	for _, rest := range []string{OloidRestSeam, OloidRestMiddle} {
		for _, angle := range []float64{30, 50} {
			q := oloidSolidRequest(OloidWhole, 30)
			q.Rest, q.Support = rest, angle
			s := buildOloidSolid(t, q)
			at := map[string]float64{OloidRestSeam: 0, OloidRestMiddle: 0.5}[rest]
			down := oloid.RulingAt(at).Normal
			inside := func(phi float64) bool {
				for _, m := range s.Track.Marks {
					if m.Kind == OloidMarkSupport && phi >= m.From && phi <= m.To {
						return true
					}
				}
				return false
			}
			edge := 1e-6
			count := 0
			for i := range 4000 {
				phi := 4 * (float64(i) + 0.5) / 4000
				n := oloid.RulingAt(phi).Normal
				lean := math.Acos(math.Min(1, n[0]*down[0]+n[1]*down[1]+n[2]*down[2])) * 180 / math.Pi
				if math.Abs(lean-angle) < edge {
					continue
				}
				if inside(phi) != (lean < angle) {
					t.Fatalf("%s %v°: φ %v leans %v°, marked %v", rest, angle, phi, lean, inside(phi))
				}
				if lean < angle {
					count++
				}
			}
			// The share is an area share: within a sheet the lines are not
			// evenly spread in φ, but a share of none or all would show.
			if s.Track.Supported <= 0 || s.Track.Supported >= 1 || count == 0 {
				t.Fatalf("%s %v°: share %v, %d lines", rest, angle, s.Track.Supported, count)
			}
			// The mesh's own faces agree, by area.
			m, info, err := Read3MF(s.Package)
			if err != nil || info.Parts != 1 {
				t.Fatal(err)
			}
			var under, total float64
			for k := 0; k < len(m.T); k += 3 {
				a, b, c := m.vertex(m.T[k]), m.vertex(m.T[k+1]), m.vertex(m.T[k+2])
				n := b.sub(a).cross(c.sub(a))
				total += n.norm()
				if -n[2]/n.norm() > math.Cos(angle*math.Pi/180) {
					under += n.norm()
				}
			}
			if math.Abs(under/total-s.Track.Supported) > 0.01 {
				t.Fatalf("%s %v°: faces hold %v, reported %v", rest, angle, under/total, s.Track.Supported)
			}
			rests := 0
			for _, m := range s.Track.Marks {
				if m.Kind == OloidMarkRest && m.From == at && m.To == at {
					rests++
				}
			}
			if rests != 1 {
				t.Fatalf("%s: %d resting lines at φ %v", rest, rests, at)
			}
		}
	}
}

// The halves' seam lies in the plane of C1: the contact lines wholly in it
// are φ = 0 and φ = 2, and no other.
func TestOloidSeamMarksAreTheLinesInTheCut(t *testing.T) {
	s := buildOloidSolid(t, oloidSolidRequest(OloidHalves, 30))
	var got []float64
	for _, m := range s.Track.Marks {
		if m.Kind == OloidMarkSeam {
			if m.From != m.To {
				t.Fatalf("a seam line of some width: %+v", m)
			}
			got = append(got, m.From)
		}
		if m.Kind == OloidMarkSupport || m.Kind == OloidMarkRest {
			t.Fatalf("halves marked %+v", m)
		}
	}
	var want []float64
	for i := range 400 {
		phi := float64(i) / 100
		if r := oloid.RulingAt(phi); math.Abs(r.P1[2])+math.Abs(r.P2[2]) < 1e-12 {
			want = append(want, phi)
		}
	}
	if len(got) != len(want) || len(want) != 2 || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("seam at %v, lines in the cut at %v", got, want)
	}
}

// The step the pins' play allows: a brute search over the second half's
// motions, each pin free within the fit, never passes the reported step,
// and comes close to it.
func TestOloidSeamStepBoundsEveryShift(t *testing.T) {
	q := oloidSolidRequest(OloidHalves, 30)
	s := buildOloidSolid(t, q)
	r := q.Radius
	x1, x2 := s.Joint.Holes[0], s.Joint.Holes[1]
	worst := 0.0
	const steps = 120
	for i := range steps {
		u := 2 * math.Pi * float64(i) / steps
		dx, a := q.Fit*math.Cos(u), q.Fit*math.Sin(u)
		for _, b := range []float64{-math.Sqrt(math.Max(0, q.Fit*q.Fit-dx*dx)), 0, math.Sqrt(math.Max(0, q.Fit*q.Fit-dx*dx))} {
			turn := (b - a) / (x2 - x1)
			// Along the contact lines E1± to M2, whose normals in the cut are
			// (1/2, ±√3/2).
			for _, side := range []float64{-1, 1} {
				for k := range 21 {
					l := float64(k) / 20
					x, y := 1.5*r*l, side*math.Sqrt(3)/2*r*(1-l)
					step := math.Abs((dx-turn*y)*0.5 + (a+turn*(x-x1))*side*math.Sqrt(3)/2)
					worst = math.Max(worst, step)
				}
			}
		}
	}
	if worst > s.Joint.Step+1e-9 || worst < 0.98*s.Joint.Step {
		t.Fatalf("searched step %v, reported %v", worst, s.Joint.Step)
	}
	q.Fit = 0
	if s := buildOloidSolid(t, q); s.Joint.Step != 0 {
		t.Fatalf("no play, yet a step of %v", s.Joint.Step)
	}
}

// Pins scale with the size, so every size from 8 mm keeps the printer's
// wall beside its holes, where the research's fixed pins left 0.21 mm at
// 15 mm. The wall is measured here from the file's faces.
func TestOloidPinsFitTheSize(t *testing.T) {
	for _, r := range []float64{8, 15, 30, 80} {
		s := buildOloidSolid(t, oloidSolidRequest(OloidHalves, r))
		if c := item(t, s, "pin-wall"); c.Status != StatusPass {
			t.Fatalf("r %v: %+v", r, c)
		}
		var half *Mesh
		for _, o := range mustRead(t, s.Package).Objects {
			if strings.HasPrefix(o.Name, "Half") {
				half = o.Mesh
			}
		}
		depth, rh := s.Joint.Depth, s.Joint.Hole/2
		wall := math.Inf(1)
		inHole := func(p vec3) bool {
			for _, x := range s.Joint.Holes {
				if math.Hypot(p[0]-x, p[1]) < rh*1.01 && p[2] <= depth+1e-9 {
					return true
				}
			}
			return false
		}
		for k := 0; k < len(half.T); k += 3 {
			a, b, c := half.vertex(half.T[k]), half.vertex(half.T[k+1]), half.vertex(half.T[k+2])
			if a[2] == 0 && b[2] == 0 && c[2] == 0 || inHole(a) && inHole(b) && inHole(c) {
				continue
			}
			n := b.sub(a).cross(c.sub(a))
			for i := 0; i < len(half.V); i += 3 {
				p := vec3{half.V[i], half.V[i+1], half.V[i+2]}
				if inHole(p) {
					wall = math.Min(wall, a.sub(p).dot(n)/n.norm())
				}
			}
		}
		if math.Abs(wall-s.Joint.Wall) > 1e-6 || wall < 2 {
			t.Fatalf("r %v: wall %v, reported %v", r, wall, s.Joint.Wall)
		}
	}
	// Fitted pins stop at 4 mm, so no hole's roof needs a support inside it.
	for r, want := range map[float64]float64{15: 2, 30: 4, 80: 4} {
		s := buildOloidSolid(t, oloidSolidRequest(OloidHalves, r))
		if s.Joint.Pin != want || item(t, s, "supports").Status != StatusPass {
			t.Fatalf("r %v: %v mm pins, %+v", r, s.Joint.Pin, item(t, s, "supports"))
		}
	}
	wide := oloidSolidRequest(OloidHalves, 50)
	wide.Pins = &OloidPins{Diameter: 4.5, Depth: 6}
	if s := buildOloidSolid(t, wide); item(t, s, "supports").Status != StatusWarn || !s.Validated {
		t.Fatalf("4.8 mm holes: %+v", item(t, s, "supports"))
	}
	// Set by hand, the pins are what the maker asked for, and a thin wall
	// fails its check rather than being changed.
	q := oloidSolidRequest(OloidHalves, 15)
	q.Pins = &OloidPins{Diameter: 9, Depth: 9}
	s := buildOloidSolid(t, q)
	if s.Joint.Pin != 9 || s.Joint.Depth != 9 || s.Validated || item(t, s, "pin-wall").Status != StatusFail {
		t.Fatalf("9 × 9 mm at 15 mm: %+v", s.Joint)
	}
}

func mustRead(t *testing.T, data []byte) ReadInfo {
	t.Helper()
	_, info, err := Read3MF(data)
	if err != nil {
		t.Fatal(err)
	}
	return info
}

// Two halves past the bed go in the file once, to print twice; the record
// still builds the whole body from it.
func TestOloidHalvesPastTheBedPrintOneTwice(t *testing.T) {
	for _, c := range []struct {
		r      float64
		halves int
		fits   bool
	}{{60, 2, true}, {64, 1, true}, {85, 1, true}, {90, 1, false}} {
		s := buildOloidSolid(t, oloidSolidRequest(OloidHalves, c.r))
		info := mustRead(t, s.Package)
		n := 0
		lo, hi := vec3{math.Inf(1), math.Inf(1), 0}, vec3{math.Inf(-1), math.Inf(-1), 0}
		for _, it := range info.Items {
			for _, o := range info.Objects {
				if o.ID != it.Object {
					continue
				}
				if strings.HasPrefix(o.Name, "Half") {
					n++
				}
				var a [12]float64
				for k, f := range strings.Fields(it.Transform) {
					a[k], _ = strconv.ParseFloat(f, 64)
				}
				rep := shape(moved(o.Mesh, a))
				for k := range 2 {
					lo[k], hi[k] = math.Min(lo[k], rep.Min[k]), math.Max(hi[k], rep.Max[k])
				}
			}
		}
		if n != c.halves || s.Joint.Copies != 3-c.halves {
			t.Fatalf("r %v: %d halves in the file, %d copies", c.r, n, s.Joint.Copies)
		}
		onBed := lo[0] >= 0 && lo[1] >= 0 && hi[0] <= 256 && hi[1] <= 256
		if onBed != c.fits || (item(t, s, "envelope").Status == StatusPass) != c.fits || s.Validated != c.fits {
			t.Fatalf("r %v: spans %v to %v, envelope %v", c.r, lo, hi, item(t, s, "envelope").Status)
		}
		f := readHalves(t, s.Package)
		if len(f.placed["half"]) != 2 || len(f.placed["pin"]) != 2 {
			t.Fatalf("r %v: the record places %d halves", c.r, len(f.placed["half"]))
		}
		body := oneMesh(f.placed["half"]...)
		for _, d := range directions(200) {
			if e := bodySupport(d, c.r) - meshSupport(body, d); e < -1e-9 || e > 0.01 {
				t.Fatalf("r %v: off by %v", c.r, e)
			}
		}
	}
	// Nothing laid on the bed overlaps.
	s := buildOloidSolid(t, oloidSolidRequest(OloidHalves, 30))
	var all []*Mesh
	info := mustRead(t, s.Package)
	for _, it := range info.Items {
		for _, o := range info.Objects {
			if o.ID == it.Object {
				var a [12]float64
				for k, f := range strings.Fields(it.Transform) {
					a[k], _ = strconv.ParseFloat(f, 64)
				}
				all = append(all, moved(o.Mesh, a))
			}
		}
	}
	if crossing, touching, _, _ := intersections(oneMesh(all...), DefaultLimits); crossing+touching != 0 {
		t.Fatalf("%d crossings and %d contacts on the bed", crossing, touching)
	}
}

// Coarse facets are named where they are: the lines whose own supporting
// plane misses the mesh by more than a quarter layer.
func TestOloidFacetMarksFollowTheTolerance(t *testing.T) {
	q := oloidSolidRequest(OloidHalves, 30)
	facets := func(s *OloidSolid) (out []OloidMark) {
		for _, m := range s.Track.Marks {
			if m.Kind == OloidMarkFacets {
				out = append(out, m)
			}
		}
		return
	}
	s := buildOloidSolid(t, q)
	if len(facets(s)) != 0 || item(t, s, "facets").Status != StatusPass {
		t.Fatalf("0.01 mm marked %v", facets(s))
	}
	q.Tolerance = 0.4
	s = buildOloidSolid(t, q)
	marks := facets(s)
	if len(marks) == 0 || item(t, s, "facets").Status != StatusWarn || !s.Validated {
		t.Fatalf("0.4 mm marked %v, %+v", marks, item(t, s, "facets"))
	}
	body := oneMesh(readHalves(t, s.Package).placed["half"]...)
	for i := range 2000 {
		phi := 4 * (float64(i) + 0.5) / 2000
		n := vec3(oloid.RulingAt(phi).Normal)
		gap := bodySupport(n, q.Radius) - meshSupport(body, n)
		in := false
		for _, m := range marks {
			in = in || phi >= m.From && phi <= m.To
		}
		if math.Abs(gap-0.05) > 2e-3 && in != (gap > 0.05) {
			t.Fatalf("φ %v: gap %v, marked %v", phi, gap, in)
		}
	}
}

// The facets stand farther inside the body along the circles' edges than
// beneath its contact lines, so a surface past a quarter layer can mark no
// line. The report then says where the facets do pass it, rather than that
// they stay within it.
func TestOloidFacetNoteCoversTheEdges(t *testing.T) {
	for _, strategy := range []string{OloidHalves, OloidWhole} {
		for _, tol := range []float64{0.01, 0.1, 0.4} {
			q := oloidSolidRequest(strategy, 30)
			q.Tolerance = tol
			s := buildOloidSolid(t, q)
			body := s.Together
			gap, lines := 0.0, 0.0
			for _, n := range directions(20000) {
				gap = math.Max(gap, bodySupport(n, q.Radius)-meshSupport(body, n))
			}
			for i := range 2000 {
				n := vec3(oloid.RulingAt(4 * float64(i) / 2000).Normal)
				lines = math.Max(lines, bodySupport(n, q.Radius)-meshSupport(body, n))
			}
			limit := q.Profile.LayerHeight / 4
			c := item(t, s, "facets")
			if (c.Status == StatusPass) != (gap <= limit) || !s.Validated {
				t.Fatalf("%s at %v mm: facets %v mm inside, limit %v: %+v", strategy, tol, gap, limit, c)
			}
			if edges := strings.Contains(c.Detail, "edges"); edges != (gap > limit && lines <= limit) {
				t.Fatalf("%s at %v mm: facets %v mm inside, %v beneath the lines: %s", strategy, tol, gap, lines, c.Detail)
			}
		}
	}
}

// The gap falls with the tolerance, and the volume with it toward the
// literature's 3.0524184684 r³.
func TestOloidSolidConvergesWithItsTolerance(t *testing.T) {
	q := oloidSolidRequest(OloidWhole, 30)
	var prev float64
	for i, tol := range []float64{0.4, 0.1, 0.025} {
		q.Tolerance = tol
		m, _, err := Read3MF(buildOloidSolid(t, q).Package)
		if err != nil {
			t.Fatal(err)
		}
		e := 3.0524184684*27000 - Check(m, DefaultLimits).Volume
		if e <= 0 || e > 4*math.Pi*900*tol {
			t.Fatalf("tolerance %v: volume error %v", tol, e)
		}
		if i > 0 && e > prev/2.5 {
			t.Fatalf("tolerance %v: error %v, was %v", tol, e, prev)
		}
		prev = e
	}
}

// The print depends on its request alone: equal requests give equal bytes,
// and the study's own radius only labels the source.
func TestOloidPackageIsItsRequest(t *testing.T) {
	for _, strategy := range []string{OloidHalves, OloidWhole} {
		q := oloidSolidRequest(strategy, 30)
		a, b := buildOloidSolid(t, q), buildOloidSolid(t, q)
		if string(a.Package) != string(b.Package) {
			t.Fatalf("%s: two builds differ", strategy)
		}
		q.Source.Radius = 2.5
		c := buildOloidSolid(t, q)
		info := mustRead(t, c.Package)
		var settings OloidSolidRequest
		if err := json.Unmarshal([]byte(info.Settings), &settings); err != nil || settings.Source.Radius != 2.5 || settings.Radius != 30 {
			t.Fatalf("%s: settings %+v, %v", strategy, settings, err)
		}
		if len(c.Solid.V) != len(a.Solid.V) {
			t.Fatal("the study's radius changed the mesh")
		}
		for i := range c.Solid.V {
			if c.Solid.V[i] != a.Solid.V[i] {
				t.Fatal("the study's radius changed the print's size")
			}
		}
	}
}

// A size whose fitted holes are no deeper than the room left at a pin's ends
// has no pins to locate its halves: it is refused by its size. The least size
// above it has pins that are solids.
func TestOloidHalvesTooSmallForPinsAreRefused(t *testing.T) {
	fine := func(r float64) OloidSolidRequest {
		q := oloidSolidRequest(OloidHalves, r)
		q.Profile.Strut, q.Profile.XYDetail, q.Profile.Wall, q.Fit = 0.05, 0.05, 0.05, 0.05
		return q
	}
	for _, r := range []float64{0.5, 1, 1.5} {
		_, err := BuildOloidSolid(fine(r))
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "radius" {
			t.Errorf("r %v: got %v", r, err)
		}
	}
	if s := buildOloidSolid(t, fine(2)); !s.Validated || s.Joint.Length <= 0 {
		t.Fatalf("r 2: %+v, %+v", s.Joint, s.Checks)
	}
}

// The tolerance a refusal asks for is one that is accepted.
func TestOloidToleranceRefusalNamesAnAdmittedValue(t *testing.T) {
	for _, r := range []float64{101, 150, 667, 1234, 1999.9, maxOloidRadius} {
		q := oloidSolidRequest(OloidWhole, r)
		q.Tolerance = minOloidTolerance
		err := q.validate()
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "tolerance" {
			t.Fatalf("r %v: got %v", r, err)
		}
		text := strings.Fields(strings.SplitAfter(fe.Message, "at least ")[1])[0]
		v, err := strconv.ParseFloat(text, 64)
		if err != nil || strings.ContainsAny(text, "eE") || v > 1.02*minOloidShare*r {
			t.Fatalf("r %v: asks for %q", r, text)
		}
		q.Tolerance = v
		if err := q.validate(); err != nil {
			t.Errorf("r %v: %v mm was asked for, then refused: %v", r, v, err)
		}
	}
}

func TestOloidSolidRefusals(t *testing.T) {
	for _, c := range []struct {
		field string
		edit  func(*OloidSolidRequest)
	}{
		{"source.version", func(q *OloidSolidRequest) { q.Source.Version = 2 }},
		{"source.radius", func(q *OloidSolidRequest) { q.Source.Radius = 0 }},
		{"radius", func(q *OloidSolidRequest) { q.Radius = 0 }},
		{"radius", func(q *OloidSolidRequest) { q.Radius = maxOloidRadius * 1.01 }},
		{"radius", func(q *OloidSolidRequest) { q.Radius = math.NaN() }},
		{"radius", func(q *OloidSolidRequest) { q.Radius = 2 }},
		{"tolerance", func(q *OloidSolidRequest) { q.Tolerance = minOloidTolerance / 1.01 }},
		{"tolerance", func(q *OloidSolidRequest) { q.Tolerance = maxOloidTolerance * 1.01 }},
		{"strategy", func(q *OloidSolidRequest) { q.Strategy = "thirds" }},
		{"rest", func(q *OloidSolidRequest) { q.Strategy, q.Rest = OloidWhole, "" }},
		{"support", func(q *OloidSolidRequest) { q.Strategy, q.Support = OloidWhole, 91 }},
		{"support", func(q *OloidSolidRequest) { q.Strategy, q.Support = OloidWhole, -1 }},
		{"fit", func(q *OloidSolidRequest) { q.Fit = -0.1 }},
		{"pins.diameter", func(q *OloidSolidRequest) { q.Pins = &OloidPins{0, 5} }},
		{"pins.depth", func(q *OloidSolidRequest) { q.Pins = &OloidPins{4, oloidEndGap} }},
		{"pins.depth", func(q *OloidSolidRequest) { q.Pins = &OloidPins{4, 29} }},
		{"pins.diameter", func(q *OloidSolidRequest) { q.Pins = &OloidPins{40, 2} }},
		{"profile.wall", func(q *OloidSolidRequest) { q.Profile.Wall = 0 }},
	} {
		q := oloidSolidRequest(OloidHalves, 30)
		c.edit(&q)
		_, err := BuildOloidSolid(q)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: got %v", c.field, err)
		}
	}
	if _, err := ParseOloidSolidRequest([]byte(`{"version":1,"phi":2}`)); err == nil {
		t.Error("a display phase was read into the request")
	}
	if _, err := ParseOloidSolidRequest([]byte(`{"version":2}`)); err == nil {
		t.Error("a future version was read")
	}
}

// A bed longer one way takes the parts turned a quarter turn, and the
// file's record still builds the body.
func TestOloidTurnsToFitTheBed(t *testing.T) {
	for _, c := range []struct {
		strategy, rest string
		r              float64
	}{{OloidHalves, "", 55}, {OloidWhole, OloidRestMiddle, 75}, {OloidWhole, OloidRestSeam, 75}} {
		// Resting mid-sheet, half a turn about the vertical is one of the
		// body's own symmetries; resting on a seam it is not, so a piece
		// turned back the wrong way shows there.
		q := oloidSolidRequest(c.strategy, c.r)
		q.Rest = c.rest
		q.Profile = DefaultProfiles()[1]
		if c.strategy == OloidWhole {
			q.Profile.Envelope = [3]float64{250, 210, 210}
		}
		straight := q
		straight.Profile.Envelope = [3]float64{2000, 2000, 2000}
		s, free := buildOloidSolid(t, q), buildOloidSolid(t, straight)
		if s.Dimensions[0] != free.Dimensions[1] || s.Dimensions[1] != free.Dimensions[0] || s.Dimensions[0] == s.Dimensions[1] {
			// Force a bed that only the turned piece fits.
			q.Profile.Envelope = [3]float64{free.Dimensions[1] + 1, free.Dimensions[0] + 1, 210}
			s = buildOloidSolid(t, q)
			if s.Dimensions[0] != free.Dimensions[1] || s.Dimensions[0] == s.Dimensions[1] {
				t.Fatalf("%s: %v against %v", c.strategy, s.Dimensions, free.Dimensions)
			}
		}
		if item(t, s, "envelope").Status != StatusPass {
			t.Fatalf("%s: %+v", c.strategy, item(t, s, "envelope"))
		}
		var body *Mesh
		if c.strategy == OloidHalves {
			f := readHalves(t, s.Package)
			body = oneMesh(f.placed["half"]...)
			for _, h := range f.placed["half"] {
				if crossing, _, _, _ := intersections(oneMesh(h, f.placed["pin"][0], f.placed["pin"][1]), DefaultLimits); crossing != 0 {
					t.Fatalf("a pin crosses its half %d times", crossing)
				}
			}
		} else {
			m, info, err := Read3MF(s.Package)
			if err != nil {
				t.Fatal(err)
			}
			var rec OloidRecord
			if err := json.Unmarshal([]byte(info.Source), &rec); err != nil {
				t.Fatal(err)
			}
			body = moved(m, rec.ToBody)
		}
		for _, d := range directions(500) {
			if e := bodySupport(d, c.r) - meshSupport(body, d); e < -1e-9 || e > 0.01 {
				t.Fatalf("%s: off by %v along %v", c.strategy, e, d)
			}
		}
	}
}

// The first layer's strip, against the body's own section at the middle of
// that layer, where a slicer cuts it: the posed contact lines' points at that
// height. Bambu Studio's first layer agrees (docs/mathematics.md).
func TestOloidBedStripIsTheFirstLayersSection(t *testing.T) {
	for _, rest := range []string{OloidRestSeam, OloidRestMiddle} {
		q := oloidSolidRequest(OloidWhole, 30)
		q.Rest, q.Tolerance = rest, 0.001
		s := buildOloidSolid(t, q)
		at := map[string]float64{OloidRestSeam: 0, OloidRestMiddle: 0.5}[rest]
		pose := oloid.NewRoll(oloid.DefaultPanels).PoseAt(at)
		h := q.Profile.FirstLayer / 2 / q.Radius
		var ring [][2]float64
		const n = 40000
		for i := range n {
			rl := oloid.RulingAt(4 * float64(i) / n)
			a, b := pose.Apply(rl.P1), pose.Apply(rl.P2)
			if (a[2] > h) == (b[2] > h) {
				continue
			}
			w := (h - a[2]) / (b[2] - a[2])
			ring = append(ring, [2]float64{a[0] + w*(b[0]-a[0]), a[1] + w*(b[1]-a[1])})
		}
		// The section is convex: its area from its points in order about
		// their middle.
		var cx, cy float64
		for _, p := range ring {
			cx, cy = cx+p[0]/float64(len(ring)), cy+p[1]/float64(len(ring))
		}
		sort.Slice(ring, func(i, j int) bool {
			return math.Atan2(ring[i][1]-cy, ring[i][0]-cx) < math.Atan2(ring[j][1]-cy, ring[j][0]-cx)
		})
		area := 0.0
		for i, p := range ring {
			w := ring[(i+1)%len(ring)]
			area += (p[0]*w[1] - p[1]*w[0]) / 2
		}
		area *= q.Radius * q.Radius
		if len(ring) < 100 || math.Abs(s.Track.StripArea/area-1) > 0.02 {
			t.Fatalf("%s: section %v mm², reported %v", rest, area, s.Track.StripArea)
		}
	}
}

// Past about 10,500 samples a quarter the facets at the corners are too thin
// to have a normal, the measured gap stops falling, and refining for it
// would never end. A tolerance that fine for its size is refused by its
// field, before anything is built; the finest admitted at the largest size
// is reached with sound facets; and the refinement itself gives up rather
// than growing without end.
func TestOloidRefinementEnds(t *testing.T) {
	for _, r := range []float64{150, 667, maxOloidRadius} {
		q := oloidSolidRequest(OloidWhole, r)
		q.Tolerance = minOloidTolerance
		_, err := BuildOloidSolid(q)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "tolerance" {
			t.Fatalf("r %v at %v mm: %v", r, q.Tolerance, err)
		}
	}
	finest := maxOloidRadius * minOloidShare
	arcs, body, gap, err := oloidBody(maxOloidRadius, finest)
	if err != nil || gap > finest || gap < finest/2 || 3*arcs.n > 2*maxOloidSamples {
		t.Fatalf("%v mm at %v: gap %v with %d samples, %v", finest, maxOloidRadius, gap, arcs.n, err)
	}
	if rep := shape(body); !rep.Closed || !rep.Oriented || rep.Degenerate != 0 {
		t.Fatalf("the finest body: %+v", rep)
	}
	if _, _, _, err := oloidBody(667, 1e-6); !errors.Is(err, ErrLimit) {
		t.Fatalf("an unreachable tolerance gave %v", err)
	}
}
