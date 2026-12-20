package stdvalue

import (
	"fmt"
	"os/exec"
	"testing"
)

// A value whose methods can start goroutines, handed to the standard
// library, which may call any of them through an interface. The test
// calls nothing that spawns itself.
func TestHoldCmd(t *testing.T) {
	var c exec.Cmd
	_ = fmt.Sprint(&c)
}
