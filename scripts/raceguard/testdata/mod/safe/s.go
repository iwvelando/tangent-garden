package safe

func Sum(xs []float64) (s float64) {
	for _, x := range xs {
		s += x
	}
	return
}
