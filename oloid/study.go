package oloid

import (
	"fmt"
	"math"
)

// Version is the oloid source's version. A study link and a print record
// it with the radius: version 1 is the body, local frame, ruling
// parameter φ and floor placement this package documents. A change to
// any of them that moves a point of the surface, a contact line or a pose
// takes a new version.
const Version = 1

// Source is the frozen oloid a study rolls and a print makes: the body of
// circles of radius Radius in its local frame (the package's coordinates,
// scaled by Radius), independent of any camera and of the pose shown. Its
// reference surface is the ruled surface X(φ, λ) = (1 − λ)P1(φ) + λP2(φ),
// φ ∈ [0, 4], λ ∈ [0, 1] (RulingAt).
type Source struct {
	Version int     `json:"version"`
	Radius  float64 `json:"radius"`
}

// FieldError is a refusal that names one request field by its JSON path,
// such as "source.radius", for the page to show under that field.
type FieldError struct{ Field, Message string }

func (e *FieldError) Error() string { return e.Message }

// Limits (docs/mathematics.md, The oloid's limits and their reasons).
const (
	// MinRadius and MaxRadius keep the body's volume, 3.05·r³, a finite
	// normal double, and so every readout: past 10¹⁰⁰ it overflows, and
	// below 10⁻¹⁰⁰ it underflows to a denormal and then to zero.
	MinRadius = 1e-100
	MaxRadius = 1e100
	// MaxCycles and MaxSamples are past anything useful; nothing failed
	// within them. Each cycle repeats the last, moved on: at 100 the roll
	// is 484 r long, and fitted to a 1,000-pixel page a radius spans about
	// two pixels. At 4,000 contact lines a sheet, consecutive lines lie
	// 5·10⁻⁴ r apart along each edge of the strip. Their largest roll,
	// 1,600,001 frames, took 215 s and a 1.2 GiB page in desktop
	// Chromium, and a seek then took 9 ms; with the bounds lifted, 4,000,001
	// frames still drew, in a 3.1 GiB page (docs/mathematics.md).
	MaxCycles  = 100
	MaxSamples = 4000
	// MaxListed bounds the instants one frames request asks for, a
	// defense against an unbounded request: the page asks for one at a
	// time while playing and 240 at a time for a movie.
	MaxListed = 72_000
)

// Validate refuses a source this package cannot make, naming its field
// under prefix.
func (s Source) Validate(prefix string) error {
	switch {
	case s.Version != Version:
		return &FieldError{prefix + "version", fmt.Sprintf("This oloid is version %d; this engine makes version %d.", s.Version, Version)}
	case math.IsNaN(s.Radius) || math.IsInf(s.Radius, 0) || s.Radius < MinRadius || s.Radius > MaxRadius:
		return &FieldError{prefix + "radius", "Radius must be from 1e-100 to 1e100."}
	}
	return nil
}

// RollRequest asks for a roll of Cycles cycles of Source, sampled at
// Samples contact lines a sheet, four sheets a cycle.
type RollRequest struct {
	Source  Source `json:"source"`
	Cycles  int    `json:"cycles"`
	Samples int    `json:"samples"`
}

// Validate refuses a request by its field.
func (q RollRequest) Validate() error {
	if err := q.Source.Validate("source."); err != nil {
		return err
	}
	switch {
	case q.Cycles < 1 || q.Cycles > MaxCycles:
		return &FieldError{"cycles", fmt.Sprintf("Cycles must be a whole number from 1 to %d.", MaxCycles)}
	case q.Samples < 1 || q.Samples > MaxSamples:
		return &FieldError{"samples", fmt.Sprintf("Contact lines a quarter must be a whole number from 1 to %d.", MaxSamples)}
	}
	return nil
}

// FramesRequest asks for the roll of Source at each listed φ.
type FramesRequest struct {
	Source Source    `json:"source"`
	Phi    []float64 `json:"phi"`
}

// Validate refuses a request by its field.
func (q FramesRequest) Validate() error {
	if err := q.Source.Validate("source."); err != nil {
		return err
	}
	if len(q.Phi) > MaxListed {
		return &FieldError{"phi", fmt.Sprintf("At most %d instants a request.", MaxListed)}
	}
	for i, f := range q.Phi {
		if math.IsNaN(f) || f < 0 || f > 4*MaxCycles {
			return &FieldError{fmt.Sprintf("phi.%d", i), fmt.Sprintf("φ must be from 0 to %d.", 4*MaxCycles)}
		}
	}
	return nil
}

// Sampled is the roll at a list of instants, scaled to the source's
// radius, as flat arrays for the bridge: per instant, the pose (R
// row-major, then T: 12), the contact segment's ends on the floor (E1 on
// C1, then E2 on C2: 6), the envelope's fraction (1, ±Inf where the line
// does not turn), the support residual (1) and the slip at the two steps
// (2). Lengths are in the source's units; slip is per unit φ.
type Sampled struct {
	Phi      []float64
	Poses    []float64
	Ends     []float64
	Envelope []float64
	Support  []float64
	Slip     []float64
}

// Sample evaluates the roll at each φ for a source of radius r, writing
// each frame (FrameAt) into the arrays, scaled.
func (r *Roll) Sample(radius float64, phis []float64) Sampled {
	n := len(phis)
	s := Sampled{
		Phi:      append([]float64(nil), phis...),
		Poses:    make([]float64, 0, 12*n),
		Ends:     make([]float64, 0, 6*n),
		Envelope: make([]float64, 0, n),
		Support:  make([]float64, 0, n),
		Slip:     make([]float64, 0, 2*n),
	}
	for _, phi := range phis {
		f := r.FrameAt(phi)
		s.Poses = append(s.Poses, f.Pose.R[:]...)
		t := scale(f.Pose.T, radius)
		s.Poses = append(s.Poses, t[:]...)
		e1, e2 := scale(f.E1, radius), scale(f.E2, radius)
		s.Ends = append(s.Ends, e1[:]...)
		s.Ends = append(s.Ends, e2[:]...)
		s.Envelope = append(s.Envelope, f.Envelope)
		s.Support = append(s.Support, radius*f.Support)
		s.Slip = append(s.Slip, radius*f.Slip[0], radius*f.Slip[1])
	}
	return s
}

// Grid is the roll's sample φ: cycles · 4 · samples + 1 instants from 0
// to 4·cycles, every whole φ among them, so each seam is a sample. Each
// is k / samples exactly when that is exact.
func Grid(cycles, samples int) []float64 {
	n := 4 * cycles * samples
	out := make([]float64, n+1)
	for i := range out {
		out[i] = float64(i) / float64(samples)
	}
	return out
}

// Rulings is the reference surface sampled at the grid of one cycle,
// samples a sheet, for a source of radius r: per ruling P1, P2 and the
// supporting plane's outward normal, 9 numbers, in the local frame.
func Rulings(radius float64, samples int) []float64 {
	out := make([]float64, 0, 9*(4*samples+1))
	for _, phi := range Grid(1, samples) {
		rl := RulingAt(phi)
		p1, p2 := scale(rl.P1, radius), scale(rl.P2, radius)
		out = append(out, p1[:]...)
		out = append(out, p2[:]...)
		out = append(out, rl.Normal[:]...)
	}
	return out
}

// Circles samples the two circles of a source of radius r whole, chords
// a circle, closed (the first point repeated last): C1, then C2.
func Circles(radius float64, chords int) []float64 {
	out := make([]float64, 0, 6*(chords+1))
	for _, c := range [2]struct{ center, u, v Vec }{
		{Center1, Vec{1, 0, 0}, Vec{0, 1, 0}},
		{Center2, Vec{1, 0, 0}, Vec{0, 0, 1}},
	} {
		for k := 0; k <= chords; k++ {
			a := 2 * math.Pi * float64(k%chords) / float64(chords)
			p := scale(add(c.center, add(scale(c.u, math.Cos(a)), scale(c.v, math.Sin(a)))), radius)
			out = append(out, p[:]...)
		}
	}
	return out
}
