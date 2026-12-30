package physical

// The two planes of a complex loom as a pair of panels (#784): a family of source lines
// on one, their images under the loom's map on the other, both raised, matching lines at
// matching heights.
//
// Height is identity. With n lines in the loom's own order,
//
//	line:      s = i/(n − 1)
//	parameter: s = (t − t₀)/(t₁ − t₀), for the one line selected
//
// and a top stands at floor + low + (high − low)·s on either panel. Neither reads the
// image: a line whose image is hidden, broken or gone leaves its level empty and moves
// no other.
//
// A request holds the whole loom, the line and parameter followed and both frames, and
// makes one panel of it. The lines are the loom's own refinement (engine.TraceLoom),
// held to the plaque's tolerance on both planes at once, so the two panels break at the
// same parameters and neither maps anything itself.
//
// Lines that share an image, or one that runs over itself, are drawn once, at the
// highest, as a field's streamlines are (streamline.go).
// Docs: docs/mathematics.md, A loom's two planes in relief.

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
	"sort"
	"strings"

	"tangentgarden/engine"
)

const (
	// PaneSource and PaneImage are the loom's planes.
	PaneSource = "source"
	PaneImage  = "image"
	// LoomByLine stands each line at a height of its own, and LoomByParameter lets the
	// selected one climb along itself.
	LoomByLine      = "line"
	LoomByParameter = "parameter"
	// ScaleOwn lets each plane fill its panel, and ScaleShared gives both the wider's
	// millimeters to a unit.
	ScaleOwn    = "own"
	ScaleShared = "shared"
	// LoomValues is how many numbers a track holds for each place.
	LoomValues = 5
	// loomSteps is how many even steps of the parameter a track follows each line by,
	// and loomAlone those of one line alone.
	loomSteps, loomAlone = 240, 960
	// loomSamples is the least each line is sampled by before it is refined.
	loomSamples = 128
	// loomAlike is how near two lines, or two passes of one, lie to be one on the
	// panel, in millimeters.
	loomAlike = 0.1
)

// Panel asks for one plane of a loom.
//
//   - Pane is the plane, and First the one whose panel hangs first.
//   - Reading is what height tells, LoomByLine or LoomByParameter.
//   - Order, "" or OrderUp, stands the first line, or the parameter's start, low.
//   - Scale is ScaleOwn or ScaleShared.
//   - Source and Image are the disk each panel holds, in that plane's units; absent, all
//     its lines but for their far tails.
type Panel struct {
	Pane    string      `json:"pane"`
	First   string      `json:"first"`
	Reading string      `json:"reading"`
	Order   string      `json:"order,omitempty"`
	Scale   string      `json:"scale"`
	Source  *PlanarDisk `json:"source,omitempty"`
	Image   *PlanarDisk `json:"image,omitempty"`
}

// LoomReport is what a panel holds. Frames and Scales are the source's and the image's,
// Automatic whether each frame was chosen here.
//
// Track follows each line in turn by Steps even steps of its parameter, LoomValues
// numbers a place: x and y in millimeters, the line's own top, that of the highest line
// over it and the solid's; not numbers where it has none, the last two outside the
// panel as well. It travels with the mesh.
type LoomReport struct {
	Pane      string        `json:"pane"`
	First     string        `json:"first"`
	Reading   string        `json:"reading"`
	Order     string        `json:"order"`
	Selected  int           `json:"selected"`
	Parameter float64       `json:"parameter"`
	Frames    [2]PlanarDisk `json:"frames"`
	Automatic [2]bool       `json:"automatic"`
	Scales    [2]float64    `json:"scales"`
	Members   []LoomLine    `json:"members"`
	Steps     int           `json:"steps"`
	Track     []float64     `json:"-"`
	peak      float64
}

// LoomLine is one line of the loom.
//
//   - ID is its place in the loom's order, and From and To its parameter's ends.
//   - Top is its height; along a climb by parameter, that of its last place.
//   - None says that it draws nothing on either plane.
//   - Breaks are where the loom has no pair of points, by the parameter.
//   - Length is how far it runs on this plane, in millimeters, and Outside the share of
//     that past the panel's frame.
//   - Shown is the share of what is inside that no higher line, or later pass, covers.
//   - Same are the lines with the same drawing here, and Passes how many times this one
//     runs over itself.
type LoomLine struct {
	ID      int         `json:"id"`
	Name    string      `json:"name"`
	From    float64     `json:"from"`
	To      float64     `json:"to"`
	Top     float64     `json:"top"`
	None    bool        `json:"none,omitempty"`
	Breaks  []LoomBreak `json:"breaks,omitempty"`
	Length  float64     `json:"length"`
	Outside float64     `json:"outside"`
	Shown   float64     `json:"shown"`
	Same    []int       `json:"same,omitempty"`
	Passes  int         `json:"passes"`
	// Opened counts the breaks widened on this panel, which its line would close.
	Opened int `json:"opened,omitempty"`
}

// LoomBreak is an engine.LoomInterval.
type LoomBreak struct {
	From   float64 `json:"from"`
	To     float64 `json:"to"`
	Reason string  `json:"reason"`
}

func (p *Panel) validate(q *PlanarSolidRequest) error {
	bad := func(field, msg string) error { return &FieldError{field, msg} }
	switch {
	case q.Source.Kind != PlanarLoom:
		return bad("panel", "Only a complex loom has two planes to hang.")
	case p.Pane != PaneSource && p.Pane != PaneImage:
		return bad("panel.pane", "Choose the source plane or the image plane.")
	case p.First != PaneSource && p.First != PaneImage:
		return bad("panel.first", "Choose which panel hangs first.")
	case p.Reading != LoomByLine && p.Reading != LoomByParameter:
		return bad("panel.reading", "Choose whether height tells which line it is, or where along one.")
	case p.Order != "" && p.Order != OrderUp && p.Order != OrderDown:
		return bad("panel.order", "Choose which end stands low.")
	case p.Scale != ScaleOwn && p.Scale != ScaleShared:
		return bad("panel.scale", "Choose a scale for each panel, or one for both.")
	case q.Disk != nil:
		return bad("disk", "Each panel of a loom has its own frame.")
	}
	for _, f := range []struct {
		name string
		disk *PlanarDisk
	}{{PaneSource, p.Source}, {PaneImage, p.Image}} {
		if f.disk == nil {
			continue
		}
		if !(math.Abs(f.disk.X) <= 1e8) {
			return bad("panel."+f.name+".x", "The frame's center must be within ±100,000,000.")
		}
		if !(math.Abs(f.disk.Y) <= 1e8) {
			return bad("panel."+f.name+".y", "The frame's center must be within ±100,000,000.")
		}
		if !(f.disk.Radius > 0) || f.disk.Radius > 1e8 {
			return bad("panel."+f.name+".radius", "The frame's radius must be above 0 and at most 100,000,000.")
		}
	}
	return nil
}

// hanging is a request's panel, drawn and placed.
type hanging struct {
	*flowed
	panel  *Panel
	follow *engine.LoomFollower
	ids    []int
	report *LoomReport
	rise   float64
}

// newHanging draws a loom's lines as one of its panels has them. rho is the radius lines
// are clipped at, and margin what a frame chosen here keeps them clear of it.
func newHanging(q *PlanarSolidRequest, rho, margin float64) (*hanging, error) {
	bad := func(field, format string, args ...any) error {
		return &FieldError{field, fmt.Sprintf(format, args...)}
	}
	loom := *q.Source.Loom
	named := func(err error) error {
		var fe *engine.FieldError
		if errors.As(err, &fe) {
			return &FieldError{"source.loom." + fe.Field, "The loom: " + fe.Message}
		}
		return &FieldError{"source.loom", "The loom: " + err.Error()}
	}
	drawn, err := engine.ComputeLoom(loom)
	if err != nil {
		return nil, named(err)
	}
	h := &hanging{panel: q.Panel, rise: q.Climb.High - q.Design.Relief}
	if h.follow, err = engine.FollowLoom(loom); err != nil {
		return nil, named(err)
	}
	n := h.follow.Len()
	if h.ids = []int{loom.Selected}; h.panel.Reading == LoomByLine {
		if n < 2 {
			return nil, bad("panel.reading", "The loom has one line: let it climb by its own parameter.")
		}
		if q.Climb.Levels != n {
			return nil, bad("climb.levels", "Each of the loom's %d lines has a landing of its own.", n)
		}
		lv := newClimbLevels(equalLevels(n), q.Design.Levels().Rest, q.Design.Relief, q.Climb.High, q.Profile)
		for k := 1; k < n; k++ {
			if lv.layer[k] == lv.layer[k-1] {
				return nil, bad("climb.high", "%d lines need a layer each between the low and high rises. Raise the high rise, or draw fewer lines.", n)
			}
		}
		h.ids = h.ids[:0]
		for i := range n {
			h.ids = append(h.ids, i)
		}
	}
	r := &LoomReport{Pane: h.panel.Pane, First: h.panel.First, Reading: h.panel.Reading, Order: OrderUp, Selected: loom.Selected, Parameter: loom.Parameter}
	if h.report = r; h.panel.Order == OrderDown {
		r.Order = OrderDown
	}
	if err := h.frame(drawn, rho, margin); err != nil {
		return nil, err
	}
	pane := 0
	if h.panel.Pane == PaneImage {
		pane = 1
	}
	at := r.Frames[pane]
	h.flowed = &flowed{report: &FlowReport{}, reading: FlowTime, center: complex(at.X, at.Y), scale: r.Scales[pane]}

	if loom.Samples < loomSamples {
		loom.Samples = loomSamples
	}
	// Reserve some of the tolerance for thinning the lines.
	plane := func(i int) engine.LoomPlane {
		f := r.Frames[i]
		return engine.LoomPlane{Tolerance: q.Tolerance / 4 / r.Scales[i], Center: engine.Vec{X: f.X, Y: f.Y}, Radius: f.Radius * (1 + 2*q.Design.Line/rho)}
	}
	how := engine.LoomTracing{Source: plane(0), Image: plane(1)}
	if h.panel.Reading == LoomByParameter {
		how.Steady = q.Tolerance / 4 / h.rise
	}
	traced, err := engine.TraceLoom(loom, how)
	if err != nil {
		return nil, named(err)
	}
	left := maxFlowReadings
	drew := false
	for _, id := range h.ids {
		m := traced.Members[id]
		line := LoomLine{ID: id, Name: m.Name, From: m.Min, To: m.Max, Passes: 1}
		for _, b := range m.Intervals {
			line.Breaks = append(line.Breaks, LoomBreak(b))
		}
		on := m.Source
		if pane == 1 {
			on = m.Image
		}
		a := flowedLine{FlowLine: &engine.FlowLine{}, bulge: q.Tolerance / 4}
		a.unseen = slices.ContainsFunc(m.Intervals, func(b engine.LoomInterval) bool { return b.Reason == "unresolved" || b.Reason == "exhausted" })
		if !h.read(&a, m, on, rho+2*q.Design.Line, &left) {
			return nil, bad("climb", "The lines run too far to follow, over themselves or past one another. Choose a smaller part of the plane, or fewer lines.")
		}
		off := m.Image
		if pane == 1 {
			off = m.Source
		}
		line.Opened = h.open(&a, on, off, h.closed(id), r.Scales[1-pane], openingWidth(q))
		if line.None = len(a.runs) == 0; !line.None {
			drew = true
		} else {
			a.None = "undefined"
		}
		h.lines, r.Members = append(h.lines, a), append(r.Members, line)
	}
	if !drew {
		return nil, bad("source.loom", "The map draws nothing of these lines.")
	}
	if !h.measure(rho) {
		return nil, bad("panel."+h.panel.Pane, "No line of the %s plane lies in this frame.", h.panel.Pane)
	}
	h.settle(q)
	return h, nil
}

// openingWidth is how far apart a break's ends stand at least, so that two lines which break
// where they cross leave their four ends a gap that prints.
func openingWidth(q *PlanarSolidRequest) float64 {
	return math.Sqrt2 * (q.Design.Line + GapNeed(q.Profile) + 2*q.Grid)
}

// closed is whether a line's source ends where it starts.
func (h *hanging) closed(id int) bool {
	_, lo, hi := h.follow.Member(id)
	a, b := h.follow.At(id, lo).Source, h.follow.At(id, hi).Source
	return a != nil && b != nil && b.Sub(*a).Norm() <= 1e-9*(1+a.Norm())
}

// open widens the breaks of a line whose ends stand closer than wide on this panel though
// they part on the other, as about a pole. The line's own width would close them. One
// whose ends meet on both, as at a cusp of a derived path, stays as it is, and so does a
// line of which nothing would be left. It counts the breaks it widens.
func (h *hanging) open(a *flowedLine, on, off []*engine.Vec, closed bool, other, wide float64) (opened int) {
	// Where each run starts and ends among the samples.
	var spans [][2]int
	for k, from := 0, -1; k <= len(on); k++ {
		if k < len(on) && on[k] != nil && off[k] != nil {
			if from < 0 {
				from = k
			}
		} else if from >= 0 {
			if k-from > 1 {
				spans = append(spans, [2]int{from, k - 1})
			}
			from = -1
		}
	}
	if len(spans) != len(a.runs) || len(spans) == 0 {
		return 0
	}
	cuts := make([][2]float64, len(spans))
	// Only a closed line can break where it starts and ends.
	last := len(spans) - 1
	if !closed || spans[0][0] == 0 && spans[last][1] == len(on)-1 {
		last--
	}
	for i := 0; i <= last; i++ {
		j := (i + 1) % len(spans)
		p, n := spans[i][1], spans[j][0]
		if math.Hypot(off[p].X-off[n].X, off[p].Y-off[n].Y)*other < wide {
			continue
		}
		back, ahead := a.runs[i].all, a.runs[j].all
		if cmplx.Abs(back[len(back)-1].x-ahead[0].x) >= wide {
			continue
		}
		cut := 0.0
		for reach := max(runLength(back), runLength(ahead)); cut < reach; cut += turnStep / 4 {
			if cmplx.Abs(readingAt(back, runLength(back)-cut).x-readingAt(ahead, cut).x) >= wide {
				break
			}
		}
		cuts[i][1], cuts[j][0] = cut, cut
		opened++
	}
	if opened == 0 {
		return 0
	}
	var runs []flowRunOn
	for i, r := range a.runs {
		from, to := cuts[i][0], runLength(r.all)-cuts[i][1]
		if to-from < turnStep {
			continue
		}
		kept := []flowReading{readingAt(r.all, from)}
		for _, p := range r.all {
			if u := p.run - r.all[0].run; u > from && u < to {
				kept = append(kept, p)
			}
		}
		r.all = append(kept, readingAt(r.all, to))
		runs = append(runs, r)
	}
	if len(runs) == 0 {
		return 0
	}
	a.runs = runs
	return opened
}

func runLength(all []flowReading) float64 { return all[len(all)-1].run - all[0].run }

// readingAt is the reading a length u from a run's start.
func readingAt(all []flowReading, u float64) flowReading {
	u += all[0].run
	k := min(max(sort.Search(len(all), func(k int) bool { return all[k].run >= u }), 1), len(all)-1)
	a, b := all[k-1], all[k]
	if b.run == a.run {
		return b
	}
	w := min(max((u-a.run)/(b.run-a.run), 0), 1)
	return flowReading{t: a.t + w*(b.t-a.t), s: a.s + w*(b.s-a.s), run: a.run + w*(b.run-a.run), x: a.x + complex(w, 0)*(b.x-a.x), v: b.v}
}

// frame settles both panels' disks and scales, whichever is built. Lines whose image runs
// off through a pole or past the map's window have no size of their own there, and leave
// the image's frame to the others.
func (h *hanging) frame(drawn engine.LoomResult, rho, margin float64) error {
	r := h.report
	for i, asked := range []*PlanarDisk{h.panel.Source, h.panel.Image} {
		if asked != nil {
			r.Frames[i] = *asked
			continue
		}
		var of [][]complex128
		runsOff := func(id int) bool {
			return i == 1 && slices.ContainsFunc(drawn.Members[id].Intervals, func(b engine.LoomInterval) bool { return b.Reason == "excluded" || b.Reason == "clipped" })
		}
		whole := slices.ContainsFunc(h.ids, func(id int) bool { return !runsOff(id) })
		for _, id := range h.ids {
			m := drawn.Members[id]
			if whole && runsOff(id) {
				continue
			}
			on := m.Source
			if i == 1 {
				on = m.Image
			}
			var pts []complex128
			for k, p := range on {
				// What the loom draws nothing of has no part in the frame.
				if p != nil && m.Image[k] != nil {
					pts = append(pts, complex(p.X, p.Y))
				}
			}
			of = append(of, pts)
		}
		d, ok := autoDisk(of)
		if !ok {
			return &FieldError{"source.loom", "The map draws nothing of these lines."}
		}
		d.Radius = rho / ((rho - margin) / d.Radius)
		r.Frames[i], r.Automatic[i] = d, true
	}
	if h.panel.Scale == ScaleShared {
		wide := math.Max(r.Frames[0].Radius, r.Frames[1].Radius)
		r.Frames[0].Radius, r.Frames[1].Radius = wide, wide
	}
	for i := range r.Frames {
		r.Scales[i] = rho / r.Frames[i].Radius
	}
	return nil
}

// up is how far up member id stands at parameter t, of n lines.
func (h *hanging) up(id int, t float64) float64 {
	s := 0.0
	if h.panel.Reading == LoomByLine {
		s = float64(id) / float64(h.follow.Len()-1)
	} else if _, lo, hi := h.follow.Member(id); t == hi {
		s = 1
	} else {
		s = (t - lo) / (hi - lo)
	}
	if h.panel.Order == OrderDown {
		return 1 - s
	}
	return s
}

// read takes a member's drawing as readings no farther apart than a stretch may be,
// inside reach of the center. It says whether there was room for them.
func (h *hanging) read(a *flowedLine, m engine.LoomMember, on []*engine.Vec, reach float64, left *int) bool {
	var all []flowReading
	run := 0.0
	flush := func() {
		if len(all) > 1 {
			a.runs = append(a.runs, flowRunOn{all: all, first: true, last: true})
		}
		all = nil
	}
	put := func(x complex128, t float64, v complex128) bool {
		if n := len(all); n > 0 {
			run += cmplx.Abs(x - all[n-1].x)
		}
		s := h.up(m.ID, t)
		all = append(all, flowReading{t: s, s: s, run: run, x: x, v: v})
		*left--
		return *left >= 0
	}
	for k, p := range on {
		if p == nil || m.Image[k] == nil {
			flush()
			continue
		}
		x, t := h.mm(*p), m.At[k]
		if len(all) > 0 {
			was, before := all[len(all)-1].x, m.At[k-1]
			steps := 1.0
			if long := cmplx.Abs(x - was); long > turnStep && segmentDistance(0, was, x) < reach {
				steps = math.Ceil(long / turnStep)
			}
			for j := 1.0; j <= steps; j++ {
				u := j / steps
				if !put(was+complex(u, 0)*(x-was), before+u*(t-before), x-was) {
					return false
				}
			}
			if len(all) == 2 {
				all[0].v = all[1].v
			}
			continue
		}
		if !put(x, t, 0) {
			return false
		}
	}
	flush()
	return true
}

// measure finds how long each line is, how much of it the panel cuts, and which run over
// one another or themselves. It says whether any lies inside.
func (h *hanging) measure(rho float64) (inside bool) {
	type stretch struct {
		line int
		run  float64
		a, b complex128
	}
	in := func(x complex128) [2]int {
		return [2]int{int(math.Floor(real(x) / turnStep)), int(math.Floor(imag(x) / turnStep))}
	}
	near := map[[2]int][]stretch{}
	for i := range h.lines {
		l := &h.report.Members[i]
		out := 0.0
		for _, r := range h.lines[i].runs {
			for k := 1; k < len(r.all); k++ {
				p, n := r.all[k-1], r.all[k]
				long := cmplx.Abs(n.x - p.x)
				h.lines[i].length += long
				if mid := (p.x + n.x) / 2; cmplx.Abs(mid) > rho {
					out += long
				} else {
					near[in(mid)] = append(near[in(mid)], stretch{i, n.run, p.x, n.x})
				}
			}
		}
		if l.Length = h.lines[i].length; l.Length > 0 {
			l.Outside = out / l.Length
		}
		inside = inside || out < l.Length
	}
	const samples = 60
	for i := range h.lines {
		var at []flowReading
		for _, r := range h.lines[i].runs {
			for _, p := range r.all {
				if cmplx.Abs(p.x) <= rho {
					at = append(at, p)
				}
			}
		}
		if len(at) == 0 {
			continue
		}
		var same map[int]bool
		var passes []int
		for k := range min(samples, len(at)) {
			p := at[k*len(at)/min(samples, len(at))]
			with, runs := map[int]bool{}, []float64{}
			c := in(p.x)
			for d := range 9 {
				for _, o := range near[[2]int{c[0] + d%3 - 1, c[1] + d/3 - 1}] {
					if segmentDistance(p.x, o.a, o.b) > loomAlike {
						continue
					}
					if o.line == i {
						runs = append(runs, o.run)
					} else {
						with[o.line] = true
					}
				}
			}
			slices.Sort(runs)
			pass := 1
			for j := 1; j < len(runs); j++ {
				if runs[j]-runs[j-1] > 2*turnStep {
					pass++
				}
			}
			if passes = append(passes, pass); same == nil {
				same = with
				continue
			}
			for o := range same {
				if !with[o] {
					delete(same, o)
				}
			}
		}
		slices.Sort(passes)
		l := &h.report.Members[i]
		l.Passes = passes[len(passes)/2]
		for o := range same {
			l.Same = append(l.Same, h.ids[o])
		}
		slices.Sort(l.Same)
	}
	return inside
}

// paths are the lines as the relief's source paths.
func (h *hanging) paths() []planarPath {
	var out []planarPath
	for i := range h.lines {
		if a := &h.lines[i]; a.None == "" {
			out = append(out, planarPath{id: fmt.Sprintf("l%d", h.ids[i]), label: h.report.Members[i].Name, role: RoleThreads, member: i,
				points: a.points, err: a.bulge / h.scale, unresolved: a.unseen, turns: &a.piece})
		}
	}
	return out
}

// tell adds the panel to the climb's report, from the field its solid was built of and
// the solid itself.
func (h *hanging) tell(r *ClimbReport, f *climbField, m *Mesh) {
	o := h.report
	r.Loom = o
	for i := 2; i < len(m.V); i += 3 {
		o.peak = math.Max(o.peak, m.V[i])
	}
	o.Steps = loomSteps
	if len(h.ids) == 1 {
		o.Steps = loomAlone
	}
	no := math.NaN()
	o.Track = make([]float64, 0, len(h.ids)*(o.Steps+1)*LoomValues)
	for i, id := range h.ids {
		l := &o.Members[i]
		l.Top = f.top(h.up(id, l.To))
		for k := range o.Steps + 1 {
			t := between(l.From, l.To, k, o.Steps)
			at := h.follow.At(id, t)
			p := at.Source
			if o.Pane == PaneImage || at.Image == nil {
				p = at.Image
			}
			if p == nil {
				o.Track = append(o.Track, no, no, no, no, no)
				continue
			}
			x, over, surface := h.mm(*p), no, no
			if cmplx.Abs(x) <= f.clip {
				if l.Opened > 0 && f.bare(x) {
					over, surface = f.floor, f.floor
				} else {
					_, over = f.winner(x)
					surface = f.surface(x)
				}
			}
			o.Track = append(o.Track, real(x), imag(x), f.top(h.up(id, t)), over, surface)
		}
		a := &h.lines[i]
		shown, all := 0, 0
		for _, p := range a.piece.close(f.clip) {
			all++
			if _, over := f.winner(p.x); over <= f.top(p.s)+flowSlack {
				shown++
			}
		}
		if all > 0 {
			l.Shown = float64(shown) / float64(all) * math.Max(0, 1-a.under-a.again)
		}
	}
}

// names lists some of the loom's lines.
func (r *LoomReport) names(ids []int) string {
	var names []string
	for _, l := range r.Members {
		if slices.Contains(ids, l.ID) {
			names = append(names, l.Name)
		}
	}
	if n := len(names); n > 6 {
		names = append(names[:5:5], fmt.Sprintf("%d more", n-5))
	}
	return listed(names)
}

// checks say where the loom breaks, what the panel cuts, and which lines it holds as one.
func (r *LoomReport) checks() []CheckItem {
	var out []CheckItem
	by, gone, opened := map[string]int{}, []int{}, 0
	for _, l := range r.Members {
		opened += l.Opened
		seen := map[string]bool{}
		for _, b := range l.Breaks {
			if !seen[b.Reason] {
				by[b.Reason]++
				seen[b.Reason] = true
			}
		}
		if l.None {
			gone = append(gone, l.ID)
		}
	}
	var says []string
	for _, k := range []struct{ reason, one, many string }{
		{"excluded", "1 line crosses the disk excluded about the pole", "%d lines cross the disk excluded about the pole"},
		{"clipped", "1 leaves the map's window", "%d leave the map's window"},
		{"singular", "1 has no regular point in places", "%d have no regular point in places"},
		{"invalid", "1 has no value in places", "%d have no value in places"},
		{"unresolved", "1 is not settled in places", "%d are not settled in places"},
		{"exhausted", "1 ran out of the loom's work limit", "%d ran out of the loom's work limit"},
	} {
		switch n := by[k.reason]; {
		case n == 1:
			says = append(says, k.one)
		case n > 1:
			says = append(says, fmt.Sprintf(k.many, n))
		}
	}
	breaks := CheckItem{ID: "loom-breaks", Label: "Where the loom breaks", Evidence: Sampled, Status: StatusPass, Value: float64(len(says)), Detail: "every line runs whole on both panels"}
	if len(says) > 0 {
		breaks.Status = StatusWarn
		breaks.Detail = strings.Join(says, "; ") + "; both panels are left open there"
		if opened > 0 {
			breaks.Detail += fmt.Sprintf(", and %s widened on this one, which the line's width would close", map[bool]string{true: "1 break is", false: fmt.Sprintf("%d breaks are", opened)}[opened == 1])
		}
	}
	out = append(out, breaks)
	if len(gone) > 0 {
		out = append(out, CheckItem{ID: "loom-gone", Label: "Lines without an image", Evidence: Sampled, Status: StatusWarn, Value: float64(len(gone)),
			Detail: r.names(gone) + map[bool]string{true: " draws nothing on either panel, and its level stays empty", false: " draw nothing on either panel, and their levels stay empty"}[len(gone) == 1]})
	}
	var groups []string
	count := 0
	for _, l := range r.Members {
		if len(l.Same) > 0 && l.ID < l.Same[0] {
			count++
			if len(groups) < 3 {
				groups = append(groups, r.names(append([]int{l.ID}, l.Same...)))
			}
		}
	}
	if count > 0 {
		c := CheckItem{ID: "loom-shared", Label: "Lines drawn alike", Evidence: Sampled, Status: StatusWarn, Value: float64(count), Detail: strings.Join(groups, "; ")}
		if count > len(groups) {
			c.Detail += fmt.Sprintf("; and %d more sets", count-len(groups))
		}
		c.Detail += ": the highest of each set shows, and the levels of the rest stay empty"
		out = append(out, c)
	}
	return out
}

// record is what the package says of the loom.
func (h *hanging) record() map[string]any { return map[string]any{"loom": h.report} }

// title names the panel's place in the pair.
func (p *Panel) title() string {
	place := 1
	if p.Pane != p.First {
		place = 2
	}
	return fmt.Sprintf("%d of 2, the %s plane", place, p.Pane)
}

// disk is the frame asked for this panel.
func (p *Panel) disk() *PlanarDisk {
	if p.Pane == PaneImage {
		return p.Image
	}
	return p.Source
}
