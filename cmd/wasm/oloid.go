//go:build js && wasm

package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"runtime"
	"sync"
	"syscall/js"

	"tangentgarden/oloid"
)

// The rolling oloid (package oloid; docs/spatial-study.md, The oloid
// rolling on its footprint): two calls, each replying with JSON beside
// Float64Array views, under fields, on one transferred buffer. Nothing is
// retained between calls but the unit roll's development, which depends
// on nothing a request holds.

// oloidRoll is a roll's summary, scaled to the source's radius. Fields
// holds the sampled roll at oloid.Grid(cycles, samples): phi, poses (12 a
// frame: R row-major, then T), ends (6: E1 on C1, then E2 on C2), envelope
// (1, ±Infinity where the line does not turn), support (1) and slip (2,
// at oloid.SlipSteps); and the body: rulings (9 a ruling over one cycle:
// P1, P2 and the outward normal, in the local frame) and circles (C1,
// then C2, each closed, 3 a point).
type oloidRoll struct {
	Version      int          `json:"version"`
	Source       oloid.Source `json:"source"`
	Cycles       int          `json:"cycles"`
	Samples      int          `json:"samples"`
	Frames       int          `json:"frames"`
	Chords       int          `json:"chords"`
	Panels       int          `json:"panels"`
	Travel       float64      `json:"travel"`
	Closure      float64      `json:"closure"`
	Strip        float64      `json:"strip"`
	Sheets       [4]float64   `json:"sheets"`
	Area         float64      `json:"area"`
	Volume       float64      `json:"volume"`
	RulingLength float64      `json:"rulingLength"`
	Worst        oloidWorst   `json:"worst"`
	SlipSteps    [2]float64   `json:"slipSteps"`
	Memory       uint64       `json:"memory"`
}

// oloidWorst is the largest support and slip residuals over the roll's
// frames.
type oloidWorst struct {
	Support float64    `json:"support"`
	Slip    [2]float64 `json:"slip"`
}

// oloidFrames is the roll at listed instants: fields holds phi, poses,
// ends, envelope, support and slip as oloidRoll's do.
type oloidFrames struct {
	Version int          `json:"version"`
	Source  oloid.Source `json:"source"`
	Count   int          `json:"count"`
}

// circleChords is the chords a circle is drawn with: at 256 a chord's
// sagitta is 7.5·10⁻⁵ of the radius, under a pixel at any zoom the study
// allows.
const circleChords = 256

// The unit roll's development, made once, by the first request that needs
// it, so no other study's engine start pays for it: every request scales it.
var unitRoll = sync.OnceValue(func() *oloid.Roll { return oloid.NewRoll(oloid.DefaultPanels) })

// maxOloidRequest bounds a request's text: MaxListed instants, each at
// most 24 characters, and room to spare.
const maxOloidRequest = 4 << 20

func oloidRequest(text string, v any) error {
	if len(text) > maxOloidRequest {
		return errors.New("The oloid request is too large.")
	}
	d := json.NewDecoder(bytes.NewReader([]byte(text)))
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return fmt.Errorf("The oloid request cannot be read: %w", err)
	}
	if d.More() {
		return errors.New("The oloid request must be one request.")
	}
	return nil
}

func sampledFields(s oloid.Sampled) []floats {
	return []floats{
		{"fields", "phi", s.Phi}, {"fields", "poses", s.Poses}, {"fields", "ends", s.Ends},
		{"fields", "envelope", s.Envelope}, {"fields", "support", s.Support}, {"fields", "slip", s.Slip},
	}
}

func registerOloid() {
	js.Global().Set("tangentGardenOloidRoll", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 {
			return `{"error":"Enter the roll's settings."}`
		}
		var q oloid.RollRequest
		if err := oloidRequest(args[0].String(), &q); err != nil {
			return refusal(err)
		}
		if err := q.Validate(); err != nil {
			return refusal(err)
		}
		r, unit := q.Source.Radius, unitRoll()
		s := unit.Sample(r, oloid.Grid(q.Cycles, q.Samples))
		reply := oloidRoll{
			Version: oloid.Version, Source: q.Source, Cycles: q.Cycles, Samples: q.Samples,
			Frames: len(s.Phi), Chords: circleChords, Panels: unit.Panels,
			Travel: r * unit.Travel, Closure: unit.Closure,
			RulingLength: r * oloid.RulingLength, SlipSteps: oloid.SlipSteps,
		}
		strip := unit.Strip()
		reply.Strip = r * r * strip.Area
		for k, a := range strip.Sheets {
			reply.Sheets[k] = r * r * a
		}
		m := oloid.Measures(oloid.DefaultPanels)
		reply.Area, reply.Volume = r*r*m.Area, r*r*r*m.Volume
		for i, v := range s.Support {
			w := &reply.Worst
			w.Support = max(w.Support, v)
			w.Slip[0] = max(w.Slip[0], s.Slip[2*i])
			w.Slip[1] = max(w.Slip[1], s.Slip[2*i+1])
		}
		fs := append(sampledFields(s),
			floats{"fields", "rulings", oloid.Rulings(r, q.Samples)},
			floats{"fields", "circles", oloid.Circles(r, circleChords)})
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)
		reply.Memory = mem.Sys
		return liftReply(&reply, `{"error":"The roll could not be encoded."}`, fs, nil, map[string]map[string]any{"fields": {}})
	}))
	js.Global().Set("tangentGardenOloidFrames", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 {
			return `{"error":"Enter the instants to draw."}`
		}
		var q oloid.FramesRequest
		if err := oloidRequest(args[0].String(), &q); err != nil {
			return refusal(err)
		}
		if err := q.Validate(); err != nil {
			return refusal(err)
		}
		s := unitRoll().Sample(q.Source.Radius, q.Phi)
		reply := oloidFrames{Version: oloid.Version, Source: q.Source, Count: len(q.Phi)}
		return liftReply(&reply, `{"error":"The frames could not be encoded."}`, sampledFields(s), nil, map[string]map[string]any{"fields": {}})
	}))
}
