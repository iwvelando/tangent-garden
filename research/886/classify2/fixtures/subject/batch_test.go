package subject

import (
	"testing"

	"tangentgarden/fixture"
)

func TestBatch(t *testing.T) {
	hits := 0
	fixture.Batch(func() { hits++ })
}
