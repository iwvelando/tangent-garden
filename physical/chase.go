package physical

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"tangentgarden/engine/cyclic"
	"tangentgarden/engine3"
)

// A spatial chase, printed (docs/mathematics.md, Printed chases): every
// pursuer's own path, replayed, as a tube of its own. Paths that end together
// may be joined there, and only there. Each stays a closed part of its own,
// named in chase order, which the slicer unites with the others as it does a
// disk or a post, so that a path is still one pursuer's wherever it goes.

// ChaseSource is an interval of a chase and how its paths meet: MeetApart, the
// default, or MeetJoin, joined where they end together.
type ChaseSource struct {
	engine3.ChaseRequest
	Meet string `json:"meet,omitempty"`
}

// How printed paths end: at one point to rounding, all within one piece of
// tube of one another, only some of them so, or none. A lone path ends alone.
const (
	EndsPoint = "point"
	EndsClose = "close"
	EndsSome  = "some"
	EndsApart = "apart"
	EndsAlone = "alone"
)

// pathMoments is how many equal times a report places every pursuer at.
const pathMoments = 65

// toolRoom is the gap, in millimeters, a small flush cutter needs beside a
// tube to take a support out.
const toolRoom = 3.

// PathChase is what a chase became. Reason, Time and Capture are how the
// whole run ended, and Final whether the print reaches that; Within is the
// capture distance in millimeters. Ending is how the printed paths end, Nearest
// and Reach the least and greatest distance between two of their ends, and Met
// the pursuers whose ends lie together, by ID. Joined are the pairs joined
// there. Places are every printed pursuer's position at each of Times.
type PathChase struct {
	Source    int             `json:"source"`
	Reason    string          `json:"reason"`
	Time      float64         `json:"time"`
	Capture   *cyclic.Capture `json:"capture"`
	Final     bool            `json:"final"`
	Within    float64         `json:"within"`
	Meet      string          `json:"meet"`
	Ending    string          `json:"ending"`
	Nearest   float64         `json:"nearest"`
	Reach     float64         `json:"reach"`
	Met       [][]string      `json:"met"`
	Joined    []FamilyJoin    `json:"joined"`
	Neighbors []FamilyGap     `json:"neighbors"`
	Times     []float64       `json:"times"`
	Places    [][][3]float64  `json:"places"`
}

// chaseID names a chase's path by its pursuer, numbered from 0.
func chaseID(k int) string { return fmt.Sprintf("chase/%d", k+1) }

func chaseLabel(k int) string { return fmt.Sprintf("Pursuer %d", k+1) }

// joins is whether a source's paths are joined where they end together.
func (s PathSource) joins() bool { return s.Chase != nil && s.Chase.Meet == MeetJoin }

// chasePaths are a chase's members in world units, one per pursuer: those left
// out are offered without a path.
func chasePaths(i int, src PathSource) ([]worldPath, error) {
	if m := src.Chase.Meet; m != "" && m != MeetApart && m != MeetJoin {
		return nil, &FieldError{fmt.Sprintf("sources.%d.chase.meet", i), "Paths keep apart or join where they end together."}
	}
	chase, err := src.Chase.Chase(func(k int) bool { return !slices.Contains(src.Omit, chaseID(k)) })
	if err != nil {
		return nil, replayError(i, "chase", err)
	}
	var paths []worldPath
	for k := range src.Chase.Pursuit.Pursuers {
		w := worldPath{id: chaseID(k), label: chaseLabel(k), source: i, chase: chase}
		for _, f := range chase.Paths {
			if f.Seed == k {
				w.at, w.lo, w.hi, w.knots, w.flight = f.At, f.Lo, f.Hi, f.Knots, &f
			}
		}
		paths = append(paths, w)
	}
	return paths, nil
}

// meeting is where the members of a joined chase meet: each joined pair's
// nearest place in the common stretch, the near misses no joint excuses, and
// each member's nearest pass of its own strands outside the stretches where it
// is joined.
type meeting struct {
	joint map[[2]int]nearPair
	// length is how long the longer of a pair's stretches in their joint is.
	length map[[2]int]float64
	passes []nearPair
	self   map[int]nearPair
	// held are each member's chords within a joint.
	held map[int]map[int]bool
}

// meet finds where members of end together. Two paths are joined when both are
// near each other all the way to a common end, the last or the first of each,
// and overlap there with a neck of need: only that stretch is excused. Any other
// place where two of them come within the clearance is a miss, unless a third
// tube fills it. pairs are every near pair, nearest first.
func meet(ms []*member, trees []*boxTree, of []int, pairs []nearPair, r, c, need float64) meeting {
	out := meeting{joint: map[[2]int]nearPair{}, length: map[[2]int]float64{}, self: map[int]nearPair{}, held: map[int]map[int]bool{}}
	errs := func(p nearPair) float64 { return ms[p.a].err + ms[p.b].err }
	short := func(p nearPair) bool { return p.d-2*r-errs(p) < c }
	between := map[[2]int][]nearPair{}
	for _, p := range pairs {
		if !short(p) || !slices.Contains(of, p.a) || !slices.Contains(of, p.b) {
			continue
		}
		if p.a > p.b {
			p.a, p.b, p.ai, p.bi = p.b, p.a, p.bi, p.ai
		}
		between[[2]int{p.a, p.b}] = append(between[[2]int{p.a, p.b}], p)
	}
	for _, i := range of {
		out.held[i] = map[int]bool{}
	}
	// run is how many chords in a row lie near, from a member's one end.
	run := func(m *member, near map[int]bool, last bool) map[int]bool {
		got := map[int]bool{}
		for k := range m.segments() {
			if last {
				k = m.segments() - 1 - k
			}
			if !near[k] {
				break
			}
			got[k] = true
		}
		return got
	}
	for x, a := range of {
		for _, b := range of[x+1:] {
			k := [2]int{a, b}
			nearA, nearB := map[int]bool{}, map[int]bool{}
			for _, p := range between[k] {
				nearA[p.ai], nearB[p.bi] = true, true
			}
			excused := func(nearPair) bool { return false }
			for _, last := range []bool{true, false} {
				ra, rb := run(ms[a], nearA, last), run(ms[b], nearB, last)
				i := slices.IndexFunc(between[k], func(p nearPair) bool { return ra[p.ai] && rb[p.bi] })
				if i < 0 {
					continue
				}
				p := between[k][i]
				if d := p.d + errs(p); d >= 2*r || 2*math.Sqrt(r*r-d*d/4) < need {
					continue
				}
				if was, ok := out.joint[k]; !ok || p.d < was.d {
					out.joint[k] = p
				}
				for m, chords := range map[int]map[int]bool{a: ra, b: rb} {
					lo, hi := math.Inf(1), 0.
					for i := range chords {
						out.held[m][i] = true
						lo = math.Min(lo, ms[m].s[i])
						p, q := ms[m].segment(i)
						hi = math.Max(hi, ms[m].s[i]+q.sub(p).norm())
					}
					out.length[k] = math.Max(out.length[k], hi-lo)
				}
				other := excused
				excused = func(p nearPair) bool { return ra[p.ai] && rb[p.bi] || other(p) }
			}
			for _, p := range between[k] {
				if !excused(p) && !filledBy(trees, p, r, c) {
					out.passes = append(out.passes, p)
					break
				}
			}
		}
	}
	for _, i := range of {
		for _, p := range between[[2]int{i, i}] {
			if !(out.held[i][p.ai] && out.held[i][p.bi]) && !filledBy(trees, p, r, c) {
				out.self[i] = p
				break
			}
		}
	}
	return out
}

// split cuts an open path that curls tighter than the tube only at its last end,
// all of that within the held chords: the part before, which a sweep can follow,
// and the last turn from there. Both are nil where it curls anywhere else.
func (m *member) split(held map[int]bool, r float64) (arm, turn *member) {
	// A quarter more than the tube's radius, short of where its rings crowd.
	at := slices.IndexFunc(m.kappa, func(k float64) bool { return k*1.25*r > 1 }) - 1
	if at < 1 || m.closed {
		return nil, nil
	}
	for k := at; k < m.segments(); k++ {
		if !held[k] {
			return nil, nil
		}
	}
	part := func(from, to int) *member {
		out := &member{id: m.id, label: m.label, source: m.source, err: m.err, p: m.p[from:to], tan: m.tan[from:to], kappa: m.kappa[from:to]}
		for _, s := range m.s[from:to] {
			out.s = append(out.s, s-m.s[from])
		}
		out.length = out.s[len(out.s)-1]
		return out
	}
	return part(0, at+1), part(at, len(m.p))
}

// filledBy is whether another member's tube fills the place midway between two
// strands, to within half the clearance.
func filledBy(trees []*boxTree, p nearPair, r, c float64) bool {
	for k, t := range trees {
		if k != p.a && k != p.b {
			if d, _, _ := t.segment(p.at, p.at, r+c/2); !math.IsInf(d, 1) {
				return true
			}
		}
	}
	return false
}

// meetAll is where every member of a joined chase meets, scanned anew.
func meetAll(ms []*member, r, c, need float64, lim PathLimits) (meeting, error) {
	worst := 0.
	for _, m := range ms {
		worst = math.Max(worst, m.err)
	}
	scan, err := scanPairs(ms, 2*r+c+2*worst, math.Pi*(r+c/2), lim)
	if err != nil {
		return meeting{}, err
	}
	nearestFirst(scan.close)
	of, trees := make([]int, len(ms)), make([]*boxTree, len(ms))
	for i, m := range ms {
		of[i], trees[i] = i, newBoxTree(m)
	}
	return meet(ms, trees, of, scan.close, r, c, need), nil
}

// breaks is the nearest place a joined chase's members come within the clearance
// without meeting, two paths' before one's own strands.
func (m meeting) breaks() (pass nearPair, broken bool) {
	for _, p := range m.self {
		if !broken || p.d < pass.d {
			pass, broken = p, true
		}
	}
	for _, p := range m.passes {
		if !broken || p.d < pass.d || pass.a == pass.b {
			pass, broken = p, true
		}
	}
	return pass, broken
}

// endings describes how the members of end, by their last samples: the
// groups whose ends lie within a tube of one another, in order.
func (c *PathChase) endings(ms []*member, of []int, r float64) {
	c.Ending, c.Met = EndsAlone, [][]string{}
	if len(of) < 2 {
		return
	}
	last := func(i int) vec3 { return ms[i].p[len(ms[i].p)-1] }
	size := 0.
	group := map[int]int{}
	for _, i := range of {
		group[i] = i
		size = math.Max(size, last(i).norm())
	}
	c.Nearest = math.Inf(1)
	for x, i := range of {
		for _, j := range of[x+1:] {
			d := last(i).sub(last(j)).norm()
			c.Nearest, c.Reach = math.Min(c.Nearest, d), math.Max(c.Reach, d)
			if d < 2*r {
				a, b := group[i], group[j]
				for _, k := range of {
					if group[k] == b {
						group[k] = a
					}
				}
			}
		}
	}
	for _, i := range of {
		var ids []string
		for _, j := range of {
			if group[j] == i {
				ids = append(ids, ms[j].id)
			}
		}
		if len(ids) > 1 {
			c.Met = append(c.Met, ids)
		}
	}
	switch {
	case c.Reach <= 1e-9*size:
		c.Ending = EndsPoint
	case len(c.Met) == 0:
		c.Ending = EndsApart
	case len(c.Met[0]) == len(of):
		c.Ending = EndsClose
	default:
		c.Ending = EndsSome
	}
}

// moments places the members of at equal times of the interval, where they
// print.
func (c *PathChase) moments(ms []*member, of []int) {
	m := ms[of[0]]
	lo, hi := m.t[0], m.end
	c.Times, c.Places = make([]float64, pathMoments), make([][][3]float64, len(of))
	for i := range c.Times {
		u := float64(i) / (pathMoments - 1)
		c.Times[i] = lo*(1-u) + hi*u
	}
	for k, i := range of {
		for _, t := range c.Times {
			s, _ := ms[i].place(t)
			c.Places[k] = append(c.Places[k], ms[i].along(s))
		}
	}
}

// access notes how much tube has another strand, outside the joints, too near
// for a cutter to take a support out from between them.
func access(ms []*member, of []int, held map[int]map[int]bool, r, c float64, lim PathLimits) (CheckItem, error) {
	item := CheckItem{ID: "access", Label: "Room for a cutter", Evidence: Sampled, Limit: toolRoom, Status: StatusPass}
	scan, err := scanPairs(ms, 2*r+toolRoom, math.Pi*(r+math.Max(c, toolRoom)/2), lim)
	if err != nil {
		return item, err
	}
	tight := map[[2]int]bool{}
	least := math.Inf(1)
	for _, p := range scan.close {
		if p.d-2*r >= toolRoom || !slices.Contains(of, p.a) || !slices.Contains(of, p.b) || held[p.a][p.ai] && held[p.b][p.bi] {
			continue
		}
		least = math.Min(least, math.Max(0, p.d-2*r))
		tight[[2]int{p.a, p.ai}], tight[[2]int{p.b, p.bi}] = true, true
	}
	length, whole := 0., 0.
	for _, i := range of {
		for k := range ms[i].segments() {
			a, b := ms[i].segment(k)
			l := b.sub(a).norm()
			whole += l
			if tight[[2]int{i, k}] {
				length += l
			}
		}
	}
	item.Value = length
	if length == 0 {
		item.Detail = fmt.Sprintf("every strand leaves the %s mm a small cutter needs to take out supports", mm(toolRoom))
		return item, nil
	}
	item.Status = StatusWarn
	item.Detail = fmt.Sprintf("along %s of %s mm of tube another strand lies within %s mm, %s mm at the nearest: too close for a small cutter to take out supports", grouped(math.Round(length)), grouped(math.Round(whole)), mm(toolRoom), mm(least))
	item.Hint = "Stand the piece so that no support is needed there, or enlarge it."
	return item, nil
}

// joinedPaths are the pursuers joined to another: every one printed, or by name.
func (c *PathChase) joinedPaths(ms []*member) string {
	var names []string
	for _, m := range ms {
		if slices.ContainsFunc(c.Joined, func(j FamilyJoin) bool { return j.IDs[0] == m.id || j.IDs[1] == m.id }) {
			names = append(names, strings.ToLower(m.label))
		}
	}
	if len(names) == len(ms) && len(names) > 2 {
		return fmt.Sprintf("all %d paths are joined", len(names))
	}
	return listed(names) + " are joined"
}

// endJoints are the pairs of members joined at their last ends, for how the
// piece stands.
func endJoints(met map[[2]int]nearPair, ms []*member) [][2]int {
	var out [][2]int
	for k, p := range met {
		if p.ai > ms[k[0]].segments()/2 && p.bi > ms[k[1]].segments()/2 {
			out = append(out, k)
		}
	}
	slices.SortFunc(out, func(a, b [2]int) int { return slices.Compare(a[:], b[:]) })
	return out
}

// with adds another solid's report: every count and measure of both, closed and
// oriented only where both are.
func (r Report) with(o Report, first bool) Report {
	if first {
		return o
	}
	r.Closed, r.Oriented, r.Unresolved = r.Closed && o.Closed, r.Oriented && o.Oriented, r.Unresolved || o.Unresolved
	r.Boundary += o.Boundary
	r.Nonmanifold += o.Nonmanifold
	r.NonmanifoldVertices += o.NonmanifoldVertices
	r.Degenerate += o.Degenerate
	r.Components += o.Components
	r.Nested += o.Nested
	r.Volume += o.Volume
	r.Area += o.Area
	r.SelfIntersections += o.SelfIntersections
	r.Touching += o.Touching
	r.PairTests += o.PairTests
	for k := range 3 {
		r.Min[k], r.Max[k] = math.Min(r.Min[k], o.Min[k]), math.Max(r.Max[k], o.Max[k])
	}
	return r
}

// endsJoined are the pairs of placed members a request joins at their last ends.
func (q PathSolidRequest) endsJoined(ms []*member, lim PathLimits) ([][2]int, error) {
	if len(q.Sources) != 1 || !q.Sources[0].joins() {
		return nil, nil
	}
	m, err := meetAll(ms, q.Diameter/2, q.Clearance, math.Max(q.Profile.Strut, q.Profile.XYDetail), lim)
	return endJoints(m.joint, ms), err
}
