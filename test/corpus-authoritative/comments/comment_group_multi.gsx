package views

component C(name string) {
	<input
		type="checkbox"
		{ /* block a */ /* block b */ }
		{ /* head note */ // tail note
		}
		id={name}
	/>
	<div>
		{ /* child a */ // child b
		}
		<span>ok</span>
	</div>
}
