package threebody

import (
	"math"

	"tangentgarden/engine"
	"tangentgarden/engine3"
)

// The #704 fixtures: the corpus, and long histories made for it.
type fixture704 struct {
	name string
	sys  *system
	y    []float64
	// The long duration it is worth watching for.
	long float64
}

// nudgedEight is the figure-eight with body 1 faster by size along x and
// the others slower together, so the momentum stays 0: it keeps its shape
// and turns.
func nudgedEight(size float64) []Body {
	return Twin{Body: 0, Kind: "velocity", Axis: "x", Size: size, Conserve: true}.Apply(caseNamed("figure-eight").Bodies)
}

// wovenTriple is a circular pair of mass mi/2 each at separation a in the
// xy plane, and a third body m3 about it with semimajor axis A,
// eccentricity e and inclination inc about the x axis, starting farthest
// out. ein is the pair's eccentricity.
func wovenTriple(m3, a, ein, A, e, inc float64) []SpatialBody {
	mi := 1 - m3
	r, v := a*(1+ein), math.Sqrt(mi/a*(1-ein)/(1+ein))
	R, V := A*(1+e), math.Sqrt(1/A*(1-e)/(1+e))
	c, s := math.Cos(inc), math.Sin(inc)
	// Rounded to six decimals, so the study's fields can show it whole.
	f := func(x float64) float64 { return math.Round(x*1e6) / 1e6 }
	b := func(m, fo, fi float64) SpatialBody {
		return SpatialBody{Mass: f(m),
			Position: engine3.Vec3{X: f(fi * r), Y: f(fo * R * c), Z: f(fo * R * s)},
			Velocity: engine3.Vec3{X: f(-fo * V), Y: f(fi * v)}}
	}
	return []SpatialBody{b(mi/2, -m3, -.5), b(mi/2, -m3, .5), b(m3, mi, 0)}
}

// wovenPlane is the same triple in the plane, along the x axis.
func wovenPlane(m3, a, A, e float64) []Body {
	var out []Body
	for _, b := range wovenTriple(m3, a, 0, A, e, 0) {
		out = append(out, Body{b.Mass, engine.Vec{X: b.Position.X, Y: b.Position.Y}, engine.Vec{X: b.Velocity.X, Y: b.Velocity.Y}})
	}
	return out
}

func fixtures704() []fixture704 {
	var out []fixture704
	plane := func(name string, b []Body, long float64) {
		q := Request{Bodies: b}
		out = append(out, fixture704{name, newSystem(q.masses()), q.initial(), long})
	}
	space := func(name string, b []SpatialBody, long float64) {
		q := SpatialRequest{Bodies: b}
		out = append(out, fixture704{name, newSystemIn(3, q.masses()), q.initial(), long})
	}
	for _, c := range Corpus() {
		plane("2D "+c.Name, c.Bodies, 1000)
	}
	plane("2D eight-rosette", nudgedEight(.02), 500)
	plane("2D eight-breaks", nudgedEight(.025), 1000)
	plane("2D woven-band", wovenPlane(.04, .3, 1.2, .3), 500)
	for _, c := range SpatialCorpus() {
		space("3D "+c.Name, c.Bodies, 1000)
	}
	space("3D woven-shell", wovenTriple(.04, .35, 0, 1.2, .1, 1.2), 600)
	space("3D polar-shell", wovenTriple(.01, .35, .5, 1.3, 0, math.Pi/2), 900)
	return out
}

// earthMoonSun is the Earth, the Moon and the Sun in the study's units, the
// Earth's orbit circular at 1 and the Moon's at 0.00257 with eccentricity
// 0.0549, tilted by 5.145° and starting nearest. A year is 2π.
func earthMoonSun() []SpatialBody {
	const me, mm, a, e, inc = 3.0e-6, 3.7e-8, 2.57e-3, .0549, 5.145 * math.Pi / 180
	r, v := a*(1-e), math.Sqrt((me+mm)/a*(1+e)/(1-e))
	fe, fm := -mm/(me+mm), me/(me+mm)
	ms := 1 - me - mm
	round := func(x float64) float64 { return math.Round(x*1e9) / 1e9 }
	b := func(m, f float64) SpatialBody {
		return SpatialBody{Mass: round(m),
			Position: engine3.Vec3{X: round(ms + f*r)},
			Velocity: engine3.Vec3{Y: round(ms + f*v*math.Cos(inc)), Z: round(f * v * math.Sin(inc))}}
	}
	return []SpatialBody{b(me, fe), b(mm, fm),
		{Mass: round(ms), Position: engine3.Vec3{X: round(ms - 1)}, Velocity: engine3.Vec3{Y: round(ms - 1)}}}
}
