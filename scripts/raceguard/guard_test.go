package main

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
)

// The fixtures (testdata/mod, a module of its own) cover what #888 asks a
// proof to fail on, each beside a control that passes. testdata/other is a
// module outside it.
const fixtures = "testdata/mod"

func p(name string) string { return "fixture/" + name }

// One analysis with no records, shared by the tests that read only the
// plan: listing the fixtures compiles them, which takes a while.
var plain = sync.OnceValues(func() (*report, error) {
	return analyze(fixtures, []string{"./..."}, record{}, true)
})

func plainReport(t *testing.T) *report {
	t.Helper()
	rep, err := plain()
	if err != nil {
		t.Fatal(err)
	}
	return rep
}

func analyzeWith(t *testing.T, rec record) *report {
	t.Helper()
	rep, err := analyze(fixtures, []string{"./..."}, rec, true)
	if err != nil {
		t.Fatal(err)
	}
	return rep
}

func exempt(pkgs map[string][]string) record {
	rec := record{Exempt: map[string][]string{}, Joined: map[string]map[string]string{}}
	for pkg, names := range pkgs {
		rec.Exempt[p(pkg)] = names
	}
	return rec
}

// The problems naming a package (and a target, if given).
func problemsOf(rep *report, pkg, name string) []string {
	var out []string
	for _, pr := range rep.Problems {
		if strings.HasPrefix(pr, p(pkg)+" "+name) || name == "" && strings.HasPrefix(pr, p(pkg)) {
			out = append(out, pr)
		}
	}
	return out
}

// The targets Go would list, found apart from the listing: tests, fuzz
// targets and examples with output, non-ASCII names included, and a name
// both test packages define once.
func TestTargetsAsGoListsThem(t *testing.T) {
	rep := plainReport(t)
	for pkg, want := range map[string][]string{
		"safe":      {"ExampleSum", "FuzzSum", "TestSizeof", "TestSum"},
		"names":     {"Example_κι", "FuzzΣ", "TestΔ", "Test中文", "Test𝔸２"},
		"dupes":     {"TestInner", "TestOuter"},
		"helperpkg": {},
	} {
		got := rep.Packages[p(pkg)].Targets
		if !slices.Equal(got, want) {
			t.Errorf("%s targets %q, want %q", pkg, got, want)
		}
	}
}

// What reaches a goroutine, t.Parallel, unsafe or uncertainty, and which
// targets join their package's top-level parallel group.
func TestConcurrencyFound(t *testing.T) {
	rep := plainReport(t)
	for _, c := range []struct {
		pkg                  string
		concurrent, parallel []string
	}{
		{"safe", nil, nil},
		// Receiver names collide; the typed call picks one, the interface either.
		{"collide", []string{"TestParallelBuild", "TestThroughInterface"}, nil},
		// Function, method and interface values; callbacks stored by one
		// test and called by another, through a variable and a field.
		{"values", []string{"TestCallField", "TestCallHook", "TestFuncValue", "TestInterfaceValue", "TestMethodExpr", "TestMethodValue", "TestStoreField", "TestStoreHook"}, nil},
		// Spawners in another package of the module, and in one only the
		// test imports.
		{"usespkg", []string{"TestRun"}, nil},
		{"subject", []string{"TestBatch"}, nil},
		// The standard library's, derived from its source, and reflection.
		{"stdspawn", []string{"TestContextAfterFunc", "TestContextWithCancel", "TestExec", "TestFinalizer", "TestPull", "TestReflectiveCall", "TestTimeAfterFunc", "TestUnreviewedTesting", "TestWaitGroupThroughInterface"}, []string{"TestReflectiveCall", "TestUnreviewedTesting"}},
		// t.Parallel directly, through a helper or an interface joins the
		// group; in subtests alone it is self-contained.
		{"grouping", []string{"TestDirect", "TestHelper", "TestSubtests", "TestThroughInterface"}, []string{"TestDirect", "TestHelper", "TestThroughInterface"}},
		{"example", []string{"ExampleSpread"}, nil},
		{"fuzz", []string{"FuzzSpread"}, []string{"FuzzSpread"}},
		{"unsafealias", []string{"TestP"}, nil},
		{"unsafedot", []string{"TestP"}, nil},
		{"unsafetest", []string{"TestPointer", "TestSlice"}, nil},
		// A standard spawner called out of a slice.
		{"stdhooks", []string{"TestCall", "TestStore"}, nil},
		// Called through a signature an alias spells differently.
		{"aliasspawn", []string{"TestChosen", "TestInstall"}, nil},
		// The race build's own files spawn.
		{"racetag", []string{"TestWork"}, nil},
		{"witness", []string{"TestBuild", "TestComputeA", "TestComputeB", "TestDrums"}, []string{"TestComputeA", "TestComputeB"}},
		{"witnessok", nil, nil},
		{"joined", []string{"TestSampler"}, nil},
		// A module method only the standard library calls, through fmt.
		{"stringer", []string{"TestPrint"}, nil},
		// A spawner one standard package reaches in another.
		{"cryptorand", []string{"TestRead"}, nil},
		// A standard value with a spawning method, handed to fmt.
		{"stdvalue", []string{"TestHoldCmd"}, nil},
		// Methods declared on an alias of their type, which fmt calls.
		{"aliasrecv", []string{"TestChosen", "TestPointer", "TestThird"}, nil},
		{"nettest", nil, nil},
	} {
		pr := rep.Packages[p(c.pkg)]
		if pr == nil {
			t.Errorf("%s: no report", c.pkg)
			continue
		}
		if !slices.Equal(pr.Concurrent, c.concurrent) && !(len(pr.Concurrent) == 0 && len(c.concurrent) == 0) {
			t.Errorf("%s concurrent %q, want %q", c.pkg, pr.Concurrent, c.concurrent)
		}
		if !slices.Equal(pr.Parallel, c.parallel) && !(len(pr.Parallel) == 0 && len(c.parallel) == 0) {
			t.Errorf("%s parallel %q, want %q", c.pkg, pr.Parallel, c.parallel)
		}
	}
	if len(rep.Problems) > 0 {
		t.Errorf("problems without records: %q", rep.Problems)
	}
}

// Each recorded exemption the guard cannot prove fails, with why; each
// control passes.
func TestRecordedExemptionsProvedOrRefused(t *testing.T) {
	rep := analyzeWith(t, exempt(map[string][]string{
		"safe":        {"TestSum", "TestSizeof", "ExampleSum", "FuzzSum"},
		"collide":     {"TestSerial", "TestParallelBuild", "TestThroughInterface"},
		"usespkg":     {"TestRun"},
		"subject":     {"TestBatch"},
		"example":     {"ExampleSpread"},
		"fuzz":        {"FuzzSpread"},
		"names":       {"TestΔ", "Test𝔸２", "Test中文", "FuzzΣ", "Example_κι"},
		"unsafealias": {"TestP"},
		"unsafetest":  {"TestPointer"},
		"racetag":     {"TestWork"},
		"witnessok":   {"TestSerialCompute"},
		"nettest":     {"TestX"},
	}))
	for pkg, want := range map[string][]string{
		"safe":      {"ExampleSum", "FuzzSum", "TestSizeof", "TestSum"},
		"names":     {"Example_κι", "FuzzΣ", "TestΔ", "Test中文", "Test𝔸２"},
		"witnessok": {"TestSerialCompute"},
		"nettest":   {"TestX"},
	} {
		if got := rep.Packages[p(pkg)].Exempt; !slices.Equal(got, want) {
			t.Errorf("%s exempt %q, want %q", pkg, got, want)
		}
	}
	for _, c := range []struct{ pkg, name, why string }{
		{"collide", "TestParallelBuild", `sync\.WaitGroup\.Go`},
		{"collide", "TestThroughInterface", `sync\.WaitGroup\.Go`},
		{"usespkg", "TestRun", `a go statement at .*helperpkg/h\.go`},
		{"subject", "TestBatch", `sync\.WaitGroup\.Go`},
		{"example", "ExampleSpread", `a go statement`},
		{"fuzz", "FuzzSpread", `testing Parallel`},
		{"unsafealias", "TestP", `unsafe\.Pointer`},
		{"unsafetest", "TestPointer", `unsafe\.Pointer`},
		{"racetag", "TestWork", `a go statement at .*racetag/race\.go`},
		// The control's siblings spawn, unreviewed.
		{"collide", "TestSerial", `a call the guard cannot see could have an effect`},
	} {
		got := problemsOf(rep, c.pkg, c.name)
		if len(got) != 1 || !regexp.MustCompile(c.why).MatchString(got[0]) {
			t.Errorf("%s %s: problems %q, want one matching %s", c.pkg, c.name, got, c.why)
		}
	}
}

// A package with one exemption: its other targets' spawners must be
// reviewed as joined, or they could leak into the exempt test.
func TestSiblingSpawnersNeedReviewedJoins(t *testing.T) {
	rec := exempt(map[string][]string{"joined": {"TestBuild"}})
	rep := analyzeWith(t, rec)
	got := problemsOf(rep, "joined", "")
	hash := regexp.MustCompile(`record "TestSampler": "(sha256:[0-9a-f]+)"`)
	if len(got) != 2 || !hash.MatchString(got[0]) || !strings.Contains(got[1], "TestBuild cannot be exempt") {
		t.Fatalf("problems %q, want the unreviewed TestSampler, then TestBuild refused", got)
	}
	rec.Joined[p("joined")] = map[string]string{"TestSampler": hash.FindStringSubmatch(got[0])[1]}
	rep = analyzeWith(t, rec)
	if got := problemsOf(rep, "joined", ""); len(got) != 0 {
		t.Fatalf("with the join reviewed: problems %q", got)
	}
	if got := rep.Packages[p("joined")].Exempt; !slices.Equal(got, []string{"TestBuild"}) {
		t.Fatalf("exempt %q", got)
	}
	// An edit since the review makes it stale.
	rec.Joined[p("joined")]["TestSampler"] = "sha256:0000000000000000"
	rep = analyzeWith(t, rec)
	if got := problemsOf(rep, "joined", ""); len(got) != 2 || !strings.Contains(got[0], "changed since its join was reviewed") {
		t.Fatalf("stale join: problems %q", got)
	}
}

// A stored callback another test calls; and every spawner a sibling
// reaches, in packages that keep their serial tests.
func TestStoredCallbacksAndSiblings(t *testing.T) {
	rep := analyzeWith(t, exempt(map[string][]string{
		"values":   {"TestCallHook", "TestCallField"},
		"stdspawn": {"TestSerialTesting"},
		"witness":  {"TestBuild"},
		"grouping": {"TestSerial"},
	}))
	for _, c := range []struct{ pkg, why string }{
		// The stored callbacks resolve to what a sibling stored.
		{"values", `TestCallHook cannot be exempt from race: it reaches a go statement .*values\.spread`},
		{"values", `TestCallField cannot be exempt from race: it reaches a go statement .*values\.spread`},
		{"witness", `TestBuild cannot be exempt from race: it reaches .*sync\.WaitGroup\.Go`},
		// A serial test whose siblings spawn, unreviewed.
		{"stdspawn", `not reviewed as joining`},
	} {
		got := problemsOf(rep, c.pkg, "")
		if !regexp.MustCompile(c.why).MatchString(strings.Join(got, "\n")) {
			t.Errorf("%s: problems %q, want %s", c.pkg, got, c.why)
		}
		if n := len(rep.Packages[p(c.pkg)].Exempt); n != 0 {
			t.Errorf("%s: %d exempt", c.pkg, n)
		}
	}
	// t.Parallel's work is joined by testing itself.
	if got := problemsOf(rep, "grouping", ""); len(got) != 0 {
		t.Errorf("grouping: problems %q", got)
	}
	if got := rep.Packages[p("grouping")].Exempt; !slices.Equal(got, []string{"TestSerial"}) {
		t.Errorf("grouping exempt %q", got)
	}
}

// Work around every test fails every exemption in its binary.
func TestInitTestMainAndInitializers(t *testing.T) {
	rep := analyzeWith(t, exempt(map[string][]string{
		"initspawn": {"TestWork"},
		"testinit":  {"TestRead"},
		"varinit":   {"TestRead"},
		"testmain":  {"TestRead"},
	}))
	for _, pkg := range []string{"initspawn", "testinit", "varinit", "testmain"} {
		got := problemsOf(rep, pkg, "")
		if len(got) != 1 || !strings.Contains(got[0], "work that runs around every test") {
			t.Errorf("%s: problems %q", pkg, got)
		}
	}
}

// What the guard cannot follow fails the package's proofs.
func TestUncertaintyFailsClosed(t *testing.T) {
	rep := analyzeWith(t, exempt(map[string][]string{
		"parseerr":    {"TestX"},
		"typeerr":     {"TestX"},
		"badtag":      {"TestX"},
		"asm":         {"TestX"},
		"outside":     {"TestF"},
		"unsafeblank": {"TestNow"},
		"unsafedot":   {"TestP"},
		"bodyless":    {"TestF"},
	}))
	for pkg, why := range map[string]string{
		"bodyless":    `has no body`,
		"parseerr":    `expected '\)', found|syntax error`,
		"typeerr":     `cannot use "no"`,
		"badtag":      `go:build`,
		"asm":         `non-Go source a\.s`,
		"outside":     `outside the module`,
		"unsafeblank": `linkname`,
		"unsafedot":   `unsafe imported as "\."`,
	} {
		got := problemsOf(rep, pkg, "")
		if len(got) == 0 || !regexp.MustCompile(why).MatchString(strings.Join(got, "\n")) {
			t.Errorf("%s: problems %q, want %s", pkg, got, why)
		}
		if pr := rep.Packages[p(pkg)]; pr != nil && len(pr.Exempt) > 0 {
			t.Errorf("%s: exempt %q", pkg, pr.Exempt)
		}
	}
}

// A record that no longer matches the source.
func TestStaleRecords(t *testing.T) {
	rec := exempt(map[string][]string{
		"safe":  {"TestSum", "TestSum", "TestGone", "ExampleSum_silent"},
		"dupes": {"TestOuter", "TestInner"},
		"gone":  {"TestX"},
	})
	rec.Joined[p("safe")] = map[string]string{"TestSum": "sha256:0000000000000000"}
	rep := analyzeWith(t, rec)
	for _, c := range []struct{ pkg, why string }{
		{"safe", `TestSum is recorded twice`},
		{"safe", `TestGone is recorded as exempt, but Go does not list it`},
		{"safe", `ExampleSum_silent is recorded as exempt, but Go does not list it`},
		{"safe", `join record for TestSum names nothing`},
		{"dupes", `TestOuter is recorded as exempt, but both`},
		{"gone", `is recorded, but Go does not list it`},
	} {
		if !regexp.MustCompile(c.why).MatchString(strings.Join(problemsOf(rep, c.pkg, ""), "\n")) {
			t.Errorf("%s: no problem matching %s in %q", c.pkg, c.why, problemsOf(rep, c.pkg, ""))
		}
	}
	if got := rep.Packages[p("dupes")].Exempt; !slices.Equal(got, []string{"TestInner"}) {
		t.Errorf("dupes exempt %q", got)
	}
}

// #888 review, round 1. F001: an exempt target runs in the native pass
// alone, so the native build must hold it, from the same source.
func TestNativeBuildMustMatch(t *testing.T) {
	rep := analyzeWith(t, exempt(map[string][]string{
		"raceonly":     {"TestChosen"},
		"paired":       {"TestChosen"},
		"pairedhelper": {"TestWork"},
		"sharedtag":    {"TestShared"},
	}))
	for pkg, why := range map[string]string{
		"raceonly":     `the native pass does not list it`,
		"paired":       `build differently without race detection: .*paired.* has .*race_test\.go.* under race and .*norace_test\.go.* natively`,
		"pairedhelper": `build differently without race detection: .*pairedhelper .*has .*race\.go.* under race and .*norace\.go.* natively`,
	} {
		got := problemsOf(rep, pkg, "")
		if !regexp.MustCompile(why).MatchString(strings.Join(got, "\n")) {
			t.Errorf("%s: problems %q, want %s", pkg, got, why)
		}
		if n := len(rep.Packages[p(pkg)].Exempt); n != 0 {
			t.Errorf("%s: %d exempt", pkg, n)
		}
	}
	if got := rep.Packages[p("sharedtag")].Exempt; !slices.Equal(got, []string{"TestShared"}) {
		t.Errorf("sharedtag exempt %q, problems %q", got, problemsOf(rep, "sharedtag", ""))
	}
}

// F002–F004: a promoted interface method, unsafe.Pointer behind an alias,
// and a stored callback passed on as an argument.
func TestReviewCounterexamples(t *testing.T) {
	plainRep := plainReport(t)
	if got := plainRep.Packages[p("callthrough")].Parallel; !slices.Equal(got, []string{"TestChosen", "TestMethodValue", "TestSide"}) {
		t.Errorf("callthrough group %q", got)
	}
	rep := analyzeWith(t, exempt(map[string][]string{
		"callthrough": {"TestChosen", "TestMethodValue"},
		"aliastype":   {"TestChosen"},
		"aliasimport": {"TestImported", "TestSizeOnly"},
		"unsafehook":  {"TestChosen"},
		"benignhook":  {"TestChosen"},
		"joinhook":    {"TestChosen", "TestOther"},
	}))
	for _, c := range []struct{ pkg, name, why string }{
		{"callthrough", "TestChosen", `a call through an interface to a method named Parallel`},
		{"callthrough", "TestMethodValue", `a call through an interface to a method named Parallel`},
		{"aliastype", "TestChosen", `unsafe\.Pointer`},
		{"aliasimport", "TestImported", `unsafe\.Pointer`},
		{"unsafehook", "TestChosen", `unsafe\.Pointer`},
		{"joinhook", "TestChosen", `sync\.WaitGroup`},
	} {
		got := problemsOf(rep, c.pkg, c.name)
		if len(got) != 1 || !regexp.MustCompile(c.why).MatchString(got[0]) {
			t.Errorf("%s %s: problems %q, want %s", c.pkg, c.name, got, c.why)
		}
	}
	for pkg, want := range map[string][]string{
		"benignhook": {"TestChosen"},
	} {
		if got := rep.Packages[p(pkg)].Exempt; !slices.Equal(got, want) {
			t.Errorf("%s exempt %q, problems %q", pkg, got, problemsOf(rep, pkg, ""))
		}
	}
	// One unsafe operation keeps every test in its binary raced; the
	// constants alone do not (safe.TestSizeof).
	if got := problemsOf(rep, "aliasimport", "TestSizeOnly"); len(got) != 1 || !strings.Contains(got[0], "a call the guard cannot see") {
		t.Errorf("aliasimport TestSizeOnly: problems %q", got)
	}
	// joinhook's TestOther stays raced while work sits in a stored literal.
	if !slices.ContainsFunc(problemsOf(rep, "joinhook", ""), func(s string) bool {
		return strings.Contains(s, "TestInstall (func literal") && strings.Contains(s, "is used as a value")
	}) {
		t.Errorf("joinhook: problems %q", problemsOf(rep, "joinhook", ""))
	}
}

// Routes a stored function takes that its variable's own assignments do
// not show: a struct conversion, a generic type's field, a method value
// taken through an interface, a standard method in a slice, reflection.
func TestStoredFunctionRoutes(t *testing.T) {
	rep := analyzeWith(t, exempt(map[string][]string{
		"flows":      {"TestChosenConverted", "TestChosenGeneric", "TestChosenStarter"},
		"ifacevalue": {"TestChosen"},
		"reflectset": {"TestChosen"},
	}))
	for _, c := range []struct{ pkg, name, why string }{
		{"flows", "TestChosenConverted", `a go statement .*flows\.spread`},
		{"flows", "TestChosenGeneric", `a go statement .*flows\.spread`},
		{"ifacevalue", "TestChosen", `a go statement .*worker\.work`},
		{"flows", "TestChosenStarter", `sync\.WaitGroup\.Go`},
	} {
		got := problemsOf(rep, c.pkg, c.name)
		if len(got) != 1 || !regexp.MustCompile(c.why).MatchString(got[0]) {
			t.Errorf("%s %s: problems %q, want %s", c.pkg, c.name, got, c.why)
		}
	}
	if got := rep.Packages[p("reflectset")].Exempt; len(got) != 0 {
		t.Errorf("reflectset exempt %q", got)
	}
	if got := plainReport(t).Packages[p("flows")].Concurrent; slices.Contains(got, "TestControl") {
		t.Errorf("flows concurrent %q, want TestControl left out", got)
	}
}

// Review round 2: routes no reading of variables follows. In a binary
// that keeps exemptions, nothing a hidden call can enter may have an
// effect, so each is refused whatever the route, and no join review can
// admit it.
func TestHiddenEffectsRefuseExemptions(t *testing.T) {
	pkgs := []string{"aliasunsafe", "aliasspawn", "heldunsafe", "heldspawn", "dynunsafe", "dynspawn", "dynnamed", "stdheld", "distinct"}
	entries := map[string][]string{"named": {"TestSerial"}}
	for _, pkg := range pkgs {
		entries[pkg] = []string{"TestChosen"}
	}
	entries["stdheld"] = append(entries["stdheld"], "TestOther")
	rec := exempt(entries)
	rep := analyzeWith(t, rec)
	for pkg, why := range map[string]string{
		"stdheld": `TestInstall uses sync\.WaitGroup\.Go .* as a value, which anything could call`,
		"named":   `: unreached starts work beside a test`,
	} {
		if !regexp.MustCompile(why).MatchString(strings.Join(problemsOf(rep, pkg, ""), "\n")) {
			t.Errorf("%s: problems %q, want %s", pkg, problemsOf(rep, pkg, ""), why)
		}
	}
	// Review every join the guard offers, then look again.
	offer := regexp.MustCompile(`^(\S+): .*record "([^"]+)": "(sha256:[0-9a-f]+)"`)
	for _, pr := range rep.Problems {
		if m := offer.FindStringSubmatch(pr); m != nil {
			if rec.Joined[m[1]] == nil {
				rec.Joined[m[1]] = map[string]string{}
			}
			rec.Joined[m[1]][m[2]] = m[3]
		}
	}
	rep = analyzeWith(t, rec)
	for _, pkg := range pkgs {
		if got := rep.Packages[p(pkg)].Exempt; len(got) != 0 {
			t.Errorf("%s exempt %q", pkg, got)
		}
		if len(problemsOf(rep, pkg, "")) == 0 {
			t.Errorf("%s: no problem", pkg)
		}
	}
	// Helpers entered by name alone are followed exactly.
	if got := rep.Packages[p("named")].Exempt; !slices.Equal(got, []string{"TestSerial"}) {
		t.Errorf("named exempt %q, problems %q", got, problemsOf(rep, "named", ""))
	}
}

// The rule covers literals that run where they stand, at any depth, in
// code nothing seems to reach: what one calls by name, and the work one
// starts, are found there too.
func TestLiteralsCalledInPlaceAreFollowed(t *testing.T) {
	rep := analyzeWith(t, exempt(map[string][]string{
		"inplace":   {"TestChosen"},
		"inplacego": {"TestChosen"},
	}))
	for pkg, why := range map[string]string{
		"inplace":   `inplace\.quiet\.Hidden reaches sync\.WaitGroup\.Go .* and is a method`,
		"inplacego": `: nested starts work beside a test through a go statement`,
	} {
		if got := strings.Join(problemsOf(rep, pkg, ""), "\n"); !regexp.MustCompile(why).MatchString(got) {
			t.Errorf("%s: problems %q, want %s", pkg, got, why)
		}
		if got := rep.Packages[p(pkg)].Exempt; len(got) != 0 {
			t.Errorf("%s: exempt %q", pkg, got)
		}
	}
}

// The record is one object with each name once: anything else could drop
// a reviewed block and race more, or fewer, targets than the review saw.
func TestRecordIsUnambiguous(t *testing.T) {
	dir := t.TempDir()
	read := func(text string) error {
		file := filepath.Join(dir, "record.json")
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		_, err := readRecord(file)
		return err
	}
	for _, text := range []string{
		`{"exempt":{},"joined":{}}`,
		`{"exempt":{"p":["TestA","TestB"]}}`,
		`{"exempt":{"p":["TestA"]},"joined":{"p":{"TestJ":"sha256:00"}}}`,
	} {
		if err := read(text); err != nil {
			t.Errorf("%s: %v", text, err)
		}
	}
	for _, text := range []string{
		``, `null`, `[]`, `{}`, `{"joined":{}}`,
		`{"exempt":{}} {"exempt":{"p":["TestA"]}}`, `{"exempt":{}} x`,
		`{"exempt":{"p":["TestA"],"p":[]}}`,
		`{"exempt":{"p":["TestA"],"p":["TestB"]}}`,
		`{"exempt":{},"exempt":{"p":["TestA"]}}`,
		`{"exempt":null}`, `{"exempt":{"p":null}}`, `{"exempt":{"p":[]}}`, `{"exempt":{"p":[null]}}`, `{"exempt":{"p":[""]}}`,
		`{"exempt":{},"joined":null}`, `{"exempt":{},"joined":{"p":null}}`,
		`{"exempt":{},"joined":{"p":{"TestJ":"a","TestJ":"b"}}}`,
		`{"exempt":{},"joined":{"p":{},"p":{"TestJ":"a"}}}`,
		`{"exempt":{},"joined":{"p":{"TestJ":null}}}`,
		`{"Exempt":{}}`, `{"exempt":{},"other":{}}`,
	} {
		if read(text) == nil {
			t.Errorf("%s: accepted", text)
		}
	}
}
