package fuzz

import "testing"

func FuzzSpread(f *testing.F) { f.Fuzz(func(t *testing.T, b []byte) { t.Parallel() }) }
