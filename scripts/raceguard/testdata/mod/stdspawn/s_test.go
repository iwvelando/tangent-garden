package stdspawn

import (
	"context"
	"iter"
	"os/exec"
	"reflect"
	"runtime"
	"sync"
	"testing"
	"time"
)

var hits int

func TestTimeAfterFunc(t *testing.T) {
	stop := time.AfterFunc(time.Hour, func() { hits++ })
	stop.Stop()
}

func TestContextAfterFunc(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	stop := context.AfterFunc(ctx, func() { hits++ })
	stop()
}

func TestContextWithCancel(t *testing.T) {
	_, cancel := context.WithCancel(t.Context())
	cancel()
}

func TestExec(t *testing.T) { _ = exec.Command("true").Run() }

type launch interface{ Go(func()) }

func fire(l launch) { l.Go(func() { hits++ }) }

// WaitGroup.Go through an interface of the test's own.
func TestWaitGroupThroughInterface(t *testing.T) {
	var w sync.WaitGroup
	fire(&w)
	w.Wait()
}

func TestReflectiveCall(t *testing.T) {
	var w sync.WaitGroup
	m := reflect.ValueOf(&w).MethodByName("Go")
	m.Call([]reflect.Value{reflect.ValueOf(func() { hits++ })})
	w.Wait()
}

func TestPull(t *testing.T) {
	next, stop := iter.Pull(func(yield func(int) bool) { yield(1) })
	next()
	stop()
}

func TestFinalizer(t *testing.T) {
	x := new(int)
	runtime.SetFinalizer(x, func(*int) { hits++ })
}

// A testing function the guard has not reviewed.
func TestUnreviewedTesting(t *testing.T) {
	_ = testing.Benchmark(func(b *testing.B) {})
}

// Reviewed testing calls a serial test may make.
func TestSerialTesting(t *testing.T) {
	t.Helper()
	t.Cleanup(func() {})
	t.Run("sub", func(t *testing.T) { t.Log("x") })
	_ = testing.Short()
	_ = t.TempDir()
}
