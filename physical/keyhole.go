package physical

// A hidden keyhole seat in a relief's flat back (#757, research): the
// fastener's head enters a round entry, the relief is lowered so the shank
// slides up a narrower throat, and the lip either side of the throat holds
// the head. Printed art up with the back on the bed, the seat needs no
// support: the opening rises straight from the bed, the chamber stands on
// the lip, and its roof is one short bridge across the chamber's width.
//
// Coordinates are the art's, in millimeters, seen from the front with the
// relief hanging upright: the seat lies Travel above the entry. Seen from
// behind, x is mirrored: (x, y) at the front is (−x, y) at the back.
//
// The stack from the back: the lip, 0 to Lip, through which the opening
// passes; the chamber, Lip to Lip+Depth; then at least Skin of material
// under the lowest top. Backing = Lip + Depth + Skin.

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"sort"
)

// MountKeyhole is the hidden keyhole seat.
const MountKeyhole = "keyhole"

// keyholeSag bounds the distance from each outline's polygon to its
// circles: the polygons are inscribed, so the printed opening and chamber
// are never larger than their dimensions.
const keyholeSag = 0.01

// keyholePatch is how far beyond the chamber, at most, the back is split
// around the seat, mm, by a ring of keyholePatchSides points.
const (
	keyholePatch      = 3
	keyholePatchSides = 16
)

// keyholeRounding forgives the rounding of heights summed from the seat's
// own (4.8 − 1.6 − 2 is not 1.2 in floating point), far below a layer.
const keyholeRounding = 1e-9

// maxKeyholeLength bounds every dimension of a seat and its fastener, mm.
// It defends against an untrusted link only: a seat this size already
// leaves the largest plaque.
const maxKeyholeLength = 300

// Mount is a seat in the relief's back. Seat is the seated end in art
// coordinates, the entry lying Travel below it. Entry, Throat and Chamber
// are the entry's diameter and the throat's and chamber's widths; Lip,
// Depth and Skin the heights of the lip, the chamber and the material
// left above its roof; Sag a further allowance under the roof for the
// bridge's droop, 0 for none.
type Mount struct {
	Kind     string     `json:"kind"`
	Seat     [2]float64 `json:"seat"`
	Travel   float64    `json:"travel"`
	Entry    float64    `json:"entry"`
	Throat   float64    `json:"throat"`
	Chamber  float64    `json:"chamber"`
	Lip      float64    `json:"lip"`
	Depth    float64    `json:"depth"`
	Skin     float64    `json:"skin"`
	Sag      float64    `json:"sag,omitempty"`
	Fastener Fastener   `json:"fastener"`
}

// Fastener is a headed nail or screw: the head's diameter and height, the
// shank's diameter, and the standoff from the wall to the head's
// underside, 0 for the middle of the seat's window.
type Fastener struct {
	Name       string  `json:"name,omitempty"`
	Head       float64 `json:"head"`
	HeadHeight float64 `json:"headHeight"`
	Shank      float64 `json:"shank"`
	Standoff   float64 `json:"standoff,omitempty"`
}

// Backing is how much backing the seat needs: the flat relief's floor,
// the seat's Lip+Depth+Skin, the floor printed, and its growth.
type Backing struct {
	Flat     float64 `json:"flat"`
	Required float64 `json:"required"`
	Total    float64 `json:"total"`
	Growth   float64 `json:"growth"`
}

// KeyholeClearance are the sweep's clearances, mm; negative is
// interference.
//
//   - Entry: per side, the head through the entry, (E − D)/2.
//   - Shank: per side, the shank in the throat, (T − d)/2.
//   - Capture: per side, the lip under the head at the seat, (D − T)/2.
//   - Chamber: per side, the head along the chamber, (W − D)/2.
//   - End: the head to the chamber's end with the shank resting on the
//     throat's end, W/2 − D/2 − (T − d)/2.
//   - Ring: the seated head to the entry, Travel − (E + D)/2; negative,
//     part of the head lies over the entry, held by the throat's sides
//     alone.
//   - Window: the axial room, Depth − Sag − H, for the standoff.
//   - Rim: the chamber to the plaque's edge.
type KeyholeClearance struct {
	Entry   float64 `json:"entry"`
	Shank   float64 `json:"shank"`
	Capture float64 `json:"capture"`
	Chamber float64 `json:"chamber"`
	End     float64 `json:"end"`
	Ring    float64 `json:"ring"`
	Window  float64 `json:"window"`
	Rim     float64 `json:"rim"`
}

// KeyholeStage is one stage of the head's path: enter, depth, slide,
// capture, each passed or not, with what decides it.
type KeyholeStage struct {
	ID     string `json:"id"`
	OK     bool   `json:"ok"`
	Detail string `json:"detail"`
}

// KeyholeFrame is the relief's place in the sweep, relative to hanging
// seated and flush: Y up the wall, Z away from it, mm. Stage names the
// motion that ends there; Stopped says something stopped it short.
type KeyholeFrame struct {
	Y       float64 `json:"y"`
	Z       float64 `json:"z"`
	Stage   string  `json:"stage"`
	Stopped bool    `json:"stopped,omitempty"`
}

// KeyholeBridge is the chamber's roof: its span across the chamber and its
// length along it, its height, the first layer printed over it (1 the
// first layer) and that layer's top, and whether the roof lies on a layer
// boundary.
type KeyholeBridge struct {
	Span    float64 `json:"span"`
	Length  float64 `json:"length"`
	Height  float64 `json:"height"`
	Layer   int     `json:"layer"`
	Z       float64 `json:"z"`
	OnLayer bool    `json:"onLayer"`
}

// KeyholeSweep is the head's path through the seat.
type KeyholeSweep struct {
	Clearance KeyholeClearance `json:"clearance"`
	Standoff  float64          `json:"standoff"`
	Stages    []KeyholeStage   `json:"stages"`
	Frames    []KeyholeFrame   `json:"frames"`
}

// KeyholeSection is the solid's section by the plane x = X, as loops of
// (y, z) pairs.
type KeyholeSection struct {
	X     float64     `json:"x"`
	Loops [][]float64 `json:"loops"`
}

// KeyholeReport is the seat as cut: the backing, the outlines in art
// coordinates (x, y pairs, counterclockwise), the entry's and seat's
// centers, the sweep, the bridge, the polygons' largest distance from
// their circles, the volume removed and the cutaway: the solid's sections
// by two planes along the seat, through the throat's middle and through
// the lip beside it (keyholeLip).
type KeyholeReport struct {
	Backing Backing       `json:"backing"`
	Skin    float64       `json:"skin"`
	Opening []float64     `json:"opening"`
	Chamber []float64     `json:"chamber"`
	Entry   [2]float64    `json:"entry"`
	Seat    [2]float64    `json:"seat"`
	Bridge  KeyholeBridge `json:"bridge"`
	Sag     float64       `json:"sag"`
	Removed float64       `json:"removed"`
	KeyholeSweep
	Cutaway []KeyholeSection `json:"cutaway"`
}

// validate refuses a seat whose dimensions cannot make one, naming the
// field.
func (k *Mount) validate() error {
	bad := func(field, msg string) error { return &FieldError{"mount." + field, msg} }
	if k.Kind != MountKeyhole {
		return bad("kind", "Choose a keyhole seat.")
	}
	for _, f := range []struct {
		name, label string
		v           float64
		zero        bool
	}{
		{"seat", "The seat's position", k.Seat[0], true}, {"seat", "The seat's position", k.Seat[1], true},
		{"travel", "The travel", k.Travel, false}, {"entry", "The entry", k.Entry, false},
		{"throat", "The throat", k.Throat, false}, {"chamber", "The chamber's width", k.Chamber, false},
		{"lip", "The lip", k.Lip, false}, {"depth", "The chamber's depth", k.Depth, false},
		{"skin", "The skin", k.Skin, false}, {"sag", "The sag allowance", k.Sag, true},
		{"fastener.head", "The head", k.Fastener.Head, false},
		{"fastener.headHeight", "The head's height", k.Fastener.HeadHeight, false},
		{"fastener.shank", "The shank", k.Fastener.Shank, false},
		{"fastener.standoff", "The standoff", k.Fastener.Standoff, true},
	} {
		if f.name == "seat" {
			if !(math.Abs(f.v) <= maxKeyholeLength) {
				return bad(f.name, fmt.Sprintf("%s must be within %d mm of the center.", f.label, maxKeyholeLength))
			}
			continue
		}
		lo := "more than 0"
		if f.zero {
			lo = "0"
		}
		if !(f.v <= maxKeyholeLength) || !(f.v > 0 || f.zero && f.v == 0) {
			return bad(f.name, fmt.Sprintf("%s must be %s to %d mm.", f.label, lo, maxKeyholeLength))
		}
	}
	if len(k.Fastener.Name) > 120 {
		return bad("fastener.name", "The fastener's name must be at most 120 bytes.")
	}
	if k.Throat >= k.Entry {
		return bad("throat", "The throat must be narrower than the entry, or nothing holds the head.")
	}
	if k.Chamber <= k.Entry {
		return bad("chamber", "The chamber must be wider than the entry, so that the lip stands around it.")
	}
	if k.Travel <= k.Entry/2 {
		return bad("travel", "The travel must be more than the entry's radius, so that the throat leaves the entry.")
	}
	if k.Sag >= k.Depth {
		return bad("sag", "The sag allowance must be less than the chamber's depth.")
	}
	return nil
}

// Backing is the seat's own: lip, chamber and skin.
func (k *Mount) backing() float64 { return k.Lip + k.Depth + k.Skin }

// entry is the entry's center.
func (k *Mount) entry() complex128 { return complex(k.Seat[0], k.Seat[1]-k.Travel) }

// arc appends points of the circle about c of radius r from angle a to b
// (radians, b > a), inscribed within keyholeSag of it, the end included;
// it returns the sag reached.
func arc(out []complex128, c complex128, r, a, b float64) ([]complex128, float64) {
	step := 2 * math.Acos(math.Max(-1, 1-keyholeSag/r))
	n := max(1, int(math.Ceil((b-a)/step)))
	for i := 0; i <= n; i++ {
		out = append(out, c+cmplx.Rect(r, a+(b-a)*float64(i)/float64(n)))
	}
	return out, r * (1 - math.Cos((b-a)/float64(n)/2))
}

// keyholeOutlines are the opening and the chamber, counterclockwise in art
// coordinates, and the polygons' largest distance from their circles.
func keyholeOutlines(k *Mount) (opening, chamber []complex128, sag float64) {
	e, s := k.entry(), complex(k.Seat[0], k.Seat[1])
	R, t := k.Entry/2, k.Throat/2
	// The opening: up the throat's right side from where it leaves the
	// entry, over the seat's end, down its left side, then round the
	// entry's far side.
	alpha := math.Acos(t / R) // the angle at which the throat leaves the entry
	var s1, s2 float64
	opening, s1 = arc(opening, s, t, 0, math.Pi)
	opening = append([]complex128{complex(real(e)+t, imag(e)+R*math.Sin(alpha))}, opening...)
	opening, s2 = arc(opening, e, R, math.Pi-alpha, 2*math.Pi+alpha)
	opening = opening[:len(opening)-1] // the first point again
	// The chamber: a stadium of half its width about the entry and seat.
	w := k.Chamber / 2
	var s3, s4 float64
	chamber, s3 = arc(chamber, s, w, 0, math.Pi)
	chamber, s4 = arc(chamber, e, w, math.Pi, 2*math.Pi)
	return opening, chamber, max(s1, s2, s3, s4)
}

// inPolygon says whether x lies inside the polygon, by crossings of a ray.
func inPolygon(p []complex128, x complex128) bool {
	in := false
	for k := range p {
		a, b := p[k], p[(k+1)%len(p)]
		if (imag(a) > imag(x)) != (imag(b) > imag(x)) {
			t := (imag(x) - imag(a)) / (imag(b) - imag(a))
			if real(a)+t*(real(b)-real(a)) > real(x) {
				in = !in
			}
		}
	}
	return in
}

// sweepKeyhole follows the head through the seat: entering the entry with
// the relief held off the wall, pressing the relief flush, lowering it so
// the shank slides up the throat to the seat, and pulling it straight off
// the wall, which the lip must stop. Each stage's dimension equation
// decides it; the frames stop where the first failing stage stops.
func sweepKeyhole(k *Mount) KeyholeSweep {
	f := k.Fastener
	D, H, d := f.Head, f.HeadHeight, f.Shank
	E, T, W := k.Entry, k.Throat, k.Chamber
	room := k.Depth - k.Sag
	c := KeyholeClearance{
		Entry:   (E - D) / 2,
		Shank:   (T - d) / 2,
		Capture: (D - T) / 2,
		Chamber: (W - D) / 2,
		End:     W/2 - D/2 - (T-d)/2,
		Ring:    k.Travel - (E+D)/2,
		Window:  room - H,
	}
	L := f.Standoff
	if L == 0 {
		L = k.Lip + c.Window/2
	}
	w := KeyholeSweep{Clearance: c, Standoff: L}
	stage := func(id string, ok bool, detail string) bool {
		w.Stages = append(w.Stages, KeyholeStage{id, ok, detail})
		return ok
	}
	// Relative to hanging seated, the entry lies over the fastener when
	// the relief is Travel plus the shank's rest higher.
	rest := (T - d) / 2
	up := k.Travel + rest
	away := L + H + 6
	w.Frames = append(w.Frames, KeyholeFrame{Y: up, Z: away, Stage: "start"})
	stop := func(y, z float64, st string) KeyholeSweep {
		w.Frames = append(w.Frames, KeyholeFrame{Y: y, Z: z, Stage: st, Stopped: true})
		return w
	}
	if !stage("enter", D < E && d < E, fmt.Sprintf("head %.3g mm through a %.3g mm entry: %.3g mm a side", D, E, c.Entry)) {
		return stop(up, L+H, "enter") // the back rests on the head
	}
	lower, upper := k.Lip, k.Lip+room-H
	if !stage("depth", c.Window >= 0 && L >= lower && L <= upper,
		fmt.Sprintf("standoff %.3g mm within %.3g–%.3g mm: the head clears the lip and stays under the roof", L, lower, upper)) {
		// Pressed until the roof meets the head, or, short of the lip, held
		// off so the head can pass over it.
		gap := math.Max(L+H-(k.Lip+room), k.Lip-L)
		if gap < 0 {
			gap = 0
		}
		w.Frames = append(w.Frames, KeyholeFrame{Y: up, Z: gap, Stage: "enter", Stopped: true})
		return stop(0, gap, "slide")
	}
	w.Frames = append(w.Frames, KeyholeFrame{Y: up, Z: 0, Stage: "enter"})
	if !stage("slide", d < T && D < W, fmt.Sprintf("shank %.3g mm up a %.3g mm throat: %.3g mm a side", d, T, c.Shank)) {
		// The shank meets the entry's edge where the throat begins.
		return stop(up-(E/2-d/2), 0, "slide")
	}
	w.Frames = append(w.Frames, KeyholeFrame{Y: 0, Z: 0, Stage: "slide"})
	if !stage("capture", D > T, fmt.Sprintf("head %.3g mm over a %.3g mm throat: %.3g mm of lip a side", D, T, c.Capture)) {
		w.Frames = append(w.Frames, KeyholeFrame{Y: 0, Z: away, Stage: "pull"})
		return w
	}
	w.Frames = append(w.Frames, KeyholeFrame{Y: 0, Z: L - k.Lip, Stage: "pull", Stopped: true})
	return w
}

// bridgeOf is the chamber's roof and the first layer printed over it.
func bridgeOf(k *Mount, p Profile) KeyholeBridge {
	h := k.Lip + k.Depth
	n := layers(h, p) // layers up to the roof
	b := KeyholeBridge{Span: k.Chamber, Length: k.Travel + k.Chamber, Height: h,
		OnLayer: math.Abs(n-math.Round(n)) < 1e-9}
	b.Layer = int(math.Round(n)) + 1
	b.Z = p.FirstLayer + float64(b.Layer-1)*p.LayerHeight
	return b
}

// cutKeyhole cuts the seat into the mesh's flat back, the face at z = 0:
// it fills the back again around the opening, and adds the opening's
// walls up to the lip, the lip's top around it, the chamber's walls and
// its roof. Every material top must lie at least Skin above the roof;
// the caller ensures it. It returns the chamber's least distance from
// the back's edge.
func cutKeyhole(m *Mesh, k *Mount, lim Limits) (rim float64, err error) {
	// The back: downward triangles at z = 0, and the loop around them.
	var back [][3]int32
	keep := m.T[:0:0]
	for t := 0; t < len(m.T); t += 3 {
		a, b, c := m.T[t], m.T[t+1], m.T[t+2]
		if m.V[3*a+2] == 0 && m.V[3*b+2] == 0 && m.V[3*c+2] == 0 {
			if n := m.vertex(b).sub(m.vertex(a)).cross(m.vertex(c).sub(m.vertex(a))); n[2] < 0 {
				back = append(back, [3]int32{a, b, c})
				continue
			}
		}
		keep = append(keep, a, b, c)
	}
	if len(back) == 0 {
		return 0, &FieldError{"mount", "The relief has no flat back to hide a seat in."}
	}
	loop, err := boundaryLoop(back)
	if err != nil {
		return 0, &FieldError{"mount", "The relief's back is not one face: an openwork piece has no backing to hide a seat in."}
	}
	at := func(v int32) complex128 { return complex(m.V[3*v], m.V[3*v+1]) }
	edgePts := make([]complex128, len(loop))
	for i, v := range loop {
		edgePts[i] = at(v)
	}
	opening, chamber, _ := keyholeOutlines(k)
	rim = math.Inf(1)
	for _, p := range chamber {
		if !inPolygon(edgePts, p) {
			return 0, &FieldError{"mount.seat", "The seat's chamber leaves the plaque: move the seat inward."}
		}
		for i := range edgePts {
			rim = math.Min(rim, segmentDistance(p, edgePts[i], edgePts[(i+1)%len(edgePts)]))
		}
	}
	// A ring of a few points around the chamber, halfway to the edge or
	// keyholePatch beyond it. Only the back's triangles that meet it are
	// replaced: the region they cover is filled again around the ring,
	// and the ring around the opening. The rest of the back keeps its
	// triangles, so the mesh check's pair tests barely grow; filling the
	// whole back again had more than doubled them at 200 mm.
	mid := (k.entry() + complex(k.Seat[0], k.Seat[1])) / 2
	pr := k.Travel/2 + k.Chamber/2 + math.Min(keyholePatch, rim/2)
	var ring []complex128
	for i := range keyholePatchSides {
		ring = append(ring, mid+cmplx.Rect(pr, 2*math.Pi*float64(i)/keyholePatchSides))
	}
	var near, far [][3]int32
	for _, t := range back {
		if meetsRing(ring, at(t[0]), at(t[1]), at(t[2])) {
			near = append(near, t)
		} else {
			far = append(far, t)
		}
	}
	region, err := boundaryLoop(near)
	if err != nil {
		// The triangles meeting the ring enclose others: fill the whole
		// back again.
		near, far, region = back, nil, loop
	}
	for _, t := range far {
		keep = append(keep, t[0], t[1], t[2])
	}
	pts := make([]complex128, 0, len(region)+len(opening)+len(chamber)+len(ring))
	outer := make([]int32, len(region))
	for i, v := range region {
		pts = append(pts, at(v))
		outer[i] = int32(i)
	}
	// Seen from above, the back's triangles run clockwise around it.
	if Area(pts, outer) < 0 {
		for i, j := 0, len(outer)-1; i < j; i, j = i+1, j-1 {
			outer[i], outer[j] = outer[j], outer[i]
		}
	}
	add := func(ring []complex128) []int32 {
		l := make([]int32, len(ring))
		for i, p := range ring {
			l[i] = int32(len(pts))
			pts = append(pts, p)
		}
		return l
	}
	open, cham, patch := add(opening), add(chamber), add(ring)
	reverse := func(l []int32) []int32 {
		r := make([]int32, len(l))
		for i := range l {
			r[i] = l[len(l)-1-i]
		}
		return r
	}
	m.T = keep
	// Vertices: the back's own at z = 0, new ones for the seat's rings.
	ids := map[[2]int32]int32{}
	for i, v := range region {
		ids[[2]int32{int32(i), 0}] = v
	}
	heights := []float64{0, k.Lip, k.Lip + k.Depth}
	vid := func(p int32, level int32) int32 {
		key := [2]int32{p, level}
		if v, ok := ids[key]; ok {
			return v
		}
		v := int32(len(m.V) / 3)
		ids[key] = v
		m.V = append(m.V, real(pts[p]), imag(pts[p]), heights[level])
		return v
	}
	tri := func(a, b, c int32) error {
		m.T = append(m.T, a, b, c)
		if len(m.T)/3 > lim.Triangles {
			return fmt.Errorf("the solid would pass its ceiling of %d triangles: %w", lim.Triangles, ErrLimit)
		}
		return nil
	}
	face := func(p Polygon, level int32, down bool) error {
		ts, err := Triangulate(pts, p)
		if err != nil {
			return err
		}
		for _, t := range ts {
			a, b, c := vid(t[0], level), vid(t[1], level), vid(t[2], level)
			if down {
				b, c = c, b
			}
			if err := tri(a, b, c); err != nil {
				return err
			}
		}
		return nil
	}
	// wall faces the loop's left, into the void it bounds.
	wall := func(l []int32, lo, hi int32) error {
		for i := range l {
			a, b := l[i], l[(i+1)%len(l)]
			al, bl, ah, bh := vid(a, lo), vid(b, lo), vid(a, hi), vid(b, hi)
			if err := tri(al, bh, bl); err != nil {
				return err
			}
			if err := tri(al, ah, bh); err != nil {
				return err
			}
		}
		return nil
	}
	if err := face(Polygon{Outer: outer, Holes: [][]int32{reverse(patch)}}, 0, true); err != nil {
		return 0, err
	}
	if err := face(Polygon{Outer: patch, Holes: [][]int32{reverse(open)}}, 0, true); err != nil {
		return 0, err
	}
	if err := wall(open, 0, 1); err != nil {
		return 0, err
	}
	if err := face(Polygon{Outer: cham, Holes: [][]int32{reverse(open)}}, 1, false); err != nil {
		return 0, err
	}
	if err := wall(cham, 1, 2); err != nil {
		return 0, err
	}
	if err := face(Polygon{Outer: cham}, 2, true); err != nil {
		return 0, err
	}
	compact(m)
	return rim, nil
}

// boundaryLoop is the one loop of edges that belong to a single triangle
// of the set, as vertices in order, or an error when the set's boundary is
// not one simple loop.
func boundaryLoop(tris [][3]int32) ([]int32, error) {
	type edge struct{ a, b int32 }
	in := map[edge]bool{}
	for _, t := range tris {
		for i := range 3 {
			in[edge{t[i], t[(i+1)%3]}] = true
		}
	}
	next := map[int32]int32{}
	for e := range in {
		if in[edge{e.b, e.a}] {
			continue
		}
		if _, dup := next[e.a]; dup {
			return nil, errors.New("the boundary touches itself")
		}
		next[e.a] = e.b
	}
	if len(next) == 0 {
		return nil, errors.New("no boundary")
	}
	var start int32 = math.MaxInt32
	for v := range next {
		start = min(start, v)
	}
	var loop []int32
	for v := start; ; {
		loop = append(loop, v)
		v = next[v]
		if v == start {
			break
		}
		if len(loop) > len(next) {
			return nil, errors.New("the boundary does not close")
		}
	}
	if len(loop) != len(next) {
		return nil, errors.New("the boundary is more than one loop")
	}
	return loop, nil
}

// meetsRing says whether the triangle abc meets the convex ring.
func meetsRing(ring []complex128, a, b, c complex128) bool {
	tri := []complex128{a, b, c}
	for _, p := range tri {
		if inPolygon(ring, p) {
			return true
		}
	}
	for _, p := range ring {
		if inPolygon(tri, p) {
			return true
		}
	}
	for i := range 3 {
		for j := range ring {
			if linesCross(tri[i], tri[(i+1)%3], ring[j], ring[(j+1)%len(ring)]) {
				return true
			}
		}
	}
	return false
}

// compact drops vertices no triangle uses, keeping the others' order.
func compact(m *Mesh) {
	used := make([]int32, len(m.V)/3)
	for i := range used {
		used[i] = -1
	}
	for _, v := range m.T {
		used[v] = 0
	}
	n := int32(0)
	for i := range used {
		if used[i] == 0 {
			used[i] = n
			copy(m.V[3*n:3*n+3], m.V[3*i:3*i+3])
			n++
		}
	}
	m.V = m.V[:3*n]
	for i, v := range m.T {
		m.T[i] = used[v]
	}
}

// cutaway is the mesh's section by the plane x = x0, as loops of (y, z)
// pairs. The plane is nudged off any vertex lying on it, so that every
// crossing is an edge's interior; the nudge is far below a printer's
// resolution.
func cutaway(m *Mesh, x0 float64) [][]float64 {
	nudge := 1e-7
	for again := true; again; {
		again = false
		for i := 0; i < len(m.V); i += 3 {
			if m.V[i] == x0+nudge {
				nudge *= 1.7
				again = true
				break
			}
		}
	}
	x0 += nudge
	type edge struct{ a, b int32 }
	point := map[edge]int32{}
	var yz []float64
	at := func(a, b int32) int32 {
		if a > b {
			a, b = b, a
		}
		if p, ok := point[edge{a, b}]; ok {
			return p
		}
		pa, pb := m.vertex(a), m.vertex(b)
		s := (x0 - pa[0]) / (pb[0] - pa[0])
		p := int32(len(yz) / 2)
		yz = append(yz, pa[1]+s*(pb[1]-pa[1]), pa[2]+s*(pb[2]-pa[2]))
		point[edge{a, b}] = p
		return p
	}
	links := map[int32][]int32{}
	for t := 0; t < len(m.T); t += 3 {
		v := [3]int32{m.T[t], m.T[t+1], m.T[t+2]}
		var cut []int32
		for k := range 3 {
			a, b := v[k], v[(k+1)%3]
			if (m.V[3*a] < x0) != (m.V[3*b] < x0) {
				cut = append(cut, at(a, b))
			}
		}
		if len(cut) == 2 {
			links[cut[0]] = append(links[cut[0]], cut[1])
			links[cut[1]] = append(links[cut[1]], cut[0])
		}
	}
	seen := map[int32]bool{}
	keys := make([]int32, 0, len(links))
	for p := range links {
		keys = append(keys, p)
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	var loops [][]float64
	for _, p0 := range keys {
		if seen[p0] {
			continue
		}
		var l []float64
		prev, p := int32(-1), p0
		for !seen[p] {
			seen[p] = true
			l = append(l, yz[2*p], yz[2*p+1])
			nx := int32(-1)
			for _, q := range links[p] {
				if q != prev && !seen[q] {
					nx = q
					break
				}
			}
			if nx < 0 {
				break
			}
			prev, p = p, nx
		}
		loops = append(loops, l)
	}
	return loops
}

// keyholeLip is the lip's plane's offset from the seat's middle: halfway
// from the throat's edge to the head's, where the lip lies under the head;
// for a head no wider than the throat, halfway to the chamber's wall.
func keyholeLip(k *Mount) float64 {
	t := k.Throat / 2
	if h := k.Fastener.Head / 2; h > t {
		return (t + math.Min(h, k.Chamber/2)) / 2
	}
	return (t + k.Chamber/2) / 2
}

// keyholeSections are the cutaway's two sections.
func keyholeSections(m *Mesh, k *Mount) []KeyholeSection {
	out := []KeyholeSection{}
	for _, x := range []float64{k.Seat[0], k.Seat[0] + keyholeLip(k)} {
		out = append(out, KeyholeSection{X: x, Loops: cutaway(m, x)})
	}
	return out
}

// flatten lists a ring's points as x, y pairs.
func flatten(ring []complex128) []float64 {
	out := make([]float64, 0, 2*len(ring))
	for _, p := range ring {
		out = append(out, real(p), imag(p))
	}
	return out
}

// mountChecks are the seat's checks.
func mountChecks(r *KeyholeReport, k *Mount, p Profile) []CheckItem {
	stage := map[string]KeyholeStage{}
	for _, s := range r.Stages {
		stage[s.ID] = s
	}
	st := func(id string) (Status, string) {
		s, ok := stage[id]
		switch {
		case !ok:
			return StatusUnresolved, "not reached: an earlier stage of the head's path fails"
		case s.OK:
			return StatusPass, s.Detail
		}
		return StatusFail, s.Detail
	}
	c := r.Clearance
	var out []CheckItem
	for _, x := range []struct {
		id, label, hint string
		value, limit    float64
	}{
		{"enter", "The head enters the entry", "Widen the entry, or choose a smaller head.", c.Entry, 0},
		{"depth", "The head fits between lip and roof", "Deepen the chamber, or set the standoff within the window.", c.Window, 0},
		{"slide", "The shank slides up the throat", "Widen the throat, or choose a thinner shank.", c.Shank, 0},
		{"capture", "The lip holds the head", "Narrow the throat, or choose a larger head.", c.Capture, 0},
	} {
		s, d := st(x.id)
		out = append(out, CheckItem{ID: "mount-" + x.id, Label: x.label, Required: true, Status: s, Evidence: Exact,
			Value: x.value, Limit: x.limit, Detail: d, Hint: x.hint})
	}
	wall := WallNeed(p)
	out = append(out, CheckItem{ID: "mount-rim", Label: "Wall between the chamber and the edge", Required: true,
		Status: pass(r.Clearance.Rim >= wall), Evidence: Exact, Value: r.Clearance.Rim, Limit: wall,
		Detail: fmt.Sprintf("%.3g mm of wall beside the chamber", r.Clearance.Rim), Hint: "Move the seat inward."})
	out = append(out, CheckItem{ID: "mount-skin", Label: "Skin over the chamber's roof", Required: true,
		Status: pass(r.Skin >= p.Floor-keyholeRounding), Evidence: Exact, Value: r.Skin, Limit: p.Floor,
		Detail: fmt.Sprintf("%.3g mm under the lowest top", r.Skin), Hint: "Raise the skin."})
	b := r.Bridge
	bs := StatusPass
	if !b.OnLayer {
		bs = StatusWarn
	}
	out = append(out, CheckItem{ID: "mount-bridge", Label: "The roof bridges the chamber", Status: bs, Evidence: Exact,
		Value: b.Span, Limit: b.Length,
		Detail: fmt.Sprintf("%.3g mm across, %.3g mm along, first roof layer %d to Z %.3g mm", b.Span, b.Length, b.Layer, b.Z),
		Hint:   "Make the lip and chamber whole layers."})
	return out
}

// KeyholeCoupon is the seat alone in a block w across and h tall, centered
// between entry and seat, as thick as the seat's backing: the 30 × 40 mm
// fit sample.
func KeyholeCoupon(k *Mount, w, h float64, p Profile) (*Mesh, *KeyholeReport, error) {
	if err := k.validate(); err != nil {
		return nil, nil, err
	}
	B := k.backing()
	cx, cy := k.Seat[0], k.Seat[1]-k.Travel/2
	x0, x1, y0, y1 := cx-w/2, cx+w/2, cy-h/2, cy+h/2
	m := &Mesh{V: []float64{
		x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0,
		x0, y0, B, x1, y0, B, x1, y1, B, x0, y1, B,
	}, T: []int32{
		0, 2, 1, 0, 3, 2, // the back, facing down
		4, 5, 6, 4, 6, 7, // the top
		0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
	}}
	rim, err := cutKeyhole(m, k, DefaultLimits)
	if err != nil {
		return nil, nil, err
	}
	r := keyholeReport(k, p, B, B, rim)
	r.Cutaway = keyholeSections(m, k)
	return m, r, nil
}

// keyholeReport assembles the seat's report for a backing grown from flat
// to total.
func keyholeReport(k *Mount, p Profile, flat, total float64, rim float64) *KeyholeReport {
	opening, chamber, sag := keyholeOutlines(k)
	e := k.entry()
	r := &KeyholeReport{
		Backing: Backing{Flat: flat, Required: k.backing(), Total: total, Growth: total - flat},
		Opening: flatten(opening), Chamber: flatten(chamber),
		Entry: [2]float64{real(e), imag(e)}, Seat: k.Seat,
		Bridge: bridgeOf(k, p), Sag: sag,
		KeyholeSweep: sweepKeyhole(k),
	}
	r.Clearance.Rim = rim
	r.Skin = total - k.Lip - k.Depth
	r.Removed = polyArea2(opening)*k.Lip + polyArea2(chamber)*k.Depth
	return r
}

// polyArea2 is a ring's signed area.
func polyArea2(ring []complex128) float64 {
	s := 0.0
	for i := range ring {
		s += cross(ring[i], ring[(i+1)%len(ring)])
	}
	return s / 2
}
