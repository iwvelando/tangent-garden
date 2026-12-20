package example

import "fmt"

func ExampleSpread() {
	go fmt.Print("")
	fmt.Println("x")
	// Output: x
}
