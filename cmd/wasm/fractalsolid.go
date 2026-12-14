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

// tangentGardenFractalSolid prepares a finite fractal relief
// (physical.BuildFractalSolid) and replies as
// tangentGardenPlanarSolid does: { json, vertices, triangles, package },
// with project, the pre-colored package, when the relief asks for
// filaments (#750), and fitting, a bonded hanger's parts (#763), when it
// has one; or { error, field }. Nothing is retained between calls.
func registerFractalSolid() {
	js.Global().Set("tangentGardenFractalSolid", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 {
			return `{"error":"enter relief settings"}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		q, err := physical.ParseFractalSolidRequest([]byte(args[0].String()))
		var s *physical.FractalSolid
		if err == nil {
			s, err = physical.BuildFractalSolid(q, physical.FractalLimits)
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
		v, t, p, c, f := s.Solid.V, s.Solid.T, s.Package, s.Project, s.Fitting
		buffer := js.Global().Get("ArrayBuffer").New(8*len(v) + 4*len(t) + len(p) + len(c) + len(f))
		bytes := js.Global().Get("Uint8Array").New(buffer)
		offset := 0
		put := func(raw []byte) int {
			at := offset
			js.CopyBytesToJS(bytes.Call("subarray", offset, offset+len(raw)), raw)
			offset += len(raw)
			return at
		}
		vat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(v))), 8*len(v)))
		tat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(t))), 4*len(t)))
		pat := put(p)
		reply := map[string]any{
			"json":      string(text),
			"vertices":  js.Global().Get("Float64Array").New(buffer, vat, len(v)),
			"triangles": js.Global().Get("Int32Array").New(buffer, tat, len(t)),
			"package":   js.Global().Get("Uint8Array").New(buffer, pat, len(p)),
		}
		if c != nil {
			cat := put(c)
			reply["project"] = js.Global().Get("Uint8Array").New(buffer, cat, len(c))
		}
		if f != nil {
			fat := put(f)
			reply["fitting"] = js.Global().Get("Uint8Array").New(buffer, fat, len(f))
		}
		return js.ValueOf(reply)
	}))
}
