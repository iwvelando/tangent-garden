package physical

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"tangentgarden/engine3"
)

const lorenzX, lorenzY, lorenzZ = "10*(y-x)", "x*(a-z)-y", "x*y-8/3*z"

func lorenzSource(seed engine3.Vec3, end float64, tilt [2]float64) PathSource {
	return PathSource{Kind: "flight", Flight: &engine3.FlightRequest{Tilt: tilt,
		Field: engine3.FieldRequest{X: lorenzX, Y: lorenzY, Z: lorenzZ, Seeds: []engine3.Vec3{seed}, Escape: 200, Max: end, A: 28}}}
}

func vortexSource(a, end float64) PathSource {
	return PathSource{Kind: "flight", Flight: &engine3.FlightRequest{
		Field: engine3.FieldRequest{X: "-y", Y: "x", Z: "a", Seeds: []engine3.Vec3{{X: 1}, {Y: 1}, {X: -1}, {Y: -1}}, Escape: 50, Max: end, A: a}}}
}

func flightRequest(size, diameter float64, src PathSource) PathSolidRequest {
	return PathSolidRequest{Version: PathSettingsVersion, Sources: []PathSource{src}, Policy: PolicyAuto, Size: size, Diameter: diameter,
		Clearance: 1, Tolerance: 0.02, Profile: DefaultProfiles()[0]}
}

func based(q PathSolidRequest) PathSolidRequest {
	q.Base = &PathBase{Thickness: 3, Sink: q.Diameter / 4, Margin: 4}
	return q
}

type flightCase struct {
	name string
	q    PathSolidRequest
}

// The catalog's two flights ("six" and "vortex") and what they were chosen
// against: seeds of two decimals on the attractor, from a search of long runs
// and of small changes to their starts, tilts and posts from
// scripts/flight-posts.py.
var (
	sevenSeed  = engine3.Vec3{X: -1.38, Y: -2.43, Z: 13.92}
	sixSeed    = engine3.Vec3{X: -1.32, Y: -2.43, Z: 13.43}
	elevenSeed = engine3.Vec3{X: -10.7, Y: -15.43, Z: 23.06}
)

// posted stands posts under the first seed at the given times.
func posted(q PathSolidRequest, diameter float64, at ...float64) PathSolidRequest {
	for _, u := range at {
		q.Posts = append(q.Posts, PathPost{Member: "flight/1", T: u, Diameter: diameter})
	}
	return q
}

// footed is a disk that keeps to what it holds up.
func footed(q PathSolidRequest) PathSolidRequest {
	q = based(q)
	// Half the tube deep, with a millimeter of disk left under it.
	q.Base.Sink, q.Base.Thickness, q.Base.Feet = q.Diameter/2, q.Diameter/2+1, true
	return q
}

func sixTurns(end float64) PathSolidRequest {
	return footed(flightRequest(180, 6, lorenzSource(sixSeed, end, [2]float64{-24, -16})))
}

func flightCases() []flightCase {
	seven := footed(flightRequest(200, 6, lorenzSource(sevenSeed, 5.25, [2]float64{-12, -20})))
	eleven := footed(flightRequest(220, 4.8, lorenzSource(elevenSeed, 7.89, [2]float64{0, -12})))
	bare, whole, thick := sixTurns(4.5), based(sixTurns(4.5)), sixTurns(4.5)
	bare.Base = nil
	thick.Diameter, thick.Base.Sink, thick.Base.Thickness = 9, 4.5, 5.5
	return []flightCase{
		{"six", posted(sixTurns(4.5), 6, 0.235, 3.691)},
		{"six-disk", sixTurns(4.5)},
		{"six-whole-disk", whole},
		{"six-bare", bare},
		{"six-extended", sixTurns(7.25)},
		{"six-thick", thick},
		{"seven", posted(seven, 6, 0.4, 4.6)},
		{"eleven-disk", eleven},
		{"vortex-preset", based(flightRequest(120, 4, vortexSource(0.25, 4*math.Pi)))},
		{"vortex", footed(flightRequest(160, 7, vortexSource(1, 2*math.Pi)))},
	}
}

// FLIGHT_REPORT=1 FLIGHT_OUT=<dir> go test ./physical -run TestFlightReport -v
func TestFlightReport(t *testing.T) {
	if os.Getenv("FLIGHT_REPORT") == "" {
		t.Skip("set FLIGHT_REPORT=1 to print the flight solids")
	}
	dir := os.Getenv("FLIGHT_OUT")
	for _, c := range flightCases() {
		if only := os.Getenv("FLIGHT_CASE"); only != "" && !strings.HasPrefix(c.name, only) {
			continue
		}
		for _, policy := range []string{PolicyAuto, PolicySweep, PolicyUnion} {
			if only := os.Getenv("FLIGHT_POLICY"); only != "" && only != policy {
				continue
			}
			q := c.q
			q.Policy = policy
			reportFlight(t, dir, c.name+"-"+policy, q)
		}
	}
}

func reportFlight(t *testing.T, dir, name string, q PathSolidRequest) *PathSolid {
	runtime.GC()
	started := time.Now()
	s, err := BuildPathSolid(q, DefaultPathLimits)
	took := time.Since(started)
	if err != nil {
		var limit *PathRefusal
		fmt.Printf("%-24s refused (%v): %v\n", name, errors.As(err, &limit), err)
		return nil
	}
	var bad []string
	val := map[string]float64{}
	for _, ci := range s.Checks {
		val[ci.ID] = ci.Value
		if ci.Required && ci.Status != StatusPass {
			bad = append(bad, ci.ID+": "+ci.Detail)
		}
	}
	bend, length := math.Inf(1), 0.
	for _, m := range s.Members {
		bend, length = math.Min(bend, m.MinRadius), length+m.Length
	}
	fmt.Printf("%-24s ok %-5v pieces %d tris %d k %.3f path %.4f bend %.2f self %.2f clear %.2f volume %.1f%% length %.0f base R %.0f held at %d tip %.0f  %v (build %.0f check %.0f)  %s\n", name, s.Validated, len(s.Components), s.Stats.Triangles, s.Scale,
		val["path"], bend, val["self"], val["clearance"], 100*(s.Mesh.Volume/math.Max(1e-9, tubeVolume(s))-1), length, s.BaseRadius, len(s.contacts), s.Stand.Tip, took.Round(time.Millisecond), s.Stats.Phases.Build, s.Stats.Phases.Validate, strings.Join(bad, "; "))
	if dir != "" {
		if err := os.WriteFile(filepath.Join(dir, name+".3mf"), s.Package, 0o644); err != nil {
			t.Fatal(err)
		}
		type line struct {
			ID     string
			Points []vec3
		}
		type post struct {
			PathPost
			Top vec3 `json:"top"`
		}
		out := struct {
			Radius, Scale, Clearance float64
			Offset                   [3]float64
			Base                     float64
			BaseCenter               [2]float64
			Members                  []line
			Posts                    []post
			Request                  PathSolidRequest
		}{Radius: s.Radius, Scale: s.Scale, Clearance: q.Clearance, Offset: s.Offset, Base: s.BaseRadius, BaseCenter: s.BaseCenter, Request: s.Settings}
		for _, m := range s.members {
			out.Members = append(out.Members, line{m.id, m.p})
		}
		for _, p := range q.Posts {
			for _, m := range s.members {
				if at, on := m.place(p.T); on && m.id == p.Member {
					out.Posts = append(out.Posts, post{p, m.along(at)})
				}
			}
		}
		data, _ := json.Marshal(out)
		if err := os.WriteFile(filepath.Join(dir, name+".json"), data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return s
}

func tubeVolume(s *PathSolid) float64 {
	r, v := s.Radius, 0.
	for _, m := range s.members {
		v += math.Pi * r * r * m.length
		if !m.closed {
			v += 4 * math.Pi * r * r * r / 3
		}
	}
	return v
}
