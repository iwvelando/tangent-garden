package engine3

import (
	"fmt"
	"slices"
)

// #586 research: the peak use of the budgets a result does not report,
// recorded as each computation runs, for the capacity report and bench
// (?research=586). Recording changes no result. Production never reads
// it, and nothing from this branch merges.
type Research586Peaks struct {
	// Grid edges (and refined lattice edges) searched for a crossing,
	// crossed or not, against maxImplicitCrossings.
	Crossings int `json:"crossings"`
	// Tetrahedra refinement held, against maxRefinedTetrahedra.
	RefinedTetrahedra int `json:"refinedTetrahedra"`
	// Tetrahedra meshed as crossings, against maxCrossingTetrahedra.
	CrossingTetrahedra int `json:"crossingTetrahedra"`
	// Section contours' crossings and points, against the planar contour
	// budget they share.
	SectionCrossings int `json:"sectionCrossings"`
	SectionPoints    int `json:"sectionPoints"`
	// A receiver's retained queues, traces and landings, in the bytes each
	// budget charges.
	QueueBytes   int `json:"queueBytes"`
	TraceBytes   int `json:"traceBytes"`
	LandingBytes int `json:"landingBytes"`
}

var research586 Research586Peaks

// Research586Reset clears the peaks; Research586Read returns them.
func Research586Reset()                 { research586 = Research586Peaks{} }
func Research586Read() Research586Peaks { return research586 }

func peak586(p *int, v int) {
	if v > *p {
		*p = v
	}
}

func (t *receiverTrace) note586() {
	if t == nil {
		return
	}
	peak586(&research586.QueueBytes, t.queues.bytes)
	peak586(&research586.TraceBytes, t.bytes)
	peak586(&research586.LandingBytes, t.landingBytes)
}

// The production ceilings the bench may change, and its candidates.
var maxCurveSamples586 = 2400

// Research586Caps sets #586's candidate ceilings for a research bench
// worker (?research=586). Each key takes only its production value or the
// listed candidates (about 1.5× and 2×), so the experiment stays bounded;
// absent keys return to production.
func Research586Caps(caps map[string]int) error {
	allowed := map[string][]int{
		"curveSamples":  {2400, 3600, 4800},
		"surfaceCells":  {14400, 21600, 28800},
		"surfaceAxis":   {240, 360},
		"implicitGrid":  {262144, 393216, 524288},
		"triangles":     {200000, 300000, 400000},
		"sections":      {24, 36, 48},
		"threads":       {32, 48, 64},
		"fanPoints":     {200000, 300000, 400000},
		"geodesicSteps": {200000, 300000, 400000},
		"receiverCells": {1 << 19, 3 << 18, 1 << 20},
		"traceBytes":    {16 << 20, 24 << 20, 32 << 20},
		"landingBytes":  {8 << 20, 12 << 20, 16 << 20},
		"queueBytes":    {8 << 20, 12 << 20, 16 << 20},
	}
	targets := map[string]*int{
		"curveSamples": &maxCurveSamples586, "surfaceCells": &maxSurfaceCells, "surfaceAxis": &maxSurfaceSamples,
		"implicitGrid": &maxImplicitGrid, "triangles": &maxImplicitTriangles, "sections": &maxSections,
		"threads": &maxGeodesicThreads, "fanPoints": &maxGeodesicPoints, "geodesicSteps": &maxGeodesicSteps,
		"receiverCells": &receiverCells, "traceBytes": &maxReceiverTraceBytes, "landingBytes": &maxReceiverLandingBytes,
		"queueBytes": &maxReceiverQueueBytes,
	}
	for k := range caps {
		if _, ok := allowed[k]; !ok {
			return fmt.Errorf("research cap %q is not a #586 candidate", k)
		}
	}
	for k, v := range caps {
		if !slices.Contains(allowed[k], v) {
			return fmt.Errorf("research cap %s must be one of %v", k, allowed[k])
		}
	}
	for k, values := range allowed {
		v, ok := caps[k]
		if !ok {
			v = values[0]
		}
		*targets[k] = v
	}
	return nil
}
