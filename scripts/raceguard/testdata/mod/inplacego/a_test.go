package inplacego

import "testing"

var hits int

// Literals that run where they stand, each inside the last, the innermost
// starting work.
func nested() {
	defer func() {
		func() {
			func() {
				func() {
					func() {
						go func() { hits++ }()
					}()
				}()
			}()
		}()
	}()
}

func TestChosen(t *testing.T) { hits++ }
