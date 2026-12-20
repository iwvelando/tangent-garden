package aliasspawn

import (
	"sync"
	"testing"
)

var hits int

type Count = int

var hooks []func(Count)

func TestInstall(t *testing.T) {
	hooks = append(hooks, func(n int) { var w sync.WaitGroup; w.Go(func() { hits++ }); w.Wait() })
}

func TestChosen(t *testing.T) {
	for _, f := range hooks {
		f(1)
	}
}
