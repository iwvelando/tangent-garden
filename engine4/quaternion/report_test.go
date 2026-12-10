package quaternion

import (
	"os"
	"runtime"
	"strconv"
	"testing"
	"time"
)

// TestReport prints the research measurements: per case and grid, the
// samples by class, attempts, shell size and topology, and native time and
// memory. QUATERNION_REPORT=1 runs it.
func TestReport(t *testing.T) {
	if os.Getenv("QUATERNION_REPORT") == "" {
		t.Skip("QUATERNION_REPORT=1 runs the research report")
	}
	cases := []struct {
		name  string
		c     Quat
		level float64
	}{
		{"cardioid -0.2+0.6i", Quat{-0.2, 0.6, 0, 0}, 8},
		{"rabbit", Quat{-0.122561, 0.744862, 0, 0}, 8},
		{"bourke 4D", Quat{-0.291, -0.399, 0.339, 0.437}, 8},
		{"parabolic 0.25", Quat{0.25, 0, 0, 0}, 8},
		{"dendrite i", Quat{0, 1, 0, 0}, 8},
		{"basilica -1", Quat{-1, 0, 0, 0}, 8},
	}
	solve, _ := strconv.Atoi(os.Getenv("QUATERNION_SOLVE"))
	level, _ := strconv.ParseFloat(os.Getenv("QUATERNION_LEVEL"), 64)
	for _, cells := range []int{32, 48, 64} {
		for _, tc := range cases {
			if level > 0 {
				tc.level = level
			}
			q := Request{C: tc.c, Window: 1.6, Cells: cells, Cap: 256, Level: tc.level, Budget: MaxBudget, Sections: 1, Solve: solve}
			var before, after runtime.MemStats
			runtime.GC()
			runtime.ReadMemStats(&before)
			start := time.Now()
			s, err := Compute(q)
			took := time.Since(start)
			runtime.ReadMemStats(&after)
			if err != nil {
				t.Fatal(err)
			}
			closed := 0
			for _, c := range s.Shell.Components {
				if c.Closed {
					closed++
				}
			}
			t.Logf("%3d³ %-20s %7.1f ms %6.1f MB  attempts %9d solving %9d  esc %6d (within %6d) int %6d und %6d prec %4d pend %d  tri %7d pieces %4d closed %4d cut %d open %d trap %v",
				cells, tc.name, float64(took.Microseconds())/1000, float64(after.TotalAlloc-before.TotalAlloc)/1e6, s.Counts.Attempts, s.Counts.Solving,
				s.Counts.Escaped, s.Counts.Within, s.Counts.Interior, s.Counts.Undecided, s.Counts.Precision, s.Counts.Pending,
				len(s.Shell.Triangles)/3, len(s.Shell.Components), closed, len(s.Shell.Cut)/2, len(s.Shell.Open)/2, s.Trap != nil)
		}
	}
}
