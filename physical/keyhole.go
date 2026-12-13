package physical

// A hidden keyhole seat in a relief's flat back (#757, #758): the
// fastener's head enters a round entry, the relief is lowered so the shank
// slides up a narrower throat, and the lip either side of the throat holds
// the head. Printed art up with the back on the bed, the seat needs no
// support: the opening rises straight from the bed, the chamber stands on
// the lip, and its roof is one short bridge across the chamber's width.
//
// Coordinates are the art's, in millimeters, seen from the front. The art
// hangs turned Turn degrees counterclockwise on the wall, so the wall's up
// is u = (sin Turn, cos Turn) in the art's coordinates, and its right
// n = (cos Turn, −sin Turn): the seat lies Travel up the wall from the
// entry. Seen from behind, the wall's right is mirrored. The bed
// orientation is the art's, whatever the turn.
//
// The stack from the back: the lip, 0 to Lip, through which the opening
// passes; the chamber, Lip to Lip+Depth; then at least Skin of material
// under the lowest top. Backing = Lip + Depth + Skin.
//
// The backing contract (#759): a workshop offers the seat when its solid
// has one flat back face at z = 0, prints art up, stands its tops on a
// floor that may grow, and its settings keep the floor asked for. It
// refuses the request with mountRefusal, grows the floor with seatFloor
// before meshing, and cuts and reports the seat with seatSolid. The skin
// is measured from the finished solid (skinOver), so holes and undersides
// over the chamber fail its check whatever made them.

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

// keyholeRounding forgives the rounding of heights summed from the seat's
// own (4.8 − 1.6 − 2 is not 1.2 in floating point), far below a layer.
const keyholeRounding = 1e-9

// maxKeyholeLength bounds every dimension of a seat and its fastener, mm.
// It defends against an untrusted link only: a seat this size already
// leaves the largest plaque.
const maxKeyholeLength = 300

// keyholeWindow is how far along the wall from the seat the cutaway's
// sections reach, mm: past the view's 40 mm and the travel, so the
// report's arrays stay small whatever the plaque's size.
const keyholeWindow = 40

// keyholeLevel is the hanging tilt past which the balance note warns,
// degrees: a degree off level shows against a wall's verticals, while the
// suggested seat's own void turns a relief by hundredths of one.
const keyholeLevel = 1

// Mount is a seat in the relief's back. Seat is the seated end in art
// coordinates, the entry lying Travel down the wall from it; absent, the
// seat is suggested above the solid's center of mass (suggestSeat). Turn
// is the art's counterclockwise turn on the wall, degrees. Entry, Throat
// and Chamber are the entry's diameter and the throat's and chamber's
// widths; Lip, Depth and Skin the heights of the lip, the chamber and the
// material left above its roof; Sag a further allowance under the roof
// for the bridge's droop, 0 for none. Thicken consents to a floor grown to
// the seat's backing; without it a thinner floor is refused.
type Mount struct {
	Kind     string      `json:"kind"`
	Seat     *[2]float64 `json:"seat,omitempty"`
	Turn     float64     `json:"turn,omitempty"`
	Thicken  bool        `json:"thicken,omitempty"`
	Travel   float64     `json:"travel"`
	Entry    float64     `json:"entry"`
	Throat   float64     `json:"throat"`
	Chamber  float64     `json:"chamber"`
	Lip      float64     `json:"lip"`
	Depth    float64     `json:"depth"`
	Skin     float64     `json:"skin"`
	Sag      float64     `json:"sag,omitempty"`
	Fastener Fastener    `json:"fastener"`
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
// the seat's Lip+Depth+Skin, the floor printed, its growth, and the solid
// volume that adds, mm³: the back's area times the growth, less the seat.
type Backing struct {
	Flat     float64 `json:"flat"`
	Required float64 `json:"required"`
	Total    float64 `json:"total"`
	Growth   float64 `json:"growth"`
	Added    float64 `json:"added"`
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

// KeyholeSection is the solid's section by the plane up the wall Offset to
// the right of the seat's axis, as loops of (along, z) pairs: along the
// wall from the seat, and up from the back, clipped to keyholeWindow.
type KeyholeSection struct {
	Offset float64     `json:"offset"`
	Loops  [][]float64 `json:"loops"`
}

// KeyholeReport is the seat as cut: the backing, the outlines in art
// coordinates (x, y pairs, counterclockwise), the entry's and seat's
// centers, the sweep, the bridge, the polygons' largest distance from
// their circles, the volume removed and the cutaway: the solid's sections
// by two planes along the seat, through the throat's middle and through
// the lip beside it (keyholeLip).
//
// The seat's placement: whether it was Suggested, the Suggestion beside
// an entered seat, the wall's Up in art coordinates (the upright
// transform), the Anchor the relief hangs from (the shank's axis resting
// at the throat's end), the final solid's Center of mass assuming uniform
// density, the Drop of that center below the anchor along the wall, and
// the Tilt the relief hangs at, degrees clockwise from the front.
type KeyholeReport struct {
	Backing    Backing       `json:"backing"`
	Skin       float64       `json:"skin"`
	Opening    []float64     `json:"opening"`
	Chamber    []float64     `json:"chamber"`
	Entry      [2]float64    `json:"entry"`
	Seat       [2]float64    `json:"seat"`
	Suggested  bool          `json:"suggested"`
	Suggestion [2]float64    `json:"suggestion"`
	Up         [2]float64    `json:"up"`
	Anchor     [2]float64    `json:"anchor"`
	Center     [3]float64    `json:"center"`
	Drop       float64       `json:"drop"`
	Tilt       float64       `json:"tilt"`
	Bridge     KeyholeBridge `json:"bridge"`
	Sag        float64       `json:"sag"`
	Removed    float64       `json:"removed"`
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
	if k.Seat != nil {
		for _, v := range k.Seat {
			if !(math.Abs(v) <= maxKeyholeLength) {
				return bad("seat", fmt.Sprintf("The seat's position must be within %d mm of the center.", maxKeyholeLength))
			}
		}
	}
	if math.IsNaN(k.Turn) || math.IsInf(k.Turn, 0) {
		return bad("turn", "The turn must be a number of degrees.")
	}
	for _, f := range []struct {
		name, label string
		v           float64
		zero        bool
	}{
		{"travel", "The travel", k.Travel, false}, {"entry", "The entry", k.Entry, false},
		{"throat", "The throat", k.Throat, false}, {"chamber", "The chamber's width", k.Chamber, false},
		{"lip", "The lip", k.Lip, false}, {"depth", "The chamber's depth", k.Depth, false},
		{"skin", "The skin", k.Skin, false}, {"sag", "The sag allowance", k.Sag, true},
		{"fastener.head", "The head", k.Fastener.Head, false},
		{"fastener.headHeight", "The head's height", k.Fastener.HeadHeight, false},
		{"fastener.shank", "The shank", k.Fastener.Shank, false},
		{"fastener.standoff", "The standoff", k.Fastener.Standoff, true},
	} {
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

// backingOrZero is a seat's backing, or 0 for a flat back.
func (k *Mount) backingOrZero() float64 {
	if k == nil {
		return 0
	}
	return k.backing()
}

// frame is the seat's place and the turn from the wall's frame (x right,
// y up) to the art's: a point p of the wall's frame about the seat lies at
// at + p·r in the art's. The seat must be placed.
func (k *Mount) frame() (at, r complex128) {
	return complex(k.Seat[0], k.Seat[1]), cmplx.Rect(1, -k.Turn*math.Pi/180)
}

// up is the wall's up in art coordinates.
func (k *Mount) up() complex128 { return 1i * cmplx.Rect(1, -k.Turn*math.Pi/180) }

// entry is the entry's center.
func (k *Mount) entry() complex128 {
	at, r := k.frame()
	return at + complex(0, -k.Travel)*r
}

// arc appends points of the circle about c of radius r from angle a to b
// (radians, b > a), inscribed within sag of it, the end included; it
// returns the sag reached.
func arc(out []complex128, c complex128, r, a, b, sag float64) ([]complex128, float64) {
	step := 2 * math.Acos(math.Max(-1, 1-sag/r))
	n := max(1, int(math.Ceil((b-a)/step)))
	for i := 0; i <= n; i++ {
		out = append(out, c+cmplx.Rect(r, a+(b-a)*float64(i)/float64(n)))
	}
	return out, r * (1 - math.Cos((b-a)/float64(n)/2))
}

// keyholeOutlines are the opening and the chamber, counterclockwise in art
// coordinates, and the polygons' largest distance from their circles.
func keyholeOutlines(k *Mount) (opening, chamber []complex128, sag float64) {
	opening, chamber, sag = keyholeLocal(k)
	return k.toArt(opening), k.toArt(chamber), sag
}

// toArt carries points of the wall's frame about the seat to the art's,
// in place.
func (k *Mount) toArt(pts []complex128) []complex128 {
	at, r := k.frame()
	for i := range pts {
		pts[i] = at + pts[i]*r
	}
	return pts
}

// stadium is the stadium of radius r about the segment from the entry's
// center e to the seat's s, counterclockwise from the seat's right, its
// arcs inscribed within sag.
func stadium(e, s complex128, r, sag float64) ([]complex128, float64) {
	out, s1 := arc(nil, s, r, 0, math.Pi, sag)
	out, s2 := arc(out, e, r, math.Pi, 2*math.Pi, sag)
	return out, max(s1, s2)
}

// keyholeLocal are the outlines in the wall's frame about the seat. The
// chamber's arcs keep a quarter of the lip's width, (W − E)/4, inside
// their circles when that is less than keyholeSag, so that the chamber
// surrounds the opening however narrow the lip.
func keyholeLocal(k *Mount) (opening, chamber []complex128, sag float64) {
	e, s := complex(0, -k.Travel), complex128(0)
	R, t := k.Entry/2, k.Throat/2
	// The opening: up the throat's right side from where it leaves the
	// entry, over the seat's end, down its left side, then round the
	// entry's far side.
	alpha := math.Acos(t / R) // the angle at which the throat leaves the entry
	var s1, s2 float64
	opening, s1 = arc(opening, s, t, 0, math.Pi, keyholeSag)
	opening = append([]complex128{complex(real(e)+t, imag(e)+R*math.Sin(alpha))}, opening...)
	opening, s2 = arc(opening, e, R, math.Pi-alpha, 2*math.Pi+alpha, keyholeSag)
	opening = opening[:len(opening)-1] // the first point again
	// The chamber: a stadium of half its width about the entry and seat.
	chamber, s3 := stadium(e, s, k.Chamber/2, math.Min(keyholeSag, (k.Chamber-k.Entry)/4))
	return opening, chamber, max(s1, s2, s3)
}

// keyholePatch is the ring about the opening within which the back is cut
// again, in the wall's frame about the seat: the stadium midway between
// the entry's circle and the chamber's, (E + W)/4 about the entry and
// seat, its arcs within (W − E)/8 of their circles. Its sides lie at
// least (W − E)/8 outside the opening, which lies within E/2 of the
// segment from entry to seat, and its points within the chamber's
// circles: wherever the chamber lies inside the back, so does the ring.
func keyholePatch(k *Mount) []complex128 {
	p, _ := stadium(complex(0, -k.Travel), 0, (k.Entry+k.Chamber)/4, (k.Chamber-k.Entry)/8)
	return p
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

// seatCut is what cutting a seat found: the seat as placed, the chamber's
// least distance from the back's edge, the suggested seat, and the back's
// area.
type seatCut struct {
	placed     *Mount
	rim        float64
	suggestion complex128
	back       float64
	// seat is the range of m.T, in indices, that holds the seat's own
	// triangles: the back refilled around the opening and the seat's
	// faces.
	seat [2]int
}

// cutKeyhole cuts the seat into the mesh's flat back, the face at z = 0:
// it fills the back again around the opening, and adds the opening's
// walls up to the lip, the lip's top around it, the chamber's walls and
// its roof. Every material top must lie at least Skin above the roof;
// the caller ensures it. A seat without a position takes the suggestion,
// margin inside the back's edge (suggestSeat).
func cutKeyhole(m *Mesh, k *Mount, lim Limits, margin float64) (out seatCut, err error) {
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
		return out, &FieldError{"mount", "The relief has no flat back to hide a seat in."}
	}
	loop, err := boundaryLoop(back)
	if err != nil {
		return out, &FieldError{"mount", "The relief's back is not one face: an openwork piece has no backing to hide a seat in."}
	}
	at := func(v int32) complex128 { return complex(m.V[3*v], m.V[3*v+1]) }
	edgePts := make([]complex128, len(loop))
	for i, v := range loop {
		edgePts[i] = at(v)
	}
	out.back = math.Abs(polyArea2(edgePts))
	c, _ := centerOfMass(m)
	out.suggestion = suggestSeat(k, edgePts, complex(c[0], c[1]), margin)
	placed := *k
	suggested := k.Seat == nil
	if suggested {
		placed.Seat = &[2]float64{real(out.suggestion), imag(out.suggestion)}
	}
	k = &placed
	out.placed = k
	opening, chamber, _ := keyholeOutlines(k)
	out.rim = rimOf(chamber, edgePts)
	if out.rim < 0 && suggested {
		return out, &FieldError{"mount", "The plaque is too small for this seat: a larger plaque, a shorter slide or a smaller fastener fits."}
	}
	if out.rim < 0 {
		return out, &FieldError{"mount.seat", fmt.Sprintf("The seat's chamber leaves the plaque by %.3g mm: move the seat inward, or clear it for the suggested seat.", -out.rim)}
	}
	// A ring of a few points around the opening, inside the chamber
	// (keyholePatch). Only the back's triangles that meet it are
	// replaced: the region they cover is filled again around the ring,
	// and the ring around the opening. The rest of the back keeps its
	// triangles, so the mesh check's pair tests barely grow; filling the
	// whole back again had more than doubled them at 200 mm.
	ring := k.toArt(keyholePatch(k))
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
	out.seat[0] = len(m.T)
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
		return out, err
	}
	if err := face(Polygon{Outer: patch, Holes: [][]int32{reverse(open)}}, 0, true); err != nil {
		return out, err
	}
	if err := wall(open, 0, 1); err != nil {
		return out, err
	}
	if err := face(Polygon{Outer: cham, Holes: [][]int32{reverse(open)}}, 1, false); err != nil {
		return out, err
	}
	if err := wall(cham, 1, 2); err != nil {
		return out, err
	}
	if err := face(Polygon{Outer: cham}, 2, true); err != nil {
		return out, err
	}
	out.seat[1] = len(m.T)
	compact(m)
	return out, nil
}

// skinOver is the skin as built: the least height above the chamber's
// roof of the solid's material over the chamber's whole footprint. Every
// triangle but the seat's own (seat, a range of m.T) and the back's
// (facing down at z = 0) is clipped to the vertical prism over the
// chamber, a convex outline, and the lowest point left is the skin's top.
// A groove's floor, a stepped underside or a hole's wall down to the bed
// all count, so the value is never more than the thinnest material there.
// With nothing over the chamber it is 0.
func skinOver(m *Mesh, k *Mount, seat [2]int) float64 {
	_, chamber, _ := keyholeOutlines(k)
	roof := k.Lip + k.Depth
	lo, hi := complex(math.Inf(1), math.Inf(1)), complex(math.Inf(-1), math.Inf(-1))
	for _, p := range chamber {
		lo = complex(math.Min(real(lo), real(p)), math.Min(imag(lo), imag(p)))
		hi = complex(math.Max(real(hi), real(p)), math.Max(imag(hi), imag(p)))
	}
	// The outline turns counterclockwise; points a hair inside each side
	// count, so a face that only touches the outline from outside does
	// not.
	const inset = 1e-7
	least := math.Inf(1)
	poly := make([]vec3, 0, 16)
	next := make([]vec3, 0, 16)
	for t := 0; t < len(m.T); t += 3 {
		if t >= seat[0] && t < seat[1] {
			continue
		}
		a, b, c := m.vertex(m.T[t]), m.vertex(m.T[t+1]), m.vertex(m.T[t+2])
		if math.Max(a[0], math.Max(b[0], c[0])) < real(lo) || math.Min(a[0], math.Min(b[0], c[0])) > real(hi) ||
			math.Max(a[1], math.Max(b[1], c[1])) < imag(lo) || math.Min(a[1], math.Min(b[1], c[1])) > imag(hi) {
			continue
		}
		if a[2] == 0 && b[2] == 0 && c[2] == 0 && b.sub(a).cross(c.sub(a))[2] < 0 {
			continue
		}
		poly = append(poly[:0], a, b, c)
		for i := range chamber {
			p, q := chamber[i], chamber[(i+1)%len(chamber)]
			e := q - p
			l := cmplx.Abs(e)
			side := func(v vec3) float64 { return cross(e, complex(v[0], v[1])-p)/l - inset }
			next = next[:0]
			for j := range poly {
				u, w := poly[j], poly[(j+1)%len(poly)]
				su, sw := side(u), side(w)
				if su >= 0 {
					next = append(next, u)
				}
				if (su >= 0) != (sw >= 0) {
					f := su / (su - sw)
					next = append(next, vec3{u[0] + f*(w[0]-u[0]), u[1] + f*(w[1]-u[1]), u[2] + f*(w[2]-u[2])})
				}
			}
			poly, next = next, poly
			if len(poly) == 0 {
				break
			}
		}
		for _, v := range poly {
			least = math.Min(least, v[2])
		}
	}
	if math.IsInf(least, 1) {
		return 0
	}
	return least - roof
}

// mountRefusal refuses a seat the relief cannot take, each refusal under
// its control: a relief with no floor, one printed face down, a seat
// whose dimensions cannot make one, and a floor thinner than the backing
// without consent to thicken it.
func mountRefusal(k *Mount, d Design) error {
	if k == nil {
		return nil
	}
	if d.Openwork() {
		return &FieldError{"mount", "An openwork relief has no backing to hide a seat in: add a floor, or keep the back flat."}
	}
	if d.FaceDown {
		return &FieldError{"mount", "A hidden seat prints art up, its roof bridging the chamber; face down, its lip would hang over the chamber: turn Face down off, or keep the back flat."}
	}
	if err := k.validate(); err != nil {
		return err
	}
	if b := k.backing(); !k.Thicken && d.Floor < b-keyholeRounding {
		return &FieldError{"mount.thicken", fmt.Sprintf("The seat needs a %.4g mm back, %.4g mm more than the floor: allow the back to thicken, or lower the lip, depth or skin.", b, b-d.Floor)}
	}
	return nil
}

// seatFloor is the floor a relief is built on: the floor asked for, grown
// to the seat's backing when there is one.
func seatFloor(k *Mount, floor float64) float64 {
	if k == nil {
		return floor
	}
	return math.Max(floor, k.backing())
}

// seatSolid cuts the seat into a relief's finished solid, art up with its
// back at z = 0, and reports it: the backing grown from flat to total,
// the seat suggested or placed, the skin as built, the cutaway and how
// the relief hangs. The suggested seat keeps the chamber the larger of
// the wall and a tenth of the diameter inside the edge.
func seatSolid(m *Mesh, k *Mount, lim Limits, p Profile, diameter, flat, total float64) (*KeyholeReport, error) {
	cut, err := cutKeyhole(m, k, lim, math.Max(WallNeed(p), diameter/10))
	if err != nil {
		return nil, err
	}
	placed := cut.placed
	r := keyholeReport(cut, p, flat, total)
	r.Suggested = k.Seat == nil
	r.Skin = skinOver(m, placed, cut.seat)
	r.Cutaway = keyholeSections(m, placed)
	c, _ := centerOfMass(m)
	r.balance(placed, c)
	return r, nil
}

// placedMount is the seat a report describes: the request's, at the
// report's seat.
func placedMount(k *Mount, r *KeyholeReport) *Mount {
	placed := *k
	placed.Seat = &[2]float64{r.Seat[0], r.Seat[1]}
	return &placed
}

// rimOf is the chamber's least distance from the back's edge, negative by
// the most any point lies outside it.
func rimOf(chamber, edge []complex128) float64 {
	rim := math.Inf(1)
	for _, p := range chamber {
		d := math.Inf(1)
		for i := range edge {
			d = math.Min(d, segmentDistance(p, edge[i], edge[(i+1)%len(edge)]))
		}
		if !inPolygon(edge, p) {
			d = -d
		}
		rim = math.Min(rim, d)
	}
	return rim
}

// suggestSeat places the seat on the line up the wall through the center
// of mass c, as high as leaves the chamber margin inside the back's edge:
// hung from it, the relief's center of mass lies below the seat, so it
// hangs as turned. It starts where the line leaves the back, less the
// chamber's half width and the margin, and steps down the wall by what
// the chamber still lacks until the margin holds. A back too small for
// the margin leaves the seat as low as the steps reach; the checks say
// what fails.
func suggestSeat(k *Mount, edge []complex128, c complex128, margin float64) complex128 {
	u := k.up()
	exit := math.Inf(1)
	for i := range edge {
		a, b := edge[i], edge[(i+1)%len(edge)]
		// c + t·u = a + s·(b − a), 0 ≤ s ≤ 1, t > 0.
		d := b - a
		den := cross(u, d)
		if den == 0 {
			continue
		}
		t := cross(a-c, d) / den
		sAt := cross(a-c, u) / den
		if t > 0 && sAt >= 0 && sAt <= 1 {
			exit = math.Min(exit, t)
		}
	}
	if math.IsInf(exit, 1) {
		return c
	}
	t := exit - k.Chamber/2 - margin
	place := k
	for range 64 {
		p := *place
		at := c + complex(t, 0)*u
		p.Seat = &[2]float64{real(at), imag(at)}
		_, chamber, _ := keyholeOutlines(&p)
		lack := margin - rimOf(chamber, edge)
		if lack <= 1e-9 {
			return at
		}
		t -= lack + 1e-6
	}
	at := c + complex(t, 0)*u
	return at
}

// centerOfMass is a closed mesh's centroid, assuming uniform density, and
// its volume: the tetrahedra from a vertex to each triangle, weighted by
// their signed volumes.
func centerOfMass(m *Mesh) (vec3, float64) {
	o := m.vertex(0)
	var sum vec3
	vol := 0.0
	for t := 0; t < len(m.T); t += 3 {
		a, b, c := m.vertex(m.T[t]).sub(o), m.vertex(m.T[t+1]).sub(o), m.vertex(m.T[t+2]).sub(o)
		v := a.dot(b.cross(c)) / 6
		vol += v
		for i := range 3 {
			sum[i] += v * (a[i] + b[i] + c[i]) / 4
		}
	}
	for i := range 3 {
		sum[i] = o[i] + sum[i]/vol
	}
	return sum, vol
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

// cutaway is the mesh's section by the plane up the wall offset to the
// right of the seat's axis, as loops of (along, z) pairs, along the wall
// from the seat, clipped to keyholeWindow either way. The plane is nudged
// off any vertex lying on it, so that every crossing is an edge's
// interior; the nudge is far below a printer's resolution.
func cutaway(m *Mesh, k *Mount, offset float64) [][]float64 {
	at, r := k.frame()
	n := len(m.V) / 3
	side, along := make([]float64, n), make([]float64, n)
	for i := range n {
		// The wall's frame: (p − at)·conj(r) has the right in its real part.
		w := (complex(m.V[3*i], m.V[3*i+1]) - at) * cmplx.Conj(r)
		side[i], along[i] = real(w), imag(w)
	}
	x0 := offset
	nudge := 1e-7
	for again := true; again; {
		again = false
		for _, v := range side {
			if v == x0+nudge {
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
	cross := func(a, b int32) int32 {
		if a > b {
			a, b = b, a
		}
		if p, ok := point[edge{a, b}]; ok {
			return p
		}
		s := (x0 - side[a]) / (side[b] - side[a])
		p := int32(len(yz) / 2)
		yz = append(yz, along[a]+s*(along[b]-along[a]), m.V[3*a+2]+s*(m.V[3*b+2]-m.V[3*a+2]))
		point[edge{a, b}] = p
		return p
	}
	links := map[int32][]int32{}
	for t := 0; t < len(m.T); t += 3 {
		v := [3]int32{m.T[t], m.T[t+1], m.T[t+2]}
		var cut []int32
		for k := range 3 {
			a, b := v[k], v[(k+1)%3]
			if (side[a] < x0) != (side[b] < x0) {
				cut = append(cut, cross(a, b))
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
		if l = clipAlong(l, -keyholeWindow, keyholeWindow); len(l) >= 6 {
			loops = append(loops, l)
		}
	}
	return loops
}

// clipAlong clips a closed loop of (along, z) pairs to lo ≤ along ≤ hi, a
// half plane at a time (Sutherland–Hodgman): a loop crossing the window's
// edge is closed along it, which fills as the section does inside.
func clipAlong(l []float64, lo, hi float64) []float64 {
	for _, h := range []struct {
		at   float64
		keep func(float64) bool
	}{{lo, func(y float64) bool { return y >= lo }}, {hi, func(y float64) bool { return y <= hi }}} {
		n := len(l) / 2
		if n == 0 {
			return nil
		}
		var out []float64
		for i := range n {
			j := (i + 1) % n
			ay, az, by, bz := l[2*i], l[2*i+1], l[2*j], l[2*j+1]
			ina, inb := h.keep(ay), h.keep(by)
			if ina {
				out = append(out, ay, az)
			}
			if ina != inb {
				s := (h.at - ay) / (by - ay)
				out = append(out, h.at, az+s*(bz-az))
			}
		}
		l = out
	}
	return l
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
	for _, x := range []float64{0, keyholeLip(k)} {
		out = append(out, KeyholeSection{Offset: x, Loops: cutaway(m, k, x)})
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
	out = append(out, CheckItem{ID: "mount-balance", Label: "The seat hangs above the center of mass", Required: true,
		Status: pass(r.Drop > 0), Evidence: Exact, Value: r.Drop, Limit: 0,
		Detail: fmt.Sprintf("the center of mass %.3g mm below the seat, assuming uniform density", r.Drop),
		Hint:   "Move the seat up the wall, or clear it for the suggested seat."})
	ts := StatusPass
	if !(math.Abs(r.Tilt) <= keyholeLevel) {
		ts = StatusWarn
	}
	way := "clockwise"
	if r.Tilt < 0 {
		way = "counterclockwise"
	}
	out = append(out, CheckItem{ID: "mount-tilt", Label: "The relief hangs as turned", Status: ts, Evidence: Exact,
		Value: math.Abs(r.Tilt), Limit: keyholeLevel,
		Detail: fmt.Sprintf("hangs %.2g° %s of the turn asked", math.Abs(r.Tilt), way),
		Hint:   "Move the seat over the center of mass, or clear it for the suggested seat."})
	out = append(out, CheckItem{ID: "mount-skin", Label: "Skin over the chamber's roof", Required: true,
		Status: pass(r.Skin >= p.Floor-keyholeRounding), Evidence: Exact, Value: r.Skin, Limit: p.Floor,
		Detail: fmt.Sprintf("%.3g mm at its thinnest, measured over the whole chamber", r.Skin), Hint: "Raise the skin."})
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
	if k.Seat == nil {
		// Centered on the origin.
		placed := *k
		placed.Seat = &[2]float64{0, k.Travel / 2}
		k = &placed
	}
	B := k.backing()
	m := couponBlock(k, w, h)
	cut, err := cutKeyhole(m, k, DefaultLimits, WallNeed(p))
	if err != nil {
		return nil, nil, err
	}
	r := keyholeReport(cut, p, B, B)
	r.Skin = skinOver(m, k, cut.seat)
	r.Cutaway = keyholeSections(m, k)
	c, _ := centerOfMass(m)
	r.balance(k, c)
	return m, r, nil
}

// couponBlock is the coupon's block before the cut: w across and h tall,
// square to the wall about the middle of the seat's travel, as thick as
// the seat's backing.
func couponBlock(k *Mount, w, h float64) *Mesh {
	B := k.backing()
	at, rot := k.frame()
	mid := at + complex(0, -k.Travel/2)*rot
	var v []float64
	for _, z := range []float64{0, B} {
		for _, c := range []complex128{complex(-w/2, -h/2), complex(w/2, -h/2), complex(w/2, h/2), complex(-w/2, h/2)} {
			p := mid + c*rot
			v = append(v, real(p), imag(p), z)
		}
	}
	return &Mesh{V: v, T: []int32{
		0, 2, 1, 0, 3, 2, // the back, facing down
		4, 5, 6, 4, 6, 7, // the top
		0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
	}}
}

// keyholeReport assembles the seat's report for a backing grown from flat
// to total.
func keyholeReport(cut seatCut, p Profile, flat, total float64) *KeyholeReport {
	k := cut.placed
	opening, chamber, sag := keyholeOutlines(k)
	e, u := k.entry(), k.up()
	r := &KeyholeReport{
		Backing: Backing{Flat: flat, Required: k.backing(), Total: total, Growth: total - flat},
		Opening: flatten(opening), Chamber: flatten(chamber),
		Entry: [2]float64{real(e), imag(e)}, Seat: *k.Seat,
		Suggestion: [2]float64{real(cut.suggestion), imag(cut.suggestion)},
		Up:         [2]float64{real(u), imag(u)},
		Bridge:     bridgeOf(k, p), Sag: sag,
		KeyholeSweep: sweepKeyhole(k),
	}
	r.Clearance.Rim = cut.rim
	r.Removed = polyArea2(opening)*k.Lip + polyArea2(chamber)*k.Depth
	r.Backing.Added = cut.back*r.Backing.Growth - r.Removed
	return r
}

// balance places the anchor, the shank's axis resting at the throat's
// end, and how the relief hangs from it with its center of mass c: the
// center's drop below the anchor along the wall, and the tilt at which it
// comes to rest beneath it, clockwise from the front.
func (r *KeyholeReport) balance(k *Mount, c vec3) {
	at, rot := k.frame()
	anchor := at + complex(0, (k.Throat-k.Fastener.Shank)/2)*rot
	v := (complex(c[0], c[1]) - anchor) * cmplx.Conj(rot) // the wall's frame
	r.Anchor = [2]float64{real(anchor), imag(anchor)}
	r.Center = c
	r.Drop = -imag(v)
	r.Tilt = math.Atan2(real(v), -imag(v)) * 180 / math.Pi
}

// polyArea2 is a ring's signed area.
func polyArea2(ring []complex128) float64 {
	s := 0.0
	for i := range ring {
		s += cross(ring[i], ring[(i+1)%len(ring)])
	}
	return s / 2
}
