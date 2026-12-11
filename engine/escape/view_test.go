package escape

import (
	"errors"
	"math"
	"testing"

	"tangentgarden/engine"
)

// Samples are pixel centers, from the global indices: column 0 at the
// left, row 0 at the top, so the imaginary part decreases down the rows.
func TestPointIsThePixelCenter(t *testing.T) {
	v := View{Center: engine.Vec{X: 1, Y: -1}, Span: 4, Width: 4, Height: 2}
	cases := []struct {
		i, j int
		x, y float64
	}{
		{0, 0, -0.5, -0.5},
		{3, 0, 2.5, -0.5},
		{0, 1, -0.5, -1.5},
		{3, 1, 2.5, -1.5},
	}
	for _, c := range cases {
		x, y := v.Point(c.i, c.j)
		if x != c.x || y != c.y {
			t.Errorf("Point(%d, %d) = (%v, %v), want (%v, %v)", c.i, c.j, x, y, c.x, c.y)
		}
	}
	// An odd count puts the middle sample on the center exactly.
	odd := View{Center: engine.Vec{X: 0.3, Y: 0.7}, Span: 0.9, Width: 9, Height: 5}
	if x, y := odd.Point(4, 2); x != 0.3 || y != 0.7 {
		t.Errorf("middle of an odd view = (%v, %v), want the center", x, y)
	}
	// The outer centers lie half a pixel inside the edges.
	if x, _ := odd.Point(0, 0); math.Abs(x-(0.3-0.45+0.05)) > 1e-15 {
		t.Errorf("first column at %v, want half a pixel inside the left edge", x)
	}
}

// A view centered on the real axis is conjugation-symmetric bit for bit,
// whatever the row count's parity, and one centered at the origin is
// symmetric under z → −z.
func TestViewSymmetry(t *testing.T) {
	for _, h := range []int{6, 7} {
		v := View{Center: engine.Vec{X: -0.75, Y: 0}, Span: 3, Width: 11, Height: h}
		for j := 0; j < h; j++ {
			for i := 0; i < v.Width; i++ {
				x1, y1 := v.Point(i, j)
				x2, y2 := v.Point(i, h-1-j)
				if x1 != x2 || y1 != -y2 {
					t.Fatalf("H=%d: rows %d and %d are not conjugate: (%v,%v) (%v,%v)", h, j, h-1-j, x1, y1, x2, y2)
				}
			}
		}
	}
	v := View{Span: 3.3, Width: 10, Height: 7}
	for j := 0; j < v.Height; j++ {
		for i := 0; i < v.Width; i++ {
			x1, y1 := v.Point(i, j)
			x2, y2 := v.Point(v.Width-1-i, v.Height-1-j)
			if x1 != -x2 || y1 != -y2 {
				t.Fatalf("(%d,%d) is not the negative of its opposite", i, j)
			}
		}
	}
}

// The precision floor: a spacing at the floor is admitted and keeps
// adjacent centers distinct, in order and evenly spaced to 2⁻¹⁰ of the
// spacing; half the floor is refused on the span.
func TestPrecisionFloor(t *testing.T) {
	for _, center := range []engine.Vec{{X: 0, Y: 0}, {X: -0.75, Y: 0.1}, {X: 1.9, Y: -1.2}, {X: -3.9, Y: 3.5}} {
		for _, w := range []int{64, 1024} {
			v := View{Center: center, Width: w, Height: w / 2}
			v.Span = v.Floor() * float64(w)
			if err := v.Validate(); err != nil {
				t.Fatalf("%v at the floor refused: %v", center, err)
			}
			d := v.Span / float64(w)
			for i := 1; i < w; i++ {
				x0, _ := v.Point(i-1, 0)
				x1, _ := v.Point(i, 0)
				if !(x1 > x0) || math.Abs((x1-x0)-d) > d/1024 {
					t.Fatalf("%v: columns %d and %d are %v apart, want %v within 2⁻¹⁰", center, i-1, i, x1-x0, d)
				}
			}
			for j := 1; j < v.Height; j++ {
				_, y0 := v.Point(0, j-1)
				_, y1 := v.Point(0, j)
				if !(y0 > y1) || math.Abs((y0-y1)-d) > d/1024 {
					t.Fatalf("%v: rows %d and %d are %v apart, want %v within 2⁻¹⁰", center, j-1, j, y0-y1, d)
				}
			}
			below := v
			below.Span = v.Span / 2
			assertField(t, below.Validate(), "view.span")
		}
	}
	// The floor grows with the coordinates' magnitude.
	near := View{Center: engine.Vec{X: 0.1}, Width: 100, Height: 100}
	far := View{Center: engine.Vec{X: 3.5}, Width: 100, Height: 100}
	if !(far.Floor() > near.Floor()) {
		t.Errorf("floor at 3.5 (%v) should exceed the floor at 0.1 (%v)", far.Floor(), near.Floor())
	}
}

func TestViewAdmission(t *testing.T) {
	ok := View{Center: engine.Vec{X: -0.5}, Span: 3, Width: 640, Height: 480}
	if err := ok.Validate(); err != nil {
		t.Fatalf("ordinary view refused: %v", err)
	}
	cases := []struct {
		name  string
		edit  func(*View)
		field string
	}{
		{"nonfinite x", func(v *View) { v.Center.X = math.NaN() }, "view.center.x"},
		{"infinite y", func(v *View) { v.Center.Y = math.Inf(1) }, "view.center.y"},
		{"far center", func(v *View) { v.Center.X = 4.5 }, "view.center.x"},
		{"zero span", func(v *View) { v.Span = 0 }, "view.span"},
		{"nonfinite span", func(v *View) { v.Span = math.NaN() }, "view.span"},
		{"wide span", func(v *View) { v.Span = 17 }, "view.span"},
		{"no width", func(v *View) { v.Width = 0 }, "view.width"},
		{"no height", func(v *View) { v.Height = -1 }, "view.height"},
		{"too many samples", func(v *View) { v.Width, v.Height = 1921, 1080 }, "view.height"},
	}
	for _, c := range cases {
		v := ok
		c.edit(&v)
		assertField(t, v.Validate(), c.field)
	}
	// A film frame of 1920 × 1080 is the largest view.
	exact := View{Span: 3, Width: 1920, Height: 1080}
	if err := exact.Validate(); err != nil {
		t.Errorf("2,073,600 samples refused: %v", err)
	}
}

func assertField(t *testing.T, err error, field string) {
	t.Helper()
	var named *engine.FieldError
	if !errors.As(err, &named) {
		t.Fatalf("want a refusal of %s, got %v", field, err)
	}
	if named.Field != field {
		t.Fatalf("refusal names %s (%q), want %s", named.Field, named.Message, field)
	}
}

// A contour view (physical/fractal.go) may reach MaxContourSide on each
// side, as a still's bands reach 4,096; it keeps every other admission
// limit, the precision floor included.
func TestContourViewAdmission(t *testing.T) {
	v := View{Span: 3, Width: MaxContourSide, Height: MaxContourSide}
	if err := v.ValidateContour(); err != nil {
		t.Fatalf("%d a side refused: %v", MaxContourSide, err)
	}
	if MaxContourSide != 16384 {
		t.Errorf("contour side %d", MaxContourSide)
	}
	if err := v.ValidateBand(); err == nil {
		t.Errorf("a band admitted %d a side", MaxContourSide)
	}
	wide := v
	wide.Width++
	assertField(t, wide.ValidateContour(), "view.width")
	tall := v
	tall.Height++
	assertField(t, tall.ValidateContour(), "view.height")
	deep := v
	deep.Span = 1e-10
	assertField(t, deep.ValidateContour(), "view.span")
}
