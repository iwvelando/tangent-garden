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

// tangentGardenPlanarSolid prepares a relief from planar linework
// (physical.BuildPlanarSolid) and replies as tangentGardenLaceSolid does:
// { json, vertices, triangles, package }, the report as JSON and the
// solid's arrays and 3MF bytes as views on one ArrayBuffer, with fitting,
// a bonded hanger's parts as their own package (#763), and profiles, a
// climbing relief's heights along its lines (#768), on it too when there
// are any. A terraced one's (#769) smooth, the same heights before it was
// cut, and between, the way from one to the other, are there as well, and
// project, the pre-colored package, when its landings take filaments (#770).
// A refusal is { error, field }. Nothing is retained between calls.
func registerPlanarSolid() {
	js.Global().Set("tangentGardenPlanarSolid", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 {
			return `{"error":"enter relief settings"}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		q, err := physical.ParsePlanarSolidRequest([]byte(args[0].String()))
		var s *physical.PlanarSolid
		if err == nil {
			s, err = physical.BuildPlanarSolid(q, physical.DefaultLimits)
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
		var along, smooth []float64
		var between []float32
		if r := s.ClimbReport; r != nil {
			along, smooth, between = r.Profiles, r.Smooth, r.Between
		}
		buffer := js.Global().Get("ArrayBuffer").New(8*len(v) + 8*len(along) + 8*len(smooth) + 4*len(t) + 4*len(between) + len(p) + len(c) + len(f))
		bytes := js.Global().Get("Uint8Array").New(buffer)
		offset := 0
		put := func(raw []byte) int {
			at := offset
			js.CopyBytesToJS(bytes.Call("subarray", offset, offset+len(raw)), raw)
			offset += len(raw)
			return at
		}
		vat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(v))), 8*len(v)))
		// The float64 arrays come first, so every view is aligned.
		aat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(along))), 8*len(along)))
		sat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(smooth))), 8*len(smooth)))
		tat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(t))), 4*len(t)))
		bat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(between))), 4*len(between)))
		pat := put(p)
		reply := map[string]any{
			"json":      string(text),
			"vertices":  js.Global().Get("Float64Array").New(buffer, vat, len(v)),
			"triangles": js.Global().Get("Int32Array").New(buffer, tat, len(t)),
			"package":   js.Global().Get("Uint8Array").New(buffer, pat, len(p)),
		}
		if along != nil {
			reply["profiles"] = js.Global().Get("Float64Array").New(buffer, aat, len(along))
		}
		if smooth != nil {
			reply["smooth"] = js.Global().Get("Float64Array").New(buffer, sat, len(smooth))
		}
		if between != nil {
			reply["between"] = js.Global().Get("Float32Array").New(buffer, bat, len(between))
		}
		if c != nil {
			cat := put(c)
			reply["project"] = js.Global().Get("Uint8Array").New(buffer, cat, len(c))
		}
		// A bonded hanger's parts, their own package (#763).
		if f != nil {
			fat := put(f)
			reply["fitting"] = js.Global().Get("Uint8Array").New(buffer, fat, len(f))
		}
		return js.ValueOf(reply)
	}))
}
