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

// tangentGardenOloidSolid prepares the oloid's print (physical.BuildOloidSolid)
// and replies { json, vertices, triangles, parts, together, package }:
// what the file holds, on the bed; under together the assembled body's own
// vertices, triangles and parts, in the oloid's local frame; and the 3MF, all
// views of one transferred buffer. Parts name each triangle's piece
// (physical.OloidPart*). A refusal is { error, field }. Nothing is retained.
func registerOloidSolid() {
	js.Global().Set("tangentGardenOloidSolid", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 {
			return `{"error":"Enter the oloid's print settings."}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		q, err := physical.ParseOloidSolidRequest([]byte(args[0].String()))
		var s *physical.OloidSolid
		if err == nil {
			s, err = physical.BuildOloidSolid(q)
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
			return `{"error":"The oloid's report could not be encoded."}`
		}
		meshes := [2]*physical.Mesh{s.Solid, s.Together}
		parts := [2][]int32{s.Parts, s.TogetherParts}
		size := len(s.Package)
		for k, m := range meshes {
			size += 8*len(m.V) + 4*len(m.T) + 4*len(parts[k])
		}
		buffer := js.Global().Get("ArrayBuffer").New(size)
		bytes := js.Global().Get("Uint8Array").New(buffer)
		offset := 0
		put := func(raw []byte) int {
			at := offset
			js.CopyBytesToJS(bytes.Call("subarray", offset, offset+len(raw)), raw)
			offset += len(raw)
			return at
		}
		floats := func(v []float64) js.Value {
			at := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(v))), 8*len(v)))
			return js.Global().Get("Float64Array").New(buffer, at, len(v))
		}
		ints := func(v []int32) js.Value {
			at := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(v))), 4*len(v)))
			return js.Global().Get("Int32Array").New(buffer, at, len(v))
		}
		// The doubles first, each on its own eight-byte boundary.
		v0, v1 := floats(meshes[0].V), floats(meshes[1].V)
		t0, t1 := ints(meshes[0].T), ints(meshes[1].T)
		p0, p1 := ints(parts[0]), ints(parts[1])
		at := put(s.Package)
		return js.ValueOf(map[string]any{
			"json":      string(text),
			"vertices":  v0,
			"triangles": t0,
			"parts":     p0,
			"together":  map[string]any{"vertices": v1, "triangles": t1, "parts": p1},
			"package":   js.Global().Get("Uint8Array").New(buffer, at, len(s.Package)),
		})
	}))
}
