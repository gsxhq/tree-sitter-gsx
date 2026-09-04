package demo

component Page(n int) {
	<input { switch n { case 1: ?disabled .one="x" case 2: [two]="y" default: (other)="z" } }/>
	<input { switch n + 1 { case 1: ?disabled .one="x" case 2: [two]="y" default: (other)="z" } }/>
	<input { switch n + 2 { case 1: ?disabled .one="x" case 2: [two]="y" default: (other)="z" } }/>
}
