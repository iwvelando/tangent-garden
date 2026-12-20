package initspawn

import "time"

var hits int

func init() { time.AfterFunc(0, func() { hits++ }) }

func Work() int { return hits }
