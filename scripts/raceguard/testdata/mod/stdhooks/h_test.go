package stdhooks

import (
	"testing"
	"time"
)

// Standard functions kept in a slice, where no variable's sources say
// which: a call through it may be any of their signature.
var hooks []func(time.Duration, func()) *time.Timer

func TestStore(t *testing.T) { hooks = append(hooks, time.AfterFunc) }

func TestCall(t *testing.T) {
	if len(hooks) > 0 {
		hooks[0](time.Hour, func() {}).Stop()
	}
}
