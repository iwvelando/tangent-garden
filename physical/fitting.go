package physical

// A bonded hanger (#763): the hidden keyhole's seat (keyhole.go) cut into
// a plate of its own, bonded to an otherwise flat back, with two round
// spacers bonded lower down so that the back hangs parallel to the wall.
// The plaque keeps its floor and its geometry: only the small parts are
// printed in addition, where the integrated seat grows the whole back.
//
// The parts are placed in the art's coordinates on the plaque's back, as
// the seat is. Their assembled frame is the plaque's own, art up with its
// back at z = 0: each part lies below the back, its bond face Bond below
// it and its wall face lower still. Printed, each stands on its wall face
// with its bond face up, so the hanger's chamber is roofed by a bridge
// across its width, as the integrated seat's is, and a spacer is a plain
// prism.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"math/cmplx"
	"strings"
)

// MountBonded is the bonded hanger with its spacers.
const MountBonded = "bonded"

// Pads are a bonded hanger's two spacers: round, Size across, level on the
// wall and Spread apart along its right about the center At, in art
// coordinates. Spread 0 is half the plaque's diameter; At absent is
// suggested below the hanger (suggestPads); Height 0 is matched to the
// hanger, so that the back hangs parallel to the wall.
type Pads struct {
	Size   float64     `json:"size"`
	Spread float64     `json:"spread,omitempty"`
	Height float64     `json:"height,omitempty"`
	At     *[2]float64 `json:"at,omitempty"`
}

// BondedPart is one part of a bonded hanger as placed: its name, the
// center of its bond face in art coordinates, the same as hung on the
// wall (right of and up from the anchor, mm, the hanging tilt applied),
// the bond face's outline (x, y pairs, counterclockwise), its height from
// wall face to bond face, the outline's area and how much of it lies over
// the back's material, the outline's least distance inside the back's
// edge (negative outside it), the part's volume, and for a spacer its
// share of the press against the wall.
type BondedPart struct {
	Name    string     `json:"name"`
	Center  [2]float64 `json:"center"`
	Wall    [2]float64 `json:"wall"`
	Outline []float64  `json:"outline"`
	Height  float64    `json:"height"`
	Area    float64    `json:"area"`
	Contact float64    `json:"contact"`
	Rim     float64    `json:"rim"`
	Volume  float64    `json:"volume"`
	Share   float64    `json:"share,omitempty"`
}

// BondedReport is the bonded hanger as placed: the assumed bond's
// thickness; the parts (the hanger, then the left and right spacers as
// seen from the front); the spacers' center, whether it was suggested,
// the suggestion and their spread; the height that matches the hanger
// (Matched) and whether the spacers have it; the hanger's wall face off
// the wall where the head holds it (Offset, the standoff less the lip);
// the back's distance from the wall (Gap); the spacers' Drop below the
// anchor on the wall; the back's Pitch to the wall, degrees, top away
// from the wall positive, for a fastener driven to either end of the
// seat's standoff window; the parts' least Apart; the kit's volume; the
// Integrated seat's backing for comparison; and the Side view, the
// plaque's section by the plane up the wall through the anchor, as loops
// of (along, z) pairs about the seat.
type BondedReport struct {
	Bond       float64      `json:"bond"`
	Parts      []BondedPart `json:"parts"`
	At         [2]float64   `json:"at"`
	Suggested  bool         `json:"suggested"`
	Suggestion [2]float64   `json:"suggestion"`
	Spread     float64      `json:"spread"`
	Matched    float64      `json:"matched"`
	Offset     float64      `json:"offset"`
	Gap        float64      `json:"gap"`
	Drop       float64      `json:"drop"`
	Pitch      [2]float64   `json:"pitch"`
	Apart      float64      `json:"apart"`
	Kit        float64      `json:"kit"`
	Integrated Backing      `json:"integrated"`
	Side       [][]float64  `json:"side"`
}

// bonded says whether the mount is a bonded hanger.
func (k *Mount) bonded() bool { return k != nil && k.Kind == MountBonded }

// validateBonded refuses a bonded hanger's own fields, each under its
// control, and a bond or spacers on a hidden seat.
func (k *Mount) validateBonded() error {
	bad := func(field, msg string) error { return &FieldError{"mount." + field, msg} }
	if !k.bonded() {
		if k.Pads != nil || k.Bond != 0 {
			return bad("pads", "Spacers and a bond belong to a bonded hanger: choose one, or clear them.")
		}
		return nil
	}
	if k.Seats == 2 {
		return bad("seats", "A bonded hanger is one part: choose one seat.")
	}
	if !(k.Bond >= 0 && k.Bond <= maxKeyholeLength) {
		return bad("bond", fmt.Sprintf("The bond must be 0 to %d mm.", maxKeyholeLength))
	}
	pd := k.Pads
	if pd == nil {
		return bad("pads", "A bonded hanger needs its spacers.")
	}
	if !(pd.Size > 0 && pd.Size <= maxKeyholeLength) {
		return bad("pads.size", fmt.Sprintf("The spacers' size must be more than 0 to %d mm.", maxKeyholeLength))
	}
	if !(pd.Spread >= 0 && pd.Spread <= maxKeyholeLength) {
		return bad("pads.spread", fmt.Sprintf("The spacers' spread must be 0 to %d mm; 0 is suggested.", maxKeyholeLength))
	}
	if !(pd.Height >= 0 && pd.Height <= maxKeyholeLength) {
		return bad("pads.height", fmt.Sprintf("The spacers' height must be 0 to %d mm; 0 matches the hanger.", maxKeyholeLength))
	}
	if pd.At != nil {
		for _, v := range pd.At {
			if !(math.Abs(v) <= maxKeyholeLength) {
				return bad("pads.at", fmt.Sprintf("The spacers' position must be within %d mm of the center.", maxKeyholeLength))
			}
		}
	}
	if pd.Spread > 0 && pd.Spread <= pd.Size {
		return bad("pads.spread", fmt.Sprintf("The spacers' spread must be more than %.4g mm, their size, or they overlap.", pd.Size))
	}
	return nil
}

// plateSize is a hanger's plate, across and along the wall: a seat's fit
// sample's (seatSample), 30 × 40 mm or larger to hold the chamber with
// the wall the rim check needs on every side.
func plateSize(k *Mount, wall float64) [2]float64 {
	return [2]float64{
		math.Max(keyholeSampleSize[0], k.Chamber+2*wall),
		math.Max(keyholeSampleSize[1], k.Travel+k.Chamber+2*wall),
	}
}

// plateOutline is the hanger's plate in art coordinates, counterclockwise:
// the rectangle of size squared to the wall about the middle of the
// seat's travel, as couponBlock builds it.
func plateOutline(k *Mount, size [2]float64) []complex128 {
	w, h := size[0]/2, size[1]/2
	mid := complex(0, -k.Travel/2)
	return k.toArt([]complex128{mid + complex(-w, -h), mid + complex(w, -h), mid + complex(w, h), mid + complex(-w, h)})
}

// padOutline is a spacer's circle about c, inscribed within keyholeSag,
// counterclockwise.
func padOutline(c complex128, size float64) []complex128 {
	pts, _ := arc(nil, c, size/2, 0, 2*math.Pi, keyholeSag)
	return pts[:len(pts)-1]
}

// backOf is a finished solid's flat back: its triangles facing down at
// z = 0, its outer edge (the largest of their boundary loops, which may
// enclose voids) and that edge's area.
func backOf(m *Mesh) (back [][3]int32, edge []complex128, area float64, err error) {
	for t := 0; t < len(m.T); t += 3 {
		a, b, c := m.T[t], m.T[t+1], m.T[t+2]
		if m.V[3*a+2] == 0 && m.V[3*b+2] == 0 && m.V[3*c+2] == 0 {
			if n := m.vertex(b).sub(m.vertex(a)).cross(m.vertex(c).sub(m.vertex(a))); n[2] < 0 {
				back = append(back, [3]int32{a, b, c})
			}
		}
	}
	if len(back) == 0 {
		return nil, nil, 0, &FieldError{"mount", "The relief has no flat back to bond a hanger to."}
	}
	loops, err := boundaryLoops(back)
	if err != nil {
		return nil, nil, 0, &FieldError{"mount", "The relief's back has no single edge to place a hanger within."}
	}
	for _, l := range loops {
		pts := make([]complex128, len(l))
		for i, v := range l {
			pts[i] = complex(m.V[3*v], m.V[3*v+1])
		}
		if a := math.Abs(polyArea2(pts)); a > area {
			edge, area = pts, a
		}
	}
	return back, edge, area, nil
}

// contactArea is how much of the convex, counterclockwise outline lies
// over the back's triangles: each is clipped to it (Sutherland–Hodgman)
// and the areas left are summed. A void in the back, or the back's edge,
// leaves its part of the outline uncounted.
func contactArea(m *Mesh, back [][3]int32, outline []complex128) float64 {
	lo, hi := complex(math.Inf(1), math.Inf(1)), complex(math.Inf(-1), math.Inf(-1))
	for _, p := range outline {
		lo = complex(math.Min(real(lo), real(p)), math.Min(imag(lo), imag(p)))
		hi = complex(math.Max(real(hi), real(p)), math.Max(imag(hi), imag(p)))
	}
	at := func(v int32) complex128 { return complex(m.V[3*v], m.V[3*v+1]) }
	sum := 0.0
	poly := make([]complex128, 0, 16)
	next := make([]complex128, 0, 16)
	for _, t := range back {
		a, b, c := at(t[0]), at(t[1]), at(t[2])
		if math.Max(real(a), math.Max(real(b), real(c))) < real(lo) || math.Min(real(a), math.Min(real(b), real(c))) > real(hi) ||
			math.Max(imag(a), math.Max(imag(b), imag(c))) < imag(lo) || math.Min(imag(a), math.Min(imag(b), imag(c))) > imag(hi) {
			continue
		}
		// Seen from above the back's triangles turn clockwise.
		poly = append(poly[:0], a, c, b)
		for i := range outline {
			p, q := outline[i], outline[(i+1)%len(outline)]
			e := q - p
			side := func(v complex128) float64 { return cross(e, v-p) }
			next = next[:0]
			for j := range poly {
				u, w := poly[j], poly[(j+1)%len(poly)]
				su, sw := side(u), side(w)
				if su >= 0 {
					next = append(next, u)
				}
				if (su >= 0) != (sw >= 0) {
					next = append(next, u+complex(su/(su-sw), 0)*(w-u))
				}
			}
			poly, next = next, poly
			if len(poly) < 3 {
				break
			}
		}
		if len(poly) >= 3 {
			sum += polyArea2(poly)
		}
	}
	return sum
}

// apartOf is the least distance between two outlines, or, where they
// overlap, minus the deepest of either's points inside the other (0 when
// they cross with no point inside).
func apartOf(a, b []complex128) float64 {
	least, deep, crossed := math.Inf(1), 0.0, false
	dist := func(p complex128, ring []complex128) float64 {
		d := math.Inf(1)
		for i := range ring {
			d = math.Min(d, segmentDistance(p, ring[i], ring[(i+1)%len(ring)]))
		}
		return d
	}
	for _, pair := range [2][2][]complex128{{a, b}, {b, a}} {
		for _, p := range pair[0] {
			d := dist(p, pair[1])
			if inPolygon(pair[1], p) {
				deep = math.Max(deep, d)
				crossed = true
			}
			least = math.Min(least, d)
		}
	}
	for i := range a {
		for j := range b {
			if linesCross(a[i], a[(i+1)%len(a)], b[j], b[(j+1)%len(b)]) {
				crossed = true
			}
		}
	}
	if crossed {
		return -deep
	}
	return least
}

// suggestPads places the spacers' center on the line down the wall from
// the anchor a, as low as keeps both circles margin inside the back's
// edge: it starts where that line, or either spacer's beside it, leaves
// the back, less the radius and the margin, and steps up the wall by
// what the circles still lack. Where the margin holds nowhere the steps
// reach, it is the place between the anchor and that exit where the
// circles lie farthest inside, by golden section.
func suggestPads(edge []complex128, a, u complex128, spread, size, margin float64) complex128 {
	n := u * -1i
	exit := math.Inf(1)
	for _, side := range []float64{-spread / 2, 0, spread / 2} {
		exit = math.Min(exit, exitAlong(edge, a+complex(side, 0)*n, -u))
	}
	if math.IsInf(exit, 1) {
		return a
	}
	// A circle's distance inside the edge is its center's, less its
	// radius.
	rim := func(t float64) float64 {
		c := a - complex(t, 0)*u
		least := math.Inf(1)
		for _, side := range []float64{-1, 1} {
			least = math.Min(least, rimOf([]complex128{c + complex(side*spread/2, 0)*n}, edge)-size/2)
		}
		return least
	}
	t := exit - size/2 - margin
	for range 64 {
		lack := margin - rim(t)
		if lack <= 1e-9 {
			return a - complex(t, 0)*u
		}
		t -= lack + 1e-6
		if t < 0 {
			break
		}
	}
	lo, hi := 0.0, exit
	g := (math.Sqrt(5) - 1) / 2
	p, q := hi-g*(hi-lo), lo+g*(hi-lo)
	rp, rq := rim(p), rim(q)
	for range 80 {
		if rp < rq {
			lo, p, rp = p, q, rq
			q = lo + g*(hi-lo)
			rq = rim(q)
		} else {
			hi, q, rq = q, p, rp
			p = hi - g*(hi-lo)
			rp = rim(p)
		}
	}
	return a - complex((lo+hi)/2, 0)*u
}

// padPrism is the vertical prism over a convex, counterclockwise outline
// from z0 to z1, closed and facing out.
func padPrism(outline []complex128, z0, z1 float64) *Mesh {
	n := int32(len(outline))
	m := &Mesh{}
	for _, z := range []float64{z0, z1} {
		for _, p := range outline {
			m.V = append(m.V, real(p), imag(p), z)
		}
	}
	for i := int32(1); i+1 < n; i++ {
		m.T = append(m.T, 0, i+1, i, n, n+i, n+i+1)
	}
	for i := range n {
		j := (i + 1) % n
		m.T = append(m.T, i, j, j+n, i, j+n, i+n)
	}
	return m
}

// bondedSolid places a bonded hanger and its spacers on the back of the
// finished plaque m, art up with its back at z = 0, which it leaves as it
// is, and reports them: the seat as cut into the hanger's plate, how the
// plaque hangs with its parts, each part's contact with the back, the
// spacers' shares and the back's pitch to the wall, the integrated seat's
// backing for comparison, and the side view. floor is the plaque's floor.
// The hanger is suggested as a seat is, the plate rather than the
// chamber kept the margin inside the edge; the spacers below it.
func bondedSolid(m *Mesh, k *Mount, lim Limits, p Profile, diameter, floor float64) (*KeyholeReport, error) {
	wall := WallNeed(p)
	margin := math.Max(wall, diameter/10)
	back, edge, area, err := backOf(m)
	if err != nil {
		return nil, err
	}
	c, vol := centerOfMass(m)
	size := plateSize(k, wall)
	placed := *k
	plate := func(s *Mount) []complex128 { return plateOutline(s, size) }
	suggestion := suggestSeat(&placed, edge, complex(c[0], c[1]), margin, plate, size[1]/2-k.Travel/2)
	if placed.Seat == nil {
		placed.Seat = &[2]float64{real(suggestion), imag(suggestion)}
	}
	// The hanger: the seat cut into its plate, as KeyholeCoupon cuts it,
	// its wall face at z = 0 and its bond face at the backing.
	h := couponBlock(&placed, size[0], size[1])
	cut, err := cutKeyhole(h, &placed, lim, seatAsk{margin: wall, wall: wall})
	if err != nil {
		return nil, err
	}
	B := placed.backing()
	g := k.Bond
	r := keyholeReport(cut, p, floor, floor)
	r.Suggested = k.Seat == nil
	r.Suggestion = [2]float64{real(suggestion), imag(suggestion)}
	r.Backing = Backing{Flat: floor, Required: B, Total: floor}
	seat := &r.Seats[0]
	seat.Skin = skinOver(h, &placed, cut.seat)
	r.Skin = seat.Skin
	// The close cutaway: the plate's sections, and the plaque's above them
	// past the plate and the bond, about the same seat.
	seat.Cutaway = keyholeSections(h, &placed)
	for i := range seat.Cutaway {
		for _, l := range cutaway(m, &placed, seat.Cutaway[i].Offset) {
			for j := 1; j < len(l); j += 2 {
				l[j] += B + g
			}
			seat.Cutaway[i].Loops = append(seat.Cutaway[i].Loops, l)
		}
	}

	// The spacers: matched, the head holding the hanger's wall face
	// Standoff − Lip off the wall, they stand that much taller than it.
	b := &BondedReport{Bond: g, Spread: k.Pads.Spread}
	b.Offset = r.Standoff - placed.Lip
	b.Matched = B + b.Offset
	b.Gap = b.Offset + B + g
	hp := b.Matched
	if k.Pads.Height > 0 {
		hp = k.Pads.Height
	}
	if b.Spread == 0 {
		b.Spread = diameter / 2
	}
	u := placed.up()
	n := u * -1i
	a := complex(seat.Anchor[0], seat.Anchor[1])
	// Suggested spacers clear the hanger by the wall. On a plaque too
	// small for that at half its diameter apart, they take the widest
	// narrower spread that does, since narrower spacers sit lower; failing
	// that, the same with only the wall inside the edge.
	plateAt := plateOutline(&placed, size)
	clears := func(s, m float64) bool {
		c := suggestPads(edge, a, u, s, k.Pads.Size, m)
		for _, side := range []float64{-1, 1} {
			if apartOf(plateAt, padOutline(c+complex(side*s/2, 0)*n, k.Pads.Size)) < wall {
				return false
			}
		}
		return true
	}
	widest := func(m float64) (float64, bool) {
		if clears(b.Spread, m) {
			return b.Spread, true
		}
		lo, hi := k.Pads.Size+wall, b.Spread
		if lo >= hi || !clears(lo, m) {
			return b.Spread, false
		}
		for range 40 {
			if mid := (lo + hi) / 2; clears(mid, m) {
				lo = mid
			} else {
				hi = mid
			}
		}
		return lo, true
	}
	padMargin := margin
	if k.Pads.Spread == 0 && k.Pads.At == nil {
		if s, ok := widest(margin); ok {
			b.Spread = s
		} else if s, ok := widest(wall); ok {
			b.Spread, padMargin = s, wall
		}
	}
	sp := suggestPads(edge, a, u, b.Spread, k.Pads.Size, padMargin)
	b.Suggestion = [2]float64{real(sp), imag(sp)}
	b.Suggested = k.Pads.At == nil
	at := sp
	if !b.Suggested {
		at = complex(k.Pads.At[0], k.Pads.At[1])
	}
	b.At = [2]float64{real(at), imag(at)}

	// The parts, their meshes in the plaque's assembled frame.
	hm := &Mesh{V: append([]float64(nil), h.V...), T: h.T}
	for i := 2; i < len(hm.V); i += 3 {
		hm.V[i] -= B + g
	}
	type part struct {
		name    string
		outline []complex128
		mesh    *Mesh
		height  float64
	}
	parts := []part{{"Hanger", plateOutline(&placed, size), hm, B}}
	for i, side := range []float64{-1, 1} {
		o := padOutline(at+complex(side*b.Spread/2, 0)*n, k.Pads.Size)
		parts = append(parts, part{[]string{"Left spacer", "Right spacer"}[i], o, padPrism(o, -g-hp, -g), hp})
	}
	// How it hangs: the plaque and its parts together.
	var sum vec3
	sum = c.mul(vol)
	total := vol
	for _, pt := range parts {
		pc, pv := centerOfMass(pt.mesh)
		sum = sum.add(pc.mul(pv))
		total += pv
		b.Kit += pv
	}
	r.balance(&placed, sum.mul(1/total))
	_, rot := placed.frame()
	hang := cmplx.Conj(rot) * cmplx.Rect(1, -r.Tilt*math.Pi/180)
	for _, pt := range parts {
		var ctr complex128
		for _, q := range pt.outline {
			ctr += q
		}
		ctr /= complex(float64(len(pt.outline)), 0)
		if pt.name == "Hanger" {
			ctr = (pt.outline[0] + pt.outline[2]) / 2
		}
		w := (ctr - complex(r.Anchor[0], r.Anchor[1])) * hang
		_, pv := centerOfMass(pt.mesh)
		b.Parts = append(b.Parts, BondedPart{Name: pt.name, Center: [2]float64{real(ctr), imag(ctr)},
			Wall: [2]float64{real(w), imag(w)}, Outline: flatten(pt.outline), Height: pt.height,
			Area: polyArea2(pt.outline), Contact: contactArea(m, back, pt.outline), Rim: rimOf(pt.outline, edge),
			Volume: pv})
		r.kit = append(r.kit, Object3MF{Name: pt.name, Parts: []*Mesh{pt.mesh}})
	}
	b.Apart = math.Inf(1)
	for i := range parts {
		for j := i + 1; j < len(parts); j++ {
			b.Apart = math.Min(b.Apart, apartOf(parts[i].outline, parts[j].outline))
		}
	}
	// The press against the wall: about the line down the wall through the
	// anchor, the lever rule between the spacers.
	l, rt := &b.Parts[1], &b.Parts[2]
	if d := rt.Wall[0] - l.Wall[0]; d != 0 {
		l.Share, rt.Share = rt.Wall[0]/d, -l.Wall[0]/d
	}
	b.Drop = -(l.Wall[1] + rt.Wall[1]) / 2
	if b.Drop > 0 {
		lo, hi := b.Offset, b.Offset
		if w := r.Clearance.Window; w >= 0 {
			lo, hi = 0, w
		}
		b.Pitch = [2]float64{math.Atan((lo+B-hp)/b.Drop) * 180 / math.Pi, math.Atan((hi+B-hp)/b.Drop) * 180 / math.Pi}
	}
	// The hidden keyhole's backing for the same seat, for comparison.
	grown := math.Max(floor, B)
	b.Integrated = Backing{Flat: floor, Required: B, Total: grown, Growth: grown - floor}
	b.Integrated.Added = area*b.Integrated.Growth - r.Removed
	b.Side = cutawayWithin(m, &placed, 0, 2*diameter)
	r.Bonded = b
	return r, nil
}

// fitChecks are a bonded hanger's own checks, after the seat's.
func fitChecks(r *KeyholeReport) []CheckItem {
	b := r.Bonded
	var out []CheckItem
	least, which := 1.0, ""
	for _, pt := range b.Parts {
		if f := pt.Contact / pt.Area; f < least {
			least, which = f, strings.ToLower(pt.Name[:1])+pt.Name[1:]
		}
	}
	detail := "the hanger and both spacers lie wholly on the back"
	if which != "" && least < 1-1e-6 {
		detail = fmt.Sprintf("the %s has %.3g%% of its face on the back", which, 100*least)
	}
	out = append(out, CheckItem{ID: "fit-contact", Label: "Every part lies wholly on the back", Required: true,
		Status: pass(least >= 1-1e-6), Evidence: Exact, Value: least, Limit: 1, Detail: detail,
		Hint: "Move the part onto the back, or clear its place for the suggested one."})
	out = append(out, CheckItem{ID: "fit-apart", Label: "The parts stand apart", Required: true,
		Status: pass(b.Apart > 0), Evidence: Exact, Value: b.Apart, Limit: 0,
		Detail: fmt.Sprintf("%.3g mm between the nearest parts", b.Apart),
		Hint:   "Move the spacers away from the hanger, or widen their spread."})
	l, rt := b.Parts[1], b.Parts[2]
	drop := -math.Max(l.Wall[1], rt.Wall[1])
	out = append(out, CheckItem{ID: "fit-below", Label: "The spacers lie below the hanger", Required: true,
		Status: pass(drop > 0), Evidence: Exact, Value: drop, Limit: 0,
		Detail: fmt.Sprintf("the higher spacer %.3g mm below the fastener", drop),
		Hint:   "Move the spacers down the wall, or clear their place for the suggested one."})
	out = append(out, CheckItem{ID: "fit-straddle", Label: "The spacers lie either side of the hanger", Required: true,
		Status: pass(l.Share > 0 && rt.Share > 0), Evidence: Exact, Value: math.Min(l.Share, rt.Share), Limit: 0,
		Detail: fmt.Sprintf("the left presses on the wall %.0f%%, the right %.0f%%; otherwise the plaque turns on the hanger", 100*l.Share, 100*rt.Share),
		Hint:   "Center the spacers under the hanger, or clear their place for the suggested one."})
	pitch := math.Max(math.Abs(b.Pitch[0]), math.Abs(b.Pitch[1]))
	st := StatusPass
	if !(pitch <= keyholeLevel) {
		st = StatusWarn
	}
	if b.Drop <= 0 {
		st = StatusUnresolved
	}
	out = append(out, CheckItem{ID: "fit-level", Label: "The back hangs parallel to the wall", Status: st, Evidence: Exact,
		Value: pitch, Limit: keyholeLevel,
		Detail: fmt.Sprintf("%.2g° to %.2g° from the wall, for a fastener anywhere in its window", b.Pitch[0], b.Pitch[1]),
		Hint:   "Clear the spacers' height to match the hanger, or set the standoff within the window."})
	return out
}

// kitPackage writes a bonded hanger's parts as one package of objects
// printed apart, each on its wall face with its bond face up, in a row
// across the bed's middle. Each mesh stays in the plaque's assembled
// frame; its build item's translation places it for printing, and the
// tg:assembly record says how to return it.
func (r *KeyholeReport) kitPackage(title string, settings []byte, env [3]float64, lim Limits) ([]byte, error) {
	b := r.Bonded
	const gap = 10
	objects := make([]Object3MF, len(r.kit))
	width := -float64(gap)
	los := make([]vec3, len(r.kit))
	his := make([]vec3, len(r.kit))
	for i, o := range r.kit {
		los[i], his[i] = extent(o.Parts...)
		width += his[i][0] - los[i][0] + gap
	}
	x := env[0]/2 - width/2
	type placed struct {
		Name   string     `json:"name"`
		Print  [3]float64 `json:"print"`
		Center [2]float64 `json:"center"`
		Wall   [2]float64 `json:"wall"`
		Height float64    `json:"height"`
	}
	var ps []placed
	for i, o := range r.kit {
		o.Translate = [3]float64{x - los[i][0], env[1]/2 - (los[i][1]+his[i][1])/2, -los[i][2]}
		x += his[i][0] - los[i][0] + gap
		objects[i] = o
		pt := b.Parts[i]
		ps = append(ps, placed{o.Name, o.Translate, pt.Center, pt.Wall, pt.Height})
	}
	record, err := json.Marshal(map[string]any{
		"kind":   "bonded-hanger",
		"frame":  "each object's mesh is in the plaque's frame, in millimeters, seen from the front with the art up and the back at z = 0; each part lies below the back by the bond; its build item's translation stands it on its wall face for printing, and subtracting it returns the part to its place on the back",
		"bond":   b.Bond,
		"anchor": r.Anchor,
		"up":     r.Up,
		"turn":   math.Atan2(r.Up[0], r.Up[1]) * 180 / math.Pi,
		"parts":  ps,
	})
	if err != nil {
		return nil, err
	}
	var pkg bytes.Buffer
	if err := Write3MFObjects(&pkg, objects, PackageInfo{Title: title + ", bonded hanger and spacers", Settings: settings}, record, Limits{Package: lim.Package}); err != nil {
		return nil, err
	}
	return pkg.Bytes(), nil
}
