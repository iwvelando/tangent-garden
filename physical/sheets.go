package physical

// Solids built from flat faces and upright walls: faces at any height over
// polygons of one shared point list, and walls between two heights along
// its edges. A corner is one vertex per point and height, so pieces that
// name the same points share their edges exactly and nothing is welded.

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"slices"
)

type corner struct {
	p int32
	z float64
}

type sheets struct {
	pts []complex128
	m   *Mesh
	ids map[corner]int32
}

func newSheets() *sheets { return &sheets{m: &Mesh{}, ids: map[corner]int32{}} }

func (s *sheets) point(p complex128) int32 {
	s.pts = append(s.pts, p)
	return int32(len(s.pts) - 1)
}

func (s *sheets) loop(pts []complex128) []int32 {
	l := make([]int32, len(pts))
	for i, p := range pts {
		l[i] = s.point(p)
	}
	return l
}

func (s *sheets) at(p int32, z float64) int32 {
	c := corner{p, z}
	if v, ok := s.ids[c]; ok {
		return v
	}
	v := int32(len(s.m.V) / 3)
	s.ids[c] = v
	s.m.V = append(s.m.V, real(s.pts[p]), imag(s.pts[p]), z)
	return v
}

// face fills a polygon at a height, facing up, or down.
func (s *sheets) face(p Polygon, z float64, down bool) error {
	ts, err := Triangulate(s.pts, p)
	if err != nil {
		return err
	}
	for _, t := range ts {
		a, b, c := s.at(t[0], z), s.at(t[1], z), s.at(t[2], z)
		if down {
			b, c = c, b
		}
		s.m.T = append(s.m.T, a, b, c)
	}
	return nil
}

// wall stands on the edge from a to b, facing to its right: the material is
// on its left.
func (s *sheets) wall(a, b int32, lo, hi float64) {
	al, bl, ah, bh := s.at(a, lo), s.at(b, lo), s.at(a, hi), s.at(b, hi)
	s.m.T = append(s.m.T, al, bl, bh, al, bh, ah)
}

func (s *sheets) walls(l []int32, lo, hi float64) {
	for k := range l {
		s.wall(l[k], l[(k+1)%len(l)], lo, hi)
	}
}

// cell is a piece of a plan and the heights between which it is solid,
// ascending and apart. With a roof, what faces down at the foot of its
// first span is a cone rising to that height over the cell's middle.
type cell struct {
	poly  Polygon
	solid [][2]float64
	roof  *float64
	apex  complex128
}

// extrude joins cells that share their edges point for point into one
// closed surface: a face wherever a cell's material ends, and a wall
// wherever two neighbors, or a cell and the outside, differ. Every wall is
// divided at every height any cell ends at, so no edge meets a corner.
func (s *sheets) extrude(cells []cell) error {
	var zs []float64
	for _, c := range cells {
		for _, i := range c.solid {
			zs = append(zs, i[0], i[1])
		}
	}
	slices.Sort(zs)
	zs = slices.Compact(zs)
	full := make([][]bool, len(cells))
	type edge struct{ a, b int32 }
	owner := map[edge]int{}
	for k, c := range cells {
		full[k] = make([]bool, len(zs)-1)
		for i := range full[k] {
			for _, in := range c.solid {
				full[k][i] = full[k][i] || in[0] <= zs[i] && zs[i+1] <= in[1]
			}
		}
		for _, l := range append([][]int32{c.poly.Outer}, c.poly.Holes...) {
			for i := range l {
				e := edge{l[i], l[(i+1)%len(l)]}
				if _, twice := owner[e]; twice {
					return errors.New("two pieces of a plan share an edge the same way")
				}
				owner[e] = k
			}
		}
	}
	for k, c := range cells {
		was := false
		for i := 0; i <= len(full[k]); i++ {
			is := i < len(full[k]) && full[k][i]
			switch {
			case is == was:
			case is && c.roof != nil && zs[i] == c.solid[0][0]:
				top := s.at(s.point(c.apex), *c.roof)
				for j, a := range c.poly.Outer {
					b := c.poly.Outer[(j+1)%len(c.poly.Outer)]
					s.m.T = append(s.m.T, s.at(b, zs[i]), s.at(a, zs[i]), top)
				}
			default:
				if err := s.face(c.poly, zs[i], is); err != nil {
					return err
				}
			}
			was = is
		}
		for _, l := range append([][]int32{c.poly.Outer}, c.poly.Holes...) {
			for j := range l {
				a, b := l[j], l[(j+1)%len(l)]
				other, has := owner[edge{b, a}]
				for i, f := range full[k] {
					if f && !(has && full[other][i]) {
						s.wall(a, b, zs[i], zs[i+1])
					}
				}
			}
		}
	}
	return nil
}

// lathe turns a profile, radius and height from the axis at its foot out
// and up to the axis at its top, about z as a prism of n sides.
func lathe(profile [][2]float64, n int) *Mesh {
	m := &Mesh{}
	ring := make([]int32, len(profile))
	for i, p := range profile {
		ring[i] = int32(len(m.V) / 3)
		if p[0] == 0 {
			m.V = append(m.V, 0, 0, p[1])
			continue
		}
		for k := range n {
			c := cmplx.Rect(p[0], 2*math.Pi*float64(k)/float64(n))
			m.V = append(m.V, real(c), imag(c), p[1])
		}
	}
	for i := range len(profile) - 1 {
		for k := range n {
			a, b := ring[i]+int32(k), ring[i]+int32((k+1)%n)
			c, d := ring[i+1]+int32(k), ring[i+1]+int32((k+1)%n)
			switch {
			case profile[i][0] == 0:
				m.T = append(m.T, ring[i], d, c)
			case profile[i+1][0] == 0:
				m.T = append(m.T, a, b, ring[i+1])
			default:
				m.T = append(m.T, a, b, d, a, d, c)
			}
		}
	}
	return m
}

// roundSides is how many sides a circle of radius r needs for its chords to fall
// within tol of it.
func roundSides(r, tol float64) int {
	if tol >= r {
		return 3
	}
	return max(3, int(math.Ceil(math.Pi/math.Acos(1-tol/r))))
}

// The digits as rows of three cells, top to bottom. Every stroke's cells
// join along sides, so a digit's outline never meets itself.
var digits = [10]string{
	"####.##.##.####", ".#.##..#..#.###", "###..#####..###", "###..####..####", "#.##.####..#..#",
	"####..###..####", "####..####.####", "###..#..#..#..#", "####.#####.####", "####.####..####",
}

// numeral is a number's outline, five cells tall and centered on the origin:
// its strokes counterclockwise and the holes in them clockwise, with every
// point scaled by size.
func numeral(n int, size float64) [][]complex128 {
	text := fmt.Sprint(n)
	w := 4*len(text) - 1
	on := func(c, r int) bool {
		if c < 0 || c >= w || r < 0 || r >= 5 || c%4 == 3 {
			return false
		}
		return digits[text[c/4]-'0'][3*(4-r)+c%4] == '#'
	}
	type node struct{ c, r int }
	next := map[node]node{}
	for c := range w {
		for r := range 5 {
			if !on(c, r) {
				continue
			}
			if !on(c, r-1) {
				next[node{c, r}] = node{c + 1, r}
			}
			if !on(c+1, r) {
				next[node{c + 1, r}] = node{c + 1, r + 1}
			}
			if !on(c, r+1) {
				next[node{c + 1, r + 1}] = node{c, r + 1}
			}
			if !on(c-1, r) {
				next[node{c, r + 1}] = node{c, r}
			}
		}
	}
	var out [][]complex128
	for c := range w + 1 {
		for r := range 6 {
			from := node{c, r}
			if _, ok := next[from]; !ok {
				continue
			}
			var l []node
			for at := from; ; {
				to, ok := next[at]
				if !ok {
					break
				}
				delete(next, at)
				l = append(l, at)
				at = to
			}
			var pts []complex128
			for i, p := range l {
				a, b := l[(i+len(l)-1)%len(l)], l[(i+1)%len(l)]
				if (p.c-a.c)*(b.r-p.r) != (p.r-a.r)*(b.c-p.c) {
					pts = append(pts, complex((float64(p.c)-float64(w)/2)*size, (float64(p.r)-2.5)*size))
				}
			}
			out = append(out, pts)
		}
	}
	return out
}
