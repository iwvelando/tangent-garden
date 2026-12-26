package physical

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

// The climbing crown's evidence (#767, #768), not part of the suite:
//
//	CLIMB_REPORT=1 CLIMB_OUT=<dir> go test ./physical -run TestClimbReport -v -timeout 30m
//
// It prints the construction's accuracy and cost under refinement, the
// slopes and the share of each normal left showing, and writes the corpus'
// packages for scripts/climb-slices.mjs.
func TestClimbReport(t *testing.T) {
	if os.Getenv("CLIMB_REPORT") == "" {
		t.Skip("set CLIMB_REPORT=1")
	}
	out := os.Getenv("CLIMB_OUT")
	write := func(name string, s *PlanarSolid) {
		if out == "" {
			return
		}
		if err := os.WriteFile(filepath.Join(out, name+".3mf"), s.Package, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	none := func(complex128) bool { return false }
	// Past the app's ceilings, so that a method's error shows where its
	// size would be refused.
	lim := DefaultLimits
	lim.Nodes, lim.Vertices, lim.Triangles, lim.PairTests, lim.Package = 4*lim.Nodes, 4*lim.Vertices, 20*lim.Triangles, 50*lim.PairTests, 20*lim.Package

	// One disk for every step: an automatic one leaves the frame a margin
	// of two steps, so each step would draw its own size of crown.
	disk := buildPlanar(t, crown(t, 0.2, false)).Disk
	exact := 0.0
	fmt.Println("grid  triangles  seconds  check   rms mm     lateral  moved  volume      off     leaning mm²  openings  mesh")
	{
		for _, h := range []float64{0.4, 0.2, 0.1} {
			q := climbing(t, h, false, 0)
			q.Disk = &disk
			start := time.Now()
			s, err := BuildPlanarSolid(q, lim)
			if err != nil {
				fmt.Printf("%g  %v\n", h, err)
				continue
			}
			took := time.Since(start).Seconds()
			truth := newCrownTruth(s, 1.2, 9.2, 1.6)
			if exact == 0 {
				const g = 0.05
				for y := -s.Radius + g/2; y < s.Radius; y += g {
					for x := -s.Radius + g/2; x < s.Radius; x += g {
						exact += truth.height(complex(x, y)) * g * g
					}
				}
				fmt.Printf("closed-form volume %.1f mm³ by quadrature at %g mm\n", exact, g)
			}
			p := truth.probe(s.Solid, none)
			fmt.Printf("%-5g %9d  %7.2f  %5.2f  %.2e  %5.2f  %6d  %.1f  %+.2f%%  %8.1f  %6d    %v (%d contacts)\n", h, len(s.Solid.T)/3, took, s.Stats.Millis["check"]/1000,
				p.rms, p.lateral, p.probes-p.level, s.Mesh.Volume, 100*(s.Mesh.Volume/exact-1), leaning(s.Solid), facePieces(s.Solid, s.Levels.Rest), s.Mesh.Valid(), s.Mesh.Touching)
		}
	}

	// The crown as a maker would have it.
	s := buildPlanar(t, climbing(t, 0.2, true, 0))
	write("crown-smooth", s)
	fmt.Printf("\ncrown, removal on: validated %v, %d regions, %.0f mm² of walls, top %g mm\n", s.Validated, s.ClimbReport.Regions, s.ClimbReport.Walls, s.Top)
	for _, c := range s.Checks {
		fmt.Printf("  %-14s %-10s %s\n", c.ID, c.Status, c.Detail)
	}
	var shown, slopes []float64
	for _, l := range s.ClimbReport.Lines {
		shown = append(shown, l.Shown)
		slopes = append(slopes, math.Atan(8/l.Length)*180/math.Pi)
	}
	slices.Sort(shown)
	slices.Sort(slopes)
	fmt.Printf("  %d normals; slopes %.1f–%.1f°; share showing, least %.2f, median %.2f, most %.2f\n", len(shown), slopes[0], slopes[len(slopes)-1], shown[0], shown[len(shown)/2], shown[len(shown)-1])
	write("crown-flat", buildPlanar(t, crown(t, 0.2, true)))

	// Six terraces, from the partition and from the shipped stepped path,
	// which places borders inside the plan by the outline's field.
	six := buildPlanar(t, climbing(t, 0.2, true, 6))
	write("crown-six", six)
	tr := newCrownTruth(six, 1.2, 9.2, 1.6)
	tr.level = func(s float64) float64 { return math.Round(s*5) / 5 }
	p := tr.probe(six.Solid, filledNear(six))
	fmt.Printf("\nsix terraces, partition: validated %v, %d triangles, rms %.1e, lateral %.2f, %d of %d probes off\n", six.Validated, len(six.Solid.T)/3, p.rms, p.lateral, p.probes-p.level, p.probes)
	for _, z := range []float64{1.6, 2.8, 4.4, 6, 7.6, 9.2, 10.8} {
		a := 0.0
		for h, v := range six.Mesh.Up {
			if math.Abs(h-z) < 1e-6 {
				a += v
			}
		}
		fmt.Printf("  top at %4.1f mm, layer %2.0f: %6.0f mm²\n", z, math.Round(z/0.2), a)
	}
}

// The crown with its landings' filaments assigned (#770), for
// scripts/climb-slices.mjs, which reads each change back from the toolpaths:
//
//	CLIMB_REPORT=1 CLIMB_OUT=<dir> go test ./physical -run TestBandReport -v
//
// Bands and a cycle, each with the frame in its layers' filament and in the
// floor's; the bands over the 6.6 mm of a seat's backing; filaments out of
// order, with two neighbors in one and a band past the last landing; and the
// bands under each riser profile (#948), whose walls the script compares with
// the square crown's, layer by layer. RISER=<name> writes one profile alone.
func TestBandReport(t *testing.T) {
	if os.Getenv("CLIMB_REPORT") == "" {
		t.Skip("set CLIMB_REPORT=1")
	}
	apart := banded(1, 4, 6)
	apart.Frame = ""
	type piece struct {
		name    string
		floor   float64
		colors  *StepColors
		riser   string
		chamfer int
	}
	pieces := []piece{
		{"bands", 1.6, banded(1, 4, 6), "", 0},
		{"bands-foot", 1.6, banded(1, 4, 6), RiserFoot, 2},
		{"bands-both", 1.6, banded(1, 4, 6), RiserBoth, 2},
		{"bands-slope", 1.6, banded(1, 4, 6), RiserSlope, 0},
		{"bands-slope-over-backing", 6.6, banded(1, 4, 6), RiserSlope, 0},
		{"bands-frame-apart", 1.6, apart, "", 0},
		{"cycle", 1.6, &StepColors{Filaments: 3, Base: true, Frame: FrameLayer}, "", 0},
		{"cycle-frame-apart", 1.6, &StepColors{Filaments: 3, Base: true}, "", 0},
		{"bands-over-backing", 6.6, banded(1, 4, 6), "", 0},
		{"bands-reordered", 1.6, &StepColors{Floor: 4, Frame: FrameLayer, Bands: []ColorBand{{1, 2}, {3, 2}, {5, 1}, {9, 3}}}, "", 0},
	}
	if one := os.Getenv("RISER"); one != "" {
		pieces = slices.DeleteFunc(pieces, func(p piece) bool { return p.name != "bands" && p.name != "bands-"+one })
	}
	for _, c := range pieces {
		q := risen(climbing(t, 0.2, true, 6), c.riser, c.chamfer)
		q.Design.Floor, q.Colors = c.floor, c.colors
		s := buildPlanar(t, q)
		if out := os.Getenv("CLIMB_OUT"); out != "" {
			if err := os.WriteFile(filepath.Join(out, "crown-"+c.name+".3mf"), s.Project, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		fmt.Printf("%-20s validated %v, %d changes, %d layers of two, purge %.2f–%.2f g, at", c.name, s.Validated, s.Colors.Changes, s.Colors.Within, s.Colors.Purge[0], s.Colors.Purge[1])
		for _, a := range s.Colors.At {
			fmt.Printf(" %d (%d to %d, %.1f mm of slopes)", a.Layer, a.From, a.To, a.Slope)
		}
		fmt.Println()
	}
}

// leaning is the plan area of faces between 45 degrees and upright: none
// of the true surface is steeper than its slopes or short of a wall.
func leaning(m *Mesh) (a float64) {
	for i := 0; i < len(m.T); i += 3 {
		p, q, r := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		n := q.sub(p).cross(r.sub(p))
		if up := n[2] / n.norm(); up > 1e-6 && up < 0.7 {
			a += n[2] / 2
		}
	}
	return
}
