package witness

import "sync"

// E1: an unsynchronized statistic, the pattern of an unguarded memo.
var calls int

func Compute() int { calls++; return calls }

// E3: WaitGroup.Go, which has no go statement.
func Build() {
	var w sync.WaitGroup
	for range 2 {
		w.Go(func() { calls++ })
	}
	w.Wait()
}
