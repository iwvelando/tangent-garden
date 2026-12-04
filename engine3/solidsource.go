package engine3

import (
	"fmt"
	"math"

	"tangentgarden/engine/expr"
)

// Patch is a surface study's analytic patch for consumers outside the
// engine, such as printable shells (physical/surface.go): X and its exact
// first and second partial derivatives at (u, v), over the study's domain,
// with what the chart says about the domain's edges.
//
//   - PeriodicU (PeriodicV): the kind's chart has period 2π in u (v) and
//     the domain spans exactly one period, so its first and last columns
//     (rows) are one curve of the surface, a seam. The ellipsoid, torus
//     and cylinder are periodic in u, the torus also in v, and the
//     helicoid–catenoid family only at the catenoid, θ = π/2 exactly.
//   - PoleMin (PoleMax): the row v = VMin (VMax) is one point of the
//     surface, an ellipsoid's pole at v = −π/2 (π/2), where X_u = 0.
//   - Flip: the study's normal is −X_u × X_v (SurfaceRequest.Reverse).
//
// The consumer decides closure and measures the seam; the engine only
// states what the chart is.
type Patch struct {
	At                     func(u, v float64) (x, xu, xv, xuu, xuv, xvv Vec3)
	UMin, UMax, VMin, VMax float64
	PeriodicU, PeriodicV   bool
	PoleMin, PoleMax       bool
	Flip                   bool
}

// onePeriod reports whether [lo, hi] spans 2π to within rounding.
func onePeriod(lo, hi float64) bool { return math.Abs(hi-lo-2*math.Pi) <= 1e-12 }

// atAngle reports whether v is the angle a to within rounding.
func atAngle(v, a float64) bool { return math.Abs(v-a) <= 1e-12 }

// PatchEvaluator validates a surface request's patch, as the study does,
// and returns it (see Patch). Its sampling, curves, offset and lighting
// are the study's own and ignored here.
func PatchEvaluator(q SurfaceRequest) (Patch, error) {
	if err := q.validatePatch(); err != nil {
		return Patch{}, err
	}
	p := Patch{At: q.patch, UMin: q.UMin, UMax: q.UMax, VMin: q.VMin, VMax: q.VMax, Flip: q.Reverse}
	switch q.Kind {
	case "ellipsoid":
		p.PeriodicU = onePeriod(q.UMin, q.UMax)
		p.PoleMin, p.PoleMax = atAngle(q.VMin, -math.Pi/2), atAngle(q.VMax, math.Pi/2)
	case "torus":
		p.PeriodicU, p.PeriodicV = onePeriod(q.UMin, q.UMax), onePeriod(q.VMin, q.VMax)
	case "cylinder":
		p.PeriodicU = onePeriod(q.UMin, q.UMax)
	case "helicoid-catenoid":
		p.PeriodicU = q.B == math.Pi/2 && onePeriod(q.UMin, q.UMax)
	}
	return p, nil
}

// ImplicitMesh meshes an implicit study's level set exactly as the
// notebook does, without its sections, for consumers outside the engine
// such as printable solids (physical/surface.go). It returns the mesh with
// its topology and diagnostics, and F − c, the field it was meshed from,
// which is NaN where F is not finite.
func ImplicitMesh(q ImplicitRequest) (*ImplicitResult, func(Vec3) float64, error) {
	q.Sections = SectionRequest{Normal: Vec3{0, 0, 1}}
	r, err := implicit(q)
	if err != nil {
		return nil, nil, err
	}
	f, _, err := expr.ParseSpatialFieldUses(q.F, q.A)
	if err != nil {
		return nil, nil, named("implicit.f", fmt.Errorf("F(x, y, z): %w", err))
	}
	c := q.Level
	return r.Implicit, func(p Vec3) float64 { return f(p.X, p.Y, p.Z, 0) - c }, nil
}
