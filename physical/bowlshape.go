package physical

import (
	"errors"
	"math"
)

// A bowl's shape as profiles in its meridian plane: s is the distance from
// the bowl's axis, y the height above the lip's plane with the crown up (as
// it prints mouth down), and ψ a normal's angle from the axis, so the
// outward normal is (sin ψ, cos ψ). Every profile runs from the axis, at
// arclength 0, to the lip, on y = 0 with ψ = π/2 (docs/mathematics.md,
// Lace bowls).

// pseg is a profile piece: a line from a to b with normal angle psi, or an
// arc about c of radius r from psi to psi1.
type pseg struct {
	line      bool
	a, b, c   [2]float64
	r         float64
	psi, psi1 float64
	length    float64
}

func lineSeg(a, b [2]float64, psi float64) pseg {
	return pseg{line: true, a: a, b: b, psi: psi, length: math.Hypot(b[0]-a[0], b[1]-a[1])}
}

func arcSeg(c [2]float64, r, psi, psi1 float64) pseg {
	return pseg{c: c, r: r, psi: psi, psi1: psi1, length: r * (psi1 - psi)}
}

// at is the point and normal angle at arclength t along the piece.
func (g pseg) at(t float64) (p [2]float64, psi float64) {
	if g.line {
		f := t / g.length
		return [2]float64{g.a[0] + (g.b[0]-g.a[0])*f, g.a[1] + (g.b[1]-g.a[1])*f}, g.psi
	}
	psi = g.psi + t/g.r
	return [2]float64{g.c[0] + g.r*math.Sin(psi), g.c[1] + g.r*math.Cos(psi)}, psi
}

// offset is the piece moved d along its normal.
func (g pseg) offset(d float64) pseg {
	if g.line {
		n := [2]float64{math.Sin(g.psi), math.Cos(g.psi)}
		return lineSeg([2]float64{g.a[0] + d*n[0], g.a[1] + d*n[1]}, [2]float64{g.b[0] + d*n[0], g.b[1] + d*n[1]}, g.psi)
	}
	return arcSeg(g.c, g.r+d, g.psi, g.psi1)
}

type profile struct {
	segs   []pseg
	length float64
}

func newProfile(segs ...pseg) profile {
	p := profile{}
	for _, g := range segs {
		if g.length > 0 {
			p.segs = append(p.segs, g)
			p.length += g.length
		}
	}
	return p
}

func (p profile) offset(d float64) profile {
	out := make([]pseg, len(p.segs))
	for i, g := range p.segs {
		out[i] = g.offset(d)
	}
	return newProfile(out...)
}

// at is the point and normal angle at arclength t; at the profile's end
// it is the lip's point exactly, on y = 0.
func (p profile) at(t float64) ([2]float64, float64) {
	// Just past a flat, the rounded edge rises by t²/2r: within a tenth of
	// a micrometer it would leave a point 10⁻⁹ mm off the flat's plane,
	// neither on it nor clearly beside it for the mesh's exact checks. It
	// stays on the flat.
	if f := p.flat(); f > 0 && t > f && t < f+1e-4 {
		t = f
	}
	if t >= p.length {
		g := p.segs[len(p.segs)-1]
		return [2]float64{g.c[0] + g.r, 0}, math.Pi / 2
	}
	for _, g := range p.segs {
		if t <= g.length {
			return g.at(t)
		}
		t -= g.length
	}
	return p.at(p.length)
}

// footSeg is the length of the profile's first piece when it is the flat.
func (p profile) flat() float64 {
	if len(p.segs) > 0 && p.segs[0].line && p.segs[0].psi == 0 {
		return p.segs[0].length
	}
	return 0
}

// A foot's fixed sizes, in millimeters: the cavity's rounded edge from
// its flat bottom to its sphere, and the least foot.
const (
	footFillet  = 5.0
	footMinimum = 10.0
)

// bowlShape is a bowl's cavity and the surface its relief stands on, the
// design surface, a sphere of radius ri + floor on which the plan is
// measured (measure, kappa 1). The cavity is a sphere of radius ri, or
// with a foot, a flat joined to the sphere by a rounded edge. A foot cuts
// the outside flat: nothing stands above the plane y = cut (as it prints
// mouth down), so the shell and any lace crossing the plane are cut flush
// with it (cutBelow), and the cavity's flat bottom lies a full wall
// below it.
type bowlShape struct {
	inner, design profile
	ri, floor     float64
	measure       float64
	kappa         float64
	cut           float64
}

// newBowlShape builds a bowl's shape: the cavity's radius ri, the floor,
// the full wall, the height above the cavity of the surface a foot cuts
// flat (the shell's outside, or the lines' tops for openwork), and the
// foot's diameter there, 0 for none.
func newBowlShape(ri, floor, wall, level, foot float64) (*bowlShape, error) {
	rd := ri + floor
	b := &bowlShape{ri: ri, floor: floor, measure: rd, kappa: 1}
	b.design = newProfile(arcSeg([2]float64{0, 0}, rd, 0, math.Pi/2))
	if foot == 0 {
		b.inner = newProfile(arcSeg([2]float64{0, 0}, ri, 0, math.Pi/2))
		return b, nil
	}
	// The cut: the plane meeting the cut surface on the foot's circle.
	out := ri + level
	if !(foot/2 < out) {
		return nil, errors.New("the foot is wider than the bowl")
	}
	b.cut = math.Sqrt(out*out - foot*foot/4)
	// The cavity's flat bottom, a full wall below the cut, joined to the
	// sphere by a rounded edge whose center lies footFillet inside both.
	hf := b.cut - wall
	cy := hf - footFillet
	if !(cy > 0) {
		return nil, errors.New("the foot leaves no room for the bowl's side")
	}
	f := math.Sqrt((ri-footFillet)*(ri-footFillet) - cy*cy)
	theta := math.Atan2(f, cy)
	b.inner = newProfile(
		lineSeg([2]float64{0, hf}, [2]float64{f, hf}, 0),
		arcSeg([2]float64{f, cy}, footFillet, 0, theta),
		arcSeg([2]float64{0, 0}, ri, theta, math.Pi/2),
	)
	return b, nil
}

// cavity is how far the cavity lies from the sphere's center in the direction
// whose angle from the axis has this sine and cosine.
func (b *bowlShape) cavity(sin, cos float64) float64 {
	if len(b.inner.segs) < 3 {
		return b.ri
	}
	flat, edge := b.inner.segs[0], b.inner.segs[1]
	switch {
	case math.Atan2(sin, cos) >= edge.psi1:
		return b.ri
	case flat.b[1]*sin <= flat.b[0]*cos:
		return flat.b[1] / cos
	}
	along := edge.c[0]*sin + edge.c[1]*cos
	return along + math.Sqrt(along*along-edge.c[0]*edge.c[0]-edge.c[1]*edge.c[1]+edge.r*edge.r)
}

// place is a planar vertex's point in the meridian plane: rho its
// geodesic radius on the measuring sphere, at the lip when lip, z its
// height in the planar solid and top the full wall's; t moves every level
// from the floor up outward along the design surface's normal (the band's
// flare), and the levels between the cavity and the floor by their share
// of it. Openwork, with no floor, runs straight from the cavity to the
// top. A foot's cut is made afterward, on the wrapped mesh (cutBelow).
func (b *bowlShape) place(rho float64, lip bool, z, t, top float64) [2]float64 {
	if b.floor == 0 && z > 0 && z < top {
		hi := b.place(rho, lip, top, t, top)
		lo := b.place(rho, lip, 0, t, top)
		f := z / top
		return [2]float64{lo[0] + (hi[0]-lo[0])*f, lo[1] + (hi[1]-lo[1])*f}
	}
	at := b.kappa * rho
	if lip {
		at = b.design.length
	}
	pd, psi := b.design.at(at)
	n := [2]float64{math.Sin(psi), math.Cos(psi)}
	if lip {
		// Level, so the lip's annulus lies on the bed exactly.
		n = [2]float64{1, 0}
	}
	var p [2]float64
	if z >= b.floor && z > 0 {
		d := z - b.floor + t
		p = [2]float64{pd[0] + d*n[0], pd[1] + d*n[1]}
	} else {
		ti := at * b.inner.length / b.design.length
		if lip {
			ti = b.inner.length
		}
		pi, _ := b.inner.at(ti)
		if z <= 0 {
			return pi
		}
		f := z / b.floor
		q := [2]float64{pd[0] + t*n[0], pd[1] + t*n[1]}
		p = [2]float64{pi[0] + (q[0]-pi[0])*f, pi[1] + (q[1]-pi[1])*f}
	}
	return p
}
