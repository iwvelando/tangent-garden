package physical

import (
	"bytes"
	"errors"
	"math"
	"math/cmplx"
	"testing"

	"tangentgarden/engine"
)

// A plain shell wraps to a hemispherical shell: closed and outward, its
// lip flat on z = 0, every sampled point of every triangle within the
// chord budget of its sphere, and its volume converging on
// 2π(Ro³ − Ri³)/3 as the budget shrinks.
func TestWrapPlainShell(t *testing.T) {
	const Ri, T = 55.0, 2.0
	s := Sphere{R: Ri + T}
	wrap := func(chord float64) Wrap {
		w, err := NewWrap(Ri, T, T, T, 0, chord)
		if err != nil || w.Sphere != s {
			t.Fatalf("%+v %v", w.Sphere, err)
		}
		return w
	}
	exact := 2 * math.Pi * (math.Pow(Ri+T, 3) - math.Pow(Ri, 3)) / 3
	var errs []float64
	for _, chord := range []float64{0.04, 0.01} {
		// No plan: one plain disk, triangulated from its edge alone, in
		// fan slivers across the crown before refinement.
		m, st, err := SolidifyBowl(&Contours{}, Base{Radius: 2 * s.R, Segments: 720}, Levels{Plan: T + 1, Rest: T},
			wrap(chord), DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		r := Check(m, DefaultLimits)
		if !r.Valid() || r.Components != 1 {
			t.Fatalf("chord %g: %+v", chord, r)
		}
		if math.Abs(r.Min[2]) > 1e-12 {
			t.Errorf("lowest point at z = %g, not on the bed", r.Min[2])
		}
		if st.Chord > chord {
			t.Errorf("measured chord error %g over the budget %g", st.Chord, chord)
		}
		// Independent of the refinement's own measure: points across
		// every triangle against the sphere they belong to.
		worst := 0.0
		for i := 0; i < len(m.T); i += 3 {
			a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
			ra, rb, rc := a.norm(), b.norm(), c.norm()
			if math.Abs(ra-rb) > 1e-9 || math.Abs(ra-rc) > 1e-9 || a[2] < 1e-9 && b[2] < 1e-9 && c[2] < 1e-9 {
				continue // the lip, or a triangle joining the surfaces
			}
			for _, w := range [][3]float64{{1, 1, 1}, {4, 1, 1}, {1, 4, 1}, {1, 1, 4}, {2, 2, 1}, {1, 2, 2}, {2, 1, 2}} {
				sum := w[0] + w[1] + w[2]
				var p vec3
				for k := range 3 {
					p[k] = (w[0]*a[k] + w[1]*b[k] + w[2]*c[k]) / sum
				}
				worst = math.Max(worst, ra-p.norm())
			}
		}
		if worst > chord {
			t.Errorf("chord %g: a sampled point lies %g inside its sphere", chord, worst)
		}
		e := math.Abs(r.Volume-exact) / exact
		errs = append(errs, e)
		t.Logf("chord %g: %d triangles, %d wrap rounds, measured %g, sampled %g, volume error %.3g", chord, len(m.T)/3, st.Rounds, st.Chord, worst, e)
	}
	if errs[1] > errs[0]/2 || errs[1] > 1e-3 {
		t.Errorf("volume errors %v do not converge", errs)
	}
}

// The wrap's landmarks: the planar center at the pole, a planar point at
// 45° on the sphere, the flare only on the band's outside.
func TestWrapLandmarks(t *testing.T) {
	w, err := NewWrap(48, 1, 2, 1, 0, 0.01)
	if err != nil {
		t.Fatal(err)
	}
	s := w.Sphere
	if s.R != 49 {
		t.Fatalf("measured on %g", s.R)
	}
	if p := w.point(0, 0, 2); p != (vec3{0, 0, 50}) {
		t.Errorf("center top at %v", p)
	}
	r := 2 * s.R * math.Tan(math.Pi/8)
	p := w.point(r, 0, 0)
	if math.Abs(p[0]-48*math.Sin(math.Pi/4)) > 1e-12 || math.Abs(p[2]-48*math.Cos(math.Pi/4)) > 1e-12 {
		t.Errorf("45° inner point at %v", p)
	}
	if p := w.point(0, -2*s.R, 0); p[2] != 0 || math.Abs(p[1]+48) > 1e-12 {
		t.Errorf("lip point at %v", p)
	}
	w.Flare, w.BandTop, w.Top = 1.5, s.Radial(1.6*s.R), 2
	if p := w.point(0, 2*s.R, 2); math.Abs(p.norm()-51.5) > 1e-12 || p[2] != 0 {
		t.Errorf("flared lip top at %v (|p| %g)", p, p.norm())
	}
	if p := w.point(0, 2*s.R, 0); math.Abs(p.norm()-48) > 1e-12 {
		t.Errorf("the flare moved the cavity: %v", p)
	}
	if p := w.point(1.5*s.R, 0, 2); math.Abs(p.norm()-50) > 1e-12 {
		t.Errorf("flare above the band: |p| = %g", p.norm())
	}
	// The lip's flare ramps evenly: halfway down the band, half of it.
	edge := s.R * math.Pi / 2
	mid := s.Planar((w.BandTop + edge) / 2)
	if p := w.point(mid, 0, 2); math.Abs(p.norm()-(50+0.75)) > 1e-9 {
		t.Errorf("flare halfway down the band: |p| = %g, want 50.75", p.norm())
	}
}

// bowlRequest is an 80 mm bowl of a three-ring star lace: small enough to
// keep the package's race pass within its time.
func bowlRequest(treatment, rim string, floor float64) LaceSolidRequest {
	q := solidRequest(starLace(3, 1000), 80, 2, treatment, rim)
	q.Shape = ShapeBowl
	q.Design.Floor = floor
	return q
}

// The bowl's own invariants, from its mesh alone: the lip on the bed and
// nothing below it, no point inside the cavity's sphere, nothing across
// the mouth, the footprint the diameter asked.
func bowlInvariants(t *testing.T, s *LaceSolid, q LaceSolidRequest) {
	t.Helper()
	b := s.Bowl
	if b == nil {
		t.Fatal("no bowl report")
	}
	m := s.Solid
	if s.Mesh.Min[2] != 0 {
		t.Errorf("lowest point at %g, not on the bed", s.Mesh.Min[2])
	}
	for i := int32(0); int(i) < len(m.V)/3; i++ {
		if p := m.vertex(i); p.norm() < b.Inner-1e-9 {
			t.Fatalf("vertex %v inside the cavity's sphere (%g < %g)", p, p.norm(), b.Inner)
		}
	}
	for i := 0; i < len(m.T); i += 3 {
		a, c, d := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		if a[2] == 0 && c[2] == 0 && d[2] == 0 {
			for _, p := range []vec3{a, c, d} {
				if r := math.Hypot(p[0], p[1]); r < b.Inner-1e-9 || r > b.Inner+b.Lip+1e-9 {
					t.Fatalf("a bed triangle reaches radius %g, outside the lip %g–%g", r, b.Inner, b.Inner+b.Lip)
				}
			}
		}
	}
	// Lines near the lip may stand out past it by their relief.
	width := math.Max(s.Mesh.Max[0]-s.Mesh.Min[0], s.Mesh.Max[1]-s.Mesh.Min[1])
	if width < q.Diameter-0.05 || width > q.Diameter+2*q.Design.Relief+0.05 || math.Abs(b.Footprint-q.Diameter) > 1e-9 {
		t.Errorf("footprint %g (reported %g), asked %g", width, b.Footprint, q.Diameter)
	}
	if math.Abs(b.Opening-2*b.Inner) > 1e-9 || math.Abs(b.Height-s.Mesh.Max[2]) > 1e-9 {
		t.Errorf("report %+v against bounds %v–%v", b, s.Mesh.Min, s.Mesh.Max)
	}
	if b.Wrap.Chord > b.Chord {
		t.Errorf("chord error %g over the budget %g", b.Wrap.Chord, b.Chord)
	}
}

// A raised bowl of whole tiles: validated, one closed body with the
// mouth open and the lip of the full wall.
func TestLaceBowlRaised(t *testing.T) {
	q := bowlRequest(Raised, RimMotif, 1.6)
	s, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	required(t, s)
	bowlInvariants(t, s, q)
	// The band is the shell's, 1.6 mm, so the lip widens to the 2 mm wall.
	if math.Abs(s.Bowl.Lip-2) > 1e-12 || math.Abs(s.Bowl.Inner-38) > 1e-12 {
		t.Errorf("lip %g, inner %g", s.Bowl.Lip, s.Bowl.Inner)
	}
	if s.Cutoff.Admitted == 0 || s.Mesh.Components != 1 {
		t.Errorf("kept %d tiles; %d components", s.Cutoff.Admitted, s.Mesh.Components)
	}
	t.Logf("kept %d of %d tiles; %d triangles; chord %.3g; height %.2f; ms %v", s.Cutoff.Admitted, s.Source.Tiles, s.Stats.Triangles, s.Bowl.Wrap.Chord, s.Bowl.Height, s.Stats.Millis)
}

// Every cutoff policy and both treatments give a validated bowl with its
// invariants, the lace cut where the policy says and framed by the band.
func TestLaceBowlPolicies(t *testing.T) {
	nativeOnly(t)
	for _, c := range []struct {
		treatment, rim string
		clip           float64
	}{
		{Recessed, RimMotif, 0},
		{Raised, RimClean, 0},
		{Recessed, RimClean, 0.7},
		{Raised, RimCrop, 0.5},
		{Recessed, RimCrop, 0.5},
	} {
		q := bowlRequest(c.treatment, c.rim, 1.6)
		q.Clip = c.clip
		s, err := BuildLaceSolid(q, DefaultLimits)
		if err != nil {
			t.Fatalf("%s %s: %v", c.treatment, c.rim, err)
		}
		required(t, s)
		bowlInvariants(t, s, q)
		if c.rim != RimMotif && !(s.Clip > 0) {
			t.Errorf("%s %s: no clip reported", c.treatment, c.rim)
		}
		t.Logf("%s %s: clip %.3f, %d tiles, %d triangles", c.treatment, c.rim, s.Clip, s.Cutoff.Admitted, s.Stats.Triangles)
	}
}

// Openwork: lace standing alone is one body only when the band frames
// it; whole tiles fall apart and say so. Grooves cut through a recessed
// bowl, an engraving that breaches the shell, leave the webs the star
// encloses loose: not validated either.
func TestLaceBowlOpenwork(t *testing.T) {
	nativeOnly(t)
	q := bowlRequest(Raised, RimMotif, 0)
	s, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if s.Validated || s.Mesh.Components < 2 {
		t.Fatalf("detached openwork: validated %v, %d components", s.Validated, s.Mesh.Components)
	}
	for _, c := range s.Checks {
		if c.ID == "components" && (c.Status != StatusFail || c.Hint == "") {
			t.Errorf("one-body check %+v", c)
		}
	}
	for _, rim := range []string{RimClean, RimCrop} {
		q := bowlRequest(Raised, rim, 0)
		q.Clip = map[string]float64{RimClean: 0, RimCrop: 0.5}[rim] // an automatic rim draws in until it holds
		s, err := BuildLaceSolid(q, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		required(t, s)
		bowlInvariants(t, s, q)
	}
	q = bowlRequest(Recessed, RimClean, 0)
	q.Clip = 0.7
	q.Design.Line = 2
	s, err = BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	bowlInvariants(t, s, q)
	if s.Validated || s.Mesh.Components < 2 {
		t.Errorf("grooves through: validated %v, %d components", s.Validated, s.Mesh.Components)
	}
}

// A wider lip flares the band's outside and leaves the cavity alone; the
// band's width places the lace; refusals name their fields.
func TestLaceBowlLipAndBand(t *testing.T) {
	q := bowlRequest(Raised, RimMotif, 1.6)
	q.Lip, q.Band = 5, 8
	s, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	required(t, s)
	bowlInvariants(t, s, q)
	if math.Abs(s.Bowl.Flare-3.4) > 1e-12 || math.Abs(s.Bowl.Inner-35) > 1e-12 {
		t.Errorf("flare %g, inner %g", s.Bowl.Flare, s.Bowl.Inner)
	}
	// The lace's rim circle lies at the band's top: a stroke point at the
	// lace's unit circle maps 8 mm (along the design sphere) above the lip.
	sp := Sphere{R: s.Bowl.Design}
	if got := sp.R*math.Pi/2 - sp.Radial(s.Scale); math.Abs(got-8) > 1e-9 {
		t.Errorf("band %g mm", got)
	}
	for _, c := range []struct {
		field string
		edit  func(*LaceSolidRequest)
	}{
		{"lip", func(q *LaceSolidRequest) { q.Lip = 1 }},
		{"band", func(q *LaceSolidRequest) { q.Band = 40 }},
		{"diameter", func(q *LaceSolidRequest) { q.Diameter = 12 }},
		{"design.faceDown", func(q *LaceSolidRequest) { q.Design.FaceDown = true }},
		{"shape", func(q *LaceSolidRequest) { q.Shape = "cup" }},
		{"band", func(q *LaceSolidRequest) { q.Shape = ShapeDisk }},
	} {
		r := bowlRequest(Raised, RimMotif, 1.6)
		r.Band = 4
		c.edit(&r)
		_, err := BuildLaceSolid(r, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", c.field, err)
		}
	}
}

// A bowl's checks: the lip against the wall, the chord budget, its
// envelope from its own bounds, the crown's support named; and its
// settings round-trip through the package to the same file.
func TestLaceBowlChecksAndSettings(t *testing.T) {
	nativeOnly(t)
	q := bowlRequest(Raised, RimMotif, 1.6)
	s, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]CheckItem{}
	for _, c := range s.Checks {
		seen[c.ID] = c
	}
	for _, id := range []string{"lip", "chord", "envelope", "crown"} {
		if _, ok := seen[id]; !ok {
			t.Errorf("no %s check", id)
		}
	}
	if c := seen["crown"]; c.Status != StatusWarn || c.Required {
		t.Errorf("crown %+v", c)
	}
	if c := seen["floor"]; c.Label != "Shell under the lines" {
		t.Errorf("floor label %q", c.Label)
	}
	q.Profile.Wall, q.Lip = 3, 2.8
	thin, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range thin.Checks {
		if c.ID == "lip" && c.Status != StatusFail {
			t.Errorf("a 2.8 mm lip against a 3 mm wall: %+v", c)
		}
	}
	q.Profile.Envelope[2] = 30
	q.Profile.Wall, q.Lip = 2, 0
	low, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range low.Checks {
		if c.ID == "envelope" && c.Status != StatusFail {
			t.Errorf("a %g mm bowl under 50 mm: %+v", low.Bowl.Height, c)
		}
	}
	// The package's settings rebuild the same bowl.
	_, info, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	back, err := ParseLaceSolidRequest([]byte(info.Settings))
	if err != nil {
		t.Fatal(err)
	}
	if back.Shape != ShapeBowl || back.Lip != 2 || back.Band != 2 {
		t.Errorf("settings %s", info.Settings)
	}
	again, err := BuildLaceSolid(back, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(again.Package, s.Package) {
		t.Error("the recorded settings built a different package")
	}
}

// The widest bowl the bed takes builds at the automatic 0.2 mm step
// under the bowl's own ceilings, which the disk's would refuse.
func TestLaceBowlLargestAtFullDetail(t *testing.T) {
	if testing.Short() || raceDetector {
		t.Skip("a 300 mm bowl takes a while")
	}
	q := bowlRequest(Raised, RimMotif, 1.6)
	q.Lace = starLace(5, 1000)
	q.Diameter = 300
	q.Profile.Envelope = [3]float64{320, 320, 250}
	if _, err := BuildLaceSolid(q, DefaultLimits); !errors.Is(err, ErrLimit) {
		t.Fatalf("under the disk's ceilings: %v", err)
	}
	s, err := BuildLaceSolid(q, LimitsFor(q))
	if err != nil {
		t.Fatal(err)
	}
	if s.Grid != 0.2 {
		t.Errorf("grid %g", s.Grid)
	}
	required(t, s)
	bowlInvariants(t, s, q)
	t.Logf("%d nodes, %d triangles, %d pair tests, %d bytes; %v ms", s.Stats.Nodes, s.Stats.Triangles, s.Stats.PairTests, s.Stats.PackageBytes, s.Stats.Millis)
}

func footRequest(foot float64, stand string) LaceSolidRequest {
	q := bowlRequest(Raised, RimMotif, 1.6)
	q.Lace, q.Diameter = starLace(4, 1000), 120
	q.Foot, q.Stand = foot, stand
	return q
}

// The measuring sphere is a lower bound on the bowl's own lengths: two
// nearby points of the plan lie no nearer on the design surface than on
// that sphere, along and across its meridians; a foot, cut afterward,
// changes nothing of it.
func TestBowlShapeMeasuresConservatively(t *testing.T) {
	for _, foot := range []float64{0, 20, 40} {
		w, err := NewWrap(55, 1.6, 2.8, 1.6, foot, 0.02)
		if err != nil {
			t.Fatal(err)
		}
		s := w.Sphere
		worst := math.Inf(1)
		for k := range 4000 {
			// Points across the whole plane of the measuring sphere, each
			// with a neighbor 0.1 mm away in some direction.
			f := float64(k) / 4000
			x := complex(2*s.R*f*0.999, 0) * cmplx.Rect(1, 7.3*f)
			y := x + cmplx.Rect(0.1, 2.1*float64(k))
			if cmplx.Abs(y) >= 2*s.R {
				continue
			}
			measured := s.R * angle(s.Unit(x), s.Unit(y))
			a, b := w.point(real(x), imag(x), 1.6), w.point(real(y), imag(y), 1.6)
			worst = math.Min(worst, a.sub(b).norm()/measured)
		}
		if worst < 1-1e-3 {
			t.Errorf("foot %g: a length shrinks to %g of its measure", foot, worst)
		}
	}
}

// A bowl on its foot: mouth up, only the cut on the bed (the shell's flat
// and the lines it slices flush), the cavity's bottom flat a full wall
// above it, the foot plain, the shell rising from the cut with no step,
// and the lip on top with the mouth open.
func TestLaceBowlOnItsFoot(t *testing.T) {
	nativeOnly(t)
	q := footRequest(40, StandFoot)
	s, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if !s.Mesh.Valid() || s.Mesh.Components != 1 {
		t.Fatalf("mesh %+v", s.Mesh)
	}
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			t.Errorf("required check %s: %s %s", c.ID, c.Status, c.Detail)
		}
		if c.ID == "crown" && (c.Status != StatusWarn || c.Label != "Foot support") {
			t.Errorf("support note %+v", c)
		}
	}
	const floor, T = 1.6, 2.8
	ri := s.Bowl.Inner
	// The cut, from its definition: the shell's outside meets it on the
	// foot's circle; the lines' tops meet it farther out.
	cut := math.Sqrt((ri+floor)*(ri+floor) - 20*20)
	lines := math.Sqrt((ri+T)*(ri+T) - cut*cut)
	m := s.Solid
	bed, flat, ramp := 0, 0, 0
	for i := int32(0); int(i) < len(m.V)/3; i++ {
		p := m.vertex(i)
		r := math.Hypot(p[0], p[1])
		if p[2] < 0 {
			t.Fatalf("vertex below the bed: %v", p)
		}
		switch {
		case p[2] == 0:
			bed++
			if r > lines+1e-6 {
				t.Fatalf("a bed vertex at radius %g, past the cut's %g", r, lines)
			}
		case r < 19 && math.Abs(p[2]-T) <= 1e-9:
			flat++
		case r < 19:
			t.Fatalf("relief or a step on the foot: %v", p)
		case r > 20 && r < 23 && p[2] < 0.3:
			ramp++
		}
	}
	if bed < 10 || flat < 10 || ramp < 10 {
		t.Errorf("%d bed vertices, %d on the cavity's flat bottom, %d where the shell leaves the cut", bed, flat, ramp)
	}
	if s.Bowl.Stand != StandFoot || s.Bowl.Foot != 40 {
		t.Errorf("report %+v", s.Bowl)
	}
	top := s.Mesh.Max[2]
	rim := 0
	for i := int32(0); int(i) < len(m.V)/3; i++ {
		if p := m.vertex(i); p[2] == top {
			rim++
			if r := math.Hypot(p[0], p[1]); r < s.Bowl.Inner-1e-9 {
				t.Fatalf("something spans the mouth at radius %g", r)
			}
		}
	}
	if rim < 100 {
		t.Errorf("%d vertices on the lip", rim)
	}
}

// A foot needs a bowl wide enough, and standing on it needs one: each
// refused under its own field.
func TestLaceBowlFootRefusals(t *testing.T) {
	for _, c := range []struct {
		field string
		q     LaceSolidRequest
	}{
		{"foot", footRequest(5, "")},
		{"foot", footRequest(118, "")},
		{"stand", footRequest(0, StandFoot)},
		{"stand", footRequest(20, "side")},
		{"foot", func() LaceSolidRequest { q := footRequest(20, ""); q.Shape = ShapeDisk; return q }()},
	} {
		_, err := BuildLaceSolid(c.q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", c.field, err)
		}
	}
}

// The cut a foot makes leaves no needle where it grazes a line's wall: a
// 40 mm foot across the seven-pointed stars, whose cut passes within
// micrometers of the walls' vertices, gives a valid mesh.
func TestLaceBowlFootGrazesTheLace(t *testing.T) {
	q := footRequest(40, StandFoot)
	q.Lace = starLace(5, 1000)
	q.Lace.StarPoint = 0.3
	s, err := BuildLaceSolid(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if !s.Mesh.Valid() || s.Mesh.Degenerate != 0 || s.Mesh.Components != 1 {
		t.Errorf("mesh %+v", s.Mesh)
	}
	required(t, s)
}

// A deep recessed relief's grooves cross the foot's plane along straight
// walls, which leaves runs of crossings in a line on the cut's large cap.
// Its triangulation keeps no triangle flat to rounding there, so the bowl
// validates on its lip and on its foot (#658).
func TestLaceBowlDeepReliefFoot(t *testing.T) {
	for _, stand := range []string{StandLip, StandFoot} {
		q := solidRequest(engine.LaceRequest{Tiling: "5,4", Depth: 4, MaxTiles: 1000, Motif: "petals", Size: 0.5}, 80, 1.2, Recessed, RimMotif)
		q.Shape = ShapeBowl
		q.Design.Floor, q.Design.Relief = 1.6, 5
		q.Foot, q.Stand = 30, stand
		s, err := BuildLaceSolid(q, BowlLimits)
		if err != nil {
			t.Fatal(err)
		}
		if !s.Mesh.Valid() || s.Mesh.Degenerate != 0 || s.Mesh.Touching != 0 {
			t.Errorf("standing on its %s: degenerate %d, touching %d, valid %v", stand, s.Mesh.Degenerate, s.Mesh.Touching, s.Mesh.Valid())
		}
		required(t, s)
	}
}
