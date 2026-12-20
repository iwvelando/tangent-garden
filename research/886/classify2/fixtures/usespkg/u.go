package usespkg

import "tangentgarden/helperpkg"

var hits int

func Run() { helperpkg.Spread(func() { hits++ }); hits++ }
