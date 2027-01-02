package engine3

import "math"

// Ribbon is a framed study's ribbon r + uD, |u| ≤ w, for consumers outside
// the engine such as printable solids (physical/ribbon.go): the surface at
// any (t, u) with its derivatives, from the very frame the notebook draws,
// its twist and its closure included. Flip is set as the drawing shades it,
// with the normal D × X_t.
//
// Closed says that the curve returns, heading the way it started, with its
// frame unbroken. An expression curve's ends decide it, as they do for a
// printed tube: the notebook never calls one closed, so it neither marks its
// seam nor spreads a correction along it. Seam is then
// the signed angle about T, in (−π, π], from D at the start to D carried
// round to the same point: 0 where the strip meets itself, ±π where it meets
// itself turned over, and anything else where it does not meet itself. The
// engine states the angle; the consumer decides what may be joined.
// Holonomy and Correction are the frame's own (see FrameResult), and Length
// the curve's.
type Ribbon struct {
	Patch
	Closed                             bool
	Seam, Holonomy, Correction, Length float64
	Twist                              float64
}

type ribbonAt struct {
	at     func(t, u float64) ruledSample
	lo, hi float64
}

// RibbonEvaluator validates a framed study as the notebook does and returns
// its ribbon. A ribbon the curve or its frame breaks is refused: a strip
// with a gap in it is several, and none of them is the one drawn. So is a
// trajectory's or a pursuer's, whose evaluator answers only at samples.
func RibbonEvaluator(c Request) (Ribbon, error) {
	if c.Construction != "framed" {
		return Ribbon{}, fieldErr("construction", "only a framed study has a ribbon")
	}
	if !(c.Frame.Width > 0) {
		return Ribbon{}, fieldErr("frame.width", "give the ribbon a width")
	}
	if c.Format == "field" || c.Format == "pursuit" {
		return Ribbon{}, fieldErr("format", "a trajectory is known at its samples alone, so its ribbon has no shape between them to print")
	}
	var source ribbonAt
	c.ribbonAt = &source
	c.AllPaths, c.Adaptive, c.Shadow, c.Probe, c.SurfaceProbe = false, false, nil, nil, nil
	c.Diagnostics, c.SurfaceDiagnostics, c.Frame.Strands = false, false, 0
	out, err := Compute(c)
	if err != nil {
		return Ribbon{}, err
	}
	f := out.Frame
	if f.Pieces != 1 || out.Omitted > 0 {
		return Ribbon{}, fieldErr("curve", "the curve or its frame breaks along the way, so the ribbon is not one strip")
	}
	r := Ribbon{Closed: f.Closed, Holonomy: f.Holonomy, Correction: f.Correction, Length: f.Length, Twist: c.Frame.Twist}
	r.Patch = Patch{UMin: source.lo, UMax: source.hi, VMin: -c.Frame.Width, VMax: c.Frame.Width, Flip: true,
		At: func(t, u float64) (x, xt, xu, xtt, xtu, xuu Vec3) {
			s := source.at(t, u)
			if !s.Point {
				nan := Vec3{math.NaN(), math.NaN(), math.NaN()}
				return nan, nan, nan, nan, nan, nan
			}
			return s.X, s.St, s.Su, s.Stt, s.Stu, Vec3{}
		}}
	a, ta, da, _, _, _ := r.At(r.UMin, 0)
	b, tb, db, _, _, _ := r.At(r.UMax, 0)
	if !r.Closed && b.sub(a).norm() <= 1e-9*f.Length && ta.norm() > 0 && tb.norm() > 0 && ta.unit().dot(tb.unit()) > 1-1e-9 {
		r.Closed = true
	}
	if r.Closed {
		if r.Seam = math.Atan2(da.cross(db).dot(ta.unit()), da.dot(db)); math.Abs(r.Seam) <= 1e-9 {
			r.Seam = 0
		}
	}
	return r, nil
}
