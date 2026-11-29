package engine4

import "math"

// ProjectedCircle is a complete weave source in space: the exact circle
// that is the stereographic image of its rotated 4D circle, as
// Center + Radius (cos θ U + sin θ V), with Normal = U × V. θ increases
// with the source's own parameter t, and θ = 0 is t = 0.
type ProjectedCircle struct {
	ID, Role     string
	Center, U, V Vec3
	Normal       Vec3
	Radius       float64
}

func (a Vec3) sub(b Vec3) Vec3    { return Vec3{a[0] - b[0], a[1] - b[1], a[2] - b[2]} }
func (a Vec3) dot(b Vec3) float64 { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }
func (a Vec3) cross(b Vec3) Vec3 {
	return Vec3{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
}
func (a Vec3) norm() float64 { return math.Sqrt(a.dot(a)) }

// WeaveCircles returns the complete source circles of a stereographic weave
// (mode "stereo"), each as its exact image in space, for consumers outside
// the engine such as printable linked fibers (physical/path.go). The request is
// validated as the weave validates it. A source the window clips, touches
// or removes has no complete image in the window; its ID is returned in
// clipped instead, in source order. A collapsed latitude's circle is
// returned once, with role "collapsed".
func WeaveCircles(q Request) (circles []ProjectedCircle, clipped []string, err error) {
	if q.Mode != "stereo" {
		return nil, nil, fieldErr("mode", "choose the stereographic loom: base-sphere fibers are not a printable source")
	}
	if _, err := weave(q, Result{}); err != nil {
		return nil, nil, err
	}
	w := *q.Weave
	k := (q.Clip*q.Clip - 1) / (q.Clip*q.Clip + 1)
	project := func(v Vec4) Vec3 { return Vec3{v[0] / (1 - v[3]), v[1] / (1 - v[3]), v[2] / (1 - v[3])} }
	for i, alpha := range weaveLatitudes(w.Alpha, w.Spread, q.Count) {
		for _, s := range weaveSources(i, alpha, w.Family, q.Curves) {
			s.c, s.a, s.b = rotate(s.c, q.Angles), rotate(s.a, q.Angles), rotate(s.b, q.Angles)
			// The weave's own classification: complete when the circle's
			// highest q_w is inside the window, tangency included.
			if s.c[3]+math.Hypot(s.a[3], s.b[3]) > k+weaveTolerance {
				clipped = append(clipped, s.id)
				continue
			}
			// Three images a third of a turn apart fix the circle; its
			// center is their circumcenter.
			p0, p1, p2 := project(s.at(0)), project(s.at(2*math.Pi/3)), project(s.at(4*math.Pi/3))
			a, b := p0.sub(p2), p1.sub(p2)
			n := a.cross(b)
			n2 := n.dot(n)
			aa, bb := a.dot(a), b.dot(b)
			w := Vec3{bb*a[0] - aa*b[0], bb*a[1] - aa*b[1], bb*a[2] - aa*b[2]}.cross(n)
			center := Vec3{p2[0] - w[0]/(2*n2), p2[1] - w[1]/(2*n2), p2[2] - w[2]/(2*n2)}
			u := p0.sub(center)
			radius := u.norm()
			u = Vec3{u[0] / radius, u[1] / radius, u[2] / radius}
			nn := math.Sqrt(n2)
			normal := Vec3{n[0] / nn, n[1] / nn, n[2] / nn}
			circles = append(circles, ProjectedCircle{ID: s.id, Role: s.role, Center: center, U: u, V: normal.cross(u), Normal: normal, Radius: radius})
		}
	}
	return circles, clipped, nil
}
