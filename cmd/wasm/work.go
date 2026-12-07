//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"
	"tangentgarden/engine"
)

// A work estimate's requests: an atlas's 25 previews and 25 inspections at
// most, or an engraving's 32 members. The text's length (UTF-16 units) is
// checked before Go copies it.
const workRequests, workRequestBytes = 64, 64 << 20

// tangentGardenWork estimates the work of several 2D studies drawn together
// (engine.Work), for an engraving or an atlas to admit their sum within
// engine.MaxWork before computing any of them. The reply is
// {"work": [...], "max": MaxWork}.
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
		b, _ := json.Marshal(map[string]any{"work": work, "max": engine.MaxWork})
		return string(b)
	}))
}
