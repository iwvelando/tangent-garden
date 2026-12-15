package physical

// The oloid printed (#733; docs/mathematics.md, The oloid as a print): the
// body package oloid rolls, as an inscribed mesh, in one of two ways. Two
// halves split on C1's plane, the same part twice, each printed on its flat
// cut and located by two loose pins; or one piece resting on a contact line,
// held by supports. The whole surface of an oloid rolls, so either way leaves
// a mark on the track: the report says where, as ranges of the cycle
// parameter φ, and how large.
//
// Everything is computed from the request and the mesh. Nothing reads the
// study's phase or camera, and nothing here has been observed on a print.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"time"

	"tangentgarden/oloid"
)

// OloidSettingsVersion is the version of OloidSolidRequest.
const OloidSettingsVersion = 1

// MaxOloidRequestBytes bounds a request's JSON.
const MaxOloidRequestBytes = 64 << 10

// The print strategies.
const (
	OloidHalves = "halves"
	OloidWhole  = "whole"
)

// The contact line one piece rests on: at a seam between sheets (φ = 0) or
// in the middle of one (φ = ½). By the body's symmetry every seam is alike,
// and so is every middle.
const (
	OloidRestSeam   = "seam"
	OloidRestMiddle = "middle"
)

// OloidPins are the pins' diameter and each hole's depth, in mm.
type OloidPins struct {
	Diameter float64 `json:"diameter"`
	Depth    float64 `json:"depth"`
}

// OloidSolidRequest is everything the oloid's print depends on. Source is
// the study's frozen oloid, in the study's units; Radius is the printed
// circles' radius in mm. Tolerance is how far, in mm, the analytic surface
// may stand outside the flat facets. Rest and Support, the slicer's support
// angle in degrees from horizontal, belong to one piece. Pins (absent:
// fitted to the size) and Fit, the pin's clearance on its diameter in mm,
// belong to the halves.
type OloidSolidRequest struct {
	Version   int          `json:"version"`
	Source    oloid.Source `json:"source"`
	Radius    float64      `json:"radius"`
	Tolerance float64      `json:"tolerance"`
	Strategy  string       `json:"strategy"`
	Rest      string       `json:"rest,omitempty"`
	Support   float64      `json:"support,omitempty"`
	Pins      *OloidPins   `json:"pins,omitempty"`
	Fit       float64      `json:"fit,omitempty"`
	Profile   Profile      `json:"profile"`
}

// Limits (docs/mathematics.md, The oloid's limits and their reasons).
const (
	// maxOloidRadius is past every bed a profile admits (2,000 mm).
	maxOloidRadius = 2000
	// minOloidTolerance is a hundredth of a micrometer, a twenty-thousandth
	// of a layer: past anything a slicer or a printer keeps.
	minOloidTolerance = 1e-5
	// minOloidShare is the finest tolerance as a share of the radius. The gap
	// is 2.19·r/n² at n samples a quarter. By n = 10,500 the facets at the
	// corners, some 2·10⁻⁸ r wide, no longer have a normal, and the gap
	// cannot be measured: refining for a finer one never ended and took
	// gigabytes. This asks for 4,700 at most, a fifth of the way there in
	// the gap.
	minOloidShare = 1e-7
	// maxOloidSamples stops the refinement itself, should its gap ever fail
	// to fall: the measured gap is still sound here.
	maxOloidSamples   = 8000
	maxOloidTolerance = 10
	// maxOloidPin and maxOloidFit bound an untrusted link: past any pin a
	// bed could hold.
	maxOloidPin = 2000
	maxOloidFit = 10
	// oloidEndGap is the room left at each end of a pin, so that the cut
	// faces meet before the pins reach the holes' ends.
	oloidEndGap = 0.25
	// oloidRoof is the widest hole roof taken to print without supports.
	// Bambu Studio's automatic supports left 4.3 mm holes empty and filled
	// 4.8 mm ones (docs/mathematics.md).
	oloidRoof = 4.5
	// oloidBedGap separates the parts on the bed.
	oloidBedGap = 10
	// oloidPhases is the roll phases a quarter at which the print is posed
	// and measured.
	oloidPhases = 16
)

// oloidCheck is DefaultLimits without its pair-test ceiling: the long thin
// facets all cross the body, so their boxes overlap in far more pairs than a
// plaque's, and that ceiling left a fine mesh unresolved. The triangles and
// the package stay far inside theirs at every request the fields admit.
var oloidCheck = func() Limits {
	lim := DefaultLimits
	lim.PairTests = 1 << 40
	return lim
}()

// The marks a print leaves on the rolling track.
const (
	// OloidMarkSeam is a contact line lying wholly in the halves' cut.
	OloidMarkSeam = "seam"
	// OloidMarkRest is the contact line one piece rested on.
	OloidMarkRest = "rest"
	// OloidMarkSupport is a range of lines whose surface supports touch.
	OloidMarkSupport = "support"
	// OloidMarkFacets is a range of lines whose own supporting plane stands
	// more than a quarter layer outside the facets.
	OloidMarkFacets = "facets"
)

// OloidMark is a range of contact lines, From ≤ φ ≤ To within [0, 4].
type OloidMark struct {
	Kind string  `json:"kind"`
	From float64 `json:"from"`
	To   float64 `json:"to"`
}

// OloidTrack is where the print marks one cycle's track. Supported is the
// share of the rolling surface that supports touch. Strip and StripArea are
// the mean width and the area of one piece's section half a first layer up,
// where a slicer cuts that layer: the rolling surface the bed flattens. FacetLimit is the gap, in mm,
// past which facets are marked.
type OloidTrack struct {
	Marks      []OloidMark `json:"marks"`
	Supported  float64     `json:"supported"`
	Strip      float64     `json:"strip"`
	StripArea  float64     `json:"stripArea"`
	FacetLimit float64     `json:"facetLimit"`
}

// OloidSurface is how closely the facets follow the body. Samples is the
// vertices on a quarter arc. Gap is the farthest the analytic body stands
// outside the mesh, whose vertices all lie on the circles; areas in mm²,
// volumes in mm³.
type OloidSurface struct {
	Samples        int     `json:"samples"`
	Gap            float64 `json:"gap"`
	Area           float64 `json:"area"`
	Volume         float64 `json:"volume"`
	AnalyticArea   float64 `json:"analyticArea"`
	AnalyticVolume float64 `json:"analyticVolume"`
}

// OloidRoll compares the print, posed by the roll at Phases phases over a
// cycle, with the analytic body: the largest height of its lowest point
// above the floor, and the largest difference in its extents along and
// across the travel and upward, in mm.
type OloidRoll struct {
	Phases int     `json:"phases"`
	Height float64 `json:"height"`
	Extent float64 `json:"extent"`
}

// OloidJoint is the halves' joint, in mm. Pin and Depth are the pins'
// diameter and the holes' depth, Fitted whether they follow the size; Hole
// is a hole's least width, Length the pins', Holes the holes' centers along
// x on the cut. Wall is the narrowest wall beside a hole. Seam is the
// largest distance between the two rims' matching points. Step is the
// largest step the pins' play allows across the contact lines in the cut,
// and Edge along C1's arc. CutArea is a half's face on the bed. Copies is
// how many times the file is printed for a whole oloid.
type OloidJoint struct {
	Pin     float64    `json:"pin"`
	Depth   float64    `json:"depth"`
	Fitted  bool       `json:"fitted"`
	Hole    float64    `json:"hole"`
	Length  float64    `json:"length"`
	Holes   [2]float64 `json:"holes"`
	Wall    float64    `json:"wall"`
	Seam    float64    `json:"seam"`
	Step    float64    `json:"step"`
	Edge    float64    `json:"edge"`
	CutArea float64    `json:"cutArea"`
	Copies  int        `json:"copies"`
}

// OloidPlacement carries an object of the file to the body's frame: ToBody
// is a 3MF transform (a row vector times the matrix's three rows, then the
// translation) on the object's own coordinates. An object named twice is
// printed twice.
type OloidPlacement struct {
	Object string      `json:"object"`
	Role   string      `json:"role"`
	ToBody [12]float64 `json:"toBody"`
}

// OloidAssembly is the halves' record in their file (tg:assembly).
type OloidAssembly struct {
	Body     string           `json:"body"`
	Frame    string           `json:"frame"`
	Radius   float64          `json:"radius"`
	Copies   int              `json:"copies"`
	Parts    []OloidPlacement `json:"parts"`
	Marks    []OloidMark      `json:"marks"`
	Evidence string           `json:"evidence"`
}

// OloidRecord is one piece's record in its file (tg:source).
type OloidRecord struct {
	Body     string      `json:"body"`
	Frame    string      `json:"frame"`
	Radius   float64     `json:"radius"`
	Rest     float64     `json:"rest"`
	ToBody   [12]float64 `json:"toBody"`
	Marks    []OloidMark `json:"marks"`
	Evidence string      `json:"evidence"`
}

const (
	oloidFrame    = "C1 in z = 0 about (-r/2, 0, 0), C2 in y = 0 about (r/2, 0, 0), millimeters"
	oloidEvidence = "Contact, seam and clearances computed from the mesh; not observed on a print."
)

// OloidStats count the work done.
type OloidStats struct {
	Triangles    int     `json:"triangles"`
	PairTests    int     `json:"pairTests"`
	PackageBytes int     `json:"packageBytes"`
	Milliseconds float64 `json:"milliseconds"`
	Memory       uint64  `json:"memory"`
}

// The pieces of the drawn meshes, as each triangle's part.
const (
	OloidPartSurface = iota
	OloidPartOther
	OloidPartPin
	OloidPartSupported
)

// OloidSolid is a prepared print and its report.
type OloidSolid struct {
	Validated  bool              `json:"validated"`
	Checks     []CheckItem       `json:"checks"`
	Dimensions [3]float64        `json:"dimensions"`
	Surface    OloidSurface      `json:"surface"`
	Roll       OloidRoll         `json:"roll"`
	Track      OloidTrack        `json:"track"`
	Joint      *OloidJoint       `json:"joint,omitempty"`
	Settings   OloidSolidRequest `json:"settings"`
	Stats      OloidStats        `json:"stats"`
	// Solid is what the file holds, on the bed and centered there; Together
	// the assembled body in its own frame. Parts and TogetherParts name each
	// triangle's piece; Package is the 3MF.
	Solid         *Mesh   `json:"-"`
	Parts         []int32 `json:"-"`
	Together      *Mesh   `json:"-"`
	TogetherParts []int32 `json:"-"`
	Package       []byte  `json:"-"`

	// What the package holds: the halves' objects, and each object's way
	// back to the body's frame.
	objects []Object3MF
	toBody  []OloidPlacement
}

// ParseOloidSolidRequest reads a request strictly.
func ParseOloidSolidRequest(data []byte) (OloidSolidRequest, error) {
	var q OloidSolidRequest
	if len(data) > MaxOloidRequestBytes {
		return q, fmt.Errorf("the oloid's print settings are too large: at most %s bytes", grouped(MaxOloidRequestBytes))
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&q); err != nil {
		return q, fmt.Errorf("the oloid's print settings cannot be read: %w", err)
	}
	if d.More() {
		return q, errors.New("the oloid's print settings must be one set of settings")
	}
	if q.Version != OloidSettingsVersion {
		return q, &FieldError{"version", fmt.Sprintf("Oloid print settings version %d is not supported; this version reads version %d.", q.Version, OloidSettingsVersion)}
	}
	return q, nil
}

// atLeast is v to three digits, rounded up and written out, so that a refusal
// asking for at least that much accepts it.
func atLeast(v float64) string {
	places := 2 - int(math.Floor(math.Log10(v)))
	up, _ := strconv.ParseFloat(strconv.FormatFloat(v, 'f', places, 64), 64)
	if up < v {
		up, _ = strconv.ParseFloat(strconv.FormatFloat(up+math.Pow(10, float64(-places)), 'f', places, 64), 64)
	}
	return strconv.FormatFloat(up, 'f', -1, 64)
}

func (q *OloidSolidRequest) validate() error {
	if err := q.Source.Validate("source."); err != nil {
		var fe *oloid.FieldError
		if errors.As(err, &fe) {
			return &FieldError{fe.Field, fe.Message}
		}
		return err
	}
	in := func(v, lo, hi float64) bool { return v >= lo && v <= hi }
	switch {
	case !(q.Radius > 0 && q.Radius <= maxOloidRadius):
		return &FieldError{"radius", fmt.Sprintf("Circle radius must be above 0 and at most %s mm.", grouped(maxOloidRadius))}
	case !in(q.Tolerance, minOloidTolerance, maxOloidTolerance):
		return &FieldError{"tolerance", fmt.Sprintf("Surface tolerance must be %s to %s mm.", grouped(minOloidTolerance), grouped(maxOloidTolerance))}
	case q.Tolerance < minOloidShare*q.Radius:
		return &FieldError{"tolerance", fmt.Sprintf("Surface tolerance must be at least %s mm for circles this large, a ten-millionth of their radius.", atLeast(minOloidShare*q.Radius))}
	case q.Strategy != OloidHalves && q.Strategy != OloidWhole:
		return &FieldError{"strategy", "Print two halves or one piece."}
	}
	if q.Strategy == OloidWhole {
		if q.Rest != OloidRestSeam && q.Rest != OloidRestMiddle {
			return &FieldError{"rest", "Rest the piece on a line between two sheets or in the middle of one."}
		}
		if !in(q.Support, 0, 90) {
			return &FieldError{"support", "Support angle must be 0 to 90 degrees."}
		}
	} else {
		if !in(q.Fit, 0, maxOloidFit) {
			return &FieldError{"fit", fmt.Sprintf("Pin clearance must be 0 to %s mm.", grouped(maxOloidFit))}
		}
		if p := q.Pins; p != nil {
			if !(p.Diameter > 0 && p.Diameter <= maxOloidPin) {
				return &FieldError{"pins.diameter", fmt.Sprintf("Pin diameter must be above 0 and at most %s mm.", grouped(maxOloidPin))}
			}
			if !(p.Depth > oloidEndGap && p.Depth <= maxOloidPin) {
				return &FieldError{"pins.depth", fmt.Sprintf("Hole depth must be above %s and at most %s mm.", grouped(oloidEndGap), grouped(maxOloidPin))}
			}
		}
	}
	return q.Profile.Validate()
}

// BuildOloidSolid prepares the print: the inscribed body, the halves and
// pins or the posed piece, their checks, the marks on the track and the
// package. A refusal names its field; a print failing a required check is
// still built and written, not validated.
func BuildOloidSolid(q OloidSolidRequest) (*OloidSolid, error) {
	start := time.Now()
	if err := q.validate(); err != nil {
		return nil, err
	}
	lim := oloidCheck
	s := &OloidSolid{Settings: q}
	r := q.Radius
	arcs, body, gap, err := oloidBody(r, q.Tolerance)
	if err != nil {
		return nil, err
	}
	m := oloid.Measures(oloid.DefaultPanels)
	whole := shape(body)
	s.Surface = OloidSurface{Samples: arcs.n, Gap: gap, Area: whole.Area, Volume: whole.Volume,
		AnalyticArea: m.Area * r * r, AnalyticVolume: m.Volume * r * r * r}
	roll := oloid.NewRoll(oloid.DefaultPanels)
	s.Track = OloidTrack{Marks: []OloidMark{}, FacetLimit: q.Profile.LayerHeight / 4}

	if q.Strategy == OloidHalves {
		err = s.halves(arcs, lim)
	} else {
		err = s.whole(body, roll, lim)
	}
	if err != nil {
		return nil, err
	}
	s.Track.Marks = append(s.Track.Marks, facetMarks(body, r, gap, arcs.n, s.Track.FacetLimit)...)
	s.Roll = rollOf(s.Together, r, roll)
	s.addFidelity()

	s.Validated = true
	for _, c := range s.Checks {
		if c.Required && c.Status != StatusPass {
			s.Validated = false
		}
	}
	if err := s.write(lim); err != nil {
		return nil, err
	}
	s.Stats.Triangles = len(s.Solid.T) / 3
	s.Stats.PackageBytes = len(s.Package)
	s.Stats.Milliseconds = ms(time.Since(start))
	return s, nil
}

func (s *OloidSolid) check(c CheckItem) { s.Checks = append(s.Checks, c) }

// solidItem is a part's closed-solid check.
func (s *OloidSolid) solidItem(what string, rep Report) {
	c := CheckItem{ID: "solid", Label: "Closed solid", Required: true, Evidence: Measured, Status: pass(rep.Valid()),
		Detail: fmt.Sprintf("%s: %s triangles, closed %v, outward %v, %d crossing and %d touching pairs", what,
			grouped(float64(s.Stats.Triangles)), rep.Closed, rep.Oriented, rep.SelfIntersections, rep.Touching)}
	if rep.Unresolved {
		c.Status = StatusUnresolved
	}
	s.check(c)
}

// addFidelity reports the surface and its roll.
func (s *OloidSolid) addFidelity() {
	q, f := s.Settings, s.Surface
	s.check(CheckItem{ID: "surface", Label: "Rolling surface", Required: true, Evidence: Conservative, Status: pass(f.Gap <= q.Tolerance), Value: f.Gap, Limit: q.Tolerance,
		Detail: fmt.Sprintf("flat facets with every corner on the two circles; the true surface stands at most %s mm outside them, and the volume is %s%% under", mm(f.Gap), mm(100*(1-f.Volume/f.AnalyticVolume)))})
	s.check(CheckItem{ID: "roll", Label: "Rolls on the floor", Required: true, Evidence: Measured, Status: pass(s.Roll.Height <= q.Tolerance && s.Roll.Extent <= q.Tolerance),
		Value: s.Roll.Height, Limit: q.Tolerance,
		Detail: fmt.Sprintf("posed at %d phases of the roll, the mesh rests within %s mm of the floor and its extents within %s mm of the true body's", s.Roll.Phases, mm(s.Roll.Height), mm(s.Roll.Extent))})
	n := 0
	for _, m := range s.Track.Marks {
		if m.Kind == OloidMarkFacets {
			n++
		}
	}
	c := CheckItem{ID: "facets", Label: "Facets against layers", Evidence: Measured, Status: StatusPass, Value: f.Gap, Limit: s.Track.FacetLimit,
		Detail: fmt.Sprintf("the facets stay within a quarter of the %s mm layer, so the layers' own steps hide them", mm(q.Profile.LayerHeight))}
	if f.Gap > s.Track.FacetLimit {
		c.Status = StatusWarn
		c.Detail = fmt.Sprintf("every contact line stays within a quarter of the %s mm layer, but the edges along the two circles are cut up to %s mm inside the true ones", mm(q.Profile.LayerHeight), mm(f.Gap))
		if n > 0 {
			c.Detail = fmt.Sprintf("%d stretches of the track are flatter than the true surface by more than a quarter of the %s mm layer", n, mm(q.Profile.LayerHeight))
		}
		c.Hint = fmt.Sprintf("Set the surface tolerance to %s mm or less.", mm(s.Track.FacetLimit))
	}
	s.check(c)
}

func (s *OloidSolid) envelope(hint string) {
	env, d := s.Settings.Profile.Envelope, s.Dimensions
	fits := d[0] <= env[0] && d[1] <= env[1] && d[2] <= env[2]
	s.check(CheckItem{ID: "envelope", Label: "Build volume", Required: true, Evidence: Measured, Status: pass(fits),
		Value: math.Max(d[0], math.Max(d[1], d[2])), Limit: math.Min(env[0], math.Min(env[1], env[2])),
		Detail: fmt.Sprintf("%s × %s × %s mm on the bed", mm(d[0]), mm(d[1]), mm(d[2])), Hint: hintIf(!fits, hint)})
}

// write writes the package.
func (s *OloidSolid) write(lim Limits) error {
	settings, err := json.Marshal(s.Settings)
	if err != nil {
		return err
	}
	env := s.Settings.Profile.Envelope
	at := [2]float64{env[0] / 2, env[1] / 2}
	var w bytes.Buffer
	if s.Settings.Strategy == OloidWhole {
		rec, err := json.Marshal(OloidRecord{Body: "oloid", Frame: oloidFrame, Radius: s.Settings.Radius, Rest: s.restPhi(),
			ToBody: s.toBody[0].ToBody, Marks: s.Track.Marks, Evidence: oloidEvidence})
		if err != nil {
			return err
		}
		if err := Write3MF(&w, s.Solid, PackageInfo{Title: "Oloid, one piece", Settings: settings, Source: rec, Translate: at}, lim); err != nil {
			return err
		}
	} else {
		rec, err := json.Marshal(OloidAssembly{Body: "oloid", Frame: oloidFrame, Radius: s.Settings.Radius, Copies: s.Joint.Copies,
			Parts: s.toBody, Marks: s.Track.Marks, Evidence: oloidEvidence})
		if err != nil {
			return err
		}
		for k := range s.objects {
			s.objects[k].Translate[0] += at[0]
			s.objects[k].Translate[1] += at[1]
		}
		if err := Write3MFObjects(&w, s.objects, PackageInfo{Title: "Oloid, two halves and two pins", Settings: settings}, rec, lim); err != nil {
			return err
		}
	}
	s.Package = w.Bytes()
	return nil
}
