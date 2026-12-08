package threebody

import (
	"fmt"
	"math"
	"testing"
	"time"
)

// The other admission limits, lifted: each is run past its present value
// and compared with the reference.
//
//	CAPACITY_REPORT=1 go test ./engine/threebody -run TestResearch704Limits -v -timeout 30m
func TestResearch704Limits(t *testing.T) {
	report704(t)
	type trial struct {
		limit string
		m, y  []float64
		T     float64
	}
	var trials []trial
	// A heavy body and two light ones at the corners of a turning
	// equilateral triangle, about the center of mass.
	for _, m := range []float64{1e-3, 5e-4, 1e-4, 1e-6, 1e-9, 0} {
		ms := []float64{1 - 2*m, m, m}
		p := [][2]float64{{0, 0}, {1, 0}, {.5, math.Sqrt(3) / 2}}
		var c [2]float64
		for i := range p {
			c[0], c[1] = c[0]+ms[i]*p[i][0], c[1]+ms[i]*p[i][1]
		}
		var y []float64
		for i := range p {
			y = append(y, p[i][0]-c[0], p[i][1]-c[1])
		}
		for i := range p {
			y = append(y, -y[2*i+1], y[2*i])
		}
		trials = append(trials, trial{fmt.Sprintf("least mass %g", m), ms, y, 1000})
	}
	// The hierarchical pair with its third body circling farther and
	// farther out.
	for _, R := range []float64{10, 20, 100, 1000} {
		a, m3 := .35, .04
		mi := 1 - m3
		v, V := math.Sqrt(mi/a), math.Sqrt(1/R)
		trials = append(trials, trial{fmt.Sprintf("position %g", R*mi), []float64{mi / 2, mi / 2, m3},
			[]float64{-m3*R - a/2, 0, -m3*R + a/2, 0, mi * R, 0, 0, -m3*V - v/2, 0, -m3*V + v/2, 0, mi * V}, 1000})
	}
	// A body passing the pair faster and faster, from 10 away.
	for _, V := range []float64{20, 40, 200, 1000} {
		a, m3 := .35, .04
		mi := 1 - m3
		v := math.Sqrt(mi / a)
		trials = append(trials, trial{fmt.Sprintf("speed %g", V), []float64{mi / 2, mi / 2, m3},
			[]float64{-a / 2, 0, a / 2, 0, -10, .5, 0, -v / 2, 0, v / 2, V, 0}, 100})
	}
	// A circular equal pair tighter and tighter, the third body at 1.
	for _, a := range []float64{1e-2, 5e-3, 1e-3, 3e-4} {
		m3 := .1
		mi := 1 - m3
		v := math.Sqrt(mi / a)
		trials = append(trials, trial{fmt.Sprintf("start %g apart, equal pair", a), []float64{mi / 2, mi / 2, m3},
			[]float64{-m3 - a/2, 0, -m3 + a/2, 0, mi, 0, 0, -m3 - v/2, 0, -m3 + v/2, 0, mi}, 100})
	}
	// The Sun, the Earth and the Moon, circular: refused today by the least
	// mass and the starting distance. 1,000 units is 159 years.
	{
		me, mm, a := 3.003e-6, 3.694e-8, 2.5696e-3
		ms := []float64{1 - me - mm, me, mm}
		vm := math.Sqrt((me + mm) / a)
		fe, fm := mm/(me+mm), me/(me+mm)
		y := []float64{0, 0, 1 - fe*a, 0, 1 + fm*a, 0, 0, 0, 0, 1 - fe*vm, 0, 1 + fm*vm}
		var c, p [2]float64
		for i := 0; i < 3; i++ {
			for q := 0; q < 2; q++ {
				c[q], p[q] = c[q]+ms[i]*y[2*i+q], p[q]+ms[i]*y[6+2*i+q]
			}
		}
		for i := 0; i < 3; i++ {
			for q := 0; q < 2; q++ {
				y[2*i+q], y[6+2*i+q] = y[2*i+q]-c[q], y[6+2*i+q]-p[q]
			}
		}
		trials = append(trials, trial{"Sun, Earth and Moon", ms, y, 1000})
	}
	fmt.Println("| trial | duration | ends | attempts | time | energy error | largest error against the reference | pair's own error |")
	fmt.Println("|---|---|---|---|---|---|---|---|")
	for _, q := range trials {
		l := NewLong(2, q.m, q.y, q.T, LongTolerance, LongAttempts)
		start := time.Now()
		for !l.Advance(20000) {
		}
		el := time.Since(start)
		miss, pair := "not run", "not run"
		if l.Attempts() < 3_000_000 {
			p := l.at(Times(q.T, 1001))
			ts := Times(q.T, 1001)[:len(p)]
			ref, _ := taylorRunIn(2, ddFrom, q.m, q.y, ts, 1e-30, 32)
			w, wp := 0.0, 0.0
			for k := range p {
				for c := 0; c < 6; c++ {
					w = math.Max(w, math.Abs(p[k].y[c]-ref[k][c].Float()))
				}
				// The last two bodies' separation, where the Moon's is
				// small beside the distance to the Sun.
				for c := 0; c < 2; c++ {
					wp = math.Max(wp, math.Abs(p[k].y[4+c]-p[k].y[2+c]-ref[k][4+c].Sub(ref[k][2+c]).Float()))
				}
			}
			miss, pair = fmt.Sprintf("%.1e", w), fmt.Sprintf("%.1e", wp)
		}
		fmt.Printf("| %s | %g | %s at %.4g | %d | %v | %.1e | %s | %s |\n", q.limit, q.T, l.Terminal().Reason, l.Time(), l.Attempts(), el.Round(time.Millisecond), l.diag.EnergyError, miss, pair)
	}
}
