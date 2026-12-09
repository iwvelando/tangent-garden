package threebody

import (
	"math"

	"tangentgarden/engine3"
)

// SpatialCase is one spatial reference configuration, in the planar
// fixture units: G = 1, total mass 1, and the body farthest from the
// center of mass at distance 1 (for a case derived from a planar one, the
// planar case's scale). Planar names the planar case it is derived from,
// when it is. The classifications are separate, as for Case, and Observed
// gives the WASM build's numbers. An embedded case is its planar case at
// z = 0, unchanged, whose history is the planar history.
type SpatialCase struct {
	Name        string        `json:"name"`
	Title       string        `json:"title"`
	Source      string        `json:"source"`
	Planar      string        `json:"planar,omitempty"`
	Embedded    bool          `json:"embedded,omitempty"`
	Bodies      []SpatialBody `json:"bodies"`
	Duration    float64       `json:"duration"`
	Periodicity string        `json:"periodicity"`
	Stability   string        `json:"stability"`
	Observed    string        `json:"observed"`
	Agreement   []Agreement   `json:"agreement,omitempty"`
}

func vec3(a [3]float64) engine3.Vec3 { return engine3.Vec3{X: a[0], Y: a[1], Z: a[2]} }

// inclinedTriple is an inner circular binary of two bodies of mass
// (1 − m3)/2 at separation ain in the xy plane, and a third body of mass m3
// on a circular orbit of radius aout about the binary's center, inclined
// by inc about the x axis and starting a quarter turn past the node. The
// center of mass is at rest at the origin; the third body starts at
// distance (1 − m3)·aout from it.
func inclinedTriple(m3, ain, aout, inc float64) []SpatialBody {
	mi := 1 - m3
	r := [3]float64{ain, 0, 0}
	v := [3]float64{0, math.Sqrt(mi / ain), 0}
	R := [3]float64{0, aout * math.Cos(inc), aout * math.Sin(inc)}
	V := [3]float64{-math.Sqrt(1 / aout), 0, 0}
	at := func(c, rel [3]float64, f float64) [3]float64 {
		return [3]float64{c[0] + f*rel[0], c[1] + f*rel[1], c[2] + f*rel[2]}
	}
	B, BV := at([3]float64{}, R, -m3), at([3]float64{}, V, -m3)
	return []SpatialBody{
		{Mass: mi / 2, Position: vec3(at(B, r, -0.5)), Velocity: vec3(at(BV, v, -0.5))},
		{Mass: mi / 2, Position: vec3(at(B, r, 0.5)), Velocity: vec3(at(BV, v, 0.5))},
		{Mass: m3, Position: vec3(at([3]float64{}, R, mi)), Velocity: vec3(at([3]float64{}, V, mi))},
	}
}

// SpatialCorpus is the spatial reference configurations: each nonplanar
// case starts from positions and velocities about the center of mass that
// span all three dimensions, so its angular momentum is not zero (three
// bodies with none move in one plane). The last is the planar figure-eight
// embedded at z = 0, the planar reference.
func SpatialCorpus() []SpatialCase {
	var cases []SpatialCase

	cases = append(cases, SpatialCase{
		Name: "inclined-triple", Title: "An inclined triple",
		Source:      "constructed: an inner circular binary 0.3 + 0.3 at separation 0.5, a third body of 0.4 on a circular orbit of radius 1/0.6 about it, inclined by 60°; Kozai (1962), Lidov (1962); Mardling and Aarseth (2001)",
		Bodies:      inclinedTriple(0.4, 0.5, 1/0.6, math.Pi/3),
		Duration:    100,
		Periodicity: "not known to be periodic",
		Stability:   "regular by the empirical Mardling–Aarseth criterion with its inclination factor (outer to inner separation 3.33 against 3.09), not proven",
		Observed:    "over 100 time units the history stays within 3·10⁻⁸ of an independent high-precision reference, and within 10⁻³ until 1,401; the inner binary's eccentricity rises from 0 to 0.70 while the mutual inclination falls from 60° to 48°, then both return, the exchange Kozai–Lidov theory describes for strongly hierarchical triples (this one is not, so the theory is qualitative here)",
		Agreement:   []Agreement{{3e-8, 100}, {1e-6, 713}, {3e-5, 1000}, {1e-3, 1401}},
	})

	eight := embed(caseNamed("figure-eight").Bodies)
	eight[0].Velocity.Z, eight[1].Velocity.Z = 0.03, -0.03
	cases = append(cases, SpatialCase{
		Name: "twisted-eight", Title: "A twisted figure-eight",
		Source:      "the figure-eight, bodies 1 and 2 given vertical velocities +0.03 and −0.03",
		Planar:      "figure-eight",
		Bodies:      eight,
		Duration:    100,
		Periodicity: "not known to be periodic",
		Stability:   "unknown: the figure-eight's planar stability says nothing about perturbations out of its plane",
		Observed:    "over 100 time units the history stays within 5·10⁻⁹ of an independent high-precision reference, and within 10⁻³ until 10,000; the dance keeps its eight while its plane tips, the bodies reaching 1.03 from the starting plane by then",
		Agreement:   []Agreement{{5e-9, 100}, {4e-7, 1000}, {1e-6, 1485}, {1e-3, 10000}},
	})

	burrau := embed(caseNamed("pythagorean").Bodies)
	const lift = 0.1
	burrau[0].Velocity.Z = lift
	back := burrau[0].Mass * lift / (burrau[1].Mass + burrau[2].Mass)
	burrau[1].Velocity.Z, burrau[2].Velocity.Z = -back, -back
	cases = append(cases, SpatialCase{
		Name: "spatial-pythagorean", Title: "Burrau's problem, lifted",
		Source:      "Burrau's problem, body 1 given a vertical velocity of 0.1 and bodies 2 and 3 together the opposite momentum",
		Planar:      "pythagorean",
		Bodies:      burrau,
		Duration:    caseNamed("pythagorean").Duration,
		Periodicity: "not periodic",
		Stability:   "unstable: it disintegrates",
		Observed:    "the history stays within 10⁻⁶ of an independent high-precision reference until t = 21.6 and within 10⁻³ until t = 35.8, and leaves every plane by 0.63 within the first 17; unlike the planar problem, its outcome is not reproducible: under perturbations of 10⁻¹³ the reference has body 1 gone by t = 100 in five of nine runs and no body gone in the others",
		Agreement:   []Agreement{{1e-6, 21.6}, {1e-3, 35.8}},
	})

	// Long histories, which show what 100 time units do not: a circular or
	// eccentric pair and a light body on an orbit tilted across its plane,
	// and the Earth, the Moon and the Sun.
	cases = append(cases, SpatialCase{
		Name: "woven-shell", Title: "A woven shell",
		Source: "constructed: a light body about a circular pair, its orbit tilted by 1.2 radians",
		Bodies: []SpatialBody{
			{Mass: 0.48, Position: engine3.Vec3{X: -0.175, Y: -0.019132, Z: -0.049212}, Velocity: engine3.Vec3{X: 0.033029, Y: -0.828079}},
			{Mass: 0.48, Position: engine3.Vec3{X: 0.175, Y: -0.019132, Z: -0.049212}, Velocity: engine3.Vec3{X: 0.033029, Y: 0.828079}},
			{Mass: 0.04, Position: engine3.Vec3{Y: 0.45918, Z: 1.18108}, Velocity: engine3.Vec3{X: -0.792694}},
		},
		Duration:    600,
		Periodicity: "not known to be periodic",
		Stability:   "regular by the empirical Mardling–Aarseth criterion with its inclination factor (nearest outer to inner separation 3.1 against 2.7), not proven",
		Observed:    "the history stays within 10⁻⁶ of an independent high-precision reference until t = 471, within 10⁻⁵ until 1,000 and within 10⁻³ until 10,000",
		Agreement:   []Agreement{{1e-6, 471}, {1e-5, 1000}, {1e-3, 10000}},
	})
	cases = append(cases, SpatialCase{
		Name: "polar-shell", Title: "A shell over the poles",
		Source: "constructed: a light body crossing over the poles of an eccentric pair",
		Bodies: []SpatialBody{
			{Mass: 0.495, Position: engine3.Vec3{X: -0.2625, Z: -0.013}, Velocity: engine3.Vec3{X: 0.008771, Y: -0.485504}},
			{Mass: 0.495, Position: engine3.Vec3{X: 0.2625, Z: -0.013}, Velocity: engine3.Vec3{X: 0.008771, Y: 0.485504}},
			{Mass: 0.01, Position: engine3.Vec3{Z: 1.287}, Velocity: engine3.Vec3{X: -0.868287}},
		},
		Duration:    900,
		Periodicity: "not known to be periodic",
		Stability:   "regular by the empirical Mardling–Aarseth criterion with its inclination factor (outer to inner separation 3.7 against 2.4), not proven",
		Observed:    "the history stays within 10⁻⁶ of an independent high-precision reference until t = 656, within 10⁻⁵ until 1,000 and within 10⁻³ until 10,000",
		Agreement:   []Agreement{{1e-6, 656}, {1e-5, 1000}, {1e-3, 10000}},
	})
	cases = append(cases, SpatialCase{
		Name: "earth-moon-sun", Title: "The Earth, the Moon and the Sun",
		Source: "the Earth (body 1) on a circle of radius 1 about the Sun (body 3) and the Moon (body 2) about the Earth, at their mean mass ratios, distance, eccentricity (0.0549) and inclination (5.145°); a year is 2π",
		Bodies: []SpatialBody{
			{Mass: 3e-6, Position: engine3.Vec3{X: 0.999967371}, Velocity: engine3.Vec3{Y: 0.99955628, Z: -3.9679e-5}},
			{Mass: 3.7e-8, Position: engine3.Vec3{X: 1.002396278}, Velocity: engine3.Vec3{Y: 1.035728009, Z: 0.0032172}},
			{Mass: 0.999996963, Position: engine3.Vec3{X: -3.037e-6}, Velocity: engine3.Vec3{Y: -3.037e-6}},
		},
		Duration:    240,
		Periodicity: "not known to be periodic",
		Stability:   "regular over the times integrated, not proven",
		Observed:    "the history stays within 10⁻⁶ of an independent high-precision reference until t = 236 (37 years), within 10⁻⁵ until 745 and within 10⁻³ until 2,000, the longest compared; its ellipse turns all the way around in 9.0 years and its tilt in 18.8, as the real Moon's do in 8.9 and 18.6",
		Agreement:   []Agreement{{1e-6, 236}, {1e-5, 745}, {1e-3, 2000}},
	})

	planar := caseNamed("figure-eight")
	cases = append(cases, SpatialCase{
		Name: "figure-eight-in-plane", Title: "The figure-eight, in its plane",
		Source:      planar.Source,
		Planar:      planar.Name,
		Embedded:    true,
		Bodies:      embed(planar.Bodies),
		Duration:    planar.Duration,
		Periodicity: planar.Periodicity,
		Stability:   planar.Stability,
		Observed:    "its history is the planar study's bit for bit: every z and z velocity stays exactly 0, so it never leaves its plane",
		Agreement:   planar.Agreement,
	})
	return cases
}

func spatialCaseNamed(name string) SpatialCase {
	for _, c := range SpatialCorpus() {
		if c.Name == name {
			return c
		}
	}
	panic("no spatial case " + name)
}

// embed places a planar configuration in space at z = 0.
func embed(bs []Body) []SpatialBody {
	out := make([]SpatialBody, len(bs))
	for i, b := range bs {
		out[i] = SpatialBody{Mass: b.Mass,
			Position: engine3.Vec3{X: b.Position.X, Y: b.Position.Y},
			Velocity: engine3.Vec3{X: b.Velocity.X, Y: b.Velocity.Y}}
	}
	return out
}
