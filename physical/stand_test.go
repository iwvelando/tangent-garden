package physical

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine3"
)

// line is an open member through points, in millimeters.
func line(ps ...vec3) *member {
	m := &member{id: "line", p: ps, s: make([]float64, len(ps))}
	for i := 1; i < len(ps); i++ {
		m.s[i] = m.s[i-1] + ps[i].sub(ps[i-1]).norm()
	}
	m.length = m.s[len(ps)-1]
	return m
}

// nowhere is a disk below everything.
var nowhere = seat{top: math.Inf(-1)}

// A straight beam held at one end: its tip falls wL⁴/8EI under its own
// weight and moves L³/3EI for a newton across it.
func TestStandCantilever(t *testing.T) {
	const L, r = 100., 1.5
	c := newChain(line(vec3{}, vec3{L, 0, 0}), r, nowhere)
	c.hold[0] = true
	sag, push, ok := c.bend(nil, nil)
	I := math.Pi * r * r * r * r / 4
	w := math.Pi * r * r * standDensity * gravity
	if want := w * L * L * L * L / 8 / standModulus / I; !ok || math.Abs(sag/want-1) > 2e-3 {
		t.Fatalf("sags %g mm, not %g", sag, want)
	}
	if want := L * L * L / 3 / standModulus / I; math.Abs(push/want-1) > 1e-6 {
		t.Fatalf("a newton moves it %g mm, not %g", push, want)
	}
	// Turned upright it no longer sags sideways: it shortens by wL²/2EA.
	c = newChain(line(vec3{}, vec3{0, 0, L}), r, nowhere)
	c.hold[0] = true
	if sag, _, _ = c.bend(nil, nil); math.Abs(sag/(standDensity*gravity*L*L/2/standModulus)-1) > 5e-3 {
		t.Fatalf("upright it shortens %g mm", sag)
	}
	// Held nowhere, there is nothing to estimate.
	c.hold[0] = false
	if _, _, ok := c.bend(nil, nil); ok {
		t.Fatal("a loose beam was given a sag")
	}
}

// A ring arc bends and twists together: a quarter circle of radius R held at
// one end, pushed out of its plane at the other, moves
// (FR³/EI)(π/4) + (FR³/GJ)(3π/4 − 2), Castigliano's result.
func TestStandQuarterRing(t *testing.T) {
	const R, r = 60., 2.
	var ps []vec3
	for i := range 401 {
		s, c := math.Sincos(math.Pi / 2 * float64(i) / 400)
		ps = append(ps, vec3{R * c, R * s, 0})
	}
	ch := newChain(line(ps...), r, nowhere)
	ch.hold[0] = true
	_, push, _ := ch.bend(nil, nil)
	I := math.Pi * r * r * r * r / 4
	GJ := standModulus / (2 * (1 + standPoisson)) * 2 * I
	want := R*R*R/standModulus/I*math.Pi/4 + R*R*R/GJ*(3*math.Pi/4-2)
	if math.Abs(push/want-1) > 2e-3 {
		t.Fatalf("a newton moves its end %g mm, not %g", push, want)
	}
}

// The recipe's own figures, against the sparse three-dimensional frame of
// scripts/flight-recipe.py: 0.79 mm under its own weight and 14.1 mm for a
// newton at 1500 MPa, and 7.7 and 118 without its posts.
func TestStandOfTheRecipe(t *testing.T) {
	q := flightCases()[0].q
	with := build(t, q)
	q.Posts = nil
	without := build(t, q)
	for _, c := range []struct {
		s         *PathSolid
		sag, push float64
	}{{with, 0.79, 14.1}, {without, 7.7, 118}} {
		if c.s.Stand == nil {
			t.Fatal("no estimate")
		}
		if math.Abs(c.s.Stand.Sag/c.sag-1) > 0.05 || math.Abs(c.s.Stand.Push/c.push-1) > 0.05 {
			t.Fatalf("%.3g mm and %.3g mm, not %g and %g", c.s.Stand.Sag, c.s.Stand.Push, c.sag, c.push)
		}
	}
	// It advises and never decides.
	ci := check(without, "stand")
	if ci.Required || ci.Status != StatusWarn || ci.Hint == "" || !without.Validated {
		t.Fatalf("without posts: %+v, validated %v", ci, without.Validated)
	}
	if ci := check(with, "stand"); ci.Required || ci.Status != StatusPass {
		t.Fatalf("with posts: %+v", ci)
	}
}

// The estimate takes strands apart. Where they fuse it says that it errs soft.
func TestStandSaysWhenStrandsFuse(t *testing.T) {
	const says = "strands that fuse stiffen it"
	if ci := check(build(t, sixTurns(7.25)), "stand"); !strings.Contains(ci.Detail, says) {
		t.Fatal(ci.Detail)
	}
	if ci := check(build(t, sixTurns(4.5)), "stand"); strings.Contains(ci.Detail, says) {
		t.Fatal(ci.Detail)
	}
}

// A strand that neither the disk nor a post holds is named, not estimated.
func TestStandNamesALooseStrand(t *testing.T) {
	// Two climbing arcs, one 0.4 units above the other, whichever comes first.
	for high := range 2 {
		src := vortexSource(0.2, 2*math.Pi*0.9)
		src.Flight.Field.Seeds = src.Flight.Field.Seeds[:2]
		src.Flight.Field.Seeds[high].Z = 0.4
		q := footed(flightRequest(100, 5, src))
		s := build(t, q)
		if s.Stand == nil || !slices.Equal(s.Stand.Loose, []int{high}) {
			t.Fatalf("%+v", s.Stand)
		}
		if ci := check(s, "stand"); ci.Status != StatusWarn || ci.Required {
			t.Fatalf("%+v", ci)
		}
		// A post under the strand the disk holds does nothing for the other; the
		// one proposed goes under it.
		ms := s.members
		if r := newStand(ms, 2.5, seatOf(ms, q), nil).report([]standingPost{{PathPost: PathPost{Diameter: 5}, member: 1 - high, s: 100, top: ms[1-high].along(100)}}); len(r.Loose) != 1 {
			t.Fatalf("a post under one strand holds the other: %+v", r)
		}
		p, err := SuggestPost(q, DefaultPathLimits)
		if err != nil || p.Post == nil || p.Post.Member != flightID(high) || p.Before != 0 {
			t.Fatalf("%v: %+v", err, p)
		}
		q.Posts = []PathPost{*p.Post}
		if s := build(t, q); len(s.Stand.Loose) != 0 || s.Stand.Push != p.After {
			t.Fatalf("%+v after %+v", s.Stand, p)
		}
	}
}

// The disk grips a tube where it is sunk at least a quarter of its width.
func TestStandGrip(t *testing.T) {
	const r, top = 3., 4.
	c := newChain(line(vec3{0, 0, 0}, vec3{100, 0, 10}), r, seat{top: top, R: 1e3})
	for i, p := range c.p {
		if sunk := top - (p[2] - r); c.hold[i] != (sunk >= r/2) {
			t.Fatalf("sunk %g mm: held %v", sunk, c.hold[i])
		}
	}
}

// It grips nothing past its own rim. A flat ring on the smaller disk lies as
// low all the way round, and most of it reaches out over the bed: only the
// whole disk holds all of it.
func TestStandGripsOnlyOverTheDisk(t *testing.T) {
	src := vortexSource(0, 2*math.Pi*0.9)
	src.Flight.Field.Seeds = src.Flight.Field.Seeds[:1]
	q := flightRequest(180, 4, src)
	q.Base = &PathBase{Thickness: 3, Sink: 2, Margin: 4, Feet: true}
	s := build(t, q)
	c := newChain(s.members[0], s.Radius, seatOf(s.members, q))
	past := 0
	for i, p := range c.p {
		if out := math.Hypot(p[0]-s.BaseCenter[0], p[1]-s.BaseCenter[1]) > s.BaseRadius; out {
			past++
			if c.hold[i] {
				t.Fatalf("held at %v, past a disk of radius %g", p, s.BaseRadius)
			}
		}
	}
	if past < len(c.p)/2 || s.Stand.Sag <= 0 || s.Stand.Push <= 0 {
		t.Fatalf("%d of %d past the disk: %+v", past, len(c.p), s.Stand)
	}
	q.Base.Feet = false
	if whole := build(t, q).Stand; whole.Sag != 0 || whole.Push != 0 {
		t.Fatalf("on the whole disk: %+v", whole)
	}
}

// The smaller disk grows to reach a post, and may then grip a strand further
// along: what a proposed post promises is what the piece built with it has.
func TestSuggestedPostCountsTheDiskItBrings(t *testing.T) {
	src := vortexSource(0.02, 2*math.Pi*0.9)
	src.Flight.Field.Seeds = src.Flight.Field.Seeds[:1]
	q := footed(flightRequest(180, 4, src))
	before := build(t, q)
	p, err := SuggestPost(q, DefaultPathLimits)
	if err != nil || p.Post == nil {
		t.Fatalf("%v: %+v", err, p)
	}
	q.Posts = []PathPost{*p.Post}
	after := build(t, q)
	if after.BaseRadius < before.BaseRadius+5 {
		t.Fatalf("the disk grew only from %g to %g", before.BaseRadius, after.BaseRadius)
	}
	if math.Abs(after.Stand.Push/p.After-1) > 1e-9 {
		t.Fatalf("promised %g mm, built %g", p.After, after.Stand.Push)
	}
}

// A long flight's beams are longer than the place it sinks: it is held there
// all the same.
func TestLongFlightIsHeldWhereItSinks(t *testing.T) {
	for _, x := range []float64{11.2, 16.9, 17.2, 18.4} {
		q := flightRequest(180, 2, lorenzSource(engine3.Vec3{X: x, Y: 1, Z: 20}, 30, [2]float64{}))
		q.Base = &PathBase{Thickness: 2, Sink: 1, Margin: 4, Feet: true}
		for _, end := range []float64{25, 30} {
			q.Sources[0].Flight.End = end
			ms, _, err := placedMembers(&q, DefaultPathLimits)
			if err != nil {
				t.Fatal(err)
			}
			if r := newStand(ms, 1, seatOf(ms, q), nil).report(nil); len(r.Loose) > 0 {
				t.Fatalf("from x = %g to t = %g it stands on nothing, with %d contacts", x, end, len(standingPlaces(ms, 1, 2)))
			}
		}
	}
}

// The smaller disk is the least circle round its contacts, however many: a
// coil laid on its side has one a turn, in a line.
func TestSmallerDiskUnderManyContacts(t *testing.T) {
	const turns = 450
	src := vortexSource(0.01, 2*math.Pi*turns)
	src.Flight.Field.Seeds, src.Flight.Field.Escape = src.Flight.Field.Seeds[:1], 1e3
	src.Flight.Tilt = [2]float64{90, 0}
	q := flightRequest(180, 2, src)
	q.Base = &PathBase{Thickness: 2, Sink: 1, Margin: 4, Feet: true}
	ms, _, err := placedMembers(&q, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	_, R, contacts := footing(ms, q)
	if len(contacts) != turns {
		t.Fatalf("%d contacts of %d turns", len(contacts), turns)
	}
	// The coil's axis lies along y.
	first, last := contacts[0], contacts[turns-1]
	if want := math.Abs(first[1]-last[1])/2 + 1 + 4; math.Abs(R-want) > 0.01 {
		t.Fatalf("a disk of radius %g, not %g", R, want)
	}
}

// A post's refusal names times that are themselves accepted.
func TestPostRefusalNamesTimesThatWork(t *testing.T) {
	q := footed(flightRequest(160, 7, vortexSource(1, 2*math.Pi)))
	q.Posts = []PathPost{{Member: "flight/1", T: 7, Diameter: q.Diameter}}
	_, err := BuildPathSolid(q, DefaultPathLimits)
	var lo, hi float64
	if err == nil {
		t.Fatal("a post past the end stood")
	}
	if _, e := fmt.Sscanf(err.Error(), "Post 1 must stand between t = %g and %g.", &lo, &hi); e != nil {
		t.Fatal(e, err)
	}
	for _, at := range []float64{lo, hi} {
		q.Posts[0].T = at
		if _, err := BuildPathSolid(q, DefaultPathLimits); err != nil {
			t.Fatalf("at t = %g: %v", at, err)
		}
	}
}

// A post keeps its place when the interval round it changes, and is refused
// by its own fields when its place or its strand is gone.
func TestPostsStandAtTimes(t *testing.T) {
	q := flightCases()[0].q
	at := func(end float64) vec3 {
		q.Sources[0].Flight.End = end
		s := build(t, q)
		k := s.members[0]
		u, _ := k.place(q.Posts[0].T)
		p := k.along(u).sub(vec3(s.Offset)).mul(1 / s.Scale)
		want, _, _, _ := mustFlight(t, q).At(q.Posts[0].T)
		if d := p.sub(v3(want)).norm() * s.Scale; d > 2*q.Tolerance {
			t.Fatalf("to t = %g the post stands %g mm from its time's place", end, d)
		}
		return p
	}
	if d := at(4.5).sub(at(4)).norm(); d > 1e-3 {
		t.Fatalf("the post moved %g with the interval", d)
	}
	for _, c := range []struct {
		end   float64
		omit  string
		field string
	}{{3, "", "posts.1.t"}, {4.5, "flight/1", "posts.0.member"}} {
		q.Sources[0].Flight.End = c.end
		q.Sources[0].Flight.Field.Seeds = append(q.Sources[0].Flight.Field.Seeds[:1:1], engine3.Vec3{X: 1, Y: 1, Z: 20})
		q.Sources[0].Omit = []string{"flight/2"}
		if c.omit != "" {
			q.Sources[0].Omit = []string{c.omit}
		}
		_, err := BuildPathSolid(q, DefaultPathLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Fatalf("%+v: %v", c, err)
		}
	}
}

func mustFlight(t *testing.T, q PathSolidRequest) engine3.Flight {
	t.Helper()
	fs, err := q.Sources[0].Flight.Flights(nil)
	if err != nil {
		t.Fatal(err)
	}
	return fs[0]
}

// The proposed post clears every other strand and is the best single one:
// no other place of a finer sweep leaves the piece much stiffer. Two of them
// bring the recipe about as far as its own two posts do.
func TestSuggestedPosts(t *testing.T) {
	q := flightCases()[0].q
	own := build(t, q).Stand.Push
	q.Posts = nil
	bare := build(t, q).Stand.Push
	was := bare
	for i := range 2 {
		p, err := SuggestPost(q, DefaultPathLimits)
		if err != nil {
			t.Fatal(err)
		}
		if p.Post == nil || p.Post.Diameter != q.Diameter || p.Before != was || p.After >= was {
			t.Fatalf("post %d: %+v", i+1, p)
		}
		q.Posts = append(q.Posts, *p.Post)
		s := build(t, q)
		if bad := failing(s); len(bad) > 0 {
			t.Fatal(bad)
		}
		if math.Abs(s.Stand.Push/p.After-1) > 0.02 {
			t.Fatalf("promised %g mm, built %g", p.After, s.Stand.Push)
		}
		was = s.Stand.Push
		if i == 0 {
			// The same check and model as a build's, without its mesh.
			ms, _, err := placedMembers(&q, DefaultPathLimits)
			if err != nil {
				t.Fatal(err)
			}
			st := newStand(ms, q.Diameter/2, seatOf(ms, q), nil)
			for u := 0.01; u < 4.5; u += 0.018 {
				posts, item, _, err := standPosts([]PathPost{{Member: "flight/1", T: u, Diameter: q.Diameter}}, ms, q.Diameter/2, q.Clearance, q.Profile.Strut)
				if err == nil && item.Status == StatusPass {
					if r := st.report(posts); r.Push < 0.97*was {
						t.Fatalf("a post at %.3f leaves %g mm, the proposal at %.3f %g", u, r.Push, q.Posts[0].T, was)
					}
				}
			}
		}
	}
	if was > 1.25*own {
		t.Fatalf("two proposed posts leave %g mm for a newton, the recipe's %g", was, own)
	}
	fmt.Printf("a newton: %.0f mm bare, %.1f with proposed posts at %.3f and %.3f, %.1f with the recipe's\n", bare, was, q.Posts[0].T, q.Posts[1].T, own)
}

// Two half beams joined at their last ends bend as one: a cantilever of twice
// the length, held only at the first's start, and the free half is not loose.
func TestStandJoinedEnds(t *testing.T) {
	const L, r = 60., 2.
	on := seat{at: [2]float64{0, 0}, R: 5, top: 10}
	whole := line(vec3{0, 0, 10}, vec3{2 * L, 0, 10})
	near, far := line(vec3{0, 0, 10}, vec3{L, 0, 10}), line(vec3{2 * L, 0, 10}, vec3{L, 0, 10})
	one := newStand([]*member{whole}, r, on, nil).report(nil)
	two := newStand([]*member{near, far}, r, on, [][2]int{{0, 1}}).report(nil)
	if len(two.Loose) != 0 || math.Abs(two.Sag/one.Sag-1) > 0.02 || math.Abs(two.Push/one.Push-1) > 0.02 {
		t.Fatalf("joined %+v, whole %+v", two, one)
	}
	if apart := newStand([]*member{near, far}, r, on, nil).report(nil); !slices.Equal(apart.Loose, []int{1}) {
		t.Fatalf("apart: %+v", apart)
	}
	// A third arm joined there stiffens nothing but hangs from it.
	up := line(vec3{L, 0, 10 + L}, vec3{L, 0, 10})
	if three := newStand([]*member{near, far, up}, r, on, [][2]int{{0, 1}, {1, 2}}).report(nil); len(three.Loose) != 0 || three.Sag <= two.Sag {
		t.Fatalf("with a third: %+v", three)
	}
	// With none of them on the disk, all three are loose.
	if none := newStand([]*member{near, far, up}, r, seat{at: [2]float64{-90, 0}, R: 5, top: 10}, [][2]int{{0, 1}, {1, 2}}).report(nil); !slices.Equal(none.Loose, []int{0, 1, 2}) {
		t.Fatalf("nothing holds them: %+v", none)
	}
}

// A post proposed for a joined chase goes where it stiffens the whole of it.
func TestSuggestedPostForJoinedPaths(t *testing.T) {
	q := chaseRequest(150, 4, until(ringOf(4, math.Pi/2, math.Sqrt2/2), 0, MeetJoin))
	got, err := SuggestPost(q, DefaultPathLimits)
	if err != nil || got.Post == nil {
		t.Fatalf("%+v, %v", got, err)
	}
	before := build(t, q).Stand
	q.Posts = []PathPost{*got.Post}
	after := build(t, q)
	if !after.Validated || len(after.Stand.Loose) != 0 || math.Abs(after.Stand.Push/got.After-1) > 1e-6 || after.Stand.Push >= 0.98*before.Push {
		t.Fatalf("from %+v to %+v, against %+v: %v", before, after.Stand, got, failing(after))
	}
}
