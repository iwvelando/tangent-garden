package subject

import (
	"testing"

	"fixture/batch"
)

// batch is imported by this test alone.
func TestBatch(t *testing.T) {
	hits := 0
	batch.Batch(func() { hits++ })
}
