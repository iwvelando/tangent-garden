package joined

import "testing"

// Samples beside a build, then receives what it saw: joined before it ends.
func TestSampler(t *testing.T) {
	stop := make(chan struct{})
	seen := make(chan int)
	go func() {
		n := 0
		for {
			select {
			case <-stop:
				seen <- n
				return
			default:
				n++
			}
		}
	}()
	Build()
	close(stop)
	<-seen
}

func TestBuild(t *testing.T) { Build() }
