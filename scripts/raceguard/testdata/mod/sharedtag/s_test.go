//go:build race || !race

package sharedtag

import "testing"

// A build tag both builds satisfy: the same source.
func TestShared(t *testing.T) {}
