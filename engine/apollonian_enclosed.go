package engine

import "math"

// An inversive view that one circle holds (#777; docs/mathematics.md,
// Printable planar reliefs): with its pole strictly inside a circle of the
// packing, that circle's image holds every other's, as the enclosing circle
// holds the packing. A print needs such a rim; the notebook's own view is
// unbounded, and asks for a window instead.

// enclosedMargin is how far inside its circle a pole must lie, as a share of
// the terms its place is read from: nearer, rounding decides which side it is
// on.
const enclosedMargin = 1e-9

// ComputeEnclosedGarden is the packing under q's inversion, all of it, and the
// index of the circle whose image holds the rest. The minimum radius is a share
// of that image's radius, as it is of the enclosing circle's without a view. So
// the inversion's own radius, which only sizes the picture, never changes which
// circles there are. The window, the kept circle and the glide are not read.
//
// It refuses, under inversion, a pole on a circle, whose image is a line, and
// one in a gap that no circle of q's generations fills.
func ComputeEnclosedGarden(q GardenRequest) (GardenResult, int, error) {
	none := GardenResult{}
	if q.Inversion == nil {
		return none, -1, fieldErr("inversion", "choose an inversion, or draw the packing itself")
	}
	q.Glide, q.Keep = nil, nil
	q.Window = &GardenWindow{XMin: -1, XMax: 1, YMin: -1, YMax: 1}
	s, err := q.spec()
	if err != nil {
		return none, -1, err
	}
	if err := q.validate(s); err != nil {
		return none, -1, err
	}
	held, err := q.holder(s)
	if err != nil {
		return none, -1, err
	}
	v := *q.Inversion
	k := s.coScale()

	// The packing about the pole at the size that gives that circle's image
	// radius 1, then each image at the size asked for.
	at := &gardenView{px: v.X, py: v.Y}
	phi, _ := at.phi(held)
	sized := q
	sized.Inversion = &GardenInversion{X: v.X, Y: v.Y, Radius: math.Sqrt(-phi.c0)}
	rim := held.image(v.X, v.Y, -phi.c0)
	x, y := rim[1]/rim[0], rim[2]/rim[0]
	sized.Window = &GardenWindow{XMin: x - 1, XMax: x + 1, YMin: y - 1, YMax: y + 1}
	var images []float64
	index := -1
	r, err := growGarden(sized, s, gardenLimits{GardenMaxConfigurations}, func(c gardenCircle, co qr) {
		w := s.toACC(c, co, k)
		if w == held {
			index = len(images) / 4
		}
		im := w.image(v.X, v.Y, v.Radius*v.Radius)
		images = append(images, im[:]...)
	})
	if err != nil {
		return none, -1, err
	}
	if index < 0 {
		return none, -1, fieldErr("inversion", "the circle that holds the rest lies past the circle limit: raise it, or move the pole")
	}
	r.Image = images
	return r, index, nil
}

// holder is the circle of q's packing, of spec s, that holds the pole of its
// inversion at rest, or why none does. The pole alone decides, not the window,
// the minimum radius or a glide.
func (q GardenRequest) holder(s *gardenSpec) (acc, error) {
	v := *q.Inversion
	k := s.coScale()
	// From the packing itself: only the gaps that reach the pole are filled,
	// however small their circles.
	near := q
	near.Inversion, near.Glide, near.Keep = nil, nil, nil
	near.MinRadius, near.MaxCircles = math.SmallestNonzeroFloat64, GardenMaxCircles
	near.Window = &GardenWindow{XMin: v.X, XMax: v.X, YMin: v.Y, YMax: v.Y}
	at := &gardenView{px: v.X, py: v.Y}
	found, on := false, false
	var held acc
	if _, err := growGarden(near, s, gardenLimits{GardenMaxConfigurations}, func(c gardenCircle, co qr) {
		w := s.toACC(c, co, k)
		switch phi, size := at.phi(w); {
		case math.Abs(phi.c0) <= enclosedMargin*size:
			on = true
		case phi.c0 < 0:
			found, held = true, w
		}
	}); err != nil {
		return acc{}, err
	}
	switch {
	case on:
		return acc{}, fieldErr("inversion", "the pole lies on a circle, which the inversion opens into a line, so no circle holds the rest: move the pole inside a circle")
	case !found:
		return acc{}, fieldErr("inversion", "the pole lies in a gap that no circle of these generations fills, so no circle holds the rest: move the pole inside a circle, or add generations")
	}
	return held, nil
}
