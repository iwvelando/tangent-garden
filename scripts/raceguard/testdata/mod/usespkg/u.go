package usespkg

import "fixture/helperpkg"

var hits int

func Run() { helperpkg.Spread(func() { hits++ }); hits++ }
