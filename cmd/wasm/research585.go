//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"
	"tangentgarden/engine"
)

// #585's research bench sets its candidate ceilings on its own worker
// (engine.Research585). The page never calls it.
func registerResearch585() {
	js.Global().Set("tangentGardenResearch585", js.FuncOf(func(this js.Value, args []js.Value) any {
		var q struct {
			Tiles    int `json:"tiles"`
			Iterates int `json:"iterates"`
		}
		if len(args) != 1 || json.Unmarshal([]byte(args[0].String()), &q) != nil {
			return `{"error":"research caps request is malformed"}`
		}
		if err := engine.Research585(q.Tiles, q.Iterates); err != nil {
			return refusal(err)
		}
		return `{"ok":true}`
	}))
}
