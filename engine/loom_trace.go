package engine

import "math"

// LoomPlane is how closely a tracing follows one of the loom's planes: no chord lies
// farther than Tolerance from its curve, in that plane's units, wherever it comes into
// the disk about Center; a Radius of 0 is the whole plane.
type LoomPlane struct {
	Tolerance float64
	Center    Vec
	Radius    float64
}

// LoomTracing is a drawing of the loom held to distances of its own, as a print is to
// millimeters (physical/diptych.go), where ComputeLoom holds each member to a share of
// its size. Steady, above 0, also bounds how far the source parameter runs ahead of an
// even pace along any chord, as a share of the member's interval.
type LoomTracing struct {
	Source, Image LoomPlane
	Steady        float64
}

// TraceLoom is ComputeLoom's drawing, with its members, gaps and budgets, refined as how
// says. Both planes have a point at every parameter returned.
func TraceLoom(q LoomRequest, how LoomTracing) (LoomResult, error) {
	for _, p := range []LoomPlane{how.Source, how.Image} {
		if !(p.Tolerance > 0) || !(p.Radius >= 0) || !p.Center.Valid() {
			return LoomResult{}, fieldErr("tolerance", "each plane needs a tolerance above 0")
		}
	}
	return computeLoom(q, loomLimits{LoomMaxPoints, LoomMaxEvaluations, LoomMaxDepth}, &how)
}

// holds says whether the chord from a to b follows its curve in this plane, by three
// points of the curve between them at even steps of the source parameter.
func (p LoomPlane) holds(a, b Vec, at [3]Vec, share, steady float64) bool {
	off := 0.0
	for _, x := range at {
		off = math.Max(off, plane.Distance(x, a, b))
	}
	if p.Radius > 0 && plane.Distance(p.Center, a, b) > p.Radius+4*off {
		return true // it stays outside
	}
	if off > p.Tolerance {
		return false
	}
	if d := b.Sub(a); steady > 0 && (d.X != 0 || d.Y != 0) {
		for k, x := range at {
			if along := x.Sub(a).Dot(d) / d.Dot(d); math.Abs(along-float64(k+1)/4)*share > steady {
				return false
			}
		}
	}
	return true
}

// LoomFollower finds corresponding points of a loom one at a time, as LoomPoint does.
type LoomFollower struct {
	q  LoomRequest
	of []loomCurve
}

// FollowLoom checks a request once, for many points.
func FollowLoom(q LoomRequest) (*LoomFollower, error) {
	of, err := q.sources()
	if err != nil {
		return nil, err
	}
	return &LoomFollower{q.prepared(), of}, nil
}

// Len is how many members the family has.
func (f *LoomFollower) Len() int { return len(f.of) }

// Member is a member's name and its interval of the source parameter.
func (f *LoomFollower) Member(id int) (name string, lo, hi float64) {
	return f.of[id].name, f.of[id].min, f.of[id].max
}

// At is member id's pair of points at t, nil where a plane has none.
func (f *LoomFollower) At(id int, t float64) LoomMarker { return f.q.marker(f.of[id], id, t) }
