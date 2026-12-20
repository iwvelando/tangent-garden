// Command raceguard proves which Go test targets may skip the race pass.
//
// Race detection can report something only where two goroutines touch the
// same memory, or where checkptr checks unsafe code. A target recorded in
// scripts/go-race-exempt.json runs in the native pass alone, but only when
// this guard derives, from the current source and on every run, that
// nothing the target, its package's init functions, initializers or
// TestMain can reach starts a goroutine, calls t.Parallel or uses unsafe;
// and that whatever else in its package's tests starts work beside a test
// is reviewed as joining it before that test ends. Any invalidation or
// uncertainty is a problem: the guard exits 1, and scripts/go-race.mjs
// runs nothing. It never widens the race pass by itself.
//
//	go run ./scripts/raceguard [-record file] [packages]
//
// It prints a JSON report: each package's targets (found in its test
// files, independently of `go test -list`), its proved exemptions, its
// top-level parallel group and its concurrent targets, and the problems.
// With no packages it analyzes ./... and also fails on records of packages
// Go does not list.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"strings"
)

func main() {
	recordFile := flag.String("record", "scripts/go-race-exempt.json", "the reviewed record of exemptions and joins")
	dir := flag.String("C", ".", "the module directory")
	flag.Parse()
	patterns := flag.Args()
	whole := len(patterns) == 0
	if whole {
		patterns = []string{"./..."}
	}
	rep, err := run(*dir, patterns, *recordFile, whole)
	if err != nil {
		fmt.Fprintln(os.Stderr, "raceguard:", err)
		os.Exit(1)
	}
	out, _ := json.MarshalIndent(rep, "", "  ")
	fmt.Println(string(out))
	if len(rep.Problems) > 0 {
		fmt.Fprintf(os.Stderr, "raceguard: %d problem(s):\n", len(rep.Problems))
		for _, p := range rep.Problems {
			fmt.Fprintln(os.Stderr, "  "+p)
		}
		os.Exit(1)
	}
}

func run(dir string, patterns []string, recordFile string, whole bool) (*report, error) {
	rec, err := readRecord(recordFile)
	if err != nil {
		return nil, err
	}
	if flags := os.Getenv("GOFLAGS"); strings.Contains(flags, "-overlay") {
		return nil, fmt.Errorf("GOFLAGS sets -overlay, whose files the guard would not read")
	}
	return analyze(dir, patterns, rec, whole)
}
