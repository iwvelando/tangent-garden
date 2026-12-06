package engine

import "fmt"

// Research585 sets #585's candidate ceilings for a research bench worker
// (?research=585): the lace's tiles (with candidates ten times as many,
// as in production) and the attractor's accumulated iterates. Only the
// listed candidates are accepted; the production values are the first.
// Production never calls it, and nothing from this branch merges.
func Research585(tiles, iterates int) error {
	switch tiles {
	case 1000, 1500, 2000:
	default:
		return fmt.Errorf("research tiles must be 1,000, 1,500 or 2,000")
	}
	switch iterates {
	case 5_000_000, 7_500_000, 10_000_000:
	default:
		return fmt.Errorf("research iterates must be 5,000,000, 7,500,000 or 10,000,000")
	}
	LaceMaxTiles, LaceMaxCandidates, maxIterates = tiles, 10*tiles, iterates
	return nil
}
