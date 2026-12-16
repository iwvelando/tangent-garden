package physical

import "math"

// Several objects on one bed: the spacing between them, the corner they
// keep clear, and rows of pieces about the bed's middle.

// bedSpacing is the space between objects on a bed, in millimeters.
const bedSpacing = 5

// bedCorner is the bed's front left corner, kept clear of objects: the
// X1-Carbon reserves 18 by 28 mm of it (its machine profile's
// bed_exclude_area), and Bambu Studio refuses an object too near.
var bedCorner = [2]float64{18 + bedSpacing, 28 + bedSpacing}

// inBedCorner reports whether an object whose box starts at p reaches into
// the corner.
func inBedCorner(p [2]float64) bool { return p[0] < bedCorner[0] && p[1] < bedCorner[1] }

// bedRows lays boxes of the given sizes out in rows bedSpacing apart, in
// order, the first row at the back: each row centered, and all of them
// about the bed's middle. It returns each box's least corner, whether they
// fit the bed, and whether they keep bedCorner clear. A row that would
// reach into the corner moves right of it; when one is too wide for that,
// every row is kept narrow enough, and when they are then too many, the
// full rows move to the back.
func bedRows(sizes [][2]float64, env [3]float64) (at [][2]float64, fits, clear bool) {
	// Rows at most wide across, their block moved back by share of the room
	// before and behind it: 0 in the middle, 1 at the back.
	lay := func(wide, share float64) (at [][2]float64, fits, clear bool) {
		type row struct {
			first, end  int
			width, deep float64
		}
		var rows []row
		total := -float64(bedSpacing)
		fits = true
		for i, s := range sizes {
			n := len(rows) - 1
			if n < 0 || rows[n].width+bedSpacing+s[0] > wide {
				rows, n = append(rows, row{first: i, width: -bedSpacing}), n+1
			}
			r := &rows[n]
			r.end, r.width, r.deep = i+1, r.width+bedSpacing+s[0], math.Max(r.deep, s[1])
			fits = fits && r.width <= wide
		}
		for _, r := range rows {
			total += r.deep + bedSpacing
		}
		fits = fits && total <= env[1]
		at, clear = make([][2]float64, len(sizes)), true
		// The back edge of the next row.
		y := (env[1]+total)/2 + share*(env[1]-total)/2
		for _, r := range rows {
			place := func(x float64) (ok bool) {
				ok = true
				for i := r.first; i < r.end; i++ {
					at[i] = [2]float64{x, y - (r.deep+sizes[i][1])/2}
					x += sizes[i][0] + bedSpacing
					ok = ok && !inBedCorner(at[i])
				}
				return
			}
			if x := (env[0] - r.width) / 2; !place(x) {
				if bedCorner[0]+r.width <= env[0] {
					place(bedCorner[0])
				} else {
					clear = false
				}
			}
			y -= r.deep + bedSpacing
		}
		return
	}
	at, fits, clear = lay(env[0], 0)
	if !fits || clear {
		return
	}
	for _, o := range [][2]float64{{env[0] - bedCorner[0], 0}, {env[0], 1}} {
		if a, f, c := lay(o[0], o[1]); f && c {
			return a, true, true
		}
	}
	return
}

// printsTogether reports whether one file can hold pieces laid out so.
// Pieces that fit but cannot clear the corner are withheld from the
// X1-Carbon alone, whose slicer would refuse the file; other printers
// reserve no corner.
func (p Profile) printsTogether(fits, clear bool) bool {
	return fits && (clear || p.ID != bambuX1C)
}
