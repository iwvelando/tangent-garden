//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"

	"tangentgarden/engine/recursive"
)

// A finite recursive generation (engine/recursive): its per-node arrays
// return as typed views (fields.points as Float64Array; fields.parent,
// fields.map and fields.generation as Int32Array) beside the JSON holding
// the counts, levels, maps and provenance. Nothing is retained between
// requests.
func registerRecursive() {
	js.Global().Set("tangentGardenRecursive", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || len(args[0].String()) > 1024 {
			return `{"error":"recursive request is too large"}`
		}
		var q recursive.Request
		if err := json.Unmarshal([]byte(args[0].String()), &q); err != nil {
			return refusal(err)
		}
		r, err := recursive.Compute(q)
		if err != nil {
			return refusal(err)
		}
		fs := []floats{{"fields", "points", r.Points}}
		is := []ints{{"fields", "parent", r.Parent}, {"fields", "map", r.Map}, {"fields", "generation", r.Generation}}
		return liftReply(&r, `{"error":"nonfinite recursive result"}`, fs, is, map[string]map[string]any{"fields": {}})
	}))
}
