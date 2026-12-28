package physical

import (
	"errors"
	"math"
	"strings"
	"testing"

	"tangentgarden/engine/shorten"
)

// stratumArea is the area a closed mesh's section at height z encloses, from
// its triangles alone.
func stratumArea(m *Mesh, z float64) float64 {
	twice := 0.0
	at := func(k int32) (x, y, h float64) { return m.V[3*k], m.V[3*k+1], m.V[3*k+2] - z }
	for i := 0; i < len(m.T); i += 3 {
		var in, out [2]float64
		found := 0
		for e := range 3 {
			ax, ay, ah := at(m.T[i+e])
			bx, by, bh := at(m.T[i+(e+1)%3])
			if (ah > 0) == (bh > 0) {
				continue
			}
			w := ah / (ah - bh)
			p := [2]float64{ax + w*(bx-ax), ay + w*(by-ay)}
			found++
			if ah > 0 {
				in = p
			} else {
				out = p
			}
		}
		if found == 2 {
			// Outward triangles leave the inside on the section's left.
			twice += out[0]*in[1] - in[0]*out[1]
		}
	}
	return math.Abs(twice) / 2
}

func buildStrata(t *testing.T, q StrataRequest) *StrataSolid {
	t.Helper()
	q.Grid = 0.4
	q.Diameter = 120
	s, err := BuildStrata(q, DefaultLimits)
	if err != nil {
		t.Fatal(err)
	}
	if !s.Mesh.Valid() {
		t.Fatalf("the mesh is not a closed solid: %+v", s.Mesh)
	}
	return s
}

// Every filled stratum's section encloses the area the flow leaves then,
// A₀ − 2πt at the printed scale, in the seed's one frame.
func TestFilledStrataKeepTheAreaLaw(t *testing.T) {
	for _, c := range []struct {
		name  string
		src   shorten.FrameRequest
		times []float64
	}{
		{"circle", circleSource(), []float64{0, 0.3, 0.6, 0.9}},
		{"flower, then what lies inside it", bloomSource(5, 0.3), []float64{0, 0.58, 0.8, 0.95}},
		{"cleft leaf, once it only shrinks", outlineSource(strataCleft), []float64{0.6, 0.75, 0.9}},
	} {
		q := strataRequest(c.src, StrataFilled, 2, c.times)
		q.Rim = RimOpen
		s := buildStrata(t, q)
		a0 := s.Strata.Extinction * 2 * math.Pi * s.Scale * s.Scale
		below := s.Levels.Rest
		for k, v := range s.Strata.Strata {
			want := a0 * (1 - c.times[k])
			got := stratumArea(s.Solid, (below+v.Top)/2)
			// A polyline's sag and the grid's corners, along the outline.
			if math.Abs(got-want) > 0.01*2*math.Pi*v.Radius+1e-3*want {
				t.Errorf("%s: stratum %d encloses %.1f mm², want %.1f", c.name, k, got, want)
			}
			below = v.Top
		}
		if h := stratumArea(s.Solid, s.Top+0.01); h != 0 {
			t.Errorf("%s: something stands over the last stratum", c.name)
		}
	}
}

func TestStrataRefuseToFillWhatDoesNotNest(t *testing.T) {
	for _, c := range []struct {
		name  string
		src   shorten.FrameRequest
		times []float64
		field string
		says  string
	}{
		{"flower", bloomSource(5, 0.3), []float64{0, 0.2, 0.9}, "times.1", "cross"},
		{"an early pair is enough", bloomSource(5, 0.3), []float64{0.2, 0.3, 0.302}, "times.2", "tread"},
		{"tangent", bloomSource(5, 0.3), []float64{0, 0.53105}, "times.1", "uncertainty"},
		{"cleft leaf", outlineSource(strataCleft), []float64{0, 0.99}, "times.1", "cross"},
	} {
		_, err := BuildStrata(strataRequest(c.src, StrataFilled, 2, c.times), DefaultLimits)
		var fe *FieldError
		if !errors.As(err, &fe) || fe.Field != c.field || !strings.Contains(fe.Message, c.says) {
			t.Errorf("%s: %v, want %s saying %q", c.name, err, c.field, c.says)
		}
	}
}

// Ridges take the same crossing times, each at its own height, and the frame
// stays the seed's whichever way they climb.
func TestStrataRidgesStandAtTheirTimes(t *testing.T) {
	times := []float64{0, 0.2, 0.55, 0.9}
	for _, order := range []string{OrderUp, OrderDown} {
		for _, heights := range []string{StrataSteps, StrataTime} {
			q := strataRequest(bloomSource(5, 0.3), StrataRidges, 2, times)
			q.Order, q.Heights, q.Design.Simplify = order, heights, true
			s := buildStrata(t, q)
			lo, hi := s.Strata.Strata[0], s.Strata.Strata[3]
			if order == OrderDown {
				lo, hi = hi, lo
			}
			for k, v := range s.Strata.Strata {
				share := float64(k) / 3
				if heights == StrataTime {
					share = times[k] / 0.9
				}
				if order == OrderDown {
					share = 1 - share
				}
				if want := lo.Top + share*(hi.Top-lo.Top); math.Abs(v.Top-want) > 0.11 {
					t.Errorf("%s, %s: outline %d tops at %g, want %g within a layer", order, heights, k, v.Top, want)
				}
				if layer := (v.Top - 0.2) / 0.2; math.Abs(layer-math.Round(layer)) > 1e-9 {
					t.Errorf("outline %d ends inside a layer, at %g", k, v.Top)
				}
				// On the axis through a petal's tip only this outline stands.
				r := s.Centerlines[k]
				far := r[0]
				for _, z := range r {
					if real(z) > real(far) {
						far = z
					}
				}
				if got := topAt(s.Solid, far); math.Abs(got-v.Top) > 1e-6 {
					t.Errorf("%s, %s: the solid stands %g over outline %d, want %g", order, heights, got, k, v.Top)
				}
			}
		}
	}
}
