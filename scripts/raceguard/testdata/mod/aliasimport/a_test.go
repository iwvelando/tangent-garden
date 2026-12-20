package aliasimport

import (
	"testing"

	"fixture/ptralias"
)

var x int

func TestImported(t *testing.T) { _ = ptralias.P(&x) }

// ptralias's own Sizeof is a constant: nothing for checkptr.
func TestSizeOnly(t *testing.T) { _ = ptralias.Size() }
