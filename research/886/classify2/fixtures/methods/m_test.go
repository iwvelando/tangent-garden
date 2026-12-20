package methods

import "testing"

func TestParallelBuild(t *testing.T) { parallelBuild{}.run() }
func TestSerial(t *testing.T)        { serialBuild{}.run() }
