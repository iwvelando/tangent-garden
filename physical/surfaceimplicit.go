package physical

import (
	"fmt"
	"math"
	"strings"

	"tangentgarden/engine3"
)

// implicit builds a level set's solid from the notebook's own mesh. The
// solid is the side of the level away from the box: F < c when F − c is
// positive at every corner of the box, F > c when negative. The level set
// must be a regular closed surface within the box: every piece closed and
// two-sided, with no cut by the box, crossing, cone, pole or jump,
// nonfinite sample or vertex where ∇F vanishes, and refinement resolved.
func (b *surfaceBuild) implicit(phase func() float64) error {
	q, out := b.q, b.out
	src := *q.Source.Implicit
	r, f, err := engine3.ImplicitMesh(src)
	if err != nil {
		var fe *engine3.FieldError
		if asField(err, &fe) {
			return engineField(fe, "source.implicit")
		}
		return &FieldError{"source.implicit", err.Error()}
	}
	if len(r.Triangles)/3 > b.lim.Triangles {
		return fmt.Errorf("%w: the level set has %s triangles, more than %s", ErrLimit, grouped(float64(len(r.Triangles)/3)), grouped(float64(b.lim.Triangles)))
	}
	if len(r.Triangles) == 0 {
		return &FieldError{"source.implicit.level", "The level set is empty in the box: there is nothing to print."}
	}
	rep := &out.Source
	rep.Cut, rep.Open, rep.Discontinuities, rep.Nonfinite, rep.Singular, rep.Cones = len(r.Cut)/2, len(r.Open)/2, r.Discontinuities, r.Nonfinite, r.Singular, r.Cones
	rep.Unresolved = r.Refinement.Unresolved + r.CrossingsUnresolved
	closed, crossings := true, len(r.Crossings)/2
	for _, c := range r.Components {
		rep.Components = append(rep.Components, SurfaceComponent{Triangles: c.Triangles, Euler: c.Euler, Genus: 1 - c.Euler/2, Closed: c.Closed, Orientable: c.Orientable, Crossings: c.Crossings})
		closed = closed && c.Closed && c.Orientable
	}
	rep.Closed = closed && rep.Cut == 0 && rep.Open == 0
	// The inside, from F − c at the box's corners.
	bx := src.Box
	positive, negative := 0, 0
	for c := range 8 {
		v := f(engine3.Vec3{X: [2]float64{bx.XMin, bx.XMax}[c&1], Y: [2]float64{bx.YMin, bx.YMax}[c>>1&1], Z: [2]float64{bx.ZMin, bx.ZMax}[c>>2&1]})
		switch {
		case v > 0:
			positive++
		case v < 0:
			negative++
		}
	}
	flip := false
	switch {
	case positive == 8:
		rep.Inside = "below"
	case negative == 8:
		rep.Inside, flip = "above", true
	}
	// Scale to millimeters about the mesh's middle.
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	for i := 0; i < len(r.Positions); i += 3 {
		for k := range 3 {
			lo[k], hi[k] = math.Min(lo[k], r.Positions[i+k]), math.Max(hi[k], r.Positions[i+k])
		}
	}
	ext := hi.sub(lo)
	largest := math.Max(ext[0], math.Max(ext[1], ext[2]))
	if !(largest > 0) {
		return &FieldError{"source.implicit.level", "The level set has no extent to print."}
	}
	scale := q.Size / largest
	c := lo.add(hi).mul(0.5)
	out.Scale, out.Offset = scale, c.mul(-scale)
	m := &Mesh{V: make([]float64, len(r.Positions)), T: append([]int32(nil), r.Triangles...)}
	for i := 0; i < len(r.Positions); i += 3 {
		for k := range 3 {
			m.V[i+k] = (r.Positions[i+k] - c[k]) * scale
		}
	}
	// The mesher's triangles are counterclockwise seen from larger F:
	// outward when the solid is below the level.
	if flip {
		for t := 0; t < len(m.T); t += 3 {
			m.T[t+1], m.T[t+2] = m.T[t+2], m.T[t+1]
		}
	}
	// A piece nested inside the solid bounds a sealed void of it, as the
	// inner sphere of a hollow ball does: the level set declares its own.
	b.voids = -1
	b.mesh, b.kinds = m, make([]int8, len(m.T)/3)
	for i := range b.kinds {
		b.kinds[i] = 1
	}
	out.Stats.Phases.Source = phase()
	// The level set's admission. A piece left open beside edges the
	// mesher read as a pole or a jump may be its misreading (#504): that
	// is unresolved, and only openness without them is a fault.
	settled := rep.Discontinuities == 0 && rep.Unresolved == 0 && !r.CrossingsExhausted
	var faults, open []string
	if rep.Cut > 0 {
		faults = append(faults, fmt.Sprintf("it meets the box along %d edges", rep.Cut))
	}
	if !closed || rep.Open > 0 {
		what := fmt.Sprintf("a piece is open (%d edges beside cells left out) or one-sided", rep.Open)
		if settled {
			faults = append(faults, what)
		} else {
			open = append(open, what)
		}
	}
	if crossings > 0 || rep.Cones > 0 {
		faults = append(faults, fmt.Sprintf("it passes through itself (%d crossing edges, %d cones)", crossings, rep.Cones))
	}
	if rep.Nonfinite > 0 {
		faults = append(faults, fmt.Sprintf("F is not finite at %d samples", rep.Nonfinite))
	}
	if rep.Singular > 0 {
		faults = append(faults, fmt.Sprintf("∇F vanishes at %d vertices", rep.Singular))
	}
	if rep.Inside == "" && rep.Cut == 0 {
		faults = append(faults, "the box's corners lie on both sides of the level")
	}
	if rep.Discontinuities > 0 {
		open = append(open, fmt.Sprintf("%d grid edges read as crossing a pole or a jump", rep.Discontinuities))
	}
	if rep.Unresolved > 0 || r.CrossingsExhausted {
		open = append(open, fmt.Sprintf("%d cells left unresolved", rep.Unresolved))
	}
	item := CheckItem{ID: "level", Label: "Regular closed level set", Required: true, Evidence: Sampled}
	switch {
	case len(faults) > 0:
		item.Status, item.Detail = StatusFail, "not a closed surface to fill: "+strings.Join(faults, "; ")
		item.Hint = "Choose a level and box where the surface closes inside the box without meeting itself."
	case len(open) > 0:
		item.Status, item.Detail = StatusUnresolved, "the mesher could not settle the level set: "+strings.Join(open, "; ")
		item.Hint = "Try another number of cells or a nearby level."
	default:
		item.Status = StatusPass
		var genus []string
		for _, c := range rep.Components {
			genus = append(genus, fmt.Sprint(c.Genus))
		}
		item.Detail = fmt.Sprintf("%d closed piece%s of genus %s, filled where F %s c", len(rep.Components), map[bool]string{true: "s"}[len(rep.Components) != 1], strings.Join(genus, ", "), map[string]string{"below": "<", "above": ">"}[rep.Inside])
	}
	b.add(item)
	// Accuracy: each face's center and edge midpoints are carried to the
	// level set by Newton steps along ∇F; the distance moved bounds the
	// distance from that point to the surface, in millimeters.
	h := largest * 1e-7
	grad := func(p vec3) vec3 {
		d := func(k int) float64 {
			a, b := p, p
			a[k] += h
			b[k] -= h
			return (f(engine3.Vec3{X: a[0], Y: a[1], Z: a[2]}) - f(engine3.Vec3{X: b[0], Y: b[1], Z: b[2]})) / (2 * h)
		}
		return vec3{d(0), d(1), d(2)}
	}
	project := func(p vec3) float64 {
		q := p
		for range 12 {
			v := f(engine3.Vec3{X: q[0], Y: q[1], Z: q[2]})
			if v == 0 {
				break
			}
			g := grad(q)
			gg := g.dot(g)
			if !(gg > 0) || math.IsNaN(v) {
				return math.Inf(1)
			}
			step := g.mul(v / gg)
			q = q.sub(step)
			if step.norm() < 1e-12*largest {
				break
			}
		}
		if v := f(engine3.Vec3{X: q[0], Y: q[1], Z: q[2]}); math.Abs(v) > 1e-9*math.Max(1, math.Abs(src.Level)) {
			return math.Inf(1)
		}
		return q.sub(p).norm() * scale
	}
	vert := func(i int32) vec3 {
		return vec3{r.Positions[3*i], r.Positions[3*i+1], r.Positions[3*i+2]}
	}
	worst, at := 0.0, vec3{}
	for t := 0; t < len(r.Triangles); t += 3 {
		a, bb, cc := vert(r.Triangles[t]), vert(r.Triangles[t+1]), vert(r.Triangles[t+2])
		for _, p := range []vec3{a.add(bb).add(cc).mul(1.0 / 3), a.add(bb).mul(0.5), bb.add(cc).mul(0.5), cc.add(a).mul(0.5)} {
			if d := project(p); d > worst {
				worst, at = d, p.sub(c).mul(scale)
			}
		}
	}
	out.Source.ChordError = worst
	acc := CheckItem{ID: "accuracy", Label: "Surface accuracy", Required: true, Evidence: Sampled, Value: worst, Limit: q.Tolerance, Status: pass(worst <= q.Tolerance),
		Detail: fmt.Sprintf("each face's center and edge midpoints lie within %s mm of the level set (Newton steps along ∇F)", mm(worst))}
	if acc.Status != StatusPass {
		acc.Hint = "Use more cells, or raise the tolerance."
		b.mark("accuracy", at, acc.Detail)
	}
	b.add(acc)
	return nil
}

// asField finds an engine field error in err's chain.
func asField(err error, target **engine3.FieldError) bool {
	for err != nil {
		if fe, ok := err.(*engine3.FieldError); ok {
			*target = fe
			return true
		}
		u, ok := err.(interface{ Unwrap() error })
		if !ok {
			return false
		}
		err = u.Unwrap()
	}
	return false
}
