//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"
	"tangentgarden/engine"
)

// A work estimate's requests: at most an atlas's 25 previews, its 25
// inspections and its 3 × 3 grid's 9 previews, or an engraving's 32
// members. syscall/js cannot read a string's length without copying it, so
// the text's length in bytes is checked once copied, before it is parsed.
const workRequests, workRequestBytes = 64, 64 << 20

// tangentGardenWork estimates the work of several 2D studies drawn together
// (engine.Work), for their sum to be admitted before computing any of them:
// an atlas's within engine.MaxWork, and an engraving's within
// engine.MaxFamilyWork. The reply is
// {"work": [...], "max": MaxWork, "family": MaxFamilyWork}.
func registerWork() {
	js.Global().Set("tangentGardenWork", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || args[0].Type() != js.TypeString {
			return `{"error":"expected one JSON array of requests"}`
		}
		text := args[0].String()
		if len(text) > workRequestBytes {
			return `{"error":"work estimate request is too large"}`
		}
		var qs []engine.Request
		if err := json.Unmarshal([]byte(text), &qs); err != nil {
			return refusal(err)
		}
		if len(qs) > workRequests {
			return `{"error":"too many studies to estimate"}`
		}
		work := make([]float64, len(qs))
		for i, q := range qs {
			work[i] = engine.Work(q)
		}
		b, _ := json.Marshal(map[string]any{"work": work, "max": engine.MaxWork, "family": engine.MaxFamilyWork})
		return string(b)
	}))
}
