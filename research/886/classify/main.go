// Research prototype for #886: classifies each top-level test as concurrent
// when its body, or a same-package function it calls (transitively, test or
// production files), reaches t.Parallel, a go statement or a standard
// library call that starts goroutines. Prints concurrent tests and, per
// package, production constructs and unsafe imports.
package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

var spawners = map[string]bool{"Parallel": true, "Go": true, "AfterFunc": true, "Pull": true, "Pull2": true, "SetFinalizer": true, "AddCleanup": true, "Notify": true, "Command": true}

type fn struct {
	body  *ast.BlockStmt
	test  bool
	marks []string
	calls []string
}

func main() {
	root := os.Args[1]
	dirs := map[string][]string{}
	filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
		if info.IsDir() && (info.Name() == "node_modules" || info.Name() == "dist" || info.Name() == "research" || strings.HasPrefix(info.Name(), ".") && p != root) {
			return filepath.SkipDir
		}
		if strings.HasSuffix(p, ".go") {
			dirs[filepath.Dir(p)] = append(dirs[filepath.Dir(p)], p)
		}
		return nil
	})
	var keys []string
	for d := range dirs {
		keys = append(keys, d)
	}
	sort.Strings(keys)
	for _, d := range keys {
		fs := token.NewFileSet()
		funcs := map[string]*fn{}
		var prod []string
		unsafe := false
		for _, p := range dirs[d] {
			f, err := parser.ParseFile(fs, p, nil, 0)
			if err != nil {
				continue
			}
			test := strings.HasSuffix(p, "_test.go")
			for _, im := range f.Imports {
				if !test && strings.Trim(im.Path.Value, `"`) == "unsafe" {
					unsafe = true
				}
			}
			for _, decl := range f.Decls {
				fd, ok := decl.(*ast.FuncDecl)
				if !ok || fd.Body == nil {
					continue
				}
				name := fd.Name.Name
				if fd.Recv != nil {
					name = "method." + name
				}
				x := &fn{body: fd.Body, test: test}
				ast.Inspect(fd.Body, func(n ast.Node) bool {
					switch n := n.(type) {
					case *ast.GoStmt:
						x.marks = append(x.marks, "go@"+fs.Position(n.Pos()).String())
					case *ast.CallExpr:
						switch f := n.Fun.(type) {
						case *ast.SelectorExpr:
							if spawners[f.Sel.Name] {
								x.marks = append(x.marks, f.Sel.Name+"@"+fs.Position(n.Pos()).String())
							}
							x.calls = append(x.calls, "method."+f.Sel.Name)
						case *ast.Ident:
							x.calls = append(x.calls, f.Name)
						}
					}
					return true
				})
				funcs[name] = x
				if !test && len(x.marks) > 0 {
					prod = append(prod, x.marks...)
				}
			}
		}
		// Transitive closure over same-package names (methods by name: over-inclusive).
		memo := map[string][]string{}
		var reach func(string, map[string]bool) []string
		reach = func(name string, seen map[string]bool) []string {
			if m, ok := memo[name]; ok {
				return m
			}
			if seen[name] {
				return nil
			}
			seen[name] = true
			x := funcs[name]
			if x == nil {
				return nil
			}
			out := append([]string{}, x.marks...)
			for _, c := range x.calls {
				out = append(out, reach(c, seen)...)
			}
			memo[name] = out
			return out
		}
		rel, _ := filepath.Rel(root, d)
		var conc []string
		for name, x := range funcs {
			if x.test && strings.HasPrefix(name, "Test") {
				if m := reach(name, map[string]bool{}); len(m) > 0 {
					kinds := map[string]bool{}
					for _, s := range m {
						kinds[strings.SplitN(s, "@", 2)[0]] = true
					}
					var ks []string
					for k := range kinds {
						ks = append(ks, k)
					}
					sort.Strings(ks)
					conc = append(conc, name+" ["+strings.Join(ks, ",")+"]")
				}
			}
		}
		sort.Strings(conc)
		if len(conc) > 0 || len(prod) > 0 || unsafe {
			fmt.Printf("%s: unsafe=%v production=%v\n", rel, unsafe, prod)
			for _, c := range conc {
				fmt.Println("   ", c)
			}
		}
	}
}
