package physical

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"tangentgarden/engine"
)

// TestKeyholeReport writes #757's corpus and its measurements: with
// KEYHOLE_REPORT=1 it builds each case natively, and with KEYHOLE_OUT=<dir>
// it writes each package and a summary.json there for slicing
// (scripts/keyhole-slices.mjs).
func TestKeyholeReport(t *testing.T) {
	if os.Getenv("KEYHOLE_REPORT") == "" {
		t.Skip("KEYHOLE_REPORT=1 builds #757's corpus")
	}
	out := os.Getenv("KEYHOLE_OUT")
	if out != "" {
		if err := os.MkdirAll(out, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	// The illustrative disk: an ellipse and its evolute, the construction
	// lines between them, raised 1.2 mm on a 1.6 mm floor, 200 mm across.
	ellipse := engine.Request{
		Kind:      "evolute",
		Curve:     engine.Curve{Format: "parametric", X: "3*cos(t)", Y: "2*sin(t)", Min: 0, Max: 2 * math.Pi},
		Source:    engine.Source{Kind: "point", Position: engine.Vec{X: 0, Y: 2}},
		NIncident: 1, NTransmitted: 1.5, Samples: 801, Lines: 25,
	}
	base := func(m *Mount) PlanarSolidRequest {
		q := planarRequest(t, PlanarCurve, ellipse)
		q.Diameter, q.Mount = 200, m
		q.Source.Name = "Ellipse and its evolute"
		return q
	}
	seat := func(f Fastener, edit func(k *Mount)) *Mount {
		k := issueSeat(f)
		if edit != nil {
			edit(k)
		}
		return k
	}
	type row struct {
		Name      string         `json:"name"`
		File      string         `json:"file,omitempty"`
		Volume    float64        `json:"volume"`
		Triangles int            `json:"triangles"`
		Millis    float64        `json:"millis"`
		SysMiB    float64        `json:"sysMiB"`
		Valid     bool           `json:"valid"`
		Validated bool           `json:"validated"`
		Turn      float64        `json:"turn,omitempty"`
		Keyhole   *KeyholeReport `json:"keyhole,omitempty"`
		Failed    []string       `json:"failed,omitempty"`
	}
	var rows []row
	write := func(name string, pkg []byte) string {
		if out == "" {
			return ""
		}
		f := name + ".3mf"
		if err := os.WriteFile(filepath.Join(out, f), pkg, 0o644); err != nil {
			t.Fatal(err)
		}
		return f
	}
	relief := func(name string, q PlanarSolidRequest, turns ...float64) {
		runtime.GC()
		var ms runtime.MemStats
		runtime.ReadMemStats(&ms)
		before := ms.Sys
		start := time.Now()
		s, err := BuildPlanarSolid(q, DefaultLimits)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		el := float64(time.Since(start).Microseconds()) / 1000
		runtime.ReadMemStats(&ms)
		r := row{Name: name, Volume: s.Mesh.Volume, Triangles: len(s.Solid.T) / 3, Millis: el,
			SysMiB: float64(ms.Sys-before) / (1 << 20), Valid: s.Mesh.Valid(), Validated: s.Validated, Keyhole: s.Keyhole}
		for _, c := range s.Checks {
			if c.Required && c.Status != StatusPass {
				r.Failed = append(r.Failed, c.ID)
			}
		}
		if r.Keyhole != nil {
			r.Keyhole.Cutaway = nil
		}
		r.File = write(name, s.Package)
		rows = append(rows, r)
		t.Logf("%-28s %9.1f mm³ %7d tris %7.0f ms valid %v validated %v failed %v", name, r.Volume, r.Triangles, el, r.Valid, r.Validated, r.Failed)
		// The same solid turned on the bed.
		for _, turn := range turns {
			m := &Mesh{V: append([]float64(nil), s.Solid.V...), T: s.Solid.T}
			c, sn := math.Cos(turn*math.Pi/180), math.Sin(turn*math.Pi/180)
			for i := 0; i < len(m.V); i += 3 {
				x, y := m.V[i], m.V[i+1]
				m.V[i], m.V[i+1] = c*x-sn*y, sn*x+c*y
			}
			var pkg bytes.Buffer
			if err := Write3MF(&pkg, m, PackageInfo{Title: s.title, Settings: s.Settings,
				Translate: [2]float64{q.Profile.Envelope[0] / 2, q.Profile.Envelope[1] / 2}}, DefaultLimits); err != nil {
				t.Fatal(err)
			}
			tn := name + "-turned-" + map[float64]string{45: "45", 90: "90"}[turn]
			rows = append(rows, row{Name: tn, File: write(tn, pkg.Bytes()), Volume: r.Volume, Triangles: r.Triangles, Valid: r.Valid, Validated: r.Validated, Turn: turn})
		}
	}

	relief("flat", base(nil))
	relief("seated-pan-head", base(seat(panHead, nil)), 45, 90)
	relief("seated-nail", base(seat(nail, nil)))
	// Thinner backings: the profile's least floor as skin; then a seat cut
	// for a nail alone, its chamber 2 mm.
	relief("seated-skin-1.2", base(seat(panHead, func(k *Mount) { k.Skin = 1.2 })))
	relief("seated-nail-only", base(seat(nail, func(k *Mount) { k.Lip, k.Depth, k.Skin = 1.6, 2, 1.2 })))
	// Engraved: the grooves' floor is the lowest top over the seat.
	eng := base(seat(panHead, nil))
	eng.Design.Treatment = Recessed
	relief("engraved-seated", eng)
	engFlat := base(nil)
	engFlat.Design.Treatment = Recessed
	relief("engraved-flat", engFlat)
	// The counterexamples, built so that their checks show.
	relief("seated-roofing-nail", base(seat(roofing, nil)))
	relief("seated-finishing-nail", base(seat(finishing, nil)))

	// The fit sample.
	k := issueSeat(panHead)
	m, r, err := KeyholeCoupon(k, 30, 40, DefaultProfiles()[0])
	if err != nil {
		t.Fatal(err)
	}
	rep := Check(m, DefaultLimits)
	var pkg bytes.Buffer
	if err := Write3MF(&pkg, m, PackageInfo{Title: "Keyhole fit sample, 30 × 40 mm", Translate: [2]float64{128, 128}}, DefaultLimits); err != nil {
		t.Fatal(err)
	}
	r.Cutaway = nil
	rows = append(rows, row{Name: "coupon", File: write("coupon", pkg.Bytes()), Volume: rep.Volume, Triangles: len(m.T) / 3, Valid: rep.Valid(), Validated: rep.Valid(), Keyhole: r})
	t.Logf("%-28s %9.1f mm³ %7d tris valid %v", "coupon", rep.Volume, len(m.T)/3, rep.Valid())

	if out != "" {
		b, _ := json.MarshalIndent(rows, "", "  ")
		if err := os.WriteFile(filepath.Join(out, "summary.json"), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
