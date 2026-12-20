package reflectset

import (
	"reflect"
	"testing"
)

var hits int

func spread() { go func() { hits++ }() }
func quiet()  {}

type holder struct{ F func() }

var shared = holder{F: quiet}

// Reflection stores a function no assignment shows.
func TestInstall(t *testing.T) {
	reflect.ValueOf(&shared).Elem().Field(0).Set(reflect.ValueOf(spread))
}

func TestChosen(t *testing.T) { shared.F() }
