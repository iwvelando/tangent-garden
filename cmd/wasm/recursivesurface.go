//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"

	"tangentgarden/engine3/recursive"
)

// A finite recursive solid's drawing (engine3/recursive): one generation's
// boundary, without the print's checks. The JSON holds the version, the
// request, the lattice's side and the exact admission counts; fields holds
// Int32Array views on one transferred buffer: lattice (x, y, z per vertex,
// in cell units), triangles (two per unit square, counterclockwise from
// outside), exposed (each triangle's exposing generation, 0 for the cube's
// own faces) and cell (the kept cell each bounds, (x·side + y)·side + z).
// Nothing is retained between requests.
type recursiveSurface struct {
	Version   string              `json:"version"`
	Family    string              `json:"family"`
	Depth     int                 `json:"depth"`
	Side      int                 `json:"side"`
	Admission recursive.Admission `json:"admission"`
}

func registerRecursiveSurface() {
	js.Global().Set("tangentGardenRecursiveSurface", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || len(args[0].String()) > 1024 {
			return `{"error":"recursive surface request is too large"}`
		}
		var q recursive.Request
		if err := json.Unmarshal([]byte(args[0].String()), &q); err != nil {
			return refusal(err)
		}
		a, err := recursive.Admit(q)
		if err != nil {
			return refusal(err)
		}
		c, err := recursive.Generate(q)
		if err != nil {
			return refusal(err)
		}
		s, err := c.Boundary()
		if err != nil {
			return refusal(err)
		}
		exposed := make([]int32, len(s.Exposed))
		for i, e := range s.Exposed {
			exposed[i] = int32(e)
		}
		cell := make([]int32, len(s.Cell))
		for i, e := range s.Cell {
			cell[i] = int32(e)
		}
		r := recursiveSurface{recursive.Version, c.Family, c.Depth, c.Side, a}
		is := []ints{{"fields", "lattice", s.V}, {"fields", "triangles", s.T}, {"fields", "exposed", exposed}, {"fields", "cell", cell}}
		return liftReply(&r, `{"error":"recursive surface could not be encoded"}`, nil, is, map[string]map[string]any{"fields": {}})
	}))
}
