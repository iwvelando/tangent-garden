package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"time"
)

// A detail is a small specimen of a prepared piece at its actual size:
// the piece's own exported triangles inside a region, each part cut where
// the region bounds it and closed with flat faces on the cut (#717). It
// keeps the piece's millimeters, coordinates and print orientation: every
// vertex the region keeps is the whole piece's own, and each piece keeps
// its own bed translation, lowered only when what is kept no longer
// reaches the bed.

// DetailRegion is a vertical prism in the model frame of the whole
// piece's file, in millimeters: a rectangle Size across, centered on
// Center and turned Turn degrees counterclockwise about it, between
// Bottom and Top (absent, the whole height).
type DetailRegion struct {
	Center [2]float64 `json:"center"`
	Size   [2]float64 `json:"size"`
	Turn   float64    `json:"turn,omitempty"`
	Bottom *float64   `json:"bottom,omitempty"`
	Top    *float64   `json:"top,omitempty"`
}

// DetailSource is what a workshop says of the whole piece it prepared:
// its title, its settings as its file records them (tg:settings, carried
// unread but for its profile), and its printed pieces.
type DetailSource struct {
	Title    string              `json:"title"`
	Settings json.RawMessage     `json:"settings"`
	Pieces   []DetailSourcePiece `json:"pieces"`
}

// DetailSourcePiece is one piece the whole prints apart: its name, the
// triangle labels that are its own, and the translation its build item
// gives it in the whole piece's file.
type DetailSourcePiece struct {
	Name   string     `json:"name"`
	Labels []int32    `json:"labels"`
	Print  [3]float64 `json:"print"`
}

// DetailRequest asks for the detail of a source in a region. Keep names
// the pieces to cut, by their place in the source; absent, every piece.
type DetailRequest struct {
	Version  int               `json:"version"`
	Source   DetailSource      `json:"source"`
	Region   DetailRegion      `json:"region"`
	Keep     []int             `json:"keep,omitempty"`
	Features []json.RawMessage `json:"features,omitempty"`
}

// A request's features are what its region holds that the workshop
// names, such as a seat (#761): each a JSON object of at most
// maxDetailFeatureBytes, at most maxDetailFeatures of them, carried
// unread into the file's tg:detail record so the specimen reads without
// the whole piece. They bound what an untrusted request adds to a file;
// a seat's record is under 2 KiB, and a plaque has at most two seats.
const (
	maxDetailFeatures     = 16
	maxDetailFeatureBytes = 64 << 10
)

// Detail is the specimen: each piece the region keeps, the checks, the
// work done and, in Go only, its mesh in the whole piece's model frame,
// each triangle's piece (its place in Pieces), which triangles are cut
// faces, and the package.
type Detail struct {
	Region    DetailRegion  `json:"region"`
	Pieces    []DetailPiece `json:"pieces"`
	Outside   []string      `json:"outside"`
	Checks    []CheckItem   `json:"checks"`
	Validated bool          `json:"validated"`
	Stats     DetailStats   `json:"stats"`
	Mesh      *Mesh         `json:"-"`
	Parts     []int32       `json:"-"`
	Cuts      []bool        `json:"-"`
	Package   []byte        `json:"-"`
}

// DetailPiece is one piece of the specimen: its name and place in the
// source; its whole piece's translation and its own (Print), lowered by
// Lowered when the kept material sat that far above the bed, its layer
// lines then LayerOffset (0 up to a layer) off the whole piece's; its
// extent in the model frame; its volume and cut faces' area; its parts,
// the bodies they make and how many of them float above the bed; and its
// triangles.
type DetailPiece struct {
	Name        string     `json:"name"`
	Source      int        `json:"source"`
	Whole       [3]float64 `json:"whole"`
	Print       [3]float64 `json:"print"`
	Lowered     float64    `json:"lowered"`
	LayerOffset float64    `json:"layerOffset"`
	Min         [3]float64 `json:"min"`
	Max         [3]float64 `json:"max"`
	Volume      float64    `json:"volume"`
	CutArea     float64    `json:"cutArea"`
	Parts       int        `json:"parts"`
	Bodies      int        `json:"bodies"`
	Floating    int        `json:"floating"`
	Triangles   int        `json:"triangles"`
}

// DetailStats is the work: the source's triangles visited, the triangles
// kept from them (whole or clipped), the cut faces' triangles, the time
// and the file's size.
type DetailStats struct {
	Visited      int     `json:"visited"`
	Retained     int     `json:"retained"`
	Cut          int     `json:"cut"`
	Milliseconds float64 `json:"milliseconds"`
	PackageBytes int     `json:"packageBytes"`
}

// DetailLimits bound a detail's work. A detail is cut from a mesh some
// source already built within its own ceilings, the largest a 300 mm lace
// bowl's 3,000,000 triangles (BowlLimits); a specimen adds its cut faces,
// at most a few for each triangle a plane crosses, so 3,500,000 lets any
// region of the largest source through. Validating the specimen's parts
// and writing its file take the bowl's pair tests and package.
var DetailLimits = Limits{Triangles: 3_500_000, PairTests: BowlLimits.PairTests, Package: BowlLimits.Package}

// MaxDetailRequestBytes bounds a detail request's JSON: the source's
// settings, at most a path or planar request's 16 MiB, and the rest.
const MaxDetailRequestBytes = 17 << 20

// detailRange bounds a region's coordinates: well past any bed.
const detailRange = 1e5

// ParseDetailRequest reads a request strictly: at most
// MaxDetailRequestBytes, one value, no unknown fields.
func ParseDetailRequest(data []byte) (DetailRequest, error) {
	var q DetailRequest
	if len(data) > MaxDetailRequestBytes {
		return q, fmt.Errorf("the detail request is too large: at most %s bytes", grouped(MaxDetailRequestBytes))
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&q); err != nil {
		return q, fmt.Errorf("the detail request cannot be read: %w", err)
	}
	if d.More() {
		return q, errors.New("the detail request must be one request")
	}
	return q, nil
}

func finiteWithin(v, r float64) bool { return !math.IsNaN(v) && math.Abs(v) <= r }

// validate refuses a request before any work, naming the field.
func (q DetailRequest) validate(triangles int, labels []int32) ([]int32, Profile, error) {
	var p Profile
	if q.Version != 1 {
		return nil, p, &FieldError{"version", "This detail request's version is not supported."}
	}
	r := q.Region
	for i, v := range r.Center {
		if !finiteWithin(v, detailRange) {
			return nil, p, &FieldError{"region.center." + strconv.Itoa(i), "The region's center must be a finite number of millimeters within ±100,000."}
		}
	}
	for i, v := range r.Size {
		if !(v > 0) || !finiteWithin(v, detailRange) {
			return nil, p, &FieldError{"region.size." + strconv.Itoa(i), "The region's width and depth must be above 0 mm, at most 100,000."}
		}
	}
	if !finiteWithin(r.Turn, 360) {
		return nil, p, &FieldError{"region.turn", "The region's turn must be −360° to 360°."}
	}
	if r.Bottom != nil && !finiteWithin(*r.Bottom, detailRange) {
		return nil, p, &FieldError{"region.bottom", "The region's bottom must be a finite number of millimeters."}
	}
	if r.Top != nil && !finiteWithin(*r.Top, detailRange) {
		return nil, p, &FieldError{"region.top", "The region's top must be a finite number of millimeters."}
	}
	if r.Bottom != nil && r.Top != nil && !(*r.Top > *r.Bottom) {
		return nil, p, &FieldError{"region.top", "The region's top must be above its bottom."}
	}
	var s struct {
		Profile *Profile `json:"profile"`
	}
	if len(q.Source.Settings) == 0 || json.Unmarshal(q.Source.Settings, &s) != nil || s.Profile == nil {
		return nil, p, &FieldError{"source.settings", "The whole piece's settings, with its printer profile, are needed."}
	}
	p = *s.Profile
	if len(q.Source.Pieces) == 0 {
		return nil, p, &FieldError{"source.pieces", "The whole piece has no pieces to cut."}
	}
	// Each label belongs to one piece.
	owner := map[int32]int32{}
	for k, pc := range q.Source.Pieces {
		for c, v := range pc.Print {
			if !finiteWithin(v, detailRange) {
				return nil, p, &FieldError{"source.pieces." + strconv.Itoa(k) + ".print", fmt.Sprintf("Piece %d's translation must be finite (coordinate %d).", k+1, c+1)}
			}
		}
		for _, l := range pc.Labels {
			if _, dup := owner[l]; dup {
				return nil, p, &FieldError{"source.pieces." + strconv.Itoa(k) + ".labels", "A label belongs to two pieces."}
			}
			owner[l] = int32(k)
		}
	}
	if len(q.Features) > maxDetailFeatures {
		return nil, p, &FieldError{"features", fmt.Sprintf("A detail records at most %d features.", maxDetailFeatures)}
	}
	for i, f := range q.Features {
		var obj map[string]json.RawMessage
		if len(f) > maxDetailFeatureBytes || json.Unmarshal(f, &obj) != nil || obj == nil {
			return nil, p, &FieldError{"features." + strconv.Itoa(i), fmt.Sprintf("A feature's record must be a JSON object of at most %s bytes.", grouped(maxDetailFeatureBytes))}
		}
	}
	for i, k := range q.Keep {
		if k < 0 || k >= len(q.Source.Pieces) || slices.Index(q.Keep, k) != i {
			return nil, p, &FieldError{"keep." + strconv.Itoa(i), "Choose each piece once, from the whole piece's."}
		}
	}
	if len(labels) != triangles {
		return nil, p, fmt.Errorf("the piece's labels number %d, for %d triangles", len(labels), triangles)
	}
	piece := make([]int32, triangles)
	for t, l := range labels {
		k, ok := owner[l]
		if !ok {
			return nil, p, fmt.Errorf("triangle %d's label %d belongs to no piece", t, l)
		}
		piece[t] = k
	}
	return piece, p, nil
}

// detailPlane keeps the points where n·x ≤ d. Axis says n is a
// coordinate axis (0, 1, 2) with sign ±1, or −1 when it is turned.
type detailPlane struct {
	n    vec3
	d    float64
	axis int
	sign float64
}

func (pl detailPlane) at(v vec3) float64 {
	if pl.axis >= 0 {
		return pl.sign*v[pl.axis] - pl.d
	}
	return pl.n.dot(v) - pl.d
}

// planes are the region's bounding planes: its four sides, then its
// bottom and top when given.
func (r DetailRegion) planes() []detailPlane {
	c, s := math.Cos(r.Turn*math.Pi/180), math.Sin(r.Turn*math.Pi/180)
	quarter := math.Mod(r.Turn, 90) == 0
	if quarter {
		c, s = math.Round(c), math.Round(s)
	}
	center := vec3{r.Center[0], r.Center[1], 0}
	side := func(n vec3, half float64) detailPlane {
		pl := detailPlane{n: n, d: n.dot(center) + half, axis: -1}
		if quarter {
			for k := range 2 {
				if n[k] != 0 {
					pl.axis, pl.sign = k, n[k]
					pl.d = n[k]*center[k] + half
				}
			}
		}
		return pl
	}
	ex, ey := vec3{c, s, 0}, vec3{-s, c, 0}
	neg := func(v vec3) vec3 { return vec3{-v[0], -v[1], -v[2]} }
	out := []detailPlane{
		side(ex, r.Size[0]/2), side(neg(ex), r.Size[0]/2),
		side(ey, r.Size[1]/2), side(neg(ey), r.Size[1]/2),
	}
	if r.Bottom != nil {
		out = append(out, detailPlane{n: vec3{0, 0, -1}, d: -*r.Bottom, axis: 2, sign: -1})
	}
	if r.Top != nil {
		out = append(out, detailPlane{n: vec3{0, 0, 1}, d: *r.Top, axis: 2, sign: 1})
	}
	return out
}

// regionFrame is a turned region's own frame: x along its width and y
// along its depth from its center, z unchanged.
type regionFrame struct {
	region DetailRegion // the region in its own frame
	center [2]float64
	c, s   float64
}

// frameOf is a turned region's frame, nil for a whole number of quarter
// turns, which planes cuts along the model's axes exactly.
func frameOf(r DetailRegion) *regionFrame {
	if math.Mod(r.Turn, 90) == 0 {
		return nil
	}
	th := r.Turn * math.Pi / 180
	return &regionFrame{region: DetailRegion{Size: r.Size, Bottom: r.Bottom, Top: r.Top},
		center: r.Center, c: math.Cos(th), s: math.Sin(th)}
}

// into turns a mesh into the frame, with the way back to the own
// coordinates of each vertex the cut can keep: those inside the region
// or within clipNear of its sides, here within ten times that. The cut
// removes the rest, and a map of every vertex raised a large solid's peak
// memory by a quarter.
func (f *regionFrame) into(m *Mesh) (*Mesh, map[vec3]vec3) {
	out := &Mesh{V: make([]float64, len(m.V)), T: m.T}
	back := map[vec3]vec3{}
	w, d := f.region.Size[0]/2+10*clipNear, f.region.Size[1]/2+10*clipNear
	for i := 0; i < len(m.V); i += 3 {
		x, y := m.V[i]-f.center[0], m.V[i+1]-f.center[1]
		v := vec3{f.c*x + f.s*y, -f.s*x + f.c*y, m.V[i+2]}
		copy(out.V[i:i+3], v[:])
		if math.Abs(v[0]) <= w && math.Abs(v[1]) <= d {
			back[v] = vec3(m.V[i : i+3])
		}
	}
	return out, back
}

// out turns a part back into the model frame: a vertex the cut kept is
// the whole piece's own, one it made is turned back.
func (f *regionFrame) out(m *Mesh, back map[vec3]vec3) *Mesh {
	res := &Mesh{V: make([]float64, len(m.V)), T: m.T}
	for i := 0; i < len(m.V); i += 3 {
		v := vec3(m.V[i : i+3])
		if own, ok := back[v]; ok {
			copy(res.V[i:i+3], own[:])
			continue
		}
		res.V[i] = f.center[0] + f.c*v[0] - f.s*v[1]
		res.V[i+1] = f.center[1] + f.s*v[0] + f.c*v[1]
		res.V[i+2] = v[2]
	}
	return res
}

// errTouches is a section that meets itself at a point on a plane.
var errTouches = errors.New("the section touches itself")

// A triangle's flags in a detail: a cut face, and made by the cut (a cut
// face, or a triangle a plane clipped). The others are the whole piece's
// own, unchanged.
const (
	flagCut  uint8 = 1
	flagMade uint8 = 2
)

// clipPlane cuts a closed, outward mesh by a plane and keeps what lies on
// its inner side, as cutBelow does for a horizontal plane: triangles the
// plane crosses are clipped at their edges' crossings, shared by both
// triangles of an edge, and the section is capped with flat triangles
// facing out of the plane, flagged as cut. A vertex within a tenth of a
// micrometer of the plane is moved onto it. Every other vertex keeps its
// coordinates. A mesh wholly inside returns itself; one wholly outside,
// nil.
//
// clipNear is that tenth of a micrometer, in millimeters.
const clipNear = 1e-4

func clipPlane(m *Mesh, cuts []uint8, pl detailPlane) (*Mesh, []uint8, error) {
	n := len(m.V) / 3
	s := make([]float64, n)
	in, out := false, false
	for i := range n {
		s[i] = pl.at(m.vertex(int32(i)))
		if math.Abs(s[i]) < clipNear {
			s[i] = 0
		}
		in = in || s[i] < 0
		out = out || s[i] > 0
	}
	if !out {
		return m, cuts, nil
	}
	if !in {
		return nil, nil, nil
	}
	// The plane's own coordinates: u × w = n, so a loop counterclockwise
	// in (u, w) faces out along n.
	var u, w vec3
	if pl.n[2] == 0 {
		w = vec3{0, 0, 1}
		u = w.cross(pl.n)
	} else {
		u, w = vec3{1, 0, 0}, vec3{0, pl.n[2], 0}
	}
	onto := func(v vec3) vec3 {
		if pl.axis >= 0 {
			v[pl.axis] = pl.d / pl.sign
			return v
		}
		return v.sub(vec3{pl.n[0] * pl.at(v), pl.n[1] * pl.at(v), pl.n[2] * pl.at(v)})
	}
	res := &Mesh{}
	var rcuts []uint8
	var on []bool
	ids := make([]int32, n)
	for i := range ids {
		ids[i] = -1
	}
	const near = 1e-5
	type cell [2]int64
	cellOf := func(p vec3) cell {
		return cell{int64(math.Floor(p.dot(u) / near)), int64(math.Floor(p.dot(w) / near))}
	}
	onPlane := map[cell][]int32{}
	addOn := func(v int32) {
		c := cellOf(res.vertex(v))
		onPlane[c] = append(onPlane[c], v)
	}
	find := func(p vec3) int32 {
		c := cellOf(p)
		for dx := int64(-1); dx <= 1; dx++ {
			for dy := int64(-1); dy <= 1; dy++ {
				for _, v := range onPlane[cell{c[0] + dx, c[1] + dy}] {
					if res.vertex(v).sub(p).norm() < near {
						return v
					}
				}
			}
		}
		return -1
	}
	keep := func(i int32) int32 {
		if ids[i] < 0 {
			ids[i] = int32(len(res.V) / 3)
			v := m.vertex(i)
			if s[i] == 0 {
				v = onto(v)
			}
			res.V = append(res.V, v[0], v[1], v[2])
			on = append(on, s[i] == 0)
			if s[i] == 0 {
				addOn(ids[i])
			}
		}
		return ids[i]
	}
	crossing := map[uint64]int32{}
	// at is where the edge from inside-or-on a to outside b meets the
	// plane: a itself when a is on it. Measured from the inner end, so
	// both triangles of an edge get the same point.
	at := func(a, b int32) int32 {
		if s[a] == 0 {
			return keep(a)
		}
		k := edgeKey(a, b)
		if v, ok := crossing[k]; ok {
			return v
		}
		t := s[a] / (s[a] - s[b])
		pa, pb := m.vertex(a), m.vertex(b)
		p := onto(vec3{pa[0] + t*(pb[0]-pa[0]), pa[1] + t*(pb[1]-pa[1]), pa[2] + t*(pb[2]-pa[2])})
		v := find(p)
		if v < 0 {
			v = int32(len(res.V) / 3)
			res.V = append(res.V, p[0], p[1], p[2])
			on = append(on, true)
			addOn(v)
		}
		crossing[k] = v
		return v
	}
	tri := func(a, b, c int32, cut uint8) {
		if a == b || b == c || c == a || (on[a] && on[b] && on[c]) {
			return
		}
		res.T = append(res.T, a, b, c)
		rcuts = append(rcuts, cut)
	}
	for t := 0; t < len(m.T); t += 3 {
		c := [3]int32{m.T[t], m.T[t+1], m.T[t+2]}
		cut := cuts[t/3]
		var up [3]bool
		k := 0
		for j := range 3 {
			if s[c[j]] > 0 {
				up[j] = true
				k++
			}
		}
		switch k {
		case 0:
			tri(keep(c[0]), keep(c[1]), keep(c[2]), cut)
		case 1:
			for j := range 3 {
				if up[j] {
					a, b, x := c[(j+1)%3], c[(j+2)%3], c[j]
					ia, ib := at(a, x), at(b, x)
					tri(keep(a), keep(b), ib, cut|flagMade)
					tri(keep(a), ib, ia, cut|flagMade)
				}
			}
		case 2:
			for j := range 3 {
				if !up[j] {
					a, b, d := c[j], c[(j+1)%3], c[(j+2)%3]
					tri(keep(a), at(a, b), at(a, d), cut|flagMade)
				}
			}
		}
	}
	// The cap: every directed edge left without its reverse lies on the
	// plane; reversed, they are the cap's loops.
	type dedge struct{ a, b int32 }
	have := map[dedge]bool{}
	for t := 0; t < len(res.T); t += 3 {
		for j := range 3 {
			have[dedge{res.T[t+j], res.T[t+(j+1)%3]}] = true
		}
	}
	next := map[int32]int32{}
	for e := range have {
		if have[dedge{e.b, e.a}] {
			continue
		}
		if !on[e.a] || !on[e.b] {
			return nil, nil, fmt.Errorf("cutting the detail left an edge off its plane")
		}
		if _, dup := next[e.b]; dup {
			return nil, nil, errTouches
		}
		next[e.b] = e.a
	}
	starts := make([]int32, 0, len(next))
	for v := range next {
		starts = append(starts, v)
	}
	slices.Sort(starts)
	seen := map[int32]bool{}
	var loops [][]int32
	for _, st := range starts {
		if seen[st] {
			continue
		}
		var loop []int32
		for v := st; !seen[v]; v = next[v] {
			seen[v] = true
			loop = append(loop, v)
		}
		loops = append(loops, loop)
	}
	pts := make([]complex128, len(res.V)/3)
	for i := range pts {
		v := res.vertex(int32(i))
		pts[i] = complex(v.dot(u), v.dot(w))
	}
	polys, orphans := Nest(pts, loops)
	if len(orphans) > 0 {
		return nil, nil, fmt.Errorf("cutting the detail left a hole in no piece of its section")
	}
	for _, p := range polys {
		ts, err := Triangulate(pts, p)
		if err != nil {
			return nil, nil, err
		}
		for _, t := range ts {
			res.T = append(res.T, t[0], t[1], t[2])
			rcuts = append(rcuts, flagCut|flagMade)
		}
	}
	if len(res.T) == 0 {
		return nil, nil, nil
	}
	return res, rcuts, nil
}

func triangleArea(m *Mesh, t int) float64 {
	a, b, c := m.vertex(m.T[3*t]), m.vertex(m.T[3*t+1]), m.vertex(m.T[3*t+2])
	return b.sub(a).cross(c.sub(a)).norm() / 2
}

// components splits a mesh's triangles into those joined through shared
// vertices, each renumbered with its vertices in their first order, so a
// mesh of one component comes back as it was.
func components(m *Mesh, flags []uint8) ([]*Mesh, [][]uint8) {
	n := len(m.V) / 3
	parent := make([]int32, n)
	for i := range parent {
		parent[i] = int32(i)
	}
	var root func(int32) int32
	root = func(i int32) int32 {
		for parent[i] != i {
			parent[i] = parent[parent[i]]
			i = parent[i]
		}
		return i
	}
	for t := 0; t < len(m.T); t += 3 {
		a := root(m.T[t])
		for j := 1; j < 3; j++ {
			if b := root(m.T[t+j]); b != a {
				parent[b] = a
			}
		}
	}
	index := map[int32]int{}
	var roots []int32
	for t := 0; t < len(m.T); t += 3 {
		r := root(m.T[t])
		if _, ok := index[r]; !ok {
			index[r] = len(roots)
			roots = append(roots, r)
		}
	}
	if len(roots) <= 1 {
		return []*Mesh{m}, [][]uint8{flags}
	}
	// Each component's vertices in ascending order of the mesh's.
	renum := make([]int32, n)
	counts := make([]int32, len(roots))
	used := make([]bool, n)
	for _, v := range m.T {
		used[v] = true
	}
	out := make([]*Mesh, len(roots))
	fl := make([][]uint8, len(roots))
	for i := range out {
		out[i] = &Mesh{}
	}
	for v := range n {
		if !used[v] {
			continue
		}
		c := index[root(int32(v))]
		renum[v] = counts[c]
		counts[c]++
		out[c].V = append(out[c].V, m.V[3*v:3*v+3]...)
	}
	for t := 0; t < len(m.T); t += 3 {
		c := index[root(m.T[t])]
		out[c].T = append(out[c].T, renum[m.T[t]], renum[m.T[t+1]], renum[m.T[t+2]])
		fl[c] = append(fl[c], flags[t/3])
	}
	return out, fl
}

// submeshOf is the triangles of a mesh whose piece is k, with vertices in
// ascending order of the mesh's.
func submeshOf(m *Mesh, piece []int32, k int32) *Mesh {
	n := len(m.V) / 3
	renum := make([]int32, n)
	for i := range renum {
		renum[i] = -1
	}
	for t, p := range piece {
		if p == k {
			for j := range 3 {
				renum[m.T[3*t+j]] = 0
			}
		}
	}
	out := &Mesh{}
	for v := range n {
		if renum[v] == 0 {
			renum[v] = int32(len(out.V) / 3)
			out.V = append(out.V, m.V[3*v:3*v+3]...)
		}
	}
	for t, p := range piece {
		if p == k {
			out.T = append(out.T, renum[m.T[3*t]], renum[m.T[3*t+1]], renum[m.T[3*t+2]])
		}
	}
	return out
}

// CutDetail cuts the pieces of a prepared solid, its mesh as its file
// holds it and each triangle's label, by a region. Each piece is split
// into its parts, the components joined through shared vertices (a tube
// and the foot it is sunk in are two), and each part is clipped by the
// region's planes in turn and capped. A piece keeps its translation; one
// whose kept material no longer reaches the bed is lowered onto it, and
// its layer lines are then compared with the whole piece's. An empty
// region is refused under region.
func CutDetail(m *Mesh, labels []int32, q DetailRequest, lim Limits) (*Detail, error) {
	started := time.Now()
	piece, prof, err := q.validate(len(m.T)/3, labels)
	if err != nil {
		return nil, err
	}
	keep := q.Keep
	if keep == nil {
		for k := range q.Source.Pieces {
			keep = append(keep, k)
		}
	}
	planes := q.Region.planes()
	// A region turned by other than a quarter turn is cut and checked in
	// its own frame, where its sides are coordinate planes: there every
	// point of a cut face lies exactly on its plane, so the checks' exact
	// predicates never see neighboring cap triangles fold into each other
	// by a rounding of 10⁻¹⁵ mm, as they did in the model frame. The kept
	// parts are then turned back, each vertex off the cut restored to the
	// whole piece's own coordinates.
	local := frameOf(q.Region)
	if local != nil {
		planes = local.region.planes()
	}
	d := &Detail{Region: q.Region, Mesh: &Mesh{}, Outside: []string{}}
	type kept struct {
		parts []*Mesh
		cuts  [][]uint8
		// The parts in the region's frame, as checked: parts itself
		// unless the region is turned.
		local []*Mesh
		whole bool
	}
	var objects []Object3MF
	wholeAll := true
	valid, unresolved := true, false
	thinnest := math.Inf(1)
	ex := vec3{math.Cos(q.Region.Turn * math.Pi / 180), math.Sin(q.Region.Turn * math.Pi / 180), 0}
	ey := vec3{-ex[1], ex[0], 0}
	for _, k := range keep {
		src := q.Source.Pieces[k]
		whole := submeshOf(m, piece, int32(k))
		d.Stats.Visited += len(whole.T) / 3
		lo, _ := extent(whole)
		var back map[vec3]vec3
		if local != nil {
			whole, back = local.into(whole)
		}
		parts, _ := components(whole, make([]uint8, len(whole.T)/3))
		var kp kept
		kp.whole = true
		for _, part := range parts {
			cur, cuts := part, make([]uint8, len(part.T)/3)
			for _, pl := range planes {
				before := cur
				if cur, cuts, err = clipPlane(cur, cuts, pl); err != nil {
					if errors.Is(err, errTouches) {
						return nil, &FieldError{"region", "The region's edge passes through a point where the piece's section meets itself: move the region by a hundredth of a millimeter."}
					}
					return nil, err
				}
				if cur != before {
					kp.whole = false
				}
				if cur == nil {
					break
				}
			}
			if cur == nil {
				continue
			}
			bodies, fl := components(cur, cuts)
			kp.local = append(kp.local, bodies...)
			for _, b := range bodies {
				if local != nil {
					b = local.out(b, back)
				}
				kp.parts = append(kp.parts, b)
			}
			kp.cuts = append(kp.cuts, fl...)
		}
		if len(kp.parts) == 0 {
			d.Outside = append(d.Outside, src.Name)
			continue
		}
		wholeAll = wholeAll && kp.whole
		klo, khi := extent(kp.parts...)
		pc := DetailPiece{Name: src.Name, Source: k, Whole: src.Print, Min: [3]float64(klo), Max: [3]float64(khi),
			Parts: len(kp.parts)}
		for i, p := range kp.parts {
			for t, c := range kp.cuts[i] {
				if c&flagCut != 0 {
					pc.CutArea += triangleArea(p, t)
				}
			}
		}
		// Lowered onto the bed when the kept material no longer reaches it.
		if klo[2] > lo[2] {
			pc.Lowered = klo[2] - lo[2]
			if L := prof.LayerHeight; L > 0 {
				off := math.Mod(pc.Lowered, L)
				if off < 1e-9 || L-off < 1e-9 {
					off = 0
				}
				pc.LayerOffset = off
			}
		}
		pc.Print = [3]float64{src.Print[0], src.Print[1], src.Print[2] - pc.Lowered}
		// Bodies: parts whose boxes overlap print as one.
		boxes := make([][2]vec3, len(kp.parts))
		// Each part's extent across the region's width and depth, and
		// whether it has a cut face.
		spans := make([][2][2]float64, len(kp.parts))
		cutAt := make([]bool, len(kp.parts))
		for i, p := range kp.parts {
			boxes[i][0], boxes[i][1] = extent(p)
			lp := kp.local[i]
			r := shape(lp)
			pc.Volume += r.Volume
			// The part's own validity: its shape whole, and the
			// triangles the cut made crossing nothing. Every other
			// triangle is the whole piece's, unchanged and away from
			// the planes.
			made := &Mesh{V: lp.V}
			for t, f := range kp.cuts[i] {
				if f != 0 {
					made.T = append(made.T, lp.T[3*t:3*t+3]...)
				}
			}
			r.SelfIntersections, r.Touching, r.PairTests, r.Unresolved = intersections(made, lim)
			valid = valid && r.Valid()
			unresolved = unresolved || r.Unresolved
			pc.Triangles += len(p.T) / 3
			spans[i] = [2][2]float64{{math.Inf(1), math.Inf(-1)}, {math.Inf(1), math.Inf(-1)}}
			for j := 0; j < len(p.V); j += 3 {
				v := vec3{p.V[j], p.V[j+1], p.V[j+2]}
				for k, axis := range []vec3{ex, ey} {
					x := v.dot(axis)
					spans[i][k] = [2]float64{math.Min(spans[i][k][0], x), math.Max(spans[i][k][1], x)}
				}
			}
			cutAt[i] = slices.ContainsFunc(kp.cuts[i], func(f uint8) bool { return f&flagCut != 0 })
		}
		group := make([]int, len(boxes))
		for i := range group {
			group[i] = i
		}
		var find func(int) int
		find = func(i int) int {
			for group[i] != i {
				i = group[i]
			}
			return i
		}
		const touch = 1e-6
		for i := range boxes {
			for j := i + 1; j < len(boxes); j++ {
				overlap := true
				for c := range 3 {
					if boxes[i][0][c] > boxes[j][1][c]+touch || boxes[j][0][c] > boxes[i][1][c]+touch {
						overlap = false
					}
				}
				if overlap {
					group[find(j)] = find(i)
				}
			}
		}
		low := map[int]float64{}
		for i := range boxes {
			r := find(i)
			if v, ok := low[r]; !ok || boxes[i][0][2] < v {
				low[r] = boxes[i][0][2]
			}
		}
		pc.Bodies = len(low)
		for _, z := range low {
			if z > klo[2]+touch {
				pc.Floating++
			}
		}
		// A sliver: a body with a cut face thinner than a wall across the
		// region's width or depth, or its height when the region bounds
		// it. A body thin by design and uncut is the whole piece's.
		type body struct {
			span [3][2]float64
			cut  bool
		}
		bs := map[int]*body{}
		for i := range boxes {
			r := find(i)
			b := bs[r]
			if b == nil {
				b = &body{span: [3][2]float64{{math.Inf(1), math.Inf(-1)}, {math.Inf(1), math.Inf(-1)}, {math.Inf(1), math.Inf(-1)}}}
				bs[r] = b
			}
			for k := range 2 {
				b.span[k] = [2]float64{math.Min(b.span[k][0], spans[i][k][0]), math.Max(b.span[k][1], spans[i][k][1])}
			}
			b.span[2] = [2]float64{math.Min(b.span[2][0], boxes[i][0][2]), math.Max(b.span[2][1], boxes[i][1][2])}
			b.cut = b.cut || cutAt[i]
		}
		for _, b := range bs {
			if !b.cut {
				continue
			}
			thin := math.Min(b.span[0][1]-b.span[0][0], b.span[1][1]-b.span[1][0])
			if q.Region.Bottom != nil || q.Region.Top != nil {
				thin = math.Min(thin, b.span[2][1]-b.span[2][0])
			}
			thinnest = math.Min(thinnest, thin)
		}
		at := len(d.Pieces)
		for i, p := range kp.parts {
			d.Mesh.append(p)
			for _, c := range kp.cuts[i] {
				d.Parts = append(d.Parts, int32(at))
				d.Cuts = append(d.Cuts, c&flagCut != 0)
				if c&flagCut != 0 {
					d.Stats.Cut++
				} else {
					d.Stats.Retained++
				}
			}
		}
		d.Pieces = append(d.Pieces, pc)
		o := Object3MF{Name: src.Name, Parts: kp.parts}
		for i := range kp.parts {
			o.PartNames = append(o.PartNames, "part "+strconv.Itoa(i+1))
		}
		objects = append(objects, o)
	}
	if len(d.Pieces) == 0 {
		return nil, &FieldError{"region", "The region holds none of the piece: move it over the material to keep."}
	}
	if len(d.Mesh.T)/3 > lim.Triangles {
		return nil, fmt.Errorf("the detail would pass its ceiling of %s triangles: %w", grouped(float64(lim.Triangles)), ErrLimit)
	}

	// On the bed: the pieces in a row 5 mm apart, centered, each at its
	// own height.
	const spacing = 5.
	width, depth := -spacing, 0.
	for _, p := range d.Pieces {
		width += p.Max[0] - p.Min[0] + spacing
		depth = math.Max(depth, p.Max[1]-p.Min[1])
	}
	env := prof.Envelope
	x := env[0]/2 - width/2
	tall := 0.
	for k := range d.Pieces {
		p := &d.Pieces[k]
		p.Print[0] = x - p.Min[0]
		p.Print[1] = env[1]/2 - (p.Min[1]+p.Max[1])/2
		x += p.Max[0] - p.Min[0] + spacing
		objects[k].Translate = p.Print
		tall = math.Max(tall, p.Max[2]-p.Min[2])
	}

	// The checks.
	add := func(c CheckItem) { d.Checks = append(d.Checks, c) }
	solid := CheckItem{ID: "detail-solid", Label: "Closed solid", Required: true, Evidence: Measured, Status: StatusPass,
		Value: float64(len(d.Mesh.T) / 3), Detail: "Every part is closed, outward and whole, its cut faces included, and nothing the cut made crosses another triangle"}
	if unresolved {
		solid.Status, solid.Detail = StatusUnresolved, "A ceiling stopped the check before it finished"
	} else if !valid {
		solid.Status, solid.Detail, solid.Hint = StatusFail, "A part is not a closed solid after cutting", "Move the region slightly."
	}
	add(solid)
	fits := width <= env[0] && depth <= env[1] && tall <= env[2]
	add(CheckItem{ID: "detail-envelope", Label: "Build volume", Required: true, Evidence: Measured, Status: pass(fits),
		Value: math.Max(width, depth), Limit: math.Min(env[0], env[1]),
		Detail: fmt.Sprintf("%s × %s × %s mm on the bed", mm(width), mm(depth), mm(tall)),
		Hint:   hintIf(!fits, "Make the region smaller, or choose fewer pieces.")})
	bed := CheckItem{ID: "detail-bed", Label: "On the bed", Evidence: Exact, Status: StatusPass,
		Detail: "Each piece rests on the bed at the height it printed at in the whole piece"}
	for _, p := range d.Pieces {
		if p.Lowered == 0 {
			continue
		}
		bed.Status, bed.Value = StatusWarn, math.Max(bed.Value, p.Lowered)
		lines := "its layer lines fall where the whole piece's do"
		if p.LayerOffset > 0 {
			lines = fmt.Sprintf("its layer lines fall %s mm off the whole piece's", mm(p.LayerOffset))
		}
		bed.Detail = fmt.Sprintf("%s sat %s mm above the bed in the whole piece: it is lowered onto it, so its lowest cut prints first, and %s", p.Name, mm(p.Lowered), lines)
		bed.Hint = "What sat on material below the region now sits on the bed."
	}
	add(bed)
	bodies, floating := 0, 0
	for _, p := range d.Pieces {
		bodies = max(bodies, p.Bodies)
		floating += p.Floating
	}
	add(CheckItem{ID: "detail-bodies", Label: "Bodies", Evidence: Conservative, Status: map[bool]Status{true: StatusPass, false: StatusWarn}[bodies == 1],
		Value: float64(bodies), Detail: map[bool]string{true: "Each piece is one body", false: fmt.Sprintf("A piece falls apart into %d bodies the region cuts from each other", bodies)}[bodies == 1]})
	if floating > 0 {
		add(CheckItem{ID: "detail-floating", Label: "Floating bodies", Evidence: Conservative, Status: StatusWarn, Value: float64(floating),
			Detail: fmt.Sprintf("%d %s above the bed, held in the whole piece by material outside the region", floating, map[bool]string{true: "body floats", false: "bodies float"}[floating == 1]),
			Hint:   "Lower the region's top, or narrow it, to leave them out."})
	}
	if need := WallNeed(prof); thinnest < need {
		add(CheckItem{ID: "detail-sliver", Label: "Slivers", Evidence: Measured, Status: StatusWarn, Value: thinnest, Limit: need,
			Detail: fmt.Sprintf("A body is %s mm thin, under a %s mm wall: the region grazes it", mm(thinnest), mm(need)),
			Hint:   "Move the region's edge off the piece, or over more of it."})
	}
	if wholeAll {
		add(CheckItem{ID: "detail-whole", Label: "Whole piece", Evidence: Exact, Status: StatusWarn,
			Detail: "The region holds every piece it was given whole: the detail is the whole piece"})
	}
	d.Validated = true
	for _, c := range d.Checks {
		if c.Required && c.Status != StatusPass {
			d.Validated = false
		}
	}

	// The file.
	type placed struct {
		Name    string     `json:"name"`
		Source  int        `json:"source"`
		Print   [3]float64 `json:"print"`
		Whole   [3]float64 `json:"whole"`
		Lowered float64    `json:"lowered"`
	}
	ps := make([]placed, len(d.Pieces))
	for k, p := range d.Pieces {
		ps[k] = placed{p.Name, p.Source, p.Print, p.Whole, p.Lowered}
	}
	rec := map[string]any{
		"kind":   "detail",
		"source": q.Source.Title,
		"frame":  "each object's mesh is in the whole piece's model frame, in millimeters: subtracting its build item's translation returns it to its place in the whole piece's model, and adding the whole piece's translation (whole) places it as the whole piece's file did; lowered is how far it was lowered onto the bed",
		"region": q.Region,
		"pieces": ps,
	}
	if len(q.Features) > 0 {
		rec["features"] = q.Features
	}
	record, err := json.Marshal(rec)
	if err != nil {
		return nil, err
	}
	title := q.Source.Title + ", detail"
	var pkg bytes.Buffer
	if err := Write3MFObjects(&pkg, objects, PackageInfo{Title: title, Settings: q.Source.Settings, Detail: record}, nil, lim); err != nil {
		return nil, err
	}
	d.Package = pkg.Bytes()
	d.Stats.PackageBytes = len(d.Package)
	d.Stats.Milliseconds = float64(time.Since(started).Microseconds()) / 1000
	return d, nil
}
