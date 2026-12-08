package engine4

import (
	"fmt"
	"slices"
)

// #586 research: the planned uses of the 4D budgets a result does not
// report, recorded as each computation runs, for the capacity report and
// bench (?research=586). Recording changes no result. Production never
// reads it, and nothing from this branch merges.
type Research586Peaks struct {
	// The points an object's own budget check counts against maxPoints
	// (65,536), before it draws.
	Planned int `json:"planned"`
	// A curved family's curves, against maxCurves (512).
	Curves int `json:"curves"`
	// A root path's certification evaluations, against rootCertifyBudget.
	Certify int `json:"certify"`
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

var maxPairedFibers586 = 32

// Research586Caps sets #586's candidate 4D ceilings for a research bench
// worker: the shared point budget and the paired view's fibers, each its
// production value or about 1.5× or 2×.
func Research586Caps(points, fibers int) error {
	if !slices.Contains([]int{65536, 98304, 131072}, points) {
		return fmt.Errorf("research points must be 65,536, 98,304 or 131,072")
	}
	if !slices.Contains([]int{32, 48, 64}, fibers) {
		return fmt.Errorf("research fibers must be 32, 48 or 64")
	}
	maxPoints, maxPairedFibers586 = points, fibers
	return nil
}
