package testinit

import "testing"

var hits int

func init() { go func() { hits++ }() }

func TestRead(t *testing.T) { hits++ }
