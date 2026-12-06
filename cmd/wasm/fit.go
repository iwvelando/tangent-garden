//go:build js && wasm

package main

import (
	"encoding/json"
	"fmt"
	"syscall/js"
	"tangentgarden/engine"
	"unsafe"
)

// fitPoints copies a polygon from the page's Float64Array, x and y
// alternating, refusing more than engine.FourierFitMaxPoints before
// allocating anything: its float64 bytes cross once, never as JSON text.
func fitPoints(v js.Value) ([]engine.Vec, error) {
	if v.Type() != js.TypeObject || !v.InstanceOf(js.Global().Get("Float64Array")) {
		return nil, fmt.Errorf("outline points must be a Float64Array")
	}
	n := v.Get("length").Int()
	if n%2 != 0 {
		return nil, fmt.Errorf("outline points need an x and a y each")
	}
	if n > 2*engine.FourierFitMaxPoints {
		return nil, fmt.Errorf("an outline accepts at most %d points", engine.FourierFitMaxPoints)
	}
	points := make([]engine.Vec, n/2)
	if n > 0 {
		raw := unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(points))), 8*n)
		bytes := js.Global().Get("Uint8Array").New(v.Get("buffer"), v.Get("byteOffset"), 8*n)
		js.CopyBytesToGo(raw, bytes)
	}
	return points, nil
}

// One cache belongs to this disposable worker. A request names a source, or
// passes a polygon as the second argument; a count alone selects from the
// cached fit. The reply's outline and polygons leave the JSON (liftReply).
func registerFourierFit() {
	var current *engine.FourierFit
	const refused = `{"error":"nonfinite fit"}`
	fn := js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) < 1 || len(args) > 2 || len(args[0].String()) > 524288 {
			current = nil
			return `{"error":"outline request is too large"}`
		}
		var q struct {
			Closed     bool                      `json:"closed"`
			Close      bool                      `json:"close"`
			Count      int                       `json:"count"`
			Correction *engine.FourierCorrection `json:"correction"`
			Source     *struct {
				Curve engine.Curve `json:"curve"`
				Input string       `json:"input"`
			} `json:"source"`
			Parameter string `json:"parameter"`
		}
		if err := json.Unmarshal([]byte(args[0].String()), &q); err != nil {
			current = nil
			return refusal(err)
		}
		polygon := len(args) == 2 && !args[1].IsUndefined() && !args[1].IsNull()
		var outline *engine.FourierOutline
		var edited, closed []engine.Vec
		if q.Close && (!polygon || q.Source != nil || !q.Closed || q.Correction != nil) {
			current = nil
			return refusal(fmt.Errorf("close needs one explicitly closed outline"))
		}
		if q.Correction != nil && (!polygon || q.Source != nil || !q.Closed) {
			current = nil
			return refusal(fmt.Errorf("correction needs one explicitly closed outline"))
		}
		if q.Source != nil && polygon {
			current = nil
			return refusal(fmt.Errorf("choose one source outline"))
		}
		if q.Source != nil {
			current = nil
			im, err := engine.ImportFourierSource(q.Source.Curve, q.Source.Input, q.Parameter)
			if err != nil {
				return refusal(err)
			}
			o := im.Outline
			// An open source waits for an explicit close: only its outline
			// returns, with no fit cached for a later term selection.
			if o.Open {
				return liftReply(&struct {
					Outline engine.FourierOutline `json:"outline"`
				}{o}, refused, nil, nil, map[string]map[string]any{})
			}
			current, outline = im.Fit, &o
		} else if polygon {
			current = nil
			input, err := fitPoints(args[1])
			if err != nil {
				return refusal(err)
			}
			if q.Correction != nil {
				edited, err = engine.CorrectFourierOutline(input, *q.Correction)
				if err != nil {
					return refusal(err)
				}
				input = edited
			}
			if q.Close {
				closed = engine.CloseFourierOutline(input)
				input = closed
			}
			current, err = engine.FitFourier(input, q.Closed)
			if err != nil {
				return refusal(err)
			}
		}
		if current == nil {
			return refusal(fmt.Errorf("close a valid outline before selecting terms"))
		}
		r, err := current.Select(q.Count)
		if err != nil {
			return refusal(err)
		}
		return liftReply(&struct {
			engine.FourierFitResult
			Outline       *engine.FourierOutline `json:"outline,omitempty"`
			EditedPoints  []engine.Vec           `json:"editedPoints,omitempty"`
			ClosedPoints  []engine.Vec           `json:"closedPoints,omitempty"`
			PreviewBounds engine.Bounds          `json:"previewBounds"`
		}{r, outline, edited, closed, current.PreviewBounds()}, refused, nil, nil, map[string]map[string]any{})
	})
	js.Global().Set("tangentGardenFit", fn)
}
