//go:build race

package physical

// raceDetector reports a race-instrumented test binary. The physical
// package runs on one goroutine, so its heaviest single builds teach the
// race pass nothing and only cost it time.
const raceDetector = true
