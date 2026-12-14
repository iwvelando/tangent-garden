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

// TestKeyholeReport writes the hidden keyhole's corpus and its
// measurements (#757, #758, #759, #760), and the bonded hanger's (#763):
// with KEYHOLE_REPORT=1 it builds each case
// natively, and with KEYHOLE_OUT=<dir> it writes each package and a
// summary.json there for slicing (scripts/keyhole-slices.mjs). The seats
// are the workshop's defaults (web/relief/keyhole.ts, defaultMount and
// mountDimensions), suggested above the center of mass.
func TestKeyholeReport(t *testing.T) {
	if os.Getenv("KEYHOLE_REPORT") == "" {
		t.Skip("KEYHOLE_REPORT=1 builds the keyhole's corpus")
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
	// The workshop's seat for a fastener: 0.5 mm of fit a side, a 10 mm
	// slide, a 2 mm lip, a 1.6 mm skin, a 1 mm window and 0.2 mm of sag,
	// the depth up to a layer boundary on the X1C's 0.2 mm layers.
	seat := func(f Fastener, edit func(k *Mount)) *Mount {
		const a, lip, window, sag, layer = 0.5, 2.0, 1.0, 0.2, 0.2
		top := lip + f.HeadHeight + window + sag
		roof := layer + math.Ceil((top-layer)/layer-1e-6)*layer
		k := &Mount{Kind: MountKeyhole, Thicken: true, Travel: 10,
			Entry: f.Head + 2*a, Throat: f.Shank + 2*a, Chamber: f.Head + 4*a,
			Lip: lip, Depth: math.Round((roof-lip)*1e9) / 1e9, Skin: 1.6, Sag: sag, Fastener: f}
		if edit != nil {
			edit(k)
		}
		return k
	}
	pan8 := Fastener{Name: "#8 pan-head screw", Head: 7.9, HeadHeight: 2.9, Shank: 4.2}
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
			for i := range r.Keyhole.Seats {
				r.Keyhole.Seats[i].Cutaway = nil
			}
			if r.Keyhole.Bonded != nil {
				r.Keyhole.Bonded.Side = nil
			}
		}
		r.File = write(name, s.Package)
		rows = append(rows, r)
		t.Logf("%-28s %9.1f mm³ %7d tris %7.0f ms valid %v validated %v failed %v", name, r.Volume, r.Triangles, el, r.Valid, r.Validated, r.Failed)
		// A bonded hanger's parts, their own package.
		if s.Fitting != nil {
			rows = append(rows, row{Name: name + "-kit", File: write(name+"-kit", s.Fitting), Volume: r.Keyhole.Bonded.Kit})
			t.Logf("%-28s %9.1f mm³", name+"-kit", r.Keyhole.Bonded.Kit)
		}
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
	relief("seated-pan-6", base(seat(panHead, nil)), 45, 90)
	relief("seated-pan-8", base(seat(pan8, nil)))
	relief("seated-nail", base(seat(nail, nil)))
	// Hung a quarter turn: the slot runs along the art's x, the bed
	// orientation unchanged.
	relief("seated-pan-6-wall-90", base(seat(panHead, func(k *Mount) { k.Turn = 90 })))
	// Engraved: the grooves' floor is the lowest top over the seat.
	eng := base(seat(panHead, nil))
	eng.Design.Treatment = Recessed
	relief("engraved-seated", eng)
	engFlat := base(nil)
	engFlat.Design.Treatment = Recessed
	relief("engraved-flat", engFlat)
	// Two seats (#760), the suggested pair: half the diameter apart, upright
	// and turned 30° on the wall.
	pair := func(edit func(k *Mount)) *Mount {
		return seat(panHead, func(k *Mount) {
			k.Seats = 2
			if edit != nil {
				edit(k)
			}
		})
	}
	relief("seated-pair-pan-6", base(pair(nil)), 90)
	relief("seated-pair-pan-6-wall-30", base(pair(func(k *Mount) { k.Turn = 30 })))
	// The bonded hanger (#763): the same seat in a plate of its own, a
	// 0.2 mm bond and 20 mm spacers, suggested; upright, turned 30° on the
	// wall, and engraved.
	bonded := func(edit func(k *Mount)) *Mount {
		return seat(panHead, func(k *Mount) {
			k.Kind, k.Thicken, k.Bond, k.Pads = MountBonded, false, 0.2, &Pads{Size: 20}
			if edit != nil {
				edit(k)
			}
		})
	}
	relief("bonded-pan-6", base(bonded(nil)))
	relief("bonded-pan-6-wall-30", base(bonded(func(k *Mount) { k.Turn = 30 })))
	engBonded := base(bonded(nil))
	engBonded.Design.Treatment = Recessed
	relief("engraved-bonded", engBonded)

	// Every backing (#759): a backed lace disk, and a stepped contour
	// relief, plain and pre-colored, each flat and seated with the #6 pan
	// head, as the workshops build them at 120 mm.
	lace := func(name string, m *Mount) {
		q := solidRequest(starLace(4, 400), 120, 2, Raised, RimClean)
		q.Mount = m
		start := time.Now()
		s, err := BuildLaceSolid(q, DefaultLimits)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		r := row{Name: name, Volume: s.Mesh.Volume, Triangles: len(s.Solid.T) / 3, Millis: float64(time.Since(start).Microseconds()) / 1000,
			Valid: s.Mesh.Valid(), Validated: s.Validated, Keyhole: s.Keyhole}
		if r.Keyhole != nil {
			for i := range r.Keyhole.Seats {
				r.Keyhole.Seats[i].Cutaway = nil
			}
			if r.Keyhole.Bonded != nil {
				r.Keyhole.Bonded.Side = nil
				rows = append(rows, row{Name: name + "-kit", File: write(name+"-kit", s.Fitting), Volume: r.Keyhole.Bonded.Kit})
			}
		}
		r.File = write(name, s.Package)
		rows = append(rows, r)
		t.Logf("%-28s %9.1f mm³ %7d tris validated %v", name, r.Volume, r.Triangles, r.Validated)
	}
	lace("lace-flat", nil)
	lace("lace-seated", seat(panHead, nil))
	lace("lace-pair", seat(panHead, func(k *Mount) { k.Seats = 2 }))
	lace("lace-bonded", bonded(nil))
	fractal := func(name string, m *Mount, colors bool) {
		q := stepped(juliaSource(3, 4, 5), 2, false)
		q.Mount = m
		if colors {
			q = colored(q, 3, true)
		}
		start := time.Now()
		s, err := BuildFractalSolid(q, DefaultLimits)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		r := row{Name: name, Volume: s.Mesh.Volume, Triangles: len(s.Solid.T) / 3, Millis: float64(time.Since(start).Microseconds()) / 1000,
			Valid: s.Mesh.Valid(), Validated: s.Validated, Keyhole: s.Keyhole}
		if r.Keyhole != nil {
			for i := range r.Keyhole.Seats {
				r.Keyhole.Seats[i].Cutaway = nil
			}
			if r.Keyhole.Bonded != nil {
				r.Keyhole.Bonded.Side = nil
				rows = append(rows, row{Name: name + "-kit", File: write(name+"-kit", s.Fitting), Volume: r.Keyhole.Bonded.Kit})
			}
		}
		pkg := s.Package
		if colors {
			pkg = s.Project
		}
		r.File = write(name, pkg)
		rows = append(rows, r)
		t.Logf("%-28s %9.1f mm³ %7d tris validated %v", name, r.Volume, r.Triangles, r.Validated)
	}
	fractal("julia-stepped-flat", nil, false)
	fractal("julia-stepped-seated", seat(panHead, nil), false)
	fractal("julia-colored-flat", nil, true)
	fractal("julia-colored-seated", seat(panHead, nil), true)
	fractal("julia-colored-pair", seat(panHead, func(k *Mount) { k.Seats = 2 }), true)
	fractal("julia-stepped-bonded", bonded(nil), false)

	// The fit sample.
	k := seat(panHead, nil)
	m, r, err := KeyholeCoupon(k, 30, 40, DefaultProfiles()[0])
	if err != nil {
		t.Fatal(err)
	}
	rep := Check(m, DefaultLimits)
	var pkg bytes.Buffer
	if err := Write3MF(&pkg, m, PackageInfo{Title: "Keyhole fit sample, 30 × 40 mm", Translate: [2]float64{128, 128}}, DefaultLimits); err != nil {
		t.Fatal(err)
	}
	r.Seats[0].Cutaway = nil
	rows = append(rows, row{Name: "coupon", File: write("coupon", pkg.Bytes()), Volume: rep.Volume, Triangles: len(m.T) / 3, Valid: rep.Valid(), Validated: rep.Valid(), Keyhole: r})
	t.Logf("%-28s %9.1f mm³ %7d tris valid %v", "coupon", rep.Volume, len(m.T)/3, rep.Valid())

	if out != "" {
		b, _ := json.MarshalIndent(rows, "", "  ")
		if err := os.WriteFile(filepath.Join(out, "summary.json"), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
