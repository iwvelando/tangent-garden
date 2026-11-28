package physical

import (
	"errors"
	"fmt"
	"math"

	"tangentgarden/engine3"
	"tangentgarden/engine4"
)

// member is one centerline in millimeters. A closed member does not repeat
// its first sample; its last segment returns to it.
type member struct {
	id     string
	source int
	closed bool
	// exact: the path error is computed, not sampled (a circle).
	exact    bool
	p, tan   []vec3
	kappa    []float64 // curvature at each sample, 1/mm
	s        []float64 // arc length at each sample
	length   float64
	err      float64
	holonomy float64 // the sweep's transported frame's return angle
	base     bool
}

// worldPath is a member before sampling: an exact circle or an evaluator.
type worldPath struct {
	id     string
	source int
	closed bool
	circle *engine4.ProjectedCircle
	at     func(t float64) (r, v, a engine3.Vec3, ok bool)
	lo, hi float64
}

func v3(v engine3.Vec3) vec3   { return vec3{v.X, v.Y, v.Z} }
func v4(v engine4.Vec3) vec3   { return vec3{v[0], v[1], v[2]} }
func (a vec3) add(b vec3) vec3 { return vec3{a[0] + b[0], a[1] + b[1], a[2] + b[2]} }
func (a vec3) mul(s float64) vec3 {
	return vec3{a[0] * s, a[1] * s, a[2] * s}
}
func (a vec3) unit() vec3 { return a.mul(1 / a.norm()) }

// worldPaths turns the request's sources into members in world units, in
// source order, and the IDs of weave sources the window leaves incomplete.
func worldPaths(q PathSolidRequest) ([]worldPath, []string, error) {
	var out []worldPath
	var excluded []string
	for i, src := range q.Sources {
		prefix := fmt.Sprintf("sources.%d", i)
		switch {
		case src.Kind == "spatial" && src.Spatial != nil:
			at, lo, hi, closed, err := engine3.PathEvaluator(*src.Spatial)
			if err != nil {
				var fe *engine3.FieldError
				if errors.As(err, &fe) {
					return nil, nil, &FieldError{prefix + ".spatial." + fe.Field, fe.Message}
				}
				return nil, nil, &FieldError{prefix + ".spatial", err.Error()}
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
			out = append(out, worldPath{id: fmt.Sprintf("sources/%d/base", i), source: i, closed: closed, at: at, lo: lo, hi: hi})
		case src.Kind == "weave" && src.Weave != nil:
			circles, clipped, err := engine4.WeaveCircles(*src.Weave)
			if err != nil {
				var fe *engine4.FieldError
				if errors.As(err, &fe) {
					return nil, nil, &FieldError{prefix + ".weave." + fe.Field, fe.Message}
				}
				return nil, nil, &FieldError{prefix + ".weave", err.Error()}
			}
			for _, c := range circles {
				c := c
				out = append(out, worldPath{id: c.ID, source: i, closed: true, circle: &c})
			}
			excluded = append(excluded, clipped...)
		default:
			return nil, nil, &FieldError{prefix + ".kind", "A source is a spatial study's curve or a stereographic weave."}
		}
	}
	return out, excluded, nil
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
	for j := 0; j <= 1024; j++ {
		t := w.lo + (w.hi-w.lo)*float64(j)/1024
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
	m := &member{id: w.id, source: w.source, closed: w.closed}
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
	if c := w.circle; c != nil {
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
		for j := 1; j <= 64; j++ {
			tb := w.lo + (w.hi-w.lo)*float64(j)/64
			var next node
			if j == 64 && w.closed {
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
			m.p, m.tan, m.kappa = m.p[:len(m.p)-1], m.tan[:len(m.tan)-1], m.kappa[:len(m.kappa)-1]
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
func (m *member) minRadius() float64 {
	k := 0.
	for _, v := range m.kappa {
		k = math.Max(k, v)
	}
	return 1 / k
}

func (m *member) shift(d vec3) {
	for i := range m.p {
		m.p[i] = m.p[i].add(d)
	}
}
