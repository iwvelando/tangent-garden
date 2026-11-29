package engine3

// PathEvaluator returns a spatial study's base curve for consumers outside
// the engine, such as printable tubes (physical/path.go): position, first and second
// derivatives at t, whether that sample is valid, the domain, and whether
// the engine knows the curve to be closed (a torus knot, or a harmonic
// curve over whole periods). A parametric curve is never reported closed;
// its caller decides closure from the endpoints. Vector-field and pursuit
// paths are integrated by Compute and are refused here.
func PathEvaluator(c Request) (func(t float64) (r, v, a Vec3, ok bool), float64, float64, bool, error) {
	if c.Format == "field" || c.Format == "pursuit" {
		return nil, 0, 0, false, fieldErr("format", "a vector-field or pursuit path is integrated, not evaluated")
	}
	at, lo, hi, closed, err := compile(c, nil)
	if err != nil {
		return nil, 0, 0, false, err
	}
	return at, lo, hi, closed, nil
}
