package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"tangentgarden/engine3"
	"tangentgarden/engine4"
)

// member is one centerline in millimeters. A closed member does not repeat
// its first sample; its last segment returns to it.
type member struct {
	id     string
	label  string
	source int
	closed bool
	// exact: the path error is computed, not sampled (a circle).
	exact  bool
	p, tan []vec3
	kappa  []float64 // curvature at each sample, 1/mm
	// A polyline's turning angle at each point, and how many of its
	// corners turn too sharply to sweep (see cornered).
	turn    []float64
	corners int
	// How many corners turn too sharply in themselves; the shortest chord
	// too short for the turns at its ends, and those turns' rings' reach
	// along it, in mm, the reach 0 when there is none.
	sharp                  int
	shortChord, shortReach float64
	s                      []float64 // arc length at each sample
	t                      []float64 // the curve's parameter at each sample, where it has one
	end                    float64   // the parameter's last value, where a closed member returns
	length                 float64
	err                    float64
	holonomy               float64 // the sweep's transported frame's return angle
	base                   bool
}

// worldPath is a member before sampling: an exact circle, an evaluator or
// a polyline.
type worldPath struct {
	id     string
	label  string
	source int
	closed bool
	circle *engine4.ProjectedCircle
	poly   *PathPolyline
	at     func(t float64) (r, v, a engine3.Vec3, ok bool)
	lo, hi float64
	// knots are the intervals an evaluator's sampling starts from; without
	// them, 64 equal ones.
	knots []float64
	// flight is an integrated member's own, for its solver's error.
	flight *engine3.Flight
	// chase is a pursuer's own, shared by every path of it.
	chase *engine3.Chase
	// A framework's member: its plan and index among its members.
	frame *frameworkPlan
	index int
	// A family's member is scaled by the whole family's box, and skipped where
	// it is missing or repeats another.
	box  *familyBox
	skip bool
}

func v3(v engine3.Vec3) vec3   { return vec3{v.X, v.Y, v.Z} }
func v4(v engine4.Vec3) vec3   { return vec3{v[0], v[1], v[2]} }
func (a vec3) add(b vec3) vec3 { return vec3{a[0] + b[0], a[1] + b[1], a[2] + b[2]} }
func (a vec3) mul(s float64) vec3 {
	return vec3{a[0] * s, a[1] * s, a[2] * s}
}
func (a vec3) unit() vec3 { return a.mul(1 / a.norm()) }

// weaveLabel names a weave circle by its ID, counting from 1:
// "weave/latitude/0/fiber/2" is latitude 1's fiber 3.
func weaveLabel(id string) string {
	var lat, j int
	var kind string
	if _, err := fmt.Sscanf(strings.ReplaceAll(id, "/", " "), "weave latitude %d %s %d", &lat, &kind, &j); err == nil {
		switch kind {
		case "fiber":
			return fmt.Sprintf("Latitude %d, fiber %d", lat+1, j+1)
		case "fixed-u":
			return fmt.Sprintf("Latitude %d, meridian %d", lat+1, j+1)
		case "fixed-v":
			return fmt.Sprintf("Latitude %d, parallel %d", lat+1, j+1)
		}
	}
	if _, err := fmt.Sscanf(strings.ReplaceAll(id, "/", " "), "weave latitude %d core", &lat); err == nil {
		return fmt.Sprintf("Latitude %d, its one circle", lat+1)
	}
	return id
}

// The bounds a polyline's fields keep.
const (
	maxPolylineID    = 64
	maxPolylineLabel = 120
	maxPolylineCoord = 1e6
)

// polylinePaths checks a polyline source and returns its members. Points
// count against the sample ceiling before any work; a closed polyline that
// repeats its first point keeps one copy.
func polylinePaths(i int, src PathSource, used *int, lim PathLimits) ([]worldPath, error) {
	prefix := fmt.Sprintf("sources.%d.polylines", i)
	if len(src.Polylines) == 0 {
		return nil, &FieldError{prefix, "A polyline source needs at least one path."}
	}
	seen := map[string]bool{}
	var out []worldPath
	for j, p := range src.Polylines {
		at := fmt.Sprintf("%s.%d", prefix, j)
		if p.ID == "" || len(p.ID) > maxPolylineID || seen[p.ID] {
			return nil, &FieldError{at + ".id", fmt.Sprintf("Each path needs its own ID of at most %d bytes.", maxPolylineID)}
		}
		seen[p.ID] = true
		if len(p.Label) > maxPolylineLabel {
			return nil, &FieldError{at + ".label", fmt.Sprintf("A path's label is at most %d bytes.", maxPolylineLabel)}
		}
		if !within(p.Error, 0, maxPolylineCoord) {
			return nil, &FieldError{at + ".error", "A path's declared error must be finite and not negative."}
		}
		pts := p.Points
		if p.Closed && len(pts) > 1 && pts[0] == pts[len(pts)-1] {
			pts = pts[:len(pts)-1]
		}
		if len(pts) < 2 || (p.Closed && len(pts) < 3) {
			return nil, &FieldError{at + ".points", "An open path needs at least 2 points, a closed one 3."}
		}
		*used += len(pts)
		if *used > lim.Samples {
			return nil, limitError{"centerline samples"}
		}
		for k, v := range pts {
			for _, x := range v {
				if !within(x, -maxPolylineCoord, maxPolylineCoord) {
					return nil, &FieldError{fmt.Sprintf("%s.points.%d", at, k), "Every coordinate must be finite and within ±1,000,000."}
				}
			}
			if k > 0 && v == pts[k-1] || p.Closed && k == len(pts)-1 && v == pts[0] {
				return nil, &FieldError{fmt.Sprintf("%s.points.%d", at, k), "Consecutive points must differ."}
			}
		}
		q := p
		q.Points = pts
		out = append(out, worldPath{id: p.ID, label: p.Label, source: i, closed: p.Closed, poly: &q})
	}
	return out, nil
}

// flightID names a field's trajectory by its seed, numbered from 0.
func flightID(k int) string { return fmt.Sprintf("flight/%d", k+1) }

// worldPaths turns the request's sources into members in world units, in
// source order, without those each source omits, and reports what each
// source offered. used counts polyline points against the sample ceiling.
func worldPaths(q PathSolidRequest, used *int, lim PathLimits) ([]worldPath, []PathSourceReport, error) {
	var out []worldPath
	var reports []PathSourceReport
	for i, src := range q.Sources {
		prefix := fmt.Sprintf("sources.%d", i)
		if src.Provenance != nil {
			var record map[string]json.RawMessage
			if len(src.Provenance) > MaxProvenanceBytes || json.Unmarshal(src.Provenance, &record) != nil || record == nil {
				return nil, nil, &FieldError{prefix + ".provenance", fmt.Sprintf("A source's provenance is a record of at most %s bytes.", grouped(MaxProvenanceBytes))}
			}
		}
		var paths []worldPath
		var slots []FamilySlot
		clipped := []string{}
		switch {
		case src.Kind == "spatial" && src.Spatial != nil:
			w, err := curvePath(*src.Spatial)
			if err != nil {
				var fe *engine3.FieldError
				if errors.As(err, &fe) {
					return nil, nil, &FieldError{prefix + ".spatial." + fe.Field, fe.Message}
				}
				return nil, nil, &FieldError{prefix + ".spatial", err.Error()}
			}
			w.id, w.label, w.source = fmt.Sprintf("sources/%d/base", i), "The curve", i
			paths = []worldPath{w}
		case src.Kind == "family" && src.Family != nil:
			var err error
			if paths, slots, err = familyPaths(i, src, lim); err != nil {
				return nil, []PathSourceReport{{Kind: src.Kind, Members: []string{}, Labels: []string{}, Omitted: []string{}, Clipped: clipped, Family: slots}}, err
			}
		case src.Kind == "flight" && src.Flight != nil:
			flights, err := src.Flight.Flights(func(k int) bool { return !slices.Contains(src.Omit, flightID(k)) })
			if err != nil {
				return nil, nil, replayError(i, "flight", err)
			}
			// The seeds left out are offered all the same.
			for k := range src.Flight.Field.Seeds {
				w := worldPath{id: flightID(k), label: fmt.Sprintf("Seed %d", k+1), source: i}
				for _, f := range flights {
					if f.Seed == k {
						w.at, w.lo, w.hi, w.knots, w.flight = f.At, f.Lo, f.Hi, f.Knots, &f
					}
				}
				paths = append(paths, w)
			}
		case src.Kind == "chase" && src.Chase != nil:
			var err error
			if paths, err = chasePaths(i, src); err != nil {
				return nil, nil, err
			}
		case src.Kind == "weave" && src.Weave != nil:
			circles, cut, err := engine4.WeaveCircles(*src.Weave)
			if err != nil {
				var fe *engine4.FieldError
				if errors.As(err, &fe) {
					return nil, nil, &FieldError{prefix + ".weave." + fe.Field, fe.Message}
				}
				return nil, nil, &FieldError{prefix + ".weave", err.Error()}
			}
			for _, c := range circles {
				c := c
				paths = append(paths, worldPath{id: c.ID, label: weaveLabel(c.ID), source: i, closed: true, circle: &c})
			}
			clipped = append(clipped, cut...)
		case src.Kind == "polyline":
			var err error
			if paths, err = polylinePaths(i, src, used, lim); err != nil {
				return nil, nil, err
			}
		case src.Kind == "framework":
			var err error
			if paths, err = frameworkPaths(i, src); err != nil {
				return nil, nil, err
			}
			*used += 2 * len(paths)
			if *used > lim.Samples {
				return nil, nil, limitError{"centerline samples"}
			}
		default:
			return nil, nil, &FieldError{prefix + ".kind", "A source is a spatial study's curve, a vector field's trajectories, a pursuit's paths, a stereographic weave, polylines, a 4D framework or a family of curves."}
		}
		report := PathSourceReport{Kind: src.Kind, Members: []string{}, Labels: []string{}, Omitted: []string{}, Clipped: clipped, Family: slots}
		omit := map[string]bool{}
		for _, id := range src.Omit {
			omit[id] = true
		}
		kept := 0
		for _, w := range paths {
			report.Members = append(report.Members, w.id)
			report.Labels = append(report.Labels, w.label)
			if omit[w.id] {
				report.Omitted = append(report.Omitted, w.id)
				continue
			}
			if w.skip {
				continue
			}
			out = append(out, w)
			kept++
		}
		reports = append(reports, report)
		if kept == 0 && len(paths) > 0 {
			// What the source offers still goes back, so that a reader can
			// keep some.
			return nil, reports, &FieldError{prefix + ".omit", "Every curve of this source is left out: keep at least one."}
		}
	}
	return out, reports, nil
}

// curvePath is a spatial study's base curve, unnamed.
func curvePath(q engine3.Request) (worldPath, error) {
	at, lo, hi, closed, err := engine3.PathEvaluator(q)
	if err != nil {
		return worldPath{}, err
	}
	if !closed {
		// A parametric curve is closed when its ends meet with the
		// same direction; meeting at a corner is two ends.
		a, va, _, oka := at(lo)
		b, vb, _, okb := at(hi)
		if oka && okb {
			size := 0.
			for _, t := range []float64{lo, (lo + hi) / 2, hi} {
				if r, _, _, ok := at(t); ok {
					size = math.Max(size, v3(r).sub(v3(a)).norm())
				}
			}
			ua, ub := v3(va), v3(vb)
			if v3(b).sub(v3(a)).norm() <= 1e-9*math.Max(size, 1e-300) && ua.norm() > 0 && ub.norm() > 0 && ua.unit().dot(ub.unit()) > 1-1e-9 {
				closed = true
			}
		}
	}
	return worldPath{closed: closed, at: at, lo: lo, hi: hi}, nil
}

// extent is a path's world bounding box: exact for a circle, from 1,025
// samples otherwise.
func (w worldPath) extent() (lo, hi vec3, err error) {
	lo = vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi = vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	if c := w.circle; c != nil {
		for k := range 3 {
			h := c.Radius * math.Sqrt(math.Max(0, 1-c.Normal[k]*c.Normal[k]))
			lo[k], hi[k] = c.Center[k]-h, c.Center[k]+h
		}
		return lo, hi, nil
	}
	if p := w.poly; p != nil {
		for _, v := range p.Points {
			for k := range 3 {
				lo[k], hi[k] = math.Min(lo[k], v[k]), math.Max(hi[k], v[k])
			}
		}
		return lo, hi, nil
	}
	places := 1024
	if len(w.knots) > 1 {
		places = 8 * (len(w.knots) - 1)
	}
	for j := 0; j <= places; j++ {
		t := w.lo + (w.hi-w.lo)*float64(j)/1024
		if len(w.knots) > 1 {
			i := min(j/8, len(w.knots)-2)
			t = w.knots[i] + (w.knots[i+1]-w.knots[i])*float64(j-8*i)/8
		}
		r, _, _, ok := w.at(t)
		p := v3(r)
		if !ok || !finite3(p) {
			return lo, hi, fmt.Errorf("the curve has no valid point near t = %.6g", t)
		}
		for k := range 3 {
			lo[k], hi[k] = math.Min(lo[k], p[k]), math.Max(hi[k], p[k])
		}
	}
	return lo, hi, nil
}

func finite3(p vec3) bool {
	for _, v := range p {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return false
		}
	}
	return true
}

// pointSegment is the distance from p to the segment ab.
func pointSegment(p, a, b vec3) float64 {
	ab := b.sub(a)
	l := ab.dot(ab)
	if l == 0 {
		return p.sub(a).norm()
	}
	t := math.Max(0, math.Min(1, p.sub(a).dot(ab)/l))
	return p.sub(a.add(ab.mul(t))).norm()
}

// sample turns a world path into a centerline within eps world units of
// it, mapped to millimeters by x ↦ (x − center)·scale. A circle is cut into
// equal chords whose sagitta is the exact error; a curve starts from 64
// equal parameter intervals and halves each one whose three interior
// probes (at a quarter, half and three quarters) lie farther than eps from
// its chord, to 30 halvings. The largest probe distance kept is the
// sampled error. used counts samples against the ceiling.
func (w worldPath) sample(eps, scale float64, center vec3, used *int, lim PathLimits) (*member, error) {
	m := &member{id: w.id, label: w.label, source: w.source, closed: w.closed}
	put := func(p, d1, d2 vec3) error {
		*used++
		if *used > lim.Samples {
			return limitError{"centerline samples"}
		}
		m.p = append(m.p, p.sub(center).mul(scale))
		speed := d1.norm()
		if speed > 0 {
			m.tan = append(m.tan, d1.mul(1/speed))
			m.kappa = append(m.kappa, d1.cross(d2).norm()/(speed*speed*speed)/scale)
		} else {
			m.tan = append(m.tan, vec3{})
			m.kappa = append(m.kappa, math.Inf(1))
		}
		return nil
	}
	if pl := w.poly; pl != nil {
		// The polyline is the centerline; its points were counted against
		// the ceiling when it was checked. Tangents are the chords' mean
		// direction, and the curvature at a corner its turning angle over
		// the mean of its two chords.
		m.exact = true
		m.err = pl.Error * scale
		n := len(pl.Points)
		for _, v := range pl.Points {
			m.p = append(m.p, vec3(v).sub(center).mul(scale))
		}
		m.tan, m.kappa, m.turn = make([]vec3, n), make([]float64, n), make([]float64, n)
		for i := range n {
			prev, next := i-1, i+1
			if m.closed {
				prev, next = (i+n-1)%n, (i+1)%n
			}
			var a, b vec3
			if prev >= 0 {
				a = m.p[i].sub(m.p[prev])
			}
			if next < n {
				b = m.p[next].sub(m.p[i])
			}
			switch {
			case prev < 0:
				m.tan[i] = b.unit()
			case next >= n:
				m.tan[i] = a.unit()
			default:
				ua, ub := a.unit(), b.unit()
				if d := ua.add(ub); d.norm() > 0 {
					m.tan[i] = d.unit()
				} else {
					m.tan[i] = ub
				}
				m.turn[i] = math.Atan2(ua.cross(ub).norm(), ua.dot(ub))
				m.kappa[i] = 2 * m.turn[i] / (a.norm() + b.norm())
			}
		}
	} else if c := w.circle; c != nil {
		R := c.Radius
		n := 16
		if eps < R {
			n = max(n, int(math.Ceil(math.Pi/math.Acos(1-eps/R))))
		}
		m.exact = true
		m.err = R * (1 - math.Cos(math.Pi/float64(n))) * scale
		u, v, o := v4(c.U), v4(c.V), v4(c.Center)
		for k := range n {
			s, cs := math.Sincos(2 * math.Pi * float64(k) / float64(n))
			p := o.add(u.mul(R * cs)).add(v.mul(R * s))
			d1 := u.mul(-R * s).add(v.mul(R * cs))
			d2 := u.mul(-R * cs).add(v.mul(-R * s))
			if err := put(p, d1, d2); err != nil {
				return nil, err
			}
		}
	} else {
		eval := func(t float64) (vec3, vec3, vec3, error) {
			r, d1, d2, ok := w.at(t)
			p := v3(r)
			if !ok || !finite3(p) {
				return p, vec3{}, vec3{}, fmt.Errorf("the curve has no valid point near t = %.6g", t)
			}
			return p, v3(d1), v3(d2), nil
		}
		type node struct{ p, d1, d2 vec3 }
		m.t, m.end = append(m.t, w.lo), w.hi
		var refine func(a, b float64, pa, pb node, depth int) error
		refine = func(a, b float64, pa, pb node, depth int) error {
			var probes [3]node
			dev := 0.
			for k := range 3 {
				p, d1, d2, err := eval(a + (b-a)*float64(k+1)/4)
				if err != nil {
					return err
				}
				probes[k] = node{p, d1, d2}
				dev = math.Max(dev, pointSegment(p, pa.p, pb.p))
			}
			if dev > eps && depth < 30 {
				mid := (a + b) / 2
				if err := refine(a, mid, pa, probes[1], depth+1); err != nil {
					return err
				}
				return refine(mid, b, probes[1], pb, depth+1)
			}
			m.err = math.Max(m.err, dev*scale)
			m.t = append(m.t, b)
			return put(pb.p, pb.d1, pb.d2)
		}
		p, d1, d2, err := eval(w.lo)
		if err != nil {
			return nil, err
		}
		first := node{p, d1, d2}
		if err := put(p, d1, d2); err != nil {
			return nil, err
		}
		prev, ta := first, w.lo
		starts := 64
		if len(w.knots) > 1 {
			starts = len(w.knots) - 1
		}
		for j := 1; j <= starts; j++ {
			tb := w.lo + (w.hi-w.lo)*float64(j)/64
			if len(w.knots) > 1 {
				tb = w.knots[j]
			}
			var next node
			if j == starts && w.closed {
				next = first
			} else {
				p, d1, d2, err := eval(tb)
				if err != nil {
					return nil, err
				}
				next = node{p, d1, d2}
			}
			if err := refine(ta, tb, prev, next, 0); err != nil {
				return nil, err
			}
			prev, ta = next, tb
		}
		if w.closed {
			// The last sample is the first again.
			m.p, m.tan, m.kappa, m.t = m.p[:len(m.p)-1], m.tan[:len(m.tan)-1], m.kappa[:len(m.kappa)-1], m.t[:len(m.t)-1]
			*used--
		}
	}
	// A stationary sample takes its chords' direction.
	n := len(m.p)
	for i := range n {
		if m.tan[i] == (vec3{}) {
			prev, next := max(i-1, 0), min(i+1, n-1)
			if m.closed {
				prev, next = (i+n-1)%n, (i+1)%n
			}
			if d := m.p[next].sub(m.p[prev]); d.norm() > 0 {
				m.tan[i] = d.unit()
			} else {
				m.tan[i] = vec3{1, 0, 0}
			}
		}
	}
	m.s = make([]float64, n)
	for i := 1; i < n; i++ {
		m.s[i] = m.s[i-1] + m.p[i].sub(m.p[i-1]).norm()
	}
	m.length = m.s[n-1]
	if m.closed {
		m.length += m.p[0].sub(m.p[n-1]).norm()
	}
	return m, nil
}

// cornered marks a polyline's corners: where it turns by θ, the union of
// its two capsules reaches r/cos(θ/2) along the inner bisector, but rings
// swept perpendicular to the mean tangent reach only r. A corner whose
// shortfall r(1/cos(θ/2) − 1) passes the path error eps is a bend no swept
// tube can follow: its curvature becomes infinite.
//
// A gentler turn folds the sweep too beside a chord too short for it. The
// ring at a point turning by θ, perpendicular to the mean tangent, reaches
// r·sin(θ/2) along each of its chords, so the rings at a chord's two ends
// cross unless the chord is longer than their two reaches together. Each
// turning end of such a chord is a corner as well, and the shortest such
// chord and its reach are kept for the bend check to name.
func (m *member) cornered(r, eps float64) {
	mark := func(i int) {
		if !math.IsInf(m.kappa[i], 1) {
			m.kappa[i] = math.Inf(1)
			m.corners++
		}
	}
	for i, t := range m.turn {
		if t > 0 && r*(1/math.Cos(t/2)-1) > eps {
			mark(i)
			m.sharp++
		}
	}
	if len(m.turn) == 0 {
		return
	}
	for i := range m.segments() {
		j := (i + 1) % len(m.p)
		reach := r * (math.Sin(m.turn[i]/2) + math.Sin(m.turn[j]/2))
		if chord := m.p[j].sub(m.p[i]).norm(); reach > 0 && chord <= reach {
			for _, k := range []int{i, j} {
				if m.turn[k] > 0 {
					mark(k)
				}
			}
			if m.shortReach == 0 || chord < m.shortChord {
				m.shortChord, m.shortReach = chord, reach
			}
		}
	}
}

// segments returns the member's chords: n − 1 when open, n when closed.
func (m *member) segments() int {
	if m.closed {
		return len(m.p)
	}
	return len(m.p) - 1
}

func (m *member) segment(i int) (vec3, vec3) {
	return m.p[i], m.p[(i+1)%len(m.p)]
}

// minRadius is the least sampled radius of curvature.
func (m *member) minRadius() float64 { return m.minRadiusBut(nil) }

// minRadiusBut is minRadius, without the samples that end one of the chords
// named.
func (m *member) minRadiusBut(chords map[int]bool) float64 {
	k := 0.
	for i, v := range m.kappa {
		if !chords[i] && !(i > 0 && chords[i-1]) {
			k = math.Max(k, v)
		}
	}
	return 1 / k
}

func (m *member) shift(d vec3) {
	for i := range m.p {
		m.p[i] = m.p[i].add(d)
	}
}
