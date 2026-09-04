package demo

component Page(on bool) {
	<input { if on { ?disabled .prop="x" [a]="b" } else { (event)="c" } }/>
	<input { if !on { ?disabled .prop="x" [a]="b" } else { (event)="c" } }/>
}
