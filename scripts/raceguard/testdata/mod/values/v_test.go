package values

import "testing"

func TestFuncValue(t *testing.T)   { g := spread; pick(g) }
func TestMethodValue(t *testing.T) { f := builder{}.build; f() }
func TestMethodExpr(t *testing.T)  { builder.build(builder{}) }
func TestInterfaceValue(t *testing.T) {
	var v interface{ build() } = builder{}
	v.build()
}

func TestStoreHook(t *testing.T) { hook = spread }
func TestCallHook(t *testing.T) {
	if hook != nil {
		hook()
	}
}

// A field a sibling fills.
var shared holder

func TestStoreField(t *testing.T) { shared = holder{f: spread} }
func TestCallField(t *testing.T) {
	if shared.f != nil {
		shared.f()
	}
}
