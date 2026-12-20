// Research prototype v2 for #886 (F002): a fail-closed, over-approximating
// classifier. Not a delivery guard; it sizes what a safe rule would exempt.
//
// Per package (directory):
//   - FULL (whole package under race) if any file fails to parse, the package
//     or any module package it imports (non-test files) imports unsafe or a
//     standard-library package outside the allow-list, or contains a spawner
//     outside its own files' functions (module imports: any spawner at all),
//     or a spawner is reachable from init or a package-level initializer.
//   - Otherwise each Test/Example/Fuzz/Benchmark function is CONCURRENT if a
//     spawner is reachable by name: every identifier or selector name in a
//     body links to every function or method of that name (methods of all
//     receivers unioned, functions mentioned as values included).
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

var spawners = map[string]bool{"Parallel": true, "Go": true, "AfterFunc": true, "Pull": true, "Pull2": true, "SetFinalizer": true, "AddCleanup": true, "Notify": true, "Command": true, "CommandContext": true, "NewTicker": false}

// Standard-library packages that start no goroutine calling user code, or
// whose spawning entry points the selector check above already flags.
var allow = map[string]bool{}

func init() {
	for _, p := range strings.Fields(`bufio bytes cmp compress/flate crypto/sha256 encoding/binary encoding/hex encoding/json errors fmt hash hash/crc32 hash/fnv io maps math math/big math/bits math/cmplx math/rand math/rand/v2 os path path/filepath reflect regexp runtime slices sort strconv strings sync sync/atomic testing time unicode unicode/utf8 unicode/utf16 archive/zip container/heap runtime/debug encoding/base64 encoding/xml image image/color image/png iter embed go/ast go/parser go/token context syscall/js`) {
		allow[p] = true
	}
}

type pkgInfo struct {
	parseErr  error
	imports   map[string]bool // non-test files
	testImps  map[string]bool
	unsafe    bool
	funcs     map[string][]*ast.BlockStmt // name -> bodies (all receivers)
	isTest    map[string]bool
	roots     []string // Test/Example/Fuzz/Benchmark names
	initNames []string // names mentioned by init funcs and package-level initializers
	prodSpawn []string
	testSpawn []string
	fs        *token.FileSet
}

func load(dir string) *pkgInfo {
	files, _ := filepath.Glob(filepath.Join(dir, "*.go"))
	p := &pkgInfo{imports: map[string]bool{}, testImps: map[string]bool{}, funcs: map[string][]*ast.BlockStmt{}, isTest: map[string]bool{}, fs: token.NewFileSet()}
	for _, name := range files {
		f, err := parser.ParseFile(p.fs, name, nil, 0)
		if err != nil {
			p.parseErr = err
			return p
		}
		test := strings.HasSuffix(name, "_test.go")
		for _, im := range f.Imports {
			path := strings.Trim(im.Path.Value, `"`)
			if path == "unsafe" {
				local := "unsafe"
				if im.Name != nil {
					local = im.Name.Name
				}
				if local == "." || local == "_" {
					p.unsafe = true
					continue
				}
				// Only Sizeof, Alignof and Offsetof are constants checkptr
				// has nothing to check in; any other use fails closed.
				ast.Inspect(f, func(x ast.Node) bool {
					if sel, ok := x.(*ast.SelectorExpr); ok {
						if id, ok := sel.X.(*ast.Ident); ok && id.Name == local && sel.Sel.Name != "Sizeof" && sel.Sel.Name != "Alignof" && sel.Sel.Name != "Offsetof" {
							p.unsafe = true
						}
					}
					return true
				})
				continue
			}
			if test {
				p.testImps[path] = true
			} else {
				p.imports[path] = true
			}
		}
		for _, decl := range f.Decls {
			switch d := decl.(type) {
			case *ast.FuncDecl:
				if d.Body == nil {
					continue
				}
				n := d.Name.Name
				p.funcs[n] = append(p.funcs[n], d.Body)
				if d.Recv == nil && test {
					for _, pre := range []string{"Test", "Example", "Fuzz", "Benchmark"} {
						if strings.HasPrefix(n, pre) {
							p.roots = append(p.roots, n)
						}
					}
				}
				if n == "init" || n == "TestMain" {
					p.initNames = append(p.initNames, mentions(d.Body)...)
					ast.Inspect(d.Body, func(x ast.Node) bool {
						if spawn(x) != "" {
							p.initNames = append(p.initNames, "\x00spawn")
						}
						return true
					})
				}
				ast.Inspect(d.Body, func(x ast.Node) bool {
					if s := spawn(x); s != "" {
						site := fmt.Sprintf("%s in %s at %s", s, n, p.fs.Position(x.Pos()))
						if test {
							p.testSpawn = append(p.testSpawn, site)
						} else {
							p.prodSpawn = append(p.prodSpawn, site)
						}
					}
					return true
				})
			case *ast.GenDecl:
				p.initNames = append(p.initNames, mentions(d)...)
				ast.Inspect(d, func(x ast.Node) bool {
					if s := spawn(x); s != "" {
						p.prodSpawn = append(p.prodSpawn, "package-level "+s+" at "+p.fs.Position(x.Pos()).String())
						p.initNames = append(p.initNames, "\x00spawn")
					}
					return true
				})
			}
		}
	}
	return p
}

func spawn(x ast.Node) string {
	switch n := x.(type) {
	case *ast.GoStmt:
		return "go"
	case *ast.SelectorExpr:
		if spawners[n.Sel.Name] {
			return n.Sel.Name
		}
	}
	return ""
}

func mentions(n ast.Node) []string {
	var out []string
	ast.Inspect(n, func(x ast.Node) bool {
		switch v := x.(type) {
		case *ast.Ident:
			out = append(out, v.Name)
		}
		return true
	})
	return out
}

func main() {
	root := os.Args[1]
	module := "tangentgarden"
	var dirs []string
	filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
		if info.IsDir() {
			if info.Name() == "node_modules" || info.Name() == "dist" || info.Name() == "research" || (strings.HasPrefix(info.Name(), ".") && p != root) {
				return filepath.SkipDir
			}
			if m, _ := filepath.Glob(filepath.Join(p, "*.go")); len(m) > 0 {
				dirs = append(dirs, p)
			}
		}
		return nil
	})
	sort.Strings(dirs)
	info := map[string]*pkgInfo{}
	for _, d := range dirs {
		info[d] = load(d)
	}
	// Module closure of non-test imports.
	var closure func(d string, seen map[string]bool)
	closure = func(d string, seen map[string]bool) {
		if seen[d] {
			return
		}
		seen[d] = true
		p := info[d]
		if p == nil {
			return
		}
		for im := range p.imports {
			if rest, ok := strings.CutPrefix(im, module+"/"); ok {
				closure(filepath.Join(root, rest), seen)
			}
		}
	}
	for _, d := range dirs {
		p := info[d]
		rel, _ := filepath.Rel(root, d)
		var full []string
		if p.parseErr != nil {
			full = append(full, "parse error: "+p.parseErr.Error())
		}
		seen := map[string]bool{}
		closure(d, seen)
		for im := range p.testImps {
			if rest, ok := strings.CutPrefix(im, module+"/"); ok {
				closure(filepath.Join(root, rest), seen)
			}
		}
		for dep := range seen {
			q := info[dep]
			if q == nil {
				full = append(full, "unresolved module import "+dep)
				continue
			}
			if q.unsafe {
				full = append(full, "unsafe in "+dep)
			}
			if dep != d && (len(q.prodSpawn) > 0 || q.parseErr != nil) {
				full = append(full, "spawner or parse error in imported "+dep)
			}
			for im := range q.imports {
				if !strings.HasPrefix(im, module+"/") && im != "unsafe" && !allow[im] {
					full = append(full, "unlisted import "+im+" in "+dep)
				}
			}
		}
		for im := range p.testImps {
			if !strings.HasPrefix(im, module+"/") && !allow[im] && im != "os/exec" {
				full = append(full, "unlisted test import "+im)
			}
		}
		if len(p.roots) == 0 && len(full) == 0 && len(p.prodSpawn) == 0 {
			continue
		}
		// Reachability by name.
		memo := map[string]bool{}
		var reach func(string, map[string]bool) bool
		reach = func(name string, seen map[string]bool) bool {
			if v, ok := memo[name]; ok {
				return v
			}
			if seen[name] {
				return false
			}
			seen[name] = true
			for _, b := range p.funcs[name] {
				hit := false
				ast.Inspect(b, func(x ast.Node) bool {
					if hit {
						return false
					}
					if spawn(x) != "" {
						hit = true
						return false
					}
					if id, ok := x.(*ast.Ident); ok && id.Name != name && reach(id.Name, seen) {
						hit = true
						return false
					}
					return true
				})
				if hit {
					memo[name] = true
					return true
				}
			}
			return false
		}
		for _, n := range p.initNames {
			if n == "\x00spawn" || reach(n, map[string]bool{}) {
				full = append(full, "spawner reachable from init or a package-level initializer")
				break
			}
		}
		sort.Strings(full)
		full = dedupe(full)
		var conc []string
		for _, r := range p.roots {
			memo = map[string]bool{}
			if reach(r, map[string]bool{}) {
				conc = append(conc, r)
			}
		}
		sort.Strings(conc)
		status := "per-test"
		if len(full) > 0 {
			status = "FULL: " + strings.Join(full, "; ")
		}
		fmt.Printf("%s: %d roots, %d concurrent; %s\n", rel, len(p.roots), len(conc), status)
		if len(full) == 0 {
			for _, c := range conc {
				fmt.Println("    ", c)
			}
		}
	}
}

func dedupe(xs []string) []string {
	var out []string
	for i, x := range xs {
		if i == 0 || x != xs[i-1] {
			out = append(out, x)
		}
	}
	return out
}
