package main

import (
	"fmt"
	"go/ast"
	"go/types"
	"sort"
)

// The rule a test binary that keeps exemptions must meet, over all of its
// module code, whether or not the guard thinks anything reaches it:
//
//   - no unsafe operation, anywhere;
//   - whatever can start work, call t.Parallel or do what the guard cannot
//     tell (an effect), or can reach one by name, is entered by name
//     alone: no method, no function or literal used as a value (work that
//     runs around every test is refused apart, in analyze);
//   - no standard function with an effect is used as a value.
//
// A call the guard cannot see the target of (through an interface, a
// stored function, reflection or the standard library) can only enter a
// method or a function used as a value, so under this rule it can enter
// nothing with an effect. What has one is then exactly what names it, and
// the routes a hidden call can take need no enumerating.
func (g *graph) hiddenEffects() []string {
	var out []string
	for _, m := range g.pkgs {
		out = append(out, g.unsafeUses(m)...)
	}
	nodes := g.nodes()
	callers := map[*node][]*node{}
	why := map[*node]mark{}
	var queue []*node
	for _, n := range nodes {
		for _, e := range n.edges {
			callers[e.to] = append(callers[e.to], n)
		}
		for _, m := range g.expand(n).marks {
			if m.value {
				out = append(out, fmt.Sprintf("%s uses %s as a value, which anything could call", n.label, m.what))
			}
			if _, ok := why[n]; !ok {
				why[n] = m
				queue = append(queue, n)
			}
		}
	}
	for len(queue) > 0 {
		n := queue[0]
		queue = queue[1:]
		for _, c := range callers[n] {
			if _, ok := why[c]; !ok {
				why[c] = why[n]
				queue = append(queue, c)
			}
		}
	}
	for n, m := range why {
		if entry := g.hiddenEntry(n); entry != "" {
			out = append(out, fmt.Sprintf("%s reaches %s and %s", n.label, describe(reached{mark: m}, g.w), entry))
		}
	}
	sort.Strings(out)
	return out
}

// Every piece of module code in the binary.
func (g *graph) nodes() []*node {
	var out []*node
	for _, n := range g.funcs {
		out = append(out, n)
	}
	out = append(out, g.ambient...)
	for _, n := range g.lits {
		out = append(out, n)
	}
	return append(out, g.values...)
}

// How a node can run without being named, if it can. (A literal called
// where it stands is named by its function, which is then checked itself.)
func (g *graph) hiddenEntry(n *node) string {
	switch {
	case n.method:
		return "is a method, which a call through an interface or reflection can enter"
	case g.isAddr[n]:
		return "is used as a value, which any call of its signature can enter"
	}
	return ""
}

// A package's unsafe operations, declarations and unreached code
// included: any use of package unsafe but its constants, and any
// expression whose type is at bottom unsafe.Pointer, however named.
func (g *graph) unsafeUses(m *modPkg) []string {
	seen := map[string]bool{}
	add := func(id ast.Node, what string) {
		seen[fmt.Sprintf("%s at %s, which checkptr checks", what, g.w.fset.Position(id.Pos()))] = true
	}
	for id, obj := range m.info.Uses {
		if obj.Pkg() == types.Unsafe && !unsafeConstant[obj.Name()] {
			add(id, "unsafe."+obj.Name())
		}
	}
	for e, tv := range m.info.Types {
		if isUnsafePointer(tv.Type) {
			add(e, "a value of type unsafe.Pointer")
		}
	}
	return sortedKeys(seen)
}

func isUnsafePointer(t types.Type) bool {
	if t == nil {
		return false
	}
	b, ok := t.Underlying().(*types.Basic)
	return ok && b.Kind() == types.UnsafePointer
}

// Every effect in the binary's module code, in a fixed order.
func (g *graph) effects() []reached {
	var out []reached
	for _, n := range g.nodes() {
		for _, m := range g.expand(n).marks {
			out = append(out, reached{mark: m})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.at.label != b.at.label {
			return a.at.label < b.at.label
		}
		if a.pos != b.pos {
			return a.pos < b.pos
		}
		return a.what < b.what
	})
	return out
}

// A type as text that identical types share: aliases resolved and
// parameter names left out, at any depth.
func typeText(t types.Type) string {
	switch t := types.Unalias(t).(type) {
	case *types.Pointer:
		return "*" + typeText(t.Elem())
	case *types.Slice:
		return "[]" + typeText(t.Elem())
	case *types.Array:
		return fmt.Sprintf("[%d]%s", t.Len(), typeText(t.Elem()))
	case *types.Map:
		return "map[" + typeText(t.Key()) + "]" + typeText(t.Elem())
	case *types.Chan:
		return fmt.Sprintf("chan%d %s", t.Dir(), typeText(t.Elem()))
	case *types.Signature:
		return sigText(t)
	case *types.Struct:
		s := "struct{"
		for i := 0; i < t.NumFields(); i++ {
			f := t.Field(i)
			s += fmt.Sprintf("%s %t %s %q;", f.Id(), f.Embedded(), typeText(f.Type()), t.Tag(i))
		}
		return s + "}"
	case *types.Interface:
		if t.NumMethods() == 0 {
			return typeKey(t)
		}
		s := "interface{"
		for i := 0; i < t.NumMethods(); i++ {
			s += t.Method(i).Id() + sigText(t.Method(i).Type()) + ";"
		}
		return s + "}"
	case *types.Named:
		s := typeKey(t.Origin().Obj().Type())
		for i := 0; i < t.TypeArgs().Len(); i++ {
			s += "," + typeText(t.TypeArgs().At(i))
		}
		return s
	default:
		return typeKey(t)
	}
}
