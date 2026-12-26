package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine"
)

// graded is a lace disk whose heights are read by one of the three readings,
// 1 mm above a 1.6 mm floor at the low end.
func graded(q engine.LaceRequest, diameter float64, rim string, g Grade) LaceSolidRequest {
	r := solidRequest(q, diameter, 2, Raised, rim)
	r.Design.Relief = 1
	if g.By == GradeDistance && g.High == 0 {
		g.High = 6
	}
	if g.By != GradeDistance && g.Layers == 0 {
		g.Layers = 4
	}
	r.Grade = &g
	return r
}

// laceLine is a tile's line in millimeters as points along it, for distances that
// share nothing with the solid's own.
type laceLine struct {
	pts  []complex128
	tile int
	side bool
}

func (l laceLine) from(x complex128) float64 {
	d := math.Inf(1)
	for i := 1; i < len(l.pts); i++ {
		a, b := l.pts[i-1], l.pts[i]
		e := b - a
		u := real((x-a)*cmplx.Conj(e)) / real(e*cmplx.Conj(e))
		d = math.Min(d, cmplx.Abs(x-a-complex(math.Max(0, math.Min(1, u)), 0)*e))
	}
	return d
}

// spans are the lines of the tiles a plaque kept, from the engine's patch.
func spans(t *testing.T, s *LaceSolid, q LaceSolidRequest) ([]laceLine, engine.LaceResult) {
	t.Helper()
	r, err := engine.ComputeLace(q.Lace)
	if err != nil {
		t.Fatal(err)
	}
	mm := func(v engine.Vec) complex128 { return complex(v.X*s.Scale, v.Y*s.Scale) }
	along := func(a, b, c complex128, straight bool) []complex128 {
		const n = 48
		out := make([]complex128, n+1)
		turn := 0.0
		if !straight {
			turn = cmplx.Phase((b - c) / (a - c))
		}
		for k := range out {
			u := float64(k) / n
			if straight {
				out[k] = a + complex(u, 0)*(b-a)
			} else {
				out[k] = c + (a-c)*cmplx.Rect(1, u*turn)
			}
		}
		return out
	}
	var out []laceLine
	n := len(r.Center)
	per, p := len(r.ArcStart)/n, len(r.Sides)/n
	for _, i := range s.Cutoff.Tiles {
		if q.Lines != LinesSides {
			for k := per * i; k < per*(i+1); k++ {
				out = append(out, laceLine{along(mm(r.ArcStart[k]), mm(r.ArcEnd[k]), mm(r.ArcCenter[k]), r.ArcStraight[k]), i, false})
			}
		}
		if q.Lines == LinesSides || q.Lines == LinesBoth {
			for _, v := range r.Sides[p*i : p*(i+1)] {
				e := int(v)
				out = append(out, laceLine{along(mm(r.Vertex[int(r.EdgeA[e])]), mm(r.Vertex[int(r.EdgeB[e])]), mm(r.EdgeCenter[e]), r.EdgeStraight[e]), i, true})
			}
		}
	}
	return out, r
}

// apartBy is the disk's distance by its other formula, arcosh.
func apartBy(z, w complex128) float64 {
	sq := func(v complex128) float64 { return real(v)*real(v) + imag(v)*imag(v) }
	if sq(z) >= 1 {
		return math.Inf(1)
	}
	return math.Acosh(1 + 2*sq(z-w)/((1-sq(z))*(1-sq(w))))
}

// readTops reads a saved solid's top at places on no grid of the build's.
func readTops(t *testing.T, s *LaceSolid, visit func(x complex128, z float64)) {
	t.Helper()
	m, _, err := Read3MF(s.Package)
	if err != nil {
		t.Fatal(err)
	}
	const h = 0.6113
	n := int(2*s.Radius/h) | 1
	got := surface(m, h, n)
	for j := range n {
		for i := range n {
			if x := complex((float64(i)-float64(n-1)/2)*h, (float64(j)-float64(n-1)/2)*h); cmplx.Abs(x) < s.Radius-0.3 {
				visit(x, got[j*n+i])
			}
		}
	}
}

var movedRose = engine.LaceIsometry{Offset: 0.35, Direction: 0.6, Rotation: 0.4}

// By distance the top of every line and of the frame stands by the distance
// from the reference to the very point below it, whichever line that is: from
// the first tile's center, carried where the isometry takes it, or from the
// disk's own, both ways up, over a floor and open.
func TestGradeByDistance(t *testing.T) {
	for _, c := range []struct {
		name   string
		iso    *engine.LaceIsometry
		grade  Grade
		rim    string
		floor  float64
		lines  string
		tiling string
	}{
		{"centered", nil, Grade{By: GradeDistance, Order: OrderUp}, RimMotif, 1.6, "", "7,3"},
		{"centered, reversed", nil, Grade{By: GradeDistance, Order: OrderDown}, RimClean, 1.6, LinesSides, "5,4"},
		{"moved", &movedRose, Grade{By: GradeDistance, Order: OrderUp}, RimClean, 1.6, "", "7,3"},
		{"moved, from the disk", &movedRose, Grade{By: GradeDistance, Order: OrderUp, From: FromDisk}, RimClean, 1.6, "", "7,3"},
		{"moved, open", &movedRose, Grade{By: GradeDistance, Order: OrderDown}, RimCrop, 0, LinesSides, "7,3"},
		{"held", nil, Grade{By: GradeDistance, Order: OrderUp, Full: 1.2}, RimClean, 0, "", "7,3"},
	} {
		t.Run(c.name, func(t *testing.T) {
			lace := starLace(4, 1000)
			lace.Tiling, lace.Isometry = c.tiling, c.iso
			q := graded(lace, 120, c.rim, c.grade)
			q.Design.Floor, q.Lines, q.Design.Simplify = c.floor, c.lines, true
			if c.rim == RimCrop {
				q.Clip = 0.8
			}
			s := buildLace(t, q)
			required(t, s)
			var o complex128
			if c.iso != nil && c.grade.From == "" {
				a := cmplx.Rect(c.iso.Offset, c.iso.Direction)
				o = -a * cmplx.Rect(1, c.iso.Rotation)
			}
			all, _ := spans(t, s, q)
			// Automatic, full height is where the lace ends: across the clip
			// circle, or the one through the farthest line of whole tiles.
			full := c.grade.Full
			if full == 0 {
				edge := s.Clip
				if edge == 0 {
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
			at := s.Grade.At
			if r := complex(at[0], at[1]) / complex(s.Scale, 0); cmplx.Abs(r-o) > 1e-9 {
				t.Errorf("measured from %v, want %v", r, o)
			}
			on, worst, low, high := 0, 0.0, math.Inf(1), 0.0
			readTops(t, s, func(x complex128, z float64) {
				if z <= c.floor+1e-9 {
					return // the floor, or the bed through an opening
				}
				u := math.Min(1, apartBy(x/complex(s.Scale, 0), o)/full)
				if c.grade.Order == OrderDown {
					u = 1 - u
				}
				on++
				worst = math.Max(worst, math.Abs(z-(c.floor+1+5*u)))
				low, high = math.Min(low, z), math.Max(high, z)
			})
			if on < 5000 || worst > gradeChord+2e-3 {
				t.Errorf("%d places, up to %.4f mm from their distance", on, worst)
			}
			if high-low < 3 {
				t.Errorf("heights only from %g to %g", low, high)
			}
			// The distances around the edge, and what the frame makes of them.
			if s.Clip > 0 {
				near, far := math.Inf(1), 0.0
				for k := range 3600 {
					d := apartBy(cmplx.Rect(s.Clip, 2*math.Pi*float64(k)/3600), o)
					near, far = math.Min(near, d), math.Max(far, d)
				}
				if e := s.Grade.Edge; math.Abs(e[0]-near) > 1e-3 || math.Abs(e[1]-far) > 1e-3 {
					t.Errorf("an edge from %g to %g away, want %g to %g", e[0], e[1], near, far)
				}
				ends := [2]float64{math.Min(1, near/full), math.Min(1, far/full)}
				if c.grade.Order == OrderDown {
					ends = [2]float64{1 - ends[1], 1 - ends[0]}
				}
				if math.Abs(s.Grade.Frame-(c.floor+1+5*ends[0])) > 5e-3 || math.Abs(s.Grade.FrameTo-(c.floor+1+5*ends[1])) > 5e-3 {
					t.Errorf("a frame from %g to %g mm", s.Grade.Frame, s.Grade.FrameTo)
				}
			}
			if s.Grade.Chord > gradeChord || s.Grade.Low > low+1e-9 || s.Grade.High < high-1e-9 {
				t.Errorf("report %+v against %g to %g", s.Grade, low, high)
			}
		})
	}
}

// prints says whether a rim leaves more of a line than the finest wall.
func prints(s *LaceSolid, q LaceSolidRequest, l laceLine) bool {
	near := math.Inf(1)
	for _, x := range l.pts {
		near = math.Min(near, cmplx.Abs(x))
	}
	return s.Clip == 0 || s.Clip*s.Scale-(near-q.Design.Line/2) >= q.Profile.XYDetail+s.Grid-1e-3
}

// byTile compares every place on the lines with the highest of the bands
// there by an independent distance, and every opening with the floor.
func byTile(t *testing.T, s *LaceSolid, q LaceSolidRequest, top func(l laceLine, r *engine.LaceResult) float64) {
	t.Helper()
	all, r := spans(t, s, q)
	// What the rim leaves of a line no wider than the finest wall, and a grid
	// step, stands with the frame.
	scraps := make([]bool, len(all))
	for k, l := range all {
		scraps[k] = !prints(s, q, l)
	}
	probes, over := 0, 0
	removed := map[[2]int]bool{}
	note := func(x complex128) {
		for _, d := range [9]complex128{0, 1, -1, 1i, -1i, 1 + 1i, 1 - 1i, -1 + 1i, -1 - 1i} {
			removed[[2]int{int(math.Floor(real(x + d))), int(math.Floor(imag(x + d)))}] = true
		}
	}
	for i := 0; i < len(s.SimplifiedAt); i += 2 {
		note(complex(s.SimplifiedAt[i], s.SimplifiedAt[i+1]))
	}
	for i := 0; i < len(s.Grade.LoweredAt); i += 2 {
		note(complex(s.Grade.LoweredAt[i], s.Grade.LoweredAt[i+1]))
	}
	heights := map[float64]int{}
	readTops(t, s, func(x complex128, z float64) {
		want, clear, on := 0.0, math.Inf(1), 0
		for k, l := range all {
			// Within a line's reach of any of its points, or it is too far.
			if cmplx.Abs(x-l.pts[24]) > cmplx.Abs(l.pts[0]-l.pts[48])+3 {
				continue
			}
			d := l.from(x) - q.Design.Line/2
			clear = math.Min(clear, math.Abs(d))
			if d <= 0 {
				z := s.Grade.Frame
				if !scraps[k] {
					z = top(l, &r)
				}
				want, on = math.Max(want, z), on+1
			}
		}
		at := cmplx.Abs(x)
		if s.Clip > 0 && math.Abs(at-s.Clip*s.Scale) < 0.3 || clear < 0.05 {
			return
		}
		if s.Clip > 0 && at > s.Clip*s.Scale {
			// The frame stands low, and past it lies the plain border.
			if math.Abs(z-s.Grade.Frame) > 1e-6 && math.Abs(z-s.Levels.Rest) > 1e-6 {
				t.Fatalf("the frame is %.4f mm high at %.2f", z, x)
			}
			return
		}
		if on == 0 {
			return // an opening, or a corner removal filled
		}
		if removed[[2]int{int(math.Floor(real(x))), int(math.Floor(imag(x)))}] {
			return // a tip removal took, or a sliver it lowered
		}
		if probes++; on > 1 {
			over++
		}
		heights[want]++
		if math.Abs(z-want) > 1e-6 {
			t.Fatalf("%.4f mm high at %.2f under %d lines, want %.4f", z, x, on, want)
		}
	})
	if probes < 4000 || over < 100 || len(heights) < 2 {
		t.Errorf("%d places, %d on two lines, at heights %v", probes, over, heights)
	}
}

// steps from the first tile across declared sides, by its own walk.
func stepsAcross(r *engine.LaceResult) []int {
	n := len(r.Center)
	p := len(r.Sides) / n
	by := map[int][]int{}
	for k, e := range r.Sides {
		by[int(e)] = append(by[int(e)], k/p)
	}
	out := make([]int, n)
	for i := range out {
		out[i] = -1
	}
	out[0] = 0
	for queue := []int{0}; len(queue) > 0; queue = queue[1:] {
		i := queue[0]
		for _, e := range r.Sides[p*i : p*(i+1)] {
			for _, j := range by[int(e)] {
				if out[j] < 0 {
					out[j] = out[i] + 1
					queue = append(queue, j)
				}
			}
		}
	}
	return out
}

// By generation a tile's motif stands by its steps from the first tile, and a
// side by the earlier of its two tiles', read back from the 3MF. A moved rose
// keeps every one, and a tile the disk makes small stands as high as its peers.
func TestGradeByGeneration(t *testing.T) {
	for _, c := range []struct {
		order, rim, lines, tiling, motif string
		floor                            float64
		iso                              *engine.LaceIsometry
	}{
		{OrderUp, RimMotif, LinesMotif, "7,3", "", 1.6, nil},
		{OrderDown, RimCrop, LinesBoth, "5,4", "leaves", 1.6, nil},
		{OrderUp, RimClean, LinesMotif, "7,3", "", 0, &movedRose},
		{OrderDown, RimCrop, LinesSides, "4,5", "", 0, &movedRose},
		{OrderUp, RimMotif, LinesSides, "7,3", "", 1.6, nil},
	} {
		t.Run(fmt.Sprintf("%s %s %s %s", c.tiling, c.order, c.rim, c.lines), func(t *testing.T) {
			lace := starLace(5, 1000)
			lace.Tiling, lace.Isometry = c.tiling, c.iso
			if c.motif != "" {
				lace.Motif, lace.Size = c.motif, 0.6
			}
			q := graded(lace, 140, c.rim, Grade{By: GradeGeneration, Order: c.order})
			q.Design.Floor, q.Lines, q.Design.Simplify = c.floor, c.lines, true
			if c.rim == RimCrop {
				q.Clip = 0.8
			}
			s := buildLace(t, q)
			required(t, s)
			r, err := engine.ComputeLace(q.Lace)
			if err != nil {
				t.Fatal(err)
			}
			steps := stepsAcross(&r)
			p := len(r.Sides) / len(r.Center)
			side := map[int]int{}
			for k, e := range r.Sides {
				if g, ok := side[int(e)]; !ok || steps[k/p] < g {
					side[int(e)] = steps[k/p]
				}
			}
			// A side's own generation, found by its ends.
			ends := map[[2]complex128]int{}
			key := func(a, b complex128) [2]complex128 {
				at := func(x complex128) complex128 {
					return complex(math.Round(real(x)*1e4), math.Round(imag(x)*1e4))
				}
				a, b = at(a), at(b)
				if real(a) > real(b) || real(a) == real(b) && imag(a) > imag(b) {
					a, b = b, a
				}
				return [2]complex128{a, b}
			}
			for e, g := range side {
				v := func(i float64) complex128 {
					w := r.Vertex[int(i)]
					return complex(w.X, w.Y) * complex(s.Scale, 0)
				}
				ends[key(v(r.EdgeA[e]), v(r.EdgeB[e]))] = g
			}
			all, _ := spans(t, s, q)
			rank := func(l laceLine) int {
				if l.side {
					return ends[key(l.pts[0], l.pts[len(l.pts)-1])]
				}
				return steps[l.tile]
			}
			last := 0
			for _, l := range all {
				if prints(s, q, l) {
					last = max(last, rank(l))
				}
			}
			if last < 2 {
				t.Fatalf("only %d generations", last)
			}
			low := map[float64]float64{1.6: 2.6, 0: 1}[c.floor]
			byTile(t, s, q, func(l laceLine, _ *engine.LaceResult) float64 {
				g := rank(l)
				if c.order == OrderDown {
					g = last - g
				}
				return low + 0.8*float64(g)
			})
			if s.Grade.Frame != low {
				t.Errorf("a frame at %g mm, want %g", s.Grade.Frame, low)
			}
			if first := s.Grade.Landings[0].First; first != map[float64]int{1.6: 9, 0: 1}[c.floor] {
				t.Errorf("the lowest landing starts on layer %d", first)
			}
			made, kept := map[int]int{}, map[int]int{}
			for _, g := range steps {
				made[g]++
			}
			stand := map[int]bool{}
			for _, l := range all {
				if prints(s, q, l) && !stand[l.tile] {
					stand[l.tile] = true
					kept[steps[l.tile]]++
				}
			}
			for g, of := range s.Grade.Generations {
				if of.Tiles != kept[g] || of.Tiles+of.Left != made[g] {
					t.Errorf("generation %d: %d tiles and %d left out, of %d kept and %d made", g, of.Tiles, of.Left, kept[g], made[g])
				}
				want := low + 0.8*float64(g)
				if c.order == OrderDown {
					want = low + 0.8*float64(last-g)
				}
				if of.Generation != g || of.Tiles > 0 && math.Abs(of.Top-want) > 1e-9 {
					t.Errorf("generation %d: %+v, want %g mm", g, of, want)
				}
			}
		})
	}
}

// {5,4} stands tile about tile, mirrored motifs and all, both ways up; its
// shared sides stay low.
func TestGradeByNeighbors(t *testing.T) {
	for _, order := range []string{OrderUp, OrderDown} {
		for _, lines := range []string{LinesMotif, LinesBoth} {
			lace := starLace(5, 1000)
			lace.Tiling, lace.Isometry = "5,4", &movedRose
			q := graded(lace, 140, map[string]string{LinesMotif: RimMotif, LinesBoth: RimCrop}[lines], Grade{By: GradeNeighbors, Order: order, Layers: 8})
			if q.Rim == RimCrop {
				q.Clip = 0.7
			}
			q.Lines, q.Design.Simplify = lines, true
			s := buildLace(t, q)
			required(t, s)
			r, err := engine.ComputeLace(q.Lace)
			if err != nil {
				t.Fatal(err)
			}
			steps := stepsAcross(&r)
			byTile(t, s, q, func(l laceLine, _ *engine.LaceResult) float64 {
				if l.side || (steps[l.tile]%2 != 0) != (order == OrderUp) {
					return 2.6
				}
				return 4.2
			})
			mirrored := map[bool]bool{}
			for _, i := range s.Cutoff.Tiles {
				mirrored[r.Reversed[i]] = true
			}
			if len(mirrored) != 2 {
				t.Error("no mirrored tile was printed")
			}
			stand := map[int]bool{}
			all, _ := spans(t, s, q)
			for _, l := range all {
				if prints(s, q, l) {
					stand[l.tile] = true
				}
			}
			if n := s.Grade.Neighbors; n == nil || n[0]+n[1] != len(stand) || n[0] == 0 || n[1] == 0 {
				t.Errorf("neighbors %v of %d tiles", n, len(s.Cutoff.Tiles))
			}
		}
	}
}

// The tilings that cannot alternate are refused under the choice, whatever
// the patch, and so are heights that would mean nothing.
func TestGradeRefusals(t *testing.T) {
	for _, tiling := range []string{"7,3", "4,5", "3,7"} {
		for _, depth := range []int{0, 1, 4} {
			lace := starLace(depth, 1000)
			lace.Tiling = tiling
			_, err := BuildLaceSolid(graded(lace, 120, RimMotif, Grade{By: GradeNeighbors, Order: OrderUp}), DefaultLimits)
			var fe *FieldError
			if !errors.As(err, &fe) || fe.Field != "grade.by" || !strings.Contains(fe.Message, map[string]string{"7,3": "three", "4,5": "five", "3,7": "seven"}[tiling]) {
				t.Errorf("{%s} to depth %d: %v", tiling, depth, err)
			}
		}
	}
	distance := Grade{By: GradeDistance, Order: OrderUp}
	for _, c := range []struct {
		name, field string
		grade       Grade
		edit        func(*LaceSolidRequest)
	}{
		{"reading", "grade.by", Grade{By: "color", Order: OrderUp}, nil},
		{"order", "grade.order", Grade{By: GradeDistance}, nil},
		{"high at the low rise", "grade.high", Grade{By: GradeDistance, Order: OrderUp, High: 1}, nil},
		{"high past any printer", "grade.high", Grade{By: GradeDistance, Order: OrderUp, High: 2001}, nil},
		{"infinite high", "grade.high", Grade{By: GradeDistance, Order: OrderUp, High: math.Inf(1)}, nil},
		{"no high", "grade.high", distance, func(q *LaceSolidRequest) { q.Grade.High = 0 }},
		{"negative full", "grade.full", Grade{By: GradeDistance, Order: OrderUp, Full: -1}, nil},
		{"infinite full", "grade.full", Grade{By: GradeDistance, Order: OrderUp, Full: math.Inf(1)}, nil},
		{"reference", "grade.from", Grade{By: GradeDistance, Order: OrderUp, From: "moon"}, nil},
		{"no layers", "grade.layers", Grade{By: GradeGeneration, Order: OrderUp}, func(q *LaceSolidRequest) { q.Grade.Layers = 0 }},
		{"too many layers", "grade.layers", Grade{By: GradeGeneration, Order: OrderUp, Layers: 100000}, nil},
		{"sides alone", "lines", Grade{By: GradeNeighbors, Order: OrderUp}, func(q *LaceSolidRequest) { q.Lace.Tiling, q.Lines = "5,4", LinesSides }},
		{"one tile", "grade.by", Grade{By: GradeGeneration, Order: OrderUp}, func(q *LaceSolidRequest) { q.Lace.Depth = 0 }},
		{"one alternating tile", "grade.by", Grade{By: GradeNeighbors, Order: OrderUp}, func(q *LaceSolidRequest) { q.Lace.Tiling, q.Lace.Depth = "5,4", 0 }},
		{"grooves", "design.treatment", distance, func(q *LaceSolidRequest) { q.Design.Treatment = Recessed }},
		{"face down", "design.faceDown", distance, func(q *LaceSolidRequest) { q.Design.FaceDown = true }},
		{"bowl", "grade", distance, func(q *LaceSolidRequest) { q.Shape = ShapeBowl }},
	} {
		q := graded(starLace(3, 1000), 120, RimMotif, c.grade)
		if c.edit != nil {
			c.edit(&q)
		}
		_, err := BuildLaceSolid(q, DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", c.name, err)
		}
	}
}

// Another generation, a finer cutoff or other zoom detail moves no height:
// climbing up, every tile printed before stands where it stood.
func TestGradeKeepsIdentities(t *testing.T) {
	build := func(depth int, diameter float64, simplify bool) (*LaceSolid, map[int]float64) {
		q := graded(starLace(depth, 2000), diameter, RimMotif, Grade{By: GradeGeneration, Order: OrderUp})
		q.Design.Simplify = simplify
		q.Lace.Window, q.Lace.MinRadius = &engine.LaceWindow{XMin: -0.2, XMax: 0.2, YMin: -0.2, YMax: 0.2}, 0.01
		s := buildLace(t, q)
		at := meshHeights(s.Solid)
		tops := map[int]float64{}
		q.Lace.Window, q.Lace.MinRadius = nil, 0
		all, _ := spans(t, s, q)
		for _, l := range all {
			// Partway along a stroke, clear of its neighbors.
			if z := at(l.pts[20]); tops[l.tile] == 0 {
				tops[l.tile] = z
			}
		}
		return s, tops
	}
	_, base := build(2, 120, true)
	for _, c := range []struct {
		depth    int
		diameter float64
		simplify bool
	}{{3, 120, true}, {5, 120, true}, {5, 200, true}, {2, 120, false}} {
		_, tops := build(c.depth, c.diameter, c.simplify)
		for i, z := range base {
			if got, ok := tops[i]; ok && math.Abs(got-z) > 1e-6 {
				t.Errorf("%+v: tile %d moves from %g to %g mm", c, i, z, got)
			}
		}
	}
}

// Heights move nothing in the plan: just above the bed a graded openwork disk
// is the uniform one, and no wall leans.
func TestGradeKeepsTheFlatPlan(t *testing.T) {
	for _, g := range []Grade{
		{By: GradeDistance, Order: OrderDown}, {By: GradeGeneration, Order: OrderUp}, {By: GradeNeighbors, Order: OrderUp},
	} {
		lace := starLace(4, 1000)
		lace.Tiling = "5,4"
		q := graded(lace, 120, RimClean, g)
		q.Design.Floor, q.Design.Simplify = 0, true
		s := buildLace(t, q)
		required(t, s)
		soundMesh(t, s.Solid)
		q.Grade = nil
		flat := buildLace(t, q)
		want := flat.Mesh.Volume / q.Design.Relief
		for _, z := range []float64{0.01, 0.5, 0.99} {
			if got := section(s.Solid, z); math.Abs(got-want) > 1e-3*want {
				t.Errorf("%s: %g mm² at %g mm, the uniform disk %g", g.By, got, z, want)
			}
		}
		for i, c := range s.Checks {
			if f := flat.Checks[min(i, len(flat.Checks)-1)]; c.ID == "cells" && f.ID == "cells" && c.Value != f.Value {
				t.Errorf("%s: gaps of %g, the uniform disk's %g", g.By, c.Value, f.Value)
			}
		}
	}
}

// A tall line the rim cuts just past its edge leaves a sliver too thin to
// print. The check says so, and removal lowers it to what it leans on, which
// passes, changing nothing else.
func TestGradeLowersSlivers(t *testing.T) {
	q := graded(starLace(5, 1000), 140, RimClean, Grade{By: GradeGeneration, Order: OrderUp})
	q.Clip = 0.6
	bare := buildLace(t, q)
	c := laceCheck(t, bare, "landing-pieces")
	if c.Status != StatusFail || !c.Required || !strings.Contains(c.Hint, "Remove features") || len(bare.Grade.LoweredAt) != 0 {
		t.Fatalf("%+v", c)
	}
	q.Design.Simplify = true
	s := buildLace(t, q)
	required(t, s)
	soundMesh(t, s.Solid)
	n := len(s.Grade.LoweredAt) / 2
	if n == 0 || float64(n)*s.Grid*s.Grid > 0.01*s.Mesh.Area {
		t.Fatalf("%d nodes lowered", n)
	}
	for i := 0; i < 2*n; i += 2 {
		if r := math.Hypot(s.Grade.LoweredAt[i], s.Grade.LoweredAt[i+1]); r < 0.3*s.Radius {
			t.Errorf("a line %g mm from the center was lowered", r)
		}
	}
}

// The eye on a graded disk is the uniform one's, at the frame's height: level
// and low by tile, and by distance the distance's own, held past the disk.
func TestGradeWithAnEye(t *testing.T) {
	for _, c := range []struct {
		style string
		rim   string
		grade Grade
	}{
		{EyeTab, RimClean, Grade{By: GradeDistance, Order: OrderDown}},
		{EyeTab, RimClean, Grade{By: GradeGeneration, Order: OrderUp}},
		{EyeTab, RimMotif, Grade{By: GradeGeneration, Order: OrderUp}},
		{EyeRim, RimCrop, Grade{By: GradeGeneration, Order: OrderDown}},
		{EyeRim, RimClean, Grade{By: GradeDistance, Order: OrderUp}},
	} {
		t.Run(c.style+" "+c.rim+" "+c.grade.By, func(t *testing.T) {
			q := openLace(c.rim)
			q.Design.Relief, q.Design.Simplify = 2, true
			q.Eye = &Eye{Style: c.style, Opening: 4, Material: 2.5}
			flat := buildEye(t, q)
			g := c.grade
			if g.High, g.Layers = 6, 4; g.By == GradeDistance {
				g.Layers = 0
			} else {
				g.High = 0
			}
			q.Grade = &g
			s := buildEye(t, q)
			required(t, s)
			soundMesh(t, s.Solid)
			a, b := s.Eye, flat.Eye
			for name, v := range map[string][2]float64{
				"opening": {a.Opening, b.Opening}, "material": {a.Material, b.Material}, "root": {a.Root, b.Root}, "band": {a.Band, b.Band},
				"rim": {a.Rim, b.Rim}, "added": {a.Added, b.Added}, "width": {a.Size[0], b.Size[0]}, "height": {a.Size[1], b.Size[1]},
				"joint": {a.Joint, b.Joint}, "least": {a.Least, b.Least}, "fillet": {a.Fillet, b.Fillet}, "closed": {a.Closed, b.Closed},
				"across": {a.Center[0], b.Center[0]}, "up": {a.Center[1], b.Center[1]},
			} {
				if math.Abs(v[0]-v[1]) > 0.02 || a.Through != b.Through {
					t.Errorf("the eye's %s is %g, the uniform disk's %g", name, v[0], v[1])
				}
			}
			at := meshHeights(s.Solid)
			center := pt(s.Eye.Center)
			for k := range 24 {
				x := center + cmplx.Rect(3.2, 2*math.Pi*float64(k)/24)
				z := at(x)
				if g.By == GradeDistance {
					if z < s.Grade.Low-1e-9 || z > s.Grade.High+1e-9 || z < 1.9 {
						t.Errorf("the eye stands %g mm at %v", z, x)
					}
				} else if math.Abs(z-s.Grade.Frame) > 1e-9 && imag(x) > imag(center) {
					t.Errorf("the eye stands %g mm at %v, the frame %g", z, x, s.Grade.Frame)
				}
			}
		})
	}
}

// A graded package's settings rebuild it, the automatic distance as a number.
func TestGradeSettingsReproduceThePackage(t *testing.T) {
	for _, g := range []Grade{{By: GradeDistance, Order: OrderUp}, {By: GradeGeneration, Order: OrderDown}} {
		lace := starLace(3, 1000)
		lace.Isometry = &movedRose
		s := buildLace(t, graded(lace, 100, RimMotif, g))
		_, info, err := Read3MF(s.Package)
		if err != nil {
			t.Fatal(err)
		}
		again, err := ParseLaceSolidRequest([]byte(info.Settings))
		if err != nil {
			t.Fatal(err)
		}
		if g.By == GradeDistance && again.Grade.Full != s.Grade.Full {
			t.Errorf("recorded a distance of %g, used %g", again.Grade.Full, s.Grade.Full)
		}
		if r := buildLace(t, again); string(r.Package) != string(s.Package) {
			t.Errorf("%s: the recorded settings build a different package", info.Title)
		}
	}
}

// Arcs and segments strewn at random, crossing, touching and running side by
// side, level at a few heights, open and over a floor: the solid is closed and
// as high as the highest band wherever a grid's step can tell.
func TestGradeRandomArcs(t *testing.T) {
	rng := rand.New(rand.NewPCG(7, 779))
	compared := 0
	for k := range 24 {
		h := []float64{0.1, 0.2, 0.4}[k%3]
		rest := []float64{0, 1.6}[k%2]
		// A ring holds the pieces together, as a frame does.
		plan := Plan{Clip: 24, Frame: 2, Outer: 26, Plaque: 30}
		var levels []float64
		for range 5 + rng.IntN(5) {
			a, b := cmplx.Rect(25, 2*math.Pi*rng.Float64()), cmplx.Rect(25*math.Sqrt(rng.Float64()), 2*math.Pi*rng.Float64())
			if n := len(plan.Strokes); n > 0 && rng.IntN(3) == 0 {
				b = plan.Strokes[rng.IntN(n)].B // two ends together
			}
			d := b - a
			if cmplx.Abs(d) < 4 {
				continue
			}
			st := Stroke{A: a, B: b, Straight: rng.IntN(4) == 0, Half: 1}
			if !st.Straight {
				off := cmplx.Abs(d) * (0.2 + 2*rng.Float64()) * []float64{-1, 1}[rng.IntN(2)]
				st.C = (a+b)/2 + d/complex(cmplx.Abs(d), 0)*complex(0, off)
				st.R = cmplx.Abs(a - st.C)
			}
			plan.Strokes = append(plan.Strokes, st)
			levels = append(levels, float64(rng.IntN(5))/4)
		}
		g, err := Sample(plan, h, 1.4+2*h, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		g.Clean()
		var climbs []climbStroke
		for i := range plan.Strokes {
			climbs = append(climbs, climbStroke{a: plan.Strokes[i].A, b: plan.Strokes[i].B, s0: levels[i], s1: levels[i], arc: &plan.Strokes[i]})
		}
		field := newClimbField(climbs, 1, 24, 30, 1, true, 26, rest, 1, 5, 0, newClimbLevels(equalLevels(5), rest, 1, 5, DefaultProfiles()[0]))
		m, _, err := field.climbSolid(g, Base{Radius: 30, Segments: 200}, rest, DefaultLimits)
		if err != nil {
			t.Errorf("%d: %v", k, err)
			continue
		}
		if r := Check(m, DefaultLimits); !r.Closed || !r.Oriented || r.Degenerate != 0 || r.SelfIntersections != 0 || r.Touching != 0 {
			t.Errorf("%d: %+v", k, r)
		}
		at := meshHeights(m)
		for range 3000 {
			x := cmplx.Rect(23*math.Sqrt(rng.Float64()), 2*math.Pi*rng.Float64())
			want, clear, cusp := rest, math.Inf(1), 0
			for i, st := range plan.Strokes {
				off := st.Distance(x) - 1
				if clear = math.Min(clear, math.Abs(off)); off <= 0 {
					want = math.Max(want, field.top(levels[i]))
				}
				if math.Abs(off) < 1.5*h {
					cusp++
				}
			}
			if clear < 0.03 || cusp > 1 {
				continue
			}
			compared++
			if z := at(x); math.Abs(z-want) > 1e-6 {
				t.Fatalf("%d, a %g mm step: %.3f mm at %.3f, want %.3f", k, h, z, x, want)
			}
		}
	}
	if compared < 30_000 {
		t.Errorf("only %d places compared", compared)
	}
}

// TestGradeReport is run by hand for the PR, not asserted on:
//
//	GRADE_REPORT=1 GRADE_OUT=<dir> go test ./physical -run TestGradeReport -v
//
// It prints every reading's cost and verdict over the tilings, motifs, rims
// and sizes, and writes some packages for scripts/climb-slices.mjs.
func TestGradeReport(t *testing.T) {
	if os.Getenv("GRADE_REPORT") == "" {
		t.Skip("set GRADE_REPORT=1")
	}
	out := os.Getenv("GRADE_OUT")
	loop := []engine.Term{{Frequency: 1, Radius: 0.7}, {Frequency: -2, Radius: 0.3}}
	for _, tiling := range []string{"7,3", "5,4", "4,5", "3,7"} {
		for _, motif := range []string{"star", "petals", "leaves", "rings", "loop"} {
			for _, rim := range []string{RimMotif, RimClean, RimCrop} {
				for _, g := range []Grade{{By: GradeDistance, Order: OrderUp, High: 6}, {By: GradeDistance, Order: OrderDown, High: 6}, {By: GradeGeneration, Order: OrderUp, Layers: 4}, {By: GradeGeneration, Order: OrderDown, Layers: 4}, {By: GradeNeighbors, Order: OrderUp, Layers: 8}} {
					for _, d := range []float64{120, 240} {
						if g.By == GradeNeighbors && tiling != "5,4" {
							continue
						}
						written := motif == "star" && rim != RimMotif && d == 120 && (tiling == "7,3" && g.By != GradeNeighbors || g.By == GradeNeighbors)
						if out != "" && !written {
							continue
						}
						depth := map[string]int{"7,3": 5, "5,4": 5, "4,5": 6, "3,7": 10}[tiling]
						lace := engine.LaceRequest{Tiling: tiling, Depth: depth, MaxTiles: 1000, StarPoint: 0.5, Isometry: &engine.LaceIsometry{Offset: 0.2, Direction: 0.6}}
						if motif != "star" {
							lace.Motif, lace.Size = motif, 0.6
						}
						if motif == "loop" {
							lace.Loop = loop
						}
						grade := g
						q := graded(lace, d, rim, grade)
						q.Design.Simplify, q.Design.Relief = true, 1.2
						if rim == RimCrop {
							q.Clip = 0.8
						}
						if rim != RimMotif {
							q.Design.Floor, q.Design.Relief = 0, 2
						}
						name := strings.Join([]string{strings.Replace(tiling, ",", "", 1), motif, rim, g.By, g.Order, fmt.Sprint(d)}, "-")
						start := time.Now()
						s, err := BuildLaceSolid(q, DefaultLimits)
						if err != nil {
							fmt.Printf("%-44s refused: %v\n", name, err)
							continue
						}
						failed := []string{}
						for _, c := range s.Checks {
							if c.Required && c.Status != StatusPass {
								failed = append(failed, c.ID)
							}
						}
						fmt.Printf("%-44s %v %7d triangles, %4d tiles, %.1f mm, lowered %4d, %.2f s\n", name, failed, len(s.Solid.T)/3, s.Cutoff.Admitted, s.Grade.High, len(s.Grade.LoweredAt)/2, time.Since(start).Seconds())
						if out != "" {
							if err := os.WriteFile(filepath.Join(out, name+".3mf"), s.Package, 0o644); err != nil {
								t.Fatal(err)
							}
						}
					}
				}
			}
		}
	}
}

// A graded disk is heavier where it stands higher, so its eye moves over to
// where the weight is: a moved rose hangs as turned, by every reading.
func TestGradeHangsLevel(t *testing.T) {
	for i, g := range []Grade{
		{By: GradeDistance, Order: OrderUp, High: 12}, {By: GradeDistance, Order: OrderDown, High: 12},
		{By: GradeGeneration, Order: OrderUp, Layers: 10}, {By: GradeGeneration, Order: OrderDown, Layers: 10},
	} {
		for _, style := range []string{[]string{EyeTab, EyeRim, EyeRim, EyeTab}[i]} {
			q := openLace(RimClean)
			q.Lace.Isometry = &movedRose
			q.Design.Simplify = true
			q.Eye = &Eye{Style: style, Opening: 4, Material: 2.5, Turn: 30}
			flat := buildEye(t, q)
			grade := g
			q.Grade = &grade
			s := buildEye(t, q)
			required(t, s)
			if c := laceCheck(t, s, "eye-tilt"); c.Status != StatusPass || math.Abs(s.Eye.Tilt) > 0.03 {
				t.Errorf("%s %s, %s: hangs %.2f° off", g.By, g.Order, style, s.Eye.Tilt)
			}
			if moved := cmplx.Abs(pt(s.Eye.Center) - pt(flat.Eye.Center)); moved < 0.02 {
				t.Errorf("%s %s, %s: the eye moved only %.2f mm", g.By, g.Order, style, moved)
			}
		}
	}
}

// Where lines pass the reference the surface comes to a point there, and the
// solid reaches it, however steep; one too tall for the printer says so.
func TestGradeReachesItsPoint(t *testing.T) {
	lace := starLace(3, 1000)
	lace.Motif, lace.Size = "petals", 0.6
	q := graded(lace, 100, RimCrop, Grade{By: GradeDistance, Order: OrderUp, High: 100})
	q.Clip, q.Design.Simplify = 0.7, true
	s := buildLace(t, q)
	required(t, s)
	soundMesh(t, s.Solid)
	if s.Grade.Low != 2.6 {
		t.Errorf("the lowest top is %.6f mm, want the low rise's 2.6", s.Grade.Low)
	}
	q.Profile.Envelope[2] = 90
	if c := laceCheck(t, buildLace(t, q), "envelope"); c.Status != StatusFail {
		t.Errorf("101.6 mm on a 90 mm printer: %+v", c)
	}
	// A needle finer than the mesh may be is refused by its field.
	q.Grade.High, q.Grade.Full = 100, 0.1
	var fe *FieldError
	if _, err := BuildLaceSolid(q, DefaultLimits); !errors.As(err, &fe) || fe.Field != "grade.high" {
		t.Errorf("a needle: %v", err)
	}
}

// A sliver is lowered to the highest thing it leans on: here a middling line
// beside it, not the frame. A speck of filling that meets the lace only at a
// corner goes.
func TestGradeSliversLeanOnTheHighest(t *testing.T) {
	straight := func(a, b complex128) Stroke { return Stroke{A: a, B: b, Straight: true, Half: 1} }
	levels := newClimbLevels(equalLevels(5), 0, 1, 5, DefaultProfiles()[0])
	// At 0.4 mm the check reads points between the nodes too. No edge lies on a
	// row of either grid, where rounding would decide.
	for _, c := range [][3]float64{{0, 0.2, 0.25}, {0.84, 0.2, 0.25}, {0, 0.4, 0.4}, {0.84, 0.4, 0.4}} {
		clears, deep := c[0], 21.1-c[2]
		plan := Plan{Clip: 20.1, Frame: 2, Outer: 22.1, Plaque: 24, Strokes: []Stroke{
			straight(complex(-9, deep), complex(9, deep)), straight(-10i, 20i),
		}}
		climbs := []climbStroke{
			{a: plan.Strokes[0].A, b: plan.Strokes[0].B, s0: 1, s1: 1, arc: &plan.Strokes[0]},
			{a: plan.Strokes[1].A, b: plan.Strokes[1].B, s0: 0.5, s1: 0.5, arc: &plan.Strokes[1]},
		}
		g, err := Sample(plan, c[1], 2, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		g.Clean()
		field := newClimbField(climbs, 1, 20.1, 24, 1, true, 22.1, 0, 1, 5, 0, levels)
		field.clears = clears
		m, _, err := field.climbSolid(g, Base{Framed: true}, 0, DefaultLimits)
		if err != nil {
			t.Fatal(err)
		}
		soundMesh(t, m)
		if at, _ := field.fins(g, 0.84); (len(at) > 0) != (clears == 0) {
			t.Errorf("clearing %g at a %g mm step: %d slivers", clears, c[1], len(at))
		}
		if c[1] > 0.2 {
			continue // the sliver is thinner than a step
		}
		want := map[float64]float64{0: 5, 0.84: 3}[clears]
		// Over the middling line, and beside it where only the sliver is.
		for _, x := range []complex128{19.95i, complex(1.4, 19.95)} {
			if z := heightOver(m, x); math.Abs(z-want) > 1e-9 {
				t.Errorf("clearing %g: %g mm at %v, want %g", clears, z, x, want)
			}
		}
	}

	lace := starLace(5, 1000)
	lace.Isometry = &engine.LaceIsometry{Offset: 0.2, Direction: 0.6}
	q := graded(lace, 240, RimMotif, Grade{By: GradeGeneration, Order: OrderUp})
	q.Design.Simplify, q.Design.Relief = true, 1.2
	required(t, buildLace(t, q))
}

// A graded disk on a floor takes the backed plaque's hidden seat, which hangs
// it by its own weight.
func TestGradeWithASeat(t *testing.T) {
	for _, g := range []Grade{{By: GradeDistance, Order: OrderUp, High: 9}, {By: GradeGeneration, Order: OrderDown, Layers: 6}} {
		k := issueSeat(nail)
		k.Seat = nil
		q := laceSeat(k)
		q.Lace.Isometry, q.Design.Simplify = &movedRose, true
		flat := buildLace(t, q)
		q.Grade = &g
		s := buildLace(t, q)
		required(t, s)
		if s.Keyhole == nil || s.Keyhole.Skin < flat.Keyhole.Skin-1e-9 {
			t.Errorf("%s: the skin over the seat is %+v", g.By, s.Keyhole)
		}
		if s.Mesh.Min[2] != 0 || s.Grade.High <= flat.Mesh.Max[2] {
			t.Errorf("%s: from %g to %g mm", g.By, s.Mesh.Min[2], s.Grade.High)
		}
	}
}

// A generation counts only where something of it prints. A rim that leaves of a
// tile no more than the finest wall gives those scraps the frame's height: they
// are no height of their own to climb to, nor, turned around, the low end.
func TestGradeCountsWhatPrints(t *testing.T) {
	stars := starLace(5, 1000)
	stars.StarPoint = 0.3
	// Here removal lowers every line of the last generation, slivers all.
	triangles := starLace(10, 1000)
	triangles.Tiling, triangles.Isometry = "3,7", &engine.LaceIsometry{Offset: 0.2, Direction: 0.6}
	countsWhatPrints(t, stars, RimClean, 3)
	countsWhatPrints(t, triangles, RimCrop, 7)

	// A low rise under half a layer still stands a whole one above the floor,
	// which shortens the first step: each top reported is the one built.
	for _, order := range []string{OrderUp, OrderDown} {
		q := graded(starLace(3, 1000), 120, RimClean, Grade{By: GradeGeneration, Order: order, Layers: 2})
		q.Design.Relief, q.Design.Simplify = 0.05, true
		s := buildLace(t, q)
		for _, g := range s.Grade.Generations {
			if !slices.ContainsFunc(s.Grade.Landings, func(l ClimbLanding) bool { return l.Top == g.Top }) {
				t.Errorf("%s: %+v stands at no landing of %+v", order, g, s.Grade.Landings)
			}
		}
	}
}

// countsWhatPrints builds a lace both ways up, whose rim cuts generation cut to
// scraps.
func countsWhatPrints(t *testing.T, lace engine.LaceRequest, rim string, cut int) {
	t.Helper()
	last := map[string]int{}
	for _, order := range []string{OrderUp, OrderDown} {
		q := graded(lace, 120, rim, Grade{By: GradeGeneration, Order: order})
		q.Design.Floor, q.Design.Relief, q.Design.Simplify = 0, 2, true
		if rim == RimCrop {
			q.Clip = 0.8
		}
		s := buildLace(t, q)
		required(t, s)
		for _, g := range s.Grade.Generations {
			stands := false
			for _, l := range s.Grade.Landings {
				stands = stands || math.Abs(l.Top-g.Top) < 1e-9
			}
			if g.Tiles > 0 && !stands {
				t.Errorf("%s: %+v stands at no landing of %+v", order, g, s.Grade.Landings)
			}
			if g.Tiles > 0 {
				last[order] = g.Generation
				if want := 2 + 0.8*float64(g.Generation); order == OrderUp && math.Abs(g.Top-want) > 1e-9 {
					t.Errorf("%+v, want %g mm", g, want)
				}
			}
		}
		if n := len(s.Grade.Landings); n != last[order]+1 {
			t.Errorf("%s: %d landings for generations to %d", order, n, last[order])
		}
		if order == OrderDown && s.Grade.Generations[last[order]].Top != s.Grade.Frame {
			t.Errorf("the last generation stands at %+v, the frame at %g", s.Grade.Generations[last[order]], s.Grade.Frame)
		}
		steps := s.Grade.Generations
		if steps[cut].Tiles != 0 || steps[cut].Left == 0 {
			t.Errorf("%s: the fixture no longer cuts generation %d to scraps: %+v", order, cut, steps[cut])
		}
	}
	if last[OrderUp] != last[OrderDown] {
		t.Errorf("generations to %d up and %d down", last[OrderUp], last[OrderDown])
	}
}

// Removal can take every line of a disk drawn finer than its printer's. By
// distance as at one height, the line's own check says so, in a reply JSON can
// carry.
func TestGradeOfNothing(t *testing.T) {
	for _, floor := range []float64{0, 1.6} {
		q := graded(starLace(2, 1000), 60, RimClean, Grade{By: GradeDistance, Order: OrderUp})
		q.Design.Line, q.Design.Floor, q.Design.Simplify = 1.5, floor, true
		s := buildLace(t, q)
		if s.Grade.Low != floor+1 || s.Grade.High != floor+1 {
			t.Errorf("nothing stands from %g to %g mm", s.Grade.Low, s.Grade.High)
		}
		for _, id := range []string{"line", "climb"} {
			if c := laceCheck(t, s, id); c.Status != StatusFail {
				t.Errorf("%+v", c)
			}
		}
		if _, err := json.Marshal(s); err != nil {
			t.Error(err)
		}
	}
}

// The ceilings the app builds a disk under let the pair tests finish: the long
// triangles of a wide crop's few lines take more than 20 million.
func TestGradeFinishesItsCheck(t *testing.T) {
	lace := starLace(5, 700)
	lace.Tiling, lace.Isometry = "5,4", &engine.LaceIsometry{Offset: 0.4, Direction: 1}
	q := graded(lace, 240, RimCrop, Grade{By: GradeDistance, Order: OrderUp})
	q.Clip, q.Lines, q.Design.Simplify = 0.45, LinesBoth, true
	s, err := BuildLaceSolid(q, LimitsFor(q))
	if err != nil {
		t.Fatal(err)
	}
	required(t, s)
	if s.Mesh.PairTests <= DefaultLimits.PairTests {
		t.Errorf("only %d pairs: the fixture no longer passes the usual ceiling", s.Mesh.PairTests)
	}
}
