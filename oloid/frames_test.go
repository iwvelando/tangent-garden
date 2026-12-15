package oloid

import (
	"math"
	"testing"
)

func TestFramesCarryThePoseAndItsChecks(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	fs := roll.Frames(96, 2)
	if len(fs) != 2*96+1 {
		t.Fatalf("%d frames", len(fs))
	}
	for i, f := range fs {
		if want := 4 * 2 * float64(i) / float64(len(fs)-1); math.Abs(f.Phi-want) > 1e-15 {
			t.Fatalf("frame %d at φ %v, want %v", i, f.Phi, want)
		}
		p := roll.PoseAt(f.Phi)
		if p != f.Pose {
			t.Fatalf("frame %d: pose differs from PoseAt", i)
		}
		rl := RulingAt(f.Phi)
		if norm(sub(f.E1, p.Apply(rl.P1))) > 0 || norm(sub(f.E2, p.Apply(rl.P2))) > 0 {
			t.Fatalf("frame %d: contact ends differ", i)
		}
		if f.Support > 1e-12 {
			t.Fatalf("frame %d: support residual %v", i, f.Support)
		}
		// Slip at the coarser step is second order; the finer is a hundred
		// times smaller, until rounding.
		if f.Slip[0] > 1e-5 || (f.Slip[0] > 1e-9 && f.Slip[1] > f.Slip[0]/30) {
			t.Fatalf("frame %d: slip %v", i, f.Slip)
		}
	}
	// The worst frames over the cycle are reported.
	w := Worst(fs)
	if w.Support > 1e-12 || w.Slip[0] == 0 {
		t.Fatalf("worst %+v", w)
	}
}

func TestSupportResidualSeesALiftedOrTippedPose(t *testing.T) {
	roll := NewRoll(DefaultPanels)
	p := roll.PoseAt(0.7)
	up := p
	up.T[2] += 0.01
	if r := SupportResidual(up); math.Abs(r-0.01) > 1e-12 {
		t.Fatalf("lifted 0.01, residual %v", r)
	}
	// Tipped a little about the travel: one circle leaves the floor or
	// sinks below it.
	c, s := math.Cos(0.01), math.Sin(0.01)
	tip := Pose{R: [9]float64{1, 0, 0, 0, c, -s, 0, s, c}}
	var q Pose
	for i := range 3 {
		for j := range 3 {
			for k := range 3 {
				q.R[3*i+j] += tip.R[3*i+k] * p.R[3*k+j]
			}
		}
	}
	q.T = tip.Turn(p.T)
	if r := SupportResidual(q); r < 1e-4 {
		t.Fatalf("tipped 0.01 rad, residual only %v", r)
	}
}
