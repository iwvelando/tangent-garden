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

// tangentGardenSurfaceSolid prepares a printable surface (#548 research,
// physical.BuildSurfaceSolid) and replies { json, vertices, triangles,
// parts, package }: the report as JSON, and the solid's float64 vertices,
// int32 triangles, int32 piece of each triangle and 3MF bytes as views on
// one ArrayBuffer for the worker to transfer. A refusal is { error,
// field }. tangentGardenSurfaceCorpus replies the evidence corpus as JSON.
// Nothing is retained between calls.
func registerSurfaceSolid() {
	js.Global().Set("tangentGardenSurfaceCorpus", js.FuncOf(func(this js.Value, args []js.Value) any {
		b, _ := json.Marshal(physical.SurfaceCorpus())
		return string(b)
	}))
	js.Global().Set("tangentGardenSurfaceSolid", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 {
			return `{"error":"enter surface settings"}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		q, err := physical.ParseSurfaceSolidRequest([]byte(args[0].String()))
		var s *physical.SurfaceSolid
		if err == nil {
			s, err = physical.BuildSurfaceSolid(q, physical.DefaultSurfaceLimits)
		}
		if err != nil {
			reply := map[string]any{"error": err.Error()}
			var fe *physical.FieldError
			if errors.As(err, &fe) {
				reply["error"], reply["field"] = fe.Message, fe.Field
			}
			b, _ := json.Marshal(reply)
			return string(b)
		}
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)
		s.Stats.Memory = mem.Sys
		text, err := json.Marshal(s)
		if err != nil {
			return `{"error":"nonfinite surface report"}`
		}
		v, t, parts, p := s.Solid.V, s.Solid.T, s.Parts, s.Package
		size := 8*len(v) + 4*len(t) + 4*len(parts) + len(p)
		buffer := js.Global().Get("ArrayBuffer").New(size)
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
		pat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(parts))), 4*len(parts)))
		kat := put(p)
		return js.ValueOf(map[string]any{
			"json":      string(text),
			"vertices":  js.Global().Get("Float64Array").New(buffer, vat, len(v)),
			"triangles": js.Global().Get("Int32Array").New(buffer, tat, len(t)),
			"parts":     js.Global().Get("Int32Array").New(buffer, pat, len(parts)),
			"package":   js.Global().Get("Uint8Array").New(buffer, kat, len(p)),
		})
	}))
}
