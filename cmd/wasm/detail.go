//go:build js && wasm

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"runtime"
	"runtime/debug"
	"syscall/js"
	"unsafe"

	"tangentgarden/physical"
)

// detailMaxTriangles bounds the source a detail is cut from: the largest
// mesh any workshop prepares, a 300 mm lace bowl's (physical.BowlLimits).
var detailMaxTriangles = physical.BowlLimits.Triangles

// typedCopy copies a typed array of the given constructor into a new Go
// slice of n elements of size bytes each, once, never as JSON.
func typedCopy[T any](v js.Value, kind string, size, most int) ([]T, error) {
	if v.Type() != js.TypeObject || !v.InstanceOf(js.Global().Get(kind)) {
		return nil, fmt.Errorf("the detail's source needs a %s", kind)
	}
	n := v.Get("length").Int()
	if n > most {
		return nil, fmt.Errorf("the detail's source is larger than any piece a workshop prepares")
	}
	out := make([]T, n)
	if n > 0 {
		raw := unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(out))), size*n)
		js.CopyBytesToGo(raw, js.Global().Get("Uint8Array").New(v.Get("buffer"), v.Get("byteOffset"), size*n))
	}
	return out, nil
}

// tangentGardenDetail cuts a prepared solid's detail (physical.CutDetail)
// from the request's JSON and the solid as the workshop holds it: its
// float64 vertices, int32 triangles and int32 label of each triangle. It
// replies { json, vertices, triangles, parts, cuts, package }: the report,
// the specimen's vertices and triangles, each triangle's piece, a byte
// per triangle (1 on a cut face) and the 3MF bytes, as views on one
// ArrayBuffer for the worker to transfer. A refusal is { error, field }.
// Nothing is retained between calls.
func registerDetail() {
	js.Global().Set("tangentGardenDetail", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 4 {
			return `{"error":"enter a region and its solid"}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		fail := func(err error) any {
			reply := map[string]string{"error": err.Error()}
			var fe *physical.FieldError
			if errors.As(err, &fe) {
				reply["error"], reply["field"] = fe.Message, fe.Field
			}
			b, _ := json.Marshal(reply)
			return string(b)
		}
		q, err := physical.ParseDetailRequest([]byte(args[0].String()))
		if err != nil {
			return fail(err)
		}
		t, err := typedCopy[int32](args[2], "Int32Array", 4, 3*detailMaxTriangles)
		if err != nil {
			return fail(err)
		}
		v, err := typedCopy[float64](args[1], "Float64Array", 8, 9*detailMaxTriangles)
		if err != nil {
			return fail(err)
		}
		labels, err := typedCopy[int32](args[3], "Int32Array", 4, detailMaxTriangles)
		if err != nil {
			return fail(err)
		}
		if len(v)%3 != 0 || len(t)%3 != 0 {
			return fail(errors.New("the detail's source has a partial vertex or triangle"))
		}
		for _, i := range t {
			if i < 0 || int(i) >= len(v)/3 {
				return fail(errors.New("the detail's source names a vertex it does not hold"))
			}
		}
		d, err := physical.CutDetail(&physical.Mesh{V: v, T: t}, labels, q, physical.DetailLimits)
		if err != nil {
			return fail(err)
		}
		v, t = nil, nil
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)
		text, err := json.Marshal(struct {
			*physical.Detail
			Memory uint64 `json:"memory"`
		}{d, mem.Sys})
		if err != nil {
			return `{"error":"nonfinite detail report"}`
		}
		dv, dt, parts, p := d.Mesh.V, d.Mesh.T, d.Parts, d.Package
		cuts := make([]byte, len(d.Cuts))
		for k, c := range d.Cuts {
			if c {
				cuts[k] = 1
			}
		}
		size := 8*len(dv) + 4*len(dt) + 4*len(parts) + len(cuts) + len(p)
		buffer := js.Global().Get("ArrayBuffer").New(size)
		bytes := js.Global().Get("Uint8Array").New(buffer)
		offset := 0
		put := func(raw []byte) int {
			at := offset
			js.CopyBytesToJS(bytes.Call("subarray", offset, offset+len(raw)), raw)
			offset += len(raw)
			return at
		}
		vat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(dv))), 8*len(dv)))
		tat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(dt))), 4*len(dt)))
		pat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(parts))), 4*len(parts)))
		cat := put(cuts)
		kat := put(p)
		return js.ValueOf(map[string]any{
			"json":      string(text),
			"vertices":  js.Global().Get("Float64Array").New(buffer, vat, len(dv)),
			"triangles": js.Global().Get("Int32Array").New(buffer, tat, len(dt)),
			"parts":     js.Global().Get("Int32Array").New(buffer, pat, len(parts)),
			"cuts":      js.Global().Get("Uint8Array").New(buffer, cat, len(cuts)),
			"package":   js.Global().Get("Uint8Array").New(buffer, kat, len(p)),
		})
	}))
}
