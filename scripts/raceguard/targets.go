package main

import (
	"go/ast"
	"go/doc"
	"go/parser"
	"go/token"
	"path/filepath"
	"strings"
	"unicode"
	"unicode/utf8"
)

// A test, example or fuzz target as `go test -list` would list it, found
// in the package's test files by the rules cmd/go applies
// (cmd/go/internal/load/test.go): independently of the listing, so a
// target the listing's parser drops shows up as a difference.
type target struct {
	name     string
	external bool // in the package's external test package
}

func isTest(name, prefix string) bool {
	if !strings.HasPrefix(name, prefix) {
		return false
	}
	if len(name) == len(prefix) {
		return true
	}
	r, _ := utf8.DecodeRuneInString(name[len(prefix):])
	return !unicode.IsLower(r)
}

func isTestFunc(fn *ast.FuncDecl, arg string) bool {
	if fn.Type.Results != nil && len(fn.Type.Results.List) > 0 ||
		fn.Type.Params.List == nil ||
		len(fn.Type.Params.List) != 1 ||
		len(fn.Type.Params.List[0].Names) > 1 {
		return false
	}
	ptr, ok := fn.Type.Params.List[0].Type.(*ast.StarExpr)
	if !ok {
		return false
	}
	if name, ok := ptr.X.(*ast.Ident); ok && name.Name == arg {
		return true
	}
	if sel, ok := ptr.X.(*ast.SelectorExpr); ok && sel.Sel.Name == arg {
		return true
	}
	return false
}

// The targets of a package's test files, in file order.
func enumerate(l *listed) ([]target, error) {
	var out []target
	fset := token.NewFileSet()
	for _, group := range []struct {
		files    []string
		external bool
	}{{l.TestGoFiles, false}, {l.XTestGoFiles, true}} {
		for _, name := range group.files {
			f, err := parser.ParseFile(fset, filepath.Join(l.Dir, name), nil, parser.ParseComments|parser.SkipObjectResolution)
			if err != nil {
				return nil, err
			}
			for _, d := range f.Decls {
				n, ok := d.(*ast.FuncDecl)
				if !ok || n.Recv != nil {
					continue
				}
				name := n.Name.Name
				switch {
				case name == "TestMain":
					if isTestFunc(n, "T") {
						out = append(out, target{name, group.external})
					}
				case isTest(name, "Test") && isTestFunc(n, "T"), isTest(name, "Fuzz") && isTestFunc(n, "F"):
					out = append(out, target{name, group.external})
				}
			}
			for _, e := range doc.Examples(f) {
				if e.Output == "" && !e.EmptyOutput {
					continue // Go does not run an example without output
				}
				out = append(out, target{"Example" + e.Name, group.external})
			}
		}
	}
	return out, nil
}
