package views

component Box(w string, on bool) {
	<div style=css`aspect-ratio: @{w} / 9;`>whole-value</div>
	<div style={ css`a: @{w};`, css`b: @{w};` }>two literal parts</div>
	<div style={ "color: red;", "margin: 0" }>string parts</div>
	<div style={ "display:none;": on, css`c: @{w};color:teal` }>guard plus internal semicolons</div>
}
