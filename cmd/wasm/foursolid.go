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

// #550 research. tangentGardenSectionSolid prepares a true 4D section as a
// solid (physical.BuildSectionSolid) and replies { json, vertices,
// triangles, parts, package }, as tangentGardenSurfaceSolid does; parts
// holds each triangle's facet. A refusal is { error, field }.
// tangentGardenFourCorpus replies with the evidence corpus as JSON. A
// framework prints through tangentGardenPathSolid. Nothing is retained.
func registerFourSolid() {
	js.Global().Set("tangentGardenSectionSolid", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 {
			return `{"error":"enter section settings"}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		q, err := physical.ParseSectionSolidRequest([]byte(args[0].String()))
		var s *physical.SectionSolid
		if err == nil {
			s, err = physical.BuildSectionSolid(q, physical.DefaultSectionLimits)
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
			return `{"error":"nonfinite section report"}`
		}
		v, t, parts, p := s.Solid.V, s.Solid.T, s.Facets, s.Package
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
	js.Global().Set("tangentGardenFourCorpus", js.FuncOf(func(this js.Value, args []js.Value) any {
		b, err := json.Marshal(physical.FourCorpus())
		if err != nil {
			return `{"error":"the corpus cannot be written"}`
		}
		return string(b)
	}))
}
