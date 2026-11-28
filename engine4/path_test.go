package engine4

import (
	"math"
	"testing"
)

func fiberRequest(fibers int, alpha float64, angles [6]float64) Request {
	return Request{Object: "weave", Mode: "stereo", Count: 1, Curves: fibers, Samples: 64, Clip: 4, Angles: angles,
		Weave: &WeaveParameters{Family: "fibers", Alpha: alpha, AlphaFrom: alpha, AlphaTo: alpha}}
}

// Every complete source circle comes back as the exact circle its
// stereographic image is: each projected point of the rotated 4D circle
// lies on it, in its plane, and the circle runs the way t does (#546).
func TestWeaveCirclesAreTheProjectedSources(t *testing.T) {
	angles := [6]float64{0.2, 0, -0.4, 0.3, 0, 0.1}
	q := fiberRequest(5, 0.6, angles)
	circles, clipped, err := WeaveCircles(q)
	if err != nil {
		t.Fatal(err)
	}
	if len(circles)+len(clipped) != 5 || len(circles) == 0 {
		t.Fatalf("%d circles and %d clipped of 5 fibers", len(circles), len(clipped))
	}
	sources := weaveSources(0, 0.6, "fibers", 5)
	byID := map[string]sphereCircle{}
	for _, s := range sources {
		s.c, s.a, s.b = rotate(s.c, angles), rotate(s.a, angles), rotate(s.b, angles)
		byID[s.id] = s
	}
	for _, c := range circles {
		s, ok := byID[c.ID]
		if !ok || c.Role != "fiber" {
			t.Fatalf("unknown source %q role %q", c.ID, c.Role)
		}
		if math.Abs(c.U.dot(c.V)) > 1e-12 || math.Abs(c.U.dot(c.Normal)) > 1e-12 || math.Abs(c.U.norm()-1) > 1e-12 {
			t.Fatalf("%s: basis not orthonormal", c.ID)
		}
		for j := range 200 {
			tt := 2 * math.Pi * float64(j) / 200
			v := s.at(tt)
			p := Vec3{v[0] / (1 - v[3]), v[1] / (1 - v[3]), v[2] / (1 - v[3])}
			d := p.sub(c.Center)
			if math.Abs(d.norm()-c.Radius) > 1e-12*c.Radius || math.Abs(d.dot(c.Normal)) > 1e-12*c.Radius {
				t.Fatalf("%s at t=%v: %v off the circle", c.ID, tt, d.norm()-c.Radius)
			}
			// The circle's own angle increases with t.
			v2 := s.at(tt + 1e-4)
			p2 := Vec3{v2[0] / (1 - v2[3]), v2[1] / (1 - v2[3]), v2[2] / (1 - v2[3])}
			if d.cross(p2.sub(p)).dot(c.Normal) <= 0 {
				t.Fatalf("%s runs against t", c.ID)
			}
		}
	}
}

func TestWeaveCirclesLeaveClippedSourcesOut(t *testing.T) {
	// Turned in xw, part of the bouquet passes outside the window.
	q := fiberRequest(8, math.Pi/4, [6]float64{0, 0, 0, 1.2, 0, 0})
	circles, clipped, err := WeaveCircles(q)
	if err != nil {
		t.Fatal(err)
	}
	if len(clipped) == 0 || len(circles) == 0 {
		t.Fatalf("want some of each: %d complete, %d clipped", len(circles), len(clipped))
	}
	if _, _, err := WeaveCircles(Request{Object: "weave", Mode: "paired", Weave: &WeaveParameters{Family: "fibers"}}); err == nil {
		t.Fatal("the paired mode is not a printable source")
	}
	bad := fiberRequest(0, 0.5, [6]float64{})
	if _, _, err := WeaveCircles(bad); err == nil {
		t.Fatal("the weave's own validation applies")
	} else if fe, ok := err.(*FieldError); !ok || fe.Field != "curves" {
		t.Fatalf("want the curves field, got %v", err)
	}
}
