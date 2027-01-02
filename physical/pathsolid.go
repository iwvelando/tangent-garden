package physical

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
)

// unionDensity is the union mesh's measured triangles per h² of surface.
const unionDensity = 9

// shortChord is the member holding the shortest chord too short for the
// turns at its ends (see cornered), when no member has a corner sharp in
// itself; -1 otherwise.
func shortChord(ms []*member) int {
	at := -1
	for i, m := range ms {
		if m.sharp > 0 {
			return -1
		}
		if m.shortReach > 0 && (at < 0 || m.shortChord < ms[at].shortChord) {
			at = i
		}
	}
	return at
}

func mm(v float64) string { return strconv.FormatFloat(v, 'g', 3, 64) }

// validate refuses a request before any work, naming the field.
func (q PathSolidRequest) validate() error {
	if len(q.Sources) == 0 {
		return &FieldError{"sources", "Choose at least one curve to print."}
	}
	if q.Policy != PolicyUnion && q.Policy != PolicySweep && q.Policy != PolicyAuto {
		return &FieldError{"policy", "Construction must be automatic, the union field or the swept tube."}
	}
	if !within(q.Size, 10, 300) {
		return &FieldError{"size", "Size must be 10–300 mm."}
	}
	if !within(q.Diameter, 0.4, 20) || q.Diameter > q.Size/2 {
		return &FieldError{"diameter", "Tube diameter must be 0.4–20 mm and at most half the size."}
	}
	if !within(q.Clearance, 0.1, 20) {
		return &FieldError{"clearance", "Clearance must be 0.1–20 mm."}
	}
	if !within(q.Tolerance, 0.002, 0.5) || q.Tolerance > q.Diameter/4 {
		return &FieldError{"tolerance", "Path error must be 0.002–0.5 mm and at most a quarter of the diameter."}
	}
	if q.Grid != 0 && (!within(q.Grid, 0.05, 2) || q.Grid > q.Diameter/2) {
		return &FieldError{"grid", "Grid step must be 0.05–2 mm and at most half the diameter, or automatic."}
	}
	if b := q.Base; b != nil {
		if !within(b.Thickness, 0.4, 20) {
			return &FieldError{"base.thickness", "Base thickness must be 0.4–20 mm."}
		}
		if !within(b.Sink, 0, math.Min(q.Diameter, b.Thickness)) {
			return &FieldError{"base.sink", "Sink must be 0 mm to the tube diameter, and no deeper than the base."}
		}
		if !within(b.Margin, 0, 50) {
			return &FieldError{"base.margin", "Base margin must be 0–50 mm."}
		}
	}
	if sp := q.Separate; sp != nil {
		if q.Base == nil {
			return &FieldError{"separate", "Printing pieces separately needs the disk base: its pockets hold them."}
		}
		if len(q.Joints) > 0 {
			return &FieldError{"separate", "Joined curves print as one piece: remove the joints to print pieces separately."}
		}
		if !within(sp.Fit, 0, 0.5) {
			return &FieldError{"separate.fit", "Fit must be 0–0.5 mm per side."}
		}
		if !within(sp.End, 0, 1) {
			return &FieldError{"separate.end", "End clearance must be 0–1 mm."}
		}
	}
	if len(q.Posts) > 0 && (q.Base == nil || q.Separate != nil) {
		return &FieldError{"posts", "Posts stand on a disk base printed with the curves."}
	}
	if q.Policy == PolicySweep && len(q.Joints) > 0 {
		return &FieldError{"policy", "A swept tube cannot join curves: choose automatic or the union field."}
	}
	return q.Profile.Validate()
}

// triangleComponents labels each triangle with its piece: triangles joined
// through shared edges.
func triangleComponents(m *Mesh) ([]int32, int) {
	nt := len(m.T) / 3
	parent := make([]int32, nt)
	for i := range parent {
		parent[i] = int32(i)
	}
	find := func(x int32) int32 {
		for parent[x] != x {
			parent[x] = parent[parent[x]]
			x = parent[x]
		}
		return x
	}
	type side struct {
		k uint64
		t int32
	}
	sides := make([]side, 0, 3*nt)
	for t := range nt {
		for k := range 3 {
			a, b := m.T[3*t+k], m.T[3*t+(k+1)%3]
			if a > b {
				a, b = b, a
			}
			sides = append(sides, side{uint64(uint32(a))<<32 | uint64(uint32(b)), int32(t)})
		}
	}
	slices.SortFunc(sides, func(x, y side) int {
		if x.k != y.k {
			if x.k < y.k {
				return -1
			}
			return 1
		}
		return int(x.t - y.t)
	})
	for i := 1; i < len(sides); i++ {
		if sides[i].k == sides[i-1].k {
			if ra, rb := find(sides[i].t), find(sides[i-1].t); ra != rb {
				if ra < rb {
					ra, rb = rb, ra
				}
				parent[ra] = rb
			}
		}
	}
	label := make([]int32, nt)
	ids := map[int32]int32{}
	for t := range nt {
		r := find(int32(t))
		id, ok := ids[r]
		if !ok {
			id = int32(len(ids))
			ids[r] = id
		}
		label[t] = id
	}
	return label, len(ids)
}

// closestOnTriangle is the point of triangle abc nearest p (Ericson,
// 5.1.5).
func closestOnTriangle(p, a, b, c vec3) vec3 {
	ab, ac, ap := b.sub(a), c.sub(a), p.sub(a)
	d1, d2 := ab.dot(ap), ac.dot(ap)
	if d1 <= 0 && d2 <= 0 {
		return a
	}
	bp := p.sub(b)
	d3, d4 := ab.dot(bp), ac.dot(bp)
	if d3 >= 0 && d4 <= d3 {
		return b
	}
	vc := float64(d1*d4) - float64(d3*d2)
	if vc <= 0 && d1 >= 0 && d3 <= 0 {
		return a.add(ab.mul(d1 / (d1 - d3)))
	}
	cp := p.sub(c)
	d5, d6 := ab.dot(cp), ac.dot(cp)
	if d6 >= 0 && d5 <= d6 {
		return c
	}
	vb := float64(d5*d2) - float64(d1*d6)
	if vb <= 0 && d2 >= 0 && d6 <= 0 {
		return a.add(ac.mul(d2 / (d2 - d6)))
	}
	va := float64(d3*d6) - float64(d5*d4)
	if va <= 0 && d4-d3 >= 0 && d5-d6 >= 0 {
		return b.add(c.sub(b).mul((d4 - d3) / ((d4 - d3) + (d5 - d6))))
	}
	denom := 1 / (va + vb + vc)
	return a.add(ab.mul(vb * denom)).add(ac.mul(vc * denom))
}

// triangleDistance is the distance between two triangles that do not
// cross (Check has already found any that do): the least of the six
// vertex–triangle and nine edge–edge distances.
func triangleDistance(t, u [3]vec3) (float64, vec3) {
	best, at := math.Inf(1), vec3{}
	for _, pair := range [2][2][3]vec3{{t, u}, {u, t}} {
		for _, p := range pair[0] {
			q := closestOnTriangle(p, pair[1][0], pair[1][1], pair[1][2])
			if d := p.sub(q).norm(); d < best {
				best, at = d, p.add(q).mul(0.5)
			}
		}
	}
	for i := range 3 {
		for j := range 3 {
			d, p, q := segmentDistance3(t[i], t[(i+1)%3], u[j], u[(j+1)%3])
			if d < best {
				best, at = d, p.add(q).mul(0.5)
			}
		}
	}
	return best, at
}

// pieceGap is the least distance between triangles of different pieces,
// searched within reach on a bucket grid; found is false when no pair
// lies within reach. It stops at limit tests (unresolved).
func pieceGap(m *Mesh, parts []int32, reach float64, limit int) (gap float64, at vec3, found bool, tests int, unresolved bool) {
	nt := len(m.T) / 3
	tri := func(t int) [3]vec3 {
		return [3]vec3{m.vertex(m.T[3*t]), m.vertex(m.T[3*t+1]), m.vertex(m.T[3*t+2])}
	}
	lo := make([]vec3, nt)
	hi := make([]vec3, nt)
	ext := make([]float64, nt)
	for t := range nt {
		v := tri(t)
		for k := range 3 {
			lo[t][k] = math.Min(v[0][k], math.Min(v[1][k], v[2][k]))
			hi[t][k] = math.Max(v[0][k], math.Max(v[1][k], v[2][k]))
			ext[t] = math.Max(ext[t], hi[t][k]-lo[t][k])
		}
	}
	sorted := slices.Clone(ext)
	slices.Sort(sorted)
	cell := math.Max(reach, 2*sorted[len(sorted)/2])
	key := func(x float64) int64 { return int64(math.Floor(x / cell)) }
	grid := map[[3]int64][]int32{}
	for t := range nt {
		for x := key(lo[t][0]); x <= key(hi[t][0]); x++ {
			for y := key(lo[t][1]); y <= key(hi[t][1]); y++ {
				for z := key(lo[t][2]); z <= key(hi[t][2]); z++ {
					grid[[3]int64{x, y, z}] = append(grid[[3]int64{x, y, z}], int32(t))
				}
			}
		}
	}
	gap = math.Inf(1)
	stamp := make([]int32, nt)
	for i := range stamp {
		stamp[i] = -1
	}
	for t := range nt {
		for x := key(lo[t][0] - reach); x <= key(hi[t][0]+reach); x++ {
			for y := key(lo[t][1] - reach); y <= key(hi[t][1]+reach); y++ {
				for z := key(lo[t][2] - reach); z <= key(hi[t][2]+reach); z++ {
					for _, u := range grid[[3]int64{x, y, z}] {
						if int(u) <= t || parts[u] == parts[t] || stamp[u] == int32(t) {
							continue
						}
						stamp[u] = int32(t)
						apart := 0.
						for k := range 3 {
							apart = math.Max(apart, math.Max(lo[u][k]-hi[t][k], lo[t][k]-hi[u][k]))
						}
						if apart >= reach || apart >= gap {
							continue
						}
						tests++
						if tests > limit {
							return gap, at, found, tests, true
						}
						if d, p := triangleDistance(tri(t), tri(int(u))); d < gap {
							gap, at, found = d, p, d < reach
						}
					}
				}
			}
		}
	}
	return gap, at, found, tests, false
}

// insideParity is, for each piece, whether a ray from p crosses that
// piece's triangles an odd number of times: one pass over the mesh.
func insideParity(m *Mesh, parts []int32, pieces int, p vec3) []bool {
	dir := vec3{1, math.Sqrt2 * 1e-3, math.Sqrt(3) * 1e-3}
	odd := make([]bool, pieces)
	for t := range len(m.T) / 3 {
		if rayHits(p, dir, m.vertex(m.T[3*t]), m.vertex(m.T[3*t+1]), m.vertex(m.T[3*t+2])) {
			odd[parts[t]] = !odd[parts[t]]
		}
	}
	return odd
}

// scaledMembers samples the paths and scales them, as one, so that their
// tubes span the requested size. center is the world point sent to the
// origin.
func scaledMembers(paths []worldPath, q PathSolidRequest, used *int, lim PathLimits) (ms []*member, scale float64, center vec3, err error) {
	lo := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}
	hi := vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	// A family's members share its whole box's scale, and lie centered on what
	// prints.
	wide, high := lo, hi
	for _, w := range paths {
		a, b, err := w.extent()
		if err != nil {
			return nil, 0, center, &FieldError{fmt.Sprintf("sources.%d", w.source), err.Error()}
		}
		for k := range 3 {
			lo[k], hi[k] = math.Min(lo[k], a[k]), math.Max(hi[k], b[k])
			if w.box != nil {
				a[k], b[k] = w.box.lo[k], w.box.hi[k]
			}
			wide[k], high[k] = math.Min(wide[k], a[k]), math.Max(high[k], b[k])
		}
	}
	side := math.Max(high[0]-wide[0], math.Max(high[1]-wide[1], high[2]-wide[2]))
	if !(side > 0) || math.IsInf(side, 0) {
		return nil, 0, center, &FieldError{"sources", "The curves have no extent to scale."}
	}
	scale = (q.Size - q.Diameter) / side
	center = lo.add(hi).mul(0.5)
	for _, w := range paths {
		m, err := w.sample(q.Tolerance/scale, scale, center, used, lim)
		if err != nil {
			if errors.Is(err, ErrLimit) {
				return nil, 0, center, err
			}
			if w.box != nil {
				return nil, 0, center, &FieldError{fmt.Sprintf("sources.%d.omit", w.source), fmt.Sprintf("%s cannot print whole: %s. Leave it out.", w.label, err)}
			}
			return nil, 0, center, &FieldError{fmt.Sprintf("sources.%d", w.source), err.Error()}
		}
		m.cornered(q.Diameter/2, q.Tolerance)
		ms = append(ms, m)
	}
	return ms, scale, center, nil
}

// seatMembers lifts the members so that the lowest tube rests on the bed, or
// sinks into the base, and returns how far.
func seatMembers(ms []*member, q PathSolidRequest) float64 {
	zlow := math.Inf(1)
	for _, m := range ms {
		for _, p := range m.p {
			zlow = math.Min(zlow, p[2])
		}
	}
	dz := q.Diameter/2 - zlow
	if b := q.Base; b != nil {
		dz = b.Thickness - b.Sink + q.Diameter/2 - zlow
	}
	for _, m := range ms {
		m.shift(vec3{0, 0, dz})
	}
	return dz
}

// footing is the base's disk under seated members: its center and radius, and
// the places the tubes sink into it. It covers the whole footprint, or, by
// Feet, only what it holds.
func footing(ms []*member, q PathSolidRequest) (center [2]float64, R float64, contacts [][3]float64) {
	r := q.Diameter / 2
	for _, m := range ms {
		for _, p := range m.p {
			R = math.Max(R, math.Hypot(p[0], p[1]))
		}
	}
	contacts = standingPlaces(ms, r, q.Base.Thickness)
	if q.Base.Feet && q.Separate == nil {
		mass := tubeCenter(ms)
		around := [][2]float64{{mass[0], mass[1]}}
		for _, p := range contacts {
			around = append(around, [2]float64{p[0], p[1]})
		}
		for _, p := range q.Posts {
			for _, m := range ms {
				if at, on := m.place(p.T); on && m.id == p.Member {
					top := m.along(at)
					around = append(around, [2]float64{top[0], top[1]})
				}
			}
		}
		center, R = enclosing(around)
	}
	return center, R + r + q.Base.Margin, contacts
}

// placedMembers reads a request as far as its members where they print, and
// builds nothing.
func placedMembers(q *PathSolidRequest, lim PathLimits) (ms []*member, scale float64, err error) {
	if err := q.validate(); err != nil {
		return nil, 0, err
	}
	used := 0
	paths, reports, err := worldPaths(*q, &used, lim)
	if err != nil {
		return nil, 0, err
	}
	if len(paths) == 0 {
		return nil, 0, &PathRefusal{Err: &FieldError{"sources", "Nothing to print."}, Sources: reports}
	}
	ms, scale, _, err = scaledMembers(paths, *q, &used, lim)
	if err != nil {
		return nil, 0, err
	}
	seatMembers(ms, *q)
	return ms, scale, nil
}

// BuildPathSolid prepares a printable path solid: members from the
// sources, centerlines within the path error, the solid by the chosen
// construction, and its checks. A failing required check leaves the solid
// built and its package written, marked not validated. A field it refuses
// is a *FieldError; a ceiling wraps ErrLimit. Once the sources are read, a
// refusal is a *PathRefusal holding what they offered.
func BuildPathSolid(q PathSolidRequest, lim PathLimits) (_ *PathSolid, err error) {
	var reports []PathSourceReport
	defer func() {
		if err != nil && reports != nil {
			err = &PathRefusal{Err: err, Sources: reports}
		}
	}()
	started := time.Now()
	lap := started
	phase := func() float64 {
		now := time.Now()
		d := float64(now.Sub(lap).Microseconds()) / 1000
		lap = now
		return d
	}
	if q.Version == 0 {
		q.Version = PathSettingsVersion
	}
	if q.Version != PathSettingsVersion {
		return nil, &FieldError{"version", fmt.Sprintf("Path settings version %d is not supported; this version reads version %d.", q.Version, PathSettingsVersion)}
	}
	if err := q.validate(); err != nil {
		return nil, err
	}
	used := 0
	paths, offered, err := worldPaths(q, &used, lim)
	reports = offered
	if err != nil {
		return nil, err
	}
	excluded := []string{}
	for _, r := range reports {
		excluded = append(excluded, r.Clipped...)
	}
	if len(paths) == 0 {
		return nil, &FieldError{"sources", "Nothing to print: every curve lies outside the projection window."}
	}
	if len(paths) > lim.Members {
		return nil, limitError{"members"}
	}
	if q.Separate != nil {
		if err := checkTogether(q.Separate.Together, paths); err != nil {
			return nil, err
		}
	}
	for i, j := range q.Joints {
		if j[0] < 0 || j[1] < 0 || j[0] >= len(paths) || j[1] >= len(paths) || j[0] == j[1] {
			return nil, &FieldError{fmt.Sprintf("joints.%d", i), fmt.Sprintf("A joint names two different members, numbered 0 to %d.", len(paths)-1)}
		}
		if paths[j[0]].frame != nil || paths[j[1]].frame != nil {
			return nil, &FieldError{fmt.Sprintf("joints.%d", i), "A framework's joints are where its edges meet in four dimensions: none can be declared."}
		}
		if paths[j[0]].chase != nil || paths[j[1]].chase != nil {
			return nil, &FieldError{fmt.Sprintf("joints.%d", i), "A chase's paths join only where they end together: none can be declared."}
		}
	}
	// Every joint: the declared ones, then each framework's source joints;
	// manufactured joints join them after the pair scan.
	joints := append([][2]int(nil), q.Joints...)
	sourceJoints, plans := frameworkJoints(paths)
	for _, j := range sourceJoints {
		joints = append(joints, j.Members)
	}
	if len(plans) > 0 && q.Policy == PolicySweep {
		return nil, &FieldError{"policy", "A swept tube cannot join a framework's edges: choose automatic or the union field."}
	}
	for _, src := range q.Sources {
		if src.joins() && q.Separate != nil {
			return nil, &FieldError{"separate", "Paths joined where they end print as one piece: keep them apart to print them separately."}
		}
		if src.Family == nil {
			continue
		}
		if q.Policy == PolicySweep && src.Family.Meet == MeetJoin {
			return nil, &FieldError{"policy", "A swept tube cannot join a family's curves: choose automatic or the union field."}
		}
		if q.Separate != nil {
			return nil, &FieldError{"separate", "A family's curves print in place, or one at a time: leave all but one out."}
		}
	}
	if len(plans) > 0 && q.Separate != nil {
		return nil, &FieldError{"separate", "A framework prints as one piece: its edges are joined."}
	}
	ms, scale, center, err := scaledMembers(paths, q, &used, lim)
	if err != nil {
		return nil, err
	}
	r, c := q.Diameter/2, q.Clearance
	out := &PathSolid{Policy: q.Policy, Scale: scale, Radius: r, Excluded: excluded, Sources: reports}
	out.members = ms
	out.Stats.Samples = used
	// Placement: the lowest tube point on the bed, or sunk into the base.
	dz := seatMembers(ms, q)
	var base *disk
	out.Offset = vec3{0, 0, dz}.sub(center.mul(scale))
	if q.Base != nil {
		base = &disk{top: q.Base.Thickness}
		out.BaseCenter, base.R, out.contacts = footing(ms, q)
		out.BaseRadius = base.R
	}
	out.Stats.Phases.Sample = phase()

	// The centerline checks.
	need := math.Max(q.Profile.Strut, q.Profile.XYDetail)
	emax := 0.
	exact := true
	for _, m := range ms {
		emax = math.Max(emax, m.err)
		exact = exact && m.exact
	}
	evidence := Sampled
	if exact {
		evidence = Conservative
	}
	scan, err := scanPairs(ms, 2*r+c+2*emax, math.Pi*(r+c/2), lim)
	if err != nil {
		return nil, err
	}
	out.Stats.Candidates = scan.tests
	nearestFirst(scan.close)
	joined := map[[2]int]bool{}
	for _, j := range joints {
		joined[[2]int{min(j[0], j[1]), max(j[0], j[1])}] = true
	}
	var frames []*FrameworkReport
	if len(plans) > 0 {
		frames = frameworkCrossings(plans, ms, paths, scan, sourceJoints, joined, &joints, r, c, math.Max(q.Profile.Strut, q.Profile.XYDetail), scale, out.Offset)
	}
	// A family's members, by source, its overlapping tubes joined if it says so.
	var families []*FamilyReport
	familyOf := map[int][]int{}
	var trees []*boxTree
	excused := map[[2]int]bool{}
	var passes []nearPair
	var room []CheckItem
	heldIn := map[int]map[int]bool{}
	for i, w := range paths {
		if w.box != nil {
			familyOf[w.source] = append(familyOf[w.source], i)
		}
	}
	for i, src := range q.Sources {
		of := familyOf[i]
		if len(of) == 0 {
			continue
		}
		if trees == nil {
			for _, m := range ms {
				trees = append(trees, newBoxTree(m))
			}
		}
		f := &FamilyReport{Source: i, Target: src.Family.Target, Slots: reports[i].Family, Neighbors: neighborGaps(ms, trees, of, r), Joined: []FamilyJoin{}, Ties: []FamilyTie{}, Remedies: []FamilyRemedy{}}
		families = append(families, f)
		if src.Family.Meet != MeetJoin {
			continue
		}
		pairs := map[[2]int][]nearPair{}
		for _, p := range scan.close {
			k := [2]int{min(p.a, p.b), max(p.a, p.b)}
			if p.a != p.b && paths[p.a].source == i && paths[p.b].source == i && !joined[k] {
				pairs[k] = append(pairs[k], p)
			}
		}
		for x, a := range of {
			for _, b := range of[x+1:] {
				k := [2]int{a, b}
				p := scan.between[k]
				if p == nil || !p.found || len(pairs[k]) == 0 {
					continue
				}
				if d := p.d + ms[a].err + ms[b].err; d < 2*r && 2*math.Sqrt(r*r-d*d/4) >= need {
					joined[k] = true
					joints = append(joints, k)
					f.Joined = append(f.Joined, FamilyJoin{[2]string{ms[a].id, ms[b].id}, p.d, 2 * math.Sqrt(r*r-d*d/4), p.at, 0})
				}
				if miss, found := familyNear(ms, trees, pairs[k], joined[k], r, c, need); found {
					passes = append(passes, miss)
				} else {
					excused[k] = true
				}
			}
		}
	}
	// A chase's paths, by source. Each of a joined chase's is meshed alone, a
	// part of its own.
	var chases []*PathChase
	alone := map[int]bool{}
	met := map[[2]int]nearPair{}
	for i, src := range q.Sources {
		if src.Chase == nil {
			continue
		}
		var of []int
		for k, w := range paths {
			if w.source == i {
				of = append(of, k)
			}
		}
		if trees == nil {
			for _, m := range ms {
				trees = append(trees, newBoxTree(m))
			}
		}
		run := paths[of[0]].chase
		f := &PathChase{Source: i, Reason: run.Reason, Time: run.End, Capture: run.Capture, Final: run.Paths[0].Final,
			Within: src.Chase.Pursuit.Capture * scale, Meet: MeetApart, Joined: []FamilyJoin{}, Neighbors: []FamilyGap{}}
		f.endings(ms, of, r)
		f.Neighbors = neighborGaps(ms, trees, of, r)
		if len(of) > 2 {
			f.Neighbors = append(f.Neighbors, neighborGaps(ms, trees, []int{of[len(of)-1], of[0]}, r)...)
		}
		chases = append(chases, f)
		var held map[int]map[int]bool
		if src.joins() {
			f.Meet = MeetJoin
			at := meet(ms, trees, of, scan.close, r, c, need)
			held = at.held
			for x, a := range of {
				alone[a] = true
				scan.self[a] = at.self[a]
				for _, b := range of[x+1:] {
					k := [2]int{a, b}
					if p, ok := at.joint[k]; ok {
						met[k], joined[k] = p, true
						joints = append(joints, k)
						d := p.d + ms[a].err + ms[b].err
						f.Joined = append(f.Joined, FamilyJoin{[2]string{ms[a].id, ms[b].id}, p.d, 2 * math.Sqrt(r*r-d*d/4), p.at, at.length[k]})
					}
					excused[k] = true
				}
			}
			passes = append(passes, at.passes...)
			maps.Copy(heldIn, at.held)
		}
		item, err := access(ms, of, held, r, c, lim)
		if err != nil {
			return nil, err
		}
		room = append(room, item)
	}
	parent := make([]int, len(ms)+1) // the last is the base
	for i := range parent {
		parent[i] = i
	}
	var find func(int) int
	find = func(x int) int {
		for parent[x] != x {
			x = parent[x]
		}
		return x
	}
	unite := func(a, b int) {
		if ra, rb := find(a), find(b); ra != rb {
			parent[max(ra, rb)] = min(ra, rb)
		}
	}
	errOf := func(p nearPair) float64 { return ms[p.a].err + ms[p.b].err }
	var checks []CheckItem
	add := func(ci CheckItem) { checks = append(checks, ci) }

	add(CheckItem{ID: "diameter", Label: "Tube diameter", Required: true, Status: pass(q.Diameter >= need), Evidence: Exact,
		Value: q.Diameter, Limit: need, Detail: fmt.Sprintf("%s mm against the profile's %s mm strut", mm(q.Diameter), mm(need)),
		Hint: hintIf(q.Diameter < need, "Raise the tube diameter or choose a finer printer profile.")})
	gapNeed := GapNeed(q.Profile)
	add(CheckItem{ID: "gap-need", Label: "Requested clearance", Required: true, Status: pass(c >= gapNeed), Evidence: Exact,
		Value: c, Limit: gapNeed, Detail: fmt.Sprintf("%s mm against the profile's %s mm gap", mm(c), mm(gapNeed)),
		Hint: hintIf(c < gapNeed, "Raise the clearance to the profile's gap.")})
	pathEv := Sampled
	if exact {
		pathEv = Exact
	}
	add(CheckItem{ID: "path", Label: "Path error", Required: true, Status: pass(emax <= q.Tolerance*(1+1e-9)), Evidence: pathEv,
		Value: emax, Limit: q.Tolerance, Detail: fmt.Sprintf("the centerline is within %s mm of the source", mm(emax)),
		Hint: hintIf(emax > q.Tolerance, "The curve turns too sharply to follow; raise the path error.")})

	// A flight's source is its replay. How far that may lie from the field's
	// true path is the solver's own error, reported apart and never refused:
	// a replayed flight is a real print whether or not it is that path.
	for _, w := range paths {
		if w.flight == nil {
			continue
		}
		f := w.flight
		parts, _ := f.Parts(q.Tolerance / scale)
		out.Flights = append(out.Flights, FlightReport{Seed: f.Seed + 1, Start: f.Lo, End: f.Hi, Stop: f.Stop, Final: f.Final, Solver: f.Solver * scale, Parts: parts, Known: f.Known})
	}
	if len(out.Flights) > 0 {
		of := "field"
		if len(chases) > 0 {
			of = "chase"
		}
		add(solverItem(out.Flights, q.Tolerance, of))
	}

	// Bends: the sweep folds inside a radius of curvature below r; the
	// union fills such a bend as the union of balls.
	tight := math.Inf(1)
	tightAt := -1
	for i, m := range ms {
		mr := m.minRadius()
		if len(heldIn[i]) > 0 && q.Policy != PolicySweep {
			// A bend inside a chase's joint is within the solid there.
			mr = m.minRadiusBut(heldIn[i])
		}
		if mr < tight {
			tight, tightAt = mr, i
		}
	}
	bend := CheckItem{ID: "bend", Label: "Tightest bend", Evidence: Sampled, Value: tight, Limit: r}
	switch {
	case math.IsInf(tight, 1):
		bend.Status, bend.Value, bend.Detail = StatusPass, 0, "straight: no bends"
	case tight == 0 && q.Policy == PolicySweep:
		bend.Required, bend.Status = true, StatusFail
		bend.Detail = "a corner of the path turns too sharply for a swept tube"
		if i := shortChord(ms); i >= 0 {
			m := ms[i]
			bend.Detail = fmt.Sprintf("a turn beside a chord of %s mm folds a swept tube: its rings reach %s mm along the chord", mm(m.shortChord), mm(m.shortReach))
		}
		bend.Hint = "Choose automatic or the union field, which fills corners."
	case tight == 0:
		bend.Status = StatusWarn
		bend.Detail = "corners of the path are filled solid, as balls round each corner"
	case tight > r:
		bend.Status = StatusPass
		bend.Detail = fmt.Sprintf("least radius of curvature %s mm, above the tube's %s mm radius", mm(tight), mm(r))
	case q.Policy == PolicySweep:
		bend.Required, bend.Status = true, StatusFail
		bend.Detail = fmt.Sprintf("a bend of radius %s mm folds a swept tube of radius %s mm", mm(tight), mm(r))
		bend.Hint = "Thin the tube, or choose the union field, which fills tight bends."
	default:
		bend.Status = StatusWarn
		bend.Detail = fmt.Sprintf("a bend of radius %s mm, below the tube's %s mm radius, is filled solid", mm(tight), mm(r))
	}
	add(bend)
	if bend.Status != StatusPass && tightAt >= 0 {
		// A short chord's corner is where it is, when no corner is sharp.
		if i := shortChord(ms); i >= 0 && tight == 0 {
			tightAt = i
		}
		m := ms[tightAt]
		k := slices.Index(m.kappa, 1/tight)
		if k < 0 {
			k = 0
		}
		out.Markers = append(out.Markers, PathMarker{Kind: "bend", At: m.p[k], Members: []int{tightAt, tightAt}, Detail: bend.Detail})
	}

	// Self-contact: strands of one member, far apart along it.
	self := CheckItem{ID: "self", Label: "Strands of one curve", Required: true, Evidence: evidence, Limit: c, Value: math.Inf(1)}
	for i, p := range scan.self {
		if p.found {
			if g := p.d - 2*r - 2*ms[i].err; g < self.Value {
				self.Value = g
			}
		}
	}
	if math.IsInf(self.Value, 1) {
		self.Status, self.Value = StatusPass, scan.reach-2*r
		self.Detail = fmt.Sprintf("no strands within %s mm of each other", mm(scan.reach-2*r))
	} else {
		self.Status = pass(self.Value >= c)
		self.Detail = fmt.Sprintf("strands of one curve come within %s mm of each other", mm(math.Max(self.Value, 0)))
		if self.Value < 0 {
			self.Detail = "strands of one curve overlap and would fuse"
		}
		self.Hint = hintIf(self.Value < c, "Thin the tube or enlarge the size, so the curve's strands keep the clearance.")
	}
	add(self)
	out.Markers = markers("self", scan.close, func(p nearPair) bool {
		return p.a == p.b && p.d-2*r-errOf(p) < c && !(heldIn[p.a][p.ai] && heldIn[p.a][p.bi])
	}, 4*r,
		func(p nearPair) string { return fmt.Sprintf("strands %s mm apart", mm(math.Max(p.d-2*r, 0))) }, out.Markers)

	// Clearance between members not joined, and declared joints.
	clear := CheckItem{ID: "clearance", Label: "Clearance between curves", Required: true, Evidence: evidence, Limit: c, Value: math.Inf(1)}
	var worst [2]int
	for k, p := range scan.between {
		if joined[k] || excused[k] || !p.found {
			continue
		}
		// A tie names the first pair, whatever order the map gives.
		if g := p.d - 2*r - errOf(*p); g < clear.Value || g == clear.Value && (k[0] < worst[0] || k[0] == worst[0] && k[1] < worst[1]) {
			clear.Value, worst = g, k
		}
	}
	for _, p := range passes {
		if g := p.d - 2*r - errOf(p); g < clear.Value {
			clear.Value, worst = g, [2]int{min(p.a, p.b), max(p.a, p.b)}
		}
	}
	// A family's curves are named by their slots, which outlast those left out.
	naming := func(a, b int) string {
		if (paths[a].box != nil || paths[a].chase != nil) && (paths[b].box != nil || paths[b].chase != nil) {
			return strings.ToLower(ms[a].label) + " and " + strings.ToLower(ms[b].label)
		}
		return fmt.Sprintf("curves %d and %d", a+1, b+1)
	}
	if len(ms) == 1 {
		clear.Status, clear.Value, clear.Detail = StatusPass, c, "one curve"
	} else if math.IsInf(clear.Value, 1) {
		clear.Status, clear.Value = StatusPass, scan.reach-2*r
		clear.Detail = fmt.Sprintf("no unjoined curves within %s mm", mm(scan.reach-2*r))
	} else {
		clear.Status = pass(clear.Value >= c)
		clear.Detail = fmt.Sprintf("%s come within %s mm", naming(worst[0], worst[1]), mm(math.Max(clear.Value, 0)))
		if clear.Value < 0 {
			clear.Detail = naming(worst[0], worst[1]) + " overlap"
		}
		clear.Hint = hintIf(clear.Value < c, "Thin the tube, enlarge the size, or declare a joint where the curves are meant to meet.")
		if len(families) > 0 {
			clear.Hint = hintIf(clear.Value < c, "Leave some out, thin the tube or enlarge the size.")
		}
		if len(chases) > 0 {
			clear.Hint = hintIf(clear.Value < c, "End sooner, join the paths where they end together, leave some out, thin the tube or enlarge the size.")
			if len(alone) > 0 {
				clear.Hint = hintIf(clear.Value < c, "A joint excuses only where paths end together. Start later, leave some out, thin the tube or enlarge the size.")
			}
		}
	}
	add(clear)
	for _, f := range families {
		if (self.Status != StatusPass || clear.Status != StatusPass) && q.Sources[f.Source].Family.Meet != MeetJoin && len(q.Sources) == 1 {
			f.Remedies = familyRemedies(ms, scan, f.Slots, reports[f.Source].Omitted, q, lim)
		}
		if len(out.Sources) == 1 {
			out.Family = f
		}
	}
	out.Markers = markers("clearance", scan.close, func(p nearPair) bool {
		k := [2]int{min(p.a, p.b), max(p.a, p.b)}
		return p.a != p.b && !joined[k] && !excused[k] && p.d-2*r-errOf(p) < c
	}, 4*r, func(p nearPair) string {
		return fmt.Sprintf("%s, %s mm apart", naming(p.a, p.b), mm(math.Max(p.d-2*r, 0)))
	}, out.Markers)
	for _, p := range passes {
		out.Markers = append(out.Markers, PathMarker{Kind: "clearance", At: p.at, Members: []int{p.a, p.b}, Detail: fmt.Sprintf("%s, %s mm apart", naming(p.a, p.b), mm(math.Max(p.d-2*r, 0)))})
	}

	neck := func(d float64) float64 {
		if d >= 2*r {
			return 0
		}
		return 2 * math.Sqrt(r*r-d*d/4)
	}
	joint := CheckItem{ID: "joints", Label: "Joints", Required: true, Status: StatusPass, Evidence: evidence, Limit: need, Value: math.Inf(1)}
	var jointProblems []string
	for _, j := range joints {
		k := [2]int{min(j[0], j[1]), max(j[0], j[1])}
		p := scan.between[k]
		if at, ok := met[k]; ok {
			p = &at
		}
		if p == nil || !p.found || p.d >= 2*r {
			jointProblems = append(jointProblems, fmt.Sprintf("curves %d and %d do not meet", k[0]+1, k[1]+1))
			joint.Value = 0
			continue
		}
		w := neck(p.d + errOf(*p))
		joint.Value = math.Min(joint.Value, w)
		if w < need {
			jointProblems = append(jointProblems, fmt.Sprintf("curves %d and %d meet with a %s mm neck", k[0]+1, k[1]+1, mm(w)))
			out.Markers = append(out.Markers, PathMarker{Kind: "joint", At: p.at, Members: []int{k[0], k[1]}, Detail: "a thin joint"})
		}
		// Parts of their own, which the slicer unites.
		if !(alone[k[0]] && alone[k[1]]) {
			unite(k[0], k[1])
		}
	}
	switch {
	case len(joints) > 0 && len(joints) == len(met) && len(chases) == 1 && len(jointProblems) == 0:
		joint.Detail = fmt.Sprintf("%s where they end together, the thinnest neck %s mm", chases[0].joinedPaths(ms), mm(joint.Value))
	case len(joints) == 0:
		joint.Value, joint.Detail = 0, "no joints declared"
	case len(jointProblems) > 0:
		joint.Status = StatusFail
		joint.Detail = strings.Join(jointProblems, "; ")
		joint.Hint = "Move the curves together, thicken the tube, or remove the joint."
	default:
		joint.Detail = fmt.Sprintf("%d joints, the thinnest neck %s mm", len(joints), mm(joint.Value))
	}
	add(joint)
	for _, f := range frames {
		var own []FrameworkJoint
		for _, j := range sourceJoints {
			if paths[j.Members[0]].source == f.Source {
				own = append(own, j)
			}
		}
		add(junctions(ms, paths, own, r, c, f, out))
		f.Joints = append(f.Joints, own...)
		out.Framework = f
	}

	// Base contacts: every member whose tube reaches into the base.
	if base != nil {
		bc := CheckItem{ID: "base", Label: "Base contact", Required: true, Evidence: Conservative, Limit: need, Value: math.Inf(1)}
		touching := 0
		for _, m := range ms {
			low := math.Inf(1)
			for _, p := range m.p {
				low = math.Min(low, p[2])
			}
			depth := base.top - (low - r)
			if depth <= 0 {
				continue
			}
			w := 2 * r
			if depth < r {
				w = 2 * math.Sqrt(r*r-(r-depth)*(r-depth))
			}
			m.base = true
			touching++
			bc.Value = math.Min(bc.Value, w)
		}
		switch {
		case touching == 0:
			bc.Status, bc.Value, bc.Detail = StatusFail, 0, "no curve reaches the base"
		default:
			bc.Status = pass(bc.Value >= need)
			bc.Detail = fmt.Sprintf("%d of %d curves sit in the base, the narrowest contact %s mm wide", touching, len(ms), mm(bc.Value))
			bc.Hint = hintIf(bc.Value < need, "Sink the curves deeper into the base.")
		}
		add(bc)
	}
	if q.Separate != nil {
		var afloat []string
		for _, m := range ms {
			if !m.base {
				afloat = append(afloat, m.label)
			}
		}
		if len(afloat) > 0 {
			verb := "never reaches"
			if len(afloat) > 1 {
				verb = "never reach"
			}
			return nil, &FieldError{"separate", fmt.Sprintf("%s %s the disk, so no foot can hold it there. Leave it out, tilt the piece, or print it joined.", listed(afloat), verb)}
		}
	}
	for _, item := range room {
		add(item)
	}
	var rods []*Mesh
	var rodNames []string
	var posts []standingPost
	if len(q.Posts) > 0 {
		var item CheckItem
		var marks []PathMarker
		if posts, item, marks, err = standPosts(q.Posts, ms, r, c, need); err != nil {
			return nil, err
		}
		for k, p := range posts {
			rods = append(rods, rod(p, q.Tolerance))
			rodNames = append(rodNames, fmt.Sprintf("Post %d", k+1))
		}
		add(item)
		out.Markers = append(out.Markers, marks...)
		out.rods = rods
	}
	var tied []tieRod
	for _, f := range families {
		ties := q.Sources[f.Source].Family.Ties
		if ties == nil {
			continue
		}
		// A width out of range is refused below, under its own field.
		if within(ties.Diameter, need, 2*r) {
			if lim.Triangles -= ties.triangles(len(familyOf[f.Source]), q.Tolerance); lim.Triangles <= 0 {
				return nil, limitError{"triangles"}
			}
		}
		places, standing, item, marks, err := tieFamily(fmt.Sprintf("sources.%d.family.ties", f.Source), *ties, ms, familyOf[f.Source], r, c, need)
		if err != nil {
			return nil, err
		}
		f.Ties = places
		add(item)
		out.Markers = append(out.Markers, marks...)
		i := 0
		for k, p := range places {
			for range p.Rods {
				rods = append(rods, standing[i].mesh(ties.Diameter/2, q.Tolerance))
				rodNames = append(rodNames, fmt.Sprintf("Tie %d, %s to %s", k+1, strings.ToLower(ms[standing[i].from[0]].label), strings.ToLower(ms[standing[i].from[1]].label)))
				i++
			}
		}
		tied = append(tied, standing...)
		out.rods = rods
	}
	if len(out.Flights) > 0 && base != nil && q.Separate == nil {
		out.Stand = newStand(ms, r, seat{out.BaseCenter, base.R, base.top}, endJoints(met, ms)).report(posts)
		out.Stand.Contacts = len(out.contacts)
		mass := tubeCenter(ms)
		out.Stand.Tip = math.Atan2(base.R-math.Hypot(mass[0]-out.BaseCenter[0], mass[1]-out.BaseCenter[1]), mass[2]) * 180 / math.Pi
		add(out.Stand.item(ms, r, self.Value < 0 || clear.Value < 0))
	}
	out.Stats.Phases.Paths = phase()

	// The tubes: every curve swept, every one in the union field, or
	// (automatic) the union only for curves joined to another or bending
	// tighter than the tube.
	size := map[int]int{}
	for i := range ms {
		size[find(i)]++
	}
	var swept, unioned []*member
	for i, m := range ms {
		switch {
		case q.Policy == PolicyUnion:
			unioned = append(unioned, m)
		case q.Policy == PolicySweep:
			swept = append(swept, m)
		case size[find(i)] > 1 || !(m.minRadius() > r):
			unioned = append(unioned, m)
		default:
			swept = append(swept, m)
		}
	}
	mesh := &Mesh{}
	// A joined chase's paths are parts of their own, each swept or a union by
	// itself. One that curls tighter than the tube only where it is joined is
	// swept as far as that, and its last turn built with the others' it meets:
	// the joint, one more part, in the union field.
	var lone, turns [][]*member
	arms := map[int]*member{}
	if len(alone) > 0 {
		own := func(list []*member) (rest, mine []*member) {
			for _, m := range list {
				if alone[slices.Index(ms, m)] {
					mine = append(mine, m)
				} else {
					rest = append(rest, m)
				}
			}
			return rest, mine
		}
		var bent, smooth []*member
		swept, smooth = own(swept)
		unioned, bent = own(unioned)
		for _, m := range smooth {
			arms[slices.Index(ms, m)] = m
		}
		ends := map[int][]*member{}
		var order []int
		for _, m := range bent {
			i := slices.Index(ms, m)
			arm, turn := m.split(heldIn[i], r)
			if arm == nil || q.Policy != PolicyAuto {
				lone = append(lone, []*member{m})
				continue
			}
			arms[i] = arm
			first := i
			for k := range met {
				if k[0] == i || k[1] == i {
					first = min(first, k[0], k[1])
				}
			}
			if ends[first] == nil {
				order = append(order, first)
			}
			ends[first] = append(ends[first], turn)
		}
		for _, k := range order {
			turns = append(turns, ends[k])
		}
	}
	// bodies are where the solids meshed apart from one another start: the
	// tubes together, then each of a joined chase's alone, in order, and its
	// joints.
	type body struct{ v, t int }
	var bodies []body
	begin := func() { bodies = append(bodies, body{len(mesh.V), len(mesh.T)}) }
	bodyOf, jointBody := map[int]int{}, len(ms)+1
	sides := sweepSides(r, q.Tolerance)
	if len(swept)+len(arms) > 0 {
		out.Sides = sides
	}
	if len(swept)+len(unioned) > 0 {
		begin()
	}
	if len(swept) > 0 {
		sw, err := sweepMesh(swept, r, sides, lim)
		if err != nil {
			return nil, err
		}
		mesh.append(sw)
	}
	var apartMade []*Mesh
	entered := q.Grid
	q.Grid = 0
	// A joined chase's paths are each a union of their own, and so are its joints.
	var batches [][]*member
	if len(unioned) > 0 {
		batches = append(batches, unioned)
	}
	batches = slices.Concat(batches, lone, turns)
	if len(batches) > 0 {
		h := entered
		auto := h == 0
		if auto {
			// Fine enough for the shape (r/4) and to keep parts a clearance
			// apart (c/2), coarsened to keep the estimated triangles, about
			// nine per h² of surface (measured on tori and knots), within
			// 70% of what unionTriangles leaves. It never passes r/2.
			aim := max(1000, min(lim.Triangles-len(mesh.T)/3, unionTriangles-len(mesh.T)/3))
			area := 0.
			for _, m := range slices.Concat(batches...) {
				area += 2 * math.Pi * r * m.length
				if !m.closed {
					area += 4 * math.Pi * r * r
				}
			}
			h = math.Max(0.05, math.Min(0.5, math.Min(r/4, c/2)))
			h = math.Min(r/2, math.Max(h, math.Sqrt(unionDensity*area/(0.7*float64(aim)))))
		}
		made := make([]*Mesh, len(batches))
		for {
			left := lim
			left.Triangles -= len(mesh.T) / 3
			out.Stats.Blocks, out.Stats.Nodes, out.Stats.Evaluations = 0, 0, 0
			for k, batch := range batches {
				var work unionWork
				made[k], work, err = unionMesh(batch, r, h, left)
				out.Stats.Blocks += work.blocks
				out.Stats.Nodes += work.nodes
				out.Stats.Evaluations += work.evaluations
				if err != nil {
					break
				}
				left.Nodes -= work.nodes
				left.Evaluations -= work.evaluations
				left.Triangles -= len(made[k].T) / 3
			}
			// An automatic step coarsens toward r/2 when the field would
			// pass its ceilings; an entered one is refused.
			if auto && err != nil && errors.Is(err, ErrLimit) && out.Stats.Nodes > 0 && h*1.25 <= r/2 &&
				(out.Stats.Nodes > lim.Nodes || out.Stats.Evaluations > lim.Evaluations) {
				h *= 1.25
				continue
			}
			break
		}
		if err != nil {
			return nil, err
		}
		filled, volume := 0, 0.
		for _, un := range made {
			n, v := fillPockets(un, h*h*h)
			filled, volume = filled+n, volume+v
		}
		if filled > 0 {
			add(CheckItem{ID: "pockets", Label: "Sub-cell pockets", Evidence: Measured, Status: StatusWarn, Value: float64(filled), Limit: h * h * h,
				Detail: fmt.Sprintf("%d sealed pockets, %.2g mm³ in all, each smaller than one grid cell, were filled: they sit in creases narrower than the grid resolves", filled, volume)})
		}
		if len(unioned) > 0 {
			mesh.append(made[0])
			made = made[1:]
		}
		apartMade = made
		out.Grid = h
		q.Grid = h
		grid := CheckItem{ID: "grid", Label: "Grid step", Evidence: Exact, Value: h, Limit: c / math.Sqrt(3)}
		if h*math.Sqrt(3) < c {
			grid.Status, grid.Detail = StatusPass, fmt.Sprintf("%s mm: parts the clearance apart cannot be joined by the grid", mm(h))
		} else {
			grid.Status, grid.Detail = StatusWarn, fmt.Sprintf("%s mm is coarse for the clearance; the measured gap still decides", mm(h))
		}
		add(grid)
	}
	// A joined chase's paths, each alone, in chase order.
	for i := range ms {
		if !alone[i] {
			continue
		}
		bodyOf[i] = len(bodies)
		begin()
		arm := arms[i]
		if arm == nil {
			mesh.append(apartMade[0])
			apartMade = apartMade[1:]
			continue
		}
		left := lim
		left.Triangles -= len(mesh.T) / 3
		sw, err := sweepMesh([]*member{arm}, r, sides, left)
		if err != nil {
			return nil, err
		}
		mesh.append(sw)
	}
	if len(apartMade) > 0 {
		jointBody = len(bodies)
	}
	for _, m := range apartMade {
		begin()
		mesh.append(m)
	}
	// The base is an exact disk, a part of its own: the slicer unions it
	// with the tubes sunk into it.
	var plate *Mesh
	if base != nil {
		plate = diskMesh(base.R, base.top, q.Tolerance)
		for i := 0; i < len(plate.V); i += 3 {
			plate.V[i] += out.BaseCenter[0]
			plate.V[i+1] += out.BaseCenter[1]
		}
	}
	// The lowest vertex on the bed, exactly; a base's bottom is already.
	if plate == nil {
		zmin := math.Inf(1)
		for i := 2; i < len(mesh.V); i += 3 {
			zmin = math.Min(zmin, mesh.V[i])
		}
		for i := 2; i < len(mesh.V); i += 3 {
			mesh.V[i] -= zmin
		}
		for _, m := range ms {
			m.shift(vec3{0, 0, -zmin})
		}
		out.Offset[2] -= zmin
	}
	out.Stats.Phases.Build = phase()

	// The mesh alone, then what each piece holds.
	var rep Report
	if len(alone) == 0 {
		rep = Check(mesh, Limits{PairTests: lim.PairTests, Triangles: lim.Triangles})
	} else {
		// Parts that overlap where they are joined: each is checked alone.
		tests := lim.PairTests
		for k, b := range bodies {
			end := body{len(mesh.V), len(mesh.T)}
			if k+1 < len(bodies) {
				end = bodies[k+1]
			}
			one := &Mesh{V: mesh.V[b.v:end.v], T: slices.Clone(mesh.T[b.t:end.t])}
			for i := range one.T {
				one.T[i] -= int32(b.v / 3)
			}
			part := Check(one, Limits{PairTests: max(1, tests), Triangles: lim.Triangles})
			tests -= part.PairTests
			rep = rep.with(part, k == 0)
		}
	}
	out.Mesh = rep
	out.Stats.PairTests = rep.PairTests
	meshItem := CheckItem{ID: "mesh", Label: "Closed solid", Required: true, Evidence: Measured, Value: float64(rep.SelfIntersections + rep.Touching)}
	switch {
	case rep.Unresolved:
		meshItem.Status, meshItem.Detail = StatusUnresolved, "the triangle-pair ceiling stopped the check"
	case rep.Valid():
		meshItem.Status, meshItem.Detail = StatusPass, fmt.Sprintf("closed and outward, %s triangles, no crossings", grouped(float64(len(mesh.T)/3)))
	case rep.Nested > 0 && rep.SelfIntersections == 0 && rep.Touching == 0 && rep.Closed:
		meshItem.Status = StatusFail
		meshItem.Detail = fmt.Sprintf("strands overlap and enclose %d hollow pockets", rep.Nested)
		meshItem.Hint = "Thin the tube or enlarge the size, so the strands keep apart."
	default:
		meshItem.Status = StatusFail
		meshItem.Detail = fmt.Sprintf("%d crossing and %d touching triangle pairs, %d open edges", rep.SelfIntersections, rep.Touching, rep.Boundary)
		meshItem.Hint = "The tube passes through itself: thin it, or choose automatic or the union field."
	}
	add(meshItem)
	if plate != nil {
		// The disk is checked as a solid of its own.
		if pr := Check(plate, Limits{PairTests: lim.PairTests, Triangles: lim.Triangles}); !pr.Valid() {
			for k := range checks {
				if checks[k].ID == "base" {
					checks[k].Status, checks[k].Detail = StatusFail, "the base is not a closed solid"
				}
			}
		}
	}

	parts, pieces := triangleComponents(mesh)
	out.Components = make([]ComponentReport, pieces)
	for t := range len(mesh.T) / 3 {
		a, b, cc := mesh.vertex(mesh.T[3*t]), mesh.vertex(mesh.T[3*t+1]), mesh.vertex(mesh.T[3*t+2])
		out.Components[parts[t]].Volume += a.dot(b.cross(cc)) / 6
		if jointBody < len(bodies) && 3*t >= bodies[jointBody].t {
			out.Components[parts[t]].Joint = true
		}
	}
	// Membership by ray parity from each centerline's first sample, inside
	// its own tube, and from the base's center.
	owner := func(p vec3) int {
		out.Stats.RayTests += len(mesh.T) / 3
		return slices.Index(insideParity(mesh, parts, pieces, p), true)
	}
	out.Members = make([]MemberReport, len(ms))
	identity := CheckItem{ID: "identity", Label: "Pieces hold their curves", Required: true, Evidence: Measured, Status: StatusPass, Value: float64(pieces)}
	if (len(ms)+1)*(len(mesh.T)/3) > lim.PairTests {
		identity.Status, identity.Detail = StatusUnresolved, "the ray ceiling stopped the check"
	} else {
		var problems []string
		group := map[int]int{} // a group's piece
		pieceGroup := map[int]int{}
		held := make([]bool, pieces)
		assign := func(who int, label string, p vec3) {
			k := -1
			if b, ok := bodyOf[who]; ok {
				// Another path's tube may hold this place too.
				out.Stats.RayTests += len(mesh.T) / 3
				if own := int(parts[bodies[b].t/3]); insideParity(mesh, parts, pieces, p)[own] {
					k = own
				}
			} else {
				k = owner(p)
			}
			if k < 0 {
				problems = append(problems, label+" is in no piece")
				return
			}
			held[k] = true
			g := find(who)
			if pk, ok := group[g]; ok && pk != k {
				problems = append(problems, label+" is apart from the curves it joins")
			} else {
				group[g] = k
			}
			if pg, ok := pieceGroup[k]; ok && pg != g {
				problems = append(problems, label+" is fused to a piece it should not touch")
			} else {
				pieceGroup[k] = g
			}
			out.Members[who].Component = k
		}
		for i, m := range ms {
			assign(i, fmt.Sprintf("curve %d", i+1), m.p[0])
		}
		for k, h := range held {
			if !h && !out.Components[k].Joint {
				problems = append(problems, fmt.Sprintf("piece %d holds no curve", k+1))
			}
		}
		for k, g := range pieceGroup {
			for i := range ms {
				if find(i) == g {
					out.Components[k].Members = append(out.Components[k].Members, i)
				}
			}
		}
		if len(problems) > 0 {
			identity.Status = StatusFail
			identity.Detail = strings.Join(problems, "; ")
			identity.Hint = "Parts meant to stay apart are joined in the solid, or a joint did not form: raise the clearance or refine the grid."
		} else {
			identity.Detail = "the piece holds every curve"
			if pieces > 1 {
				identity.Detail = fmt.Sprintf("%d pieces, each holding the curves it should", pieces)
			}
			if len(met) > 0 {
				identity.Detail = fmt.Sprintf("%d paths, each a closed part that holds its own", len(ms))
			}
		}
	}
	add(identity)
	for k := range out.Components {
		if out.Components[k].Members == nil {
			out.Components[k].Members = []int{}
		}
	}
	for i, m := range ms {
		mr := out.Members[i]
		mr.ID, mr.Label, mr.Source, mr.Closed, mr.Length, mr.Samples, mr.Error = m.id, m.label, m.source, m.closed, m.length, len(m.p), m.err
		mr.Evidence = Sampled
		if m.exact {
			mr.Evidence = Exact
		}
		mr.Base = m.base
		mr.Corners = m.corners
		// A straight member has no bend: its least radius reads 0. Corners
		// are counted apart.
		k := 0.
		for _, v := range m.kappa {
			if !math.IsInf(v, 1) {
				k = math.Max(k, v)
			}
		}
		if k > 0 {
			mr.MinRadius = 1 / k
		}
		out.Members[i] = mr
	}
	// What prints as separate objects: the pieces, with every one that sits
	// in the base, and every two a tie holds, joined by the slicer.
	groups := make([]int, pieces+1) // the last is the base
	for k := range groups {
		groups[k] = k
	}
	unify := func(a, b int) {
		if a, b = groups[a], groups[b]; a != b {
			for k := range groups {
				if groups[k] == a {
					groups[k] = b
				}
			}
		}
	}
	if plate != nil {
		for k := range pieces {
			for _, i := range out.Components[k].Members {
				if ms[i].base {
					unify(k, pieces)
				}
			}
		}
	}
	for _, t := range tied {
		unify(out.Members[t.from[0]].Component, out.Members[t.from[1]].Component)
	}
	// Parts joined where they end are one piece; pieceOf says which.
	pieceOf := slices.Clone(parts)
	if len(met) > 0 {
		one := make([]int32, pieces)
		for k := range one {
			one[k] = int32(k)
		}
		for _, j := range joints {
			if _, ok := met[j]; !ok {
				continue
			}
			a, b := out.Members[j[0]].Component, out.Members[j[1]].Component
			unify(a, b)
			for k, from := range one {
				if from == one[b] && k != b {
					one[k] = one[a]
				}
			}
			one[b] = one[a]
		}
		// A joint is the piece of the paths whose last turns it holds.
		for k := range out.Components {
			if !out.Components[k].Joint {
				continue
			}
			at := 3 * slices.Index(parts, int32(k))
			for i, turn := range turns {
				if bodies[jointBody+i].t <= at && (jointBody+i+1 == len(bodies) || at < bodies[jointBody+i+1].t) {
					with := slices.IndexFunc(ms, func(m *member) bool { return m.id == turn[0].id })
					unify(out.Members[with].Component, k)
					one[k] = one[out.Members[with].Component]
				}
			}
		}
		for t, k := range parts {
			pieceOf[t] = one[k]
		}
	}
	if plate == nil {
		groups = groups[:pieces]
	}
	slices.Sort(groups)
	printed := len(slices.Compact(groups))
	pieceItem := CheckItem{ID: "pieces", Label: "Pieces", Evidence: Measured, Value: float64(printed), Status: StatusPass, Detail: "one piece"}
	switch {
	case printed == 1 && len(met) > 0:
		pieceItem.Detail = "one piece: the slicer joins the paths where they end together"
	case printed == 1 && len(tied) > 0:
		pieceItem.Detail = "one piece: the slicer joins the curves through their ties"
	case plate != nil && printed == 1:
		pieceItem.Detail = "one piece: the base and the tubes the slicer joins to it"
	case printed > 1:
		pieceItem.Status, pieceItem.Detail = StatusWarn, fmt.Sprintf("%d separate pieces, printed together but not joined", printed)
	}
	add(pieceItem)

	// The measured gap between pieces. Flights and families already refused by
	// the clearance need no measuring, which is slow where they overlap all along.
	severed := slices.ContainsFunc(pieceOf, func(k int32) bool { return k != pieceOf[0] })
	if severed && (len(out.Flights) == 0 && len(families) == 0 || clear.Status == StatusPass) {
		g, at, found, tests, unresolved := pieceGap(mesh, pieceOf, 2*c, lim.PairTests)
		out.Stats.GapTests = tests
		gi := CheckItem{ID: "gap", Label: "Measured gap", Required: true, Evidence: Measured, Limit: c, Value: g}
		switch {
		case unresolved:
			gi.Status, gi.Detail = StatusUnresolved, "the triangle-pair ceiling stopped the measurement"
		case !found:
			gi.Status, gi.Value, gi.Detail = StatusPass, 2*c, fmt.Sprintf("no pieces within %s mm of each other", mm(2*c))
		default:
			gi.Status = pass(g >= c)
			gi.Detail = fmt.Sprintf("the nearest pieces are %s mm apart", mm(g))
			gi.Hint = hintIf(g < c, "Thin the tube or enlarge the size.")
			if g < c {
				out.Markers = append(out.Markers, PathMarker{Kind: "gap", At: at, Members: []int{}, Detail: gi.Detail})
			}
		}
		add(gi)
	}
	// Weyl's tube formula, where it applies: πr²L per member, plus a ball
	// for an open member's two caps.
	if len(joints) == 0 && self.Status == StatusPass && clear.Status == StatusPass && tight > r {
		want := 0.
		for _, m := range ms {
			want += math.Pi * r * r * m.length
			if !m.closed {
				want += 4 * math.Pi * r * r * r / 3
			}
		}
		rel := rep.Volume/want - 1
		add(CheckItem{ID: "volume", Label: "Volume", Evidence: Measured, Value: rep.Volume, Limit: want, Status: map[bool]Status{true: StatusPass, false: StatusWarn}[math.Abs(rel) <= 0.02],
			Detail: fmt.Sprintf("%s mm³, %s%% from the tube formula's %s mm³", grouped(math.Round(rep.Volume)), mm(100*rel), grouped(math.Round(want)))})
	}
	// Printed separately: feet, the pocketed disk, the route and the files.
	var apart *apartInput
	if q.Separate != nil {
		margin := make([]float64, len(ms))
		for i, m := range ms {
			if slices.Contains(unioned, m) {
				margin[i] = out.Grid
			}
		}
		apart = &apartInput{q: q, ms: ms, mesh: mesh, parts: parts, components: pieces, members: out.Members, R: base.R, top: base.top, r: r, margin: margin,
			origin: [2]float64{out.Offset[0], out.Offset[1]}}
	}
	// The whole print: tubes and base, drawn and saved together.
	out.Solid = &Mesh{}
	out.Solid.append(mesh)
	out.Parts = parts
	if apart != nil {
		rep, solid, disk, labels, more, each, all, err := apart.build(lim)
		if err != nil {
			return nil, err
		}
		out.Separate, out.Solid, out.Parts, out.PiecePackages, out.Package = rep, solid, labels, each, all
		out.BaseRadius = rep.Radius
		for k := range checks {
			if checks[k].ID == "pieces" {
				checks[k].Status = StatusPass
				checks[k].Value = float64(len(rep.Pieces))
				checks[k].Detail = fmt.Sprintf("%d pieces and the disk, each printed on its own", len(rep.Pieces)-1)
			}
		}
		checks = append(checks, more...)
		out.Components = append(out.Components, ComponentReport{Members: []int{}, Base: true, Volume: Check(&Mesh{V: disk.V, T: disk.T}, Limits{}).Volume})
	} else if plate != nil {
		out.Solid.append(plate)
		for range len(plate.T) / 3 {
			out.Parts = append(out.Parts, int32(pieces))
		}
		out.Components = append(out.Components, ComponentReport{Members: []int{}, Base: true, Volume: math.Pi * base.R * base.R * base.top})
	}
	if plate == nil && len(rods) > 0 {
		// Ties without a disk are the furniture alone.
		out.Components = append(out.Components, ComponentReport{Members: []int{}, Base: true})
	}
	for _, m := range rods {
		// Drawn with the base: furniture, not a piece of the curve.
		out.Solid.append(m)
		for range len(m.T) / 3 {
			out.Parts = append(out.Parts, int32(pieces))
		}
		if pr := Check(m, Limits{PairTests: lim.PairTests, Triangles: lim.Triangles}); !pr.Valid() {
			for k := range checks {
				if checks[k].ID == "posts" {
					checks[k].Status, checks[k].Detail = StatusFail, "a post is not a closed solid"
				}
				if checks[k].ID == "ties" {
					checks[k].Status, checks[k].Detail = StatusFail, "a tie is not a closed solid"
				}
			}
		}
	}
	out.Stats.Triangles, out.Stats.Vertices = len(out.Solid.T)/3, len(out.Solid.V)/3
	whole := Check(&Mesh{V: out.Solid.V}, Limits{})
	extent := vec3(whole.Max).sub(whole.Min)
	if out.Separate != nil {
		// Each piece prints on its own: the largest piece must fit.
		extent = vec3{}
		for _, pr := range out.Separate.Pieces {
			for k := range 3 {
				extent[k] = math.Max(extent[k], pr.Size[k])
			}
		}
	}
	env := q.Profile.Envelope
	fits := extent[0] <= env[0] && extent[1] <= env[1] && extent[2] <= env[2]
	add(CheckItem{ID: "envelope", Label: "Build volume", Required: true, Status: pass(fits), Evidence: Measured, Value: math.Max(extent[0], math.Max(extent[1], extent[2])),
		Limit: math.Min(env[0], math.Min(env[1], env[2])), Detail: fmt.Sprintf("%s × %s × %s mm", mm(extent[0]), mm(extent[1]), mm(extent[2])),
		Hint: hintIf(!fits, "Reduce the size, or turn the piece in the slicer.")})
	for _, f := range chases {
		of := []int{}
		for k, w := range paths {
			if w.source == f.Source {
				of = append(of, k)
			}
		}
		f.moments(ms, of)
		if len(out.Sources) == 1 {
			out.Chase = f
		}
	}
	out.Stats.Phases.Validate = phase()

	out.Checks = checks
	out.Validated = true
	for _, ci := range checks {
		if ci.Required && ci.Status != StatusPass {
			out.Validated = false
		}
	}
	if out.Markers == nil {
		out.Markers = []PathMarker{}
	}
	out.Settings = q
	settings, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	if out.Separate == nil {
		var pkg bytes.Buffer
		parts3mf := []*Mesh{mesh}
		if plate != nil {
			parts3mf = append(parts3mf, plate)
		}
		parts3mf = append(parts3mf, rods...)
		info := PackageInfo{Title: "Tangent Garden path solid", Settings: settings, Translate: [2]float64{env[0] / 2, env[1] / 2}}
		// writeNamed writes the curves' parts, then the disk and the rods.
		writeNamed := func(named []modelPart) error {
			if plate != nil {
				named = append(named, modelPart{mesh: plate, name: "Base"})
			}
			for k, m := range rods {
				named = append(named, modelPart{mesh: m, name: rodNames[k]})
			}
			model, long, err := writeModel(named, info, Limits{Package: lim.Package})
			if err != nil {
				return err
			}
			return writePackage(&pkg, model, long, Limits{Package: lim.Package})
		}
		if out.Framework != nil {
			// A framework's provenance: its source joints and, apart, any
			// joints made for printing.
			if info.Source, err = json.Marshal(out.Framework); err != nil {
				return nil, err
			}
		}
		if out.Family != nil {
			// Its members are named parts, in the family's order, then the disk
			// and the ties, with what became of every slot.
			info.Title = "Tangent Garden family"
			if info.Source, err = json.Marshal(out.Family); err != nil {
				return nil, err
			}
			named := namedParts(mesh, parts, ms, out.Components[:pieces], func(held []int) string { return out.Family.partName(ms, held) })
			if err := writeNamed(named); err != nil {
				return nil, err
			}
		} else if out.Chase != nil {
			// Each pursuer's path is a part, in chase order, then the disk and the
			// posts. What it is drawn in on the page is no property of the file.
			info.Title = "Tangent Garden chase"
			if info.Source, err = json.Marshal(out.Chase); err != nil {
				return nil, err
			}
			if err := writeNamed(namedParts(mesh, parts, ms, out.Components[:pieces], func(held []int) string {
				if len(held) == 0 {
					return "Joint"
				}
				names := make([]string, len(held))
				for i, k := range held {
					names[i] = ms[k].label
				}
				return listed(names)
			})); err != nil {
				return nil, err
			}
		} else if err := Write3MFParts(&pkg, parts3mf, info, Limits{Package: lim.Package}); err != nil {
			return nil, err
		}
		out.Package = pkg.Bytes()
	}
	out.Stats.PackageBytes = len(out.Package)
	for _, p := range out.PiecePackages {
		out.Stats.PackageBytes += len(p)
	}
	out.Stats.Phases.Package = phase()
	out.Stats.Milliseconds = float64(time.Since(started).Microseconds()) / 1000
	return out, nil
}

// solverItem reports the solver's own error over every flight, in
// millimeters, against the path error, and from when it passes that.
func solverItem(flights []FlightReport, tolerance float64, of string) CheckItem {
	ci := CheckItem{ID: "solver", Label: "Solver's own error", Status: StatusPass, Evidence: Sampled, Limit: tolerance}
	parts, known := math.Inf(1), math.Inf(1)
	for _, f := range flights {
		ci.Value = math.Max(ci.Value, f.Solver)
		if f.Solver > tolerance {
			parts = math.Min(parts, f.Parts)
		}
		if f.Known < f.End {
			known = math.Min(known, f.Known)
		}
	}
	at := func(t float64) string { return strconv.FormatFloat(t, 'g', 4, 64) }
	switch {
	case !math.IsInf(parts, 1):
		ci.Status = StatusWarn
		ci.Detail = fmt.Sprintf("past t = %s the replay strays from the %s's true path by more than the path error, by about %s mm at most: a real path of the solver, one of many near this start", at(parts), of, mm(ci.Value))
	case !math.IsInf(known, 1):
		ci.Status = StatusWarn
		ci.Detail = fmt.Sprintf("past t = %s it could not be estimated: a finer solution runs out of steps there", at(known))
	case ci.Value < 0.001:
		ci.Detail = fmt.Sprintf("the replay lies within about 0.001 mm of the %s's true path", of)
	default:
		ci.Detail = fmt.Sprintf("the replay lies within about %s mm of the %s's true path", mm(ci.Value), of)
	}
	return ci
}

func hintIf(ok bool, hint string) string {
	if ok {
		return hint
	}
	return ""
}

// append adds another mesh's vertices and triangles.
func (m *Mesh) append(o *Mesh) {
	base := int32(len(m.V) / 3)
	m.V = append(m.V, o.V...)
	for _, t := range o.T {
		m.T = append(m.T, base+t)
	}
}

// diskMesh is the base: a cylinder of radius R from z = 0 to top about the
// z axis, its rim cut into at least 360 equal chords, each with a sagitta
// within a quarter of eps, so that it reads as a circle, not a polygon.
func diskMesh(R, top, eps float64) *Mesh {
	n := 360
	if eps/4 < R {
		n = max(n, int(math.Ceil(math.Pi/math.Acos(1-eps/4/R))))
	}
	m := &Mesh{V: []float64{0, 0, 0, 0, 0, top}}
	for k := range n {
		s, c := math.Sincos(2 * math.Pi * float64(k) / float64(n))
		m.V = append(m.V, R*c, R*s, 0, R*c, R*s, top)
	}
	b := func(k int) int32 { return int32(2 + 2*(k%n)) }
	t := func(k int) int32 { return b(k) + 1 }
	for k := range n {
		m.T = append(m.T, 1, t(k), t(k+1), 0, b(k+1), b(k), b(k), b(k+1), t(k+1), b(k), t(k+1), t(k))
	}
	return m
}
