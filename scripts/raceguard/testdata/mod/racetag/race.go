//go:build race

package racetag

var hits int

// Only the race build spawns.
func work() { go func() { hits++ }() }
