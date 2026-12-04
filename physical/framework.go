package physical

import (
	"errors"
	"fmt"
	"math"

	"tangentgarden/engine4"
)

// #550 research: a sparse projected framework of a 4D dual pair, printed
// through the path builder as straight tubes.
//
// The source is a shadow request (engine4.ProjectedFramework): the study's
// own rotation and projection, never its camera. Each member is a source
// segment, and the joints are exactly the pairs that meet in four
// dimensions; the page cannot add one. What the projection adds is kept
// apart:
//
//   - its exact coincidences, from the engine, by source ID;
//   - crossings at the tube's scale: unjoined members within the clearance.
//     Crossings "refuse" leaves them failing the clearance check;
//     "join" joins those whose tubes truly overlap with a neck the profile
//     holds, as manufactured joints listed apart from the source's. A near
//     miss cannot be joined honestly and still fails;
//   - junctions: members joined at a point must part within half their
//     arms' length, so a fold of the shadow is not hidden in a joint.
//
// Rest "hull" turns the shadow so the facet of its convex hull holding the
// most edge length lies on the bed; "study" keeps the world frame, z up.

// FrameworkSource is a framework's source and its policies.
type FrameworkSource struct {
	Shadow    engine4.Request `json:"shadow"`
	Members   string          `json:"members"`
	Crossings string          `json:"crossings"`
	Rest      string          `json:"rest,omitempty"`
}

// FrameworkPair is two members by index among the members kept, with
// their IDs.
type FrameworkPair struct {
	Members [2]int    `json:"members"`
	IDs     [2]string `json:"ids"`
}

// FrameworkJoint is a source joint: two members meeting in 4D at Point.
type FrameworkJoint struct {
	FrameworkPair
	Point string `json:"point"`
}

// FrameworkCrossing is a pair the shadow brought within the clearance:
// "crossing" when the tubes overlap (centerlines nearer than a diameter),
// "near" otherwise; At and Distance in millimeters, between centerlines.
type FrameworkCrossing struct {
	FrameworkPair
	Kind     string     `json:"kind"`
	At       [3]float64 `json:"at"`
	Distance float64    `json:"distance"`
}

// FrameworkCoincidence is one of the engine's exact coincidences, in
// millimeters, with the members' IDs.
type FrameworkCoincidence struct {
	Kind    string     `json:"kind"`
	IDs     []string   `json:"ids"`
	Points  []string   `json:"points,omitempty"`
	At      [3]float64 `json:"at"`
	Members []int      `json:"members"`
}

// FrameworkReport is a framework's provenance and what the shadow added.
type FrameworkReport struct {
	Source       int                    `json:"source"`
	Object       string                 `json:"object"`
	Projection   string                 `json:"projection"`
	Distance     float64                `json:"distance,omitempty"`
	Angles       [6]float64             `json:"angles"`
	Show         string                 `json:"show"`
	Crossings    []FrameworkCrossing    `json:"crossings"`
	Policy       string                 `json:"policy"`
	Rest         string                 `json:"rest"`
	Rotation     [3][3]float64          `json:"rotation"`
	Joints       []FrameworkJoint       `json:"joints"`
	Manufactured []FrameworkCrossing    `json:"manufactured"`
	Coincidences []FrameworkCoincidence `json:"coincidences"`
	// Junction is the least angle between joined members' arms, radians,
	// and where.
	Junction struct {
		Angle   float64    `json:"angle"`
		At      [3]float64 `json:"at"`
		Members []int      `json:"members"`
	} `json:"junction"`
}

// frameworkPlan is a framework source as read: the engine's framework and
// the turn on the bed.
type frameworkPlan struct {
	source int
	src    FrameworkSource
	f      *engine4.Framework
	rot    [3][3]float64
}

func (p *frameworkPlan) turn(v engine4.Vec3) [3]float64 {
	var y [3]float64
	for i := range 3 {
		y[i] = p.rot[i][0]*v[0] + p.rot[i][1]*v[1] + p.rot[i][2]*v[2]
	}
	return y
}

// frameworkPaths reads a framework source into straight members.
func frameworkPaths(i int, src PathSource) ([]worldPath, error) {
	prefix := fmt.Sprintf("sources.%d.framework", i)
	fs := src.Framework
	if fs == nil {
		return nil, &FieldError{prefix, "Choose a 4D shadow to print as a framework."}
	}
	if fs.Crossings != "refuse" && fs.Crossings != "join" {
		return nil, &FieldError{prefix + ".crossings", "Refuse crossings the shadow makes, or join them as marked manufacturing joints."}
	}
	if fs.Rest != "" && fs.Rest != "study" && fs.Rest != "hull" {
		return nil, &FieldError{prefix + ".rest", "Keep the study's frame, or rest the framework on its hull."}
	}
	f, err := engine4.ProjectedFramework(fs.Shadow, fs.Members)
	if err != nil {
		var fe *engine4.FieldError
		if errors.As(err, &fe) {
			if fe.Field == "members" {
				return nil, &FieldError{prefix + ".members", fe.Message}
			}
			return nil, &FieldError{prefix + ".shadow." + fe.Field, fe.Message}
		}
		return nil, &FieldError{prefix, err.Error()}
	}
	for _, c := range f.Coincidences {
		if c.Kind == "point" {
			m := f.Members[c.Members[0]]
			return nil, &FieldError{prefix, fmt.Sprintf("%s is seen end on: its shadow is a point. Turn the 4D rotation or choose the perspective shadow.", m.Label)}
		}
	}
	plan := &frameworkPlan{source: i, src: *fs, f: f, rot: [3][3]float64{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}}
	if fs.Rest == "hull" {
		plan.rot = hullRest(f)
	}
	var out []worldPath
	for k, m := range f.Members {
		p := PathPolyline{ID: m.ID, Label: m.Label, Points: [][3]float64{plan.turn(m.Points[0]), plan.turn(m.Points[1])}}
		out = append(out, worldPath{id: m.ID, label: m.Label, source: i, poly: &p, frame: plan, index: k})
	}
	return out, nil
}

// hullRest is the turn that rests the shadow on the facet of its convex
// hull holding the most member length, ties to the larger facet. The hull
// is found by brute force over the distinct shadow points (at most 48).
func hullRest(f *engine4.Framework) [3][3]float64 {
	var pts []vec3
	seen := map[engine4.Vec3]bool{}
	for _, m := range f.Members {
		for _, p := range m.Points {
			if !seen[p] {
				seen[p] = true
				pts = append(pts, vec3(p))
			}
		}
	}
	c := vec3{}
	for _, p := range pts {
		c = c.add(p.mul(1 / float64(len(pts))))
	}
	eps := 1e-9 * f.Radius
	best, bestLen, bestCount := vec3{0, 0, -1}, -1., 0
	for i := range pts {
		for j := i + 1; j < len(pts); j++ {
			for k := j + 1; k < len(pts); k++ {
				n := pts[j].sub(pts[i]).cross(pts[k].sub(pts[i]))
				if n.norm() < eps*eps {
					continue
				}
				n = n.mul(1 / n.norm())
				d := n.dot(pts[i])
				if n.dot(c) > d {
					n, d = n.mul(-1), -d
				}
				outside, on := false, 0
				for _, p := range pts {
					switch v := n.dot(p) - d; {
					case v > eps:
						outside = true
					case v > -eps:
						on++
					}
				}
				if outside {
					continue
				}
				length := 0.
				for _, m := range f.Members {
					a, b := vec3(m.Points[0]), vec3(m.Points[1])
					if math.Abs(n.dot(a)-d) <= eps && math.Abs(n.dot(b)-d) <= eps {
						length += b.sub(a).norm()
					}
				}
				if length > bestLen+eps || math.Abs(length-bestLen) <= eps && on > bestCount {
					best, bestLen, bestCount = n, length, on
				}
			}
		}
	}
	return turnDown(best)
}

// frameworkJoints are the source joints of every framework among the kept
// members, by their indices.
func frameworkJoints(paths []worldPath) (joints []FrameworkJoint, plans []*frameworkPlan) {
	at := map[*frameworkPlan]map[int]int{}
	for g, w := range paths {
		if w.frame == nil {
			continue
		}
		if at[w.frame] == nil {
			at[w.frame] = map[int]int{}
			plans = append(plans, w.frame)
		}
		at[w.frame][w.index] = g
	}
	for _, p := range plans {
		for _, j := range p.f.Joints {
			a, okA := at[p][j.Members[0]]
			b, okB := at[p][j.Members[1]]
			if okA && okB {
				joints = append(joints, FrameworkJoint{FrameworkPair{[2]int{a, b}, [2]string{paths[a].id, paths[b].id}}, j.Point})
			}
		}
	}
	return joints, plans
}

// junctions measures, at every source joint, how far from the shared point
// the two members' tubes part by the clearance: each pair of arms at angle
// θ parts at (2r + c + e)/(2 sin(θ/2)), which must be within half the
// shorter arm. It returns the check and the least angle.
func junctions(ms []*member, paths []worldPath, joints []FrameworkJoint, r, c float64, rep *FrameworkReport, out *PathSolid) CheckItem {
	ci := CheckItem{ID: "junctions", Label: "Edges apart near their vertices", Required: true, Evidence: Exact, Status: StatusPass, Value: math.Inf(1), Limit: 0.5}
	rep.Junction.Angle = math.Pi
	// Where each source point's shadow lies, in millimeters: the members'
	// ends, which are source points.
	where := map[string]vec3{}
	for g, w := range paths {
		if w.frame != nil {
			m := w.frame.f.Members[w.index]
			where[m.Ends[0]], where[m.Ends[1]] = ms[g].p[0], ms[g].p[len(ms[g].p)-1]
		}
	}
	worst := ""
	for _, j := range joints {
		a, b := ms[j.Members[0]], ms[j.Members[1]]
		pa0, pa1, pb0, pb1 := a.p[0], a.p[len(a.p)-1], b.p[0], b.p[len(b.p)-1]
		// The arms leave the point the two meet at in 4D: its shadow, not
		// the closest points of shadows that may fold together.
		at, ok := where[j.Point]
		if !ok {
			_, _, x, y := closest3(pa0, pa1, pb0, pb1)
			at = x.add(y).mul(0.5)
		}
		arms := func(p, q vec3) (out []vec3) {
			for _, e := range []vec3{p, q} {
				if arm := e.sub(at); arm.norm() > 1e-9 {
					out = append(out, arm)
				}
			}
			return
		}
		e := a.err + b.err
		for _, g := range arms(pa0, pa1) {
			for _, h := range arms(pb0, pb1) {
				cos := math.Max(-1, math.Min(1, g.dot(h)/(g.norm()*h.norm())))
				theta := math.Acos(cos)
				if theta < rep.Junction.Angle {
					rep.Junction.Angle, rep.Junction.At, rep.Junction.Members = theta, at, []int{j.Members[0], j.Members[1]}
				}
				part := math.Inf(1)
				if s := math.Sin(theta / 2); s > 0 {
					part = (2*r + c + e) / (2 * s)
				}
				share := part / math.Min(g.norm(), h.norm())
				if share > ci.Value || math.IsInf(ci.Value, 1) {
					ci.Value = share
				}
				if share > 0.5 {
					ci.Status = StatusFail
					if worst == "" {
						worst = fmt.Sprintf("%s and %s fold together at %s", a.label, b.label, j.Point)
						out.Markers = append(out.Markers, PathMarker{Kind: "junction", At: at, Members: []int{j.Members[0], j.Members[1]}, Detail: worst})
					}
				}
			}
		}
	}
	switch {
	case len(joints) == 0:
		ci.Value, ci.Detail = 0, "no members meet"
	case ci.Status == StatusFail:
		ci.Detail = worst
		ci.Hint = "The shadow folds edges onto each other: turn the 4D rotation, thin the tube, or enlarge the size."
	default:
		ci.Detail = fmt.Sprintf("every pair parts within %.0f%% of its shorter arm; the least angle is %.1f°", 100*ci.Value, rep.Junction.Angle*180/math.Pi)
	}
	return ci
}

// closest3 is the closest pair of points of two segments (Ericson 5.1.9).
func closest3(p0, p1, q0, q1 vec3) (s, t float64, a, b vec3) {
	d1, d2, r := p1.sub(p0), q1.sub(q0), p0.sub(q0)
	aa, e, ff := d1.dot(d1), d2.dot(d2), d2.dot(r)
	clamp := func(x float64) float64 { return math.Max(0, math.Min(1, x)) }
	switch {
	case aa == 0 && e == 0:
	case aa == 0:
		t = clamp(ff / e)
	default:
		c := d1.dot(r)
		if e == 0 {
			s = clamp(-c / aa)
		} else {
			bb := d1.dot(d2)
			if den := aa*e - bb*bb; den > 0 {
				s = clamp((bb*ff - c*e) / den)
			}
			t = (bb*s + ff) / e
			if t < 0 {
				t, s = 0, clamp(-c/aa)
			} else if t > 1 {
				t, s = 1, clamp((bb-c)/aa)
			}
		}
	}
	return s, t, p0.add(d1.mul(s)), q0.add(d2.mul(t))
}

// frameworkCrossings reports each framework's provenance and the pairs its
// shadow brought within the clearance, joining those the policy and the
// profile allow as manufactured joints.
func frameworkCrossings(plans []*frameworkPlan, ms []*member, paths []worldPath, scan *pairScan, source []FrameworkJoint,
	joined map[[2]int]bool, joints *[][2]int, r, c, need, scale float64, offset vec3) []*FrameworkReport {
	var out []*FrameworkReport
	for _, p := range plans {
		f := p.f
		rep := &FrameworkReport{Source: p.source, Object: f.Object, Projection: f.Projection, Distance: f.Distance, Angles: f.Angles, Show: f.Show,
			Policy: p.src.Crossings, Rest: p.src.Rest, Rotation: p.rot, Joints: []FrameworkJoint{}, Manufactured: []FrameworkCrossing{},
			Crossings: []FrameworkCrossing{}, Coincidences: []FrameworkCoincidence{}}
		if rep.Rest == "" {
			rep.Rest = "study"
		}
		global := map[int]int{}
		for g, w := range paths {
			if w.frame == p {
				global[w.index] = g
			}
		}
		mm := func(v engine4.Vec3) [3]float64 {
			t := vec3(p.turn(v)).mul(scale).add(offset)
			return t
		}
		for _, co := range f.Coincidences {
			fc := FrameworkCoincidence{Kind: co.Kind, Points: co.Points, At: mm(co.At), Members: []int{}, IDs: []string{}}
			for _, k := range co.Members {
				fc.IDs = append(fc.IDs, f.Members[k].ID)
				if g, ok := global[k]; ok {
					fc.Members = append(fc.Members, g)
				}
			}
			rep.Coincidences = append(rep.Coincidences, fc)
		}
		var keys [][2]int
		for k := range scan.between {
			if paths[k[0]].frame == p && paths[k[1]].frame == p {
				keys = append(keys, k)
			}
		}
		sortPairs(keys)
		for _, k := range keys {
			np := scan.between[k]
			e := ms[k[0]].err + ms[k[1]].err
			if joined[k] || !np.found || np.d-2*r-e >= c {
				continue
			}
			cr := FrameworkCrossing{FrameworkPair: FrameworkPair{k, [2]string{paths[k[0]].id, paths[k[1]].id}}, Kind: "near", At: np.at, Distance: np.d}
			if np.d < 2*r {
				cr.Kind = "crossing"
			}
			d := np.d + e
			if p.src.Crossings == "join" && cr.Kind == "crossing" && d < 2*r && 2*math.Sqrt(r*r-d*d/4) >= need {
				joined[k] = true
				*joints = append(*joints, k)
				rep.Manufactured = append(rep.Manufactured, cr)
				continue
			}
			rep.Crossings = append(rep.Crossings, cr)
		}
		out = append(out, rep)
	}
	return out
}

func sortPairs(k [][2]int) {
	for i := 1; i < len(k); i++ {
		for j := i; j > 0 && (k[j][0] < k[j-1][0] || k[j][0] == k[j-1][0] && k[j][1] < k[j-1][1]); j-- {
			k[j], k[j-1] = k[j-1], k[j]
		}
	}
}
