package treesittergsx_test

import (
	"testing"

	tree_sitter "github.com/tree-sitter/go-tree-sitter"

	tree_sitter_gsx "github.com/gsxhq/tree-sitter-gsx/bindings/go"
)

// This file exists because the corpus goldens in test/corpus/*.txt pin parse
// TREE SHAPE (node kinds and nesting) — not token EXTENTS (byte ranges). A
// token whose regex silently swallows or drops adjacent whitespace produces
// an identically-shaped `(text)`/`(line_comment)` node, so the golden stays
// green while the token's actual start/end (which drives editor highlight
// ranges, selection, and text objects) is wrong. See grammar.js's `text`
// rule comment for the specific trap this guards against: tree-sitter
// silently drops a `\s` escape inside a negated character class
// (`[^\s<{}]` compiles to plain `[^<{}]`), so a rule meant to stop at
// whitespace happily consumes it instead. These tests parse real source via
// the actual generated parser (cgo) and assert exact byte ranges / exact
// matched text, so a regression here fails even though the corpus would
// stay green.
//
// A worked proof that these tests can actually fail, run against this exact
// file, is recorded in /docs (see the PR that added this file): mutating
// `text`'s tail class from `[^<{}]*` to `[^ \t\r\n<{}]*` (a well-intentioned
// but wrong attempt to "also" exclude whitespace from the tail) leaves
// test/corpus 100% green — same tree shape — while
// TestTextTokenExtent_TrailingWhitespaceIncluded goes red, because the
// trailing space that belongs to `text` gets reassigned to the following
// `</` token instead.

func parseGSX(t *testing.T, src string) (*tree_sitter.Tree, []byte) {
	t.Helper()
	lang := tree_sitter.NewLanguage(tree_sitter_gsx.Language())
	p := tree_sitter.NewParser()
	defer p.Close()
	if err := p.SetLanguage(lang); err != nil {
		t.Fatalf("SetLanguage: %v", err)
	}
	bsrc := []byte(src)
	tree := p.Parse(bsrc, nil)
	t.Cleanup(tree.Close)
	if root := tree.RootNode(); root.HasError() {
		t.Fatalf("parse produced ERROR node for %q; sexp:\n%s", src, root.ToSexp())
	}
	return tree, bsrc
}

// firstNodeOfKind returns the first node of the given kind in a depth-first
// walk, or nil if none exists.
func firstNodeOfKind(n *tree_sitter.Node, kind string) *tree_sitter.Node {
	if n.Kind() == kind {
		return n
	}
	for i := uint(0); i < n.ChildCount(); i++ {
		if found := firstNodeOfKind(n.Child(i), kind); found != nil {
			return found
		}
	}
	return nil
}

// TestTextTokenExtent_TrailingWhitespaceIncluded pins `text`'s documented,
// INTENDED tail behavior: only the token's first character excludes
// whitespace (so leading inter-node whitespace still belongs to the
// `extras` rule); the rest of the pattern (`[^<{}]*`) is deliberately
// whitespace-permissive, so trailing whitespace before the next `<`/`{`/`}`
// boundary is part of the `text` token, in every whitespace flavor
// (space/tab/newline) and at the boundary itself (nothing trailing at all —
// the closest a child token gets to "end of input", since `_child` is
// always closed by a real `<`/`{`/`}` delimiter). A single-word body
// ("hello") is used throughout so a regression can't also be explained by
// text splitting mid-word.
func TestTextTokenExtent_TrailingWhitespaceIncluded(t *testing.T) {
	for _, tc := range []struct {
		name string
		body string // goes between `hello` and `</div>`
		want string // expected exact `text` node content
	}{
		{"trailing space", " ", "hello "},
		{"trailing tab", "\t", "hello\t"},
		{"trailing newline", "\n\t", "hello\n\t"},
		{"no trailing whitespace (boundary)", "", "hello"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src := "package main\nfunc f() {\n\tvar x = <div>hello" + tc.body + "</div>\n}\n"
			tree, bsrc := parseGSX(t, src)

			text := firstNodeOfKind(tree.RootNode(), "text")
			if text == nil {
				t.Fatalf("no text node found; sexp:\n%s", tree.RootNode().ToSexp())
			}
			if got := text.Utf8Text(bsrc); got != tc.want {
				t.Errorf("text node = %q, want %q (bytes[%d:%d])", got, tc.want, text.StartByte(), text.EndByte())
			}

			// The very next byte after `text` must be the `<` of `</div>` —
			// i.e. trailing whitespace must belong to `text`, not leak into
			// (or get glued onto) the following `</` token.
			closeSlash := firstNodeOfKind(tree.RootNode(), "</")
			if closeSlash == nil {
				t.Fatalf("no `</` token found; sexp:\n%s", tree.RootNode().ToSexp())
			}
			if text.EndByte() != closeSlash.StartByte() {
				t.Errorf("gap between text (ends %d) and `</` (starts %d): %q",
					text.EndByte(), closeSlash.StartByte(), bsrc[text.EndByte():closeSlash.StartByte()])
			}
			if got := closeSlash.Utf8Text(bsrc); got != "</" {
				t.Errorf("`</` token = %q, want \"</\" (leading whitespace leaked into it)", got)
			}
		})
	}
}

// TestLineCommentTokenExtent pins `line_comment`'s documented extent
// contract: it folds the whitespace run leading up to (and including) the
// newline immediately before a line-start `//` into its own token — one
// character class longhand-spelled specifically so a bare `\s` escape can't
// silently vanish from it the same way the grammar.js comment warns about
// for `text`. Exercised between two sibling elements (the corpus's own
// scenario), asserting the exact byte range/text, not just that a
// `line_comment` node exists.
func TestLineCommentTokenExtent(t *testing.T) {
	src := "package main\nfunc f() {\n\tvar x = <div>\n\t\t<span>x</span>\n\t\t// a comment\n\t\t<span>y</span>\n\t</div>\n}\n"
	tree, bsrc := parseGSX(t, src)

	lc := firstNodeOfKind(tree.RootNode(), "line_comment")
	if lc == nil {
		t.Fatalf("no line_comment node found; sexp:\n%s", tree.RootNode().ToSexp())
	}
	want := "\n\t\t// a comment"
	if got := lc.Utf8Text(bsrc); got != want {
		t.Errorf("line_comment node = %q, want %q (bytes[%d:%d])", got, want, lc.StartByte(), lc.EndByte())
	}
}

// TestTextTokenExtent_LeadingWhitespace pins `text`'s CURRENT leading-edge
// behavior — which is NOT what grammar.js's own comment on the `text` rule
// claims ("leading inter-node whitespace still goes to the extras
// whitespace rule"). In the generated parser, leading whitespace
// immediately after a `>` (space, tab, or a newline+indent run) is
// currently included in the `text` token's reported extent, in every form
// tested: the historical unrestricted `/[^<{}]+/`, the buggy
// `/[^\s<{}][^<{}]*/`, and the current longhand
// `/[^ \t\r\n<{}][^<{}]*/` all produce byte-identical extents for this case
// — because `line_comment` (lexical prec 2, whose own pattern also opens on
// a whitespace-then-newline run) shares DFA states with `text` at the same
// `_child` lex position, and that sharing — not the character-class
// spelling — is what lets a leading run of whitespace get attributed to
// `text` when no `//` actually follows. Confirmed with an isolated
// mini-grammar containing only `text`+`tag`: removing the `line_comment`-
// shaped competitor makes the exclusion work correctly, matching the
// grammar's documented intent.
//
// This test pins the REAL, current behavior (not the intended one) so any
// further drift is visible. If `text`/`line_comment` are ever redesigned
// (e.g. an external scanner) to actually achieve the documented leading
// exclusion, this test should start failing and its expectations updated —
// that is the correct, intended outcome of such a fix.
func TestTextTokenExtent_LeadingWhitespace(t *testing.T) {
	for _, tc := range []struct {
		name string
		lead string // goes between `<div>` and `hello`
		want string // expected exact `text` node content (currently includes lead)
	}{
		{"leading space", " ", " hello"},
		{"leading tab", "\t", "\thello"},
		{"leading newline", "\n\t\t", "\n\t\thello"},
		{"no leading whitespace (boundary)", "", "hello"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src := "package main\nfunc f() {\n\tvar x = <div>" + tc.lead + "hello</div>\n}\n"
			tree, bsrc := parseGSX(t, src)

			text := firstNodeOfKind(tree.RootNode(), "text")
			if text == nil {
				t.Fatalf("no text node found; sexp:\n%s", tree.RootNode().ToSexp())
			}
			if got := text.Utf8Text(bsrc); got != tc.want {
				t.Errorf("text node = %q, want %q (bytes[%d:%d]) — if this now excludes leading "+
					"whitespace, the swallowing bug this test pins has been fixed; update the "+
					"expectation and cross-reference the fix in grammar.js's `text` comment",
					got, tc.want, text.StartByte(), text.EndByte())
			}
		})
	}
}
