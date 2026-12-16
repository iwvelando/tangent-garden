package physical

import (
	"math"
	"math/rand"
	"testing"
)

// The X1-Carbon's reserved corner, 18 × 28 mm (its machine profile's
// bed_exclude_area), and the 5 mm kept from it.
const reservedX, reservedY = 18. + 5, 28. + 5

// laidOut checks the boxes lo, hi of pieces on a bed: each on it, every two
// 5 mm apart along x or y, and none in the reserved corner. It returns the
// bounds of them all.
func laidOut(t *testing.T, name string, lo, hi [][2]float64, env [3]float64) (a, b [2]float64) {
	t.Helper()
	const tol = 1e-9
	a, b = [2]float64{math.Inf(1), math.Inf(1)}, [2]float64{math.Inf(-1), math.Inf(-1)}
	for i := range lo {
		for c := range 2 {
			if lo[i][c] < -tol || hi[i][c] > env[c]+tol {
				t.Errorf("%s: piece %d spans %v to %v, off the bed", name, i, lo[i], hi[i])
			}
			a[c], b[c] = math.Min(a[c], lo[i][c]), math.Max(b[c], hi[i][c])
		}
		if lo[i][0] < reservedX-tol && lo[i][1] < reservedY-tol {
			t.Errorf("%s: piece %d starts at %v, in the bed's reserved corner", name, i, lo[i])
		}
		for j := range i {
			if math.Max(math.Max(lo[i][0]-hi[j][0], lo[j][0]-hi[i][0]), math.Max(lo[i][1]-hi[j][1], lo[j][1]-hi[i][1])) < 5-tol {
				t.Errorf("%s: pieces %d and %d are under 5 mm apart", name, j, i)
			}
		}
	}
	return a, b
}

// The file of all pieces, read back, stands on the bed clear of the corner
// the X1-Carbon reserves, where Bambu Studio refuses an object (#850), and
// about the bed's center.
func TestSeparateFileClearsTheReservedCorner(t *testing.T) {
	nativeOnly(t)
	pair := PathSeparate{Fit: 0.15, End: 0.2, Together: [][]string{{"body/1", "body/2"}}}
	for _, c := range []struct {
		name string
		sep  PathSeparate
	}{{"lagrange-routh", defaultSeparate}, {"broken-triangle", defaultSeparate}, {"hierarchical", pair}} {
		s := separateSolid(t, c.name, c.sep)
		if !s.Separate.Together {
			t.Fatalf("%s: no file of all pieces", c.name)
		}
		_, info, err := Read3MF(s.Package)
		if err != nil {
			t.Fatal(err)
		}
		byID := map[int]ReadObject{}
		for _, o := range info.Objects {
			byID[o.ID] = o
		}
		var lo, hi [][2]float64
		for k, it := range info.Items {
			at := s.Separate.Pieces[k].Print
			parts := byID[it.Object].Components
			if byID[it.Object].Mesh != nil {
				parts = []int{it.Object}
			}
			var ms []*Mesh
			for _, id := range parts {
				ms = append(ms, byID[id].Mesh)
			}
			a, b := extent(ms...)
			lo = append(lo, [2]float64{a[0] + at[0], a[1] + at[1]})
			hi = append(hi, [2]float64{b[0] + at[0], b[1] + at[1]})
		}
		a, b := laidOut(t, c.name, lo, hi, s.Settings.Profile.Envelope)
		for k := range 2 {
			if m := (a[k] + b[k]) / 2; math.Abs(m-128) > 1e-6 {
				t.Errorf("%s: the pieces center on %g along axis %d, want 128", c.name, m, k)
			}
		}
	}
}

// Rows of any pieces: in the order given, from the back; on the bed
// whenever rows from the origin, as the file once had, would be; and clear
// of the reserved corner unless the pieces leave no way to be.
func TestBedRows(t *testing.T) {
	rng := rand.New(rand.NewSource(850))
	var shifted, narrowed, stuck, refused int
	for _, p := range DefaultProfiles() {
		env := p.Envelope
		for range 100000 {
			sizes := make([][2]float64, 2+rng.Intn(3))
			most := 20 + 260*rng.Float64()
			for i := range sizes {
				sizes[i] = [2]float64{5 + most*rng.Float64(), 5 + most*rng.Float64()}
			}
			at, fits, clear := bedRows(sizes, env)
			// The rows from the origin: whether they end on the bed.
			x, y, row, want, rows := 0., 0., 0., true, 1
			for _, s := range sizes {
				if x > 0 && x+s[0] > env[0] {
					x, y, row = 0, y+row+5, 0
					rows++
				}
				want = want && x+s[0] <= env[0] && y+s[1] <= env[1]
				x, row = x+s[0]+5, math.Max(row, s[1])
			}
			if fits != want {
				t.Fatalf("%v on %v: fits %v, want %v", sizes, env, fits, want)
			}
			if !fits {
				refused++
				continue
			}
			if !clear {
				stuck++
				// Only a full bed leaves no way: with the corner's width or
				// depth to spare, the pieces stand beside or behind it.
				wide, deep := 0., y+row
				for x, i := 0., 0; i < len(sizes); i++ {
					if x > 0 && x+sizes[i][0] > env[0] {
						x = 0
					}
					x += sizes[i][0] + 5
					wide = math.Max(wide, x-5)
				}
				if wide <= env[0]-reservedX || deep <= env[1]-reservedY {
					t.Fatalf("%v on %v: %g × %g mm of rows left in the corner", sizes, env, wide, deep)
				}
				continue
			}
			lo, hi := make([][2]float64, len(at)), make([][2]float64, len(at))
			for i := range at {
				lo[i], hi[i] = at[i], [2]float64{at[i][0] + sizes[i][0], at[i][1] + sizes[i][1]}
			}
			a, b := laidOut(t, "rows", lo, hi, env)
			if t.Failed() {
				t.Fatalf("%v on %v at %v", sizes, env, at)
			}
			for i := 1; i < len(at); i++ {
				if lo[i][0] < hi[i-1][0] && hi[i][1] > lo[i-1][1] {
					t.Fatalf("%v: piece %d at %v neither follows piece %d nor stands before it", sizes, i, at[i], i-1)
				}
			}
			if math.Abs(a[0]+b[0]-env[0]) > 1e-6 || math.Abs(a[1]+b[1]-env[1]) > 1e-6 {
				shifted++
			}
			if n := countRows(at, hi); n > rows {
				narrowed++
			}
		}
	}
	// Every case arises.
	if shifted < 50 || narrowed < 50 || stuck < 50 || refused < 50 {
		t.Fatalf("%d shifted, %d narrowed, %d stuck, %d refused", shifted, narrowed, stuck, refused)
	}
}

func countRows(lo, hi [][2]float64) int {
	n := 1
	for i := 1; i < len(lo); i++ {
		if lo[i][0] < hi[i-1][0] {
			n++
		}
	}
	return n
}

// A joint file that cannot clear the corner is withheld for the X1-Carbon
// alone, whose slicer would refuse it; another printer has no such corner.
func TestSeparateFullBedOnEachPrinter(t *testing.T) {
	for _, p := range DefaultProfiles() {
		// Two rows as wide and deep as the bed.
		w, h := p.Envelope[0], (p.Envelope[1]-5)/2
		full := [][2]float64{{w, h}, {w, h}}
		_, fits, clear := bedRows(full, p.Envelope)
		if !fits || clear {
			t.Fatalf("%s: fits %v, clear %v", p.ID, fits, clear)
		}
		if got, want := p.printsTogether(fits, clear), p.ID != "bambu-x1c-0.4"; got != want {
			t.Errorf("%s: together %v, want %v", p.ID, got, want)
		}
		if !p.printsTogether(true, true) || p.printsTogether(false, true) {
			t.Errorf("%s: a clear layout must print together exactly when it fits", p.ID)
		}
	}
}

// Pieces taller than the printer builds have no joint file, however much
// of the bed is free.
func TestSeparateTallerThanThePrinter(t *testing.T) {
	q := separateRequest(t, "lagrange-routh", &PathSeparate{Fit: 0.15, End: 0.2})
	q.Profile.Envelope[2] = 60
	s, err := BuildPathSolid(q, DefaultPathLimits)
	if err != nil {
		t.Fatal(err)
	}
	if s.Separate.Pieces[0].Size[2] <= 60 || s.Separate.Together || len(s.Package) != 0 {
		t.Fatalf("pieces %+v, together %v, a file of %d bytes", s.Separate.Pieces, s.Separate.Together, len(s.Package))
	}
}
