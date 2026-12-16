package physical

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"strings"
	"testing"
)

// nativeOnly skips a test under race detection. Nothing this package tests
// starts a goroutine, so the race pass can find nothing in one more build,
// and it takes several times as long there: a test of about 45 s or more in
// the recorded race durations (scripts/go-race-durations.json) runs in the
// native pass alone (#859).
func nativeOnly(t *testing.T) {
	t.Helper()
	if raceDetector {
		t.Skip("a heavy build on one goroutine: the native pass runs it")
	}
}

// What nativeOnly rests on: neither this package nor any other of the
// module's that it imports has a go statement outside its tests.
func TestBuildsStartNoGoroutine(t *testing.T) {
	const module = "tangentgarden/"
	seen := map[string]bool{}
	var read func(dir string)
	read = func(dir string) {
		if seen[dir] {
			return
		}
		seen[dir] = true
		files, err := filepath.Glob(filepath.Join("..", dir, "*.go"))
		if err != nil || len(files) == 0 {
			t.Fatalf("%s: %v, %d files", dir, err, len(files))
		}
		set := token.NewFileSet()
		for _, name := range files {
			if strings.HasSuffix(name, "_test.go") {
				continue
			}
			file, err := parser.ParseFile(set, name, nil, 0)
			if err != nil {
				t.Fatal(err)
			}
			ast.Inspect(file, func(n ast.Node) bool {
				if g, ok := n.(*ast.GoStmt); ok {
					t.Errorf("%s starts a goroutine: the race pass must now run the builds nativeOnly skips", set.Position(g.Pos()))
				}
				return true
			})
			for _, i := range file.Imports {
				if path, ok := strings.CutPrefix(strings.Trim(i.Path.Value, `"`), module); ok {
					read(path)
				}
			}
		}
	}
	read("physical")
	if !seen["engine"] || !seen["engine3"] || !seen["engine/threebody"] {
		t.Fatalf("read only %v", seen)
	}
}
