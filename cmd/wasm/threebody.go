//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"
	"tangentgarden/engine/threebody"
)

// A three-body request: the reference corpus, or a history
// prepared and sampled once at the request's physical times, or with a
// twin that history and its twin prepared together and compared, their
// samples lifted (docs/architecture.md). Nothing is retained between
// requests: playback seeks among the samples, so it never integrates
// again. A spatial history, or the spatial corpus, travels the same way.
// With paths, the planar or spatial history's bodies come back as
// polylines over the plan's interval (threebody.HistoryPaths), lifted.
type threeBodyRequest struct {
	Corpus        bool                      `json:"corpus"`
	Request       threebody.Request         `json:"request"`
	Twin          *threebody.Twin           `json:"twin"`
	Spatial       *threebody.SpatialRequest `json:"spatial"`
	SpatialCorpus bool                      `json:"spatialCorpus"`
	Paths         *threebody.PathPlan       `json:"paths"`
}

type threeBodyCorpus struct {
	Cases []threebody.Case `json:"cases"`
}

type threeBodySpatialCorpus struct {
	Cases []threebody.SpatialCase `json:"cases"`
}

func registerThreeBody() {
	js.Global().Set("tangentGardenThreeBody", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) != 1 || len(args[0].String()) > 8192 {
			return `{"error":"three-body request is too large"}`
		}
		var q threeBodyRequest
		if err := json.Unmarshal([]byte(args[0].String()), &q); err != nil {
			return refusal(err)
		}
		if q.Corpus {
			out, err := json.Marshal(threeBodyCorpus{Cases: threebody.Corpus()})
			if err != nil {
				return refusal(err)
			}
			return string(out)
		}
		if q.SpatialCorpus {
			out, err := json.Marshal(threeBodySpatialCorpus{Cases: threebody.SpatialCorpus()})
			if err != nil {
				return refusal(err)
			}
			return string(out)
		}
		if q.Paths != nil {
			var p *threebody.HistoryPaths
			var err error
			if q.Spatial != nil {
				p, err = q.Spatial.Paths(*q.Paths)
			} else {
				p, err = q.Request.Paths(*q.Paths)
			}
			if err != nil {
				return refusal(err)
			}
			return liftReply(p, `{"error":"nonfinite three-body paths"}`, nil, nil, map[string]map[string]any{})
		}
		if q.Spatial != nil {
			p, err := q.Spatial.Prepare()
			if err != nil {
				return refusal(err)
			}
			return liftReply(p, `{"error":"nonfinite three-body result"}`, nil, nil, map[string]map[string]any{})
		}
		if q.Twin != nil {
			p, err := threebody.PairRequest{Request: q.Request, Twin: *q.Twin}.Prepare()
			if err != nil {
				return refusal(err)
			}
			return liftReply(p, `{"error":"nonfinite three-body result"}`, nil, nil, map[string]map[string]any{})
		}
		p, err := q.Request.Prepare()
		if err != nil {
			return refusal(err)
		}
		return liftReply(p, `{"error":"nonfinite three-body result"}`, nil, nil, map[string]map[string]any{})
	}))
}
