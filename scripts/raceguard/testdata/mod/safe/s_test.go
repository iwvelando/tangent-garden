package safe

import (
	"fmt"
	"testing"
	"unsafe"
)

func TestSum(t *testing.T) {
	if Sum([]float64{1, 2}) != 3 {
		t.Fatal("sum")
	}
}

// unsafe's constants give checkptr nothing to check.
func TestSizeof(t *testing.T) { _ = unsafe.Sizeof(t) }

func ExampleSum() {
	fmt.Println(Sum([]float64{1, 2}))
	// Output: 3
}

// No output: Go does not run it, so -list does not list it.
func ExampleSum_silent() { Sum(nil) }

func FuzzSum(f *testing.F) {
	f.Add(1.0)
	f.Fuzz(func(t *testing.T, x float64) { Sum([]float64{x}) })
}
