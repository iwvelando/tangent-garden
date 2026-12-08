package engine3

import (
	"math"
	"tangentgarden/engine/ode"
)

// GeodesicRequest launches a fan of Count geodesic threads from the chart
// point X(U, V) of a surface whose kind carries them (see geodesicSupport).
// Each runs Length, in the surface's units of length, sampled at Samples +
// 1 evenly spaced arc lengths from its start.
//
// Direction β, in degrees, is measured from the unit vector along X_u
// toward the unit tangent perpendicular to it on X_v's side, the unit
// vector along X_v where F = 0, whatever the normal's orientation. On an
// ellipsoid V is a latitude within ±π/2, and at a pole those vectors are
// their limits along meridian U: along (−a sin U, b cos U, 0) and the
// direction back down that meridian. The fan shares Spread degrees evenly among its threads,
// each at the middle of its share: thread k of n leaves at
// β + Spread((2k + 1)/2n − 1/2), so one thread leaves at β and a spread of
// 360 rings the point. Selected, from 1 to Count, is the thread drawn and
// described on its own. Transport, when set, carries a tangent arrow along
// it, or around the octant triangle or a geodesic polygon of a sphere (see
// TransportRequest).
type GeodesicRequest struct {
	U         float64           `json:"u"`
	V         float64           `json:"v"`
	Direction float64           `json:"direction"`
	Spread    float64           `json:"spread"`
	Count     int               `json:"count"`
	Length    float64           `json:"length"`
	Samples   int               `json:"samples"`
	Selected  int               `json:"selected"`
	Transport *TransportRequest `json:"transport,omitempty"`
}

// GeodesicReturn is how far a thread's end lies from its start: in
// position, as a fraction of the sphere's or the tube's radius r, or of an
// ellipsoid's or a patch's length scale ℓ, and in direction, between the
// unit tangents.
type GeodesicReturn struct {
	Position  float64 `json:"position"`
	Direction float64 `json:"direction"`
}

// GeodesicThread is one thread, launched Direction degrees from unit X_u.
// Points and Tangents, the unit tangent, are at arc lengths s_k = kL/N from
// its start, through the last it reached; a torus or patch thread's U and
// V are its chart coordinates there, unwrapped across the seams (a sphere
// or ellipsoid thread, traced without its chart, has none). Nothing follows a
// stop. Reason is "end" when it ran its whole length, "exhausted" when its
// share of the step budget ran out, and "unresolved" when the integration
// failed: a value not finite, or a step too small to advance. Reached is
// the arc length it reached, where its state is End, EndTangent and, on a
// torus, (EndU, EndV); it can lie between samples. Steps counts the steps
// it attempted (none on a sphere, which is evaluated exactly). Return is
// its end's distance from its start, for a thread that ran its length, and
// Closes says whether both residuals are within closureResidual.
type GeodesicThread struct {
	Direction  float64        `json:"direction"`
	Points     []Vec3         `json:"points"`
	Tangents   []Vec3         `json:"tangents"`
	U          []float64      `json:"u,omitempty"`
	V          []float64      `json:"v,omitempty"`
	Reason     string         `json:"reason"`
	Edge       string         `json:"edge,omitempty"`
	Reached    float64        `json:"reached"`
	End        Vec3           `json:"end"`
	EndTangent Vec3           `json:"endTangent"`
	EndU       float64        `json:"endU"`
	EndV       float64        `json:"endV"`
	Steps      int            `json:"steps"`
	Return     GeodesicReturn `json:"return"`
	Closes     bool           `json:"closes"`
}

// GeodesicResult holds the fan on Surface ("sphere", "ellipsoid", "torus",
// or a patch kind's own name), with
// Length each thread's arc length as requested, Step the arc length between
// samples and Steps the steps attempted in all.
// Unavailable, when set, says why this surface has no threads, and
// Threads is empty; the surface itself is drawn as before. Transport is
// the carried arrow, when the request has one and there are threads.
type GeodesicResult struct {
	Surface     string           `json:"surface"`
	Unavailable string           `json:"unavailable,omitempty"`
	Length      float64          `json:"length"`
	Step        float64          `json:"step"`
	Threads     []GeodesicThread `json:"threads"`
	Selected    int              `json:"selected"`
	Steps       int              `json:"steps"`
	Transport   *TransportResult `json:"transport,omitempty"`
}

// Local error per torus step, in the dimensionless state (see
// torusThread), and the fan's budget of attempted steps, shared equally
// among its threads. Variables so tests can refine and exhaust them.
var (
	geodesicTolerance = 1e-10
	maxGeodesicSteps  = geodesicStepBudget
)

// The fan's step budget: the most points a fan returns, 32 torus threads
// of 6,249 samples each twenty times the examples' length, run their whole
// length within it.
const geodesicStepBudget = 400000

const (
	maxGeodesicThreads = 32
	maxGeodesicSamples = 20000
	// The most points a fan returns, across its threads.
	maxGeodesicPoints = 200000
	// The narrowest neck, (R − r)/r, a torus's threads are traced on.
	minGeodesicNeck = 1e-3
	// Both residuals at most this make a return.
	closureResidual = 1e-6
	// The longest torus step, in tube radians.
	maxTorusStep = 0.5
)

func (g GeodesicRequest) validate() error {
	// The arrow's path counts toward the fan's points.
	points, with := g.Count*(g.Samples+1), ""
	if g.Transport != nil {
		points += g.Samples + 1 + g.Transport.extra()
		with = " and the arrow's path"
	}
	switch {
	case !bounded(g.U):
		return fieldErr("surface.geodesics.u", "the start u₀ must be finite and within ±100000")
	case !bounded(g.V):
		return fieldErr("surface.geodesics.v", "the start v₀ must be finite and within ±100000")
	case !bounded(g.Direction):
		return fieldErr("surface.geodesics.direction", "the direction β must be finite and within ±100000°")
	case !finite(g.Spread) || g.Spread < 0 || g.Spread > 360:
		return fieldErr("surface.geodesics.spread", "the spread must be within 0–360°")
	case g.Count < 1 || g.Count > maxGeodesicThreads:
		return fieldErr("surface.geodesics.count", "use 1–32 threads")
	case g.Samples < 8 || g.Samples > maxGeodesicSamples || points > maxGeodesicPoints:
		return fieldErr("surface.geodesics.samples", "use 8–20000 samples per thread, with at most 200,000 points across the fan%s", with)
	case !finite(g.Length) || g.Length <= 0 || g.Length > 1e5:
		return fieldErr("surface.geodesics.length", "the length L must be above 0 and at most 100000")
	case g.Selected < 1 || g.Selected > g.Count:
		return fieldErr("surface.geodesics.selected", "the selected thread must be one of the %d", g.Count)
	}
	if g.Transport != nil {
		return g.Transport.validate()
	}
	return nil
}

// geodesicSurface names the surface whose threads q can trace, or says why
// it has none. A sphere's axes agree to rounding, 10⁻¹² of the largest. A
// kind whose threads run within its patch names itself.
func (q SurfaceRequest) geodesicSurface() (string, string) {
	if q.offers().geodesics.patch {
		return q.Kind, ""
	}
	switch q.Kind {
	case "ellipsoid":
		longest := largestAxis(q)
		if math.Max(math.Abs(q.A-q.B), math.Abs(q.B-q.C)) <= 1e-12*longest {
			return "sphere", ""
		}
		if math.Min(q.A, math.Min(q.B, q.C)) < minEllipsoidAspect*longest {
			return "", "Geodesic threads need an ellipsoid whose shortest semi-axis is at least 1% of its longest: a flatter or thinner one bends too sharply at its rim to trace."
		}
		return "ellipsoid", ""
	case "torus":
		if !(q.A > q.B) {
			return "", "Geodesic threads need a ring torus, with R above r: a horn or spindle torus meets its axis."
		}
		if q.A-q.B < minGeodesicNeck*q.B {
			return "", "Geodesic threads need R to exceed r by at least 0.1% of r: nearer a horn torus the inner equator is too tight to trace."
		}
		return "torus", ""
	}
	return "", "Geodesic threads are traced on an ellipsoid, a ring torus, a cylinder, a paraboloid or the helicoid–catenoid family."
}

// geodesics launches the request's fan, or says why the surface has none.
func (q SurfaceRequest) geodesics() (*GeodesicResult, error) {
	g := *q.Geodesics
	out := &GeodesicResult{Threads: []GeodesicThread{}, Selected: g.Selected, Length: g.Length, Step: g.Length / float64(g.Samples)}
	surface, unavailable := q.geodesicSurface()
	if unavailable != "" {
		out.Unavailable = unavailable
		return out, nil
	}
	if surface == "sphere" && !(math.Abs(g.V) <= math.Pi/2) {
		return nil, fieldErr("surface.geodesics.v", "on a sphere v₀ is a latitude, within ±π/2")
	}
	if surface == "ellipsoid" && !(math.Abs(g.V) <= math.Pi/2) {
		return nil, fieldErr("surface.geodesics.v", "on an ellipsoid v₀ is a latitude, within ±π/2")
	}
	patch := q.offers().geodesics.patch
	if patch && !(g.U >= q.UMin && g.U <= q.UMax) {
		return nil, fieldErr("surface.geodesics.u", "the start u₀ must lie in the patch's u domain")
	}
	if patch && !(g.V >= q.VMin && g.V <= q.VMax) {
		return nil, fieldErr("surface.geodesics.v", "the start v₀ must lie in the patch's v domain")
	}
	out.Surface = surface
	// An arrow integrated along a thread, anywhere but on a sphere, takes
	// one more share of the steps.
	shares := g.Count
	if surface != "sphere" && g.Transport != nil && g.Transport.Path == "thread" {
		shares++
	}
	budget := maxGeodesicSteps / shares
	for k := 0; k < g.Count; k++ {
		beta := g.Direction + g.Spread*((2*float64(k)+1)/(2*float64(g.Count))-0.5)
		var th GeodesicThread
		switch {
		case patch:
			th = q.patchThread(g, beta, budget)
		case surface == "sphere":
			th = sphereThread(q.A, g, beta)
		case surface == "ellipsoid":
			th = q.ellipsoidThread(g, beta, budget)
		default:
			th = torusThread(q.A, q.B, g, beta, budget)
		}
		out.Steps += th.Steps
		out.Threads = append(out.Threads, th)
	}
	if g.Transport != nil {
		out.Transport = q.transport(surface, out.Threads[g.Selected-1].Direction, budget)
	}
	return out, nil
}

// chartFrame is X(u, v) on a sphere of radius r (R = 0) or a torus, with
// the unit vectors along X_u and X_v. The sphere's are written by latitude,
// so they stay defined at its poles.
func chartFrame(R, r, u, v float64) (x, eu, ev Vec3) {
	cu, su, cv, sv := math.Cos(u), math.Sin(u), math.Cos(v), math.Sin(v)
	h := R + r*cv
	return Vec3{h * cu, h * su, r * sv}, Vec3{-su, cu, 0}, Vec3{-sv * cu, -sv * su, cv}
}

// arc is the arc length of sample k of n over length L.
func arc(L float64, k, n int) float64 { return L * float64(k) / float64(n) }

// closing measures how far a thread that ran its whole length ends from
// its start.
func (th *GeodesicThread) closing(r float64) {
	if th.Reason != "end" {
		return
	}
	th.Return = GeodesicReturn{th.End.sub(th.Points[0]).norm() / r, th.EndTangent.sub(th.Tangents[0]).norm()}
	th.Closes = th.Return.Position <= closureResidual && th.Return.Direction <= closureResidual
}

// sphereThread is the great circle from X(u₀, v₀) in direction beta,
// evaluated exactly: X(s) = X₀ cos(s/r) + r T₀ sin(s/r).
func sphereThread(r float64, g GeodesicRequest, beta float64) GeodesicThread {
	p0, eu, ev := chartFrame(0, r, g.U, g.V)
	b := beta * math.Pi / 180
	t0 := eu.mul(math.Cos(b)).add(ev.mul(math.Sin(b)))
	th := GeodesicThread{Direction: beta, Reason: "end", Reached: g.Length, Points: make([]Vec3, g.Samples+1), Tangents: make([]Vec3, g.Samples+1)}
	for k := range th.Points {
		c, s := math.Cos(arc(g.Length, k, g.Samples)/r), math.Sin(arc(g.Length, k, g.Samples)/r)
		th.Points[k] = p0.mul(c).add(t0.mul(r * s))
		th.Tangents[k] = p0.mul(-s / r).add(t0.mul(c))
	}
	th.End, th.EndTangent = th.Points[g.Samples], th.Tangents[g.Samples]
	th.closing(r)
	return th
}

// torusThread integrates the geodesic equations of the torus of radii
// R > r from X(u₀, v₀) in direction beta, for at most budget attempted
// steps.
//
// With ρ = R + r cos v, the metric is E = ρ², F = 0, G = r², and a unit
// speed geodesic in arc length s satisfies
//
//	u″ = (2r sin v/ρ) u′v′,  v″ = −(ρ sin v/r) u′²,
//
// from u′ = cos β/ρ, v′ = sin β/r. The state is written without units:
// (u, v, a = r u′, b = r v′) against τ = s/r, with k = R/r, so that
//
//	a′ = 2 sin v ab/(k + cos v),  b′ = −(k + cos v) sin v a²,
//
// and a unit tangent is (k + cos v)a along unit X_u and b along unit X_v.
// Each Dormand–Prince 5(4) step holds its local error, the largest of
// (k + cos v)δu, δv, (k + cos v)δa and δb, with the larger k + cos v at its
// ends, to geodesicTolerance: a position error in tube radii and a tangent
// error. Samples between steps are one step of the same method from the
// step's start, as ode.Solution evaluates them.
func torusThread(R, r float64, g GeodesicRequest, beta float64, budget int) GeodesicThread {
	k := R / r
	b := beta * math.Pi / 180
	y := []float64{g.U, g.V, math.Cos(b) / (k + math.Cos(g.V)), math.Sin(b)}
	th := GeodesicThread{Direction: beta}
	sample := func(_ int, y []float64) {
		x, eu, ev := chartFrame(R, r, y[0], y[1])
		th.Points = append(th.Points, x)
		th.Tangents = append(th.Tangents, eu.mul((k+math.Cos(y[1]))*y[2]).add(ev.mul(y[3])))
		th.U, th.V = append(th.U, y[0]), append(th.V, y[1])
	}
	sample(0, y)
	targets := make([]float64, g.Samples)
	for i := range targets {
		targets[i] = arc(g.Length, i+1, g.Samples) / r
	}
	var t float64
	th.Reason, t, th.Steps = torusRun(torusGeodesic(k), y, g.Length/r, targets, budget, torusError(k), sample, nil, nil)
	x, eu, ev := chartFrame(R, r, y[0], y[1])
	th.End, th.EndTangent = x, eu.mul((k+math.Cos(y[1]))*y[2]).add(ev.mul(y[3]))
	th.EndU, th.EndV, th.Reached = y[0], y[1], t*r
	if th.Reason == "end" {
		th.Reached = g.Length
	}
	th.closing(r)
	return th
}

// torusGeodesic is the dimensionless geodesic system of a torus with
// k = R/r (see torusThread). A longer state carries more vectors (see
// torusTransport), which it leaves to its caller.
func torusGeodesic(k float64) ode.Func {
	return func(_ float64, y, out []float64) {
		w, sv := k+math.Cos(y[1]), math.Sin(y[1])
		out[0], out[1] = y[2], y[3]
		out[2] = 2 * sv * y[2] * y[3] / w
		out[3] = -w * sv * y[2] * y[2]
	}
}

// torusError is a step's local error relative to geodesicTolerance: the
// largest of (k + cos v)δu, δv and, for each tangent vector the state
// carries as its u and v rates (r u′, r v′), (k + cos v) times the first
// and the second, with the larger k + cos v at the step's ends.
func torusError(k float64) func(y, end, e []float64) float64 {
	return func(y, end, e []float64) float64 {
		w := k + math.Max(math.Cos(y[1]), math.Cos(end[1]))
		size := math.Max(math.Max(w*math.Abs(e[0]), math.Abs(e[1])), math.Max(w*math.Abs(e[2]), math.Abs(e[3])))
		for i := 4; i+1 < len(e); i += 2 {
			size = math.Max(size, math.Max(w*math.Abs(e[i]), math.Abs(e[i+1])))
		}
		return size / geodesicTolerance
	}
}

// torusRun integrates the dimensionless system f from y, in place, over
// τ ∈ [0, total], for at most budget attempted Dormand–Prince 5(4) steps,
// each accepted when its relative error size is at most 1. It samples the
// state at each of the increasing targets through sample, the last at the
// end state of the final step, so that a target rounded past total is
// still the end. Samples between steps are one step of the same method
// from the step's start, as ode.Solution evaluates them. It returns why
// it stopped ("end", "exhausted" or "unresolved"), the τ it reached and
// the steps it attempted. With leave, each accepted step is first checked
// for leaving the patch: where it does, the run samples the targets up to
// there and stops with "edge", its state where it left. With settle, each
// accepted step's end state is first returned to the constraints the
// system keeps, in place (see ellipsoidThread); the step's samples before
// its end are taken from its start as always.
func torusRun(f ode.Func, y []float64, total float64, targets []float64, budget int, size func(y, end, e []float64) float64, sample func(i int, state []float64), leave leave, settle func(end []float64)) (reason string, t float64, steps int) {
	var step, dense ode.Stages
	e := make([]float64, len(y))
	h, next := math.Min(0.1, total), 0
	reason = "unresolved"
	for {
		if t >= total {
			reason = "end"
			break
		}
		if steps >= budget {
			reason = "exhausted"
			break
		}
		h = math.Min(h, maxTorusStep)
		last := t+h >= total
		if last {
			h = total - t
		} else if h < 1e-12*total {
			break
		}
		steps++
		end := step.Step(f, t, y, h, true)
		step.Estimate(h, e)
		sz := size(y, end, e)
		bad := false
		for _, x := range end {
			bad = bad || !finite(x)
		}
		if !(sz <= 1) || bad {
			if math.IsNaN(sz) || math.IsInf(sz, 0) {
				sz = 1e10
			}
			h *= math.Max(.2, .9*math.Pow(math.Max(sz, 1), -.2))
			continue
		}
		if leave != nil {
			if at, state, ok := leave(t, h, y, end); ok {
				for ; next < len(targets) && targets[next] <= at; next++ {
					sample(next, dense.Step(f, t, y, targets[next]-t, false))
				}
				copy(y, state)
				return "edge", at, steps
			}
		}
		if settle != nil {
			settle(end)
		}
		reached := t + h
		if last {
			reached = total
		}
		// The last step takes every remaining target: s_N = L·N/N can
		// round above L, and so past the end it reaches.
		for ; next < len(targets) && (last || targets[next] <= reached); next++ {
			if d := targets[next] - t; d < h && !(last && next == len(targets)-1) {
				sample(next, dense.Step(f, t, y, d, false))
			} else {
				sample(next, end)
			}
		}
		t = reached
		copy(y, end)
		if sz == 0 {
			h *= 5
		} else {
			h *= math.Min(5, .9*math.Pow(sz, -.2))
		}
	}
	return reason, t, steps
}

// geodesicFamily is every thread's points, for the bounds.
func (g *GeodesicResult) family() []*Vec3 {
	out := []*Vec3{}
	for i := range g.Threads {
		for k := range g.Threads[i].Points {
			out = append(out, &g.Threads[i].Points[k])
		}
	}
	return out
}
