//go:build !race

package paired

import "testing"

// The same name, another body: the native pass runs other code.
func TestChosen(t *testing.T) {}
