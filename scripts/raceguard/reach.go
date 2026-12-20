package main

import (
	"fmt"
	"go/ast"
	"go/token"
	"go/types"
	"sort"
	"strings"
)

// A piece of module code the analysis follows: a declared function or
// method, a function literal, or a package-level initializer.
type node struct {
	pkg    *modPkg
	label  string   // for explanations
	site   string   // the enclosing declaration, as a join record names it
	decl   ast.Node // the enclosing declaration, for its hash
	body   ast.Node
	file   int          // index of its file in pkg.files
	recv   *types.Named // a method's receiver type
	method bool

	walked  bool
	callees map[ast.Expr]bool // during its walk: the expressions its calls call
	edges   []edge
	marks   []mark
	dynamic []dynCall    // its calls through function values
	iface   []ifaceCall  // methods it calls through interfaces or type parameters
	types   []types.Type // the types of its expressions
}

// A call through a function value: through a variable or field, when the
// call names one.
type dynCall struct {
	sig types.Type
	v   *types.Var
}

// What can be stored in a function-typed variable or field: every value
// assigned to it anywhere in the graph, unless one can't be followed.
type sources struct {
	exprs []srcExpr
	bad   bool
}

type srcExpr struct {
	e ast.Expr
	m *modPkg
}

type ifaceCall struct {
	name string
	recv types.Type // the interface or type parameter
}

type edge struct {
	to  *node
	sub bool // into a subtest's function, run by (*testing.T).Run
}

type mark struct {
	kind verdict
	what string
	pos  token.Pos
	at   *node
	// A standard function used as a value rather than called.
	value bool
}

// One test binary's module code, as one graph.
type graph struct {
	w        *world
	pkgs     []*modPkg
	funcs    map[*types.Func]*node
	lits     map[*ast.FuncLit]*node
	inOrder  []*node            // the literals, as walking finds them
	byName   map[string][]*node // module methods by name
	methods  map[*types.TypeName][]*node
	addr     map[string][]*node // address-taken functions by signature
	anyAddr  []*node            // every address-taken function
	ambient  []*node            // init functions, package initializers, TestMain
	problems []string           // uncertainty in the binary's module code
	sigKey   func(types.Type) string
	std      bool // a graph of the standard library: references outside it are trusted
	inGraph  map[*types.Package]bool
	params   map[*types.Var]bool        // the parameters of every function
	owner    map[*types.Var]*types.Func // a declared function's parameters, by their function
	sources  map[*types.Var]*sources
	stdAddr  map[string][]types.Object // standard functions used as values, by signature
	isAddr   map[*node]bool
	values   []*node // method values taken through interfaces
	resolved map[*types.Var]*resolution
	dynMemo  map[any]*dynResult
	expanded map[*node]*expansion
}

type resolution struct {
	nodes []*node
	std   []types.Object
	ok    bool
}

func newGraph(w *world, pkgs []*modPkg, std bool) *graph {
	g := &graph{
		w:       w,
		std:     std,
		inGraph: map[*types.Package]bool{},
		pkgs:    pkgs,
		funcs:   map[*types.Func]*node{},
		lits:    map[*ast.FuncLit]*node{},
		byName:  map[string][]*node{},
		methods: map[*types.TypeName][]*node{},
		addr:    map[string][]*node{},
	}
	g.sigKey = func(t types.Type) string { return sigText(t.Underlying()) }
	g.params = map[*types.Var]bool{}
	g.owner = map[*types.Var]*types.Func{}
	g.stdAddr = map[string][]types.Object{}
	for _, m := range pkgs {
		g.inGraph[m.types] = true
		for _, f := range m.files {
			ast.Inspect(f, func(x ast.Node) bool {
				var owner *types.Func
				t, ok := x.(*ast.FuncType)
				if d, isDecl := x.(*ast.FuncDecl); isDecl {
					owner, _ = m.info.Defs[d.Name].(*types.Func)
					t, ok = d.Type, true
				}
				if ok && t.Params != nil {
					for _, field := range t.Params.List {
						for _, name := range field.Names {
							if v, ok := m.info.Defs[name].(*types.Var); ok {
								g.params[v] = true
								if owner != nil {
									g.owner[v] = owner
								}
							}
						}
					}
				}
				return true
			})
		}
	}
	for _, m := range pkgs {
		for fi, f := range m.files {
			for _, d := range f.Decls {
				switch d := d.(type) {
				case *ast.FuncDecl:
					obj, _ := m.info.Defs[d.Name].(*types.Func)
					if obj == nil {
						continue
					}
					site := d.Name.Name
					if d.Recv != nil && len(d.Recv.List) > 0 {
						site = recvName(d.Recv.List[0].Type) + "." + site
					}
					n := &node{pkg: m, label: m.path + "." + site, site: site, decl: d, file: fi}
					if d.Body != nil {
						n.body = d.Body
					} else if !std {
						g.problems = append(g.problems, fmt.Sprintf("%s has no body (assembly or a linked name), so the guard cannot see what it does", n.label))
					}
					g.funcs[obj] = n
					if sig, ok := obj.Type().(*types.Signature); ok && sig.Recv() != nil {
						if named, ok := recvType(sig).(*types.Named); ok {
							n.recv = named.Origin()
						}
					}
					n.method = d.Recv != nil
					if d.Recv != nil {
						g.byName[d.Name.Name] = append(g.byName[d.Name.Name], n)
						if r := recvOf(obj); r != "" {
							if tn, ok := m.types.Scope().Lookup(r).(*types.TypeName); ok {
								g.methods[tn] = append(g.methods[tn], n)
							}
						}
					} else if !std && (d.Name.Name == "init" || d.Name.Name == "TestMain" && strings.HasSuffix(m.l.ID, "]")) {
						g.ambient = append(g.ambient, n)
					}
				case *ast.GenDecl:
					if d.Tok != token.VAR {
						continue
					}
					for _, spec := range d.Specs {
						v := spec.(*ast.ValueSpec)
						if len(v.Values) == 0 {
							continue
						}
						names := []string{}
						for _, id := range v.Names {
							names = append(names, id.Name)
						}
						site := "var " + strings.Join(names, ", ")
						n := &node{pkg: m, label: m.path + " " + site, site: site, decl: d, body: v, file: fi}
						g.ambient = append(g.ambient, n)
					}
				}
			}
			if std {
				continue
			}
			for _, cg := range f.Comments {
				for _, c := range cg.List {
					if strings.HasPrefix(c.Text, "//go:linkname") {
						g.problems = append(g.problems, fmt.Sprintf("%s: a //go:linkname directive, which the guard cannot follow", w.fset.Position(c.Pos())))
					}
				}
			}
			for _, i := range f.Imports {
				if strings.Trim(i.Path.Value, `"`) == "unsafe" && i.Name != nil && (i.Name.Name == "_" || i.Name.Name == ".") {
					g.problems = append(g.problems, fmt.Sprintf("%s: unsafe imported as %q, which the guard cannot follow", w.fset.Position(i.Pos()), i.Name.Name))
				}
			}
		}
	}
	g.sources = map[*types.Var]*sources{}
	for _, m := range pkgs {
		for _, f := range m.files {
			g.scanAssignments(m, f)
		}
	}
	// Walk everything once: what is address-taken anywhere in the binary
	// can be called through any function value of its signature.
	all := []*node{}
	for _, n := range g.funcs {
		all = append(all, n)
	}
	all = append(all, g.ambient...)
	for _, n := range all {
		g.walk(n)
	}
	// Literals too, those called where they stand included. Walking one
	// finds the literals inside it, which join the end of the list.
	for i := 0; i < len(g.inOrder); i++ {
		g.walk(g.inOrder[i])
	}
	return g
}

func unparen(e ast.Expr) ast.Expr {
	for {
		p, ok := e.(*ast.ParenExpr)
		if !ok {
			return e
		}
		e = p.X
	}
}

func (g *graph) lit(at *node, f *ast.FuncLit) *node {
	if n, ok := g.lits[f]; ok {
		return n
	}
	n := &node{pkg: at.pkg, label: at.label + " (func literal at " + g.w.fset.Position(f.Pos()).String() + ")", site: at.site, decl: at.decl, body: f.Body, file: at.file}
	g.lits[f] = n
	g.inOrder = append(g.inOrder, n)
	return n
}

func (g *graph) takeAddress(n *node, t types.Type) {
	key := g.sigKey(t)
	for _, m := range g.addr[key] {
		if m == n {
			return
		}
	}
	g.addr[key] = append(g.addr[key], n)
	g.anyAddr = append(g.anyAddr, n)
	if g.isAddr == nil {
		g.isAddr = map[*node]bool{}
	}
	g.isAddr[n] = true
}

// The testing method a call goes to, if it is one.
func (g *graph) testingCall(info *types.Info, call *ast.CallExpr) string {
	sel, ok := unparen(call.Fun).(*ast.SelectorExpr)
	if !ok {
		return ""
	}
	s := info.Selections[sel]
	if s == nil || s.Kind() != types.MethodVal {
		return ""
	}
	f, ok := s.Obj().(*types.Func)
	if !ok || f.Pkg() == nil || f.Pkg().Path() != "testing" {
		return ""
	}
	return recvOf(f) + "." + f.Name()
}

func (g *graph) walk(n *node) {
	if n.walked {
		return
	}
	n.walked = true
	if n.body == nil {
		return
	}
	info := n.pkg.info
	n.callees = map[ast.Expr]bool{}
	ast.Inspect(n.body, func(x ast.Node) bool {
		if c, ok := x.(*ast.CallExpr); ok {
			fun := unparen(c.Fun)
			if i, ok := fun.(*ast.IndexExpr); ok {
				fun = unparen(i.X)
			} else if i, ok := fun.(*ast.IndexListExpr); ok {
				fun = unparen(i.X)
			}
			n.callees[fun] = true
			// A qualified function (pkg.F) is called by its Sel.
			if sel, ok := fun.(*ast.SelectorExpr); ok && info.Selections[sel] == nil {
				n.callees[sel.Sel] = true
			}
		}
		return true
	})
	defer func() { n.callees = nil }()
	seenTypes := map[types.Type]bool{}
	// Function literals whose value only testing or the go statement sees:
	// they cannot be called through another function value.
	consumed := map[*ast.FuncLit]bool{}
	sub := map[*ast.FuncLit]bool{}
	ast.Inspect(n.body, func(x ast.Node) bool {
		if x == nil {
			return false
		}
		if f, ok := x.(*ast.FuncLit); ok && x != n.body {
			m := g.lit(n, f)
			n.edges = append(n.edges, edge{to: m, sub: sub[f]})
			if !consumed[f] {
				g.takeAddress(m, info.TypeOf(f))
			}
			return false
		}
		if e, ok := x.(ast.Expr); ok {
			if t := info.TypeOf(e); t != nil && !seenTypes[t] {
				seenTypes[t] = true
				n.types = append(n.types, t)
				// checkptr checks every conversion through unsafe.Pointer,
				// however the type is named or defined.
				if isUnsafePointer(t) && !g.std {
					n.marks = append(n.marks, mark{kind: unsafeOp, what: "a value of type unsafe.Pointer", pos: e.Pos(), at: n})
				}
			}
		}
		switch x := x.(type) {
		case *ast.GoStmt:
			n.marks = append(n.marks, mark{kind: spawn, what: "a go statement", pos: x.Pos(), at: n})
			if f, ok := unparen(x.Call.Fun).(*ast.FuncLit); ok {
				consumed[f] = true
			}
		case *ast.DeferStmt:
			if f, ok := unparen(x.Call.Fun).(*ast.FuncLit); ok {
				consumed[f] = true
			}
		case *ast.CallExpr:
			fun := unparen(x.Fun)
			if f, ok := fun.(*ast.FuncLit); ok {
				consumed[f] = true
			}
			switch g.testingCall(info, x) {
			case "T.Run", "common.Run":
				if len(x.Args) == 2 {
					if f, ok := unparen(x.Args[1]).(*ast.FuncLit); ok {
						consumed[f], sub[f] = true, true
					}
				}
			case "B.Run", "F.Fuzz", "T.Cleanup", "B.Cleanup", "F.Cleanup", "common.Cleanup":
				for _, a := range x.Args {
					if f, ok := unparen(a).(*ast.FuncLit); ok {
						consumed[f] = true
					}
				}
			}
			g.call(n, x)
		case *ast.SelectorExpr:
			g.selector(n, x)
		case *ast.Ident:
			g.ident(n, x)
		}
		return true
	})
}

// A call through a function value rather than to a known function.
func (g *graph) call(n *node, x *ast.CallExpr) {
	info := n.pkg.info
	fun := unparen(x.Fun)
	if tv, ok := info.Types[fun]; ok && (tv.IsType() || tv.IsBuiltin()) {
		return
	}
	switch f := fun.(type) {
	case *ast.FuncLit:
		return
	case *ast.Ident:
		switch info.Uses[f].(type) {
		case *types.Func:
			return
		case *types.Var:
			return // a read of the variable: ident() follows it
		}
	case *ast.SelectorExpr:
		if s := info.Selections[f]; s != nil {
			if s.Kind() != types.FieldVal {
				return // a method: selector() follows it
			}
			if _, ok := s.Obj().(*types.Var); ok {
				return // a read of the field: selector() follows it
			}
		} else if _, ok := info.Uses[f.Sel].(*types.Func); ok {
			return
		} else if _, ok := info.Uses[f.Sel].(*types.Var); ok {
			return // a read of another package's variable: ident() follows it
		}
	case *ast.IndexExpr, *ast.IndexListExpr:
		// An instantiated generic function.
		var base ast.Expr
		if i, ok := f.(*ast.IndexExpr); ok {
			base = i.X
		} else {
			base = f.(*ast.IndexListExpr).X
		}
		switch b := unparen(base).(type) {
		case *ast.Ident:
			if _, ok := info.Uses[b].(*types.Func); ok {
				return
			}
		case *ast.SelectorExpr:
			if _, ok := info.Uses[b.Sel].(*types.Func); ok {
				return
			}
		}
	}
	if t := info.TypeOf(fun); t != nil {
		n.dynamic = append(n.dynamic, dynCall{sig: t.Underlying()})
	}
}

func funcTyped(v *types.Var) bool {
	_, ok := v.Type().Underlying().(*types.Signature)
	return ok
}

// The function signatures a value of type t can hold inside it: in
// slices, arrays, maps, channels, pointers and the module's structs.
func (g *graph) heldSigs(t types.Type, seen map[types.Type]bool, out *[]types.Type) {
	if t == nil || seen[t] {
		return
	}
	seen[t] = true
	switch u := types.Unalias(t).(type) {
	case *types.Named:
		if o := u.Origin().Obj(); o.Pkg() != nil && g.module(o.Pkg()) {
			g.heldSigs(u.Underlying(), seen, out)
		}
		return
	case *types.Signature:
		*out = append(*out, u)
	case *types.Pointer:
		g.heldSigs(u.Elem(), seen, out)
	case *types.Slice:
		g.heldSigs(u.Elem(), seen, out)
	case *types.Array:
		g.heldSigs(u.Elem(), seen, out)
	case *types.Map:
		g.heldSigs(u.Key(), seen, out)
		g.heldSigs(u.Elem(), seen, out)
	case *types.Chan:
		g.heldSigs(u.Elem(), seen, out)
	case *types.Struct:
		for i := 0; i < u.NumFields(); i++ {
			g.heldSigs(u.Field(i).Type(), seen, out)
		}
	}
}

// A read of a variable or field: if it holds a function, whatever it
// holds can run wherever the value goes, so the reader reaches it. A
// value that holds functions inside it reaches every function of their
// signatures that is used as a value anywhere.
func (g *graph) read(n *node, v *types.Var, pos token.Pos) {
	if g.std && v.Pkg() != nil && !g.module(v.Pkg()) {
		if funcTyped(v) {
			g.w.std.crossCall(n, v, v.Type(), pos)
		}
		return
	}
	if funcTyped(v) {
		n.dynamic = append(n.dynamic, dynCall{sig: v.Type().Underlying(), v: v})
		return
	}
	var sigs []types.Type
	g.heldSigs(v.Type(), map[types.Type]bool{}, &sigs)
	for _, sig := range sigs {
		n.dynamic = append(n.dynamic, dynCall{sig: sig})
	}
}

// scanAssignments records what each function-typed variable and field can
// hold.
func (g *graph) scanAssignments(m *modPkg, f *ast.File) {
	info := m.info
	varOf := func(e ast.Expr) *types.Var {
		switch x := unparen(e).(type) {
		case *ast.Ident:
			if v, ok := info.Defs[x].(*types.Var); ok {
				return v
			}
			v, _ := info.Uses[x].(*types.Var)
			return v
		case *ast.SelectorExpr:
			if s := info.Selections[x]; s != nil && s.Kind() == types.FieldVal {
				v, _ := s.Obj().(*types.Var)
				return v
			}
			v, _ := info.Uses[x.Sel].(*types.Var)
			return v
		}
		return nil
	}
	set := func(v *types.Var) *sources {
		s := g.sources[v]
		if s == nil {
			s = &sources{}
			g.sources[v] = s
		}
		return s
	}
	assign := func(lhs ast.Expr, rhs ast.Expr) {
		v := varOf(lhs)
		if v == nil || !funcTyped(v) {
			return
		}
		if rhs == nil {
			set(v).bad = true
			return
		}
		set(v).exprs = append(set(v).exprs, srcExpr{e: rhs, m: m})
	}
	ast.Inspect(f, func(x ast.Node) bool {
		switch x := x.(type) {
		case *ast.AssignStmt:
			if x.Tok != token.ASSIGN && x.Tok != token.DEFINE {
				return true
			}
			if len(x.Lhs) == len(x.Rhs) {
				for i := range x.Lhs {
					assign(x.Lhs[i], x.Rhs[i])
				}
			} else {
				for _, l := range x.Lhs {
					assign(l, nil)
				}
			}
		case *ast.ValueSpec:
			if len(x.Values) == len(x.Names) {
				for i := range x.Names {
					assign(x.Names[i], x.Values[i])
				}
			} else if len(x.Values) > 0 {
				for _, name := range x.Names {
					assign(name, nil)
				}
			}
		case *ast.RangeStmt:
			if x.Key != nil {
				assign(x.Key, nil)
			}
			if x.Value != nil {
				assign(x.Value, nil)
			}
		case *ast.UnaryExpr:
			if x.Op == token.AND {
				if v := varOf(x.X); v != nil && funcTyped(v) {
					set(v).bad = true
				}
			}
		case *ast.CompositeLit:
			t := info.TypeOf(x)
			if t == nil {
				return true
			}
			st, ok := t.Underlying().(*types.Struct)
			if !ok {
				return true
			}
			for i, e := range x.Elts {
				if kv, ok := e.(*ast.KeyValueExpr); ok {
					if id, ok := kv.Key.(*ast.Ident); ok {
						if v, ok := info.Uses[id].(*types.Var); ok && funcTyped(v) {
							set(v).exprs = append(set(v).exprs, srcExpr{e: kv.Value, m: m})
						}
					}
				} else if i < st.NumFields() && funcTyped(st.Field(i)) {
					v := st.Field(i)
					set(v).exprs = append(set(v).exprs, srcExpr{e: e, m: m})
				}
			}
		}
		return true
	})
}

// What a call through a function value can call: the values stored in its
// variable or field, or else every address-taken function of its
// signature. Standard functions it can hold are returned apart, for
// judging.
func (g *graph) targets(c dynCall) ([]*node, []types.Object) {
	if c.v != nil {
		if g.resolved == nil {
			g.resolved = map[*types.Var]*resolution{}
		}
		r := g.resolved[c.v]
		if r == nil {
			nodes, std, ok := g.resolve(c.v, map[*types.Var]bool{})
			r = &resolution{nodes, std, ok}
			g.resolved[c.v] = r
		}
		if r.ok {
			return r.nodes, r.std
		}
	}
	if hasTypeParam(c.sig) {
		var std []types.Object
		for _, objs := range g.stdAddr {
			std = append(std, objs...)
		}
		return g.anyAddr, std
	}
	key := g.sigKey(c.sig)
	return g.addr[key], g.stdAddr[key]
}

// A call's targets, with the standard functions among them judged once.
type dynResult struct {
	nodes []*node
	marks []judged
}

func (g *graph) dynTargets(c dynCall) *dynResult {
	key := any(c.v)
	if c.v == nil {
		key = g.sigKey(c.sig)
	}
	if g.dynMemo == nil {
		g.dynMemo = map[any]*dynResult{}
	}
	if d, ok := g.dynMemo[key]; ok {
		return d
	}
	nodes, std := g.targets(c)
	d := &dynResult{nodes: nodes}
	seen := map[types.Object]bool{}
	for _, o := range std {
		if seen[o] {
			continue
		}
		seen[o] = true
		if v, what := g.w.judgeStd(o); v != fine {
			d.marks = append(d.marks, judged{v, what})
		}
	}
	g.dynMemo[key] = d
	return d
}

// Whether a declared function is used as a value anywhere in the graph.
func (g *graph) addrOf(f *types.Func) bool {
	n := g.funcs[f.Origin()]
	return n == nil || g.isAddr[n]
}

func (g *graph) resolve(v *types.Var, seen map[*types.Var]bool) (nodes []*node, std []types.Object, ok bool) {
	if seen[v] {
		return nil, nil, true
	}
	seen[v] = true
	if g.params[v] {
		// A parameter holds what its function's callers pass. A declared
		// function no one uses as a value is entered only through calls
		// that name it, and each such caller reads or names what it
		// passes, so reaching the caller already reaches the value. A
		// method can be called through an interface and a literal through
		// a variable, by callers the graph cannot name: those parameters,
		// and any one assigned in its function, hold anything of their
		// signature.
		owner := g.owner[v]
		if owner == nil || g.addrOf(owner) || g.sources[v] != nil {
			return nil, nil, false
		}
		if sig, ok := owner.Type().(*types.Signature); !ok || sig.Recv() != nil {
			return nil, nil, false
		}
		return nil, nil, true
	}
	s := g.sources[v]
	if s == nil || s.bad {
		return nil, nil, false
	}
	// An exported variable or field can be set from outside the graph.
	if g.std && v.Exported() {
		return nil, nil, false
	}
	if !g.std && v.Pkg() != nil && !g.module(v.Pkg()) {
		return nil, nil, false
	}
	for _, src := range s.exprs {
		info := src.m.info
		switch e := unparen(src.e).(type) {
		case *ast.FuncLit:
			n := g.lits[e]
			if n == nil {
				return nil, nil, false
			}
			nodes = append(nodes, n)
		case *ast.Ident:
			switch o := info.Uses[e].(type) {
			case *types.Nil:
			case *types.Func:
				if m := g.funcs[o.Origin()]; m != nil {
					nodes = append(nodes, m)
				} else if !g.module(o.Pkg()) {
					std = append(std, o)
				}
			case *types.Var:
				n2, s2, ok := g.resolve(o, seen)
				if !ok {
					return nil, nil, false
				}
				nodes, std = append(nodes, n2...), append(std, s2...)
			default:
				return nil, nil, false
			}
		case *ast.SelectorExpr:
			if sel := info.Selections[e]; sel != nil {
				switch sel.Kind() {
				case types.MethodVal:
					if types.IsInterface(sel.Recv()) || isTypeParam(sel.Recv()) {
						return nil, nil, false
					}
					f := sel.Obj().(*types.Func)
					if m := g.funcs[f.Origin()]; m != nil {
						nodes = append(nodes, m)
					} else {
						std = append(std, f)
					}
				case types.FieldVal:
					fv, _ := sel.Obj().(*types.Var)
					if fv == nil {
						return nil, nil, false
					}
					n2, s2, ok := g.resolve(fv, seen)
					if !ok {
						return nil, nil, false
					}
					nodes, std = append(nodes, n2...), append(std, s2...)
				default:
					return nil, nil, false
				}
			} else if f, ok := info.Uses[e.Sel].(*types.Func); ok {
				if m := g.funcs[f.Origin()]; m != nil {
					nodes = append(nodes, m)
				} else {
					std = append(std, f)
				}
			} else {
				return nil, nil, false
			}
		default:
			return nil, nil, false
		}
	}
	return nodes, std, true
}

func (g *graph) selector(n *node, x *ast.SelectorExpr) {
	info := n.pkg.info
	s := info.Selections[x]
	if s == nil {
		return // a qualified identifier: ident() sees its Sel
	}
	if s.Kind() == types.FieldVal {
		if v, ok := s.Obj().(*types.Var); ok {
			g.read(n, v, x.Sel.Pos())
		}
		return
	}
	f, ok := s.Obj().(*types.Func)
	if !ok {
		return
	}
	recv := s.Recv()
	// A method an embedded interface field promotes is still a call
	// through that interface.
	if sig, ok := f.Type().(*types.Signature); ok && sig.Recv() != nil && types.IsInterface(sig.Recv().Type()) {
		recv = sig.Recv().Type()
	}
	if types.IsInterface(recv) || isTypeParam(recv) {
		n.iface = append(n.iface, ifaceCall{name: f.Name(), recv: recv})
		if f.Pkg() != nil && !g.module(f.Pkg()) && !g.std {
			if v, what := g.w.judgeStd(f); v != fine {
				n.marks = append(n.marks, mark{kind: v, what: what, pos: x.Pos(), at: n})
			}
		}
		if s.Kind() == types.MethodExpr || !g.calledAt(n, x) {
			// A method value taken through an interface names no body:
			// whoever calls it makes the interface call.
			m := &node{pkg: n.pkg, label: n.label + " (method value " + f.Name() + ")", site: n.site, decl: n.decl, file: n.file, walked: true, iface: []ifaceCall{{name: f.Name(), recv: recv}}}
			g.values = append(g.values, m)
			g.takeAddress(m, info.TypeOf(x))
		}
		return
	}
	g.object(n, f, x.Sel.Pos())
	if s.Kind() == types.MethodExpr || !g.calledAt(n, x) {
		if m := g.funcs[f.Origin()]; m != nil {
			g.takeAddress(m, info.TypeOf(x))
		} else if !g.std {
			key := g.sigKey(info.TypeOf(x))
			g.stdAddr[key] = append(g.stdAddr[key], f)
			if v, what := g.w.judgeStd(f); v != fine {
				n.marks = append(n.marks, mark{kind: v, what: what, pos: x.Pos(), at: n, value: true})
			}
		}
	}
}

func isTypeParam(t types.Type) bool {
	if p, ok := t.(*types.Pointer); ok {
		t = p.Elem()
	}
	_, ok := t.(*types.TypeParam)
	return ok
}

// Whether a selector or identifier is the function a call calls.
func (g *graph) calledAt(n *node, e ast.Expr) bool { return n.callees[e] }

func (g *graph) module(p *types.Package) bool { return g.inGraph[p] }

func (g *graph) ident(n *node, x *ast.Ident) {
	info := n.pkg.info
	obj := info.Uses[x]
	if obj == nil || obj.Pkg() == nil {
		return
	}
	if f, ok := obj.(*types.Func); ok {
		if sig, ok := f.Type().(*types.Signature); ok && sig.Recv() != nil {
			return // a method, which selector() follows
		}
	}
	if v, ok := obj.(*types.Var); ok && !v.IsField() {
		g.read(n, v, x.Pos())
	}
	if !g.module(obj.Pkg()) {
		if g.std {
			g.w.std.crossRef(n, obj, x.Pos())
			return
		}
		if v, what := g.w.judgeStd(obj); v != fine {
			n.marks = append(n.marks, mark{kind: v, what: what, pos: x.Pos(), at: n, value: !g.calledAt(n, x)})
		}
		if f, ok := obj.(*types.Func); ok && !g.calledAt(n, x) {
			key := g.sigKey(f.Type())
			g.stdAddr[key] = append(g.stdAddr[key], f)
		}
		return
	}
	f, ok := obj.(*types.Func)
	if !ok {
		return
	}
	g.object(n, f, x.Pos())
	if !g.calledAt(n, x) {
		if m := g.funcs[f.Origin()]; m != nil {
			g.takeAddress(m, info.TypeOf(x))
		}
	}
}

// A reference to a known function or method.
func (g *graph) object(n *node, f *types.Func, pos token.Pos) {
	if f.Pkg() == nil {
		return
	}
	if !g.module(f.Pkg()) {
		if g.std {
			g.w.std.crossRef(n, f, pos)
			return
		}
		if v, what := g.w.judgeStd(f); v != fine {
			n.marks = append(n.marks, mark{kind: v, what: what, pos: pos, at: n})
		}
		return
	}
	if m := g.funcs[f.Origin()]; m != nil {
		n.edges = append(n.edges, edge{to: m})
	}
}

// What can run from the roots: each node reached, and whether it was
// reached outside every subtest function.
type reach struct {
	top, sub map[*node]*node // node → the node it was reached from
	marks    []reached
}

type reached struct {
	mark
	sub  bool
	path []string
}

func (g *graph) reach(roots []*node) *reach {
	r := &reach{top: map[*node]*node{}, sub: map[*node]*node{}}
	type item struct {
		n    *node
		sub  bool
		from *node
	}
	queue := []item{}
	for _, root := range roots {
		queue = append(queue, item{n: root, from: nil})
	}
	for len(queue) > 0 {
		it := queue[0]
		queue = queue[1:]
		seen := r.top
		if it.sub {
			seen = r.sub
		}
		if _, ok := seen[it.n]; ok {
			continue
		}
		seen[it.n] = it.from
		e := g.expand(it.n)
		for _, x := range e.succ {
			queue = append(queue, item{n: x.to, sub: it.sub || x.sub, from: it.n})
		}
		for _, m := range e.marks {
			r.marks = append(r.marks, reached{mark: m, sub: it.sub, path: r.path(it.n, it.sub)})
		}
	}
	return r
}

// The chain of nodes from a root to n.
func (r *reach) path(n *node, sub bool) []string {
	out := []string{}
	for steps := 0; n != nil && steps < 64; steps++ {
		out = append(out, n.label)
		from, ok := r.top[n]
		if sub {
			if f, ok2 := r.sub[n]; ok2 {
				from, ok = f, true
			}
		}
		if !ok {
			break
		}
		n = from
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out
}

func hasTypeParam(t types.Type) bool {
	return containsTypeParam(t, map[types.Type]bool{})
}

func containsTypeParam(t types.Type, seen map[types.Type]bool) bool {
	if seen[t] {
		return false
	}
	seen[t] = true
	switch t := t.(type) {
	case *types.TypeParam:
		return true
	case *types.Signature:
		for _, tup := range []*types.Tuple{t.Params(), t.Results()} {
			for i := 0; i < tup.Len(); i++ {
				if containsTypeParam(tup.At(i).Type(), seen) {
					return true
				}
			}
		}
	case *types.Pointer:
		return containsTypeParam(t.Elem(), seen)
	case *types.Slice:
		return containsTypeParam(t.Elem(), seen)
	case *types.Array:
		return containsTypeParam(t.Elem(), seen)
	case *types.Map:
		return containsTypeParam(t.Key(), seen) || containsTypeParam(t.Elem(), seen)
	case *types.Chan:
		return containsTypeParam(t.Elem(), seen)
	case *types.Named:
		for i := 0; i < t.TypeArgs().Len(); i++ {
			if containsTypeParam(t.TypeArgs().At(i), seen) {
				return true
			}
		}
	}
	return false
}

// Every method of every module type inside t: code outside the module
// (fmt, encoding, sort, reflection) can call any of them on a value it is
// given.
func (g *graph) typeMethods(t types.Type, seen map[types.Type]bool, visit func(*node), std func(*types.Named)) {
	if t == nil || seen[t] {
		return
	}
	seen[t] = true
	switch t := t.(type) {
	case *types.Alias:
		g.typeMethods(types.Unalias(t), seen, visit, std)
	case *types.Named:
		o := t.Origin().Obj()
		if o.Pkg() != nil && g.module(o.Pkg()) {
			for _, m := range g.methods[o] {
				visit(m)
			}
			g.typeMethods(t.Underlying(), seen, visit, std)
		} else if o.Pkg() != nil {
			std(t)
		}
		for i := 0; i < t.TypeArgs().Len(); i++ {
			g.typeMethods(t.TypeArgs().At(i), seen, visit, std)
		}
	case *types.Pointer:
		g.typeMethods(t.Elem(), seen, visit, std)
	case *types.Slice:
		g.typeMethods(t.Elem(), seen, visit, std)
	case *types.Array:
		g.typeMethods(t.Elem(), seen, visit, std)
	case *types.Map:
		g.typeMethods(t.Key(), seen, visit, std)
		g.typeMethods(t.Elem(), seen, visit, std)
	case *types.Chan:
		g.typeMethods(t.Elem(), seen, visit, std)
	case *types.Struct:
		for i := 0; i < t.NumFields(); i++ {
			g.typeMethods(t.Field(i).Type(), seen, visit, std)
		}
	case *types.Tuple:
		for i := 0; i < t.Len(); i++ {
			g.typeMethods(t.At(i).Type(), seen, visit, std)
		}
	case *types.Signature:
		g.typeMethods(t.Params(), seen, visit, std)
		g.typeMethods(t.Results(), seen, visit, std)
	}
}

// The source of a declaration, for a join record's hash.
func (g *graph) source(n *node) string {
	start := g.w.fset.Position(n.decl.Pos())
	end := g.w.fset.Position(n.decl.End())
	src := n.pkg.src[start.Filename]
	if src == nil || end.Offset > len(src) {
		return ""
	}
	return string(src[start.Offset:end.Offset])
}

func sortedKeys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// The name of a method's receiver type, from its declaration.
func recvName(e ast.Expr) string {
	for {
		switch x := e.(type) {
		case *ast.StarExpr:
			e = x.X
		case *ast.ParenExpr:
			e = x.X
		case *ast.IndexExpr:
			e = x.X
		case *ast.IndexListExpr:
			e = x.X
		case *ast.Ident:
			return x.Name
		default:
			return ""
		}
	}
}

// What reaching a node adds, as reach finds it: the nodes it leads to
// and the marks it holds, its calls' included. Kept per node.
type expansion struct {
	succ  []edge
	marks []mark
}

func (g *graph) expand(n *node) *expansion {
	if e, ok := g.expanded[n]; ok {
		return e
	}
	g.walk(n)
	e := &expansion{succ: append([]edge{}, n.edges...), marks: append([]mark{}, n.marks...)}
	for _, call := range n.iface {
		for _, m := range g.byName[call.name] {
			e.succ = append(e.succ, edge{to: m})
		}
		if v, what := g.w.judgeDispatch(call); v != fine {
			e.marks = append(e.marks, mark{kind: v, what: what, at: n})
		}
	}
	for _, c := range n.dynamic {
		d := g.dynTargets(c)
		for _, m := range d.nodes {
			e.succ = append(e.succ, edge{to: m})
		}
		for _, j := range d.marks {
			e.marks = append(e.marks, mark{kind: j.v, what: j.what + ", through a function value", at: n})
		}
	}
	seen := map[types.Type]bool{}
	for _, t := range n.types {
		g.typeMethods(t, seen, func(m *node) { e.succ = append(e.succ, edge{to: m}) }, func(named *types.Named) {
			if why, ok := g.w.std.typeSpawns(named); ok {
				e.marks = append(e.marks, mark{kind: spawn, what: "a value of a standard type whose method can start goroutines when called through an interface: " + why, at: n})
			}
		})
	}
	if g.expanded == nil {
		g.expanded = map[*node]*expansion{}
	}
	g.expanded[n] = e
	return e
}

// What each node can reach, summarized once for every target: the marks
// it reaches at all, and those it reaches outside every subtest function.
type summary struct {
	index map[*node]int
	marks []mark
	all   [][]uint64 // per node, a bit per mark
	top   [][]uint64
}

func (g *graph) summarize(roots []*node) *summary {
	s := &summary{index: map[*node]int{}}
	var nodes []*node
	var visit func(n *node)
	visit = func(n *node) {
		if _, ok := s.index[n]; ok {
			return
		}
		s.index[n] = len(nodes)
		nodes = append(nodes, n)
		for _, e := range g.expand(n).succ {
			visit(e.to)
		}
	}
	for _, r := range roots {
		visit(r)
	}
	markIndex := map[mark]int{}
	own := make([][]int, len(nodes))
	for i, n := range nodes {
		for _, m := range g.expand(n).marks {
			k, ok := markIndex[m]
			if !ok {
				k = len(s.marks)
				markIndex[m] = k
				s.marks = append(s.marks, m)
			}
			own[i] = append(own[i], k)
		}
	}
	words := (len(s.marks) + 63) / 64
	closure := func(follow func(edge) bool) [][]uint64 {
		// Tarjan's components, each with the union of what it and its
		// successors hold.
		out := make([][]uint64, len(nodes))
		index := make([]int, len(nodes))
		low := make([]int, len(nodes))
		on := make([]bool, len(nodes))
		for i := range index {
			index[i] = -1
		}
		var stack []int
		next := 0
		var strong func(v int)
		strong = func(v int) {
			index[v], low[v] = next, next
			next++
			stack = append(stack, v)
			on[v] = true
			for _, e := range g.expand(nodes[v]).succ {
				if !follow(e) {
					continue
				}
				w := s.index[e.to]
				if index[w] < 0 {
					strong(w)
					low[v] = min(low[v], low[w])
				} else if on[w] {
					low[v] = min(low[v], index[w])
				}
			}
			if low[v] != index[v] {
				return
			}
			var members []int
			for {
				w := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				on[w] = false
				members = append(members, w)
				if w == v {
					break
				}
			}
			bits := make([]uint64, words)
			for _, m := range members {
				for _, k := range own[m] {
					bits[k/64] |= 1 << (k % 64)
				}
				for _, e := range g.expand(nodes[m]).succ {
					if !follow(e) {
						continue
					}
					if o := out[s.index[e.to]]; o != nil {
						for i := range bits {
							bits[i] |= o[i]
						}
					}
				}
			}
			for _, m := range members {
				out[m] = bits
			}
		}
		for v := range nodes {
			if index[v] < 0 {
				strong(v)
			}
		}
		return out
	}
	s.all = closure(func(edge) bool { return true })
	s.top = closure(func(e edge) bool { return !e.sub })
	return s
}

// The marks a node reaches, outside subtests only when top is set.
func (s *summary) reached(n *node, top bool) []mark {
	bits := s.all
	if top {
		bits = s.top
	}
	var out []mark
	for k, m := range s.marks {
		if bits[s.index[n]][k/64]&(1<<(k%64)) != 0 {
			out = append(out, m)
		}
	}
	return out
}
