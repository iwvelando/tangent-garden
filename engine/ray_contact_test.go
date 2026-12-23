package engine

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
)

// How each representative ray meets its caustic (#772): at a real contact, or
// not, and why. Every expectation is worked out here from the optics alone.
func TestRaysSayHowTheyMeetTheirCaustic(t *testing.T) {
	down := Source{Kind: "parallel", Angle: -90}
	right := Source{Kind: "parallel", Angle: 0}
	rays := func(q Request) []Ray {
		t.Helper()
		r := compute(t, q)
		if len(r.Rays) == 0 {
			t.Fatal("no rays")
		}
		return r.Rays
	}
	with := func(q Request, src Source, samples, lines int) Request {
		q.Source, q.Samples, q.Lines = src, samples, lines
		return q
	}

	// Sunlight on the inside of a circle's right half converges; the same
	// light on the outside of its left half spreads.
	for _, r := range rays(with(request("catacaustic", "cos(t)", "sin(t)", 0.3, 2*math.Pi+0.3), right, 201, 24)) {
		want := ContactReal
		if r.Origin.X < 0 {
			want = ContactVirtual
		}
		if r.Contact != want || r.Virtual != (want == ContactVirtual) || r.Target == nil {
			t.Errorf("mirror at %v: contact %q, virtual %v", r.Origin, r.Contact, r.Virtual)
		}
	}

	// y = t³ is flat at its inflection: its ray's neighbors turn with it, and
	// the caustic is at infinity there alone.
	inflected := rays(with(request("catacaustic", "t", "t^3", -1, 1), down, 201, 21))
	for i, r := range inflected {
		switch {
		case i == 10:
			if r.Contact != ContactParallel || r.Target != nil {
				t.Errorf("the ray at the inflection: contact %q, target %v", r.Contact, r.Target)
			}
		// Light from above meets a hollow for t > 0 and a rise for t < 0.
		case (r.Origin.X > 0) != (r.Contact == ContactReal), (r.Origin.X < 0) != (r.Contact == ContactVirtual):
			t.Errorf("the ray at %v: contact %q", r.Origin, r.Contact)
		}
	}
	// A straight mirror's rays never turn.
	for _, r := range rays(with(request("catacaustic", "t", "t/3+4", -1, 1), down, 64, 9)) {
		if r.Contact != ContactParallel {
			t.Errorf("a straight mirror's ray: contact %q", r.Contact)
		}
	}

	// Nor do those of a flat glass face under sunlight, which are settled.
	for _, r := range rays(with(request("diacaustic", "t", "t/3+4", -1, 1), down, 64, 9)) {
		if r.Contact != ContactParallel {
			t.Errorf("a flat face's ray: contact %q", r.Contact)
		}
	}

	// From glass into air through a flat face, a lamp's rays past the critical
	// angle, sin θ = 1/1.5, are reflected.
	flat := with(request("diacaustic", "t", "0", -3, 3), Source{Kind: "point", Position: Vec{0, 1}}, 301, 25)
	flat.NIncident, flat.NTransmitted = 1.5, 1
	reflected := 0
	for _, r := range rays(flat) {
		sin := math.Abs(r.Origin.X) / math.Hypot(r.Origin.X, 1)
		if (sin > 1/1.5) != (r.Contact == ContactReflected) || r.TIR != (r.Contact == ContactReflected) {
			t.Errorf("a ray at sin %g: contact %q, reflected %v", sin, r.Contact, r.TIR)
		}
		if r.TIR {
			reflected++
		}
	}
	if reflected == 0 || reflected == 25 {
		t.Errorf("%d of 25 rays reflected", reflected)
	}

	// Sunlight grazing the top of a glass disk: the ray there crosses to the
	// other side of the normal, and no contact is settled.
	grazing := with(request("diacaustic", "cos(t)", "sin(t)", 0, 2*math.Pi), right, 401, 5)
	grazing.NIncident, grazing.NTransmitted = 1, 1.5
	for _, r := range rays(grazing) {
		if top := math.Abs(r.Origin.X) < 1e-9; top != (r.Contact == ContactUnsettled) || top != (r.Target == nil) {
			t.Errorf("glass at %v: contact %q, target %v", r.Origin, r.Contact, r.Target)
		}
	}

	// The reason stays in Go: no study's result grows.
	b, err := json.Marshal(inflected[10])
	if err != nil || strings.Contains(strings.ToLower(string(b)), "contact") {
		t.Errorf("a ray's JSON is %s (%v)", b, err)
	}
	// Other constructions' lines have no caustic to meet.
	for _, r := range rays(with(request("evolute", "2*cos(t)", "3*sin(t)", 0, 2*math.Pi), right, 101, 8)) {
		if r.Contact != "" {
			t.Errorf("a normal's contact is %q", r.Contact)
		}
	}
}
