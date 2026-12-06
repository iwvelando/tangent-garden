//go:build js && wasm

package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"runtime"
	"strings"
	"syscall/js"
	"tangentgarden/engine"
	"time"
)

// fitResearch is #583's measurement of one reply, present only when the
// request named a research policy (?research=583).
type fitResearch struct {
	Representation    string                 `json:"representation"`
	Edited            bool                   `json:"edited,omitempty"`
	Available         int                    `json:"available"`
	PrepareMs         float64                `json:"prepareMs"`
	SelectMs          float64                `json:"selectMs"`
	SampleEvaluations int                    `json:"sampleEvaluations,omitempty"`
	Fidelity          *engine.ImportFidelity `json:"fidelity,omitempty"`
	FidelityMs        float64                `json:"fidelityMs,omitempty"`
	HeapBytes         uint64                 `json:"heapBytes"`
	SysBytes          uint64                 `json:"sysBytes"`
}

// researchSized admits a request beyond the production 512 KiB only when it
// names a research point cap that allows it: 128 bytes a point, at most
// 2 MiB. A request without the research field is refused unparsed, as before.
func researchSized(arg string) bool {
	if len(arg) > 128*16384 || !strings.Contains(arg, `"research":{`) {
		return false
	}
	var probe struct {
		Research *engine.ImportPolicy `json:"research"`
	}
	if json.Unmarshal([]byte(arg), &probe) != nil || probe.Research == nil {
		return false
	}
	n := probe.Research.Caps.Points
	return (n == 8192 || n == 16384) && len(arg) <= 128*n
}

func since(t time.Time) float64 { return float64(time.Since(t).Microseconds()) / 1000 }

// One cache belongs to this disposable worker. Decode points into bounded
// storage before handing the request to Go's numerical fitting operation.
func registerFourierFit() {
	var current *engine.FourierFit
	// The research source and representation the cached fit came from, for
	// the independent check; nil once a polygon is fitted.
	var researchSource *engine.Curve
	var researchRepresentation string
	fn := js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || len(args[0].String()) > 524288 && !researchSized(args[0].String()) {
			current = nil
			return `{"error":"outline request is too large"}`
		}
		var q struct {
			Points     json.RawMessage           `json:"points"`
			Closed     bool                      `json:"closed"`
			Close      bool                      `json:"close"`
			Count      int                       `json:"count"`
			Correction *engine.FourierCorrection `json:"correction"`
			Source     *struct {
				Curve engine.Curve `json:"curve"`
				Input string       `json:"input"`
			} `json:"source"`
			Research *engine.ImportPolicy `json:"research"`
		}
		if err := json.Unmarshal([]byte(args[0].String()), &q); err != nil {
			current = nil
			return refusal(err)
		}
		var outline *engine.FourierOutline
		var edited, closed []engine.Vec
		var research *fitResearch
		maxPoints := engine.FourierFitMaxPoints
		if q.Research != nil {
			maxPoints = q.Research.Caps.Points
			research = &fitResearch{Representation: q.Research.Representation}
		}
		prepared := time.Now()
		if q.Close && (q.Points == nil || q.Source != nil || !q.Closed || q.Correction != nil) {
			current = nil
			return refusal(fmt.Errorf("close needs one explicitly closed outline"))
		}
		if q.Correction != nil && (q.Points == nil || q.Source != nil || !q.Closed) {
			current = nil
			return refusal(fmt.Errorf("correction needs one explicitly closed outline"))
		}
		if q.Source != nil && q.Points != nil {
			current = nil
			return refusal(fmt.Errorf("choose one source outline"))
		}
		if q.Source != nil && q.Research != nil {
			current, researchSource = nil, nil
			im, err := engine.ImportFourierSource(q.Source.Curve, q.Source.Input, *q.Research)
			if err != nil {
				return refusal(err)
			}
			o := im.Outline
			research.SampleEvaluations = im.SampleEvaluations
			if o.Open {
				b, err := json.Marshal(struct {
					Outline  engine.FourierOutline `json:"outline"`
					Research *fitResearch          `json:"research"`
				}{o, research})
				if err != nil {
					return refusal(err)
				}
				return string(b)
			}
			current, outline = im.Fit, &o
			source := q.Source.Curve
			researchSource, researchRepresentation = &source, q.Research.Representation
		} else if q.Source != nil {
			current = nil
			o, err := engine.FourierCurveOutline(q.Source.Curve, q.Source.Input)
			if err != nil {
				return refusal(err)
			}
			// An open source waits for an explicit close: only its outline
			// returns, with no fit cached for a later term selection.
			if o.Open {
				b, err := json.Marshal(struct {
					Outline engine.FourierOutline `json:"outline"`
				}{o})
				if err != nil {
					return refusal(err)
				}
				return string(b)
			}
			current, err = engine.FitFourier(o.Points, true)
			if err != nil {
				return refusal(err)
			}
			outline = &o
		} else if q.Points != nil {
			current, researchSource = nil, nil
			points := make([]engine.Vec, maxPoints)
			d := json.NewDecoder(bytes.NewReader(q.Points))
			if token, err := d.Token(); err != nil || token != json.Delim('[') {
				return refusal(fmt.Errorf("outline points must be an array"))
			}
			n := 0
			for d.More() {
				if n == len(points) {
					return refusal(fmt.Errorf("an outline accepts at most %d points", maxPoints))
				}
				if err := d.Decode(&points[n]); err != nil {
					return refusal(err)
				}
				n++
			}
			var err error
			input := points[:n]
			if q.Correction != nil {
				edited, err = engine.CorrectFourierOutlineCapped(input, *q.Correction, maxPoints)
				if err != nil {
					return refusal(err)
				}
				input = edited
			}
			if q.Close {
				closed = engine.CloseFourierOutlineCapped(input, maxPoints)
				input = closed
			}
			if q.Research != nil {
				// A polygon has no source parameter: it is fitted by arc
				// length, and the reply says so.
				research.Representation, research.Edited = engine.ImportArcLength, true
				current, err = engine.FitFourierResearch(input, q.Closed, *q.Research)
			} else {
				current, err = engine.FitFourier(input, q.Closed)
			}
			if err != nil {
				return refusal(err)
			}
		}
		if current == nil {
			return refusal(fmt.Errorf("close a valid outline before selecting terms"))
		}
		if research != nil {
			research.PrepareMs = since(prepared)
		}
		selected := time.Now()
		r, err := current.Select(q.Count)
		if err != nil {
			return refusal(err)
		}
		if research != nil {
			research.SelectMs = since(selected)
			research.Available = current.Available()
			if q.Source == nil && q.Points == nil && researchSource != nil {
				research.Representation = researchRepresentation
			} else if q.Source == nil && q.Points == nil {
				research.Representation, research.Edited = engine.ImportArcLength, true
			}
			if researchSource != nil {
				checked := time.Now()
				f, err := engine.MeasureImportFidelity(*researchSource, r.Terms, researchRepresentation)
				if err == nil {
					research.Fidelity = &f
				}
				research.FidelityMs = since(checked)
			}
			runtime.GC()
			var m runtime.MemStats
			runtime.ReadMemStats(&m)
			research.HeapBytes, research.SysBytes = m.HeapAlloc, m.Sys
		}
		b, err := json.Marshal(struct {
			engine.FourierFitResult
			Outline       *engine.FourierOutline `json:"outline,omitempty"`
			EditedPoints  []engine.Vec           `json:"editedPoints,omitempty"`
			ClosedPoints  []engine.Vec           `json:"closedPoints,omitempty"`
			PreviewBounds engine.Bounds          `json:"previewBounds"`
			Research      *fitResearch           `json:"research,omitempty"`
		}{r, outline, edited, closed, current.PreviewBounds(), research})
		if err != nil {
			return refusal(err)
		}
		return string(b)
	})
	js.Global().Set("tangentGardenFit", fn)
}
