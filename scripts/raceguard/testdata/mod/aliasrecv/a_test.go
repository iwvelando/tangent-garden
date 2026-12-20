package aliasrecv

import (
	"fmt"
	"sync"
	"testing"
)

var hits int

type quiet struct{}
type also = quiet
type pointer = *loud
type loud struct{}
type shrill struct{}
type third = shrill

// Methods of quiet, loud and shrill, declared through other names for them.
func (also) String() string    { spread(); return "" }
func (pointer) String() string { spread(); return "" }
func (*third) String() string  { spread(); return "" }

func spread() {
	var w sync.WaitGroup
	w.Go(func() { hits++ })
	hits++
	w.Wait()
}

func TestChosen(t *testing.T)  { _ = fmt.Sprint(quiet{}) }
func TestPointer(t *testing.T) { _ = fmt.Sprint(&loud{}) }
func TestThird(t *testing.T)   { _ = fmt.Sprint(&shrill{}) }
