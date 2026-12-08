package engine4

// Plan counts the points Compute would return for a root journey, by the
// code that admits it, and evaluates none: a noncircular path is certified
// and refined, which is what its count depends on, but never lifted. The
// count does not depend on the rotation angles. It refuses what Compute
// refuses, with the same error, and every other object, which has no plan.
func Plan(q Request) (int, error) {
	if q.Object != "root" {
		return 0, fieldErr("object", "only the root journey counts its points before drawing")
	}
	points := 0
	_, err := planRootJourney(q, Result{}, &points)
	return points, err
}
