//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"

	"tangentgarden/engine3"
	"tangentgarden/engine4/quaternion"
)

// A quaternion Julia slice (engine4/quaternion), as the 4D notebook's
// result holds it under quaternion: its accounting as JSON, slice, and its
// shell in the 3D notebook's implicit-surface form, spatial, so the 3D
// renderer draws it as it draws a level set. The shell's positions,
// normals, triangles and boundary edges return as typed views (implicit),
// as an implicit surface's do (meshReply); its section paths are lifted,
// placed from the reply's root. Nothing is retained between requests but
// the latest passage reach (quaternion.Reach).
type quaternionParts struct {
	Slice   *quaternion.Slice `json:"slice"`
	Spatial *engine3.Result   `json:"spatial"`
}

type quaternionReply struct {
	Quaternion quaternionParts `json:"quaternion"`
}

func registerQuaternion() {
	js.Global().Set("tangentGardenQuaternion", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || len(args[0].String()) > 4096 {
			return `{"error":"quaternion request is too large"}`
		}
		var q quaternion.Request
		if err := json.Unmarshal([]byte(args[0].String()), &q); err != nil {
			return refusal(err)
		}
		s, err := quaternion.Compute(q)
		if err != nil {
			return refusal(err)
		}
		m := s.Shell
		s.Shell = nil
		r := &engine3.Result{Bounds: engine3.Bounds{Radius: s.Radius}, Radius: s.Radius, Breaks: []bool{}, Base: []*engine3.Vec3{}, Minus: []*engine3.Vec3{}, Plus: []*engine3.Vec3{},
			Mesh: engine3.CurveMesh{Vertices: []float64{}, Triangles: []int32{}, SampleIndex: []int32{}}, Rulings: []engine3.Ruling{}, Implicit: m}
		fs := []floats{{"implicit", "positions", m.Positions}, {"implicit", "normals", m.Normals}}
		is := []ints{{"implicit", "triangles", m.Triangles}, {"implicit", "cut", m.Cut}, {"implicit", "open", m.Open},
			{"implicit", "crossings", m.Crossings}, {"implicit", "twins", m.Twins}, {"implicit", "onCrossing", m.OnCrossing}}
		m.Positions, m.Normals, m.Triangles, m.Cut, m.Open, m.Crossings, m.Twins, m.OnCrossing = nil, nil, nil, nil, nil, nil, nil, nil
		return liftReply(&quaternionReply{quaternionParts{s, r}}, `{"error":"quaternion slice could not be encoded"}`, fs, is, map[string]map[string]any{"implicit": {}})
	}))
}
