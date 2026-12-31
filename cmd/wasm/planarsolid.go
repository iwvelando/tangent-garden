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

// tangentGardenPlanarSolid prepares a relief from planar linework
// (physical.BuildPlanarSolid) and replies as tangentGardenLaceSolid does:
// { json, vertices, triangles, package }, the report as JSON and the
// solid's arrays and 3MF bytes as views on one ArrayBuffer, with fitting,
// a bonded hanger's parts as their own package (#763), and profiles, a
// climbing relief's heights along its lines (#768), on it too when there
// are any. A terraced one's (#769) smooth, the same heights before it was
// cut, and between, the way from one to the other, are there as well, and
// project, the pre-colored package, when its landings take filaments (#770).
// A climb in an engraving's order (#775) sends trace, the surface along each
// member, in place of the first three, and a curve that rises with its curvature
// (#776) sends turns, its readings. A packing that climbs by generation (#777)
// sends births, its circles, and a pursuit whose arms climb in time (#786) chase,
// its moments; a vector field's lines (#787) send flow, theirs, and a loom's
// panel (#784) loom, each line followed along itself.
// A line-density relief (#774) sends sections, its density across the plaque,
// and envelope, its study's derived curve; a draft of one has no package.
// An iterated map's visits (#789) send visits, their sections, and take drafts too.
// Newton basins (#790) do as well, and send basins, their sections, and marks, the
// outcome at every node of their grid. So does a receiver's light (#791), with light,
// its sections, and marks, where it is dark or unresolved.
// A refusal is { error, field }, with least where a riser does not fit its step
// history where a loop's outlines do not nest (physical.HistoryRefusal), and
// fieldBreaks where a field's levels cannot fill (physical.FieldRefusal).
// A second argument, a function, is called with each stage of a relief that
// takes a while, as JSON (physical.Stage). Between calls only the last loop
// followed is kept (physical/history.go).
func registerPlanarSolid() {
	js.Global().Set("tangentGardenPlanarSolid", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) < 1 {
			return `{"error":"enter relief settings"}`
		}
		debug.SetMemoryLimit(physical.MemoryBudget)
		defer debug.SetGCPercent(debug.SetGCPercent(physical.PlanarGCPercent))
		q, err := physical.ParsePlanarSolidRequest([]byte(args[0].String()))
		var s *physical.PlanarSolid
		if err == nil {
			var tell func(physical.Stage)
			if len(args) > 1 && args[1].Type() == js.TypeFunction {
				tell = func(g physical.Stage) {
					b, _ := json.Marshal(g)
					args[1].Invoke(string(b))
				}
			}
			s, err = physical.BuildPlanarSolidTelling(q, physical.PlanarLimits(q), tell)
		}
		if err != nil {
			var fit *physical.RiserFit
			if errors.As(err, &fit) {
				b, _ := json.Marshal(map[string]any{"error": fit.Message, "field": fit.Field, "least": fit.Least})
				return string(b)
			}
			var no *physical.HistoryRefusal
			if errors.As(err, &no) {
				b, _ := json.Marshal(map[string]any{"error": no.Message, "field": no.Field, "history": no})
				return string(b)
			}
			var gap *physical.FieldRefusal
			if errors.As(err, &gap) {
				b, _ := json.Marshal(map[string]any{"error": gap.Message, "field": gap.Field, "fieldBreaks": gap})
				return string(b)
			}
			var fe *physical.FieldError
			if errors.As(err, &fe) {
				b, _ := json.Marshal(map[string]string{"error": fe.Message, "field": fe.Field})
				return string(b)
			}
			return refusal(err)
		}
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)
		s.Stats.Memory = mem.Sys
		text, err := json.Marshal(s)
		if err != nil {
			return `{"error":"nonfinite relief report"}`
		}
		v, t, p, c, f := s.Solid.V, s.Solid.T, s.Package, s.Project, s.Fitting
		var along, smooth, turns, births, chase, flow, loom, visits, basins, light []float64
		var marks []uint8
		var between, trace []float32
		if r := s.ClimbReport; r != nil {
			along, smooth, between, trace = r.Profiles, r.Smooth, r.Between, r.Trace
			if r.Turns != nil {
				turns = r.Turns.Trace
			}
			if r.Births != nil {
				births = r.Births.Circles
			}
			if r.Chase != nil {
				chase = r.Chase.Moments
			}
			if r.Flow != nil {
				flow = r.Flow.Moments
			}
			if r.Loom != nil {
				loom = r.Loom.Track
			}
		}
		var sections, envelope []float32
		if r := s.DensityReport; r != nil {
			sections, envelope = r.Sections, r.Envelope
		}
		if r := s.VisitReport; r != nil {
			visits = r.Sections
		}
		if r := s.BasinReport; r != nil {
			basins, marks = r.Sections, r.Marks
		}
		if r := s.LightReport; r != nil {
			light, marks = r.Sections, r.Marks
		}
		buffer := js.Global().Get("ArrayBuffer").New(8*len(v) + 8*len(along) + 8*len(smooth) + 8*len(turns) + 8*len(births) + 8*len(chase) + 8*len(flow) + 8*len(loom) + 8*len(visits) + 8*len(basins) + 8*len(light) + 4*len(t) + 4*len(between) + 4*len(trace) + 4*len(sections) + 4*len(envelope) + len(p) + len(c) + len(f) + len(marks))
		bytes := js.Global().Get("Uint8Array").New(buffer)
		offset := 0
		put := func(raw []byte) int {
			at := offset
			js.CopyBytesToJS(bytes.Call("subarray", offset, offset+len(raw)), raw)
			offset += len(raw)
			return at
		}
		vat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(v))), 8*len(v)))
		// The float64 arrays come first, so every view is aligned.
		aat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(along))), 8*len(along)))
		sat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(smooth))), 8*len(smooth)))
		uat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(turns))), 8*len(turns)))
		rat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(births))), 8*len(births)))
		hat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(chase))), 8*len(chase)))
		fat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(flow))), 8*len(flow)))
		lat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(loom))), 8*len(loom)))
		vis := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(visits))), 8*len(visits)))
		nst := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(basins))), 8*len(basins)))
		lit := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(light))), 8*len(light)))
		tat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(t))), 4*len(t)))
		bat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(between))), 4*len(between)))
		mat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(trace))), 4*len(trace)))
		nat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(sections))), 4*len(sections)))
		eat := put(unsafe.Slice((*byte)(unsafe.Pointer(unsafe.SliceData(envelope))), 4*len(envelope)))
		pat := put(p)
		reply := map[string]any{
			"json":      string(text),
			"vertices":  js.Global().Get("Float64Array").New(buffer, vat, len(v)),
			"triangles": js.Global().Get("Int32Array").New(buffer, tat, len(t)),
			"package":   js.Global().Get("Uint8Array").New(buffer, pat, len(p)),
		}
		if along != nil {
			reply["profiles"] = js.Global().Get("Float64Array").New(buffer, aat, len(along))
		}
		if smooth != nil {
			reply["smooth"] = js.Global().Get("Float64Array").New(buffer, sat, len(smooth))
		}
		if turns != nil {
			reply["turns"] = js.Global().Get("Float64Array").New(buffer, uat, len(turns))
		}
		if births != nil {
			reply["births"] = js.Global().Get("Float64Array").New(buffer, rat, len(births))
		}
		if chase != nil {
			reply["chase"] = js.Global().Get("Float64Array").New(buffer, hat, len(chase))
		}
		if flow != nil {
			reply["flow"] = js.Global().Get("Float64Array").New(buffer, fat, len(flow))
		}
		if loom != nil {
			reply["loom"] = js.Global().Get("Float64Array").New(buffer, lat, len(loom))
		}
		if visits != nil {
			reply["visits"] = js.Global().Get("Float64Array").New(buffer, vis, len(visits))
		}
		if basins != nil {
			reply["basins"] = js.Global().Get("Float64Array").New(buffer, nst, len(basins))
		}
		if light != nil {
			reply["light"] = js.Global().Get("Float64Array").New(buffer, lit, len(light))
		}
		if marks != nil {
			reply["marks"] = js.Global().Get("Uint8Array").New(buffer, put(marks), len(marks))
		}
		if between != nil {
			reply["between"] = js.Global().Get("Float32Array").New(buffer, bat, len(between))
		}
		if trace != nil {
			reply["trace"] = js.Global().Get("Float32Array").New(buffer, mat, len(trace))
		}
		if sections != nil {
			reply["sections"] = js.Global().Get("Float32Array").New(buffer, nat, len(sections))
			reply["envelope"] = js.Global().Get("Float32Array").New(buffer, eat, len(envelope))
		}
		if c != nil {
			cat := put(c)
			reply["project"] = js.Global().Get("Uint8Array").New(buffer, cat, len(c))
		}
		// A bonded hanger's parts, their own package (#763).
		if f != nil {
			fat := put(f)
			reply["fitting"] = js.Global().Get("Uint8Array").New(buffer, fat, len(f))
		}
		return js.ValueOf(reply)
	}))
}
