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

// keyholeSampleSize is a fit sample's least width across the wall and
// height along it, mm: the rear view's close window, large enough for a
// screw's head and the wall around its chamber on every footprint the
// workshop suggests.
var keyholeSampleSize = [2]float64{30, 40}

// keyholeLevel is the hanging tilt past which the balance note warns,
// degrees: a degree off level shows against a wall's verticals, while the
// suggested seat's own void turns a relief by hundredths of one.
const keyholeLevel = 1

// Mount is a seat in the relief's back, or with Kind MountBonded the same
// seat in a bonded hanger's plate with its spacers (fitting.go). Seat is
// the seated end in art
// coordinates, the entry lying Travel down the wall from it; absent, the
// seat is suggested above the solid's center of mass (suggestSeat). Turn
// is the art's counterclockwise turn on the wall, degrees. Entry, Throat
// and Chamber are the entry's diameter and the throat's and chamber's
// widths; Lip, Depth and Skin the heights of the lip, the chamber and the
// material left above its roof; Sag a further allowance under the roof
// for the bridge's droop, 0 for none. Thicken consents to a floor grown to
// the seat's backing; without it a thinner floor is refused.
//
// Seats 2 asks for a pair (#760): two seats of the same footprint, turn
// and travel, Spread apart along the wall's right about Seat, which is
// then the pair's center, so they lie level and take their fasteners
// together. Spread 0 is suggested: half the plaque's diameter. Seats 0 or
// 1 is one seat, with no spread.
type Mount struct {
	Kind     string      `json:"kind"`
	Seat     *[2]float64 `json:"seat,omitempty"`
	Seats    int         `json:"seats,omitempty"`
	Spread   float64     `json:"spread,omitempty"`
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
	// Bond and Pads belong to a bonded hanger (#763, fitting.go): the
	// assumed thickness of every part's bond to the back, mm, and the
	// spacers.
	Bond float64 `json:"bond,omitempty"`
	Pads *Pads   `json:"pads,omitempty"`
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

// KeyholeSeat is one seat as cut, in art coordinates: which it is as
// seen from the front ("left" or "right" of a pair, empty for one), the
// seat's end, the entry's center, the Anchor its fastener holds (the
// shank's axis resting at the throat's end), the outlines (x, y pairs,
// counterclockwise), the chamber's least distance from the back's edge,
// the skin measured over its chamber, the Share of the weight its
// fastener carries, and the cutaway: the solid's sections by two planes
// along the seat, through the throat's middle and through the lip beside
// it (keyholeLip). Sample is the region of the seat's fit sample (#761),
// which CutDetail cuts from the finished solid, and Grown says it is
// larger than keyholeSampleSize (seatSample).
type KeyholeSeat struct {
	Side    string           `json:"side,omitempty"`
	Seat    [2]float64       `json:"seat"`
	Entry   [2]float64       `json:"entry"`
	Anchor  [2]float64       `json:"anchor"`
	Opening []float64        `json:"opening"`
	Chamber []float64        `json:"chamber"`
	Rim     float64          `json:"rim"`
	Skin    float64          `json:"skin"`
	Share   float64          `json:"share"`
	Cutaway []KeyholeSection `json:"cutaway"`
	Sample  DetailRegion     `json:"sample"`
	Grown   bool             `json:"grown,omitempty"`
}

// KeyholePair is a pair's spacing: the Spread between the seats (and
// between their anchors, the fasteners' spacing on the wall), whether it
// was Suggested, the usable spread at the pair's height (Least, the
// chambers a wall apart; Most, each chamber the wall inside the edge),
// the Gap of wall between the chambers, and the Offset of the final
// center of mass right of the anchors' middle along the wall.
type KeyholePair struct {
	Spread    float64 `json:"spread"`
	Suggested bool    `json:"suggested"`
	Least     float64 `json:"least"`
	Most      float64 `json:"most"`
	Gap       float64 `json:"gap"`
	Offset    float64 `json:"offset"`
}

// KeyholeReport is the seat or pair as cut: the backing, each seat
// (Seats, left to right as seen from the front), a pair's spacing, the
// sweep and the bridge the seats share, the polygons' largest distance
// from their circles and the volume removed. Skin and Clearance.Rim are
// the least of the seats'.
//
// The placement: Seat is the seat, or the pair's center; whether it was
// Suggested, the Suggestion beside an entered one, the wall's Up in art
// coordinates (the upright transform), the Anchor the relief hangs from
// (one seat's, or the middle of a pair's), the final solid's Center of
// mass assuming uniform density, the Drop of that center below the anchor
// along the wall, and the Tilt the relief hangs at, degrees clockwise
// from the front. Two fasteners hold the turn asked: a pair's tilt is 0.
type KeyholeReport struct {
	Backing    Backing       `json:"backing"`
	Skin       float64       `json:"skin"`
	Seats      []KeyholeSeat `json:"seats"`
	Pair       *KeyholePair  `json:"pair,omitempty"`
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
	// Bonded is a bonded hanger's (#763): its seat is the one above, cut
	// into the hanger's plate rather than the back.
	Bonded *BondedReport `json:"bonded,omitempty"`
	// kit are the bonded hanger's parts in the plaque's assembled frame,
	// for its package (kitPackage).
	kit []Object3MF
}

// validate refuses a seat whose dimensions cannot make one, naming the
// field.
func (k *Mount) validate() error {
	bad := func(field, msg string) error { return &FieldError{"mount." + field, msg} }
	if k.Kind != MountKeyhole && k.Kind != MountBonded {
		return bad("kind", "Choose a keyhole seat or a bonded hanger.")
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
	if k.Seats < 0 || k.Seats > 2 {
		return bad("seats", "Choose one or two seats.")
	}
	if !(k.Spread >= 0 && k.Spread <= maxKeyholeLength) {
		return bad("spread", fmt.Sprintf("The spread must be 0 to %d mm; 0 is suggested.", maxKeyholeLength))
	}
	if k.Spread > 0 && !k.pair() {
		return bad("spread", "A spread places two seats: choose two seats, or clear it.")
	}
	// Chambers that meet would make one seat of two: the cut needs them
	// apart, and the check Wall between the chambers judges how far.
	if k.pair() && k.Spread > 0 && k.Spread <= k.Chamber {
		return bad("spread", fmt.Sprintf("The spread must be more than %.4g mm, the chamber's width, or the chambers overlap.", k.Chamber))
	}
	return k.validateBonded()
}

// pair says whether the mount asks for two seats.
func (k *Mount) pair() bool { return k.Seats == 2 }

// members are the single seats a placed mount cuts: one, or a pair's left
// and right as seen from the front, half the spread either side of its
// center along the wall's right.
func (k *Mount) members() []*Mount {
	one := *k
	one.Seats, one.Spread = 0, 0
	if !k.pair() {
		return []*Mount{&one}
	}
	at, r := k.frame()
	out := make([]*Mount, 2)
	for i, side := range []float64{-1, 1} {
		m := one
		p := at + complex(side*k.Spread/2, 0)*r
		m.Seat = &[2]float64{real(p), imag(p)}
		out[i] = &m
	}
	return out
}

// Backing is the seat's own: lip, chamber and skin.
func (k *Mount) backing() float64 { return k.Lip + k.Depth + k.Skin }

// backingOrZero is the backing a seat grows the floor to, or 0 for a flat
// back or a bonded hanger, which leaves the floor as it is.
func (k *Mount) backingOrZero() float64 {
	if k == nil || k.bonded() {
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

// seatAsk is how a workshop asks for its seats: the suggestion's margin
// inside the back's edge, the wall the rim check needs, and a pair's
// suggested spread.
type seatAsk struct {
	margin, wall, spread float64
}

// seatCut is what cutting the seats found: the mount as placed (a pair's
// spread filled in), each seat's chamber's least distance from the back's
// edge and the least of them, the suggestion, the back's area, and a
// pair's usable spread at its height.
type seatCut struct {
	placed     *Mount
	rims       []float64
	rim        float64
	suggestion complex128
	back       float64
	most       float64
	// seat is the range of m.T, in indices, that holds the seats' own
	// triangles: the back refilled around the openings and the seats'
	// faces.
	seat [2]int
}

// cutKeyhole cuts the seats into the mesh's flat back, the face at z = 0:
// it fills the back again around each opening, and adds the opening's
// walls up to the lip, the lip's top around it, the chamber's walls and
// its roof. Every material top must lie at least Skin above the roof;
// the caller ensures it. A mount without a position takes the suggestion,
// margin inside the back's edge (suggestSeat); a pair without a spread
// takes ask.spread.
func cutKeyhole(m *Mesh, k *Mount, lim Limits, ask seatAsk) (out seatCut, err error) {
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
	placed := *k
	if placed.pair() && placed.Spread == 0 {
		placed.Spread = ask.spread
	}
	if placed.pair() && k.Spread == 0 && placed.Spread <= placed.Chamber {
		return out, &FieldError{"mount.spread", fmt.Sprintf("The suggested spread, half the plaque's diameter, is %.4g mm, no wider than the chamber: enter a spread of more than %.4g mm, or choose one seat.", placed.Spread, placed.Chamber)}
	}
	out.suggestion = suggestSeat(&placed, edgePts, complex(c[0], c[1]), ask.margin, chamberOf, placed.Chamber/2)
	suggested := k.Seat == nil
	if suggested {
		placed.Seat = &[2]float64{real(out.suggestion), imag(out.suggestion)}
	}
	k = &placed
	out.placed = k
	seats := k.members()
	out.rim = math.Inf(1)
	for _, s := range seats {
		_, chamber, _ := keyholeOutlines(s)
		r := rimOf(chamber, edgePts)
		out.rims = append(out.rims, r)
		out.rim = math.Min(out.rim, r)
	}
	if k.pair() {
		out.most = mostSpread(k, edgePts, ask.wall)
	}
	if out.rim < 0 {
		switch {
		case suggested && k.pair():
			return out, &FieldError{"mount.spread", fmt.Sprintf("At %.4g mm apart the seats leave the plaque at any height: narrow the spread to at most %.4g mm, or choose one seat.", k.Spread, widestSpread(k, edgePts, complex(c[0], c[1]), ask.wall))}
		case suggested:
			return out, &FieldError{"mount", "The plaque is too small for this seat: a larger plaque, a shorter slide or a smaller fastener fits."}
		case k.pair():
			side := "left"
			if out.rims[1] < out.rims[0] {
				side = "right"
			}
			msg := fmt.Sprintf("The %s seat's chamber leaves the plaque by %.3g mm: move the pair inward", side, -out.rim)
			if out.most > k.Chamber {
				msg += fmt.Sprintf(", or narrow the spread to at most %.4g mm", out.most)
			}
			return out, &FieldError{"mount.seat", msg + "."}
		}
		return out, &FieldError{"mount.seat", fmt.Sprintf("The seat's chamber leaves the plaque by %.3g mm: move the seat inward, or clear it for the suggested seat.", -out.rim)}
	}
	// A ring of a few points around each opening, inside its chamber
	// (keyholePatch). Only the back's triangles that meet a ring are
	// replaced: the regions they cover are filled again around the rings,
	// and each ring around its opening. The rest of the back keeps its
	// triangles, so the mesh check's pair tests barely grow; filling the
	// whole back again had more than doubled them at 200 mm.
	rings := make([][]complex128, len(seats))
	for i, s := range seats {
		rings[i] = s.toArt(keyholePatch(s))
	}
	var near, far [][3]int32
	for _, t := range back {
		meets := false
		for _, ring := range rings {
			if meetsRing(ring, at(t[0]), at(t[1]), at(t[2])) {
				meets = true
				break
			}
		}
		if meets {
			near = append(near, t)
		} else {
			far = append(far, t)
		}
	}
	// Seen from above, the back's triangles run clockwise around each
	// region they cover; a loop the other way is a hole among them, and
	// then, as when the regions touch, the whole back is filled again.
	regions, err := boundaryLoops(near)
	for _, r := range regions {
		if err == nil && loopArea(m, r) > 0 {
			err = errors.New("the triangles meeting the rings enclose others")
		}
	}
	if err != nil {
		near, far, regions = back, nil, [][]int32{loop}
	}
	for _, t := range far {
		keep = append(keep, t[0], t[1], t[2])
	}
	var pts []complex128
	ids := map[[2]int32]int32{}
	add := func(ring []complex128) []int32 {
		l := make([]int32, len(ring))
		for i, p := range ring {
			l[i] = int32(len(pts))
			pts = append(pts, p)
		}
		return l
	}
	reverse := func(l []int32) []int32 {
		r := make([]int32, len(l))
		for i := range l {
			r[i] = l[len(l)-1-i]
		}
		return r
	}
	// Each region counterclockwise, on the back's own vertices.
	outers := make([][]int32, len(regions))
	for n, region := range regions {
		outer := make([]int32, len(region))
		for i, v := range region {
			outer[i] = int32(len(pts))
			ids[[2]int32{outer[i], 0}] = v
			pts = append(pts, at(v))
		}
		outers[n] = reverse(outer)
	}
	type rings3 struct{ open, cham, patch []int32 }
	parts := make([]rings3, len(seats))
	for i, s := range seats {
		opening, chamber, _ := keyholeOutlines(s)
		parts[i] = rings3{add(opening), add(chamber), add(rings[i])}
	}
	m.T = keep
	out.seat[0] = len(m.T)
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
	// Each region around the rings inside it.
	for _, outer := range outers {
		ring := make([]complex128, len(outer))
		for i, v := range outer {
			ring[i] = pts[v]
		}
		var holes [][]int32
		for i := range seats {
			if inPolygon(ring, rings[i][0]) {
				holes = append(holes, reverse(parts[i].patch))
			}
		}
		if err := face(Polygon{Outer: outer, Holes: holes}, 0, true); err != nil {
			return out, err
		}
	}
	for _, s := range parts {
		if err := face(Polygon{Outer: s.patch, Holes: [][]int32{reverse(s.open)}}, 0, true); err != nil {
			return out, err
		}
		if err := wall(s.open, 0, 1); err != nil {
			return out, err
		}
		if err := face(Polygon{Outer: s.cham, Holes: [][]int32{reverse(s.open)}}, 1, false); err != nil {
			return out, err
		}
		if err := wall(s.cham, 1, 2); err != nil {
			return out, err
		}
		if err := face(Polygon{Outer: s.cham}, 2, true); err != nil {
			return out, err
		}
	}
	out.seat[1] = len(m.T)
	compact(m)
	return out, nil
}

// loopArea is the signed area of a loop of the mesh's vertices, seen from
// above.
func loopArea(m *Mesh, l []int32) float64 {
	ring := make([]complex128, len(l))
	for i, v := range l {
		ring[i] = complex(m.V[3*v], m.V[3*v+1])
	}
	return polyArea2(ring)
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
	if k.bonded() {
		if d.Openwork() {
			return &FieldError{"mount", "A bonded hanger needs a floor under its whole face: add a floor, or keep the back flat."}
		}
		return k.validate()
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
	if k == nil || k.bonded() {
		return floor
	}
	return math.Max(floor, k.backing())
}

// seatSolid cuts the seat into a relief's finished solid, art up with its
// back at z = 0, and reports it (a bonded hanger's, bondedSolid, leaves
// the solid as it is): the backing grown from flat to total,
// the seat suggested or placed, the skin as built, the cutaway and how
// the relief hangs. The suggested seat keeps the chamber the larger of
// the wall and a tenth of the diameter inside the edge.
func seatSolid(m *Mesh, k *Mount, lim Limits, p Profile, diameter, flat, total float64) (*KeyholeReport, error) {
	if k.bonded() {
		return bondedSolid(m, k, lim, p, diameter, flat)
	}
	wall := WallNeed(p)
	cut, err := cutKeyhole(m, k, lim, seatAsk{margin: math.Max(wall, diameter/10), wall: wall, spread: diameter / 2})
	if err != nil {
		return nil, err
	}
	r := keyholeReport(cut, p, flat, total)
	r.Suggested = k.Seat == nil
	if r.Pair != nil {
		r.Pair.Suggested = k.Spread == 0
	}
	measureSeats(r, m, cut)
	return r, nil
}

// measureSeats measures each seat on the finished solid: the skin over
// its chamber and its cutaway, then how the relief hangs.
func measureSeats(r *KeyholeReport, m *Mesh, cut seatCut) {
	r.Skin = math.Inf(1)
	for i, s := range cut.placed.members() {
		r.Seats[i].Skin = skinOver(m, s, cut.seat)
		r.Seats[i].Cutaway = keyholeSections(m, s)
		r.Skin = math.Min(r.Skin, r.Seats[i].Skin)
	}
	c, _ := centerOfMass(m)
	r.balance(cut.placed, c)
}

// placedMount is the seat a report describes: the request's, at the
// report's seat.
func placedMount(k *Mount, r *KeyholeReport) *Mount {
	placed := *k
	placed.Seat = &[2]float64{r.Seat[0], r.Seat[1]}
	if r.Pair != nil {
		placed.Spread = r.Pair.Spread
	}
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

// suggestSeat places the seat, or a pair's center, on the line up the
// wall through the center of mass c, as high as leaves every chamber
// margin inside the back's edge: hung from it, the relief's center of mass
// lies below the seat, or between a pair's fasteners, so it hangs as
// turned. It starts where the line, or a pair's seats' lines, leave the
// back, less the chamber's half width and the margin, and steps down the
// wall by what the chambers still lack until the margin holds. A back too
// small for the margin at any height leaves the seats where they lie
// farthest inside it; the checks or the cut say what fails.
//
// keep is the outline each seat keeps the margin around (a seat's
// chamber, chamberOf, or a bonded hanger's plate), and top how far it
// reaches up the wall past the seat, where the search starts.
func suggestSeat(k *Mount, edge []complex128, c complex128, margin float64, keep func(*Mount) []complex128, top float64) complex128 {
	u := k.up()
	n := u * -1i // the wall's right
	half := 0.0
	if k.pair() {
		half = k.Spread / 2
	}
	exit := math.Inf(1)
	for _, side := range []float64{-half, 0, half} {
		if t := exitAlong(edge, c+complex(side, 0)*n, u); t < exit {
			exit = t
		}
	}
	if math.IsInf(exit, 1) {
		return c
	}
	rim := func(t float64) float64 {
		p := *k
		at := c + complex(t, 0)*u
		p.Seat = &[2]float64{real(at), imag(at)}
		least := math.Inf(1)
		for _, s := range p.members() {
			least = math.Min(least, rimOf(keep(s), edge))
		}
		return least
	}
	t := exit - top - margin
	for range 64 {
		lack := margin - rim(t)
		if lack <= 1e-9 {
			return c + complex(t, 0)*u
		}
		t -= lack + 1e-6
	}
	if !k.pair() && !k.bonded() {
		return c + complex(t, 0)*u
	}
	// The margin holds nowhere the steps reached: the height between the
	// line's exits down and up the wall that keeps the chambers (a bonded
	// hanger's plate) farthest inside the back, by golden section (the rim
	// of a convex back is unimodal along the line).
	lo := -exitAlong(edge, c, -u)
	hi := exit
	if math.IsInf(lo, -1) {
		lo = -exit
	}
	g := (math.Sqrt(5) - 1) / 2
	a, b := hi-g*(hi-lo), lo+g*(hi-lo)
	ra, rb := rim(a), rim(b)
	for range 80 {
		if ra < rb {
			lo, a, ra = a, b, rb
			b = lo + g*(hi-lo)
			rb = rim(b)
		} else {
			hi, b, rb = b, a, ra
			a = hi - g*(hi-lo)
			ra = rim(a)
		}
	}
	return c + complex((lo+hi)/2, 0)*u
}

// chamberOf is a seat's chamber, the outline a seat keeps inside the back.
func chamberOf(s *Mount) []complex128 {
	_, chamber, _ := keyholeOutlines(s)
	return chamber
}

// exitAlong is how far along the direction u from c the ray first leaves
// the polygon edge, +Inf if it never meets it.
func exitAlong(edge []complex128, c, u complex128) float64 {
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
	return exit
}

// mostSpread is the widest spread at a placed pair's center that keeps
// each chamber need inside the back's edge, by bisection to well under a
// micrometer; 0 when even
// one seat at the center leaves less. On a convex back the seats' rims
// only shrink as they part.
func mostSpread(k *Mount, edge []complex128, need float64) float64 {
	rim := func(spread float64) float64 {
		p := *k
		p.Spread = spread
		least := math.Inf(1)
		for _, s := range p.members() {
			_, chamber, _ := keyholeOutlines(s)
			least = math.Min(least, rimOf(chamber, edge))
		}
		return least
	}
	if rim(0) < need {
		return 0
	}
	at := complex(k.Seat[0], k.Seat[1])
	hi := 0.0
	for _, p := range edge {
		hi = math.Max(hi, 2*cmplx.Abs(p-at))
	}
	// 32 halvings of at most twice 300 mm: within 2e-7 mm.
	lo := 0.0
	for range 32 {
		mid := (lo + hi) / 2
		if rim(mid) >= need {
			lo = mid
		} else {
			hi = mid
		}
	}
	return lo
}

// widestSpread is the widest spread any height on the line up the wall
// through the center of mass c takes, each chamber need inside the back's
// edge. On a convex back the pair's rim is concave along the line, so a
// golden section finds whether some height keeps need, stopping at the
// first that does; and parting the seats only shrinks it, so the spread
// is bisected. A few hundred rims in all: suggestSeat and mostSpread for
// each candidate spread took 40 times a pair's whole build.
func widestSpread(k *Mount, edge []complex128, c complex128, need float64) float64 {
	u := k.up()
	n := u * -1i // the wall's right
	fits := func(spread float64) bool {
		p := *k
		p.Spread = spread
		// The heights where the line and the seats' lines beside it lie
		// inside the back.
		lo, hi := math.Inf(-1), math.Inf(1)
		for _, side := range []float64{-spread / 2, 0, spread / 2} {
			at := c + complex(side, 0)*n
			hi = math.Min(hi, exitAlong(edge, at, u))
			lo = math.Max(lo, -exitAlong(edge, at, -u))
		}
		if !(lo < hi) || math.IsInf(hi-lo, 0) {
			return false
		}
		rim := func(t float64) float64 {
			at := c + complex(t, 0)*u
			p.Seat = &[2]float64{real(at), imag(at)}
			least := math.Inf(1)
			for _, s := range p.members() {
				_, chamber, _ := keyholeOutlines(s)
				least = math.Min(least, rimOf(chamber, edge))
			}
			return least
		}
		g := (math.Sqrt(5) - 1) / 2
		a, b := hi-g*(hi-lo), lo+g*(hi-lo)
		ra, rb := rim(a), rim(b)
		// 30 steps narrow the heights a million-fold, to under 0.2 µm on
		// the largest plaque.
		for range 30 {
			if ra >= need || rb >= need {
				return true
			}
			if ra < rb {
				lo, a, ra = a, b, rb
				b = lo + g*(hi-lo)
				rb = rim(b)
			} else {
				hi, b, rb = b, a, ra
				a = hi - g*(hi-lo)
				ra = rim(a)
			}
		}
		return ra >= need || rb >= need
	}
	// 20 halvings of at most 300 mm: within 3e-4 mm, past the four
	// figures the refusal names.
	lo, hi := 0.0, k.Spread
	for range 20 {
		mid := (lo + hi) / 2
		if fits(mid) {
			lo = mid
		} else {
			hi = mid
		}
	}
	return lo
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
	loops, err := boundaryLoops(tris)
	if err != nil {
		return nil, err
	}
	if len(loops) != 1 {
		return nil, errors.New("the boundary is more than one loop")
	}
	return loops[0], nil
}

// boundaryLoops are the loops of edges that belong to a single triangle,
// each starting at its least vertex, in order of those vertices. A
// boundary that touches itself is refused.
func boundaryLoops(tris [][3]int32) ([][]int32, error) {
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
	starts := make([]int32, 0, len(next))
	for v := range next {
		starts = append(starts, v)
	}
	sort.Slice(starts, func(i, j int) bool { return starts[i] < starts[j] })
	seen := map[int32]bool{}
	var loops [][]int32
	for _, start := range starts {
		if seen[start] {
			continue
		}
		var loop []int32
		for v := start; ; {
			loop = append(loop, v)
			seen[v] = true
			w, ok := next[v]
			if !ok {
				return nil, errors.New("the boundary does not close")
			}
			v = w
			if v == start {
				break
			}
			if len(loop) > len(next) || seen[v] {
				return nil, errors.New("the boundary does not close")
			}
		}
		loops = append(loops, loop)
	}
	return loops, nil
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
	return cutawayWithin(m, k, offset, keyholeWindow)
}

// cutawayWithin is cutaway clipped to window either way along the wall.
func cutawayWithin(m *Mesh, k *Mount, offset, window float64) [][]float64 {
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
		if l = clipAlong(l, -window, window); len(l) >= 6 {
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
	if pr := r.Pair; pr != nil {
		out = append(out, CheckItem{ID: "mount-pair", Label: "Wall between the two chambers", Required: true,
			Status: pass(pr.Gap >= wall), Evidence: Exact, Value: pr.Gap, Limit: wall,
			Detail: fmt.Sprintf("%.3g mm of wall between the chambers, %.4g mm apart", pr.Gap, pr.Spread),
			Hint:   fmt.Sprintf("Widen the spread to at least %.4g mm.", pr.Least)})
		way := "right"
		if pr.Offset < 0 {
			way = "left"
		}
		out = append(out, CheckItem{ID: "mount-span", Label: "The center of mass lies between the fasteners", Required: true,
			Status: pass(math.Abs(pr.Offset) < pr.Spread/2), Evidence: Exact, Value: math.Abs(pr.Offset), Limit: pr.Spread / 2,
			Detail: fmt.Sprintf("%.3g mm %s of their middle, assuming uniform density: the left carries %.0f%%, the right %.0f%%",
				math.Abs(pr.Offset), way, 100*r.Seats[0].Share, 100*r.Seats[1].Share),
			Hint: "Move the pair over the center of mass, widen the spread, or clear the seat for the suggested pair."})
	} else {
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
	}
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
	if r.Bonded != nil {
		// The seat is the hanger's: its chamber lies in the plate, and the
		// hanger, not a seat, moves.
		for i := range out {
			switch out[i].ID {
			case "mount-rim":
				out[i].Label, out[i].Hint = "Wall between the chamber and the hanger's edge", "Choose a smaller fastener or a shorter slide."
			case "mount-balance":
				out[i].Label, out[i].Hint = "The hanger lies above the center of mass", "Move the hanger up the wall, or clear it for the suggested place."
			case "mount-tilt":
				out[i].Hint = "Move the hanger over the center of mass, or clear it for the suggested place."
			}
		}
		out = append(out, fitChecks(r)...)
	}
	return out
}

// KeyholeCoupon is the seat alone in a block w across and h tall, centered
// between entry and seat, as thick as the seat's backing: a fixture that
// isolates the seat for the engine's tests and the slice corpus. The fit
// sample a person prints is CutDetail of the finished solid in the seat's
// sample region (seatSample, #761), never this block.
func KeyholeCoupon(k *Mount, w, h float64, p Profile) (*Mesh, *KeyholeReport, error) {
	if err := k.validate(); err != nil {
		return nil, nil, err
	}
	// One seat: a pair's left when placed.
	if k.pair() && k.Seat != nil {
		k = k.members()[0]
	} else {
		one := *k
		one.Seats, one.Spread = 0, 0
		k = &one
	}
	if k.Seat == nil {
		// Centered on the origin.
		k.Seat = &[2]float64{0, k.Travel / 2}
	}
	B := k.backing()
	m := couponBlock(k, w, h)
	wall := WallNeed(p)
	cut, err := cutKeyhole(m, k, DefaultLimits, seatAsk{margin: wall, wall: wall})
	if err != nil {
		return nil, nil, err
	}
	r := keyholeReport(cut, p, B, B)
	measureSeats(r, m, cut)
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

// keyholeReport assembles the seats' report for a backing grown from
// flat to total; measureSeats adds what the finished solid decides.
func keyholeReport(cut seatCut, p Profile, flat, total float64) *KeyholeReport {
	k := cut.placed
	u := k.up()
	r := &KeyholeReport{
		Backing:      Backing{Flat: flat, Required: k.backing(), Total: total, Growth: total - flat},
		Seat:         *k.Seat,
		Suggestion:   [2]float64{real(cut.suggestion), imag(cut.suggestion)},
		Up:           [2]float64{real(u), imag(u)},
		Bridge:       bridgeOf(k, p),
		KeyholeSweep: sweepKeyhole(k),
	}
	r.Clearance.Rim = cut.rim
	for i, s := range k.members() {
		opening, chamber, sag := keyholeOutlines(s)
		e := s.entry()
		st := KeyholeSeat{Seat: *s.Seat, Entry: [2]float64{real(e), imag(e)},
			Opening: flatten(opening), Chamber: flatten(chamber), Rim: cut.rims[i], Share: 1}
		if k.pair() {
			st.Side = []string{"left", "right"}[i]
		}
		at, rot := s.frame()
		a := at + complex(0, (k.Throat-k.Fastener.Shank)/2)*rot
		st.Anchor = [2]float64{real(a), imag(a)}
		st.Sample, st.Grown = seatSample(s, WallNeed(p))
		r.Seats = append(r.Seats, st)
		r.Sag = math.Max(r.Sag, sag)
		r.Removed += polyArea2(opening)*k.Lip + polyArea2(chamber)*k.Depth
	}
	if k.pair() {
		r.Pair = &KeyholePair{Spread: k.Spread, Least: k.Chamber + WallNeed(p), Most: cut.most, Gap: k.Spread - k.Chamber}
	}
	r.Backing.Added = cut.back*r.Backing.Growth - r.Removed
	return r
}

// seatSample is the region of a seat's fit sample: a rectangle squared
// to the wall, centered halfway from the entry to the seat, through the
// whole height, keyholeSampleSize or larger. The chamber is a stadium W
// wide and Travel + W long about that middle; the sample grows to hold it
// with the wall the rim check needs on every side, and says so.
func seatSample(k *Mount, wall float64) (DetailRegion, bool) {
	at, rot := k.frame()
	mid := at + complex(0, -k.Travel/2)*rot
	size := [2]float64{
		math.Max(keyholeSampleSize[0], k.Chamber+2*wall),
		math.Max(keyholeSampleSize[1], k.Travel+k.Chamber+2*wall),
	}
	// The region turns counterclockwise; the art hangs turned Turn
	// counterclockwise, so its wall's up is the art's y turned clockwise.
	turn := -math.Mod(k.Turn, 360)
	if turn == 0 {
		turn = 0 // not −0
	}
	return DetailRegion{Center: [2]float64{real(mid), imag(mid)}, Size: size, Turn: turn},
		size != keyholeSampleSize
}

// balance places the anchor and how the relief hangs from it with its
// center of mass c: the center's drop below the anchor along the wall,
// and the tilt at which it comes to rest beneath it, clockwise from the
// front. A pair hangs from the middle of its anchors as turned; each
// fastener carries the lever rule's share about the other, which is
// negative for one when the center lies beyond the other.
func (r *KeyholeReport) balance(k *Mount, c vec3) {
	var anchor complex128
	for _, s := range r.Seats {
		anchor += complex(s.Anchor[0], s.Anchor[1])
	}
	anchor /= complex(float64(len(r.Seats)), 0)
	_, rot := k.frame()
	v := (complex(c[0], c[1]) - anchor) * cmplx.Conj(rot) // the wall's frame
	r.Anchor = [2]float64{real(anchor), imag(anchor)}
	r.Center = c
	r.Drop = -imag(v)
	if r.Pair != nil {
		r.Pair.Offset = real(v)
		r.Seats[1].Share = 0.5 + real(v)/r.Pair.Spread
		r.Seats[0].Share = 1 - r.Seats[1].Share
		return
	}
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
