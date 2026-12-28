//go:build js && wasm

package main

import (
	"encoding/json"
	"errors"
	"runtime"
	"runtime/debug"
	"syscall/js"
	"unsafe"

	"tangentgarden/physical"
)

// tangentGardenStrata builds a shrinking loop's history as a relief (#782,
// research) and replies as tangentGardenPlanarSolid does.
func registerStrata() {
	js.Global().Set("tangentGardenStrata", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || len(args[0].String()) > loopOutlineLimit {
			return `{"error":"enter relief settings"}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		defer debug.SetGCPercent(debug.SetGCPercent(physical.PlanarGCPercent))
		var q physical.StrataRequest
		err := json.Unmarshal([]byte(args[0].String()), &q)
		var s *physical.StrataSolid
		if err == nil {
			s, err = physical.BuildStrata(q, physical.DefaultLimits)
		}
		if err != nil {
			var fe *physical.FieldError
			if errors.As(err, &fe) {
				b, _ := json.Marshal(map[string]string{"error": fe.Message, "field": fe.Field})
				return string(b)
			}
			return refusal(err)
		}
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)
		s.Stats.Memory = mem.Sys
		text, err := json.Marshal(s)
		if err != nil {
			return `{"error":"nonfinite relief report"}`
		}
		v, t, p := s.Solid.V, s.Solid.T, s.Package
		buffer := js.Global().Get("ArrayBuffer").New(8*len(v) + 4*len(t) + len(p))
		bytes := js.Global().Get("Uint8Array").New(buffer)
		js.CopyBytesToJS(bytes, unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(v))), 8*len(v)))
		js.CopyBytesToJS(bytes.Call("subarray", 8*len(v)), unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(t))), 4*len(t)))
		js.CopyBytesToJS(bytes.Call("subarray", 8*len(v)+4*len(t)), p)
		return js.ValueOf(map[string]any{
			"json":      string(text),
			"vertices":  js.Global().Get("Float64Array").New(buffer, 0, len(v)),
			"triangles": js.Global().Get("Int32Array").New(buffer, 8*len(v), len(t)),
			"package":   js.Global().Get("Uint8Array").New(buffer, 8*len(v)+4*len(t), len(p)),
		})
	}))
}
