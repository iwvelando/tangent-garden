package physical

import (
	"errors"
	"math"
	"slices"
	"strings"
	"testing"

	"tangentgarden/engine3"
)

// ringOf is n equal pursuers on a unit circle, each alpha on from the one
// before and alternately h above and below. Its paths are spirals in closed
// form (engine3, TestChaseFollowsItsClosedForm) that end together at the
// origin.
func ringOf(n int, alpha, h float64) PathSource {
	p := engine3.PursuitRequest{Capture: 0.005, Min: 0, Max: 9}
	for i := range n {
		s, c := math.Sincos(alpha * float64(i))
		p.Pursuers = append(p.Pursuers, engine3.SpatialPursuer{X: c, Y: s, Z: h * float64(1-2*(i%2)), Speed: 1})
	}
	return PathSource{Kind: "chase", Chase: &ChaseSource{ChaseRequest: engine3.ChaseRequest{Pursuit: p}, Meet: MeetApart}}
}

func chaseRequest(size, diameter float64, src PathSource) PathSolidRequest {
	q := pathRequest(PolicyAuto, size, diameter, src)
	q.Clearance = 1
	q.Base = &PathBase{Thickness: diameter/2 + 1, Sink: diameter / 2, Margin: 4, Feet: true}
	return q
}

// nearCollision is five pursuers that end together, where the first and the
// last also cross one path long before.
func nearCollision() PathSource {
	p := engine3.PursuitRequest{Capture: 0.005, Min: 0, Max: 20}
	for _, s := range [][3]float64{{0, -0.65, 0.55}, {-0.5, -0.35, 0.25}, {-0.9, 0.95, -0.75}, {0.85, -0.95, -0.85}, {-0.15, 0.25, 0.8}} {
		p.Pursuers = append(p.Pursuers, engine3.SpatialPursuer{X: s[0], Y: s[1], Z: s[2], Speed: 1})
	}
	return PathSource{Kind: "chase", Chase: &ChaseSource{ChaseRequest: engine3.ChaseRequest{Pursuit: p}}}
}

// until is the source over [0, end], meeting as named.
func until(src PathSource, end float64, meet string) PathSource {
	c := *src.Chase
	c.End, c.Meet = end, meet
	src.Chase = &c
	return src
}

// Every pursuer is a member of its own, in chase order, on its closed form, and
// leaving some out moves none of the others in the world.
func TestChaseMembersKeepTheirOrder(t *testing.T) {
	src := until(ringOf(6, math.Pi/3, 0.6), 1.5, MeetApart)
	s := build(t, chaseRequest(150, 4, src))
	if bad := failing(s); len(bad) > 0 {
		t.Fatal(bad)
	}
	if len(s.Members) != 6 || len(s.Components) != 7 || s.Chase == nil {
		t.Fatalf("%d members in %d parts", len(s.Members), len(s.Components))
	}
	for k, m := range s.Members {
		if m.ID != chaseID(k) || m.Closed || m.Component != k {
			t.Fatalf("member %d is %+v", k, m)
		}
		// z = h ρ⁴ about the axis, each a sixth of a turn on.
		for _, p := range s.members[k].p {
			w := p.sub(s.Offset).mul(1 / s.Scale)
			rho := math.Hypot(w[0], w[1])
			z := 0.6 * math.Pow(rho, 4) * float64(1-2*(k%2))
			sn, cs := math.Sincos(math.Pi/3*float64(k) - math.Sqrt(3)*math.Log(rho))
			if off := w.sub(vec3{rho * cs, rho * sn, z}).norm() * s.Scale; off > 1e-5 {
				t.Fatalf("pursuer %d lies %g mm off its spiral", k+1, off)
			}
		}
	}
	src.Omit = []string{chaseID(0), chaseID(3)}
	some := build(t, chaseRequest(150, 4, src))
	if got := some.Sources[0]; len(got.Members) != 6 || !slices.Equal(got.Omitted, src.Omit) {
		t.Fatalf("offered %+v", got)
	}
	for i, k := range []int{1, 2, 4, 5} {
		a, b := some.members[i], s.members[k]
		p := a.p[len(a.p)-1].sub(some.Offset).mul(1 / some.Scale)
		q := b.p[len(b.p)-1].sub(s.Offset).mul(1 / s.Scale)
		if a.id != chaseID(k) || p.sub(q).norm() > 1e-12 {
			t.Fatalf("%s ends at %v, not %v", a.id, p, q)
		}
	}
}

// Joined, the paths make one piece at the place where they end together, and
// each is still a closed part of its own, in chase order, under either
// construction.
func TestChaseCommonSummit(t *testing.T) {
	for _, policy := range []string{PolicyAuto, PolicyUnion} {
		q := chaseRequest(150, 4, until(ringOf(6, math.Pi/3, 0.6), 0, MeetJoin))
		q.Policy = policy
		s := build(t, q)
		if bad := failing(s); len(bad) > 0 {
			t.Fatal(policy, bad, check(s, "clearance").Detail, check(s, "self").Detail, check(s, "mesh").Detail, check(s, "identity").Detail)
		}
		if got := s.Chase; got.Ending != EndsClose || len(got.Met) != 1 || len(got.Met[0]) != 6 || got.Reason != "capture" || !got.Final {
			t.Fatalf("%+v", got)
		}
		if check(s, "pieces").Value != 1 || check(s, "joints").Status != StatusPass {
			t.Fatalf("%+v, %+v", check(s, "pieces"), check(s, "joints"))
		}
		// Built by itself, each path curls up whole. Swept, their last turns are
		// one small part more, where they meet.
		joints := 0
		for _, c := range s.Components {
			if c.Joint {
				joints++
				if len(c.Members) > 0 || c.Base || !(c.Volume > 0 && c.Volume < 800) {
					t.Fatalf("the joint: %+v", c)
				}
			}
		}
		if want := map[string]int{PolicyAuto: 1, PolicyUnion: 0}[policy]; joints != want || len(s.Components) != 7+want {
			t.Fatalf("%d joints in %d parts", joints, len(s.Components))
		}
		// The paths curl tighter than the tube only inside the joint.
		if ci := check(s, "bend"); ci.Status != StatusPass || len(s.Markers) > 0 {
			t.Fatalf("%+v, %+v", ci, s.Markers)
		}
		summit := vec3(s.Offset)
		for k, m := range s.Members {
			if m.Component != k {
				t.Fatalf("pursuer %d is part %d", k+1, m.Component)
			}
			part := submesh(s.Solid, s.Parts, int32(k))
			if r := Check(part, Limits{PairTests: 20_000_000, Triangles: 1_000_000}); !r.Valid() || r.Components != 1 {
				t.Fatalf("pursuer %d is not a closed part: %+v", k+1, r)
			}
			end := s.members[k].p[len(s.members[k].p)-1]
			if d := end.sub(summit).norm(); d > 0.02*s.Scale {
				t.Fatalf("pursuer %d ends %g mm from the summit", k+1, d)
			}
		}
		// The three that start low hold the piece; nothing stands on nothing.
		if len(s.contacts) != 3 || s.Stand == nil || len(s.Stand.Loose) != 0 {
			t.Fatalf("%d contacts, %+v", len(s.contacts), s.Stand)
		}
	}
}

// Kept apart, the same paths fail where they end together, and stop short of it
// where they keep the clearance.
func TestChaseKeptApart(t *testing.T) {
	q := chaseRequest(150, 4, until(ringOf(6, math.Pi/3, 0.6), 0, MeetApart))
	s := build(t, q)
	if s.Validated || check(s, "clearance").Status != StatusFail || len(s.Chase.Joined) != 0 {
		t.Fatalf("%v, %+v", s.Validated, s.Chase)
	}
	fit, err := FitFlight(q, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	if fit.Clear || fit.Whole || !(fit.Run > 1) {
		t.Fatalf("%+v", fit)
	}
	kinds := map[string]FlightRemedy{}
	for _, m := range fit.Remedies {
		kinds[m.Kind] = m
		if s := build(t, m.apply(q)); !s.Validated {
			t.Fatalf("%q leaves %v", m.Kind, failing(s))
		}
	}
	end, join := kinds["end"], kinds["join"]
	if end.End != fit.Run || join.Meet != MeetJoin || join.End != fit.Stop {
		t.Fatalf("%+v", fit)
	}
	short := build(t, end.apply(q))
	if got := short.Chase; got.Ending != EndsApart || got.Final || len(got.Met) != 0 || got.Nearest < 2*short.Radius+1 {
		t.Fatalf("%+v", got)
	}
	// A little longer does not fit.
	late := end
	late.End += 0.05
	if build(t, late.apply(q)).Validated {
		t.Fatal("a later end fits too")
	}
}

// A joint excuses the paths' common end, and nothing else: where two of them
// pass closer than the clearance before it, the piece still fails there.
func TestChaseJointIsNoExcuseElsewhere(t *testing.T) {
	src := until(nearCollision(), 0, MeetJoin)
	s := build(t, chaseRequest(150, 4, src))
	ci := check(s, "clearance")
	if s.Validated || ci.Status != StatusFail || len(s.Chase.Joined) == 0 {
		t.Fatalf("%v: %s, %+v", failing(s), ci.Detail, s.Chase.Joined)
	}
	summit := s.members[0].p[len(s.members[0].p)-1]
	far := false
	for _, m := range s.Markers {
		far = far || m.Kind == "clearance" && vec3(m.At).sub(summit).norm() > 6*s.Radius
	}
	if !far {
		t.Fatalf("no marker where they pass: %+v", s.Markers)
	}
}

// Ends that come closer than the clearance without meeting are a near miss,
// joined or not.
func TestChaseNearMissAtTheEnd(t *testing.T) {
	q := chaseRequest(150, 4, until(ringOf(4, math.Pi/2, math.Sqrt2/2), 0, MeetJoin))
	lo, hi := 1., 1.62
	for range 40 {
		mid := (lo + hi) / 2
		q.Sources[0] = until(q.Sources[0], mid, MeetJoin)
		if s := build(t, q); s.Chase.Nearest > 4.5 {
			lo = mid
		} else {
			hi = mid
		}
	}
	s := build(t, q)
	if s.Validated || len(s.Chase.Joined) != 0 || s.Chase.Ending != EndsApart || check(s, "clearance").Status != StatusFail {
		t.Fatalf("%v, %+v", failing(s), s.Chase)
	}
}

// How the paths end, told apart: at one point, within a distance, some of them
// together, short of one another.
func TestChaseEndings(t *testing.T) {
	// Two pursuers from one point chase the same two targets: they run along one
	// path to one point, exactly.
	twins := engine3.PursuitRequest{Capture: 0.01, Min: 0, Max: 9}
	for i := range 4 {
		p := engine3.SpatialPursuer{X: float64(1 - 2*(i%2)), Speed: 1}
		p.Z = p.X / 2
		twins.Pursuers = append(twins.Pursuers, p)
	}
	same := PathSource{Kind: "chase", Chase: &ChaseSource{ChaseRequest: engine3.ChaseRequest{Pursuit: twins}, Meet: MeetJoin}, Omit: []string{chaseID(1), chaseID(3)}}
	if got := build(t, chaseRequest(100, 4, same)).Chase; got.Ending != EndsPoint || got.Reach != 0 {
		t.Fatalf("one point: %+v", got)
	}
	// Unequal speeds: a pair closes while the others are on their way.
	uneven := ringOf(6, math.Pi/3, 0.6)
	uneven.Chase.Pursuit.Pursuers[2].Speed = 3
	got := build(t, chaseRequest(150, 4, until(uneven, 0, MeetJoin))).Chase
	if got.Ending != EndsSome || got.Capture == nil || got.Capture.Pursuer != 2 || len(got.Met) != 1 || !slices.Equal(got.Met[0], []string{chaseID(2), chaseID(3)}) {
		t.Fatalf("some: %+v, %+v", got, got.Capture)
	}
	if got := build(t, chaseRequest(150, 4, until(ringOf(6, math.Pi/3, 0.6), 1, MeetJoin))).Chase; got.Ending != EndsApart || got.Final {
		t.Fatalf("apart: %+v", got)
	}
	alone := ringOf(4, math.Pi/2, 0.7)
	alone.Omit = []string{chaseID(0), chaseID(2), chaseID(3)}
	if got := build(t, chaseRequest(100, 4, alone)).Chase; got.Ending != EndsAlone || len(got.Neighbors) != 0 {
		t.Fatalf("alone: %+v", got)
	}
}

// The gaps are each printed pursuer's with the next, round to the first, and the
// moments put everyone where they are at one time.
func TestChaseGapsAndMoments(t *testing.T) {
	src := until(ringOf(6, math.Pi/3, 0.6), 1.5, MeetApart)
	s := build(t, chaseRequest(150, 4, src))
	if n := len(s.Chase.Neighbors); n != 6 {
		t.Fatalf("%d gaps", n)
	}
	for i, g := range s.Chase.Neighbors {
		if g.IDs != [2]string{chaseID(i), chaseID((i + 1) % 6)} || math.Abs(g.Gap-s.Chase.Neighbors[0].Gap) > 0.1 {
			t.Fatalf("gap %d: %+v", i, g)
		}
	}
	times := s.Chase.Times
	if len(times) != pathMoments || times[0] != 0 || times[len(times)-1] != 1.5 {
		t.Fatalf("%v", times)
	}
	for k := range 6 {
		at := s.Chase.Places[k]
		for i, now := range times {
			// The gap of a regular chase closes at v(1 − cos 60°).
			next := s.Chase.Places[(k+1)%6][i]
			w := vec3(at[i]).sub(next).norm() / s.Scale
			start := math.Hypot(1, 1.2)
			if i == 0 && math.Abs(w-start) > 1e-6 {
				t.Fatalf("starts %g apart", w)
			}
			if !(w <= start+1e-6-0.5*now) {
				t.Fatalf("t = %g: %g apart", now, w)
			}
		}
	}
}

// Printed separately, paths that all reach the disk get a foot each and a route,
// one that never reaches it is named, and joined ones are one piece.
func TestChasePrintedSeparately(t *testing.T) {
	apart := func(src PathSource) PathSolidRequest {
		q := chaseRequest(120, 4, src)
		q.Base = &PathBase{Thickness: 4, Sink: 1, Margin: 4}
		q.Separate = &PathSeparate{Fit: 0.15, End: 0.2}
		return q
	}
	low := until(ringOf(6, 2*math.Pi/3, 1.5), 1.2, MeetApart)
	low.Omit = []string{chaseID(0), chaseID(2), chaseID(4)}
	s := build(t, apart(low))
	if bad := failing(s); len(bad) > 0 {
		t.Fatal(bad, check(s, "assembly").Detail, check(s, "feet").Detail)
	}
	if !s.Separate.Assembly.Found || len(s.Separate.Pieces) != 4 || s.Separate.Pieces[0].Name != "Pursuer 2" {
		t.Fatalf("%+v", s.Separate)
	}
	refused := func(q PathSolidRequest, words ...string) {
		t.Helper()
		_, err := BuildPathSolid(q, DefaultPathLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != "separate" {
			t.Fatalf("%v", err)
		}
		for _, w := range words {
			if !strings.Contains(fe.Message, w) {
				t.Fatalf("%q says nothing of %q", fe.Message, w)
			}
		}
	}
	// The whirlpool's four legs, lifted straight out.
	legs := until(ringOf(8, math.Pi/4, 1.2), 2.2, MeetApart)
	legs.Omit = []string{chaseID(0), chaseID(2), chaseID(4), chaseID(6)}
	if s := build(t, apart(legs)); !s.Validated || len(s.Separate.Pieces) != 5 {
		t.Fatalf("four legs: %v", failing(s))
	}
	// Paths that lean over one another need a turn to come apart, or never do:
	// then the piece says which, and splits nothing.
	wound := func(end float64, omit []string, starts ...[3]float64) PathSolidRequest {
		src := nearCollision()
		src.Chase.Pursuit.Pursuers = nil
		for _, s := range starts {
			src.Chase.Pursuit.Pursuers = append(src.Chase.Pursuit.Pursuers, engine3.SpatialPursuer{X: s[0], Y: s[1], Z: s[2], Speed: 1})
		}
		src.Omit = omit
		q := apart(until(src, end, MeetApart))
		q.Size, q.Diameter, q.Base.Sink = 150, 3, 0.75
		return q
	}
	turned := build(t, wound(1.421, []string{chaseID(3)}, [3]float64{0.55, -0.35, -1}, [3]float64{-0.95, -0.05, -1}, [3]float64{-0.3, 0.8, -1}, [3]float64{-0.45, 0.65, 1.1}))
	if !turned.Validated || !slices.ContainsFunc(turned.Separate.Assembly.Steps, func(s AssemblyStep) bool { return s.Screw.Hand != 0 }) {
		t.Fatalf("a turn: %v, %+v", failing(turned), turned.Separate.Assembly)
	}
	locked := build(t, wound(2.332, []string{chaseID(3), chaseID(4)}, [3]float64{-0.8, 0.8, -1}, [3]float64{0.15, 0.2, -1}, [3]float64{0.9, -0.85, -1}, [3]float64{-0.55, -0.85, 1.35}, [3]float64{0.2, 0.8, 1.75}))
	if ci := check(locked, "assembly"); locked.Validated || ci.Status != StatusFail || !strings.Contains(ci.Detail, "no straight lift or screw separates Pursuer 2 and Pursuer 3") || check(locked, "clearance").Status != StatusPass {
		t.Fatalf("%v: %s", failing(locked), ci.Detail)
	}
	if got := locked.Separate; !slices.Equal(got.Assembly.Blocked, []int{1, 2}) || len(got.Pieces) != 4 {
		t.Fatalf("%+v", got)
	}
	high := low
	high.Omit = []string{chaseID(0), chaseID(4), chaseID(5)}
	refused(apart(high), "Pursuer 3", "never reaches the disk")
	refused(apart(until(low, 0, MeetJoin)), "one piece")
}

// The file names each pursuer's own part in chase order, then the disk and the
// posts, records how the chase ended, and holds no screen color.
func TestChasePackageNamesItsPaths(t *testing.T) {
	src := until(ringOf(6, math.Pi/3, 0.6), 0, MeetJoin)
	src.Omit = []string{chaseID(1)}
	q := chaseRequest(150, 4, src)
	q.Posts = []PathPost{{Member: chaseID(0), T: 0.3, Diameter: 4}}
	s := build(t, q)
	model := packageParts(t, s.Package)["3D/3dmodel.model"]
	at := 0
	for _, name := range []string{"Pursuer 1", "Pursuer 3", "Pursuer 4", "Pursuer 5", "Pursuer 6", "Joint", "Base", "Post 1", "Tangent Garden chase"} {
		i := strings.Index(model[at:], `name="`+name+`"`)
		if i < 0 {
			t.Fatalf("no part named %q after the last", name)
		}
		at += i
	}
	record := model[strings.Index(model, "tg:source"):]
	record = record[:strings.Index(record, "</metadata>")]
	if !strings.Contains(record, "close") || !strings.Contains(record, "capture") {
		t.Fatal(record)
	}
	if strings.Contains(strings.ToLower(model), "color") {
		t.Fatal("a color reached the file")
	}
}

func TestChasePathRefusals(t *testing.T) {
	base := func() PathSolidRequest { return chaseRequest(150, 4, ringOf(6, math.Pi/3, 0.6)) }
	for name, c := range map[string]struct {
		change func(*PathSolidRequest)
		field  string
	}{
		"meet":    {func(q *PathSolidRequest) { q.Sources[0].Chase.Meet = "touch" }, "sources.0.chase.meet"},
		"late":    {func(q *PathSolidRequest) { q.Sources[0].Chase.End = 8 }, "sources.0.chase.end"},
		"still":   {func(q *PathSolidRequest) { q.Sources[0].Chase.Pursuit.Pursuers[1].Speed = 0 }, "sources.0.chase.pursuers"},
		"capture": {func(q *PathSolidRequest) { q.Sources[0].Chase.Pursuit.Capture = 0 }, "sources.0.chase.pursuit.capture"},
		"joint":   {func(q *PathSolidRequest) { q.Joints = [][2]int{{0, 1}} }, "joints.0"},
	} {
		q := base()
		c.change(&q)
		_, err := BuildPathSolid(q, DefaultPathLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// cut is line, its chords cut to at most half a millimeter.
func cut(ps ...vec3) *member {
	out := []vec3{ps[0]}
	for i := 1; i < len(ps); i++ {
		n := int(math.Ceil(2 * ps[i].sub(ps[i-1]).norm()))
		for k := 1; k <= n; k++ {
			out = append(out, ps[i-1].add(ps[i].sub(ps[i-1]).mul(float64(k)/float64(n))))
		}
	}
	return line(out...)
}

// Two paths end together, and one of them also brushes that end long before:
// the joint excuses neither its pass of the other path nor of its own end.
func TestMeetingExcusesOnlyBothEnds(t *testing.T) {
	const r, c, need = 2., 1., 1.
	a := cut(vec3{-50, 0, 0}, vec3{})
	straight := cut(vec3{30, 0, 0}, vec3{})
	m, err := meetAll([]*member{a, straight}, r, c, need, DefaultPathLimits)
	if err != nil || len(m.joint) != 1 || len(m.passes)+len(m.self) != 0 {
		t.Fatalf("end to end: %+v, %v", m, err)
	}
	if got := m.length[[2]int{0, 1}]; math.Abs(got-5) > 0.5 {
		t.Fatalf("joined over %g mm, not 5", got)
	}
	// Its corner stands 4.5 mm from its own last stretch and 4.9 mm from a's
	// end, half a millimeter or less of air.
	brushing := cut(vec3{2, 4.5, -40}, vec3{2, 4.5, 0}, vec3{2, 44.5, 0}, vec3{30, 44.5, 0}, vec3{30, 0, 0}, vec3{})
	m, err = meetAll([]*member{a, brushing}, r, c, need, DefaultPathLimits)
	if err != nil || len(m.joint) != 1 {
		t.Fatalf("brushing: %+v, %v", m, err)
	}
	if len(m.passes) != 1 || math.Abs(m.passes[0].d-math.Hypot(2, 4.5)) > 1e-9 {
		t.Fatalf("the other path's pass: %+v", m.passes)
	}
	if p, ok := m.self[1]; !ok || math.Abs(p.d-4.5) > 1e-9 {
		t.Fatalf("its own: %+v", m.self)
	}
	// A third path's tube through that gap fills it.
	through := cut(vec3{1, 2.5, -40}, vec3{1, 2.5, 40})
	trees := []*boxTree{newBoxTree(a), newBoxTree(brushing), newBoxTree(through)}
	if p := m.passes[0]; !filledBy(trees, p, r, c) || filledBy(trees[:2], p, r, c) {
		t.Fatalf("filled: %+v", p)
	}
}

// One point means one point: ends a thousandth of a millimeter apart are only
// near one place, and ends just past a tube's width are apart.
func TestEndingsAreToldByDistance(t *testing.T) {
	for _, c := range []struct {
		gap  float64
		want string
	}{{0, EndsPoint}, {1e-3, EndsClose}, {3.9, EndsClose}, {4.1, EndsApart}} {
		ms := []*member{line(vec3{-50, 0, 90}, vec3{0, 0, 90}), line(vec3{50, 0, 90}, vec3{c.gap, 0, 90})}
		var f PathChase
		if f.endings(ms, []int{0, 1}, 2); f.Ending != c.want || math.Abs(f.Reach-c.gap) > 1e-12 {
			t.Errorf("%g mm apart: %q, %g", c.gap, f.Ending, f.Reach)
		}
	}
}

// A chase stopped where its ends just miss is offered its own end to be joined
// at, kept apart or not.
func TestChaseCutShortIsOfferedItsEnd(t *testing.T) {
	q := chaseRequest(150, 4, until(ringOf(4, math.Pi/2, math.Sqrt2/2), 1.56, MeetApart))
	if got := build(t, q).Chase; got.Ending != EndsApart || got.Nearest > 5 {
		t.Fatalf("the ends lie %g mm apart, %s", got.Nearest, got.Ending)
	}
	for meet, kind := range map[string]string{MeetApart: "join", MeetJoin: "end"} {
		q.Sources[0] = until(q.Sources[0], 1.56, meet)
		fit, err := FitFlight(q, DefaultPathLimits)
		if err != nil || fit.Clear {
			t.Fatalf("%s: %+v, %v", meet, fit, err)
		}
		i := slices.IndexFunc(fit.Remedies, func(m FlightRemedy) bool { return m.Kind == kind })
		if i < 0 || fit.Remedies[i].End != fit.Stop || fit.Remedies[i].Meet != MeetJoin {
			t.Fatalf("%s: %+v", meet, fit)
		}
		if s := build(t, fit.Remedies[i].apply(q)); !s.Validated || s.Chase.Ending != EndsClose {
			t.Fatalf("%s: %v", meet, failing(s))
		}
	}
}

// Paths and joint together are every point within the tube's radius of the
// paths: whatever lies on one of them is covered, and no surface strays outside.
func TestJointMakesThePathsWhole(t *testing.T) {
	s := build(t, chaseRequest(150, 4, until(ringOf(6, math.Pi/3, 0.6), 0, MeetJoin)))
	r := s.Radius
	var trees []*boxTree
	for _, m := range s.members {
		trees = append(trees, newBoxTree(m))
	}
	far := func(p vec3) float64 {
		best := math.Inf(1)
		for _, tr := range trees {
			d, _, _ := tr.segment(p, p, best)
			best = math.Min(best, d)
		}
		return best
	}
	tubes := &Mesh{V: s.Solid.V}
	var parts []int32
	base := slices.IndexFunc(s.Components, func(c ComponentReport) bool { return c.Base })
	for i, k := range s.Parts {
		if int(k) != base {
			tubes.T = append(tubes.T, s.Solid.T[3*i:3*i+3]...)
			parts = append(parts, k)
			for _, v := range s.Solid.T[3*i : 3*i+3] {
				if d := far(s.Solid.vertex(v)); d > r+0.03 {
					t.Fatalf("part %d reaches %g mm from the paths", k, d)
				}
			}
		}
	}
	summit := vec3(s.Offset)
	for _, m := range s.members {
		for i := len(m.p) - 1; i > 0 && m.p[i].sub(summit).norm() < 6*r; i -= 2 {
			for _, d := range []vec3{{}, {0, 0, 0.93 * r}, {0, 0, -0.93 * r}} {
				if p := m.p[i].add(d); !slices.Contains(insideParity(tubes, parts, len(s.Components), p), true) {
					t.Fatalf("%s is hollow %g mm from the meeting", m.id, p.sub(summit).norm())
				}
			}
		}
	}
}

// A path is cut where it first curls tighter than the tube, its turn starting at
// the very point its swept part ends, and only when all of that lies in the
// joint: one that curls so anywhere else stays whole.
func TestSplitCutsOnlyInsideTheJoint(t *testing.T) {
	m := line(vec3{}, vec3{10, 0, 0}, vec3{20, 0, 0}, vec3{30, 0, 0}, vec3{40, 0, 0}, vec3{50, 0, 0})
	m.kappa = []float64{0, 0, 0, 0.1, 0.9, 2}
	m.tan = make([]vec3, len(m.p))
	arm, turn := m.split(map[int]bool{3: true, 4: true}, 2)
	if arm == nil || arm.p[len(arm.p)-1] != m.p[3] || turn.p[0] != m.p[3] || turn.p[len(turn.p)-1] != m.p[5] || arm.length != 30 || turn.length != 20 || turn.s[0] != 0 {
		t.Fatalf("%+v, %+v", arm, turn)
	}
	if arm, turn = m.split(map[int]bool{4: true}, 2); arm != nil || turn != nil {
		t.Fatalf("cut before the joint: %+v, %+v", arm, turn)
	}
	m.kappa[1] = 2
	if arm, _ = m.split(map[int]bool{3: true, 4: true}, 2); arm != nil {
		t.Fatalf("cut at its start: %+v", arm)
	}
}

// Parts checked alone make one verdict: an open, inside-out or undecided one
// spoils it, whichever comes first.
func TestReportsOfPartsAddUp(t *testing.T) {
	good := Report{Closed: true, Oriented: true, Components: 1, Volume: 2}
	for _, bad := range []Report{{Oriented: true}, {Closed: true}, {Closed: true, Oriented: true, Unresolved: true}} {
		for _, parts := range [][2]Report{{good, bad}, {bad, good}} {
			got := Report{}.with(parts[0], true).with(parts[1], false)
			if got.Closed != bad.Closed || got.Oriented != bad.Oriented || got.Unresolved != bad.Unresolved {
				t.Fatalf("%+v with %+v makes %+v", parts[0], parts[1], got)
			}
		}
	}
	if got := good.with(good, false); !got.Closed || !got.Oriented || got.Components != 2 || got.Volume != 4 {
		t.Fatalf("%+v", got)
	}
}
