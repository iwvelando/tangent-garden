package physical

import (
	"fmt"
	"math"
	"slices"
	"sort"
	"strconv"
)

// How a flight stands, estimated and never enforced. Each strand is a chain
// of round Euler–Bernoulli beams, held where the disk grips it and on its
// posts. It says how far the piece's own weight bends it and how far a push
// of one newton moves its softest place. It is a guide for comparing stands
// and placing posts: it knows nothing of layers, supports, strength or how a
// shop's plastic was printed.

const (
	// The softer end of common printed plastics: PLA prints at about 2500
	// MPa, ABS and PETG at 1500–2000. Both figures scale as one over it.
	standModulus = 1500.   // MPa, N/mm²
	standPoisson = 0.36    //
	standDensity = 1.24e-6 // kg/mm³
	gravity      = 9.81    // m/s², so that kg·m/s² is newtons
	// leastTip is the tilt, in degrees, below which a nudge topples a piece.
	leastTip = 10.
	// standNodes bounds the beams of one strand.
	standNodes = 600
)

// StandReport is the estimate: the most a strand bends under its own weight
// and the most one newton moves it, in millimeters; how many places the disk
// grips and how many posts help; the least tilt, in degrees, that puts the
// center of mass past the disk's rim; and the members nothing holds.
type StandReport struct {
	Sag      float64 `json:"sag"`
	Push     float64 `json:"push"`
	Contacts int     `json:"contacts"`
	Posts    int     `json:"posts"`
	Tip      float64 `json:"tip"`
	Loose    []int   `json:"loose"`
}

type mat6 [36]float64

func (a *mat6) add(b *mat6) {
	for i := range a {
		a[i] += b[i]
	}
}

// solve6 returns a⁻¹ times the n columns of b, both row by row, by Cholesky
// factoring; ok is false where a is not positive definite.
func solve6(a mat6, b []float64, n int) ([]float64, bool) {
	scale := 0.
	for i := range 6 {
		scale = math.Max(scale, a[7*i])
	}
	for j := range 6 {
		for k := range j {
			a[7*j] -= a[6*j+k] * a[6*j+k]
		}
		if !(a[7*j] > 1e-13*scale) {
			return nil, false
		}
		a[7*j] = math.Sqrt(a[7*j])
		for i := j + 1; i < 6; i++ {
			for k := range j {
				a[6*i+j] -= a[6*i+k] * a[6*j+k]
			}
			a[6*i+j] /= a[7*j]
		}
	}
	x := slices.Clone(b)
	for c := range n {
		for i := range 6 {
			for k := range i {
				x[n*i+c] -= a[6*i+k] * x[n*k+c]
			}
			x[n*i+c] /= a[7*i]
		}
		for i := 5; i >= 0; i-- {
			for k := i + 1; k < 6; k++ {
				x[n*i+c] -= a[6*k+i] * x[n*k+c]
			}
			x[n*i+c] /= a[7*i]
		}
	}
	return x, true
}

// beam is a round beam's stiffness between two points, as its four 6×6
// blocks: forces and moments at each end by displacements and rotations.
func beam(p, q vec3, r float64) (aa, ab, bb mat6) {
	A, I := math.Pi*r*r, math.Pi*r*r*r*r/4
	GJ := standModulus / (2 * (1 + standPoisson)) * 2 * I
	v := q.sub(p)
	L := v.norm()
	x := v.mul(1 / L)
	h := vec3{0, 0, 1}
	if math.Abs(x[2]) > 0.9 {
		h = vec3{1, 0, 0}
	}
	y := h.cross(x).unit()
	z := x.cross(y)
	EA, k1, k2, k3, k4 := standModulus*A/L, 12*standModulus*I/L/L/L, 6*standModulus*I/L/L, 4*standModulus*I/L, 2*standModulus*I/L
	// put adds v·(e at row block R) ⊗ (f at column block C).
	put := func(m *mat6, R, C int, e, f vec3, v float64) {
		for i := range 3 {
			for j := range 3 {
				m[6*(3*R+i)+3*C+j] += v * e[i] * f[j]
			}
		}
	}
	for _, e := range []struct {
		m    *mat6
		s, t float64 // the ends' signs
		same bool
	}{{&aa, 1, 1, true}, {&ab, 1, -1, false}, {&bb, -1, -1, true}} {
		put(e.m, 0, 0, x, x, e.s*e.t*EA)
		put(e.m, 0, 0, y, y, e.s*e.t*k1)
		put(e.m, 0, 0, z, z, e.s*e.t*k1)
		put(e.m, 1, 1, x, x, e.s*e.t*GJ/L)
		b := k4
		if e.same {
			b = k3
		}
		put(e.m, 1, 1, y, y, b)
		put(e.m, 1, 1, z, z, b)
		// Shear by rotation at the column's end, and moment by displacement.
		put(e.m, 0, 1, y, z, e.s*k2)
		put(e.m, 0, 1, z, y, -e.s*k2)
		put(e.m, 1, 0, z, y, e.t*k2)
		put(e.m, 1, 0, y, z, -e.t*k2)
	}
	return
}

// chain is one member as beams between evenly spaced nodes.
type chain struct {
	p    []vec3
	s    []float64 // each node's place along its member
	r    float64
	hold []bool
	diag []mat6 // each node's block, its beams' alone
	next []mat6 // the block between node i and i+1
	load []float64
}

// seat is the disk a flight stands on, as its beams meet it: its center, its
// radius and its top.
type seat struct {
	at     [2]float64
	R, top float64
}

// seatOf is a request's disk under its seated members.
func seatOf(ms []*member, q PathSolidRequest) seat {
	at, R, _ := footing(ms, q)
	return seat{at, R, q.Base.Thickness}
}

// newChain cuts a member into beams about half its radius long, at most
// standNodes of them, held where the disk grips it.
func newChain(m *member, r float64, on seat) *chain {
	n := max(8, min(standNodes, int(math.Ceil(2*m.length/r)))) + 1
	c := &chain{r: r, p: make([]vec3, n), s: make([]float64, n), diag: make([]mat6, n), next: make([]mat6, n), load: make([]float64, n)}
	seg := 0
	for i := range n {
		c.s[i] = m.length * float64(i) / float64(n-1)
		for seg+1 < m.segments() && m.s[seg+1] < c.s[i] {
			seg++
		}
		a, b := m.segment(seg)
		l := b.sub(a).norm()
		c.p[i] = a.add(b.sub(a).mul(math.Max(0, math.Min(1, (c.s[i]-m.s[seg])/l))))
	}
	c.hold = c.grip(m, on)
	for i := 0; i+1 < n; i++ {
		aa, ab, bb := beam(c.p[i], c.p[i+1], r)
		c.diag[i].add(&aa)
		c.diag[i+1].add(&bb)
		c.next[i] = ab
		w := math.Pi * r * r * c.p[i+1].sub(c.p[i]).norm() * standDensity * gravity / 2
		c.load[i] += w
		c.load[i+1] += w
	}
	return c
}

// grip is which nodes the disk holds: those over it whose tube's underside lies
// at least a quarter of its width below its top. A place too short to hold a
// node, on a long flight, holds the nearest.
func (c *chain) grip(m *member, on seat) []bool {
	held := func(p vec3) bool {
		return on.top-(p[2]-c.r) >= c.r/2 && math.Hypot(p[0]-on.at[0], p[1]-on.at[1]) <= on.R
	}
	out := make([]bool, len(c.p))
	for i, p := range c.p {
		out[i] = held(p)
	}
	for i := 0; i < len(m.p); i++ {
		if !held(m.p[i]) {
			continue
		}
		from := m.s[i]
		for i+1 < len(m.p) && held(m.p[i+1]) {
			i++
		}
		if k := sort.SearchFloat64s(c.s, from); k == len(c.s) || c.s[k] > m.s[i] {
			out[c.node((from+m.s[i])/2)] = true
		}
	}
	return out
}

// prop is a post's stiffness where it meets the strand: a round upright beam
// held at the disk's top.
func prop(p vec3, top, r float64) mat6 {
	_, _, at := beam(vec3{p[0], p[1], math.Min(top, p[2]-r)}, p, r)
	return at
}

// node is the chain's node nearest arc length s.
func (c *chain) node(s float64) int {
	return max(0, min(len(c.s)-1, int(math.Round(s/c.s[len(c.s)-1]*float64(len(c.s)-1)))))
}

// time is node i's parameter on its member, rounded to a ten-thousandth of
// the interval's decade so that a proposed post reads as a short number.
func (c *chain) time(m *member, i int) float64 {
	k := max(1, min(len(m.s)-1, sort.SearchFloat64s(m.s, c.s[i])))
	t := m.t[k-1] + (m.t[k]-m.t[k-1])*(c.s[i]-m.s[k-1])/(m.s[k]-m.s[k-1])
	step := math.Pow(10, math.Floor(math.Log10(m.t[len(m.t)-1]-m.t[0]))-3)
	short, _ := strconv.ParseFloat(strconv.FormatFloat(math.Round(t/step)*step, 'g', 12, 64), 64)
	return math.Max(m.t[0], math.Min(m.t[len(m.t)-1], short))
}

// rest is what eliminated nodes leave their neighbor: stiffness and force.
type rest struct {
	k mat6
	f [6]float64
}

func (a *rest) add(b *rest) {
	a.k.add(&b.k)
	for i := range a.f {
		a.f[i] += b.f[i]
	}
}

// at is node i's own block, with any post's stiffness there.
func (c *chain) at(i int, props map[int]mat6) mat6 {
	d := c.diag[i]
	if k, found := props[i]; found {
		d.add(&k)
	}
	return d
}

// held is whether anything holds the chain: the disk or a post.
func (c *chain) held(props map[int]mat6) bool {
	return len(props) > 0 || slices.Contains(c.hold, true)
}

// sweep eliminates the chain's nodes toward its last one, or back toward its
// first, and returns what each node gains from those before it. tip is what the
// last node already has from the chains joined to it there.
func (c *chain) sweep(back bool, props map[int]mat6, tip *rest) ([]rest, bool) {
	n := len(c.p)
	// carry eliminates one node into its neighbor: its remaining block and
	// force d, f, and the block b from it to the neighbor. It returns what
	// the neighbor gains.
	carry := func(d mat6, f [6]float64, b *mat6) (rest, bool) {
		rhs := make([]float64, 42)
		for i := range 6 {
			copy(rhs[7*i:], b[6*i:6*i+6])
			rhs[7*i+6] = f[i]
		}
		x, ok := solve6(d, rhs, 7)
		var out rest
		if !ok {
			return out, false
		}
		for i := range 6 {
			for j := range 7 {
				v := 0.
				for k := range 6 {
					v += b[6*k+i] * x[7*k+j]
				}
				if j < 6 {
					out.k[6*i+j] = -v
				} else {
					out.f[i] = -v
				}
			}
		}
		return out, true
	}
	gain := make([]rest, n)
	if back && tip != nil {
		gain[n-1] = *tip
	}
	for k := range n - 1 {
		i, j := k, k+1
		if back {
			i, j = n-1-k, n-2-k
		}
		if c.hold[i] || c.hold[j] {
			continue
		}
		d, f := c.at(i, props), gain[i].f
		d.add(&gain[i].k)
		f[2] -= c.load[i]
		var b mat6
		if back {
			for r := range 6 {
				for q := range 6 {
					b[6*r+q] = c.next[j][6*q+r]
				}
			}
		} else {
			b = c.next[i]
		}
		g, ok := carry(d, f, &b)
		if !ok {
			// Nothing holds the piece on this side: it adds nothing but
			// its force, which the other pass still finds by its own
			// elimination. A free end's own beam moves rigidly.
			return nil, false
		}
		gain[j] = g
	}
	return gain, true
}

// lean is the whole chain as its last node feels it: the stiffness and the force
// that everything before it leaves there.
func (c *chain) lean(props map[int]mat6) (rest, bool) {
	gain, ok := c.sweep(false, props, nil)
	if !ok {
		return rest{}, false
	}
	n := len(c.p) - 1
	out := gain[n]
	d := c.at(n, props)
	out.k.add(&d)
	out.f[2] -= c.load[n]
	return out, true
}

// bend solves the chain with the posts' stiffness at their nodes, and tip's at
// its last where other chains are joined to it: the most its own weight moves a
// node, and the most one newton does, at its softest node in its softest
// direction. The matrix is block tridiagonal, so one pass each way gives every
// node's own block of the inverse.
func (c *chain) bend(props map[int]mat6, tip *rest) (sag, push float64, ok bool) {
	n := len(c.p)
	if tip == nil && !c.held(props) {
		return 0, 0, false
	}
	left, ok1 := c.sweep(false, props, nil)
	right, ok2 := c.sweep(true, props, tip)
	if !ok1 || !ok2 {
		return 0, 0, false
	}
	for i := range n {
		if c.hold[i] {
			continue
		}
		d, f := c.at(i, props), left[i].f
		d.add(&left[i].k)
		d.add(&right[i].k)
		for k := range 6 {
			f[k] += right[i].f[k]
		}
		f[2] -= c.load[i]
		rhs := make([]float64, 24)
		for k := range 6 {
			rhs[4*k+3] = f[k]
			if k < 3 {
				rhs[4*k+k] = 1
			}
		}
		x, ok := solve6(d, rhs, 4)
		if !ok {
			return 0, 0, false
		}
		sag = math.Max(sag, math.Sqrt(x[3]*x[3]+x[7]*x[7]+x[11]*x[11]))
		push = math.Max(push, greatest3([6]float64{x[0], x[5], x[10], x[1], x[2], x[6]}))
	}
	return sag, push, true
}

// greatest3 is the greatest eigenvalue of the symmetric matrix with diagonal
// a, b, c and off-diagonal entries ab, ac, bc.
func greatest3(m [6]float64) float64 {
	a, b, c, d, e, f := m[0], m[1], m[2], m[3], m[4], m[5]
	mean := (a + b + c) / 3
	off := d*d + e*e + f*f
	p := math.Sqrt(((a-mean)*(a-mean) + (b-mean)*(b-mean) + (c-mean)*(c-mean) + 2*off) / 6)
	if p == 0 {
		return mean
	}
	a, b, c, d, e, f = (a-mean)/p, (b-mean)/p, (c-mean)/p, d/p, e/p, f/p
	det := a*(b*c-f*f) - d*(d*c-f*e) + e*(d*f-b*e)
	return mean + 2*p*math.Cos(math.Acos(math.Max(-1, math.Min(1, det/2)))/3)
}

// stand is the estimate for a solid's members and posts on its disk.
type stand struct {
	chains []*chain
	top, r float64
	// group holds the chains rigidly joined at their last nodes, itself
	// included, for each chain.
	group [][]int
}

// newStand is the members' beams. ends are the pairs joined at their last
// ends: what joins them is taken as rigid and no size at all.
func newStand(ms []*member, r float64, on seat, ends [][2]int) *stand {
	st := &stand{top: on.top, r: r}
	for k, m := range ms {
		st.chains = append(st.chains, newChain(m, r, on))
		st.group = append(st.group, []int{k})
	}
	for _, e := range ends {
		if slices.Contains(st.group[e[0]], e[1]) {
			continue
		}
		both := slices.Concat(st.group[e[0]], st.group[e[1]])
		slices.Sort(both)
		for _, k := range both {
			st.group[k] = both
		}
	}
	return st
}

// bends solves the chains joined to chain k, with the given chains and posts:
// each one's sag and push by its index, and whether anything holds them.
func (st *stand) bends(k int, chains []*chain, posts []standingPost) (sag, push map[int]float64, ok bool) {
	of := st.group[k]
	sag, push = map[int]float64{}, map[int]float64{}
	if len(of) == 1 {
		sag[k], push[k], ok = chains[k].bend(st.props(k, posts), nil)
		return sag, push, ok
	}
	last := func(c *chain) int { return len(c.p) - 1 }
	props := map[int]map[int]mat6{}
	gripped := false
	for _, i := range of {
		props[i] = st.props(i, posts)
		ok = ok || chains[i].held(props[i])
		gripped = gripped || chains[i].hold[last(chains[i])]
	}
	if !ok {
		return sag, push, false
	}
	leans := map[int]rest{}
	for _, i := range of {
		if gripped && !chains[i].hold[last(chains[i])] {
			// One end in the disk holds them all.
			c := *chains[i]
			c.hold = slices.Clone(c.hold)
			c.hold[last(&c)] = true
			chains = slices.Clone(chains)
			chains[i] = &c
		}
		if leans[i], ok = chains[i].lean(props[i]); !ok {
			return sag, push, false
		}
	}
	for _, i := range of {
		var tip rest
		for _, j := range of {
			if j != i {
				l := leans[j]
				tip.add(&l)
			}
		}
		if sag[i], push[i], ok = chains[i].bend(props[i], &tip); !ok {
			return sag, push, false
		}
	}
	return sag, push, true
}

// props are member k's posts as stiffness at its nodes.
func (st *stand) props(k int, posts []standingPost) map[int]mat6 {
	out := map[int]mat6{}
	for _, p := range posts {
		if p.member == k {
			i := st.chains[k].node(p.s)
			s, add := out[i], prop(p.top, st.top, p.Diameter/2)
			s.add(&add)
			out[i] = s
		}
	}
	return out
}

func (st *stand) report(posts []standingPost) *StandReport {
	out := &StandReport{Posts: len(posts), Loose: []int{}}
	for k := range st.chains {
		if st.group[k][0] != k {
			continue
		}
		sag, push, ok := st.bends(k, st.chains, posts)
		if !ok {
			out.Loose = append(out.Loose, st.group[k]...)
			continue
		}
		for _, i := range st.group[k] {
			out.Sag, out.Push = math.Max(out.Sag, sag[i]), math.Max(out.Push, push[i])
		}
	}
	slices.Sort(out.Loose)
	return out
}

// rough is an estimated length to two digits.
func rough(v float64) string {
	if v <= 0 {
		return "0"
	}
	unit := math.Pow(10, math.Floor(math.Log10(v))-1)
	return strconv.FormatFloat(math.Round(v/unit)*unit, 'g', 6, 64)
}

// item is the estimate as a note among the checks: it never decides whether
// the solid is validated. Strands that overlap print fused, which it does not
// count.
func (s *StandReport) item(ms []*member, r float64, fused bool) CheckItem {
	ci := CheckItem{ID: "stand", Label: "How it stands", Evidence: Estimated, Value: s.Sag, Limit: r, Status: StatusPass}
	ci.Detail = fmt.Sprintf("its own weight bends it about %s mm and a light push, one newton, about %s mm; it tips past %.0f°", rough(s.Sag), rough(s.Push), s.Tip)
	if fused {
		ci.Detail += "; strands that fuse stiffen it"
	}
	if s.Tip < leastTip {
		ci.Status, ci.Hint = StatusWarn, "It would topple easily: a post, a wider margin or a disk under the whole piece steadies it. This is advice: it never stops a print."
	}
	if s.Sag > r {
		ci.Status, ci.Hint = StatusWarn, "A post under it, a thicker tube or a smaller size stiffens it. This is advice: it never stops a print."
	}
	if len(s.Loose) > 0 {
		m := ms[s.Loose[0]]
		ci.Status = StatusWarn
		ci.Detail = fmt.Sprintf("%s stands on nothing: neither the disk nor a post holds it", m.label)
		if len(s.Loose) > 1 {
			ci.Detail = fmt.Sprintf("%d curves stand on nothing: neither the disk nor a post holds them", len(s.Loose))
		}
		ci.Hint = "Add a post under it, tilt the piece, or print it as a loose piece."
	}
	return ci
}

// PostSuggestion is the one more post that would most stiffen a flight: nil
// where no place keeps the clearance and helps. Before and After are how far
// one newton moves the softest place, in millimeters; Before is 0 while a
// strand stands on nothing.
type PostSuggestion struct {
	Post   *PathPost `json:"post"`
	Before float64   `json:"before"`
	After  float64   `json:"after"`
}

// SuggestPost finds a place for one more post, as wide as the tube, on a
// request's flight as it stands. A strand that nothing holds comes first.
func SuggestPost(q PathSolidRequest, lim PathLimits) (*PostSuggestion, error) {
	ms, _, err := placedMembers(&q, lim)
	if err != nil {
		return nil, err
	}
	if q.Base == nil || q.Separate != nil {
		return nil, &FieldError{"posts", "Posts stand on a disk base printed with the curves."}
	}
	r, c := q.Diameter/2, q.Clearance
	need := math.Max(q.Profile.Strut, q.Profile.XYDetail)
	now, _, _, err := standPosts(q.Posts, ms, r, c, need)
	if err != nil {
		return nil, err
	}
	ends, err := q.endsJoined(ms, lim)
	if err != nil {
		return nil, err
	}
	st := newStand(ms, r, seatOf(ms, q), ends)
	was := st.report(now)
	out := &PostSuggestion{Before: was.Push}
	only := -1
	if len(was.Loose) > 0 {
		out.Before, only = 0, was.Loose[0]
	}
	// A strand's stiffness is unchanged by a post under one it is not joined to.
	each := make([]float64, len(ms))
	for k := range st.chains {
		if st.group[k][0] == k {
			_, push, _ := st.bends(k, st.chains, now)
			for i, v := range push {
				each[i] = v
			}
		}
	}
	// pushed is the softest place with the posts standing: the smaller disk
	// grows to reach a post, and may then grip a strand it did not.
	pushed := func(k int, tried PathSolidRequest, posts []standingPost) (float64, bool) {
		on, out := seat{}, 0.
		if q.Base.Feet {
			on = seatOf(ms, tried)
		}
		chains := slices.Clone(st.chains)
		moved := make([]bool, len(chains))
		moved[k] = true
		for j, ch := range st.chains {
			if q.Base.Feet {
				c := *ch
				c.hold = ch.grip(ms[j], on)
				chains[j], moved[j] = &c, moved[j] || !slices.Equal(c.hold, ch.hold)
			}
		}
		for j, of := range st.group {
			if of[0] != j {
				continue
			}
			own := slices.Contains(of, k)
			if slices.ContainsFunc(of, func(i int) bool { return moved[i] }) {
				_, push, ok := st.bends(j, chains, posts)
				if !ok && own {
					return 0, false
				}
				for _, i := range of {
					out = math.Max(out, push[i])
				}
				continue
			}
			for _, i := range of {
				out = math.Max(out, each[i])
			}
		}
		return out, true
	}
	best := math.Inf(1)
	if only < 0 {
		best = 0.98 * was.Push
	}
	for k, m := range ms {
		if len(m.t) < 2 {
			continue
		}
		// A post helps the piece only under its softest strand.
		if only >= 0 && k != only || only < 0 && each[k] < was.Push {
			continue
		}
		ch := st.chains[k]
		// Every tube's radius along the strand, at most 200 places.
		step := max(1, len(ch.p)/200)
		for i := 0; i < len(ch.p); i += step {
			if ch.hold[i] || ch.p[i][2]-r < st.top+r {
				continue
			}
			try := q
			try.Posts = append(slices.Clone(q.Posts), PathPost{Member: m.id, T: ch.time(m, i), Diameter: q.Diameter})
			posts, item, _, err := standPosts(try.Posts, ms, r, c, need)
			if err != nil || item.Status != StatusPass {
				continue
			}
			if push, ok := pushed(k, try, posts); ok && push < best {
				p := try.Posts[len(try.Posts)-1]
				best, out.Post, out.After = push, &p, push
			}
		}
	}
	return out, nil
}
