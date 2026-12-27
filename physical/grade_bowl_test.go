package physical

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
	"time"

	"tangentgarden/engine"
)

// Bowls of one height keep the files they had before heights could differ
// (#780): with a foot, a slope, openwork and grooves.
var bowlGolden = map[string][]string{
	"amd64": {"5602a3fe3440a796", "15267fcc65c09bd8", "79e08d19403a180c", "05a8e0dcc00ec6ba", "e89bbd2f76891bf1"},
	"arm64": {"142eaff475f6d190", "a1a93b50c83f090a", "c43f7c30f112d21a", "ec1590e02a582420", "e608bba9853ac6b1"},
}

func TestBowlFingerprints(t *testing.T) {
	want, ok := bowlGolden[runtime.GOARCH]
	if !ok {
		t.Skipf("no fingerprints recorded for %s", runtime.GOARCH)
	}
	raised := bowlRequest(Raised, RimClean, 1.6)
	raised.Foot, raised.Stand, raised.Slope, raised.Design.Simplify = 24, StandFoot, 45, true
	open := bowlRequest(Raised, RimCrop, 0)
	open.Clip, open.Foot, open.Lip = 0.6, 20, 4
	sloped := bowlRequest(Raised, RimClean, 0)
	sloped.Slope, sloped.Design.Simplify = 50, true
	var got []string
	for _, q := range []LaceSolidRequest{bowlRequest(Raised, RimMotif, 1.6), raised, open, sloped, bowlRequest(Recessed, RimClean, 1.6)} {
		got = append(got, fmt.Sprintf("%x", sha256.Sum256(buildLace(t, q).Package))[:16])
	}
	if !slices.Equal(got, want) {
		t.Errorf("%s fingerprints %q, recorded %q", runtime.GOARCH, got, want)
	}
}

// gradedBowl is a bowl whose heights differ, 1 mm above a 1.6 mm shell at the
// low end.
func gradedBowl(lace engine.LaceRequest, diameter float64, rim string, floor float64, g Grade) LaceSolidRequest {
	q := graded(lace, diameter, rim, g)
	q.Shape, q.Design.Floor, q.Design.Simplify = ShapeBowl, floor, true
	if floor == 0 {
		q.Design.Relief = 2
	}
	if rim == RimCrop {
		q.Clip = 0.7
	}
	return q
}

// bowlRays reads a saved bowl along rays from its sphere's center, an instrument
// that shares nothing with the wrap: each ray's distances to the triangles it
// meets, ascending. A point of the plan's plane is a ray's direction.
func bowlRays(t *testing.T, s *LaceSolid) func(x complex128) []float64 {
	t.Helper()
	m, _, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	at := make([]vec3, len(m.V)/3)
	sp := Sphere{R: s.Bowl.Design}
	plane := make([]complex128, len(at))
	for i := range at {
		p := m.vertex(int32(i))
		if s.Bowl.Stand == StandFoot {
			p = vec3{p[0], -p[1], s.Bowl.turn - p[2]}
		}
		at[i] = p
		plane[i] = complex(p[0], p[1]) * complex(2*sp.R/(p.norm()+p[2]), 0)
	}
	cells := map[[2]int][]int{}
	cell := func(v float64) int { return int(math.Floor(v)) }
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := plane[m.T[i]], plane[m.T[i+1]], plane[m.T[i+2]]
		for x := cell(min(real(a), real(b), real(c)) - 1.5); x <= cell(max(real(a), real(b), real(c))+1.5); x++ {
			for y := cell(min(imag(a), imag(b), imag(c)) - 1.5); y <= cell(max(imag(a), imag(b), imag(c))+1.5); y++ {
				cells[[2]int{x, y}] = append(cells[[2]int{x, y}], i)
			}
		}
	}
	return func(x complex128) []float64 {
		d := sp.Unit(x)
		var out []float64
		for _, i := range cells[[2]int{cell(real(x)), cell(imag(x))}] {
			a, b, c := at[m.T[i]], at[m.T[i+1]], at[m.T[i+2]]
			u, v := b.sub(a), c.sub(a)
			n := d.cross(v)
			det := u.dot(n)
			if math.Abs(det) < 1e-14 {
				continue
			}
			o := a.mul(-1)
			p := o.dot(n) / det
			w := o.cross(u)
			q := d.dot(w) / det
			if p < 0 || q < 0 || p+q > 1 {
				continue
			}
			if r := v.dot(w) / det; r > 0 && !slices.ContainsFunc(out, func(z float64) bool { return math.Abs(z-r) < 1e-7 }) {
				out = append(out, r)
			}
		}
		slices.Sort(out)
		return out
	}
}

// shellProbe is what a bowl reads at one direction: the plan's place, how far
// from the pole on the design sphere, the line there (nil between lines), and the
// height of the outside above the cavity, 0 through an opening.
type shellProbe struct {
	x    complex128
	rho  float64
	on   []laceLine
	high float64
}

// probeShell reads a bowl at places on no grid of the build's, pole to lip, and
// holds its cavity to its sphere. Places within reach of a wall are left out, and
// so are those removal changed.
//
// A foot cuts the outside at its plane, and under it the cavity is flat a full
// wall below: there the wall is held to be no thinner than a uniform bowl's.
func probeShell(t *testing.T, s *LaceSolid, q LaceSolidRequest, visit func(shellProbe)) {
	t.Helper()
	rays := bowlRays(t, s)
	sp := Sphere{R: s.Bowl.Design}
	all, _ := spans(t, s, q)
	type box struct{ lo, hi complex128 }
	boxes := make([]box, len(all))
	for k, l := range all {
		b := box{l.pts[0], l.pts[0]}
		for _, p := range l.pts {
			b.lo = complex(math.Min(real(b.lo), real(p)), math.Min(imag(b.lo), imag(p)))
			b.hi = complex(math.Max(real(b.hi), real(p)), math.Max(imag(b.hi), imag(p)))
		}
		boxes[k] = b
	}
	changed := map[[2]int]bool{}
	note := func(xy []float64) {
		for i := 0; i+1 < len(xy); i += 2 {
			for _, d := range [9]complex128{0, 1, -1, 1i, -1i, 1 + 1i, 1 - 1i, -1 + 1i, -1 - 1i} {
				changed[[2]int{int(math.Floor(xy[i] + real(d))), int(math.Floor(xy[i+1] + imag(d)))}] = true
			}
		}
	}
	note(s.SimplifiedAt)
	note(s.Grade.LoweredAt)
	golden := math.Pi * (3 - math.Sqrt(5))
	const n = 30000
	for k := range n {
		rho := sp.R * math.Acos(1-(float64(k)+0.5)/n)
		x := cmplx.Rect(sp.Planar(rho), golden*float64(k))
		if changed[[2]int{int(math.Floor(real(x))), int(math.Floor(imag(x)))}] {
			continue
		}
		clear, on := math.Inf(1), []laceLine(nil)
		clip := sp.Radial(s.Clip * s.Scale)
		if s.Clip == 0 || rho < clip {
			for i, l := range all {
				if b := boxes[i]; real(x) < real(b.lo)-4 || real(x) > real(b.hi)+4 || imag(x) < imag(b.lo)-4 || imag(x) > imag(b.hi)+4 {
					continue
				}
				d := l.from(x)*sp.Factor(x) - q.Design.Line/2
				if clear = math.Min(clear, math.Abs(d)); d <= 0 {
					on = append(on, l)
				}
			}
		}
		if s.Clip > 0 && math.Abs(rho-clip) < 0.3 || clear < 0.06 {
			continue
		}
		r := rays(x)
		if len(r) == 0 {
			visit(shellProbe{x, rho, on, 0})
			continue
		}
		if len(r) != 2 {
			t.Fatalf("a ray at %.4f meets the bowl at %v", x, r)
		}
		if math.Abs(r[0]-s.Bowl.Inner) > BowlChord+1e-3 && s.Bowl.Foot == 0 {
			t.Fatalf("the cavity at %.4f lies %.4f from the center, its radius %.4f", x, r[0], s.Bowl.Inner)
		}
		if s.Bowl.Foot > 0 {
			up := math.Cos(rho / sp.R)
			cut := math.Sqrt(math.Pow(s.Bowl.Inner+bandLevel(q.Design), 2) - s.Bowl.Foot*s.Bowl.Foot/4)
			if r[1]*up > cut-0.03 {
				if r[1]*up > cut+1e-3 {
					t.Fatalf("%.4f mm stand past the foot at %.4f", r[1]*up-cut, x)
				}
				if wall := (r[1] - r[0]) * up; len(on) > 0 && rho < s.Bowl.Foot/2 && wall < q.Design.Floor+q.Design.Relief-0.03 {
					t.Fatalf("the foot is %.4f mm thick at %.4f", wall, x)
				}
				continue
			}
		}
		visit(shellProbe{x, rho, on, r[1] - s.Bowl.Inner})
	}
}

// By distance the outside of a bowl's lines stands out from the shell, along its
// normal, by the source disk's own distance, at the pole, over the rings between
// and down to the lip, and the cavity stays a sphere. A frame keeps the height
// the cut has beside it, and openwork's band eases from that to one lip.
func TestGradedBowlByDistance(t *testing.T) {
	for _, c := range []struct {
		name  string
		iso   *engine.LaceIsometry
		rim   string
		floor float64
		grade Grade
		foot  float64
	}{
		{"centered", nil, RimMotif, 1.6, Grade{By: GradeDistance, Order: OrderUp}, 0},
		{"centered, reversed", nil, RimClean, 1.6, Grade{By: GradeDistance, Order: OrderDown}, 24},
		{"moved", &movedRose, RimClean, 1.6, Grade{By: GradeDistance, Order: OrderUp}, 0},
		{"moved, from the disk", &movedRose, RimCrop, 1.6, Grade{By: GradeDistance, Order: OrderUp, From: FromDisk}, 0},
		{"open", nil, RimClean, 0, Grade{By: GradeDistance, Order: OrderUp}, 30},
		{"open, moved, reversed", &movedRose, RimCrop, 0, Grade{By: GradeDistance, Order: OrderDown}, 0},
		{"held, steep", nil, RimClean, 0, Grade{By: GradeDistance, Order: OrderUp, Full: 0.8, High: 9}, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			lace := starLace(3, 1000)
			lace.Isometry = c.iso
			q := gradedBowl(lace, 90, c.rim, c.floor, c.grade)
			if q.Foot = c.foot; c.foot > 0 {
				q.Stand = StandFoot
			}
			s := buildLace(t, q)
			required(t, s)
			soundMesh(t, s.Solid)
			var o complex128
			if c.iso != nil && c.grade.From == "" {
				o = -cmplx.Rect(c.iso.Offset, c.iso.Direction+c.iso.Rotation)
			}
			low, high := q.Design.Relief, q.Grade.High
			all, _ := spans(t, s, q)
			full := c.grade.Full
			if full == 0 {
				edge := s.Clip
				if c.rim == RimMotif {
					for _, l := range all {
						for _, x := range l.pts {
							edge = math.Max(edge, cmplx.Abs(x)/s.Scale)
						}
					}
				}
				for k := range 3600 {
					full = math.Max(full, apartBy(cmplx.Rect(edge, 2*math.Pi*float64(k)/3600), o))
				}
			}
			if math.Abs(s.Grade.Full-full) > 1e-3 {
				t.Errorf("full height at a distance of %g, want %g", s.Grade.Full, full)
			}
			height := func(x complex128) float64 {
				u := math.Min(1, apartBy(x/complex(s.Scale, 0), o)/full)
				if c.grade.Order == OrderDown {
					u = 1 - u
				}
				return low + (high-low)*u
			}
			sp := Sphere{R: s.Bowl.Design}
			clip, edge := sp.Radial(s.Clip*s.Scale), sp.R*math.Pi/2
			top := edge - s.Bowl.Band
			lines, frames, least, most := 0, 0, math.Inf(1), 0.0
			probeShell(t, s, q, func(p shellProbe) {
				want := c.floor
				held := p.x * complex(s.Clip*s.Scale/cmplx.Abs(p.x), 0)
				switch {
				case s.Clip > 0 && p.rho > clip && c.floor == 0:
					u := math.Max(0, (p.rho-top)/(edge-top))
					want = height(held)*(1-u) + s.Bowl.Lip*u
					frames++
				case s.Clip > 0 && p.rho > clip && p.rho < clip+q.Design.Line-0.06:
					want += height(held)
					frames++
				case s.Clip > 0 && p.rho > clip && p.rho < clip+q.Design.Line+0.06:
					return
				case s.Clip > 0 && p.rho > clip, len(p.on) == 0:
					if p.rho > top && c.floor > 0 {
						want += (s.Bowl.Lip - c.floor) * (p.rho - top) / (edge - top)
					}
				default:
					want += height(p.x)
					lines++
					least, most = math.Min(least, want), math.Max(most, want)
				}
				if math.Abs(p.high-want) > 0.03 {
					t.Fatalf("%.4f mm out at %.4f, %.2f mm from the pole under %d lines, want %.4f", p.high, p.x, p.rho, len(p.on), want)
				}
			})
			if lines < 3000 || c.rim != RimMotif && frames < 100 || most-least < 2 {
				t.Errorf("%d places on lines, %d on the frame, from %g to %g mm", lines, frames, least, most)
			}
			if c.floor > 0 && math.Abs(s.Grade.Low-least) > 0.1 {
				t.Errorf("the report's lowest top is %g mm, the lowest read %g", s.Grade.Low, least)
			}
		})
	}
}

// By tile the lines of a bowl stand in level steps out from the shell, each as
// thick as asked: a motif by its tile, a side by the earlier of its two, the
// higher over its whole width where two cross, and the band low.
func TestGradedBowlByTile(t *testing.T) {
	for _, c := range []struct {
		tiling, rim, lines string
		floor              float64
		iso                *engine.LaceIsometry
		grade              Grade
		foot               float64
	}{
		{"7,3", RimMotif, "", 1.6, nil, Grade{By: GradeGeneration, Order: OrderUp}, 0},
		{"7,3", RimClean, "", 0, &movedRose, Grade{By: GradeGeneration, Order: OrderDown}, 30},
		{"5,4", RimCrop, LinesBoth, 1.6, &movedRose, Grade{By: GradeNeighbors, Order: OrderUp, Layers: 8}, 24},
		{"5,4", RimCrop, "", 0, nil, Grade{By: GradeNeighbors, Order: OrderDown, Layers: 8}, 0},
	} {
		t.Run(fmt.Sprint(c.tiling, c.rim, c.grade.By, c.grade.Order), func(t *testing.T) {
			lace := starLace(4, 1000)
			lace.Tiling, lace.Isometry = c.tiling, c.iso
			q := gradedBowl(lace, 90, c.rim, c.floor, c.grade)
			q.Lines, q.Foot = c.lines, c.foot
			s := buildLace(t, q)
			required(t, s)
			soundMesh(t, s.Solid)
			r, err := engine.ComputeLace(q.Lace)
			if err != nil {
				t.Fatal(err)
			}
			steps := stepsAcross(&r)
			low, step := q.Design.Relief, float64(q.Grade.Layers)*q.Profile.LayerHeight
			last := 0
			for _, g := range s.Grade.Generations {
				if g.Tiles > 0 {
					last = g.Generation
				}
			}
			top := func(l laceLine) float64 {
				switch {
				case c.grade.By == GradeNeighbors:
					if l.side || (steps[l.tile]%2 != 0) != (c.grade.Order == OrderUp) {
						return low
					}
					return low + step
				case steps[l.tile] > last:
					return low
				case c.grade.Order == OrderDown:
					return low + step*float64(last-steps[l.tile])
				}
				return low + step*float64(steps[l.tile])
			}
			heights := map[string]int{}
			sp := Sphere{R: s.Bowl.Design}
			clip, edge := sp.Radial(s.Clip*s.Scale), sp.R*math.Pi/2
			worst := 0.0
			probeShell(t, s, q, func(p shellProbe) {
				want := c.floor
				switch {
				case s.Clip > 0 && p.rho > clip:
					if c.floor > 0 || p.rho > edge-s.Bowl.Band {
						return
					}
					want = low
				case len(p.on) > 0:
					h := 0.0
					for _, l := range p.on {
						if !shellPrints(s, q, l) {
							h = math.Max(h, low)
							continue
						}
						h = math.Max(h, top(l))
					}
					want += h
					heights[fmt.Sprintf("%.2f", h)]++
				case p.rho > edge-s.Bowl.Band:
					return
				}
				worst = math.Max(worst, math.Abs(p.high-want))
				if math.Abs(p.high-want) > BowlChord+2e-3 {
					t.Fatalf("%.4f mm out at %.4f, %.2f mm from the pole under %d lines, want %.4f", p.high, p.x, p.rho, len(p.on), want)
				}
			})
			if len(heights) < 2 {
				t.Errorf("heights %v", heights)
			}
			// The lip lies on the bed exactly, all around.
			for i := 2; i < len(s.Solid.V); i += 3 {
				if z := s.Solid.V[i]; z > 0 && z < 0.01 && c.foot == 0 {
					t.Fatalf("a point %g mm off the bed", z)
				}
			}
			if s.Grade.Landings != nil {
				t.Error("a bowl's steps are listed as printed layers")
			}
			for _, k := range s.Checks {
				if slices.Contains([]string{"layers-peak", "landings", "landing-heights", "landing-rise"}, k.ID) {
					t.Errorf("a bowl's steps are checked against printed layers: %+v", k)
				}
			}
		})
	}
}

// shellPrints is prints, measured on the design sphere.
func shellPrints(s *LaceSolid, q LaceSolidRequest, l laceLine) bool {
	sp, near := Sphere{R: s.Bowl.Design}, math.Inf(1)
	for _, x := range l.pts {
		near = math.Min(near, sp.Radial(cmplx.Abs(x)))
	}
	return s.Clip == 0 || sp.Radial(s.Clip*s.Scale)-(near-q.Design.Line/2) >= q.Profile.XYDetail+s.Grid-1e-3
}

// overhanging measures a bowl's sides from its mesh alone, those that stand well off
// the shell and off its lines' tops: the area that faces down past limit by more
// than a degree as it stands, and the area of the tops.
func overhanging(s *LaceSolid, limit float64) (steep, tops float64) {
	b, m := s.Bowl, s.Solid
	center, crown := vec3{0, 0, b.turn}, vec3{0, 0, 1}
	if b.Stand == StandFoot {
		crown = vec3{0, 0, -1}
	}
	for i := 0; i < len(m.T); i += 3 {
		p, q, r := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		c := p.add(q).add(r).mul(1.0 / 3).sub(center)
		d := c.norm()
		n := q.sub(p).cross(r.sub(p))
		area := n.norm()
		if d < b.Design+0.05 || angle(c.mul(1/d), crown) > math.Pi/2-b.Band/b.Design || !(area > 0) {
			continue
		}
		switch out := n.dot(c) / area / d; {
		case out > 0.9 && d > b.Design+0.9:
			tops += area / 2
		case out < 0.9 && -n[2]/area > math.Sin(limit+math.Pi/180):
			steep += area / 2
		}
	}
	return
}

// An overhang limit slopes each side of a graded bowl by that side's own height,
// so that what it leaves facing down is little beside the upright bowl's: where
// gaps leave no room, and by tile the wall of a line over a lower one. The tops
// stay as they were, and it stays one sound body with its gaps open.
func TestGradedBowlSlopes(t *testing.T) {
	const deg = math.Pi / 180
	for _, c := range []struct {
		name   string
		tiling string
		rim    string
		floor  float64
		stand  string
		grade  Grade
		left   float64
	}{
		{"distance", "7,3", RimMotif, 1.6, StandLip, Grade{By: GradeDistance, Order: OrderUp, High: 3}, 0.75},
		{"distance, open", "5,4", RimClean, 0, StandLip, Grade{By: GradeDistance, Order: OrderUp, High: 3.5}, 0.6},
		{"generation", "7,3", RimMotif, 1.6, StandLip, Grade{By: GradeGeneration, Order: OrderDown, Layers: 4}, 0.7},
		{"neighbors", "5,4", RimCrop, 1.6, StandLip, Grade{By: GradeNeighbors, Order: OrderUp, Layers: 6}, 0.7},
		{"neighbors, open", "5,4", RimCrop, 0, StandFoot, Grade{By: GradeNeighbors, Order: OrderDown, Layers: 6}, 1.6},
	} {
		t.Run(c.name, func(t *testing.T) {
			lace := starLace(3, 1000)
			lace.Tiling = c.tiling
			q := gradedBowl(lace, 90, c.rim, c.floor, c.grade)
			if c.stand == StandFoot {
				q.Foot, q.Stand = 30, c.stand
			}
			upright := buildLace(t, q)
			q.Slope = 45
			s := buildLace(t, q)
			required(t, s)
			soundMesh(t, s.Solid)
			steep0, tops0 := overhanging(upright, 45*deg)
			steep, tops := overhanging(s, 45*deg)
			t.Logf("%.0f of %.0f mm² still steep, the report says %.0f; tops %.0f and %.0f; %d sides limited; %d triangles", steep, steep0, s.Bowl.Overhang, tops, tops0, len(s.Bowl.Limited)/3, s.Stats.Triangles)
			if steep > c.left*steep0 {
				t.Errorf("%.0f mm² of sides face down past the limit, upright %.0f", steep, steep0)
			}
			if math.Abs(tops/tops0-1) > 0.02 {
				t.Errorf("the tops are %.0f mm², upright %.0f", tops, tops0)
			}
			if s.Mesh.Volume <= upright.Mesh.Volume {
				t.Error("the slope took material away")
			}
			if math.Abs(s.Bowl.Overhang-steep) > 0.05*steep+2 {
				t.Errorf("the report finds %.1f mm² overhanging, this %.1f", s.Bowl.Overhang, steep)
			}
			if s.Grade.High != upright.Grade.High || s.Grade.Low != upright.Grade.Low {
				t.Errorf("tops from %g to %g mm, upright %g to %g", s.Grade.Low, s.Grade.High, upright.Grade.Low, upright.Grade.High)
			}
		})
	}
}

// Mouth down, a lace that falls steeply from its crown turns its own tops toward
// the bed, and openwork cut where it stands higher than its lip narrows to it.
// Both are said, with what would mend them, and neither where there is none.
func TestGradedBowlSaysWhatOverhangs(t *testing.T) {
	note := func(s *LaceSolid, id string) *CheckItem {
		for i, c := range s.Checks {
			if c.ID == id {
				return &s.Checks[i]
			}
		}
		return nil
	}
	// A peak on the bowl's side, about a tile moved most of the way there.
	lace := starLace(3, 1000)
	lace.Isometry = &engine.LaceIsometry{Offset: 0.45}
	q := gradedBowl(lace, 90, RimCrop, 1.6, Grade{By: GradeDistance, Order: OrderDown, High: 24, Full: 0.8})
	s := buildLace(t, q)
	required(t, s)
	c := note(s, "tops-down")
	if c == nil || c.Status != StatusWarn || c.Required || c.Value < 20 {
		t.Fatalf("a peak on the side: %+v", c)
	}
	// The same area from the file: faces turned out from the shell, and down.
	area := 0.0
	m := s.Solid
	for i := 0; i < len(m.T); i += 3 {
		a, b, d := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		mid, n := a.add(b).add(d).mul(1.0/3), b.sub(a).cross(d.sub(a))
		if l := n.norm(); l > 0 && mid.norm() > s.Bowl.Design+1.1 && n.dot(mid)/l/mid.norm() > 0.1 && -n[2]/l > math.Sqrt2/2 {
			area += l / 2
		}
	}
	if math.Abs(c.Value/area-1) > 0.05 {
		t.Errorf("tops facing down over %.1f mm², measured %.1f", c.Value, area)
	}
	q.Grade.Order = OrderUp
	if c := note(buildLace(t, q), "tops-down"); c != nil {
		t.Errorf("a hollow there: %+v", c)
	}

	lace.Isometry = &movedRose
	q = gradedBowl(lace, 90, RimCrop, 0, Grade{By: GradeDistance, Order: OrderDown})
	s = buildLace(t, q)
	c = note(s, "band-narrows")
	if c == nil || c.Status != StatusWarn || math.Abs(c.Value-s.Grade.FrameTo) > 1e-9 || c.Limit != s.Bowl.Lip || s.Bowl.Lip != 2 {
		t.Fatalf("a band from %g mm to a lip of %g: %+v", s.Grade.FrameTo, s.Bowl.Lip, c)
	}
	q.Lip = math.Ceil(s.Grade.FrameTo)
	if s = buildLace(t, q); note(s, "band-narrows") != nil {
		t.Errorf("a lip of %g mm", q.Lip)
	}
}

// Automatic, openwork's lip is as wide as the band where the lace's edge would
// lie at infinity: the high rise, or climbing down the low one. A lip narrower
// than that, or a bowl too small for it, is refused by its field.
func TestGradedBowlLip(t *testing.T) {
	up := Grade{By: GradeDistance, Order: OrderUp, High: 6}
	for _, c := range []struct {
		floor float64
		grade Grade
		want  float64
	}{
		{0, up, 6}, {0, Grade{By: GradeDistance, Order: OrderDown}, 2}, {0, Grade{By: GradeGeneration, Order: OrderUp}, 2}, {1.6, up, 2},
	} {
		if s := buildLace(t, gradedBowl(starLace(2, 1000), 60, RimClean, c.floor, c.grade)); s.Bowl.Lip != c.want || s.Bowl.Footprint != 60 {
			t.Errorf("%+v over a %g mm floor: a lip of %g mm, %g across", c.grade, c.floor, s.Bowl.Lip, s.Bowl.Footprint)
		}
	}
	for field, edit := range map[string]func(*LaceSolidRequest){
		"lip":              func(q *LaceSolidRequest) { q.Lip = 4 },
		"diameter":         func(q *LaceSolidRequest) { q.Grade.High = 36 },
		"grade.high":       func(q *LaceSolidRequest) { q.Grade.High = 2 },
		"design.treatment": func(q *LaceSolidRequest) { q.Design.Treatment = Recessed },
		"design.faceDown":  func(q *LaceSolidRequest) { q.Design.FaceDown = true },
	} {
		q := gradedBowl(starLace(2, 1000), 80, RimClean, 0, up)
		edit(&q)
		_, err := BuildLaceSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != field {
			t.Errorf("%s: %v", field, err)
		}
	}
	// A cone too steep to follow is refused by its field.
	q := gradedBowl(starLace(3, 1000), 120, RimCrop, 1.6, Grade{By: GradeDistance, Order: OrderUp, High: 200, Full: 0.1})
	q.Lace.Motif, q.Lace.Size = "petals", 0.6
	var fe *FieldError
	if _, err := BuildLaceSolid(q, DefaultLimits); !errors.As(err, &fe) || fe.Field != "grade.high" {
		t.Errorf("a needle: %v", err)
	}
}

// A graded bowl's settings rebuild it, its automatic distance and lip as numbers.
func TestGradedBowlSettingsReproduceThePackage(t *testing.T) {
	for _, g := range []Grade{{By: GradeDistance, Order: OrderUp}, {By: GradeGeneration, Order: OrderDown}} {
		lace := starLace(2, 1000)
		lace.Isometry = &movedRose
		q := gradedBowl(lace, 60, RimClean, 0, g)
		q.Slope, q.Foot = 50, 20
		s := buildLace(t, q)
		_, info, err := Read3MF(s.Package)
		if err != nil {
			t.Fatal(err)
		}
		again, err := ParseLaceSolidRequest([]byte(info.Settings))
		if err != nil {
			t.Fatal(err)
		}
		if r := buildLace(t, again); string(r.Package) != string(s.Package) {
			t.Errorf("%s: the recorded settings build a different package", info.Title)
		}
	}
}

// Walls that stand far out lean every way about a bowl, and their triangles' boxes
// overlap: under the ceilings the app builds with, the check still finishes.
func TestGradedBowlFinishesItsCheck(t *testing.T) {
	lace := starLace(3, 1000)
	lace.Motif, lace.Size = "petals", 0.6
	q := gradedBowl(lace, 120, RimCrop, 1.6, Grade{By: GradeDistance, Order: OrderUp, High: 40, Full: 0.3})
	s, err := BuildLaceSolid(q, LimitsFor(q))
	if err != nil {
		t.Fatal(err)
	}
	required(t, s)
	if s.Mesh.PairTests <= BowlLimits.PairTests {
		t.Errorf("only %d pairs: the fixture no longer passes a uniform bowl's ceiling", s.Mesh.PairTests)
	}
	q.Grade = nil
	if LimitsFor(q) != BowlLimits {
		t.Error("a uniform bowl's ceilings moved")
	}
}

// What a rim leaves of a tall line beside it is judged by its width on the bowl,
// where a grid step near the lip is worth little more than half of one at the
// pole: a strip under the finest wall is thin there, and one over it is not.
func TestGradedBowlThinPiecesNearTheLip(t *testing.T) {
	sp := &Sphere{R: 57}
	const cut = 80.0 // geodesic, of the quarter meridian's 89.5
	for _, c := range []struct {
		width float64
		thin  bool
	}{{0.42, true}, {1.15, false}} {
		plan := ringPlan(sp, 2, cut-c.width+1)
		plan.Clip, plan.Frame, plan.Outer = cut, 2, cut+2
		g, err := Sample(plan, 0.2, 2, BowlLimits)
		if err != nil {
			t.Fatal(err)
		}
		climbs := make([]climbStroke, len(plan.Strokes))
		for k := range plan.Strokes {
			image := sp.arc(plan.Strokes[k])
			climbs[k] = climbStroke{a: plan.Strokes[k].A, b: plan.Strokes[k].B, s0: 1, s1: 1, arc: &plan.Strokes[k], on: sp, image: &image}
		}
		field := newClimbField(climbs, 1, cut, 2*sp.R, 1, true, cut+2, 1.6, 1, 3, 0, shellLevels(2, 1.6, 1, 3, DefaultProfiles()[0]))
		field.stand(g)
		if at, _ := field.fins(g, 0.84); (len(at) > 0) != c.thin {
			t.Errorf("a strip %g mm wide: %d thin pieces", c.width, len(at))
		}
	}
}

// Crossings of a foot's plane nearer than a needle's length are one: this cut left
// a triangle of no area. A tall side's slope is a fan of needles, whose long sides
// are split together: one split alone bent through the needle beside it. And where
// a line's edge crosses the crease full height begins at, the top's points crowded
// up to that edge, which bent past them.
func TestGradedBowlFootLeavesNoNeedle(t *testing.T) {
	lace := starLace(4, 1000)
	lace.Tiling, lace.Isometry = "5,4", &engine.LaceIsometry{Offset: 0.2, Direction: 0.6}
	q := gradedBowl(lace, 110, RimClean, 1.6, Grade{By: GradeDistance, Order: OrderUp, High: 6})
	q.Foot, q.Slope, q.Stand = 26, 43, StandFoot
	required(t, buildLace(t, q))

	lace.Isometry = &engine.LaceIsometry{Offset: 0.3188, Direction: 1.5467, Rotation: 4.5038}
	q = gradedBowl(lace, 120, RimCrop, 0, Grade{By: GradeDistance, Order: OrderUp, High: 11.3})
	q.Lines, q.Clip, q.Slope = LinesSides, 0.882, 54
	required(t, buildLace(t, q))

	lace.Tiling, lace.Isometry = "4,5", &engine.LaceIsometry{Offset: 0.1885, Direction: 4.752, Rotation: 2.4175}
	q = gradedBowl(lace, 70, RimMotif, 2.4, Grade{By: GradeDistance, Order: OrderUp, High: 12})
	q.Lines = LinesSides
	required(t, buildLace(t, q))
}

// A side leans by its own height, not the greatest: a ring of lines that stand
// 1 mm beside others of 3 takes the foot a 1 mm relief would, and never reaches
// more than twice that, however much more it needs.
func TestGradedBowlSidesLeanByTheirOwnHeight(t *testing.T) {
	sp := Sphere{R: 40}
	ring := sp.R * 80 * math.Pi / 180
	p := ringPlan(&sp, 2, ring)
	g, err := Sample(p, 0.1, 8, BowlLimits)
	if err != nil {
		t.Fatal(err)
	}
	top, err := g.Contour(BowlLimits)
	if err != nil {
		t.Fatal(err)
	}
	foot := func(limit float64, sl func(*Slope)) float64 {
		s := bowlSlope(sp, true, StandLip, limit*math.Pi/180, 1, 0.2)
		s.Most = slopeMost
		sl(&s)
		gb := *g
		gb.F, _ = g.SlopeFoot(top, s)
		c, err := gb.Contour(BowlLimits)
		if err != nil {
			t.Fatal(err)
		}
		e := edges(&sp, c)
		return e[len(e)-1][1] - ring - 1
	}
	own := func(s *Slope) { s.Rise, s.Most, s.Rises = 3, 6, func(_, _ complex128) float64 { return 1 } }
	if a, b := foot(45, func(*Slope) {}), foot(45, own); math.Abs(a-b) > 1e-9 || a < 0.5 {
		t.Errorf("a 1 mm side reaches out %g mm among taller ones, %g alone", b, a)
	}
	if far := foot(20, own); far > 2+0.05 || far < 1.8 {
		t.Errorf("a 1 mm side reaches out %g mm", far)
	}
}

// Every mark the drawing makes lies on the bowl itself, whatever its band widens or
// narrows to, and the lip's own edge, which stands on the bed, is no side left
// overhanging.
func TestBowlMarksLieOnTheBowl(t *testing.T) {
	for _, c := range []struct {
		name  string
		stand string
		iso   *engine.LaceIsometry
		grade *Grade
	}{
		{"one height", StandLip, nil, nil},
		{"rising to a wider lip", StandLip, nil, &Grade{By: GradeDistance, Order: OrderUp, High: 6}},
		{"falling to a narrower lip", StandLip, &movedRose, &Grade{By: GradeDistance, Order: OrderDown, High: 6}},
		{"by generation, on a foot", StandFoot, nil, &Grade{By: GradeGeneration, Order: OrderUp, Layers: 4}},
	} {
		lace := starLace(3, 1000)
		lace.Isometry = c.iso
		q := gradedBowl(lace, 80, RimCrop, 0, Grade{By: GradeDistance, Order: OrderUp})
		q.Grade, q.Slope = c.grade, 40
		if c.stand == StandFoot {
			q.Foot, q.Stand = 24, c.stand
		}
		s := buildLace(t, q)
		m, b := s.Solid, s.Bowl
		cell := func(p vec3) [3]int {
			return [3]int{int(math.Floor(p[0])), int(math.Floor(p[1])), int(math.Floor(p[2]))}
		}
		near := map[[3]int][]vec3{}
		for i := range int32(len(m.V) / 3) {
			near[cell(m.vertex(i))] = append(near[cell(m.vertex(i))], m.vertex(i))
		}
		from := func(p vec3) float64 {
			least, k := math.Inf(1), cell(p)
			for x := -1; x <= 1; x++ {
				for y := -1; y <= 1; y++ {
					for z := -1; z <= 1; z++ {
						for _, v := range near[[3]int{k[0] + x, k[1] + y, k[2] + z}] {
							least = math.Min(least, v.sub(p).norm())
						}
					}
				}
			}
			return least
		}
		marks := 0
		for i := 0; i+2 < len(b.Limited); i += 3 {
			p := vec3{b.Limited[i], b.Limited[i+1], b.Limited[i+2]}
			if p[2] < -1e-9 {
				t.Fatalf("%s: a mark at %.3f lies under the bed", c.name, p)
			}
			if b.Stand == StandFoot && p[2] < 0.05 {
				continue // on the foot's flat, where the cut leaves few points
			}
			marks++
			if d := from(p); d > 0.1 { // half a grid step
				t.Fatalf("%s: a mark at %.3f lies %.3f mm off the bowl", c.name, p, d)
			}
			if b.Stand == StandLip && p[2] < 0.05 {
				t.Fatalf("%s: the lip's edge at %.3f is marked as overhanging", c.name, p)
			}
		}
		if marks < 50 {
			t.Errorf("%s: %d marks", c.name, marks)
		}
	}
}

// TestGradedBowlReport is run by hand for the PR, not asserted on:
//
//	GRADE_OUT=<dir> go test ./physical -run TestGradedBowlReport -v
//
// It writes graded bowls, and uniform ones as thick, for scripts/climb-slices.mjs,
// and prints what each cost and what its checks say.
func TestGradedBowlReport(t *testing.T) {
	out := os.Getenv("GRADE_OUT")
	if out == "" {
		t.Skip("set GRADE_OUT")
	}
	for _, c := range []struct {
		name, tiling, rim string
		floor             float64
		foot, slope       float64
		grade             *Grade
	}{
		{"uniform-open", "7,3", RimCrop, 0, 0, 0, nil},
		{"distance-open", "7,3", RimCrop, 0, 0, 0, &Grade{By: GradeDistance, Order: OrderUp, High: 5}},
		{"distance-open-sloped", "7,3", RimCrop, 0, 0, 50, &Grade{By: GradeDistance, Order: OrderUp, High: 5}},
		{"distance-down-sloped", "7,3", RimClean, 1.6, 0, 50, &Grade{By: GradeDistance, Order: OrderDown, High: 5}},
		{"generation-foot-sloped", "7,3", RimCrop, 1.6, 40, 50, &Grade{By: GradeGeneration, Order: OrderUp, Layers: 4}},
		{"neighbors-sloped", "5,4", RimCrop, 1.6, 0, 50, &Grade{By: GradeNeighbors, Order: OrderUp, Layers: 8}},
		{"uniform-sloped", "5,4", RimCrop, 1.6, 0, 50, nil},
	} {
		lace := starLace(4, 1000)
		lace.Tiling = c.tiling
		g := Grade{By: GradeDistance, Order: OrderUp}
		if c.grade != nil {
			g = *c.grade
		}
		q := gradedBowl(lace, 120, c.rim, c.floor, g)
		if c.grade == nil {
			q.Grade = nil
		}
		if q.Foot = c.foot; c.foot > 0 {
			q.Stand = StandFoot
		}
		q.Slope = c.slope
		start := time.Now()
		s, err := BuildLaceSolid(q, BowlLimits)
		if err != nil {
			t.Fatal(err)
		}
		fmt.Printf("%-24s validated %v, %d triangles, %.0f mm³, %.1f s\n", c.name, s.Validated, len(s.Solid.T)/3, s.Mesh.Volume, time.Since(start).Seconds())
		for _, k := range s.Checks {
			if k.Status != StatusPass {
				fmt.Printf("    %s: %s\n", k.Label, k.Detail)
			}
		}
		if err := os.WriteFile(filepath.Join(out, c.name+".3mf"), s.Package, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
