package oloid

import "math"

// Pose is a rigid motion x ↦ R x + T, R row-major. The roll's poses are
// rotations; Symmetry is a rotoreflection.
type Pose struct {
	R [9]float64 `json:"r"`
	T Vec        `json:"t"`
}

// Apply moves a point.
func (p Pose) Apply(x Vec) Vec { return add(p.Turn(x), p.T) }

// Turn moves a direction.
func (p Pose) Turn(x Vec) Vec {
	return Vec{
		p.R[0]*x[0] + p.R[1]*x[1] + p.R[2]*x[2],
		p.R[3]*x[0] + p.R[4]*x[1] + p.R[5]*x[2],
		p.R[6]*x[0] + p.R[7]*x[1] + p.R[8]*x[2],
	}
}

// DefaultPanels is the quadrature panels per piece. Each piece is analytic
// in φ, so ten-point Gauss–Legendre on two panels already agrees with
// eight to 10⁻¹⁴ (TestOrientationClosesAndTheCycleTravels).
const DefaultPanels = 8

// gaussNodes is the number of Gauss–Legendre nodes on a panel.
const gaussNodes = 10

var glX, glW = legendre(gaussNodes)

// legendre returns the Gauss–Legendre nodes and weights on [−1, 1].
func legendre(n int) ([]float64, []float64) {
	x, w := make([]float64, n), make([]float64, n)
	for i := range n {
		z := math.Cos(math.Pi * (float64(i) + 0.75) / (float64(n) + 0.5))
		var dp float64
		for range 100 {
			p0, p1 := 1.0, 0.0
			for j := 1; j <= n; j++ {
				p0, p1 = ((2*float64(j)-1)*z*p0-(float64(j)-1)*p1)/float64(j), p0
			}
			dp = float64(n) * (z*p0 - p1) / (z*z - 1)
			dz := p0 / dp
			z -= dz
			if math.Abs(dz) < 1e-16 {
				break
			}
		}
		x[i], w[i] = z, 2/((1-z*z)*dp*dp)
	}
	return x, w
}

// Roll is the no-slip rolling of the unit oloid on the floor z = 0 through
// φ, every φ (not only one cycle): at φ the ruling at φ lies on the floor,
// the rest of the body above it, and the material at the contact does not
// move. Because the surface is developable, rolling it without slip lays
// it out isometrically: the floor's image of the ruling at φ is the
// development of the surface, found by integrating the ruling's turning
// within its plane (ψ' = −κ) and P1's velocity (a, b) in the plane's
// frame. The floor is placed so that the travel runs along +x, the
// centroid starts above the origin, and the x axis is the axis of the
// glide reflection that relates successive quarters.
type Roll struct {
	Panels int `json:"panels"`
	// Travel is the forward distance of one cycle, φ → φ + 4.
	Travel float64 `json:"travel"`
	// Closure is the turn about the vertical after one cycle, which the
	// development leaves as quadrature error; it is zero exactly.
	Closure float64 `json:"closure"`
	// Boundaries: the development at each panel's start, raw (ψ(0) = 0,
	// P1's image at the origin), j = 0 … 4·Panels.
	psi []float64
	at  [][2]float64
	// The floor's placement of the raw development: a turn and a shift.
	turn  float64
	shift [2]float64
}

// developed advances the development from u0 to u1 within piece k.
func developed(k int, u0, u1, psi0 float64, at0 [2]float64) (float64, [2]float64) {
	h := (u1 - u0) / 2
	if h == 0 {
		return psi0, at0
	}
	// ψ at a node: its own ten-point integral from u0.
	psiAt := func(x float64) float64 {
		hh := (x - u0) / 2
		s := 0.0
		for i := range gaussNodes {
			s -= glW[i] * rulingIn(k, u0+hh*(1+glX[i])).Kappa
		}
		return psi0 + hh*s
	}
	psi1 := psiAt(u1)
	x, y := 0.0, 0.0
	for i := range gaussNodes {
		u := u0 + h*(1+glX[i])
		r := rulingIn(k, u)
		p := psiAt(u)
		c, s := math.Cos(p), math.Sin(p)
		// Floor frame: ũ = (cos ψ, sin ψ), w̃ = (sin ψ, −cos ψ).
		x += glW[i] * (r.A*c + r.B*s)
		y += glW[i] * (r.A*s - r.B*c)
	}
	return psi1, [2]float64{at0[0] + h*x, at0[1] + h*y}
}

// NewRoll develops the surface with the given panels per piece (at least
// one).
func NewRoll(panels int) *Roll {
	panels = max(1, panels)
	r := &Roll{Panels: panels}
	n := 4 * panels
	r.psi = make([]float64, n+1)
	r.at = make([][2]float64, n+1)
	for j := range n {
		k, i := j/panels, j%panels
		u0, u1 := float64(i)/float64(panels), float64(i+1)/float64(panels)
		r.psi[j+1], r.at[j+1] = developed(k, u0, u1, r.psi[j], r.at[j])
	}
	r.Closure = r.psi[n] - r.psi[0]
	// Place the floor: the cycle's translation along +x.
	d := [2]float64{r.at[n][0] - r.at[0][0], r.at[n][1] - r.at[0][1]}
	r.Travel = math.Hypot(d[0], d[1])
	r.turn = -math.Atan2(d[1], d[0])
	// The centroid's raw floor position at φ = 0 and φ = 1, turned: the
	// glide axis runs midway between them, and φ = 0 stands at x = 0.
	c0, c1 := r.raw(0).T, r.raw(1).T
	p0, p1 := r.turned(c0), r.turned(c1)
	r.shift = [2]float64{-p0[0], -(p0[1] + p1[1]) / 2}
	return r
}

func (r *Roll) turned(x Vec) [2]float64 {
	c, s := math.Cos(r.turn), math.Sin(r.turn)
	return [2]float64{c*x[0] - s*x[1], s*x[0] + c*x[1]}
}

// state is the raw development at φ ∈ [0, 4] and its ruling.
func (r *Roll) state(f float64) (float64, [2]float64, Ruling) {
	k := min(3, max(0, int(f)))
	u := f - float64(k)
	j := min(r.Panels-1, int(u*float64(r.Panels)))
	u0 := float64(j) / float64(r.Panels)
	b := k*r.Panels + j
	psi, at := developed(k, u0, u, r.psi[b], r.at[b])
	return psi, at, rulingIn(k, u)
}

// raw is the pose in the raw development, for φ ∈ [0, 4].
func (r *Roll) raw(f float64) Pose {
	psi, at, rl := r.state(f)
	return frame(psi, at, rl)
}

// frame is the pose that carries the ruling's frame (Dir, W, Normal) to
// the floor's (ũ, w̃, −z) with P1 at the developed point.
func frame(psi float64, at [2]float64, rl Ruling) Pose {
	c, s := math.Cos(psi), math.Sin(psi)
	fu, fw, fn := Vec{c, s, 0}, Vec{s, -c, 0}, Vec{0, 0, -1}
	var p Pose
	for i := range 3 {
		for j := range 3 {
			p.R[3*i+j] = fu[i]*rl.Dir[j] + fw[i]*rl.W[j] + fn[i]*rl.Normal[j]
		}
	}
	p.T = sub(Vec{at[0], at[1], 0}, p.Turn(rl.P1))
	return p
}

// PoseAt is the body's pose at any φ: the cycle's pose at φ mod 4, moved
// on by Travel for each whole cycle.
func (r *Roll) PoseAt(phi float64) Pose {
	cycles := math.Floor(phi / 4)
	f := phi - 4*cycles
	if f >= 4 {
		f, cycles = 0, cycles+1
	}
	p := r.raw(f)
	c, s := math.Cos(r.turn), math.Sin(r.turn)
	turn := Pose{R: [9]float64{c, -s, 0, s, c, 0, 0, 0, 1}}
	var out Pose
	for i := range 3 {
		for j := range 3 {
			out.R[3*i+j] = turn.R[3*i]*p.R[j] + turn.R[3*i+1]*p.R[3+j] + turn.R[3*i+2]*p.R[6+j]
		}
	}
	t := turn.Turn(p.T)
	out.T = Vec{t[0] + r.shift[0] + cycles*r.Travel, t[1] + r.shift[1], t[2]}
	return out
}

// Regression is where the floor's contact line at φ meets the next one,
// as a fraction of the segment from P1's end (0) to P2's (1): the
// developed edge of regression, which the contact lines envelop. It is
// ±Inf where the line does not turn.
func (r *Roll) Regression(phi float64) float64 {
	rl := RulingAt(phi)
	if rl.Kappa == 0 {
		return math.Copysign(math.Inf(1), -rl.B)
	}
	return -rl.B / rl.Kappa / RulingLength
}

// StripMeasure is what the contact segments sweep on the floor in one
// cycle.
type StripMeasure struct {
	// Area of the strip, from the development's own rates: per unit φ,
	// ∫₀^√3 |b + λκ| dλ.
	Area float64 `json:"area"`
	// Sheets is each sheet's part of it, π each: the sheets are congruent.
	Sheets [4]float64 `json:"sheets"`
}

// Strip measures the swept strip by quadrature on the roll's panels.
func (r *Roll) Strip() StripMeasure {
	var m StripMeasure
	l := RulingLength
	for k := range 4 {
		for j := range r.Panels {
			u0 := float64(j) / float64(r.Panels)
			h := 0.5 / float64(r.Panels)
			for i := range gaussNodes {
				rl := rulingIn(k, u0+h*(1+glX[i]))
				a := h * glW[i] * math.Abs(rl.B*l+rl.Kappa*l*l/2)
				m.Area += a
				m.Sheets[k] += a
			}
		}
	}
	return m
}

// BodyMeasures are the analytic ruled surface's area and enclosed volume.
type BodyMeasures struct {
	Area   float64 `json:"area"`
	Volume float64 `json:"volume"`
}

// Measures integrates the ruled surface itself, in space: the area
// element across a ruling is |((1 − λ)P1' + λP2') × (P2 − P1)| and the
// volume is a third of ∫ h dA, h the supporting plane's distance from the
// centroid, constant along each ruling.
func Measures(panels int) BodyMeasures {
	panels = max(1, panels)
	var m BodyMeasures
	for k := range 4 {
		for j := range panels {
			u0 := float64(j) / float64(panels)
			h := 0.5 / float64(panels)
			for i := range gaussNodes {
				rl := rulingIn(k, u0+h*(1+glX[i]))
				d := sub(rl.P2, rl.P1)
				a := dot(cross(scale(rl.T1, rl.DT), d), rl.Normal)
				b := dot(cross(scale(rl.T2, rl.DS), d), rl.Normal)
				da := math.Abs(a+b) / 2
				m.Area += h * glW[i] * da
				m.Volume += h * glW[i] * da * dot(rl.Normal, rl.P1) / 3
			}
		}
	}
	return m
}
