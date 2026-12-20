package collide

import "sync"

var hits int

type parallelBuild struct{}

func (parallelBuild) run() {
	var w sync.WaitGroup
	for range 2 {
		w.Go(func() { hits++ })
	}
	w.Wait()
}

type serialBuild struct{}

func (serialBuild) run() { hits++ }

type runner interface{ run() }
