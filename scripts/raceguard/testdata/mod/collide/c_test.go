package collide

import "testing"

func TestSerial(t *testing.T)        { serialBuild{}.run() }
func TestParallelBuild(t *testing.T) { parallelBuild{}.run() }

// Through the interface, either method can run.
func TestThroughInterface(t *testing.T) {
	var r runner = serialBuild{}
	r.run()
}
