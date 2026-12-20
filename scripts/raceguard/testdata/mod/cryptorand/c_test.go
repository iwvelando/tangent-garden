package cryptorand

import (
	"crypto/rand"
	"testing"
)

// crypto/rand reaches time.AfterFunc in another standard package.
func TestRead(t *testing.T) {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
}
