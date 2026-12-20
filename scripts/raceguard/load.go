package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

// One package as `go list -race -deps -test -json` reports it. A
// test variant's ID carries its binary in brackets ("p [p.test]"); its
// GoFiles hold the package's test files too.
type listed struct {
	ID           string `json:"ImportPath"`
	Name         string
	Dir          string
	GoFiles      []string
	CgoFiles     []string
	SFiles       []string
	CFiles       []string
	CXXFiles     []string
	MFiles       []string
	FFiles       []string
	SysoFiles    []string
	SwigFiles    []string
	TestGoFiles  []string
	XTestGoFiles []string
	Imports      []string
	ImportMap    map[string]string
	ForTest      string
	Standard     bool
	DepOnly      bool
	Module       *struct {
		Path string
		Main bool
	}
	Error *struct {
		Err string
	}
	DepsErrors []*struct {
		Err string
	}
	Incomplete bool
}

// The import path a package ID stands for, without its test binary.
func pathOf(id string) string {
	if i := strings.Index(id, " ["); i >= 0 {
		return id[:i]
	}
	return id
}

func (p *listed) module() bool { return p.Module != nil && p.Module.Main && !p.Standard }

// A Go source package typed from source: a module package, or a test
// variant of one.
type modPkg struct {
	l     *listed
	path  string // its import path
	fset  *token.FileSet
	files []*ast.File
	names []string // the files' paths, in files' order
	src   map[string][]byte
	types *types.Package
	info  *types.Info
	err   error
}

// The listing of a module's packages, with what typing them needs.
type world struct {
	dir     string
	fset    *token.FileSet
	all     map[string]*listed // by ID
	order   []*listed          // as listed: dependencies before dependents
	roots   []*listed          // the packages the patterns name
	checked map[string]*modPkg // by ID
	std     *stdWorld
	// judgeStd's answers, by object: the same standard objects come up in
	// every reach.
	judgedStd map[types.Object]judged
}

// goList runs `go list` in dir with the race build's configuration, so the
// files and build tags are those the race pass compiles.
func goList(dir string, patterns []string) ([]*listed, error) {
	fields := "ImportPath,Name,Dir,GoFiles,CgoFiles,SFiles,CFiles,CXXFiles,MFiles,FFiles,SysoFiles,SwigFiles,TestGoFiles,XTestGoFiles,Imports,ImportMap,ForTest,Standard,DepOnly,Module,Error,DepsErrors,Incomplete"
	args := append([]string{"list", "-race", "-e", "-deps", "-test", "-json=" + fields}, patterns...)
	cmd := exec.Command("go", args...)
	cmd.Dir = dir
	var out, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &stderr
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("go list failed: %v\n%s", err, strings.TrimSpace(stderr.String()))
	}
	var pkgs []*listed
	dec := json.NewDecoder(&out)
	for {
		var p listed
		if err := dec.Decode(&p); errors.Is(err, io.EOF) {
			break
		} else if err != nil {
			return nil, fmt.Errorf("reading go list: %v", err)
		}
		pkgs = append(pkgs, &p)
	}
	return pkgs, nil
}

// The patterns' packages as the native pass builds them (no race tag),
// for that pass's own targets.
func listNative(dir string, patterns []string) ([]*listed, error) {
	args := append([]string{"list", "-e", "-deps", "-test", "-json=ImportPath,Name,Dir,GoFiles,CgoFiles,TestGoFiles,XTestGoFiles,Imports,ForTest,Standard,DepOnly,Module,Error"}, patterns...)
	cmd := exec.Command("go", args...)
	cmd.Dir = dir
	var out, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &stderr
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("go list failed: %v\n%s", err, strings.TrimSpace(stderr.String()))
	}
	var pkgs []*listed
	dec := json.NewDecoder(&out)
	for {
		var p listed
		if err := dec.Decode(&p); errors.Is(err, io.EOF) {
			break
		} else if err != nil {
			return nil, fmt.Errorf("reading go list: %v", err)
		}
		pkgs = append(pkgs, &p)
	}
	return pkgs, nil
}

func load(dir string, patterns []string) (*world, error) {
	pkgs, err := goList(dir, patterns)
	if err != nil {
		return nil, err
	}
	w := &world{
		dir:     dir,
		fset:    token.NewFileSet(),
		all:     map[string]*listed{},
		order:   pkgs,
		checked: map[string]*modPkg{},
	}
	for _, p := range pkgs {
		w.all[p.ID] = p
	}
	for _, p := range pkgs {
		// A pattern's package: its plain form, not a test variant, an
		// external test package or a test main.
		if !p.DepOnly && p.ForTest == "" && !strings.HasSuffix(p.ID, ".test") && !p.Standard {
			w.roots = append(w.roots, p)
		}
	}
	sort.Slice(w.roots, func(i, j int) bool { return w.roots[i].ID < w.roots[j].ID })
	w.std = newStdWorld(w)
	return w, nil
}

// The packages of p's test binary, p.test's imports followed through.
func (w *world) binary(p *listed) (main *listed, closure []*listed) {
	return closureOf(w.all, p.ID)
}

// A test binary's packages in a listing, by ID: p.test's imports followed
// through.
func closureOf(all map[string]*listed, id string) (main *listed, closure []*listed) {
	main = all[id+".test"]
	if main == nil {
		return nil, nil
	}
	seen := map[string]bool{}
	var visit func(id string)
	visit = func(id string) {
		if seen[id] {
			return
		}
		seen[id] = true
		q := all[id]
		if q == nil {
			return
		}
		for _, i := range q.Imports {
			visit(i)
		}
		closure = append(closure, q)
	}
	for _, i := range main.Imports {
		visit(i)
	}
	return main, closure
}

type importerFunc func(path string) (*types.Package, error)

func (f importerFunc) Import(path string) (*types.Package, error) { return f(path) }

// check types a module package (or test variant) from source, and the
// packages it imports, the standard library's included: nothing is
// compiled.
func (w *world) check(id string) *modPkg {
	if m, ok := w.checked[id]; ok {
		return m
	}
	l := w.all[id]
	m := &modPkg{l: l, path: pathOf(id), fset: w.fset, src: map[string][]byte{}}
	w.checked[id] = m
	if l == nil {
		m.err = fmt.Errorf("%s is not in the listing", id)
		return m
	}
	for _, name := range l.GoFiles {
		path := name
		if !filepath.IsAbs(path) {
			path = filepath.Join(l.Dir, name)
		}
		src, err := os.ReadFile(path)
		if err != nil {
			m.err = err
			return m
		}
		f, err := parser.ParseFile(w.fset, path, src, parser.ParseComments)
		if err != nil {
			m.err = err
			return m
		}
		m.src[path] = src
		m.files = append(m.files, f)
		m.names = append(m.names, path)
	}
	m.info = &types.Info{
		Types:      map[ast.Expr]types.TypeAndValue{},
		Defs:       map[*ast.Ident]types.Object{},
		Uses:       map[*ast.Ident]types.Object{},
		Selections: map[*ast.SelectorExpr]*types.Selection{},
		Instances:  map[*ast.Ident]types.Instance{},
	}
	var firstErr error
	conf := types.Config{
		Importer: importerFunc(func(path string) (*types.Package, error) {
			if path == "unsafe" {
				return types.Unsafe, nil
			}
			dep := path
			if mapped, ok := l.ImportMap[path]; ok {
				dep = mapped
			}
			q := w.all[dep]
			if q == nil {
				return nil, fmt.Errorf("%s imports %s, which the listing lacks", id, path)
			}
			if q.Standard {
				c := w.std.checkStd(dep)
				if c.types == nil {
					return nil, fmt.Errorf("%s: %v", dep, c.err)
				}
				return c.types, nil
			}
			c := w.check(dep)
			if c.err != nil {
				return nil, fmt.Errorf("%s: %v", dep, c.err)
			}
			return c.types, nil
		}),
		Error: func(err error) {
			if firstErr == nil {
				firstErr = err
			}
		},
		GoVersion: "",
	}
	pkg, _ := conf.Check(m.path, w.fset, m.files, m.info)
	m.types = pkg
	if firstErr != nil {
		m.err = firstErr
	}
	return m
}
