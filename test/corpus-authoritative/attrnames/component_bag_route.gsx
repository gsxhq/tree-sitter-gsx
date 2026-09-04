package demo

import "github.com/gsxhq/gsx"

component Leaf(label string, attrs gsx.Attrs) { <span { attrs... }>{ label }</span> }

component Page(v string) {
	<Leaf label="a" .prop="x" ?disabled [target]={v} (click)="go()"/>
}
