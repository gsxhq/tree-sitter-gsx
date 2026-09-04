package demo

import (
	"context"
)

component Inner() {
	<b>hi</b>
}

component Outer() {
	<Inner/>
}
