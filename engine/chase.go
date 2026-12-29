package engine

import (
	"math"
)

// looseChase is the tolerance of a chase's second solution, a hundred times the
// first's, which says how far the first can be trusted.
const looseChase = 100 * chaseTolerance

// ChaseRun is a planar pursuit solved once, for a caller that reads every
// pursuer at one moment, between samples too. The chase is known from Start to
// End: the end of the curve's domain, the Capture, or, when Exhausted, where the
// step budget ran out.
type ChaseRun struct {
	Speeds     []float64
	Start, End float64
	Capture    *Capture
	Exhausted  bool
	run, loose *chase
}

// RunChase solves a pursuit's curve over its domain, as Compute does, and again
// at a looser tolerance.
func RunChase(c Curve) (*ChaseRun, error) {
	if c.Format != "pursuit" {
		return nil, fieldErr("format", "only a cyclic pursuit can be followed as a chase")
	}
	if err := c.checkDomain(); err != nil {
		return nil, err
	}
	if err := c.Pursuit.validate(); err != nil {
		return nil, within("pursuit", err)
	}
	r := newChase(c.Pursuit, c.Min, c.Max, chaseTolerance)
	return &ChaseRun{Speeds: r.Speeds, Start: c.Min, End: r.End, Capture: r.Capture, Exhausted: r.Exhausted,
		run: r, loose: newChase(c.Pursuit, c.Min, c.Max, looseChase)}, nil
}

// At is every pursuer's position at t, nil outside the chase.
func (r *ChaseRun) At(t float64) []Vec {
	if !(t >= r.Start && t <= r.End) {
		return nil
	}
	ps, ok := r.run.at(t)
	if !ok {
		return nil
	}
	return ps
}

// Apart is the farthest any pursuer lies from its place in the looser solution
// at t, or at that one's end if it stopped sooner.
func (r *ChaseRun) Apart(t float64) float64 {
	a := r.At(t)
	b, ok := r.loose.at(math.Min(t, r.loose.End))
	if a == nil || !ok {
		return math.NaN()
	}
	d := 0.0
	for i := range a {
		d = math.Max(d, a[i].Sub(b[i]).Norm())
	}
	return d
}

// MeetsBy is the latest time by which every pursuer would have met, from where
// they are at t, when their speeds are one speed v above 0 and those that meet
// run on together. ok is false otherwise: unequal speeds promise nothing.
//
// The perimeter L of the polygon they form falls at v Σ(1 − cos φᵢ), φᵢ how far
// the closed polygon turns at each corner. Those turns add up to 2π or more, so
// the rate is at least v·cₙ, with cₙ the least sum of n such terms. 1 − cos φ is
// convex up to π/2 and concave past it, so the least has equal turns, or one
// corner that turns right back and the rest equal, π between them (two that turn
// right back, 4, are never less). It grows as n falls, so pursuers that run on
// together only hasten it, and L/(v·cₙ) bounds the time left. Two pursuers, and a
// regular polygon of seven or more, take exactly that long.
func (r *ChaseRun) MeetsBy(t float64) (by float64, ok bool) {
	ps := r.At(t)
	v := r.Speeds[0]
	if ps == nil || !(v > 0) {
		return 0, false
	}
	long := 0.0
	n := len(ps)
	for i, p := range ps {
		if r.Speeds[i] != v {
			return 0, false
		}
		long += ps[(i+1)%n].Sub(p).Norm()
	}
	turns := func(n int, whole float64) float64 { return float64(n) * (1 - math.Cos(whole/float64(n))) }
	least := math.Min(turns(n, 2*math.Pi), 2+turns(n-1, math.Pi))
	return t + long/(v*least), true
}
