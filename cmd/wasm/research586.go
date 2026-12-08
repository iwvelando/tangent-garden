//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"
	"tangentgarden/engine3"
	"tangentgarden/engine4"
)

// #586's research bench sets its candidate ceilings on its own worker
// (engine3.Research586Caps, engine4.Research586Caps), or reads and clears
// the engines' peaks. The page never calls it.
func registerResearch586() {
	js.Global().Set("tangentGardenResearch586", js.FuncOf(func(this js.Value, args []js.Value) any {
		var q struct {
			Caps   map[string]int `json:"caps"`
			Points int            `json:"points"`
			Fibers int            `json:"fibers"`
			Peaks  bool           `json:"peaks"`
		}
		if len(args) != 1 || json.Unmarshal([]byte(args[0].String()), &q) != nil {
			return `{"error":"research caps request is malformed"}`
		}
		if q.Peaks {
			out, _ := json.Marshal(map[string]any{"spatial": engine3.Research586Read(), "tesseract": engine4.Research586Read()})
			engine3.Research586Reset()
			engine4.Research586Reset()
			return string(out)
		}
		if q.Points == 0 {
			q.Points = 65536
		}
		if q.Fibers == 0 {
			q.Fibers = 32
		}
		if err := engine3.Research586Caps(q.Caps); err != nil {
			return refusal(err)
		}
		if err := engine4.Research586Caps(q.Points, q.Fibers); err != nil {
			return refusal(err)
		}
		return `{"ok":true}`
	}))
}
