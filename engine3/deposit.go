package engine3

import "math"

// DepositRequest asks for the light a ray study leaves on its receiver's plane, in
// square bins of the asker's own, for whatever is made of it but a drawing.
//
// The bins stand Side by Side, each Bin across in the study's units, about (C1, C2) in
// the plane's coordinates; the study's window decides nothing but where a tilt turns. A
// cell of the surface may split Levels times over, where its corners' rays land more
// than Apart bins from one another near the bins, or some land and others do not. One left
// more than Within bins across is told apart.
type DepositRequest struct {
	C1, C2, Bin   float64
	Side          int
	Levels        int
	Apart, Within float64
}

// Deposit is the flux in each bin, before any display, and where the bins are.
//
// Flux holds them row by row from the lower left, rightward along Right and upward along
// Up, the plane's first and second axes as the tilt leaves them. Right × Up is Normal, so
// the picture is right handed seen from the side Normal points to. Center is the middle
// of the bins. All four are in the study's space, and a bin is Bin across there.
//
// A flux is an area of the beam for parallel light, whose irradiance is 1, and a solid
// angle in steradians for a Point source of unit intensity. A bin that holds 0 had no
// light: every ray was followed. Wide is the part of each bin's flux that comes from
// cells still more than Within bins across at the last level, whose place is known no
// better than that; nil when there are none. Widest is how far across the widest cell
// near the bins is, in bins.
//
// The totals are a Receiver's, and account for every unit emitted once. Cells were
// spread, Split of them split on the way, down to level Deepest.
type Deposit struct {
	Side                                          int
	Bin                                           float64
	Center, Right, Up, Normal                     Vec3
	Point                                         bool
	Flux, Wide                                    []float64
	Emitted, Received, Outside, Away, Total, Edge float64
	WideFlux, Widest                              float64
	Cells, Split, Deepest                         int
}

// depositCorner is a corner of a cell: whether its light leaves it, and where that
// crosses the plane, in bins, if it does ahead and within reach.
type depositCorner struct {
	p          [2]float64
	traced, ok bool
}

// Deposit spreads the study's light as its Receiver does: each cell's flux evenly over
// the two triangles its corners' rays land on, by exact area. It takes each cell of the
// surface to the last level before the next, so that it holds no more than one at a time
// and needs no bound on how many there are. tell hears of every row of cells done.
func (c Request) Deposit(d DepositRequest, tell func(done, of int)) (*Deposit, error) {
	q, r := c.Surface, c.Rays
	if c.Format != "rays" {
		return nil, fieldErr("format", "only light has a receiver to land on")
	}
	if err := q.validatePatch(); err != nil {
		return nil, err
	}
	if !q.offers().optics {
		return nil, fieldErr("surface.kind", "%s is not offered as a mirror or interface", surfaceTitle(q.Kind))
	}
	if err := r.validate(); err != nil {
		return nil, err
	}
	rc := r.Receiver
	if rc.Plane == "none" {
		return nil, fieldErr("rays.receiver.plane", "the light needs a receiver to land on")
	}
	_, scale, err := q.positions()
	if err != nil {
		return nil, err
	}
	n, half := float64(d.Side), d.Bin*float64(d.Side)/2
	lo1, lo2 := d.C1-half, d.C2-half
	k, i1, i2 := rc.axes()
	center, back := rc.point(rc.C1, rc.C2), rc.rotation(true)
	out := &Deposit{Side: d.Side, Bin: d.Bin, Center: rc.window(d.C1, d.C2), Point: r.Light == "point"}
	unit := func(axis int) Vec3 {
		var v [3]float64
		v[axis] = 1
		w, _ := rc.turn(Vec3{v[0], v[1], v[2]}, false)
		return w
	}
	out.Right, out.Up, out.Normal = unit(i1), unit(i2), unit(k)
	land := func(s mirrorPoint) depositCorner {
		if !s.traced() {
			return depositCorner{}
		}
		// Turn the ray back rather than the plane, as the receiver does.
		if w, ok := back.apply(s.X.sub(center)); ok {
			s.X = center.add(w)
			s.R, _ = back.apply(s.R)
		}
		ahead := component(s.R, k)
		lambda := (rc.At - component(s.X, k)) / ahead
		if !(math.Abs(ahead) > 1e-12 && lambda > 0) {
			return depositCorner{traced: true}
		}
		y := s.X.add(s.R.mul(lambda))
		p := [2]float64{(component(y, i1) - lo1) / d.Bin, (component(y, i2) - lo2) / d.Bin}
		reach := receiverReach + n
		return depositCorner{p, true, math.Abs(p[0]) < reach && math.Abs(p[1]) < reach}
	}
	// Cells lie on the grid 2^Levels times finer, so that neighbors share their corners
	// exactly.
	step := 1 << d.Levels
	fu, fv := q.USamples*step, q.VSamples*step
	corner := func(i, j int) depositCorner {
		s, _ := q.outgoing(r, lerp(q.UMin, q.UMax, i, fu), lerp(q.VMin, q.VMax, j, fv), scale)
		return land(s)
	}
	// How far apart a cell's corners land, 0 when that is nowhere near the bins, or
	// whether only some land, whose flux has no place on the plane.
	apart := func(at *[4]depositCorner) (far float64, mixed bool) {
		lands := 0
		lo, hi := [2]float64{math.Inf(1), math.Inf(1)}, [2]float64{math.Inf(-1), math.Inf(-1)}
		for _, l := range at {
			if l.ok {
				lands++
				for a := range lo {
					lo[a], hi[a] = fmin(lo[a], l.p[a]), fmax(hi[a], l.p[a])
				}
			}
		}
		if lands == 0 || hi[0] < -1 || hi[1] < -1 || lo[0] > n+1 || lo[1] > n+1 {
			return 0, false
		}
		if lands < 4 {
			return 0, true
		}
		for _, e := range [5][2]int{{0, 1}, {1, 2}, {2, 3}, {3, 0}, {0, 2}} {
			far = fmax(far, math.Hypot(at[e[0]].p[0]-at[e[1]].p[0], at[e[0]].p[1]-at[e[1]].p[1]))
		}
		return far, false
	}
	all := newRaster(d.Side, d.Side)
	var wide *raster
	landed := 0.0
	emit := func(i, j, side int, at *[4]depositCorner, far float64) {
		out.Cells++
		u, v := lerp(q.UMin, q.UMax, i, fu), lerp(q.VMin, q.VMax, j, fv)
		du := (q.UMax - q.UMin) / float64(fu) * float64(side)
		dv := (q.VMax - q.VMin) / float64(fv) * float64(side)
		m, area := q.outgoing(r, u+du/2, v+dv/2, scale)
		if !m.Lit {
			return
		}
		flux := math.Abs(m.I.dot(m.N)) * area * math.Abs(du*dv)
		if out.Point {
			w := m.X.sub(r.Source)
			flux /= w.dot(w)
		}
		out.Emitted += flux
		if m.Total {
			out.Total += flux
			return
		}
		edge, away := false, false
		for _, l := range at {
			edge, away = edge || !l.traced, away || !l.ok
		}
		switch {
		case edge:
			out.Edge += flux
			return
		case away:
			out.Away += flux
			return
		}
		landed += flux
		grids := [2]*raster{all}
		out.Widest = fmax(out.Widest, far)
		if far > d.Within {
			if wide == nil {
				wide = newRaster(d.Side, d.Side)
			}
			grids[1] = wide
		}
		for _, g := range grids {
			if g != nil {
				g.triangle([3][2]float64{at[0].p, at[1].p, at[2].p}, flux/2)
				g.triangle([3][2]float64{at[0].p, at[2].p, at[3].p}, flux/2)
			}
		}
	}
	var visit func(i, j, side, level int, at [4]depositCorner)
	visit = func(i, j, side, level int, at [4]depositCorner) {
		far, mixed := apart(&at)
		if !(far > d.Apart) && !mixed || level == d.Levels {
			emit(i, j, side, &at, far)
			return
		}
		out.Split++
		out.Deepest = max(out.Deepest, level+1)
		h := side / 2
		below, right, above, left := corner(i+h, j), corner(i+side, j+h), corner(i+h, j+side), corner(i, j+h)
		middle := corner(i+h, j+h)
		visit(i, j, h, level+1, [4]depositCorner{at[0], below, middle, left})
		visit(i+h, j, h, level+1, [4]depositCorner{below, at[1], right, middle})
		visit(i+h, j+h, h, level+1, [4]depositCorner{middle, right, at[2], above})
		visit(i, j+h, h, level+1, [4]depositCorner{left, middle, above, at[3]})
	}
	row := func(i int) []depositCorner {
		at := make([]depositCorner, q.VSamples+1)
		for j := range at {
			at[j] = corner(i*step, j*step)
		}
		return at
	}
	before := row(0)
	for i := range q.USamples {
		after := row(i + 1)
		for j := range q.VSamples {
			visit(i*step, j*step, step, 0, [4]depositCorner{before[j], after[j], after[j+1], before[j+1]})
		}
		before = after
		if tell != nil {
			tell(i+1, q.USamples)
		}
	}
	out.Flux = all.flat()
	for _, f := range out.Flux {
		out.Received += f
	}
	out.Outside = landed - out.Received
	if wide != nil {
		out.Wide = wide.flat()
		for _, f := range out.Wide {
			out.WideFlux += f
		}
		if out.WideFlux == 0 {
			out.Wide = nil // all of it past the bins
		}
	}
	return out, nil
}

// flat is bins as one array, row by row from the first. It consumes the raster.
func (g *raster) flat() []float64 {
	columns := g.bins()
	out := g.values[:g.w*g.h]
	for a, column := range columns {
		for b, f := range column {
			// Signed areas summed along a row can leave a rounding below nothing.
			out[b*g.w+a] = fmax(f, 0)
		}
	}
	return out
}
