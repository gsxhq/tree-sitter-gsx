package demo

component Page(v string, on bool) {
	<div .prop="x" .p.q={v} .bare>dot</div>
	<input ?disabled={on} ?readonly="" #ref *ngIf="cond" [prop]="a" (event)="b" $x !y a&b/>
	<button on:click|preventDefault={v} x-on:keyup.enter.prevent="go" données="é" ~tilde ^caret %pct +plus ,comma ;semi>go</button>
}
