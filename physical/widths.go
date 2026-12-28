package physical

// How narrow a filled relief gets (#956, #783). A raised line's width holds
// everywhere by construction. A filled region has no line, and is as thin as
// its own outline makes it, so its parts are measured on the plan's grid.
//
// A part is too narrow for a need when no disk that wide passes through it:
//
//   - a piece that no such disk fits in anywhere;
//   - a neck between two places where one fits, which it cannot pass. It lies
//     at a saddle of the depth, the distance to the region's edge: the narrowest
//     place of the widest way through;
//   - an arm, which runs farther past the last place one fits than the need
//     itself, along the region.
//
// A corner tapers past the last disk too. One of 39° or more runs no farther
// than the need, and is counted among the tips, which are not judged.
//
// The depth is measured to where the edge crosses the grid's lines, and a disk
// is taken to fit when one would about a point between nodes. So whatever is as
// wide as the need passes at any angle, and what is reported is narrower. What
// is narrower by less than one and a half steps may go unreported.
// Docs: docs/mathematics.md, Widths of filled reliefs.

import (
	"cmp"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
)

const (
	narrowPiece = "piece"
	narrowNeck  = "neck"
	narrowArm   = "arm"
)

// narrowPart is a part too narrow for a need: its width where it is judged, in
// millimeters, and the place.
type narrowPart struct {
	kind  string
	width float64
	at    complex128
}

// narrowReport is a region's narrow parts, the least first, and the area of its
// tips, in square millimeters.
type narrowReport struct {
	parts []narrowPart
	tips  float64
}

// planSections are a tiered plan's sections, each what stands on a tier or
// higher, with where the plan's edges cross the grid's lines.
type planSections struct {
	g     *Grid
	tier  []int16
	edges []planEdge
}

// planEdge is where a level changes on the grid edge from node k to l.
type planEdge struct {
	k, l int
	at   complex128
}

func (g *Grid) sections(tier []int16) *planSections {
	s := &planSections{g: g, tier: tier}
	n := g.NX
	add := func(k, l int) {
		in, out := g.F[k] < 0, g.F[l] < 0
		if in == out && (!in || tier[k] == tier[l]) {
			return
		}
		// As the solid's tracing places it (tierSegments).
		t := math.Abs(g.F[k]) / (math.Abs(g.F[k]) + math.Abs(g.F[l]))
		if g.terrace != nil {
			if c, ok := g.terrace.cross(k, l); ok {
				t = c
			}
		}
		p, q := g.At(k%n, k/n), g.At(l%n, l/n)
		s.edges = append(s.edges, planEdge{k, l, p + complex(t, 0)*(q-p)})
	}
	for j := range g.NY {
		for i := range n {
			if i+1 < n {
				add(j*n+i, j*n+i+1)
			}
			if j+1 < g.NY {
				add(j*n+i, (j+1)*n+i)
			}
		}
	}
	return s
}

func (s *planSections) stands(k, t int) bool { return s.g.F[k] < 0 && int(s.tier[k]) >= t }

// everyTier measures what stands on each of n tiers and higher.
func (s *planSections) everyTier(n int, need, clip float64, framed bool) []narrowReport {
	out := make([]narrowReport, n)
	for t := range out {
		out[t] = s.raised(t, need, clip, framed)
	}
	return out
}

// raised measures the section between the top below tier t and its own. Where a
// terrace only touches the frame it stands level with, the two are no neck of
// one part.
func (s *planSections) raised(t int, need, clip float64, framed bool) narrowReport {
	in := make([]bool, len(s.g.F))
	for k := range in {
		in[k] = s.stands(k, t)
	}
	s.g.fillSpecks(in)
	r := s.g.narrows(in, nil, s.border(in), need)
	if framed && t == 0 {
		r.parts = slices.DeleteFunc(r.parts, func(p narrowPart) bool {
			return p.kind == narrowNeck && cmplx.Abs(p.at)+p.width/2 > clip-s.g.H
		})
	}
	return r
}

// channels measures what that section leaves open inside the clip. Past it lies
// the frame, on the lowest tier of a framed plaque, or nothing.
func (s *planSections) channels(t int, need, clip float64, framed bool) narrowReport {
	g := s.g
	in, deep := make([]bool, len(g.F)), make([]bool, len(g.F))
	for k := range in {
		past := cmplx.Abs(g.At(k%g.NX, k/g.NX)) >= clip
		in[k] = !s.stands(k, t) && !(past && framed && t == 0)
		deep[k] = in[k] && past
	}
	g.fillSpecks(in)
	return g.narrows(in, deep, s.border(in), need)
}

// speckNodes is the most nodes of a piece or a hole that may be only the end of a
// corner or a notch, which sampling cut off.
const speckNodes = 3

// fillSpecks closes a region's holes of a few nodes, joined through their sides.
// Toward its end a notch is narrower than the grid, which leaves some of it as
// holes: the region would close around them there, in a neck that is not there.
func (g *Grid) fillSpecks(in []bool) {
	n := g.NX
	seen := make([]bool, len(in))
	var hole []int
	for from := range in {
		if in[from] || seen[from] {
			continue
		}
		hole = append(hole[:0], from)
		seen[from] = true
		edge := false // the plan's own, past which the rest lies
		for q := 0; q < len(hole); q++ {
			k := hole[q]
			i, j := k%n, k/n
			if i == 0 || j == 0 || i == n-1 || j == g.NY-1 {
				edge = true
				continue
			}
			for _, l := range [4]int{k + 1, k - 1, k + n, k - n} {
				if !in[l] && !seen[l] {
					seen[l] = true
					hole = append(hole, l)
				}
			}
		}
		if !edge && len(hole) <= speckNodes {
			for _, k := range hole {
				in[k] = true
			}
		}
	}
}

// border is where a section's edge crosses the grid's lines.
func (s *planSections) border(in []bool) (out []complex128) {
	for _, e := range s.edges {
		if in[e.k] != in[e.l] {
			out = append(out, e.at)
		}
	}
	return out
}

// narrows finds the parts of a region too narrow for need. Deep nodes lie as
// far inside as any.
func (g *Grid) narrows(in, deep []bool, edges []complex128, need float64) narrowReport {
	n, m := g.NX, g.NY
	r, slack := need/2, g.H/math.Sqrt2
	inf := math.Inf(1)
	depth := make([]float64, n*m)
	for k := range depth {
		depth[k] = inf
	}
	w := int(math.Ceil(r / g.H))
	for _, p := range edges {
		i0, j0 := g.index(p)
		for j := max(0, j0-w); j <= min(m-1, j0+w+1); j++ {
			for i := max(0, i0-w); i <= min(n-1, i0+w+1); i++ {
				if k := j*n + i; in[k] && (deep == nil || !deep[k]) {
					depth[k] = math.Min(depth[k], cmplx.Abs(g.At(i, j)-p))
				}
			}
		}
	}
	core := func(k int) bool { return in[k] && depth[k] >= r-slack }
	around := [8]int{1, n + 1, n, n - 1, -1, -n - 1, -n, 1 - n} // in turn
	inner := func(k int) bool { i, j := k%n, k/n; return i > 0 && j > 0 && i < n-1 && j < m-1 }

	// The pieces, joined through their sides.
	piece := make([]int32, n*m)
	var pieces int32
	hasCore := []bool{false}
	type best struct {
		depth     float64
		at, nodes int
	}
	deepest := []best{{}}
	var queue []int
	for from := range in {
		if !in[from] || piece[from] != 0 {
			continue
		}
		pieces++
		hasCore, deepest = append(hasCore, false), append(deepest, best{depth: -1, at: from})
		queue = append(queue[:0], from)
		piece[from] = pieces
		for q := 0; q < len(queue); q++ {
			k := queue[q]
			hasCore[pieces] = hasCore[pieces] || core(k)
			if b := &deepest[pieces]; depth[k] > b.depth {
				b.depth, b.at = depth[k], k
			}
			i, j := k%n, k/n
			for _, d := range [4]struct {
				l  int
				ok bool
			}{{k + 1, i+1 < n}, {k - 1, i > 0}, {k + n, j+1 < m}, {k - n, j > 0}} {
				if d.ok && in[d.l] && piece[d.l] == 0 {
					piece[d.l] = pieces
					queue = append(queue, d.l)
				}
			}
		}
		deepest[pieces].nodes = len(queue)
	}
	var out narrowReport
	node := func(k int) complex128 { return g.At(k%n, k/n) }
	for p := int32(1); p <= pieces; p++ {
		switch d := deepest[p]; {
		case hasCore[p]:
		case d.nodes <= speckNodes && d.depth < g.H:
			// The end of a corner that sampling cut off, as Clean's specks.
			out.tips += float64(d.nodes) * g.H * g.H
		default:
			out.parts = append(out.parts, narrowPart{narrowPiece, 2 * deepest[p].depth, node(deepest[p].at)})
		}
	}

	// What the disks cover: each node's nearest center that it can see through
	// the region, passed from node to node.
	center := make([]int32, n*m)
	near := make([]float64, n*m)
	queue = queue[:0]
	for k := range near {
		near[k], center[k] = inf, -1
		if core(k) {
			near[k], center[k] = 0, int32(k)
			queue = append(queue, k)
		}
	}
	for q := 0; q < len(queue); q++ {
		k := queue[q]
		if !inner(k) {
			continue
		}
		for _, d := range around {
			l := k + d
			if !in[l] || core(l) {
				continue
			}
			if v := cmplx.Abs(node(l) - node(int(center[k]))); v < near[l]-1e-12 && v <= r+slack {
				near[l], center[l] = v, center[k]
				queue = append(queue, l)
			}
		}
	}

	// The necks: the rest of the region added from the deepest node out. Where a
	// node joins two sides that both hold a center, or closes a way around, it is
	// the narrowest place of that way.
	var rest []int
	for k := range in {
		if in[k] && !core(k) && inner(k) && hasCore[piece[k]] {
			rest = append(rest, k)
		}
	}
	slices.SortFunc(rest, func(a, b int) int {
		if c := cmp.Compare(depth[b], depth[a]); c != 0 {
			return c
		}
		return cmp.Compare(a, b)
	})
	parent := make([]int32, n*m)
	held := make([]bool, n*m) // by root: whether it holds a center
	for k := range parent {
		parent[k] = -1
	}
	var find func(k int32) int32
	find = func(k int32) int32 {
		for parent[k] != k {
			parent[k] = parent[parent[k]]
			k = parent[k]
		}
		return k
	}
	join := func(a, b int32) {
		if a, b = find(a), find(b); a != b {
			parent[a] = b
			held[b] = held[a] || held[b]
		}
	}
	for k := range in {
		if core(k) {
			parent[k], held[k] = int32(k), true
		}
	}
	for k := range in {
		if core(k) && inner(k) {
			for _, d := range around[:4] {
				if core(k + d) {
					join(int32(k), int32(k+d))
				}
			}
		}
	}
	var necks []int
	for _, k := range rest {
		var on [8]bool
		sides := 0
		for q, d := range around {
			on[q] = parent[k+d] >= 0
		}
		joined := on // with the corners between two added sides, which meet
		for q := 1; q < 8; q += 2 {
			joined[q] = on[q] || on[q-1] && on[(q+1)%8]
		}
		for q := range 8 {
			if joined[q] && !joined[(q+7)%8] {
				sides++
			}
		}
		if sides > 1 {
			// The sides that hold a center: two of them, or one that the node
			// joins to itself around something outside.
			roots := []int32{}
			for q := range 8 {
				if joined[q] && !joined[(q+7)%8] {
					roots = append(roots, find(int32(k+around[q])))
				}
			}
			with := 0
			for _, s := range roots {
				if held[s] {
					with++
				}
			}
			if with > 1 {
				necks = append(necks, k)
			}
		}
		parent[k] = int32(k)
		for q, d := range around {
			if on[q] {
				join(int32(k), int32(k+d))
			}
		}
	}

	// What no disk covers, a patch at a time, and how far each runs on.
	patch := make([]int32, n*m)
	narrowed := map[int32]bool{} // patches a neck runs through
	run := make([]float64, n*m)
	type spread struct {
		nodes []int
		far   float64
	}
	patches := []spread{{}}
	bare := func(k int) bool { return in[k] && center[k] < 0 && hasCore[piece[k]] }
	for from := range in {
		if !bare(from) || patch[from] != 0 {
			continue
		}
		id := int32(len(patches))
		all := []int{from}
		patch[from] = id
		for q := 0; q < len(all); q++ {
			k := all[q]
			run[k] = inf
			if !inner(k) {
				continue
			}
			for _, d := range around {
				if l := k + d; bare(l) && patch[l] == 0 {
					patch[l] = id
					all = append(all, l)
				}
			}
		}
		// From what is covered beside it, on through the patch.
		queue = queue[:0]
		for _, k := range all {
			if !inner(k) {
				continue
			}
			for _, d := range around {
				if l := k + d; in[l] && center[l] >= 0 {
					run[k] = math.Min(run[k], cmplx.Abs(node(k)-node(l)))
				}
			}
			if run[k] < inf {
				queue = append(queue, k)
			}
		}
		for q := 0; q < len(queue); q++ {
			k := queue[q]
			if !inner(k) {
				continue
			}
			for _, d := range around {
				if l := k + d; patch[l] == id {
					if v := run[k] + cmplx.Abs(node(k)-node(l)); v < run[l]-1e-9 {
						run[l] = v
						queue = append(queue, l)
					}
				}
			}
		}
		p := spread{nodes: all}
		for _, k := range all {
			if run[k] < inf {
				p.far = math.Max(p.far, run[k])
			}
		}
		patches = append(patches, p)
	}
	for _, k := range necks {
		out.parts = append(out.parts, narrowPart{narrowNeck, 2 * depth[k], node(k)})
		if patch[k] != 0 {
			narrowed[patch[k]] = true
		}
		for _, d := range around {
			if patch[k+d] != 0 {
				narrowed[patch[k+d]] = true
			}
		}
	}
	for id, p := range patches {
		switch {
		case narrowed[int32(id)]:
		case p.far > need:
			// As wide as it gets once it has left the last disk behind.
			at := best{depth: -1}
			for _, k := range p.nodes {
				if run[k] >= r && depth[k] > at.depth {
					at = best{depth: depth[k], at: k}
				}
			}
			out.parts = append(out.parts, narrowPart{narrowArm, 2 * at.depth, node(at.at)})
		default:
			out.tips += float64(len(p.nodes)) * g.H * g.H
		}
	}
	slices.SortStableFunc(out.parts, func(a, b narrowPart) int { return cmp.Compare(a.width, b.width) })
	return out
}

// narrowPlaces are the narrow parts of every section, as places to mark on the
// drawing.
func narrowPlaces(r []narrowReport) (out []Cell) {
	for _, s := range r {
		for _, p := range s.parts {
			out = append(out, Cell{Center: p.at, X: real(p.at), Y: imag(p.at), Radius: p.width / 2, Status: CellFail})
		}
	}
	return out
}

// widthCheck is a check of the widths of every section, r[t] the t-th's, each
// called what.
func widthCheck(id, label, what string, r []narrowReport, need float64, hint string) CheckItem {
	c := CheckItem{ID: id, Label: label, Required: true, Evidence: Sampled, Status: StatusPass, Value: need, Limit: need, Hint: hint}
	tips, count, level, least := 0.0, 0, 0, narrowPart{width: math.Inf(1)}
	for t, s := range r {
		tips = math.Max(tips, s.tips)
		count += len(s.parts)
		if len(s.parts) > 0 && s.parts[0].width < least.width {
			least, level = s.parts[0], t+1
		}
	}
	if count == 0 {
		c.Detail = fmt.Sprintf("a disk %.3g mm across passes through every %s", need, what)
		if tips > 0 {
			c.Detail += fmt.Sprintf(", but for the ends of corners, at most %.2g mm² of one", tips)
		}
		return c
	}
	c.Status, c.Value = StatusFail, least.width
	places := "1 place"
	if count > 1 {
		places = fmt.Sprintf("%d places", count)
	}
	c.Detail = fmt.Sprintf("narrower than %.3g mm in %s; the least, about %.2g mm, is on %s %d, %s", need, places, least.width, what, level, fromCenter(least.at))
	return c
}
