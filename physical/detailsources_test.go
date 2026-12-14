package physical

import (
	"encoding/json"
	"math"
	"testing"
)

// laceDetailSource is a plaque as the lace workshop offers it: one piece,
// every triangle labeled 0, at the bed's center.
func laceDetailSource(t *testing.T, s *LaceSolid, q LaceSolidRequest) ([]int32, DetailSource) {
	t.Helper()
	settings := json.RawMessage(s.Settings)
	env := q.Profile.Envelope
	return make([]int32, len(s.Solid.T)/3), DetailSource{Title: "Lace", Settings: settings,
		Pieces: []DetailSourcePiece{{Name: "Plaque", Labels: []int32{0}, Print: [3]float64{env[0] / 2, env[1] / 2, 0}}}}
}

// pathDetailSource is a path solid printed separately as the paths
// workshop offers it: each piece its strands' tube components, which
// label their feet too, and the disk the last label.
func pathDetailSource(t *testing.T, s *PathSolid) ([]int32, DetailSource) {
	t.Helper()
	settings, err := json.Marshal(s.Settings)
	if err != nil {
		t.Fatal(err)
	}
	src := DetailSource{Title: "Paths", Settings: settings}
	disk := int32(0)
	for _, l := range s.Parts {
		disk = max(disk, l)
	}
	for _, pr := range s.Separate.Pieces {
		p := DetailSourcePiece{Name: pr.Name, Print: pr.Print}
		if pr.Disk {
			p.Labels = []int32{disk}
		}
		seen := map[int32]bool{}
		for _, i := range pr.Members {
			c := int32(s.Members[i].Component)
			if !seen[c] {
				seen[c] = true
				p.Labels = append(p.Labels, c)
			}
		}
		src.Pieces = append(src.Pieces, p)
	}
	return s.Parts, src
}

// onRegion says whether a point lies on one of the region's planes.
func onRegion(r DetailRegion, v vec3) bool {
	for _, pl := range r.planes() {
		if math.Abs(pl.at(v)) < 1e-6 {
			return true
		}
	}
	return false
}

// kept checks what any detail must be: closed parts whose cut faces lie
// on the region's planes and whose other vertices are the whole piece's
// own, unmoved.
func kept(t *testing.T, whole *Mesh, d *Detail) {
	t.Helper()
	if !d.Validated {
		t.Fatalf("not validated: %+v", d.Checks)
	}
	own := map[vec3]bool{}
	for i := 0; i < len(whole.V); i += 3 {
		own[vec3(whole.V[i:i+3])] = true
	}
	onCut := make([]bool, len(d.Mesh.V)/3)
	for k, c := range d.Cuts {
		for j := range 3 {
			v := d.Mesh.T[3*k+j]
			p := d.Mesh.vertex(v)
			if c {
				if !onRegion(d.Region, p) {
					t.Fatalf("cut face vertex %v lies on no plane of the region", p)
				}
				onCut[v] = true
			}
		}
	}
	for v := range onCut {
		p := d.Mesh.vertex(int32(v))
		if !onCut[v] && !own[p] && !onRegion(d.Region, p) {
			t.Fatalf("vertex %v is neither the whole piece's nor on the region", p)
		}
	}
}

// Plaques of every treatment cut into complementary halves and quarters:
// the parts' volumes add up to the whole's, and the faces cut on a shared
// plane have equal areas from both sides.
func TestDetailOfLacePlaques(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if raceDetector {
		t.Skip("lace plaque builds")
	}
	for i, q := range fingerprintRequests() {
		s, err := BuildLaceSolid(q, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		labels, src := laceDetailSource(t, s, q)
		whole := Check(s.Solid, DefaultLimits).Volume
		R := s.Radius + 5
		ask := func(r DetailRegion) *Detail {
			d, err := CutDetail(s.Solid, labels, DetailRequest{Version: 1, Source: src, Region: r}, DetailLimits)
			if err != nil {
				t.Fatalf("plaque %d %+v: %v", i, r, err)
			}
			kept(t, s.Solid, d)
			return d
		}
		// Cut off the axes, so that the planes meet the lace in general.
		cx, cy := 0.3137, -0.2719
		left := ask(DetailRegion{Center: [2]float64{cx - R, 0}, Size: [2]float64{2 * R, 3 * R}})
		right := ask(DetailRegion{Center: [2]float64{cx + R, 0}, Size: [2]float64{2 * R, 3 * R}})
		if sum := left.Pieces[0].Volume + right.Pieces[0].Volume; math.Abs(sum-whole) > 1e-6*whole {
			t.Fatalf("plaque %d: halves %g, whole %g", i, sum, whole)
		}
		if a, b := left.Pieces[0].CutArea, right.Pieces[0].CutArea; math.Abs(a-b) > 1e-9*a || a == 0 {
			t.Fatalf("plaque %d: cut areas %g and %g", i, a, b)
		}
		sum := 0.
		for _, sx := range []float64{-1, 1} {
			for _, sy := range []float64{-1, 1} {
				sum += ask(DetailRegion{Center: [2]float64{cx + sx*R, cy + sy*R}, Size: [2]float64{2 * R, 2 * R}}).Pieces[0].Volume
			}
		}
		if math.Abs(sum-whole) > 1e-6*whole {
			t.Fatalf("plaque %d: quarters %g, whole %g", i, sum, whole)
		}
		// A turned square at the rim, through the floor and lines.
		rim := ask(DetailRegion{Center: [2]float64{s.Radius - 4, 0.5}, Size: [2]float64{10, 10}, Turn: 20})
		if p := rim.Pieces[0]; p.Lowered != 0 || p.Max[2] > s.Mesh.Max[2] || p.Min[2] != 0 {
			t.Fatalf("plaque %d: rim %+v", i, p)
		}
	}
}

// The Lagrange pieces printed separately: a region about a foot keeps
// the strand's foot and tube and the disk's pocket, each printed apart at
// its own height, in the frame they assemble in.
func TestDetailOfSeparatePieces(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if raceDetector {
		t.Skip("a separate path solid build")
	}
	s := separateSolid(t, "lagrange-routh", defaultSeparate)
	labels, src := pathDetailSource(t, s)
	f := s.Separate.Feet[0]
	_, hi := extent(submeshOf(s.Solid, labels, labels[len(labels)-1]))
	top := hi[2] + 6
	r := DetailRegion{Center: f.Center, Size: [2]float64{2*f.Radius + 6, 2*f.Radius + 6}, Top: &top}
	d, err := CutDetail(s.Solid, labels, DetailRequest{Version: 1, Source: src, Region: r, Keep: []int{f.Piece, len(src.Pieces) - 1}}, DetailLimits)
	if err != nil {
		t.Fatal(err)
	}
	kept(t, s.Solid, d)
	if len(d.Pieces) != 2 || !s.Separate.Pieces[d.Pieces[1].Source].Disk {
		t.Fatalf("pieces %+v", d.Pieces)
	}
	for _, p := range d.Pieces {
		if p.Lowered != 0 || p.Print[2] != src.Pieces[p.Source].Print[2] || p.Floating != 0 {
			t.Fatalf("%s placed %+v", p.Name, p)
		}
	}
	// The strand keeps its tube and its foot.
	if d.Pieces[0].Parts < 2 {
		t.Fatalf("strand %+v", d.Pieces[0])
	}
}

// A bowl prints on its lip, so a region of its crown, bounded below, is
// raised: it is lowered onto the bed by its bottom, its cut face prints
// first, and its layer lines fall by the remainder of a layer off the
// bowl's.
func TestDetailOfABowlCrown(t *testing.T) {
	// One goroutine: the race pass learns nothing from it (race_test.go).
	if raceDetector {
		t.Skip("a lace bowl build")
	}
	q := bowlRequest(Raised, RimMotif, 1.6)
	s, err := BuildLaceSolid(q, BowlLimits)
	if err != nil {
		t.Fatal(err)
	}
	labels, src := laceDetailSource(t, s, q)
	bottom := s.Mesh.Max[2] - 3.13
	r := DetailRegion{Center: [2]float64{6, -3}, Size: [2]float64{18, 14}, Turn: -35, Bottom: &bottom}
	d, err := CutDetail(s.Solid, labels, DetailRequest{Version: 1, Source: src, Region: r}, DetailLimits)
	if err != nil {
		t.Fatal(err)
	}
	kept(t, s.Solid, d)
	p := d.Pieces[0]
	if p.Lowered != bottom || p.Min[2] != bottom || p.Print[2] != -bottom || p.Bodies != 1 {
		t.Fatalf("crown %+v, bottom %v", p, bottom)
	}
	want := math.Mod(bottom, q.Profile.LayerHeight)
	if math.Abs(p.LayerOffset-want) > 1e-9 || want < 1e-6 {
		t.Fatalf("layer offset %g, want %g", p.LayerOffset, want)
	}
	if c := detailCheck(d, "detail-bed"); c.Status != StatusWarn {
		t.Fatalf("bed %+v", c)
	}
	t.Logf("crown: %d of %d triangles kept, %d cut, %.1f ms", d.Stats.Retained, d.Stats.Visited, d.Stats.Cut, d.Stats.Milliseconds)
}
