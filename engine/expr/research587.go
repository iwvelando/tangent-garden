package expr

// #587 research only (nothing from this branch merges): what one
// evaluation of a curve expression does, counted from its folded tree.

// Cost counts an expression's compiled operations: every closure one
// evaluation calls, the calls among them into the math package's
// transcendental functions (a general power included), and whole powers.
type Cost struct {
	Calls, Functions, Powers, Bytes int
}

// CostOf counts s as a curve expression in t with shape parameter a.
func CostOf(s string, a float64) (Cost, error) {
	_, e, err := parseTree(s, curveVariables, &a)
	if err != nil {
		return Cost{}, err
	}
	c := Cost{Calls: compile(e).calls, Bytes: len(s)}
	var walk func(*tree)
	walk = func(t *tree) {
		if t == nil {
			return
		}
		switch {
		case t.op == opPowInt:
			c.Powers++
		case t.op >= opSin && t.op <= opSqrt, t.op == opPow:
			c.Functions++
		}
		walk(t.left)
		walk(t.right)
	}
	walk(e)
	return c, nil
}
