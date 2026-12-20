package main

import "go/types"

// The packages the guard models by hand (modeled in std.go): what a
// module's code may use from them. Anything else from them is uncertain and
// fails a proof, until reviewed here.

// Testing's methods and functions a test may call on one goroutine: Run
// waits for its subtest, Fuzz runs its seeds in turn without -fuzz, and
// Cleanup runs on the test's own goroutine.
var testingSerial = set(
	// Methods of T, B, F, TB and their common part.
	"Attr", "ArtifactDir", "Chdir", "Cleanup", "Context", "Deadline", "Error", "Errorf",
	"Fail", "FailNow", "Failed", "Fatal", "Fatalf", "Helper", "Log", "Logf", "Name",
	"Output", "Setenv", "Skip", "SkipNow", "Skipf", "Skipped", "TempDir",
	"Run", "Add", "Fuzz",
	"ReportAllocs", "ResetTimer", "StartTimer", "StopTimer", "ReportMetric", "SetBytes", "Elapsed", "Loop",
	// Functions.
	"Short", "Verbose", "Testing", "AllocsPerRun", "CoverMode", "Coverage",
)

// Testing's methods that run a test's work beside other work: the testing
// package joins it before the test ends.
var testingParallel = set("Parallel", "RunParallel")

// The runtime's functions a test may call, and those that run code on
// another goroutine (a finalizer or cleanup runs on the runtime's own).
var runtimeSerial = set(
	"GC", "ReadMemStats", "NumGoroutine", "NumCPU", "GOMAXPROCS", "Gosched", "KeepAlive",
	"Caller", "Callers", "CallersFrames", "FuncForPC", "Stack", "Version", "GOROOT",
	"LockOSThread", "UnlockOSThread", "Goexit", "Breakpoint", "NumCgoCall",
	// Methods of runtime's types (Frames, Func, MemStats, Error...).
	"Next", "Name", "Entry", "FileLine", "Error", "RuntimeError",
)
var runtimeSpawn = set("SetFinalizer", "AddCleanup")

// iter.Pull runs its sequence on a goroutine of its own.
var iterSpawn = set("Pull", "Pull2")

// reflect's ways to call a method or function chosen at run time: the
// guard cannot follow them.
var reflectDispatch = set("Method", "MethodByName", "Call", "CallSlice", "MakeFunc")

// unsafe's operations checkptr has nothing to check in: constants.
var unsafeConstant = set("Sizeof", "Alignof", "Offsetof")

func set(names ...string) map[string]bool {
	m := map[string]bool{}
	for _, n := range names {
		m[n] = true
	}
	return m
}

// What a module reference to a standard object amounts to.
type verdict int

const (
	fine      verdict = iota
	spawn             // starts a goroutine running work the test can reach
	parallel          // t.Parallel or b.RunParallel
	unsafeOp          // an operation checkptr checks
	uncertain         // the guard cannot tell
)

// The standard object's receiver type name, for a method.
func recvOf(f *types.Func) string {
	sig, ok := f.Type().(*types.Signature)
	if !ok || sig.Recv() == nil {
		return ""
	}
	if t, ok := recvType(sig).(*types.Named); ok {
		return t.Origin().Obj().Name()
	}
	return ""
}

// A method's receiver type without its pointer, under its own name: a
// method may be declared on an alias of its type, or of a pointer to it.
func recvType(sig *types.Signature) types.Type {
	t := types.Unalias(sig.Recv().Type())
	if p, ok := t.(*types.Pointer); ok {
		t = types.Unalias(p.Elem())
	}
	return t
}

type judged struct {
	v    verdict
	what string
}

func (w *world) judgeStd(obj types.Object) (verdict, string) {
	if j, ok := w.judgedStd[obj]; ok {
		return j.v, j.what
	}
	v, what := w.judgeStdOnce(obj)
	if w.judgedStd == nil {
		w.judgedStd = map[types.Object]judged{}
	}
	w.judgedStd[obj] = judged{v, what}
	return v, what
}

func (w *world) judgeStdOnce(obj types.Object) (verdict, string) {
	pkg := obj.Pkg().Path()
	name := obj.Name()
	f, isFunc := obj.(*types.Func)
	v, isVar := obj.(*types.Var)
	isVar = isVar && !v.IsField() && v.Parent() == v.Pkg().Scope()
	if _, field := obj.(*types.Var); field && !isVar {
		return fine, "" // a field, or a local
	}
	switch {
	case pkg == "unsafe":
		if unsafeConstant[name] {
			return fine, ""
		}
		return unsafeOp, "unsafe." + name
	case pkg == "testing":
		if !isFunc && !isVar {
			return fine, ""
		}
		if testingParallel[name] {
			return parallel, "testing " + name
		}
		if isFunc && testingSerial[name] {
			return fine, ""
		}
		return uncertain, "testing." + name + ", which the guard has not reviewed (scripts/raceguard/model.go)"
	case pkg == "runtime":
		if !isFunc && !isVar {
			return fine, ""
		}
		if runtimeSpawn[name] {
			return spawn, "runtime." + name + ", which runs code on another goroutine"
		}
		if isFunc && runtimeSerial[name] || isVar && (name == "GOOS" || name == "GOARCH" || name == "MemProfileRate") {
			return fine, ""
		}
		return uncertain, "runtime." + name + ", which the guard has not reviewed (scripts/raceguard/model.go)"
	case pkg == "iter":
		if iterSpawn[name] {
			return spawn, "iter." + name + ", which runs a sequence on a goroutine of its own"
		}
		return fine, ""
	case modeled(pkg):
		if !isFunc && !isVar {
			return fine, ""
		}
		return uncertain, pkg + "." + name + ", from a package the guard has not reviewed (scripts/raceguard/model.go)"
	case pkg == "reflect" && isFunc && reflectDispatch[name]:
		return uncertain, "reflect " + name + ", which calls a method or function chosen at run time"
	}
	if !isFunc {
		return fine, ""
	}
	if why, ok := w.std.spawns(pkg, recvOf(f), name); ok {
		label := pkg + "." + name
		if r := recvOf(f); r != "" {
			label = pkg + "." + r + "." + name
		}
		return spawn, label + " (" + why + ")"
	}
	return fine, ""
}

// What a call through an interface or type parameter to a method of this
// name could reach in the standard library.
func (w *world) judgeDispatch(call ifaceCall) (verdict, string) {
	name := call.name
	if testingParallel[name] {
		return parallel, "a call through an interface to a method named " + name
	}
	if reflectDispatch[name] {
		return uncertain, "a call through an interface to a method named " + name + ", like reflect's dynamic calls"
	}
	if runtimeSpawn[name] || iterSpawn[name] {
		return spawn, "a call through an interface to a method named " + name
	}
	if why, ok := w.std.dispatch(call.recv, name); ok {
		return spawn, "a call through an interface to " + name + ", which can reach " + why
	}
	return fine, ""
}
