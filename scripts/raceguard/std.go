package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"os"
	"path/filepath"
	"strings"
)

// What the standard library can start, derived from its source on every
// run rather than kept in a list. Each standard package the listing holds
// is typed from source and followed on its own, dependencies first: a
// function or method spawns when it can reach a go statement through the
// package's calls and references, its calls through function values of a
// signature some function of the package with that signature could fill,
// its calls through an interface to a method of one of its own types, or a
// reference to another package's function, method or variable already
// found to spawn. The derivation over-approximates within a package; a
// false link can only fail a proof.
//
// Calls one standard package makes through an interface or a function
// value into another package's code are not followed: such a value was
// made by whoever named that code, which is where the guard judges it.
// Module code that holds a value of a standard type with a spawning method
// is judged as able to call it (typeMethods in reach.go).
//
// The packages modeled rather than derived (modeled(), model.go): the
// runtime starts goroutines of its own in every binary, which run no
// module code; testing runs the tests; and a few packages start goroutines
// through the runtime, with no go statement to find. The standard
// library's own use of them is trusted.
type stdWorld struct {
	w       *world
	done    bool
	checked map[string]*modPkg
	spawn   map[string]string            // "pkg|Recv|Name" → how it spawns
	addr    map[string]map[string]string // pkg → signature of a spawning address-taken function → which
	methods map[string][]stdMethod       // spawning exported methods by name
	broken  map[string]string
}

type stdMethod struct {
	recv  *types.Named
	label string
	why   string
}

func newStdWorld(w *world) *stdWorld {
	return &stdWorld{w: w, checked: map[string]*modPkg{}, spawn: map[string]string{}, addr: map[string]map[string]string{}, methods: map[string][]stdMethod{}, broken: map[string]string{}}
}

// Packages the guard models by hand instead of deriving.
func modeled(path string) bool {
	return path == "runtime" || strings.HasPrefix(path, "runtime/internal/") || strings.HasPrefix(path, "internal/runtime/") ||
		path == "testing" || strings.HasPrefix(path, "testing/") ||
		path == "iter" || path == "unsafe" || path == "internal/synctest"
}

// checkStd types a standard package from source, as the race build
// compiles it.
func (s *stdWorld) checkStd(id string) *modPkg {
	if m, ok := s.checked[id]; ok {
		return m
	}
	l := s.w.all[id]
	m := &modPkg{l: l, path: id, fset: s.w.fset, src: map[string][]byte{}}
	s.checked[id] = m
	if l == nil {
		m.err = fmt.Errorf("%s is not in the listing", id)
		return m
	}
	for _, name := range append(append([]string{}, l.GoFiles...), l.CgoFiles...) {
		path := filepath.Join(l.Dir, name)
		src, err := os.ReadFile(path)
		if err != nil {
			m.err = err
			return m
		}
		f, err := parser.ParseFile(s.w.fset, path, src, parser.SkipObjectResolution)
		if err != nil {
			m.err = err
			return m
		}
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
		FakeImportC: len(l.CgoFiles) > 0,
		Importer: importerFunc(func(path string) (*types.Package, error) {
			if path == "unsafe" {
				return types.Unsafe, nil
			}
			dep := path
			if mapped, ok := l.ImportMap[path]; ok {
				dep = mapped
			}
			c := s.checkStd(dep)
			if c.types == nil {
				return nil, fmt.Errorf("%s: %v", dep, c.err)
			}
			return c.types, nil
		}),
		Error: func(err error) {
			if firstErr == nil {
				firstErr = err
			}
		},
	}
	m.types, _ = conf.Check(id, s.w.fset, m.files, m.info)
	if firstErr != nil {
		m.err = firstErr
	}
	return m
}

func stdKey(f *types.Func) string { return f.Pkg().Path() + "|" + recvOf(f) + "|" + f.Name() }

func (s *stdWorld) derive() {
	if s.done {
		return
	}
	s.done = true
	for _, l := range s.w.order {
		if !l.Standard || modeled(l.ID) || strings.HasSuffix(l.ID, ".test") || l.ForTest != "" {
			continue
		}
		m := s.checkStd(l.ID)
		if m.err != nil {
			// What the guard cannot type, it cannot clear.
			s.broken[l.ID] = m.err.Error()
			continue
		}
		s.derivePackage(m)
	}
}

func (s *stdWorld) derivePackage(m *modPkg) {
	g := newGraph(s.w, []*modPkg{m}, true)
	nodes := []*node{}
	for _, n := range g.funcs {
		nodes = append(nodes, n)
	}
	for _, n := range g.ambient {
		nodes = append(nodes, n)
	}
	for _, n := range g.lits {
		nodes = append(nodes, n)
	}
	callers := map[*node][]*node{}
	link := func(from, to *node) { callers[to] = append(callers[to], from) }
	for _, n := range nodes {
		g.walk(n)
	}
	// Walking can find more literals, and method values.
	for _, n := range g.lits {
		nodes = append(nodes, n)
	}
	nodes = append(nodes, g.values...)
	seen := map[*node]bool{}
	why := map[*node]string{}
	queue := []*node{}
	for _, n := range nodes {
		if seen[n] {
			continue
		}
		seen[n] = true
		g.walk(n)
		for _, e := range n.edges {
			link(n, e.to)
		}
		for _, c := range n.dynamic {
			targets, others := g.targets(c)
			for _, t := range targets {
				link(n, t)
			}
			for _, o := range others {
				g.w.std.crossRef(n, o, n.body.Pos())
			}
		}
		for _, call := range n.iface {
			for _, t := range g.byName[call.name] {
				if t.recv != nil && (s.implementsAny(t.recv, call.recv)) {
					link(n, t)
				}
			}
		}
		for _, mk := range n.marks {
			if mk.kind == spawn {
				why[n] = mk.what + " at " + s.w.fset.Position(mk.pos).String()
				queue = append(queue, n)
				break
			}
		}
	}
	for len(queue) > 0 {
		n := queue[0]
		queue = queue[1:]
		for _, c := range callers[n] {
			if _, ok := why[c]; ok {
				continue
			}
			why[c] = "reaches " + n.label
			queue = append(queue, c)
		}
	}
	addr := map[string]string{}
	for key, ns := range g.addr {
		for _, n := range ns {
			if w, ok := why[n]; ok {
				addr[key] = n.label + " (" + w + ")"
			}
		}
	}
	s.addr[m.path] = addr
	for obj, n := range g.funcs {
		w, ok := why[n]
		if !ok {
			continue
		}
		s.spawn[stdKey(obj)] = w
		if n.recv != nil && ast.IsExported(obj.Name()) {
			s.methods[obj.Name()] = append(s.methods[obj.Name()], stdMethod{recv: n.recv, label: n.label, why: w})
		}
	}
	for _, n := range g.ambient {
		if w, ok := why[n]; ok {
			// A package variable whose value can start work.
			for _, name := range strings.Split(strings.TrimPrefix(n.site, "var "), ", ") {
				s.spawn[m.path+"||"+name] = w
			}
		}
	}
}

// A reference from one standard package's code to another's.
func (s *stdWorld) crossRef(n *node, obj types.Object, pos token.Pos) {
	path := obj.Pkg().Path()
	if modeled(path) {
		return
	}
	if why, ok := s.broken[path]; ok {
		n.marks = append(n.marks, mark{kind: spawn, what: "a package the guard could not type (" + why + ")", pos: pos, at: n})
		return
	}
	key := ""
	switch o := obj.(type) {
	case *types.Func:
		key = stdKey(o)
	case *types.Var:
		if o.IsField() || o.Parent() != o.Pkg().Scope() {
			return
		}
		key = path + "||" + o.Name()
	default:
		return
	}
	if why, ok := s.spawn[key]; ok {
		n.marks = append(n.marks, mark{kind: spawn, what: strings.ReplaceAll(key, "|", ".") + " (" + why + ")", pos: pos, at: n})
	}
}

// A call through another standard package's variable.
func (s *stdWorld) crossCall(n *node, v *types.Var, sig types.Type, pos token.Pos) {
	path := v.Pkg().Path()
	if modeled(path) || sig == nil {
		return
	}
	for key, which := range s.addr[path] {
		if key == sigText(sig.Underlying()) || hasTypeParam(sig) {
			n.marks = append(n.marks, mark{kind: spawn, what: "a call through " + path + "." + v.Name() + ", which can hold " + which, pos: pos, at: n})
			return
		}
	}
}

func typeKey(t types.Type) string {
	return types.TypeString(t, func(p *types.Package) string { return p.Path() })
}

// The methods of t and *t, by name.
func methodNamed(t types.Type, name string, pkgPath string) *types.Func {
	ms := types.NewMethodSet(types.NewPointer(t))
	for i := 0; i < ms.Len(); i++ {
		f := ms.At(i).Obj().(*types.Func)
		if f.Name() == name && (ast.IsExported(name) || f.Pkg() != nil && f.Pkg().Path() == pkgPath) {
			return f
		}
	}
	return nil
}

// Whether t could be the dynamic type of a value of recv: an interface, or
// a type parameter's constraint. Matched by method name and signature as
// text, so an interface from another typing of the same packages matches.
func (s *stdWorld) implementsAny(t *types.Named, recv types.Type) bool {
	var iface *types.Interface
	switch r := recv.(type) {
	case *types.TypeParam:
		iface, _ = r.Constraint().Underlying().(*types.Interface)
	default:
		iface, _ = recv.Underlying().(*types.Interface)
	}
	if iface == nil {
		return true
	}
	for i := 0; i < iface.NumMethods(); i++ {
		m := iface.Method(i)
		path := ""
		if m.Pkg() != nil {
			path = m.Pkg().Path()
		}
		f := methodNamed(t, m.Name(), path)
		if f == nil || sigText(f.Type()) != sigText(m.Type()) {
			return false
		}
	}
	return true
}

// A signature as text without parameter names or receiver.
func sigText(t types.Type) string {
	sig, ok := t.(*types.Signature)
	if !ok {
		return typeKey(t)
	}
	var b strings.Builder
	b.WriteString("func(")
	for i := 0; i < sig.Params().Len(); i++ {
		if i > 0 {
			b.WriteString(",")
		}
		if sig.Variadic() && i == sig.Params().Len()-1 {
			b.WriteString("...")
			b.WriteString(typeText(sig.Params().At(i).Type().(*types.Slice).Elem()))
		} else {
			b.WriteString(typeText(sig.Params().At(i).Type()))
		}
	}
	b.WriteString(")(")
	for i := 0; i < sig.Results().Len(); i++ {
		if i > 0 {
			b.WriteString(",")
		}
		b.WriteString(typeText(sig.Results().At(i).Type()))
	}
	b.WriteString(")")
	return b.String()
}

// Whether a standard function, variable or method spawns, and why.
func (s *stdWorld) spawns(pkg, recv, name string) (string, bool) {
	s.derive()
	if why, ok := s.broken[pkg]; ok {
		return "the guard could not type " + pkg + ": " + why, true
	}
	why, ok := s.spawn[pkg+"|"+recv+"|"+name]
	if !ok && recv == "" {
		why, ok = s.spawn[pkg+"||"+name]
	}
	return why, ok
}

// Whether a call through recv to a method of this name could reach a
// standard method that spawns.
func (s *stdWorld) dispatch(recv types.Type, name string) (string, bool) {
	s.derive()
	for _, m := range s.methods[name] {
		if s.implementsAny(m.recv, recv) {
			return m.label + " (" + m.why + ")", true
		}
	}
	return "", false
}

// The spawning exported methods of a standard type, which code holding a
// value of it might call through an interface.
func (s *stdWorld) typeSpawns(t *types.Named) (string, bool) {
	s.derive()
	o := t.Origin().Obj()
	if o.Pkg() == nil {
		return "", false
	}
	for name, ms := range s.methods {
		for _, m := range ms {
			if m.recv.Obj().Name() == o.Name() && m.recv.Obj().Pkg().Path() == o.Pkg().Path() {
				return m.label + " (" + m.why + "), a method of " + o.Pkg().Path() + "." + o.Name() + " (" + name + ")", true
			}
		}
	}
	return "", false
}
