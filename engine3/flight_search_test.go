package engine3

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"slices"
	"testing"
)

// FLIGHT_SEARCH=1 go test ./engine3 -run TestFlightSearch -v
//
// The search behind the hero interval (#793): one long Lorenz run, and for
// each threshold δ (world units) the maximal windows no two strands of
// which, apart along the path, pass within δ. A window's turns are counted
// on each wing by the extremes of x.
func TestFlightSearch(t *testing.T) {
	if os.Getenv("FLIGHT_SEARCH") == "" {
		t.Skip("set FLIGHT_SEARCH=1 to search a long run")
	}
	const span, dt, longest = 4000., 0.004, 25.
	steps := maxFieldSteps
	maxFieldSteps = 1 << 30
	defer func() { maxFieldSteps = steps }()
	v := FieldRequest{X: lorenzX, Y: lorenzY, Z: lorenzZ, Seeds: []Vec3{{1, 1, 20}}, Escape: 200, Min: 0, Max: span, A: 28}
	flow, err := v.compile()
	if err != nil {
		t.Fatal(err)
	}
	r := flow.flows[0]
	n := int(span / dt)
	p := make([]Vec3, n+1)
	for i := range p {
		q, ok := r.at(float64(i) * dt)
		if !ok {
			t.Fatal(i)
		}
		p[i] = q
	}
	s := make([]float64, n+1)
	for i := 1; i <= n; i++ {
		s[i] = s[i-1] + p[i].sub(p[i-1]).norm()
	}
	near := func(i, j int) float64 { // between chords i, i+1 and j, j+1
		return chordGap(p[i], p[i+1], p[j], p[j+1])
	}
	thresholds := []float64{0.6, 0.8, 1, 1.2, 1.5, 2}
	w := int(longest / dt)
	from := int(20 / dt) // the transient
	bad := make([][]int32, len(thresholds))
	for k := range bad {
		bad[k] = make([]int32, n)
	}
	for j := from; j < n; j++ {
		found := 0
		for i := j - 1; i >= max(from, j-w) && found < len(thresholds); i-- {
			// Points farther apart than any chord could bridge.
			d := p[i].sub(p[j])
			lim := thresholds[len(thresholds)-1] + 2.5
			if math.Abs(d.X) > lim || math.Abs(d.Y) > lim || math.Abs(d.Z) > lim || s[j]-s[i+1] < 2 {
				continue
			}
			g := near(i, j)
			// thresholds rise: the larger ones break first, going back.
			for k := len(thresholds) - 1; k >= 0; k-- {
				if bad[k][j] == 0 && g < thresholds[k] {
					bad[k][j] = int32(i + 1)
					found++
				}
			}
		}
	}
	type window struct {
		Start, End  float64
		Left, Right int
		Switches    int
		Extent      float64
		Length      float64
		Seed        Vec3
		Threshold   float64
		Word        string
	}
	all := map[string][]window{}
	for k, th := range thresholds {
		var ws []window
		a := from
		for b := from; b < n; b++ {
			next := max(a, int(bad[k][b])+1)
			if next > a || b == n-1 {
				// [a, b] was maximal.
				if float64(b-a)*dt > 3 {
					x := window{Start: float64(a) * dt, End: float64(b) * dt, Length: s[b] - s[a], Seed: p[a], Threshold: th}
					lo, hi := p[a], p[a]
					for i := a + 1; i < b; i++ {
						lo = Vec3{math.Min(lo.X, p[i].X), math.Min(lo.Y, p[i].Y), math.Min(lo.Z, p[i].Z)}
						hi = Vec3{math.Max(hi.X, p[i].X), math.Max(hi.Y, p[i].Y), math.Max(hi.Z, p[i].Z)}
						ax, bx, cx := p[i-1].X, p[i].X, p[i+1].X
						if bx > 0 && bx > ax && bx >= cx {
							x.Right++
							x.Word += "R"
						} else if bx < 0 && bx < ax && bx <= cx {
							x.Left++
							x.Word += "L"
						}
					}
					for i := 1; i < len(x.Word); i++ {
						if x.Word[i] != x.Word[i-1] {
							x.Switches++
						}
					}
					e := hi.sub(lo)
					x.Extent = math.Max(e.X, math.Max(e.Y, e.Z))
					ws = append(ws, x)
				}
				a = next
			}
		}
		slices.SortFunc(ws, func(x, y window) int {
			return min(y.Left, y.Right)*100 + y.Left + y.Right - min(x.Left, x.Right)*100 - x.Left - x.Right
		})
		fmt.Printf("δ %.1f: %d windows\n", th, len(ws))
		for i := range min(8, len(ws)) {
			x := ws[i]
			fmt.Printf("  %8.2f–%8.2f (%5.2f)  %dL %dR  %-18s switches %d  extent %.1f  length %.0f\n", x.Start, x.End, x.End-x.Start, x.Left, x.Right, x.Word, x.Switches, x.Extent, x.Length)
		}
		all[fmt.Sprint(th)] = ws[:min(200, len(ws))]
	}
	if out := os.Getenv("FLIGHT_OUT"); out != "" {
		data, _ := json.Marshal(all)
		if err := os.WriteFile(out+"/search.json", data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// chordGap is the distance between segments ab and cd.
func chordGap(a, b, c, d Vec3) float64 {
	u, v, w := b.sub(a), d.sub(c), a.sub(c)
	dot := func(p, q Vec3) float64 { return p.X*q.X + p.Y*q.Y + p.Z*q.Z }
	clamp := func(x float64) float64 { return math.Max(0, math.Min(1, x)) }
	A, B, C, D, E := dot(u, u), dot(u, v), dot(v, v), dot(u, w), dot(v, w)
	best := math.Inf(1)
	try := func(s, t float64) {
		best = math.Min(best, w.add(u.mul(s)).sub(v.mul(t)).norm())
	}
	if den := A*C - B*B; den > 1e-14*A*C {
		s, t := (B*E-C*D)/den, (A*E-B*D)/den
		if s >= 0 && s <= 1 && t >= 0 && t <= 1 {
			return w.add(u.mul(s)).sub(v.mul(t)).norm()
		}
	}
	try(0, clamp(E/C))
	try(1, clamp((E+B)/C))
	try(clamp(-D/A), 0)
	try(clamp((B-D)/A), 1)
	return best
}
