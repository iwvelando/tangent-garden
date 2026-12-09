//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"

	"tangentgarden/engine/newton"
)

// A Newton-basin request: one step of a view's progressive evaluation, or
// one start's orbit (engine/newton). A step's per-sample fields return as
// typed views (fields.index, class, iterate, root, period and attempts as
// Int32Array; smooth as Float64Array, NaN where absent) beside its JSON
// accounting; an orbit's points, bounds and residuals are lifted. Nothing
// is retained between requests.
type newtonRequest struct {
	Step  *newton.Request      `json:"step"`
	Orbit *newton.OrbitRequest `json:"orbit"`
}

func registerNewton() {
	js.Global().Set("tangentGardenNewton", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || len(args[0].String()) > 4096 {
			return `{"error":"newton request is too large"}`
		}
		var q newtonRequest
		if err := json.Unmarshal([]byte(args[0].String()), &q); err != nil {
			return refusal(err)
		}
		if q.Orbit != nil {
			o, err := q.Orbit.Orbit()
			if err != nil {
				return refusal(err)
			}
			return liftReply(o, `{"error":"nonfinite orbit"}`, nil, nil, map[string]map[string]any{})
		}
		if q.Step == nil {
			return `{"error":"expected a step or an orbit"}`
		}
		s, err := q.Step.Step()
		if err != nil {
			return refusal(err)
		}
		fs := []floats{{"fields", "smooth", s.Smooth}}
		is := []ints{{"fields", "index", s.Index}, {"fields", "class", s.Class}, {"fields", "iterate", s.Iterate},
			{"fields", "root", s.Root}, {"fields", "period", s.Period}, {"fields", "attempts", s.SampleAttempts}}
		return liftReply(s, `{"error":"nonfinite newton step"}`, fs, is, map[string]map[string]any{"fields": {}})
	}))
}
