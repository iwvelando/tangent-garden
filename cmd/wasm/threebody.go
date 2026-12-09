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
//
// A long history is followed over several calls, so that the worker can
// report its progress: follow begins the history, or history and twin, the
// request names; advance takes that many more steps and answers with the
// threebody.Progress; and finish answers with the result. One history is
// followed at a time, and only until it finishes or another begins.
type threeBodyRequest struct {
	Corpus        bool                      `json:"corpus"`
	Request       threebody.Request         `json:"request"`
	Twin          *threebody.Twin           `json:"twin"`
	Spatial       *threebody.SpatialRequest `json:"spatial"`
	SpatialCorpus bool                      `json:"spatialCorpus"`
	Paths         *threebody.PathPlan       `json:"paths"`
	Follow        bool                      `json:"follow"`
	Advance       int                       `json:"advance"`
	Finish        bool                      `json:"finish"`
}

// The long history being followed.
var following *threebody.Following

func (q threeBodyRequest) follow() (*threebody.Following, error) {
	if q.Spatial != nil {
		return q.Spatial.Follow()
	}
	if q.Twin != nil {
		return threebody.PairRequest{Request: q.Request, Twin: *q.Twin}.Follow()
	}
	return q.Request.Follow()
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
		if q.Follow {
			var err error
			if following, err = q.follow(); err != nil {
				return refusal(err)
			}
			return `{"done":false,"fraction":0,"attempts":0}`
		}
		if following == nil && (q.Advance > 0 || q.Finish) {
			return `{"error":"no three-body history is being followed"}`
		}
		if q.Advance > 0 {
			following.Advance(q.Advance)
			out, err := json.Marshal(following.Progress())
			if err != nil {
				return refusal(err)
			}
			return string(out)
		}
		if q.Finish {
			if !following.Progress().Done {
				return `{"error":"the three-body history is still being followed"}`
			}
			p := following.Result()
			following = nil
			return liftReply(p, `{"error":"nonfinite three-body result"}`, nil, nil, map[string]map[string]any{})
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
