package unsafealias

import "testing"

func TestP(t *testing.T) { x := 1; _ = P(&x) }
