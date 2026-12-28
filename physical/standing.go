package physical

import (
	"math"
	"slices"
)

// standing is a source whose lines each stand on a landing of their own: a
// shrinking loop's outlines at their times (history.go), or a field's levels at
// their values (implicit.go).
type standing interface {
	// paths are its lines, and values what each stands for, its place up the climb
	// among heights.
	paths() []planarPath
	values() []float64
	heights() []float64
	climb() *Climb
	landings() *climbLevels
	// fills says whether it stands as terraces, whose plan and tiers grid makes and
	// whose climb filled reports.
	fills() bool
	grid(p Plan, h, cap float64, lim Limits) (*Grid, []int16, error)
	filled(m *Mesh, framed bool) *ClimbReport
	// uncertain is how far a terrace's edge may lie from the source's own, and
	// budget how far a line may be simplified, in millimeters.
	uncertain() float64
	budget(tolerance, err float64) float64
	// attach adds its report to the climb's; record is what the package says of it.
	attach(r *ClimbReport)
	record() map[string]any
	// rename names a climb's field as the request has it.
	rename(err error) error
}

// halfBudget is what of the tolerance a line's own error leaves for simplifying it,
// up to the half every relief's lines have, and at least a tenth.
func halfBudget(tolerance, err float64) float64 {
	return math.Max(tolerance/10, math.Min(tolerance/2, tolerance-err))
}

// onFaces reports landings that fill as terraces, from the solid's own faces: what
// shows of each, and the upright walls between them.
func (l *climbLevels) onFaces(m *Mesh, framed bool) *ClimbReport {
	n := len(l.tops)
	r := &ClimbReport{Low: l.tops[0], High: l.tops[n-1], Regions: n, Levels: n, FloorLayer: l.floor}
	if framed {
		r.Regions++
		r.Roles = append(r.Roles, ClimbRole{"frame", l.tops[0], l.tops[0]})
	}
	area := make([]float64, n)
	for i := 0; i < len(m.T); i += 3 {
		a, b, c := m.vertex(m.T[i]), m.vertex(m.T[i+1]), m.vertex(m.T[i+2])
		nx := (b[1]-a[1])*(c[2]-a[2]) - (b[2]-a[2])*(c[1]-a[1])
		ny := (b[2]-a[2])*(c[0]-a[0]) - (b[0]-a[0])*(c[2]-a[2])
		nz := (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])
		if nx == 0 && ny == 0 {
			if k := slices.Index(l.tops, a[2]); k >= 0 && nz > 0 {
				area[k] += nz / 2
			}
		} else if min(a[2], b[2], c[2]) >= l.tops[0] {
			r.Walls += math.Hypot(nx, ny) / 2
		}
	}
	below := l.floor
	for k, z := range l.tops {
		r.Landings = append(r.Landings, ClimbLanding{From: k + 1, To: k + 1, Asked: [2]float64{l.asked[k], l.asked[k]}, Top: z, First: below + 1, Layer: l.layer[k], Area: area[k]})
		below = l.layer[k]
	}
	return r
}
