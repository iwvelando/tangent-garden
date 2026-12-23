// Package engine computes planar constructions independently of browsers or rendering.
package engine

import (
	"fmt"
	"math"
)

type Source struct {
	Kind        string  `json:"kind"`
	Position    Vec     `json:"position"`
	Angle       float64 `json:"angle"`
	Coordinates string  `json:"coordinates,omitempty"`
	Radius      float64 `json:"radius,omitempty"`
	Theta       float64 `json:"theta,omitempty"` // radians, counterclockwise from +x
}
type Request struct {
	Kind         string  `json:"kind"`
	Curve        Curve   `json:"curve"`
	Source       Source  `json:"source"`
	Pole         Vec     `json:"pole"`
	NIncident    float64 `json:"nIncident"`
	NTransmitted float64 `json:"nTransmitted"`
	Offset       float64 `json:"offset"`
	Distance     float64 `json:"distance"`
	Stack        Stack   `json:"stack"`
	Circles      bool    `json:"circles"`
	Rolling      Roller  `json:"rolling"`
	// Envelope is the family of lines for the envelope construction.
	Envelope EnvelopeFamily `json:"envelope"`
	// Inversion is the circle of the inversion construction.
	Inversion Inversion `json:"inversion"`
	// Input is the curve the construction acts on: the base ("curve", or
	// empty) or a derived curve (engine/input.go).
	Input   string `json:"input"`
	Samples int    `json:"samples"`
	Lines   int    `json:"lines"`
	// Adaptive refines the drawn curves between their uniform samples (see
	// engine/adaptive.go); integrated and unparametrized curves ignore it.
	Adaptive bool `json:"adaptive"`
	// AdaptiveFrame, with Adaptive, gives each refined curve its reach (see
	// RefinedPath), which the drawing's framing takes in.
	AdaptiveFrame bool `json:"adaptiveFrame,omitempty"`
	// Diagnostics describes the base curve at every sample for the probe
	// (see Diagnostics); it changes nothing else in the result.
	Diagnostics bool `json:"diagnostics"`
	// Probe asks for the base curve described at one parameter, at or
	// between samples (see ProbePoint); it changes nothing else in the
	// result.
	Probe *ProbeQuery `json:"probe,omitempty"`
	// Topology classifies an implicit curve's level set (see
	// LevelTopology); it changes nothing else in the result.
	Topology bool `json:"topology,omitempty"`
	// View is the rectangle the page shows, when the drawing is zoomed in
	// and refined to it (see engine/adaptive.go); it changes nothing but
	// the refined curves.
	View *View `json:"view,omitempty"`
	// Dense admits as many lines as samples, past the notebook's 2,048, for
	// a caller that integrates over the family rather than draws it
	// (physical, line density). A request can't ask for it.
	Dense bool `json:"-"`
	// given, when set, is the curve in place of Curve's formula (see
	// ComputeOn).
	given curveFunc
	// tracking records the moving constructions at every sample (see
	// Track).
	tracking bool
	// stop, when set, ends refinement once the study's work is spent (see
	// counted).
	stop func() bool
}

// View is a rectangle of the plane, from (X0, Y0) to (X1, Y1). Radius,
// when it is not 0, is the half diagonal its tolerance is a fraction of, in
// place of the rectangle's own: a rectangle covering several views, as a
// camera path's piece does, is refined as finely as the smallest.
type View struct {
	X0     float64 `json:"x0"`
	Y0     float64 `json:"y0"`
	X1     float64 `json:"x1"`
	Y1     float64 `json:"y1"`
	Radius float64 `json:"radius,omitempty"`
}
type Ray struct {
	SampleIndex int  `json:"sampleIndex"`
	Origin      Vec  `json:"origin"`
	Direction   Vec  `json:"direction"`
	Incident    Vec  `json:"incident"`
	Target      *Vec `json:"target"`
	Virtual     bool `json:"virtual"`
	TIR         bool `json:"tir"`
	// End is a chord's far endpoint, present only for chords.
	End *Vec `json:"end,omitempty"`
	// Contact is how a reflected or refracted ray meets its caustic, empty
	// for other lines (#772). It stays in Go: a physical relief reads it.
	Contact Contact `json:"-"`
}
type Result struct {
	Base           []*Vec    `json:"base"`
	Derived        []*Vec    `json:"derived"`
	Virtual        []bool    `json:"virtual"`
	Rays           []Ray     `json:"rays"`
	Family         []Path    `json:"family"`
	Circles        []Circle  `json:"circles"`
	Rolling        []Rolling `json:"rolling"`
	Warnings       []string  `json:"warnings"`
	Invalid        int       `json:"invalid"`
	SourcePosition *Vec      `json:"sourcePosition,omitempty"`
	// Roulette is present only for a roulette curve.
	Roulette *RouletteResult `json:"roulette,omitempty"`
	// Harmonic is present only for a Lissajous or Fourier curve.
	Harmonic *HarmonicResult `json:"harmonic,omitempty"`
	// Pursuit is present only for a cyclic pursuit.
	Pursuit *PursuitResult `json:"pursuit,omitempty"`
	// Field is present only for a vector field's trajectories.
	Field *FieldResult `json:"field,omitempty"`
	// Moving is present only for a rolling curve.
	Moving *MovingResult `json:"moving,omitempty"`
	// Second holds the chords' far endpoints, indexed like Base, present
	// only for chords.
	Second []*Vec `json:"second,omitempty"`
	// Inversion is present only for an inversion.
	Inversion *InversionResult `json:"inversion,omitempty"`
	// Input is the derived curve the construction acts on, indexed like
	// Base, present only when the input is not the base itself.
	Input []*Vec `json:"input,omitempty"`
	// Contours is present only for an implicit curve, which replaces the
	// base and derived paths.
	Contours *ContourResult `json:"contours,omitempty"`
	// Attractor is present only for an iterated map, which replaces the
	// base and derived paths.
	Attractor *AttractorResult `json:"attractor,omitempty"`
	// Adaptive is present only when refinement was requested, for a curve
	// it can refine.
	Adaptive *AdaptiveResult `json:"adaptive,omitempty"`
	// Diagnostics is present only when asked, for a curve with a parameter.
	Diagnostics *Diagnostics `json:"diagnostics,omitempty"`
	// Probe is present only when asked.
	Probe *ProbePoint `json:"probe,omitempty"`
	// arcs is the involute's arc length at each sample where it is drawn,
	// NaN elsewhere, from which refinement continues between samples.
	arcs []float64
	// contacts are the involute's input point and first two derivatives at each sample
	// where it is drawn, from which another string is unwound at once.
	contacts []contact
	// rolled is a rolling study's progress at each sample where its trace
	// is drawn, from which refinement continues between samples.
	rolled *rollingRun
	// lineFamily and circleFamily are an envelope's lines or circles, which
	// refinement evaluates between samples with the sample loop's own
	// functions.
	lineFamily   *lines
	circleFamily *rings
	// curve and input are the base and the construction's input as
	// compiled, from which a probe is evaluated over a computed study.
	curve, input curveFunc
	diagnostic   *diagnosticCurve
	// track is the moving constructions at every sample, when tracking.
	track *ConstructionTrack
	// evaluations is the base's evaluations through refinement, counted
	// when refining (see counted).
	evaluations float64
}

func Compute(q Request) (Result, error) {
	out := Result{Rays: []Ray{}, Family: []Path{}, Circles: []Circle{}, Rolling: []Rolling{}, Warnings: []string{}}
	optical := q.Kind == "catacaustic" || q.Kind == "diacaustic"
	if !optical && q.Kind != "evolute" && q.Kind != "involute" && q.Kind != "offset" && q.Kind != "rolling" && q.Kind != "envelope" && q.Kind != "inversion" && !usesPole(q.Kind) {
		return out, fieldErr("kind", "unknown construction")
	}
	if usesPole(q.Kind) && !q.Pole.Valid() {
		return out, fieldErr(coordinate("pole", q.Pole, finite), "pole coordinates must be finite numbers")
	}
	if q.Samples < 64 || q.Samples > 32768 {
		return out, fieldErr("samples", "samples must be 64–32768 and lines 2–2048, with no more lines than samples")
	}
	if q.Lines < 2 || q.Lines > 2048 && !q.Dense || q.Lines > q.Samples {
		return out, fieldErr("lines", "samples must be 64–32768 and lines 2–2048, with no more lines than samples")
	}
	if q.View != nil && !q.View.valid() {
		return out, fmt.Errorf("the view must be a rectangle with finite corners, and its radius, if given, positive and finite")
	}
	if q.Probe != nil && !refines(q.Curve.Format) {
		return out, errProbe
	}
	if q.Curve.Format == "implicit" {
		// A level set has no parameter to build a construction on: its
		// contours are the drawing, with the gradient as construction.
		implicit := q.Curve.Implicit
		if implicit.Rectangle != nil && !finite(q.Curve.A) {
			return out, fieldErr("curve.a", "the shape parameter a must be finite")
		}
		implicit.topology = q.Topology
		res, warnings, err := implicit.contours(q.Curve.A, q.Lines)
		if err != nil {
			return out, within("curve.implicit", err)
		}
		out.Base, out.Derived, out.Virtual, out.Contours = []*Vec{}, []*Vec{}, []bool{}, res
		out.Warnings = append(out.Warnings, warnings...)
		return out, nil
	}
	if q.Curve.Format == "attractor" {
		// Discrete iterates are counted, never joined: the density is the
		// drawing, with the first iterates as construction.
		res, err := q.Curve.Attractor.density(q.Lines)
		if err != nil {
			return out, within("curve.attractor", err)
		}
		out.Base, out.Derived, out.Virtual, out.Attractor = []*Vec{}, []*Vec{}, []bool{}, res
		return out, nil
	}
	if !finite(q.Offset) || math.Abs(q.Offset) > 1e5 {
		return out, fieldErr("offset", "involute offset must be finite and within ±100000")
	}
	if !finite(q.Distance) || math.Abs(q.Distance) > 1e5 {
		return out, fieldErr("distance", "offset distance must be finite and within ±100000")
	}
	if err := validateInput(q.Input, q.Kind, q.Pole); err != nil {
		return out, err
	}
	if q.Kind == "rolling" {
		if err := q.Rolling.validate(); err != nil {
			return out, within("rolling", err)
		}
	}
	var inv *inverter
	if q.Kind == "inversion" {
		if err := q.Inversion.validate(); err != nil {
			return out, within("inversion", err)
		}
		out.Inversion = &InversionResult{Center: q.Inversion.Center, Radius: q.Inversion.Radius, Breaks: []int{}}
	}
	stacked := q.Kind == "offset" && q.Stack.Enabled
	if stacked {
		if err := q.Stack.validate(q.Samples); err != nil {
			return out, within("stack", err)
		}
	}
	if optical && q.Source.Kind == "point" {
		switch q.Source.Coordinates {
		case "", "cartesian":
		case "polar":
			if !finite(q.Source.Radius) || q.Source.Radius < 0 {
				return out, fieldErr("source.radius", "polar source radius must be finite and nonnegative; theta must be finite (radians)")
			}
			if !finite(q.Source.Theta) {
				return out, fieldErr("source.theta", "polar source radius must be finite and nonnegative; theta must be finite (radians)")
			}
			q.Source.Position = Vec{q.Source.Radius * math.Cos(q.Source.Theta), q.Source.Radius * math.Sin(q.Source.Theta)}
		default:
			return out, fieldErr("source.coordinates", "unknown source coordinate format")
		}
		out.SourcePosition = point(q.Source.Position)
	}
	if optical {
		switch {
		case q.Source.Kind != "point" && q.Source.Kind != "parallel":
			return out, fieldErr("source.kind", "invalid light source")
		case !q.Source.Position.Valid():
			return out, fieldErr(coordinate("source.position", q.Source.Position, finite), "invalid light source")
		case !finite(q.Source.Angle):
			return out, fieldErr("source.angle", "invalid light source")
		}
	}
	index := func(n float64) bool { return finite(n) && n >= 0.01 && n <= 10 }
	if q.Kind == "diacaustic" && !index(q.NIncident) {
		return out, fieldErr("nIncident", "medium indices must be 0.01–10")
	}
	if q.Kind == "diacaustic" && !index(q.NTransmitted) {
		return out, fieldErr("nTransmitted", "medium indices must be 0.01–10")
	}
	if err := q.admitWork(); err != nil {
		return out, err
	}
	f, err := q.compiled()
	if err != nil {
		return out, within("curve", err)
	}
	if err := q.checkProbe(); err != nil {
		return out, err
	}
	var evaluations *float64
	if q.Adaptive && refines(q.Curve.Format) {
		// Refinement spends what the study's work leaves.
		f, q.stop, evaluations = q.counted(f)
	}
	// The construction acts on g, the base or a curve derived from it.
	g := q.derivedInput(f)
	if composed(q.Input) {
		out.Input = make([]*Vec, q.Samples)
	}
	if out.Inversion != nil {
		inv = &inverter{Inversion: q.Inversion, g: g}
	}
	var mv *mover
	if q.Kind == "rolling" && q.Rolling.curve() {
		if mv, out.Moving, err = newMover(q.Rolling, q.Curve.A, q.Samples); err != nil {
			return out, within("rolling", err)
		}
	}
	var family *lines
	var circles *rings
	if q.Kind == "envelope" && q.Envelope.Mode == "circle" {
		if circles, err = newRings(q.Envelope, q.Curve.A, q.Curve.Min, q.Curve.Max); err != nil {
			return out, within("envelope", err)
		}
	} else if q.Kind == "envelope" {
		if family, err = newLines(q.Envelope, g, q.Curve.A, q.Curve.Min, q.Curve.Max); err != nil {
			return out, within("envelope", err)
		}
		if family.end != nil {
			out.Second = make([]*Vec, q.Samples)
		}
	}
	out.lineFamily, out.circleFamily = family, circles
	out.curve, out.input = f, g
	var roll *Roulette
	if q.Curve.Format == "roulette" {
		g := q.Curve.Roulette
		roll = &g
		turns, lobes := g.closure()
		out.Roulette = &RouletteResult{Roll: g.Roll, Turns: turns, Lobes: lobes, Positions: []Rolling{}}
		if g.Roll != "line" {
			out.Roulette.FixedRadius = g.FixedRadius
		}
	}
	var epicycles func(float64) Epicycles
	if q.Curve.Format == "lissajous" || q.Curve.Format == "fourier" {
		out.Harmonic, epicycles = harmonicResult(q.Curve)
	}
	lo, hi := q.Curve.Min, q.Curve.Max
	var chaser *chase
	if q.Curve.Format == "pursuit" {
		chaser = newChase(q.Curve.Pursuit, lo, hi, chaseTolerance)
		out.Pursuit = newPursuitResult(chaser, q.Samples)
		if chaser.Exhausted {
			out.Warnings = append(out.Warnings, fmt.Sprintf("The chase ran out of integration steps at t = %.6g; later samples are left empty.", chaser.End))
		}
	}
	var flows []*trajectory
	var velocity odeFunc
	if q.Curve.Format == "field" {
		var timed bool
		if flows, velocity, timed, err = q.Curve.Field.flows(q.Curve.A, lo, hi); err != nil {
			return out, within("curve.field", err)
		}
		out.Field = newFieldResult(flows, q.Samples, timed)
		if w := exhaustedWarning(flows); w != "" {
			out.Warnings = append(out.Warnings, w)
		}
	}
	if q.tracking {
		out.track = &ConstructionTrack{Samples: q.Samples}
		if epicycles != nil {
			width := len(q.Curve.Terms) + 1
			if q.Curve.Format == "lissajous" {
				width = 3
			}
			out.track.Harmonic = newPositionTrack(q.Samples, width, false)
		}
		if roll != nil {
			out.track.Roulette = newPositionTrack(q.Samples, 3, true)
		}
		if mv != nil {
			out.track.Moving = newPositionTrack(q.Samples, 3, true)
		} else if q.Kind == "rolling" {
			out.track.Rolling = newPositionTrack(q.Samples, 3, true)
		}
	}
	step := (hi - lo) / float64(q.Samples-1)
	out.Base = make([]*Vec, q.Samples)
	// A stack or a circle family's two branches replace the single derived
	// curve with several paths.
	paths := stacked || circles != nil
	if paths {
		out.Derived, out.Virtual = []*Vec{}, []bool{}
	}
	if stacked {
		out.Family = q.Stack.paths(q.Samples)
	} else if circles != nil {
		out.Family = circles.paths(q.Samples)
	} else {
		out.Derived = make([]*Vec, q.Samples)
		out.Virtual = make([]bool, q.Samples)
	}
	radius := 0.0
	if q.Kind == "offset" && q.Circles {
		radius = math.Abs(q.Distance)
		if stacked {
			radius = math.Max(math.Abs(q.Stack.From), math.Abs(q.Stack.To))
		}
	}
	incident, direction := q.incident(g), q.direction(g)
	caustics := q.causticAt(f, g)
	// A tangent that reverses within the step before t marks a cusp or
	// corner between samples. Constructions oriented by the tangent jump
	// there to its other side: offsets, the involute's unwinding direction,
	// and a circle envelope's left and right.
	reverses := func(t float64, dp Vec) bool {
		a, _ := derivatives(g, t-step, lo, hi)
		b, _ := derivatives(g, t-step/2, lo, hi)
		return a.Dot(b) <= 0 || b.Dot(dp) <= 0
	}
	oriented := q.Kind == "offset" || q.Kind == "involute" || circles != nil
	jumps := 0
	// Both the involute and the rolling circle measure arc length from the
	// domain start; neither continues across a break in it.
	arc := 0.0
	arcOK := true
	arcLength := q.Kind == "involute" || q.Kind == "rolling"
	if q.Kind == "involute" {
		out.contacts = make([]contact, q.Samples)
		out.arcs = make([]float64, q.Samples)
		for j := range out.arcs {
			out.arcs[j] = math.NaN()
		}
	}
	var rolls *travel
	if q.Kind == "rolling" {
		rolls = newTravel(g, lo, hi)
		out.rolled = &rollingRun{mv: mv, at: make([]*travel, q.Samples)}
	}
	// Why a rolling curve stopped, other than the base's own arc length.
	movingStop := placedOK
	tirCount := 0
	coincident := 0
	stationary, nested, unsized := 0, 0, 0
	// The last sample with an image, where the inverted curve was at src.
	onCenter, last, lastT, lastSrc := 0, -2, 0.0, Vec{}
	nextLine := 0
	for j := 0; j < q.Samples; j++ {
		t := lo + float64(j)*step
		p := f(t)
		dp, ddp := derivatives(f, t, lo, hi)
		out.Base[j] = point(p)
		if out.Second != nil {
			out.Second[j] = point(family.end(t))
		}
		line := nextLine < q.Lines && j == int(math.Round(float64(nextLine)*float64(q.Samples-1)/float64(q.Lines-1)))
		if chaser != nil {
			out.Pursuit.sample(chaser, j, t, line)
		}
		if flows != nil {
			out.Field.sample(flows, velocity, j, t, line)
		}
		if line {
			nextLine++
		}
		// A track takes each position where a line would, from the same
		// call.
		if line || out.track != nil {
			// The rolling circle is shown wherever the trace itself is finite,
			// even where the construction is undefined, such as at a cusp.
			if roll != nil && p.Valid() {
				s := roll.state(t)
				s.SampleIndex = j
				if line {
					out.Roulette.Positions = append(out.Roulette.Positions, s)
				}
				if out.track != nil {
					out.track.Roulette.put(j, s.Radius, s.Center, s.Contact, s.Point)
				}
			}
			if epicycles != nil && p.Valid() {
				s := epicycles(t)
				s.SampleIndex = j
				if line {
					out.Harmonic.Positions = append(out.Harmonic.Positions, s)
				}
				if out.track != nil {
					out.track.Harmonic.chain(j, s)
				}
			}
		}
		stableSample, resolution := baseStencil(lo, hi).checked(f, t, dp, ddp, derivativeOrder(q))
		if !p.Valid() || !stableSample {
			out.Base[j] = nil
			out.Invalid++
			if arcLength {
				arcOK = false
			}
			continue
		}
		if out.Input != nil {
			// From here on the construction acts on the derived input, and
			// only the construction has a gap where the input does.
			p = g(t)
			out.Input[j] = point(p)
			dp, ddp = derivatives(g, t, lo, hi)
			stableSample, resolution = inputStencil(lo, hi).checked(g, t, dp, ddp, constructionOrder(q.Kind))
			if !p.Valid() || !stableSample {
				out.Invalid++
				if arcLength {
					arcOK = false
				}
				continue
			}
		}
		if j == 0 && rolls != nil {
			rolls.note(t, p, dp, ddp)
		}
		if j > 0 && arcLength && arcOK {
			if rolls != nil {
				arcOK = rolls.step(t, step, p, dp, ddp)
			} else {
				a, _ := derivatives(g, t-step, lo, hi)
				b, _ := derivatives(g, t-step/2, lo, hi)
				inc := step / 6 * (a.Norm() + 4*b.Norm() + dp.Norm())
				if !finite(inc) {
					arcOK = false
				} else {
					arc += inc
				}
			}
		}
		if oriented && j > 0 && reverses(t, dp) {
			jumps++
			out.Invalid++
			continue
		}
		var target *Vec
		var rolled *Rolling
		var placed *Placement
		var member familyLine
		var circle ring
		origin := p
		var dir Vec
		virtual, tir := false, false
		var meets Contact
		switch q.Kind {
		case "pedal", "contrapedal", "orthotomic":
			target = polePoint(q.Kind, p, dp, ddp, q.Pole)
		case "offset":
			if !stacked {
				target = offsetPoint(p, dp, ddp, q.Distance)
				break
			}
			for k := range out.Family {
				out.Family[k].Points[j] = offsetPoint(p, dp, ddp, out.Family[k].Distance)
			}
			// The segment crosses every member and reaches back to the curve.
			lo, hi := q.Stack.span()
			if start := offsetPoint(p, dp, ddp, lo); start != nil {
				origin, target = *start, offsetPoint(p, dp, ddp, hi)
			}
		case "rolling":
			if !arcOK {
				break
			}
			var why stop
			if target, rolled, placed, why = q.roll(mv, p, dp, ddp, rolls); why != placedOK {
				arcOK, movingStop = false, why
				break
			}
			if rolled != nil {
				rolled.SampleIndex = j
			}
			if placed != nil {
				placed.SampleIndex = j
			}
			if target != nil {
				progress := *rolls
				out.rolled.at[j] = &progress
			}
		case "envelope":
			if circles != nil {
				circle = circles.at(t, p, dp, ddp)
				out.Family[0].Points[j], out.Family[1].Points[j] = circle.left, circle.right
				target = circle.left
				switch {
				case !circle.ok:
					unsized++
				case circle.stationary:
					stationary++
				case circle.nested:
					nested++
				}
				break
			}
			member = family.at(t, p, dp)
			target, virtual = member.target, member.virtual
			if member.coincident {
				coincident++
			}
		case "inversion":
			if target = Invert(p, inv.Center, inv.Radius); target == nil {
				onCenter++
				break
			}
			if last == j-1 && inv.open(lastT, t, lastSrc, p) {
				out.Inversion.Breaks = append(out.Inversion.Breaks, j)
			}
			last, lastT, lastSrc = j, t, p
		case "evolute":
			target = evolute(p, dp, ddp, resolution)
		case "involute":
			if arcOK {
				if target = q.unwound(g, t, arc, t, p, dp, ddp); target != nil {
					out.arcs[j] = arc
					out.contacts[j] = contact{p, dp, ddp}
				}
			}
		default:
			dir = direction(t)
			if !dir.Valid() && opticalTangent(p, dp, ddp) && incident(t).Valid() {
				tir = q.Kind == "diacaustic"
				if tir {
					meets = ContactReflected
					tirCount++
					dir = Reflect(incident(t), dp.Perp().Unit())
				}
			}
			if !tir && dir.Valid() {
				target, virtual, meets = caustics.point(t, p, dp)
			}
		}
		if !paths {
			out.Derived[j] = target
			out.Virtual[j] = virtual
		}
		if target == nil {
			out.Invalid++
		}
		// A rolling body is drawn at a line where the final branch below
		// draws it: its body was placed and its trace is finite.
		if out.track != nil && p.Valid() && dp.Valid() && target != nil {
			if rolled != nil {
				out.track.Rolling.put(j, rolled.Radius, rolled.Center, rolled.Contact, rolled.Point)
			}
			if placed != nil {
				out.track.Moving.put(j, placed.Angle, placed.Origin, placed.Contact, placed.Point)
			}
		}
		if line && (inv != nil || q.Kind == "involute") {
			// A correspondence or unwinding string needs only the target
			// that already passed its construction's regularity check.
			if target != nil {
				out.Rays = append(out.Rays, Ray{SampleIndex: j, Origin: origin, Target: target})
			}
		} else if line && circle.ok {
			// Every circle is drawn, touching its envelope or not, with its
			// radii to the touching points.
			out.Circles = append(out.Circles, Circle{SampleIndex: j, Center: p, Radius: circle.radius})
			for _, e := range []*Vec{circle.left, circle.right} {
				if e != nil {
					out.Rays = append(out.Rays, Ray{SampleIndex: j, Origin: p, Target: e})
				}
			}
		} else if line && member.ok {
			// Every defined line is drawn, touching its envelope or not.
			out.Rays = append(out.Rays, Ray{SampleIndex: j, Origin: p, Direction: member.direction, Target: target, Virtual: virtual, End: member.end})
		} else if line {
			// A finite evolute, offset, pole projection or rolling body has
			// already passed a relative tangent guard; its normal survives a
			// change of length units. An optical direction has already passed
			// its own tangent guard.
			hasTangent := dp.Norm() > 1e-9 || (q.Kind == "evolute" || q.Kind == "offset" || q.Kind == "rolling" || usesPole(q.Kind)) && target != nil || optical && dir.Valid()
			if p.Valid() && dp.Valid() && hasTangent {
				if optical && dir.Valid() {
					out.Rays = append(out.Rays, Ray{SampleIndex: j, Origin: p, Direction: dir, Incident: incident(t), Target: target, Virtual: virtual, TIR: tir, Contact: meets})
				} else if !optical && target != nil {
					out.Rays = append(out.Rays, Ray{SampleIndex: j, Origin: origin, Target: target})
					if rolled != nil {
						out.Rolling = append(out.Rolling, *rolled)
					}
					if placed != nil {
						out.Moving.Positions = append(out.Moving.Positions, *placed)
					}
					if radius > 0 {
						out.Circles = append(out.Circles, Circle{SampleIndex: j, Center: p, Radius: radius})
					}
				}
			}
		}
	}
	if q.Adaptive && refines(q.Curve.Format) {
		q.adapt(&out, f, g)
		if q.AdaptiveFrame {
			q.reach(&out, f, g)
		}
		out.evaluations = *evaluations
	}
	if q.Diagnostics || q.Probe != nil {
		out.diagnostic = q.localDiagnostics(out.Base)
	}
	if q.Diagnostics {
		out.Diagnostics = out.diagnose(f, lo, hi)
	}
	if q.Probe != nil {
		out.Probe = q.probe(f, g, &out)
	}
	if out.Invalid > 0 {
		out.Warnings = append(out.Warnings, fmt.Sprintf("%d samples have no finite construction (singularity, parallel rays, or invalid domain).", out.Invalid))
	}
	if jumps > 0 {
		out.Warnings = append(out.Warnings, fmt.Sprintf("In %d places the tangent reverses between samples, at a cusp or corner, and the construction jumps to its other side: it is left open there, not joined across.", jumps))
	}
	if coincident > 0 {
		out.Warnings = append(out.Warnings, fmt.Sprintf("At %d samples the chord's endpoints coincide, so it has no direction; they are left as gaps.", coincident))
	}
	if out.Field != nil {
		out.Field.directions(velocity)
	}
	if unsized > 0 {
		out.Warnings = append(out.Warnings, fmt.Sprintf("At %d samples the radius is not positive (or undefined), so there is no circle; they are left as gaps.", unsized))
	}
	if stationary > 0 {
		out.Warnings = append(out.Warnings, fmt.Sprintf("At %d samples the center is stationary, so neighboring circles are concentric or the same; they have no envelope point.", stationary))
	}
	if nested > 0 {
		out.Warnings = append(out.Warnings, fmt.Sprintf("At %d samples the radius changes faster than the center moves (|R′| > |c′|): each circle nests inside its neighbors, with no real envelope point.", nested))
	}
	if onCenter > 0 {
		out.Warnings = append(out.Warnings, fmt.Sprintf("At %d samples the inverted curve lies exactly on the center of inversion, whose image is at infinity; they are left as gaps.", onCenter))
	}
	if n := len(breaksOf(out)); n > 0 {
		places := "places"
		if n == 1 {
			places = "place"
		}
		out.Warnings = append(out.Warnings, fmt.Sprintf("In %d %s the inverted curve passes through or close to the center between samples, where its image runs off toward infinity, or is undefined between them: the image is left open there, not joined across. More samples resolve a close pass.", n, places))
	}
	if tirCount > 0 {
		out.Warnings = append(out.Warnings, fmt.Sprintf("Total internal reflection at %d samples; reflected rays are shown in amber.", tirCount))
	}
	roller, rolling := "the circle", "the rolling circle"
	if mv != nil {
		roller, rolling = "the rolling curve", "the rolling curve"
	}
	if rolls != nil && rolls.cusps > 0 {
		cusps := "cusps"
		if rolls.cusps == 1 {
			cusps = "cusp"
		}
		out.Warnings = append(out.Warnings, fmt.Sprintf("Along this curve %s rolls back out of %d %s: the direction of travel reverses there, and it stays on its side of the curve, turning the other way.", roller, rolls.cusps, cusps))
	}
	switch {
	case movingStop == exhausted:
		out.Warnings = append(out.Warnings, "The contact reached the end of the rolling curve's domain; it stopped there. Extend its domain, or close the curve so it wraps around.")
	case movingStop == irregular:
		out.Warnings = append(out.Warnings, "The contact reached a cusp, corner, or invalid point on the rolling curve; it stopped there. Choose a regular stretch of the rolling curve.")
	case !arcOK && q.Kind == "rolling":
		out.Warnings = append(out.Warnings, "Arc length crossed an invalid interval; "+rolling+" stopped. Choose a continuous domain.")
	case !arcOK:
		out.Warnings = append(out.Warnings, "Arc length crossed an invalid interval; involute stopped. Choose a continuous domain.")
	}
	return out, nil
}

func breaksOf(r Result) []int {
	if r.Inversion == nil {
		return nil
	}
	return r.Inversion.Breaks
}

// derivativeOrder is the number of stable derivatives of the base a request
// needs, so an ill-conditioned higher derivative must not turn its samples
// into gaps: its input's, or for the base itself, its construction's.
func derivativeOrder(q Request) int {
	if composed(q.Input) {
		return inputOrder(q.Input)
	}
	return constructionOrder(q.Kind)
}

// derivedOrder is the number of the base's stencil derivatives a request's
// derived curve reads: its input's and its construction's, or only its
// input's for an inversion, which maps points.
func derivedOrder(q Request) int {
	if q.Kind == "inversion" {
		return inputOrder(q.Input)
	}
	return inputOrder(q.Input) + constructionOrder(q.Kind)
}

// constructionOrder is the number of stable derivatives a construction needs
// of the curve it acts on.
func constructionOrder(kind string) int {
	switch {
	case kind == "inversion":
		return 0
	case usesPole(kind) || kind == "offset" || kind == "rolling" || kind == "envelope" || kind == "involute":
		return 1
	}
	return 2
}
