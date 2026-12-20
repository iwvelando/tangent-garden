package fixture

import "sync"

func Batch(f func()) {
	var w sync.WaitGroup
	for range 2 {
		w.Go(f)
	}
	w.Wait()
}
