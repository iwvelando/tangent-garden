package quaternion

import (
	"errors"
	"math"
	"sync"
)

// Extent is how far a slice passage must travel along the slice's normal
// n: every slice at an offset |h| ≥ Reach misses the shell. Clipped is
// set where the shell reaches past the largest window, and Reach is then
// the largest slice offset, whose slices may still meet it.
type Extent struct {
	Reach   float64 `json:"reach"`
	Clipped bool    `json:"clipped"`
}

// The reach's grids: a coarse pass finds the shell's box, and a finer one
// over that box finds its support.
const (
	coarseCells = 32
	reachCells  = 64
)

// Reach is the shell's extent along the normal of the 3-planes the angles
// give, max |⟨q, n⟩| over the shell ν = level.
//
// Conjugation by a unit quaternion r that commutes with c is an
// automorphism, f_c(rqr⁻¹) = r f_c(q) r⁻¹, and preserves norms, so ν is
// unchanged by turning Im q about the axis u of Im c (any axis, for a real
// c). In coordinates q = q₀ + a u + b v + b′w, with v, w completing u to an
// orthonormal basis of Im H, ν depends on q₀, a and √(b² + b′²) alone: the
// 4D shell is the 3D shell S in span{1, u, v}, turned about that plane.
// Over the turn, ⟨q, n⟩ = q₀n₀ + a n_u + b n_v + b′n_w is largest at
// q₀n₀ + a n_u + |b| |n⊥|, with n⊥ the part of Im n across u, and S is
// symmetric in b, so the support of the 4D shell along ±n is S's along
// ±(n₀, n_u, |n⊥|).
//
// S is meshed as a slice is, with the cap ⌈level⌉ + 3, whose shell is the
// full cap's bit for bit: first on a coarse grid over the escape radius
// (doubling the window while the shell reaches out of it), then on a finer grid
// over the box the coarse shell occupies. The reach is the largest
// |⟨p, d⟩| over the fine shell's vertices, which lie on the equipotential,
// plus two cells of the fine grid for the shell between them. The two
// passes spend at most budget attempts.
func Reach(c Quat, angles [6]float64, level float64, budget int) (Extent, error) {
	plane, err := NewPlane(angles, 0)
	if err != nil {
		return Extent{}, fieldErr("angles", "%v", err)
	}
	key := reachKey{c, plane.Normal, level, budget}
	reachMemo.Lock()
	if reachMemo.ok && reachMemo.key == key {
		e := reachMemo.value
		reachMemo.Unlock()
		return e, nil
	}
	reachMemo.Unlock()
	e, err := reach(c, plane.Normal, level, budget)
	if err == nil {
		reachMemo.Lock()
		reachMemo.key, reachMemo.value, reachMemo.ok = key, e, true
		reachMemo.Unlock()
	}
	return e, err
}

// The last reach found, which every frame of a passage asks for again: one
// value, replaced by the next study's.
type reachKey struct {
	c      Quat
	normal Quat
	level  float64
	budget int
}

var reachMemo struct {
	sync.Mutex
	key   reachKey
	value Extent
	ok    bool
}

var errReachBudget = errors.New("the passage reach needs more attempts than the budget allows")

func reach(c Quat, n Quat, level float64, budget int) (Extent, error) {
	u := Quat{0, c[1], c[2], c[3]}
	if l := magnitude(u); l > 0 {
		for k := 1; k < 4; k++ {
			u[k] /= l
		}
	} else {
		u = Quat{0, 1}
	}
	// v: the basis axis least along u, made perpendicular to it.
	axis := 1
	for k := 2; k < 4; k++ {
		if math.Abs(u[k]) < math.Abs(u[axis]) {
			axis = k
		}
	}
	var v Quat
	v[axis] = 1
	dot := u[axis]
	for k := 1; k < 4; k++ {
		v[k] -= dot * u[k]
	}
	l := magnitude(v)
	for k := 1; k < 4; k++ {
		v[k] /= l
	}
	nu := n[1]*u[1] + n[2]*u[2] + n[3]*u[3]
	across := math.Sqrt(math.Max(0, n[1]*n[1]+n[2]*n[2]+n[3]*n[3]-nu*nu))
	d := [3]float64{n[0], nu, across}
	plane := Plane{Frame: [3]Quat{{1}, u, v}, Normal: Mul(u, v)}

	e := NewEvaluator(c, int(math.Ceil(level))+3)
	remaining := int64(budget)
	pass := func(window float64, cells int) (*Slice, error) {
		q := Request{C: c, Window: window, Cells: cells, Cap: e.Cap(), Level: level, Budget: int(remaining), Solve: 8}
		s := sampleSlice(q, plane, e)
		remaining -= s.Counts.Attempts + s.Counts.Solving
		if s.Stopped || remaining < 0 {
			return nil, errReachBudget
		}
		return s, nil
	}
	// The shell reaches out of a window that cuts it, or that lies wholly
	// inside it, with no vertex and a corner inside (g = N − F < 0).
	out := func(s *Slice) bool {
		return len(s.Shell.Cut) > 0 || (len(s.Shell.Positions) == 0 && s.Values[0] < 0)
	}
	window := e.Radius()
	var coarse *Slice
	for {
		s, err := pass(window, coarseCells)
		if err != nil {
			return Extent{}, err
		}
		coarse = s
		if !out(s) || window >= maxWindow {
			break
		}
		window = math.Min(2*window, maxWindow)
	}
	clipped := out(coarse)
	box := 0.0
	for _, x := range coarse.Shell.Positions {
		box = math.Max(box, math.Abs(x))
	}
	if box == 0 {
		// No shell between the coarse grid's points: the fine grid looks
		// over the whole window.
		box = window
	}
	fine, err := pass(math.Min(window, box+2*coarse.Spacing), reachCells)
	if err != nil {
		return Extent{}, err
	}
	p := fine.Shell.Positions
	support := 0.0
	for i := 0; i < len(p); i += 3 {
		support = math.Max(support, math.Abs(p[i]*d[0]+p[i+1]*d[1]+p[i+2]*d[2]))
	}
	if len(p) == 0 {
		// A shell finer than both grids: the passage spans the window
		// searched.
		support = math.Min(window, box+2*coarse.Spacing)
	}
	r := support + 2*fine.Spacing
	if clipped || r > maxSlice {
		return Extent{Reach: maxSlice, Clipped: true}, nil
	}
	return Extent{Reach: r}, nil
}
