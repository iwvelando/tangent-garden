//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"

	"tangentgarden/engine/escape"
)

// An escape-time request (#558 research): one step of a view's
// progressive evaluation, or one sample's orbit. A step's per-sample
// fields return as typed views (fields.index, class, iterate, period and
// attempts as Int32Array; smooth and distance as Float64Array, NaN where
// absent) beside its JSON accounting; an orbit's points and bounds are
// lifted. Nothing is retained between requests.
type escapeRequest struct {
	Step  *escape.Request      `json:"step"`
	Orbit *escape.OrbitRequest `json:"orbit"`
}

func registerEscape() {
	js.Global().Set("tangentGardenEscape", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || len(args[0].String()) > 4096 {
			return `{"error":"escape request is too large"}`
		}
		var q escapeRequest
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
		fs := []floats{{"fields", "smooth", s.Smooth}, {"fields", "distance", s.Distance}}
		is := []ints{{"fields", "index", s.Index}, {"fields", "class", s.Class}, {"fields", "iterate", s.Iterate},
			{"fields", "period", s.Period}, {"fields", "attempts", s.SampleAttempts}}
		return liftReply(s, `{"error":"nonfinite escape step"}`, fs, is, map[string]map[string]any{"fields": {}})
	}))
}
