package oloid

import "math"

// Frame is one instant of the roll, with the checks made on it.
type Frame struct {
	Phi  float64 `json:"phi"`
	Pose Pose    `json:"pose"`
	// E1 and E2 are the contact segment's ends on the floor: P1's on C1 and
	// P2's on C2.
	E1 Vec `json:"e1"`
	E2 Vec `json:"e2"`
	// Envelope is where this contact line meets the next, as a fraction
	// of the segment from E1 to E2 (Roll.Regression).
	Envelope float64 `json:"envelope"`
	// Support is the larger height of the two circles' lowest points,
	// found in closed form from the pose alone: zero when both circles,
	// and so the body, rest on the floor with nothing below it.
	Support float64 `json:"support"`
	// Slip is the larger speed (per unit φ) of the material at the
	// contact's two ends, by second-order differences of the pose on φ's
	// own sheet, at steps 10⁻³ and 10⁻⁴: rolling without slip, it falls
	// as the step's square until rounding.
	Slip [2]float64 `json:"slip"`
}

// SlipSteps are the difference steps of Frame.Slip.
var SlipSteps = [2]float64{1e-3, 1e-4}

// Frames samples the roll at perCycle frames a cycle through cycles
// cycles, from φ = 0 to 4·cycles inclusive.
func (r *Roll) Frames(perCycle, cycles int) []Frame {
	n := perCycle * cycles
	out := make([]Frame, n+1)
	for i := range out {
		phi := 4 * float64(cycles) * float64(i) / float64(n)
		out[i] = r.FrameAt(phi)
	}
	return out
}

// FrameAt is the frame at φ.
func (r *Roll) FrameAt(phi float64) Frame {
	p := r.PoseAt(phi)
	rl := RulingAt(phi)
	f := Frame{Phi: phi, Pose: p, E1: p.Apply(rl.P1), E2: p.Apply(rl.P2), Envelope: r.Regression(phi)}
	f.Support = SupportResidual(p)
	for k, h := range SlipSteps {
		f.Slip[k] = r.slip(phi, h)
	}
	return f
}

// SupportResidual is the larger height of a posed body's two circles'
// lowest points, in closed form: zero exactly when the body rests on the
// floor z = 0 with nothing below it.
func SupportResidual(p Pose) float64 {
	return math.Max(lowest(p, Center1, Normal1), lowest(p, Center2, Normal2))
}

// lowest is the absolute height of a posed unit circle's lowest point.
func lowest(p Pose, c, n Vec) float64 {
	pc, pn := p.Apply(c), p.Turn(n)
	return math.Abs(pc[2] - math.Sqrt(math.Max(0, 1-pn[2]*pn[2])))
}

// slip is the contact material's larger speed by a second-order
// difference that stays on φ's sheet: central inside a sheet, one-sided
// toward the sheet's interior within two steps of a seam.
func (r *Roll) slip(phi, h float64) float64 {
	rl := RulingAt(phi)
	k := math.Floor(phi)
	side := 0.0
	switch {
	case phi-k < 2*h:
		side = 1
	case k+1-phi < 2*h:
		side = -1
	}
	var a, b, c Pose
	if side == 0 {
		a, b = r.PoseAt(phi-h), r.PoseAt(phi+h)
	} else {
		a, b, c = r.PoseAt(phi), r.PoseAt(phi+side*h), r.PoseAt(phi+2*side*h)
	}
	speed := func(x Vec) float64 {
		if side == 0 {
			return norm(sub(b.Apply(x), a.Apply(x))) / (2 * h)
		}
		v := add(add(scale(a.Apply(x), -3), scale(b.Apply(x), 4)), scale(c.Apply(x), -1))
		return norm(v) / (2 * h)
	}
	return math.Max(speed(rl.P1), speed(rl.P2))
}

// Worst gathers the largest residuals over frames.
func Worst(fs []Frame) Frame {
	var w Frame
	for _, f := range fs {
		w.Support = math.Max(w.Support, f.Support)
		w.Slip[0] = math.Max(w.Slip[0], f.Slip[0])
		w.Slip[1] = math.Max(w.Slip[1], f.Slip[1])
	}
	return w
}
