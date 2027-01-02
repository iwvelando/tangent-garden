package physical

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"tangentgarden/engine3"
)

type ribbonCase struct {
	name string
	q    SurfaceSolidRequest
}

func (c ribbonCase) with(name string, change func(*SurfaceSolidRequest)) ribbonCase {
	q := c.q
	r := *q.Ribbon
	src := *q.Source.Ribbon
	q.Ribbon, q.Source.Ribbon = &r, &src
	change(&q)
	return ribbonCase{name, q}
}

// ribbonCases are #799's evidence: the references, the edges, and what was
// built to fail.
func ribbonCases() []ribbonCase {
	sq := func(name string, src *engine3.Request, size, h float64) ribbonCase {
		return ribbonCase{name, ribbonRequest(src, size, h, EdgeSquare)}
	}
	mobius := sq("mobius", circleRibbon(0.5, 0.25), 100, 3)
	trefoil := sq("trefoil", trefoilRibbon(0, 0.3, "distribute"), 140, 3)
	seam := sq("trefoil-seam", trefoilRibbon(0, 0.3, "seam"), 140, 3)
	frenet := trefoilRibbon(0, 0.3, "seam")
	frenet.Frame.Kind = "frenet"
	arc := circleRibbon(0.5, 0.25)
	arc.Harmonic.Max = 5
	ellipse := circleRibbon(0, 0.3)
	ellipse.Harmonic.Terms[0].Sine.Y = 0.5
	turning := circleRibbon(2, 0.3)
	turning.Harmonic.Terms[0].Sine.Y = 0.5
	return []ribbonCase{
		sq("circle", circleRibbon(0, 0.25), 100, 3),
		mobius,
		mobius.with("mobius-round", func(q *SurfaceSolidRequest) { q.Ribbon.Edge = EdgeRound }),
		mobius.with("mobius-auto", func(q *SurfaceSolidRequest) { q.Orientation = OrientAuto }),
		mobius.with("mobius-stand", func(q *SurfaceSolidRequest) {
			q.Orientation, q.Base = OrientAuto, &SurfaceBase{Kind: BaseDisk, Thickness: 3, Sink: 2, Margin: 6}
		}),
		trefoil.with("trefoil-half-stand", func(q *SurfaceSolidRequest) {
			q.Source.Ribbon.Frame.Twist = 0.5
			q.Orientation, q.Base = OrientAuto, &SurfaceBase{Kind: BaseDisk, Thickness: 3, Sink: 2, Margin: 6}
		}),
		mobius.with("mobius-thick", func(q *SurfaceSolidRequest) { q.Thickness = 5 }),
		sq("mobius-mirror", circleRibbon(-0.5, 0.25), 100, 3),
		sq("full-twist", circleRibbon(1, 0.25), 100, 3),
		trefoil,
		trefoil.with("trefoil-round", func(q *SurfaceSolidRequest) { q.Ribbon.Edge = EdgeRound }),
		trefoil.with("trefoil-auto", func(q *SurfaceSolidRequest) { q.Orientation = OrientAuto }),
		sq("trefoil-half", trefoilRibbon(0.5, 0.3, "distribute"), 140, 3),
		sq("trefoil-frenet", frenet, 140, 3),
		sq("trefoil-two", trefoilRibbon(2, 0.35, "distribute"), 140, 3),
		// Counterexamples.
		mobius.with("mobius-plain", func(q *SurfaceSolidRequest) { q.Ribbon.Glue = GluePlain }),
		seam,
		seam.with("trefoil-forced", func(q *SurfaceSolidRequest) { q.Ribbon.Glue = GlueForced }),
		seam.with("trefoil-gap", func(q *SurfaceSolidRequest) { q.Ribbon.Gap = 4 }),
		sq("arc", arc, 100, 3),
		sq("quarter", circleRibbon(0.25, 0.25), 100, 3),
		sq("ellipse-flat", ellipse, 100, 3),
		sq("ellipse-turning", turning, 100, 3),
		sq("trefoil-wide", trefoilRibbon(0, 0.85, "distribute"), 140, 3),
		sq("trefoil-narrow", trefoilRibbon(0, 0.15, "distribute"), 140, 3),
		sq("mobius-past-center", circleRibbon(0.5, 1.1), 100, 3),
	}
}

// TestRibbonReport writes every case's package and report:
// RIBBON_REPORT=1 RIBBON_OUT=<dir> go test ./physical -run TestRibbonReport -v
func TestRibbonReport(t *testing.T) {
	if os.Getenv("RIBBON_REPORT") == "" {
		t.Skip("set RIBBON_REPORT=1")
	}
	dir := os.Getenv("RIBBON_OUT")
	only := os.Getenv("RIBBON_ONLY")
	for _, c := range ribbonCases() {
		if only != "" && only != c.name {
			continue
		}
		start := time.Now()
		s, err := BuildSurfaceSolid(c.q, DefaultSurfaceLimits)
		if err != nil {
			fmt.Printf("%-19s refused: %v\n", c.name, err)
			continue
		}
		r, failed := s.Ribbon, ""
		for _, k := range s.Checks {
			if k.Status != StatusPass && k.ID != "overhang" {
				failed += fmt.Sprintf(" [%s %s: %s]", k.ID, k.Status, k.Detail)
			}
		}
		fmt.Printf("%-19s valid %-5v closed %-5v turned %-5v circuits %d link %+.0f seam %+7.2f° miss %.3g mm | %d×%d %d tri %.2fs | %.1f×%.1f×%.1f | wall %.3f swept %.3f bend %.1f vol %.0f/%.0f%s\n",
			c.name, s.Validated, r.Closed, r.Turned, r.Circuits, r.Linking, r.Seam*180/math.Pi, r.Mismatch, r.Stations, r.Across, s.Stats.Triangles,
			time.Since(start).Seconds(), s.Dimensions[0], s.Dimensions[1], s.Dimensions[2], s.Wall.Min, r.Swept, r.Bend, s.Volume.Mesh, s.Volume.Expected, failed)
		if dir == "" {
			continue
		}
		if err := os.WriteFile(filepath.Join(dir, c.name+".3mf"), s.Package, 0o644); err != nil {
			t.Fatal(err)
		}
		rings := [2][]vec3{s.rings[0], s.rings[len(s.rings)-1]}
		b, _ := json.Marshal(struct {
			*SurfaceSolid
			Ends   [2][]vec3
			EdgeOf []int32
		}{s, rings, s.edgeOf})
		if err := os.WriteFile(filepath.Join(dir, c.name+".json"), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// seamMisses twists a circle's strip past a half turn by a little more each
// time and forces the joint, to see which checks notice.
func TestRibbonForcedSeams(t *testing.T) {
	if os.Getenv("RIBBON_REPORT") == "" {
		t.Skip("set RIBBON_REPORT=1")
	}
	for _, src := range []struct {
		name string
		of   func(twist float64) *engine3.Request
		base float64
	}{{"circle", func(n float64) *engine3.Request { return circleRibbon(n, 0.25) }, 0.5},
		{"trefoil", func(n float64) *engine3.Request { return trefoilRibbon(n, 0.3, "distribute") }, 0}} {
		for _, deg := range []float64{0.1, 0.5, 1, 2, 5, 10, 20, 30, 45, 60, 80} {
			q := ribbonRequest(src.of(src.base+deg/360), 120, 3, EdgeSquare)
			q.Ribbon.Glue = GlueForced
			s, err := BuildSurfaceSolid(q, DefaultSurfaceLimits)
			if err != nil {
				fmt.Println(deg, err)
				continue
			}
			failed := ""
			for _, k := range s.Checks {
				if k.Required && k.Status != StatusPass {
					failed += " " + k.ID
				}
			}
			fmt.Printf("%-8s %5.1f° misses by %.3f mm: wall %.2f, fails:%s\n", src.name, deg, s.Ribbon.Mismatch, s.Wall.Min, failed)
		}
	}
}

// TestRibbonLimits runs one case past the workshop's usual settings:
// RIBBON_LIMITS=<case>:<twist>:<width>:<thickness>:<size>:<tolerance>:<lift>
func TestRibbonLimits(t *testing.T) {
	spec := os.Getenv("RIBBON_LIMITS")
	if spec == "" {
		t.Skip("set RIBBON_LIMITS")
	}
	var name string
	var twist, w, h, size, tol, lift float64
	parts := make([]string, 0, 7)
	for _, p := range filepath.SplitList(spec) {
		parts = append(parts, p)
	}
	name = parts[0]
	for k, v := range []*float64{&twist, &w, &h, &size, &tol, &lift} {
		fmt.Sscan(parts[k+1], v)
	}
	src := circleRibbon(twist, w)
	if name != "circle" {
		src = trefoilRibbon(twist, w, "distribute")
	}
	if name == "frenet" {
		src.Frame.Kind = "frenet"
	}
	q := ribbonRequest(src, size, h, EdgeSquare)
	q.Tolerance = tol
	lim := DefaultSurfaceLimits
	if lift > 1 {
		k := int(lift)
		lim = SurfaceLimits{lim.Samples * k, lim.Evaluations * k, lim.Triangles * k, lim.PairTests * k, lim.RayTests * k, lim.Package * k}
	}
	start := time.Now()
	s, err := BuildSurfaceSolid(q, lim)
	if err != nil {
		fmt.Printf("%s: %.1fs %v\n", spec, time.Since(start).Seconds(), err)
		return
	}
	failed := ""
	for _, k := range s.Checks {
		if k.Required && k.Status != StatusPass {
			failed += " " + k.ID
		}
	}
	fmt.Printf("%s: %.1fs %d×%d, %d triangles, %d pair tests, %d ray tests, %.1f MB text→%.1f MB, valid %v%s\n", spec, time.Since(start).Seconds(), s.Ribbon.Stations, s.Ribbon.Across,
		s.Stats.Triangles, s.Stats.PairTests, s.Stats.RayTests, float64(90*s.Stats.Triangles)/1e6, float64(s.Stats.PackageBytes)/1e6, s.Validated, failed)
}

// TestRibbonConvergence refines the study's samples and the print's
// tolerance in turn.
func TestRibbonConvergence(t *testing.T) {
	if os.Getenv("RIBBON_REPORT") == "" {
		t.Skip("set RIBBON_REPORT=1")
	}
	fine := trefoilRibbon(0.5, 0.3, "distribute")
	fine.Samples = 4800
	ref, err := engine3.RibbonEvaluator(*fine)
	if err != nil {
		t.Fatal(err)
	}
	for _, n := range []int{240, 480, 960, 1920} {
		src := trefoilRibbon(0.5, 0.3, "distribute")
		src.Samples = n
		r, err := engine3.RibbonEvaluator(*src)
		if err != nil {
			t.Fatal(err)
		}
		worst := 0.0
		for i := range 1000 {
			a, _, _, _, _, _ := r.At(2*math.Pi*float64(i)/999, 0.3)
			b, _, _, _, _, _ := ref.At(2*math.Pi*float64(i)/999, 0.3)
			worst = math.Max(worst, ev(a).sub(ev(b)).norm())
		}
		fmt.Printf("%4d samples: return angle off %.2g deg, edge off %.2g mm\n", n, math.Abs(r.Holonomy-ref.Holonomy)*180/math.Pi, worst*140/6.2)
	}
	for _, tol := range []float64{0.2, 0.05, 0.0125, 0.003125} {
		q := ribbonRequest(trefoilRibbon(0.5, 0.3, "distribute"), 140, 3, EdgeSquare)
		q.Tolerance = tol
		s, err := BuildSurfaceSolid(q, DefaultSurfaceLimits)
		if err != nil {
			t.Fatal(err)
		}
		fmt.Printf("tolerance %.4g: %d x %d, chord %.4f mm, volume %+.4f%%, valid %v\n", tol, s.Ribbon.Stations, s.Ribbon.Across, s.Source.ChordError, 100*(s.Volume.Mesh/s.Volume.Expected-1), s.Validated)
	}
}
