package threebody

import (
	"fmt"
	"math"
	"os"
	"testing"
	"time"

	"tangentgarden/engine3"
)

// TestSpatialReport prints the #555 research evidence: the spatial
// reference's precision, the production method against it at several
// tolerances, agreement horizons, perturbation growth, the robustness of
// Burrau's outcome, the rotated planar cases, the triple's exchange and the
// production histories' cost. Run it with
//
//	SPATIAL_REPORT=1 go test ./engine/threebody -run TestSpatialReport -v -timeout 30m
func TestSpatialReport(t *testing.T) {
	if os.Getenv("SPATIAL_REPORT") == "" {
		t.Skip("set SPATIAL_REPORT=1 to print the spatial three-body evidence")
	}
	const horizon, n = 100.0, 2001
	times := Times(horizon, n)
	R := rodrigues([3]float64{1, -2, 3}, 0.9)
	turn := func(bs []SpatialBody) []SpatialBody {
		out := append([]SpatialBody{}, bs...)
		for i := range out {
			out[i].Position, out[i].Velocity = R.apply(out[i].Position), R.apply(out[i].Velocity)
		}
		return out
	}
	type named struct {
		name   string
		bodies []SpatialBody
	}
	var cases []named
	for _, c := range SpatialCorpus() {
		cases = append(cases, named{c.Name, c.Bodies})
	}
	cases = append(cases,
		named{"turned figure-eight", turn(embed(caseNamed("figure-eight").Bodies))},
		named{"turned pythagorean", turn(embed(caseNamed("pythagorean").Bodies))})
	pos := func(p *SpatialPrepared, k int) []float64 {
		var y []float64
		for i := 0; i < 3; i++ {
			x := p.Paths[i].Positions[k]
			y = append(y, x.X, x.Y, x.Z)
		}
		return y
	}
	first := func(d []float64, th float64) string {
		for k, v := range d {
			if v > th {
				return fmt.Sprintf("%.2f", times[k])
			}
		}
		return "—"
	}

	fmt.Println("### Reference precision (double-double Taylor in space, order 30 at 10⁻²⁸ against order 36 at 10⁻³¹)")
	fmt.Println()
	fmt.Println("| case | reference steps | time | largest difference over 100 | first beyond 10⁻¹² |")
	fmt.Println("|---|---|---|---|---|")
	refs := map[string][][]float64{}
	for _, c := range cases {
		q := SpatialRequest{Bodies: c.bodies}
		start := time.Now()
		a, sa := taylorRunIn(3, ddFrom, q.masses(), q.initial(), times, 1e-28, 30)
		el := time.Since(start)
		b, _ := taylorRunIn(3, ddFrom, q.masses(), q.initial(), times, 1e-31, 36)
		d := make([]float64, n)
		worst := 0.0
		ref := make([][]float64, n)
		for k := range times {
			for qq := 0; qq < 9; qq++ {
				d[k] = math.Max(d[k], math.Abs(a[k][qq].Sub(b[k][qq]).Float()))
			}
			worst = math.Max(worst, d[k])
			ref[k] = floats(a[k])
		}
		refs[c.name] = ref
		fmt.Printf("| %s | %d | %v | %.1e | %s |\n", c.name, sa.steps, el.Round(time.Millisecond), worst, first(d, 1e-12))
	}

	fmt.Println()
	fmt.Println("### Production against the reference, positions over 100 time units (floor 10⁻⁶ and no drift budget here, so nothing stops a case early)")
	fmt.Println()
	fmt.Println("| case | tolerance | terminal | attempts | native time | largest error | first beyond 10⁻⁶ | first beyond 10⁻³ | energy error | closest |")
	fmt.Println("|---|---|---|---|---|---|---|---|---|---|")
	for _, c := range cases {
		ref := refs[c.name]
		for _, tol := range []float64{1e-10, 1e-11, 1e-12, 1e-13} {
			set := DefaultSettings()
			set.Tolerance, set.Floor, set.DriftBudget = tol, 1e-6, 0
			q := SpatialRequest{Bodies: c.bodies, Duration: horizon, Samples: n}
			start := time.Now()
			h, err := q.integrate(set)
			if err != nil {
				t.Fatal(err)
			}
			el := time.Since(start)
			p, _ := h.SampleSpatial(n)
			d := make([]float64, p.Available)
			worst := 0.0
			for k := range d {
				d[k] = maxDiff(pos(p, k), ref[k], 0, 9)
				worst = math.Max(worst, d[k])
			}
			fmt.Printf("| %s | %.0e | %s at %.2f | %d | %v | %.1e | %s | %s | %.1e | %.2e |\n", c.name, tol, h.Terminal.Reason, h.End, h.Attempts,
				el.Round(time.Millisecond), worst, first(d, 1e-6), first(d, 1e-3), p.Diagnostics.EnergyError, p.Diagnostics.Closest)
		}
	}

	fmt.Println()
	fmt.Println("### Growth of a 10⁻⁸ displacement of body 3 along z (production settings), at t = 0, 10, …, 100")
	fmt.Println()
	for _, c := range cases {
		a := SpatialRequest{Bodies: c.bodies, Duration: horizon, Samples: 11}
		b := a
		b.Bodies = append([]SpatialBody{}, c.bodies...)
		b.Bodies[2].Position.Z += 1e-8
		pa, _ := a.Prepare()
		pb, _ := b.Prepare()
		line := ""
		for k := 0; k < pa.Available && k < pb.Available; k++ {
			d := 0.0
			for i := 0; i < 3; i++ {
				d = math.Max(d, dist3(pa.Paths[i].Positions[k], pb.Paths[i].Positions[k]))
			}
			line += fmt.Sprintf(" %.1e", d)
		}
		fmt.Printf("- %s (%s, %s):%s\n", c.name, pa.Terminal.Reason, pb.Terminal.Reason, line)
	}

	fmt.Println()
	fmt.Println("### The lifted Burrau problem under perturbations of 10⁻¹³ (body 1's x), over 100: which body leaves")
	fmt.Println()
	fmt.Println("| perturbation | terminal | body farthest from the other two | its distance | its speed away | time it passes 5 |")
	fmt.Println("|---|---|---|---|---|---|")
	lifted := spatialCaseNamed("spatial-pythagorean")
	for j := -4; j <= 4; j++ {
		bs := append([]SpatialBody{}, lifted.Bodies...)
		bs[0].Position.X += float64(j) * 1e-13
		p, err := SpatialRequest{Bodies: bs, Duration: horizon, Samples: n}.Prepare()
		if err != nil {
			t.Fatal(err)
		}
		who, dist, speed, passed := escapee(bs, p)
		fmt.Printf("| %+d·10⁻¹³ | %s at %.1f | %d | %.1f | %.3f | %s |\n", j, p.Terminal.Reason, p.Final.Time, who+1, dist, speed, passed)
	}
	fmt.Println()
	fmt.Println("The reference (order 30 at 10⁻²⁸) under the same perturbations, at t = 60, 80 and 100: the body farthest from the other two's center.")
	fmt.Println()
	for j := -4; j <= 4; j++ {
		bs := append([]SpatialBody{}, lifted.Bodies...)
		bs[0].Position.X += float64(j) * 1e-13
		q := SpatialRequest{Bodies: bs}
		// The first time is the start.
		ref, _ := taylorRunIn(3, ddFrom, q.masses(), q.initial(), []float64{0, 60, 80, 100}, 1e-28, 30)
		line := ""
		for k := 1; k < len(ref); k++ {
			r := make([]engine3.Vec3, 3)
			for i := range r {
				r[i] = engine3.Vec3{X: ref[k][3*i].Float(), Y: ref[k][3*i+1].Float(), Z: ref[k][3*i+2].Float()}
			}
			line += " " + farthestOf(bs, r) + ";"
		}
		fmt.Printf("- %+d·10⁻¹³:%s\n", j, line)
	}

	fmt.Println()
	fmt.Println("### The inclined triple's exchange (production, 2001 samples)")
	fmt.Println()
	{
		c := spatialCaseNamed("inclined-triple")
		p, _ := SpatialRequest{Bodies: c.Bodies, Duration: horizon, Samples: n}.Prepare()
		peak, peakAt, lo, hi := 0.0, 0, math.Inf(1), 0.0
		line := ""
		for k := 0; k < p.Available; k++ {
			r, v := make([]engine3.Vec3, 3), make([]engine3.Vec3, 3)
			for i := range r {
				r[i], v[i] = p.Paths[i].Positions[k], p.Paths[i].Velocities[k]
			}
			e, inc := innerOrbit(c.Bodies, r, v)
			kl := math.Sqrt(1-e*e) * math.Cos(inc*math.Pi/180)
			lo, hi = math.Min(lo, kl), math.Max(hi, kl)
			if e > peak {
				peak, peakAt = e, k
			}
			if k%200 == 0 {
				line += fmt.Sprintf(" t=%.0f e=%.2f i=%.1f°;", p.Times[k], e, inc)
			}
		}
		fmt.Printf("-%s\n- peak eccentricity %.3f at t = %.1f; √(1 − e²) cos i between %.3f and %.3f (0.5 at the start).\n", line, peak, p.Times[peakAt], lo, hi)
		fmt.Printf("- quadrupole secular theory (test-particle limit) for 60°: e_max = √(1 − 5/3 cos² 60°) = %.3f, with √(1 − e²) cos i conserved.\n", math.Sqrt(1-5.0/3*0.25))
	}

	fmt.Println()
	fmt.Println("### Production histories of the spatial studies (default settings, 20,000 samples)")
	fmt.Println()
	fmt.Println("| case | duration | terminal | attempts | native time | energy | momentum | angular momentum | center | thickness | retained |")
	fmt.Println("|---|---|---|---|---|---|---|---|---|---|---|")
	for _, c := range SpatialCorpus() {
		for _, dur := range []float64{c.Duration, horizon} {
			start := time.Now()
			p, err := SpatialRequest{Bodies: c.Bodies, Duration: dur, Samples: maxSamples}.Prepare()
			el := time.Since(start)
			if err != nil {
				fmt.Printf("| %s | %.2f | %v |\n", c.Name, dur, err)
				continue
			}
			d := p.Diagnostics
			fmt.Printf("| %s | %.2f | %s at %.2f | %d | %v | %.1e | %.1e | %.1e | %.1e | %.3f | %.1f MiB |\n", c.Name, dur, p.Terminal.Reason, p.Final.Time, p.Attempts,
				el.Round(time.Millisecond), d.EnergyError, d.MomentumError, d.AngularError, d.CenterError, d.Thickness, float64(d.RetainedBytes)/(1<<20))
		}
	}
	set := DefaultSettings()
	set.Tolerance, set.DriftBudget = 1e-14, 0
	start := time.Now()
	h, _ := SpatialRequest{Bodies: lifted.Bodies, Duration: horizon, Samples: maxSamples}.integrate(set)
	el := time.Since(start)
	p, _ := h.SampleSpatial(maxSamples)
	fmt.Printf("\nAttempt budget spent (lifted Burrau at 10⁻¹⁴): %s after %d attempts at t = %.1f in %v; %.1f MiB retained.\n", h.Terminal.Reason, h.Attempts, h.End, el.Round(time.Millisecond), float64(p.Diagnostics.RetainedBytes)/(1<<20))
}

// escapee is the body farthest from the other two's center of mass at the
// end, that distance, its speed away from them, and the first sample time
// it is more than 5 from them.
func escapee(bs []SpatialBody, p *SpatialPrepared) (int, float64, float64, string) {
	away := func(k, i int, rs func(int) engine3.Vec3) float64 {
		j, l := (i+1)%3, (i+2)%3
		mj, ml := bs[j].Mass, bs[l].Mass
		a, b, x := rs(j), rs(l), rs(i)
		c := engine3.Vec3{X: (mj*a.X + ml*b.X) / (mj + ml), Y: (mj*a.Y + ml*b.Y) / (mj + ml), Z: (mj*a.Z + ml*b.Z) / (mj + ml)}
		return dist3(x, c)
	}
	k := p.Available - 1
	at := func(k int) func(int) engine3.Vec3 { return func(i int) engine3.Vec3 { return p.Paths[i].Positions[k] } }
	who, best := 0, 0.0
	for i := 0; i < 3; i++ {
		if d := away(k, i, at(k)); d > best {
			who, best = i, d
		}
	}
	speed := (best - away(k-1, who, at(k-1))) / (p.Times[k] - p.Times[k-1])
	passed := "—"
	for kk := 0; kk < p.Available; kk++ {
		if away(kk, who, at(kk)) > 5 {
			passed = fmt.Sprintf("%.1f", p.Times[kk])
			break
		}
	}
	return who, best, speed, passed
}

func farthestOf(bs []SpatialBody, r []engine3.Vec3) string {
	who, best := 0, 0.0
	for i := 0; i < 3; i++ {
		j, l := (i+1)%3, (i+2)%3
		mj, ml := bs[j].Mass, bs[l].Mass
		c := engine3.Vec3{X: (mj*r[j].X + ml*r[l].X) / (mj + ml), Y: (mj*r[j].Y + ml*r[l].Y) / (mj + ml), Z: (mj*r[j].Z + ml*r[l].Z) / (mj + ml)}
		if d := dist3(r[i], c); d > best {
			who, best = i, d
		}
	}
	return fmt.Sprintf("body %d at %.1f", who+1, best)
}
