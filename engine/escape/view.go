package escape

import (
	"fmt"
	"math"

	"tangentgarden/engine"
)

// Admission limits. They bound work and storage; they are not accuracy
// claims. A view computed in interlaced levels holds at most MaxSamples, a
// film frame of 1920 × 1080; a still computed in row bands may reach
// maxSide on each side, with at most MaxSamples in each band.
const (
	MaxSamples = 1920 * 1080
	maxSide    = 4096
	// MaxContourSide is a contour view's side (physical/fractal.go): a
	// view held whole as one field of float64s, every sample final, never
	// drawn. At 16,384 a side a relief's contour took 2.4 GiB of
	// WebAssembly's 4 GiB; twice that side would need four times as much.
	MaxContourSide = 16384
	maxCenter      = 4
	maxSpan        = 16
	// floorFactor is how many units in the last place one pixel spans, at
	// least, at the view's largest coordinate magnitude (and never below
	// magnitude 1, which every orbit reaches after a step with |c| near 1).
	floorFactor = 1024
)

// View is a rectangle of Width × Height square pixels, Span wide, about
// Center. Sample (i, j) is the center of column i from the left and row j
// from the top: the imaginary part decreases down the rows.
type View struct {
	Center engine.Vec `json:"center"`
	Span   float64    `json:"span"`
	Width  int        `json:"width"`
	Height int        `json:"height"`
}

// Spacing is the pixel side, Span / Width.
func (v View) Spacing() float64 { return v.Span / float64(v.Width) }

// Point is sample (i, j)'s pixel center, computed from the global indices
// so it does not depend on tiling: x + (i + ½ − W/2)·d, y − (j + ½ − H/2)·d.
// The offsets are exact, so a view centered on the real axis is exactly
// conjugation-symmetric.
func (v View) Point(i, j int) (float64, float64) {
	d := v.Spacing()
	ox := float64(2*i+1-v.Width) * 0.5
	oy := float64(2*j+1-v.Height) * 0.5
	return v.Center.X + ox*d, v.Center.Y - oy*d
}

// Magnitude bounds the view's coordinate magnitudes.
func (v View) Magnitude() float64 {
	d := v.Spacing()
	return math.Max(math.Abs(v.Center.X)+float64(v.Width)*d/2, math.Abs(v.Center.Y)+float64(v.Height)*d/2)
}

// Floor is the least admitted pixel spacing: 2¹⁰ units in the last place
// of the larger of the view's coordinate magnitude and 1. At the floor,
// adjacent centers are distinct and evenly spaced to 2⁻¹⁰ of a pixel.
func (v View) Floor() float64 {
	// Without a span, the limit as the span shrinks: the center's magnitude.
	m := math.Max(math.Abs(v.Center.X), math.Abs(v.Center.Y))
	if v.Width > 0 && v.Span > 0 && finite(v.Span) {
		m = v.Magnitude()
	}
	return floorFactor * ulp(math.Max(m, 1))
}

// ulp is the spacing of float64 values in [2^(e−1), 2^e) containing m.
func ulp(m float64) float64 {
	_, exp := math.Frexp(m)
	return math.Ldexp(1, exp-53)
}

// Validate refuses a view outside the admission limits, naming the field.
func (v View) Validate() error { return v.validate(maxSide, MaxSamples) }

// ValidateBand refuses a view computed in row bands outside the admission
// limits: up to 4,096 samples a side, whatever its total.
func (v View) ValidateBand() error { return v.validate(maxSide, maxSide*maxSide) }

// ValidateContour refuses a contour view outside the admission limits: up
// to MaxContourSide samples a side.
func (v View) ValidateContour() error {
	return v.validate(MaxContourSide, MaxContourSide*MaxContourSide)
}

// validate admits at most side samples a side and most in all.
func (v View) validate(side, most int) error {
	if !finite(v.Center.X) || math.Abs(v.Center.X) > maxCenter {
		return fieldErr("view.center.x", "Enter a center within ±%d.", maxCenter)
	}
	if !finite(v.Center.Y) || math.Abs(v.Center.Y) > maxCenter {
		return fieldErr("view.center.y", "Enter a center within ±%d.", maxCenter)
	}
	if v.Width < 1 || v.Width > side {
		return fieldErr("view.width", "Enter a width from 1 to %d samples.", side)
	}
	if v.Height < 1 || v.Height > side {
		return fieldErr("view.height", "Enter a height from 1 to %d samples.", side)
	}
	if v.Width*v.Height > most {
		return fieldErr("view.height", "A view holds at most %d samples.", most)
	}
	if !finite(v.Span) || v.Span <= 0 || v.Span > maxSpan {
		return fieldErr("view.span", "Enter a span above 0 and at most %d.", maxSpan)
	}
	if v.Spacing() < v.Floor() {
		return fieldErr("view.span", "This zoom passes float64's precision floor: adjacent samples would no longer be distinct.")
	}
	return nil
}

func fieldErr(field, format string, args ...any) error {
	return &engine.FieldError{Field: field, Message: fmt.Sprintf(format, args...)}
}

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }
