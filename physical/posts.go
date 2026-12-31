package physical

import (
	"fmt"
	"math"
	"slices"
	"sort"
	"strconv"
)

// Posts under a path. A post is visible furniture, never part of the curve:
// a plain vertical rod from the bed, through the disk, up into the tube at
// one named place. Like the disk it is a closed part of its own, which the
// slicer unions with the tube, and never a declared joint.

// PathPost stands a rod of Diameter under the member with the ID Member, at
// the parameter T of its curve: a flight's own time, so that a post stays
// where it is when the interval round it changes.
type PathPost struct {
	Member   string  `json:"member"`
	T        float64 `json:"t"`
	Diameter float64 `json:"diameter"`
}

// standingPost is a post in millimeters: its member's index, the centerline
// point it reaches and how far along the member that is.
type standingPost struct {
	PathPost
	member int
	top    vec3
	s      float64
}

// place is the arc length at the curve's parameter t, false outside it.
func (m *member) place(t float64) (float64, bool) {
	n := len(m.t)
	if n < 2 || !within(t, m.t[0], m.t[n-1]) {
		return 0, false
	}
	i := min(sort.SearchFloat64s(m.t, t), n-1)
	if i == 0 {
		return 0, true
	}
	return m.s[i-1] + (m.s[i]-m.s[i-1])*(t-m.t[i-1])/(m.t[i]-m.t[i-1]), true
}

// time6 is a time to six digits.
func time6(t float64) string { return strconv.FormatFloat(t, 'g', 6, 64) }

// along is the member's point at arc length s.
func (m *member) along(s float64) vec3 {
	for i := range m.segments() {
		a, b := m.segment(i)
		l := b.sub(a).norm()
		if s <= m.s[i]+l || i == m.segments()-1 {
			return a.add(b.sub(a).mul(math.Max(0, math.Min(1, (s-m.s[i])/l))))
		}
	}
	return m.p[0]
}

// standPosts places the posts and checks them: each is no wider than the
// tube, ends inside it, and keeps the clearance c from every strand but the
// one it holds, near its joint, and from the other posts. A declared joint
// exempts a whole pair of members; a post is exempt only at its own place.
func standPosts(posts []PathPost, ms []*member, r, c, need float64) ([]standingPost, CheckItem, []PathMarker, error) {
	item := CheckItem{ID: "posts", Label: "Posts", Required: true, Evidence: Conservative, Limit: c, Value: math.Inf(1), Status: StatusPass}
	var out []standingPost
	var marks []PathMarker
	for i, q := range posts {
		at := fmt.Sprintf("posts.%d", i)
		k := slices.IndexFunc(ms, func(m *member) bool { return m.id == q.Member })
		if k < 0 {
			return nil, item, nil, &FieldError{at + ".member", fmt.Sprintf("Post %d stands under a curve that is not printed: remove it, or print that curve.", i+1)}
		}
		m := ms[k]
		if len(m.t) < 2 {
			return nil, item, nil, &FieldError{at + ".member", "Posts stand under curves given by a parameter, not under drawn points or circles."}
		}
		p := standingPost{PathPost: q, member: k}
		var on bool
		if p.s, on = m.place(q.T); !on {
			return nil, item, nil, &FieldError{at + ".t", fmt.Sprintf("Post %d must stand between t = %s and %s.", i+1, time6(m.t[0]), time6(m.t[len(m.t)-1]))}
		}
		if !within(q.Diameter, need, 2*r) {
			return nil, item, nil, &FieldError{at + ".diameter", fmt.Sprintf("A post must be %s–%s mm wide: from the thinnest tube the profile allows to the tube's own width.", mm(need), mm(2*r))}
		}
		p.top = m.along(p.s)
		out = append(out, p)
	}
	note := func(g float64, p vec3, who []int, what string) {
		if g < item.Value {
			item.Value = g
			item.Detail = what
		}
		if g < c {
			marks = append(marks, PathMarker{Kind: "post", At: p, Members: who, Detail: fmt.Sprintf("%s mm from a post", mm(math.Max(g, 0)))})
		}
	}
	for i, p := range out {
		rp := p.Diameter / 2
		foot := vec3{p.top[0], p.top[1], 0}
		for j, m := range ms {
			best, where := math.Inf(1), vec3{}
			for k := range m.segments() {
				a, b := m.segment(k)
				if j == p.member {
					// Its own strand leaves the rod within a turn's width.
					mid := m.s[k] + b.sub(a).norm()/2
					d := math.Abs(mid - p.s)
					if m.closed {
						d = math.Min(d, m.length-d)
					}
					if d < math.Pi*(r+c/2) {
						continue
					}
				}
				if d, x, _ := segmentDistance3(a, b, foot, p.top); d-r-rp-m.err < best {
					best, where = d-r-rp-m.err, x
				}
			}
			note(best, where, []int{j, j}, fmt.Sprintf("post %d comes within %s mm of a strand it does not hold", i+1, mm(math.Max(best, 0))))
		}
		for j := range i {
			g := math.Hypot(p.top[0]-out[j].top[0], p.top[1]-out[j].top[1]) - rp - out[j].Diameter/2
			note(g, p.top, []int{p.member, p.member}, fmt.Sprintf("posts %d and %d stand %s mm apart", j+1, i+1, mm(math.Max(g, 0))))
		}
	}
	if item.Value < c {
		item.Status = StatusFail
		item.Hint = "Move the post to another time, or thin it."
	}
	return out, item, marks, nil
}

// rod is a post's part: a flat foot on the bed and a hemispherical top, its
// center on the centerline, which a post no wider than the tube keeps
// inside it. The top is nine tenths of the post's radius, so its sphere
// never grazes the tube's own surface.
func rod(p standingPost, eps float64) *Mesh {
	rp := p.Diameter / 2
	if limit := 0.9 * rp; p.top[2] <= limit {
		return &Mesh{}
	}
	n := sweepSides(rp, eps)
	lat := n / 4
	m := &Mesh{}
	ring := func(z, radius float64) int32 {
		at := int32(len(m.V) / 3)
		for k := range n {
			s, c := math.Sincos(2 * math.Pi * float64(k) / float64(n))
			m.V = append(m.V, p.top[0]+radius*c, p.top[1]+radius*s, z)
		}
		return at
	}
	foot := int32(0)
	m.V = append(m.V, p.top[0], p.top[1], 0)
	rings := []int32{ring(0, rp), ring(math.Max(0.1, p.top[2]-0.5*rp), rp)}
	for j := 1; j < lat; j++ {
		s, c := math.Sincos(math.Pi / 2 * float64(j) / float64(lat))
		rings = append(rings, ring(p.top[2]+0.9*rp*s, 0.9*rp*c))
	}
	tip := int32(len(m.V) / 3)
	m.V = append(m.V, p.top[0], p.top[1], p.top[2]+0.9*rp)
	for k := range int32(n) {
		l := (k + 1) % int32(n)
		m.T = append(m.T, foot, rings[0]+l, rings[0]+k)
		for i := 0; i+1 < len(rings); i++ {
			a, b := rings[i], rings[i+1]
			m.T = append(m.T, a+k, a+l, b+l, a+k, b+l, b+k)
		}
		last := rings[len(rings)-1]
		m.T = append(m.T, last+k, last+l, tip)
	}
	return m
}

// standingPlaces are the places the tubes sink into the disk: the lowest
// point of each run of a member whose tube reaches below its top.
func standingPlaces(ms []*member, r, top float64) [][3]float64 {
	out := [][3]float64{}
	for _, m := range ms {
		in := false
		for _, p := range m.p {
			sunk := p[2]-r < top-1e-9
			switch {
			case sunk && !in:
				out = append(out, p)
			case sunk && p[2] < out[len(out)-1][2]:
				out[len(out)-1] = p
			}
			in = sunk
		}
	}
	return out
}

// tubeCenter is the tubes' own, their disk and posts left out: what a base
// has to hold up.
func tubeCenter(ms []*member) vec3 {
	var sum vec3
	total := 0.
	for _, m := range ms {
		for i := range m.segments() {
			a, b := m.segment(i)
			l := b.sub(a).norm()
			sum, total = sum.add(a.add(b).mul(l/2)), total+l
		}
	}
	return sum.mul(1 / total)
}

// leastCircle is the least circle, seen from above, round a few points: the
// smallest of those through two or three of them that holds the rest.
func leastCircle(ps []vec3) ([2]float64, float64) {
	best, reach := [2]float64{ps[0][0], ps[0][1]}, math.Inf(1)
	try := func(x, y float64) {
		R := 0.
		for _, p := range ps {
			R = math.Max(R, math.Hypot(p[0]-x, p[1]-y))
		}
		if R < reach {
			best, reach = [2]float64{x, y}, R
		}
	}
	try(ps[0][0], ps[0][1])
	for i := range ps {
		for j := range i {
			try((ps[i][0]+ps[j][0])/2, (ps[i][1]+ps[j][1])/2)
			for k := range j {
				ax, ay := ps[j][0]-ps[i][0], ps[j][1]-ps[i][1]
				bx, by := ps[k][0]-ps[i][0], ps[k][1]-ps[i][1]
				if d := 2 * (ax*by - ay*bx); math.Abs(d) > 1e-9 {
					a, b := ax*ax+ay*ay, bx*bx+by*by
					try(ps[i][0]+(by*a-ay*b)/d, ps[i][1]+(ax*b-bx*a)/d)
				}
			}
		}
	}
	return best, reach
}
