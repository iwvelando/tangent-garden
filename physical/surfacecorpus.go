package physical

import (
	"math"

	"tangentgarden/engine3"
)

// SurfaceCase is one evidence case from the #548 research: a complete
// request, whether it validates under the X1-Carbon profile, and whether
// it is a fixture (a plain shape or boundary case, never offered as art)
// or a refusal (Refused: BuildSurfaceSolid refuses it by field).
type SurfaceCase struct {
	Name      string              `json:"name"`
	Label     string              `json:"label"`
	Detail    string              `json:"detail"`
	Request   SurfaceSolidRequest `json:"request"`
	Validated bool                `json:"validated"`
	Fixture   bool                `json:"fixture,omitempty"`
	Refused   bool                `json:"refused,omitempty"`
}

// SurfaceCorpus is the surface solids' evidence corpus: art first, then
// fixtures.
func SurfaceCorpus() []SurfaceCase {
	profile := DefaultProfiles()[0]
	patch := func(kind string, a, b, c, u0, u1, v0, v1 float64) SurfaceSource {
		return SurfaceSource{Kind: "patch", Patch: &engine3.SurfaceRequest{Kind: kind, A: a, B: b, C: c,
			UMin: u0, UMax: u1, VMin: v0, VMax: v1, USamples: 48, VSamples: 48, Curves: 8}}
	}
	level := func(f string, a, c float64, box engine3.Box, cells int) SurfaceSource {
		return SurfaceSource{Kind: "implicit", Implicit: &engine3.ImplicitRequest{F: f, A: a, Level: c, Box: box, Cells: cells}}
	}
	cube := func(r float64) engine3.Box {
		return engine3.Box{XMin: -r, XMax: r, YMin: -r, YMax: r, ZMin: -r, ZMax: r}
	}
	shell := func(src SurfaceSource, side string, t, size float64) SurfaceSolidRequest {
		return SurfaceSolidRequest{Version: SurfaceSettingsVersion, Source: src, Treatment: TreatmentShell, Side: side, Thickness: t, Size: size, Tolerance: 0.05, Profile: profile}
	}
	solid := func(src SurfaceSource, size, tol float64) SurfaceSolidRequest {
		return SurfaceSolidRequest{Version: SurfaceSettingsVersion, Source: src, Treatment: TreatmentSolid, Size: size, Tolerance: tol, Profile: profile}
	}
	// The art stands on bases the slicer joins, sunk 1.5 mm into them.
	on := func(kind string, q SurfaceSolidRequest) SurfaceSolidRequest {
		q.Base = &SurfaceBase{Kind: kind, Thickness: 2.4, Sink: 1.5, Margin: 4}
		return q
	}
	turned := func(q SurfaceSolidRequest) SurfaceSolidRequest {
		q.Orientation = OrientAuto
		return q
	}
	named := func(name string, q SurfaceSolidRequest) SurfaceSolidRequest {
		q.Source.Name = name
		return q
	}
	art := func(name, label, detail string, q SurfaceSolidRequest) SurfaceCase {
		return SurfaceCase{Name: name, Label: label, Detail: detail, Request: named(label, q), Validated: true}
	}
	fixture := func(name, label, detail string, q SurfaceSolidRequest, validated bool) SurfaceCase {
		return SurfaceCase{Name: name, Label: label, Detail: detail, Request: named(label, q), Validated: validated, Fixture: true}
	}
	pi := math.Pi
	doubleTorus := level("((x^2 + y^2)^2 - x^2 + y^2)^2 + z^2", 1, 0.02, engine3.Box{XMin: -1.3, XMax: 1.3, YMin: -0.7, YMax: 0.7, ZMin: -0.15, ZMax: 0.15}, 128)
	tanglecube := level("x^4 - 5*x^2 + y^4 - 5*y^2 + z^4 - 5*z^2", 1, -11.8, cube(2.6), 64)
	klein := level("(x^2 + y^2 + z^2 + 2*x - 1)*((x^2 + y^2 + z^2 - 2*x - 1)^2 - 8*z^2) + 16*y*z*(x^2 + y^2 + z^2 - 2*x - 1)", 1, 0, cube(3.2), 64)
	gyroid := level("sin(x)*cos(y) + sin(y)*cos(z) + sin(z)*cos(x)", 1, 0, cube(3), 48)
	drops504 := level("((x - a)^2 + y^2 + z^2) * ((x + a)^2 + y^2 + z^2)", 1, 1.25, engine3.Box{XMin: -1.6, XMax: 1.6, YMin: -0.8, YMax: 0.8, ZMin: -0.8, ZMax: 0.8}, 56)
	balls := level("((x - a)^2 + y^2 + z^2 - 1) * ((x + a)^2 + y^2 + z^2 - 1)", 1.03, 0, engine3.Box{XMin: -2.2, XMax: 2.2, YMin: -1.1, YMax: 1.1, ZMin: -1.1, ZMax: 1.1}, 96)
	sphere := patch("ellipsoid", 1, 1, 1, 0, 2*pi, -pi/2, pi/2)
	torus := patch("torus", 3, 1, 0, 0, 2*pi, 0, 2*pi)
	return []SurfaceCase{
		art("helicoid", "A helicoid staircase", "Two turns of the helicoid, a minimal sheet, as a 2 mm band on a disk", on(BaseDisk, shell(patch("helicoid-catenoid", 1, 0, 0, -2*pi, 2*pi, -1.8, 1.8), SideSymmetric, 2, 120))),
		art("catenoid", "A catenoid's throat", "The catenoid, welded at its seam, as a 2 mm band on a ring under its rim", on(BaseRing, shell(patch("helicoid-catenoid", 1, pi/2, 0, -pi, pi, -1.3, 1.3), SideSymmetric, 2, 100))),
		art("associate", "Midway from helicoid to catenoid", "The associate family at θ = π/4: one minimal sheet bent halfway between", on(BaseDisk, shell(patch("helicoid-catenoid", 1, pi/4, 0, -pi, pi, -1.2, 1.2), SideSymmetric, 2, 100))),
		art("coil", "A catenoid coiling past its seam", "Near the catenoid (θ = 1.35), one lap rises over the last, on a disk at its lowest corner", on(BaseDisk, shell(patch("helicoid-catenoid", 1, 1.35, 0, -1.2*pi, 1.2*pi, -0.5, 0.5), SideSymmetric, 2, 80))),
		art("monkey", "A monkey saddle", "z = k(x³ − 3xy²): three valleys and three ridges, as a 2.4 mm sheet, stood on the edge with the least overhang", on(BaseDisk, turned(shell(patch("monkey", 0.5, 0, 0, -1, 1, -1, 1), SideSymmetric, 2.4, 100)))),
		art("double-torus", "A double torus", "A genus-two level set, filled", solid(doubleTorus, 100, 0.15)),
		art("tanglecube", "The tanglecube", "A genus-five level set, filled, on a disk under each of its four lowest lobes", on(BaseDisk, solid(tanglecube, 80, 0.15))),
		// Plain shapes and boundary cases: evidence, not art.
		fixture("sphere", "Sphere", "A closed patch with a seam and two poles, filled: 4πR³/3", solid(sphere, 60, 0.05), true),
		fixture("sphere-shell", "Spherical shell", "Sealed, 3 mm inward: one declared void", shell(sphere, SideInward, 3, 80), true),
		fixture("torus", "Torus", "Two seams, filled: 2π²Rr²", solid(torus, 80, 0.05), true),
		fixture("torus-shell", "Toroidal shell", "Sealed, 2 mm outward", shell(torus, SideOutward, 2, 80), true),
		fixture("slab", "Slab", "A flat patch thickened: exact dimensions and volume", shell(patch("paraboloid", 0, 0, 0, -1, 1, -0.5, 0.5), SideSymmetric, 2.5, 60), true),
		fixture("bowl", "Spherical bowl", "A pole and an open rim", shell(patch("ellipsoid", 1, 1, 1, 0, 2*pi, -pi/2, -0.4), SideOutward, 2, 80), true),
		fixture("torus-fold", "Torus grown past its hole", "21 mm outward into a 20 mm bend: the offset folds", shell(torus, SideOutward, 21, 80), false),
		fixture("spindle", "Spindle torus", "R < r: the surface passes through itself", solid(patch("torus", 0.6, 1, 0, 0, 2*pi, 0, 2*pi), 60, 0.05), false),
		fixture("horn", "Horn torus", "R = r: the chart pinches to a point", solid(patch("torus", 1, 1, 0, 0, 2*pi, 0, 2*pi), 60, 0.05), false),
		fixture("narrow-hole", "Torus with a narrow hole", "The hole, 0.6 mm across, is below the printer's gap", solid(patch("torus", 1.02, 1, 0, 0, 2*pi, 0, 2*pi), 60, 0.05), false),
		fixture("coil-close", "Coil laps too close", "The laps' rims come within the printer's gap", shell(patch("helicoid-catenoid", 1, 1.35, 0, -1.2*pi, 1.2*pi, -0.65, 0.65), SideSymmetric, 2, 80), false),
		fixture("coil-through", "Coil laps crossing", "The laps pass through each other", shell(patch("helicoid-catenoid", 1, 1.35, 0, -1.2*pi, 1.2*pi, -0.7, 0.7), SideSymmetric, 2, 80), false),
		fixture("balls", "Two balls nearly touching", "0.89 mm apart, below the printer's gap", solid(balls, 60, 0.15), false),
		fixture("klein", "Klein bottle", "A level set that passes through itself", solid(klein, 80, 0.15), false),
		fixture("gyroid", "Gyroid, cut by its box", "An open sheet: no solid to fill", solid(gyroid, 80, 0.15), false),
		fixture("issue-504", "Two drops at the #504 level", "A regular sphere that #504 reported the mesher misreading as crossing a pole; were it misread, admission would leave it unresolved", solid(drops504, 60, 0.15), true),
	}
}
