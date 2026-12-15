//go:build js && wasm

package main

import (
	"encoding/json"
	"errors"
	"syscall/js"

	"tangentgarden/zoetrope"
)

// The zoetrope: a three-body history and a drum in, the loop the history
// makes and, when it makes one, the drum's pictures and sightlines out, its
// arrays lifted. Nothing is retained between requests.
func registerZoetrope() {
	js.Global().Set("tangentGardenZoetrope", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || len(args[0].String()) > 8192 {
			return `{"error":"the drum's settings are too large"}`
		}
		var q zoetrope.Request
		if err := json.Unmarshal([]byte(args[0].String()), &q); err != nil {
			return refusal(errors.New("the drum's settings cannot be read"))
		}
		r, err := zoetrope.Plan(q)
		if err != nil {
			return refusal(err)
		}
		return liftReply(r, `{"error":"these settings leave the drum's numbers without a finite value"}`, nil, nil, map[string]map[string]any{})
	}))
}
