package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"sort"
	"strings"
)

// The reviewed record (scripts/go-race-exempt.json): the targets that run
// in the native pass alone, and the declarations reviewed as joining every
// goroutine they start, with a hash of each one's source.
type record struct {
	Exempt map[string][]string          `json:"exempt"`
	Joined map[string]map[string]string `json:"joined"`
}

type pkgReport struct {
	// Every target `go test -race -list` should list, from the test files.
	Targets []string `json:"targets"`
	// Every target the native pass's `go test -list` should list.
	NativeTargets []string `json:"nativeTargets"`
	// The recorded targets proved to run on one goroutine with no unsafe.
	Exempt []string `json:"exempt"`
	// Targets that may call t.Parallel on their own test: the package's
	// top-level parallel group, which must run in one race invocation.
	Parallel []string `json:"parallel"`
	// Targets that reach a goroutine, t.Parallel, unsafe or uncertainty.
	Concurrent []string `json:"concurrent"`
	// What the guard could not follow in a package with no records.
	Uncertain []string `json:"uncertain,omitempty"`
	// The package's tests could not be typed, so nothing is known of them.
	Unanalyzed bool `json:"unanalyzed,omitempty"`
}

type report struct {
	Packages map[string]*pkgReport `json:"packages"`
	Problems []string              `json:"problems"`
}

// The hash a join record keeps for a declaration's source.
func hashOf(src string) string {
	sum := sha256.Sum256([]byte(src))
	return "sha256:" + hex.EncodeToString(sum[:8])
}

func describe(r reached, w *world) string {
	where := ""
	if r.pos.IsValid() {
		where = " at " + w.fset.Position(r.pos).String()
	}
	path := ""
	if len(r.path) > 1 {
		path = " (" + strings.Join(r.path, " → ") + ")"
	}
	return r.what + where + path
}

// analyze lists the patterns' packages and derives their plans and the
// record's proofs. Every problem is a reason to stop.
func analyze(dir string, patterns []string, rec record, whole bool) (*report, error) {
	w, err := load(dir, patterns)
	if err != nil {
		return nil, err
	}
	rep := &report{Packages: map[string]*pkgReport{}, Problems: []string{}}
	problem := func(format string, args ...any) {
		rep.Problems = append(rep.Problems, fmt.Sprintf(format, args...))
	}
	native, err := listNative(dir, patterns)
	if err != nil {
		return nil, err
	}
	nativeAll := map[string]*listed{}
	for _, l := range native {
		nativeAll[l.ID] = l
	}
	for _, l := range native {
		if l.DepOnly || l.ForTest != "" || strings.HasSuffix(l.ID, ".test") || l.Standard {
			continue
		}
		pr := rep.Packages[l.ID]
		if pr == nil {
			pr = &pkgReport{Targets: []string{}, Exempt: []string{}, Parallel: []string{}, Concurrent: []string{}}
			rep.Packages[l.ID] = pr
		}
		pr.NativeTargets = []string{}
		if l.Error != nil {
			pr.Uncertain = append(pr.Uncertain, l.ID+" (native build): "+l.Error.Err)
			continue
		}
		targets, err := enumerate(l)
		if err != nil {
			pr.Uncertain = append(pr.Uncertain, l.ID+" (native build): "+err.Error())
			continue
		}
		seen := map[string]bool{}
		for _, t := range targets {
			if !seen[t.name] {
				seen[t.name] = true
				pr.NativeTargets = append(pr.NativeTargets, t.name)
			}
		}
		sort.Strings(pr.NativeTargets)
	}
	analyzed := map[string]bool{}
	for _, root := range w.roots {
		analyzed[root.ID] = true
		recorded := rec.Exempt[root.ID]
		joined := rec.Joined[root.ID]
		pr := rep.Packages[root.ID]
		if pr == nil {
			pr = &pkgReport{Targets: []string{}, NativeTargets: []string{}, Exempt: []string{}, Parallel: []string{}, Concurrent: []string{}}
			rep.Packages[root.ID] = pr
		}
		// Uncertainty fails a package's proofs; a package with no records
		// keeps it as a note.
		relevant := len(recorded) > 0 || len(joined) > 0
		note := func(format string, args ...any) {
			msg := fmt.Sprintf(format, args...)
			if relevant {
				rep.Problems = append(rep.Problems, msg)
			} else {
				pr.Uncertain = append(pr.Uncertain, msg)
			}
		}
		if root.Error != nil {
			note("%s: %s", root.ID, root.Error.Err)
			continue
		}
		targets, err := enumerate(root)
		if err != nil {
			note("%s: reading its test files: %v", root.ID, err)
			continue
		}
		count := map[string]int{}
		for _, t := range targets {
			count[t.name]++
		}
		for name := range count {
			pr.Targets = append(pr.Targets, name)
		}
		sort.Strings(pr.Targets)
		main, closure := w.binary(root)
		if main == nil {
			for _, name := range recorded {
				problem("%s %s is recorded as exempt, but the package has no tests", root.ID, name)
			}
			continue
		}
		// The binary's module packages, typed from source.
		var pkgs []*modPkg
		typed, followed := true, true
		for _, l := range append(closure, main) {
			if l.Error != nil {
				note("%s (in %s's tests): %s", l.ID, root.ID, l.Error.Err)
				typed = false
			}
			for _, e := range l.DepsErrors {
				note("%s (in %s's tests): %s", l.ID, root.ID, e.Err)
				typed = false
			}
			if l.Standard || l == main {
				continue
			}
			if !l.module() {
				note("%s's tests import %s, from outside the module and the standard library, which the guard does not analyze", root.ID, l.ID)
				followed = false
				continue
			}
			for _, other := range [][]string{l.CgoFiles, l.SFiles, l.CFiles, l.CXXFiles, l.MFiles, l.FFiles, l.SysoFiles, l.SwigFiles} {
				if len(other) > 0 {
					note("%s (in %s's tests) has non-Go source %s, which the guard cannot follow", l.ID, root.ID, strings.Join(other, ", "))
					followed = false
				}
			}
			m := w.check(l.ID)
			if m.err != nil {
				note("%s (in %s's tests): %v", l.ID, root.ID, m.err)
				typed = false
				continue
			}
			pkgs = append(pkgs, m)
		}
		if !typed {
			pr.Unanalyzed = true
			continue
		}
		// An exempt target runs in the native pass alone, so the native
		// build must be the code the guard reads: the same module
		// packages, from the same files.
		if diff := buildsDiffer(closure, nativeAll, root.ID); diff != "" {
			note("%s's tests build differently without race detection: %s", root.ID, diff)
			followed = false
		}
		g := newGraph(w, pkgs, false)
		for _, p := range g.problems {
			note("%s's tests: %s", root.ID, p)
			followed = false
		}
		// Each target's function, in the test variant or the external test
		// package.
		nodes := map[string][]*node{}
		for obj, n := range g.funcs {
			if n.pkg.l.ForTest != root.ID || obj.Parent() != n.pkg.types.Scope() {
				continue
			}
			if count[obj.Name()] > 0 {
				nodes[obj.Name()] = append(nodes[obj.Name()], n)
			}
		}
		// What each target reaches, from one summary of the binary's graph.
		var roots []*node
		for _, name := range pr.Targets {
			roots = append(roots, nodes[name]...)
		}
		sum := g.summarize(roots)
		concurrent := map[string]bool{}
		for _, name := range pr.Targets {
			if len(nodes[name]) == 0 {
				problem("%s %s: the guard found the target but not its function", root.ID, name)
				continue
			}
			top, any := false, false
			for _, n := range nodes[name] {
				for _, m := range sum.reached(n, true) {
					if m.kind == parallel || m.kind == uncertain {
						top = true
					}
				}
				any = any || len(sum.reached(n, false)) > 0
			}
			if top {
				pr.Parallel = append(pr.Parallel, name)
			}
			if any {
				pr.Concurrent = append(pr.Concurrent, name)
				concurrent[name] = true
			}
		}
		if len(recorded) == 0 && len(joined) == 0 {
			continue
		}
		// Each recorded target on its own first.
		var candidates []string
		seen := map[string]bool{}
		for _, name := range recorded {
			switch {
			case seen[name]:
				problem("%s %s is recorded twice", root.ID, name)
			case count[name] == 0:
				problem("%s %s is recorded as exempt, but Go does not list it: remove it or record its new name", root.ID, name)
			case count[name] > 1:
				problem("%s %s is recorded as exempt, but both the package's tests and its external tests define it", root.ID, name)
			case !slices.Contains(rep.Packages[root.ID].NativeTargets, name):
				problem("%s %s is recorded as exempt, but the native pass does not list it, so it would run in neither", root.ID, name)
			case concurrent[name]:
				// The path to what it reaches, for the explanation.
				problem("%s %s cannot be exempt from race: it reaches %s", root.ID, name, describe(g.reach(nodes[name]).marks[0], w))
			default:
				candidates = append(candidates, name)
			}
			seen[name] = true
		}
		fail := func(why string) {
			for _, name := range candidates {
				problem("%s %s cannot be exempt from race: %s", root.ID, name, why)
			}
			candidates = nil
		}
		if !followed {
			fail("the guard cannot follow the package's tests (above)")
		}
		// Work that runs around every test: init functions, package
		// initializers and TestMain.
		if ambient := g.reach(g.ambient); len(candidates) > 0 && len(ambient.marks) > 0 {
			fail("work that runs around every test reaches " + describe(ambient.marks[0], w))
		}
		// Nothing a hidden call could enter may have an effect.
		if len(candidates) > 0 {
			if hidden := g.hiddenEffects(); len(hidden) > 0 {
				for _, h := range hidden {
					problem("%s's tests: %s", root.ID, h)
				}
				fail("a call the guard cannot see could have an effect (above)")
			}
		}
		// Anything that starts work beside a test, reached or not, must be
		// reviewed as joining it before the test ends, or it could reach
		// an exempt test.
		sites := map[string]*node{}
		siteMarks := map[string]reached{}
		for _, m := range g.effects() {
			if m.kind == parallel || m.kind == unsafeOp {
				continue
			}
			key := m.at.site
			if m.at.pkg.path != root.ID {
				key = m.at.pkg.path + "." + key
			}
			if _, ok := sites[key]; !ok {
				sites[key], siteMarks[key] = m.at, m
			}
		}
		unjoined := false
		for _, key := range sortedKeys(sites) {
			want := hashOf(g.source(sites[key]))
			got, ok := joined[key]
			switch {
			case !ok && len(candidates) > 0:
				problem("%s: %s starts work beside a test through %s, and it is not reviewed as joining that work before the test ends. Review it and record \"%s\": \"%s\" under joined, or remove the package's exemptions", root.ID, key, describe(siteMarks[key], w), key, want)
				unjoined = true
			case ok && got != want:
				problem("%s: %s changed since its join was reviewed (recorded %s, now %s). Review it again and update the hash, or remove the package's exemptions", root.ID, key, got, want)
				unjoined = true
			}
		}
		for _, key := range sortedKeys(joined) {
			if _, ok := sites[key]; !ok {
				problem("%s: the join record for %s names nothing that starts work: remove it", root.ID, key)
			}
		}
		if unjoined {
			fail("work started beside the package's tests is not reviewed as joined (above)")
		}
		pr.Exempt = append(pr.Exempt, candidates...)
		sort.Strings(pr.Exempt)
	}
	if whole {
		for _, pkg := range sortedKeys(rec.Exempt) {
			if !analyzed[pkg] {
				problem("%s is recorded, but Go does not list it", pkg)
			}
		}
		for _, pkg := range sortedKeys(rec.Joined) {
			if !analyzed[pkg] {
				problem("%s has join records, but Go does not list it", pkg)
			}
		}
	}
	return rep, nil
}

// How a test binary's module packages differ between the race build and
// the native one: a package only one has, or one built from other files.
func buildsDiffer(race []*listed, native map[string]*listed, root string) string {
	_, nat := closureOf(native, root)
	files := func(l *listed) string {
		f := append(append([]string{}, l.GoFiles...), l.CgoFiles...)
		sort.Strings(f)
		return strings.Join(f, " ")
	}
	mod := map[string]*listed{}
	for _, l := range nat {
		if l.module() {
			mod[l.ID] = l
		}
	}
	var out []string
	for _, l := range race {
		if !l.module() {
			continue
		}
		n, ok := mod[l.ID]
		switch {
		case !ok:
			out = append(out, l.ID+" is in the race build alone")
		case files(l) != files(n):
			out = append(out, fmt.Sprintf("%s has %s under race and %s natively", l.ID, files(l), files(n)))
		}
		delete(mod, l.ID)
	}
	for _, id := range sortedKeys(mod) {
		out = append(out, id+" is in the native build alone")
	}
	return strings.Join(out, "; ")
}
