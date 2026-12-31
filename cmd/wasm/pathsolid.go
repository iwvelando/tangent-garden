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

// tangentGardenPathSolid prepares a printable path solid
// (physical.BuildPathSolid) and replies { json, vertices, triangles, parts,
// package, pieces }: the report as JSON, and the solid's float64 vertices,
// int32 triangles, int32 piece of each triangle, 3MF bytes and, printed
// separately, each piece's own 3MF bytes one after another (their lengths
// are the report's separate.pieces[k].bytes) as views on one ArrayBuffer
// for the worker to transfer. A refusal is { error, field,
// sources }, sources being what each source offered once read. Nothing is
// retained between calls.
//
// With a second argument it builds nothing and answers one question about a
// flight, as JSON: "fit" how far its interval can run and what opens a close
// pass (physical.FitFlight), "stretches" the longest intervals of its run
// that fit (physical.FlightStretches), "post" where one more post helps most
// (physical.SuggestPost).
func registerPathSolid() {
	js.Global().Set("tangentGardenPathSolid", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 && len(args) != 2 {
			return `{"error":"enter path settings"}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		q, err := physical.ParsePathSolidRequest([]byte(args[0].String()))
		var s *physical.PathSolid
		var answer any
		switch {
		case err != nil:
		case len(args) == 1:
			s, err = physical.BuildPathSolid(q, physical.DefaultPathLimits)
		case args[1].String() == "fit":
			answer, err = physical.FitFlight(q, physical.DefaultPathLimits)
		case args[1].String() == "stretches":
			answer, err = physical.FlightStretches(q, physical.DefaultPathLimits)
		case args[1].String() == "post":
			answer, err = physical.SuggestPost(q, physical.DefaultPathLimits)
		default:
			err = errors.New("ask for the fit, the stretches or a post")
		}
		if err != nil {
			// A refusal after the sources were read also says what each
			// offered, for the workshop to list.
			reply := map[string]any{"error": err.Error()}
			var fe *physical.FieldError
			if errors.As(err, &fe) {
				reply["error"], reply["field"] = fe.Message, fe.Field
			}
			var refused *physical.PathRefusal
			if errors.As(err, &refused) {
				reply["sources"] = refused.Sources
			}
			b, _ := json.Marshal(reply)
			return string(b)
		}
		if len(args) == 2 {
			b, err := json.Marshal(answer)
			if err != nil {
				return `{"error":"nonfinite flight report"}`
			}
			return string(b)
		}
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)
		s.Stats.Memory = mem.Sys
		text, err := json.Marshal(s)
		if err != nil {
			return `{"error":"nonfinite path report"}`
		}
		v, t, parts, p := s.Solid.V, s.Solid.T, s.Parts, s.Package
		// The pieces' span is the report's lengths, which the worker splits
		// it by; each piece is copied straight into its place (#682).
		each, match := 0, len(s.PiecePackages) == 0
		if s.Separate != nil {
			match = len(s.Separate.Pieces) == len(s.PiecePackages)
			for k := 0; match && k < len(s.PiecePackages); k++ {
				match = s.Separate.Pieces[k].Bytes == len(s.PiecePackages[k])
				each += len(s.PiecePackages[k])
			}
		}
		if !match {
			return `{"error":"the pieces' files do not match the report"}`
		}
		size := 8*len(v) + 4*len(t) + 4*len(parts) + len(p) + each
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
		eat := offset
		for _, b := range s.PiecePackages {
			put(b)
		}
		return js.ValueOf(map[string]any{
			"json":      string(text),
			"vertices":  js.Global().Get("Float64Array").New(buffer, vat, len(v)),
			"triangles": js.Global().Get("Int32Array").New(buffer, tat, len(t)),
			"parts":     js.Global().Get("Int32Array").New(buffer, pat, len(parts)),
			"package":   js.Global().Get("Uint8Array").New(buffer, kat, len(p)),
			"pieces":    js.Global().Get("Uint8Array").New(buffer, eat, each),
		})
	}))
}
