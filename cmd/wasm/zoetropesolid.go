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

// tangentGardenZoetropeSolid prepares the zoetrope's print
// (physical.BuildZoetropeSolid) and replies { json, assembled, unfolded,
// plates, packages, look }, the meshes as { vertices, triangles, parts } and
// all of them views of one transferred buffer: the drum on its stand with
// its tiles, the tiles in order, the tiles' jobs on the bed, every file in
// the report's order, and the view traced through the print, a byte a pixel.
// Parts name each triangle's piece (physical.ZoetropePart*). A refusal is
// { error, field }. Nothing is retained.
func registerZoetropeSolid() {
	js.Global().Set("tangentGardenZoetropeSolid", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 {
			return `{"error":"Enter the zoetrope's print settings."}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		q, err := physical.ParseZoetropeSolidRequest([]byte(args[0].String()))
		var s *physical.ZoetropeSolid
		if err == nil {
			s, err = physical.BuildZoetropeSolid(q)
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
			return `{"error":"The zoetrope's report could not be encoded."}`
		}
		meshes := append([]physical.PartMesh{s.Assembled, s.Unfolded}, s.Plates...)
		size := len(s.Look.Pixels)
		for _, m := range meshes {
			size += 8*len(m.Mesh.V) + 4*len(m.Mesh.T) + 4*len(m.Parts)
		}
		for _, p := range s.Packages {
			size += len(p)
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
		ints := func(v []int32) js.Value {
			at := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(v))), 4*len(v)))
			return js.Global().Get("Int32Array").New(buffer, at, len(v))
		}
		// The doubles first, each on its own eight-byte boundary.
		out := make([]any, len(meshes))
		for k, m := range meshes {
			at := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(m.Mesh.V))), 8*len(m.Mesh.V)))
			out[k] = map[string]any{"vertices": js.Global().Get("Float64Array").New(buffer, at, len(m.Mesh.V))}
		}
		for k, m := range meshes {
			o := out[k].(map[string]any)
			o["triangles"], o["parts"] = ints(m.Mesh.T), ints(m.Parts)
		}
		view := func(b []byte) js.Value {
			return js.Global().Get("Uint8Array").New(buffer, put(b), len(b))
		}
		packages := make([]any, len(s.Packages))
		for k, p := range s.Packages {
			packages[k] = view(p)
		}
		return js.ValueOf(map[string]any{
			"json": string(text), "assembled": out[0], "unfolded": out[1], "plates": out[2:],
			"packages": packages, "look": view(s.Look.Pixels),
		})
	}))
}
