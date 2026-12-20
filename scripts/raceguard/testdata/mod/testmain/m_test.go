package testmain

import (
	"os"
	"testing"
)

var hits int

func TestMain(m *testing.M) {
	go func() { hits++ }()
	os.Exit(m.Run())
}

func TestRead(t *testing.T) { hits++ }
