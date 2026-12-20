package pairedhelper

import "testing"

// One test, but a helper the race build replaces.
func TestWork(t *testing.T) { _ = Work() }
