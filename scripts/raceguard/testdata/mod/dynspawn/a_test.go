package dynspawn

import (
	"fmt"
	"sync"
	"testing"
)

var hits int

type label struct{}

func (label) String() string { var w sync.WaitGroup; w.Go(func() { hits++ }); w.Wait(); return "x" }

var last any

func TestInstall(t *testing.T) { last = label{} }

func TestChosen(t *testing.T) { _ = fmt.Sprint(last) }
