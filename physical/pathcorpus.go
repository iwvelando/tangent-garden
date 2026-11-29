package physical

import (
	"math"

	"tangentgarden/engine3"
	"tangentgarden/engine4"
)

// PathCorpus is the path solids' evidence corpus (#546): each case a
// complete request and whether it validates under the X1-Carbon profile.
func PathCorpus() []PathCase {
	profile := DefaultProfiles()[0]
	curve := func(x, y, z string, lo, hi float64) PathSource {
		return PathSource{Kind: "spatial", Spatial: &engine3.Request{Format: "parametric", Curve: engine3.Curve{X: x, Y: y, Z: z, Min: lo, Max: hi}}}
	}
	knot := func(p, q int) PathSource {
		return PathSource{Kind: "spatial", Spatial: &engine3.Request{Format: "torus", Radius: 2, Tube: 0.8, P: p, Q: q}}
	}
	fibers := func(n int, alpha float64, angles [6]float64) PathSource {
		return PathSource{Kind: "weave", Weave: &engine4.Request{Object: "weave", Mode: "stereo", Count: 1, Curves: n, Samples: 64, Clip: 4, Angles: angles,
			Weave: &engine4.WeaveParameters{Family: "fibers", Alpha: alpha, AlphaFrom: alpha, AlphaTo: alpha}}}
	}
	request := func(size, diameter float64, sources ...PathSource) PathSolidRequest {
		return PathSolidRequest{Version: PathSettingsVersion, Sources: sources, Policy: PolicyAuto, Size: size, Diameter: diameter,
			Clearance: 1, Tolerance: 0.02, Profile: profile}
	}
	withBase := func(q PathSolidRequest) PathSolidRequest {
		q.Base = &PathBase{Thickness: 3, Sink: q.Diameter / 4, Margin: 4}
		return q
	}
	joined := func(q PathSolidRequest) PathSolidRequest {
		q.Joints = [][2]int{{0, 1}}
		return q
	}
	latitudes := func(count, n int, alpha, spread float64, angles [6]float64) PathSource {
		src := fibers(n, alpha, angles)
		src.Weave.Count, src.Weave.Clip = count, 6
		src.Weave.Weave.Spread = spread
		return src
	}
	art := func(name, label, detail string, q PathSolidRequest) PathCase {
		return PathCase{Name: name, Label: label, Detail: detail, Request: q, Validated: true}
	}
	fixture := func(name, label, detail string, q PathSolidRequest, validated bool) PathCase {
		return PathCase{Name: name, Label: label, Detail: detail, Request: q, Validated: validated, Fixture: true}
	}
	return []PathCase{
		art("trefoil", "Trefoil", "The (2, 3) torus knot as one closed tube", request(100, 5, knot(2, 3))),
		art("cinquefoil", "Cinquefoil", "The (2, 5) torus knot", request(120, 4, knot(2, 5))),
		art("hopf-pair", "Two linked fibers", "Two Hopf fibers, linked once, printed apart", request(80, 3, fibers(2, math.Pi/4, [6]float64{0, 0, 0.5, 0, 0, 0}))),
		art("hopf-bouquet", "A Hopf bouquet", "Six fibers of one latitude, every pair linked", request(120, 3, fibers(6, math.Pi/4, [6]float64{0.3, 0, 0.5, 0, 0, 0}))),
		art("hopf-fibration", "Hopf fibration", "Five fibers on each of three nested tori: fifteen rings, every pair linked once", request(160, 2.5, latitudes(3, 5, math.Pi/4, 0.7, [6]float64{0.3, 0, 0.5, 0, 0, 0}))),
		// Plain shapes and boundary cases: evidence, not art.
		fixture("segment", "Straight segment", "An open path: a capsule with two hemispherical caps", request(60, 4, curve("t", "0", "0", 0, 1)), true),
		fixture("circle", "Circle", "A closed path: a torus", request(64, 4, curve("cos(t)", "sin(t)", "0", 0, 2*math.Pi)), true),
		fixture("trefoil-base", "Trefoil on a base", "The knot sunk into a disk", withBase(request(100, 5, knot(2, 3))), true),
		fixture("near-cusp", "Near cusp", "A bend tighter than the tube", request(60, 4, curve("t*t", "t*t*t", "0.3*t", -1, 1)), true),
		fixture("meeting", "Two paths that meet", "Crossing 2 mm apart, declared as a joint", joined(request(64, 4, curve("t", "0", "0", -1, 1), curve("0", "t", "(2/30)", -1, 1))), true),
		fixture("narrow-miss", "Two paths that narrowly miss", "Crossing with 0.5 mm between the tubes", request(64, 4, curve("t", "0", "0", -1, 1), curve("0", "t", "(4.5/30)", -1, 1)), false),
		fixture("unlinked-rings", "Two separate rings", "An intentionally disconnected pair", request(100, 4, curve("cos(t)-1.2", "sin(t)", "0", 0, 2*math.Pi), curve("cos(t)+1.2", "sin(t)", "0", 0, 2*math.Pi)), true),
		fixture("thick-trefoil", "Trefoil, too thick", "Its strands come within the clearance", request(60, 14, knot(2, 3)), false),
	}
}
