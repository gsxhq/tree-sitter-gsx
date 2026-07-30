package treesittergsx_test

import (
	"slices"
	"strings"
	"testing"

	tree_sitter "github.com/tree-sitter/go-tree-sitter"

	treesittergsx "github.com/gsxhq/tree-sitter-gsx"
	tree_sitter_gsx "github.com/gsxhq/tree-sitter-gsx/bindings/go"
)

// TestQueriesCompile is the whole reason this module exists: it pins the
// queries to the parser they ship with. A query referencing a node kind the
// grammar no longer produces fails to compile here, at `go test`, instead of
// silently dropping that capture's colors in every downstream consumer — the
// exact failure that goes unnoticed when .scm files are copied between repos.
func TestQueriesCompile(t *testing.T) {
	lang := tree_sitter.NewLanguage(tree_sitter_gsx.Language())

	for _, tc := range []struct {
		name string
		src  []byte
	}{
		{"highlights", treesittergsx.Highlights},
		{"injections", treesittergsx.Injections},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if len(tc.src) == 0 {
				t.Fatal("embedded query is empty")
			}
			q, err := tree_sitter.NewQuery(lang, string(tc.src))
			if err != nil {
				t.Fatalf("query does not compile against this grammar: %v", err)
			}
			defer q.Close()
			if q.PatternCount() == 0 {
				t.Error("query compiled but contains no patterns")
			}
		})
	}
}

// TestHighlightsCapturesProcessingInstructions guards against the exact gap
// TestQueriesCompile can't catch: a query that compiles fine (every node kind
// it names still exists) but never actually MATCHES the new syntax, so the
// construct silently renders unhighlighted in every tree-sitter-consuming
// editor. (This bit once: the marker/marker_region grammar rules shipped
// without a highlights.scm capture for pi_target, caught only by manual
// review — TestQueriesCompile was green throughout, since it only checks
// compilation.) Parses real PI source and asserts the target keyword
// (marker/start/end) actually gets a capture, not just that the query is
// well-formed.
func TestHighlightsCapturesProcessingInstructions(t *testing.T) {
	lang := tree_sitter.NewLanguage(tree_sitter_gsx.Language())
	p := tree_sitter.NewParser()
	defer p.Close()
	if err := p.SetLanguage(lang); err != nil {
		t.Fatalf("SetLanguage: %v", err)
	}
	src := []byte("component Page() {\n\t<?marker name=\"x\">\n\t<?start name=\"a\">\n\t\t<?marker name=\"y\">\n\t<?end>\n}\n")
	tree := p.Parse(src, nil)
	defer tree.Close()
	if root := tree.RootNode(); root.HasError() {
		t.Fatalf("parse produced ERROR node; sexp:\n%s", root.ToSexp())
	}

	q, err := tree_sitter.NewQuery(lang, string(treesittergsx.Highlights))
	if err != nil {
		t.Fatalf("query does not compile: %v", err)
	}
	defer q.Close()
	names := q.CaptureNames()

	qc := tree_sitter.NewQueryCursor()
	defer qc.Close()
	captures := qc.Captures(q, tree.RootNode(), src)

	var directiveTexts []string
	for match, index := captures.Next(); match != nil; match, index = captures.Next() {
		cap := match.Captures[index]
		if names[cap.Index] == "keyword.directive" {
			directiveTexts = append(directiveTexts, cap.Node.Utf8Text(src))
		}
	}

	for _, want := range []string{"marker", "start", "end"} {
		if !slices.Contains(directiveTexts, want) {
			t.Errorf("expected a keyword.directive capture on %q, got captures: %v", want, directiveTexts)
		}
	}
}

// TestInjectionsDoNotCombineLiterals pins the fix for a real defect: every
// embedded-literal injection pattern used to carry `#set! injection.combined`,
// which concatenates EVERY match of that pattern in the region into ONE
// injected document. Two or more sibling css`…` literals in a single element
// were therefore handed to the CSS parser as one stylesheet — their
// concatenated bodies plus the gsx syntax between them — which cannot parse,
// so the editor grew a spurious `(stylesheet (ERROR …))` spanning all of them.
//
// combined is correct for the raw_element patterns (a <style> element's chunks
// genuinely are one stylesheet) and wrong for the literal patterns, where each
// literal is an independent fragment. This asserts that split directly against
// the shipped query, so re-adding the directive fails here rather than in
// someone's editor.
func TestInjectionsDoNotCombineLiterals(t *testing.T) {
	lang := tree_sitter.NewLanguage(tree_sitter_gsx.Language())
	q, err := tree_sitter.NewQuery(lang, string(treesittergsx.Injections))
	if err != nil {
		t.Fatalf("injections query does not compile: %v", err)
	}
	defer q.Close()

	for pattern := range q.PatternCount() {
		combined := false
		for _, prop := range q.PropertySettings(pattern) {
			if prop.Key == "injection.combined" {
				combined = true
			}
		}
		// Identify the pattern by the node kinds it matches, read off the
		// query source region for this pattern.
		start := q.StartByteForPattern(pattern)
		end := q.EndByteForPattern(pattern)
		// A pattern's byte range includes the comments preceding it, and those
		// comments name the very node kinds being matched — strip them so the
		// checks below read the pattern itself, not prose about it.
		src := stripQueryComments(string(treesittergsx.Injections)[start:end])
		isLiteral := strings.Contains(src, "embedded_js_literal")
		isRawElement := strings.Contains(src, "raw_element")
		switch {
		case isLiteral && combined:
			t.Errorf("pattern %d injects an embedded literal WITH injection.combined; sibling literals will be parsed as one document:\n%s", pattern, src)
		case strings.Contains(src, "embedded_css_literal") && !strings.Contains(src, "#match?"):
			// A css literal's body is a declaration list, which tree-sitter-css
			// only parses cleanly once `;`-terminated, so the pattern must carry
			// the #match? gate that enforces it.
			t.Errorf("pattern %d injects a css`` literal with no trailing-`;` gate; an unterminated declaration parses as an incomplete rule (ERROR + @tag instead of @property):\n%s", pattern, src)
		case isRawElement && !combined:
			t.Errorf("pattern %d injects a raw_element WITHOUT injection.combined; its chunks are one document:\n%s", pattern, src)
		}
	}
}

// TestLiteralInjectionScope pins WHICH literals are injected and, for js,
// that a literal with @{ } holes is injected as ONE document whose ranges
// include each hole's inner identifier — see the long note in injections.scm.
// Redacting the holes instead (the ecosystem default) hands the JS parser a
// series of incomplete fragments, which is what put ERROR nodes over correct
// source.
func TestLiteralInjectionScope(t *testing.T) {
	lang := tree_sitter.NewLanguage(tree_sitter_gsx.Language())
	p := tree_sitter.NewParser()
	defer p.Close()
	if err := p.SetLanguage(lang); err != nil {
		t.Fatalf("SetLanguage: %v", err)
	}
	q, err := tree_sitter.NewQuery(lang, string(treesittergsx.Injections))
	if err != nil {
		t.Fatalf("injections query does not compile: %v", err)
	}
	defer q.Close()
	names := q.CaptureNames()

	for _, c := range []struct {
		name string
		src  string
		want [][]string // one entry per injected document, holding its ranges
	}{
		{
			"hole-free js literal",
			"component C() { <div x-on:click=js`open = !open`>x</div> }",
			[][]string{{"open = !open"}},
		},
		{
			// The whole point: ONE document, and the hole contributes `u`, not
			// `@{u}`, so the joined text `go(u, 1)` is a valid JS program.
			"js literal with a hole",
			"component C(u string) { <div x-on:click=js`go(@{u}, 1)`>x</div> }",
			[][]string{{"go(", "u", ", 1)"}},
		},
		{
			"two js literals stay separate",
			"component C(u string) { <div x-on:click=js`a(@{u})` x-on:blur=js`b(@{u})`>x</div> }",
			[][]string{{"a(", "u", ")"}, {"b(", "u", ")"}},
		},
		{
			// A hole in a css literal is always in VALUE position, so capturing
			// its inner expression yields a well-formed declaration — provided
			// the body is `;`-terminated, which is what makes it a complete
			// document at tree-sitter-css's `stylesheet` root.
			"css literal, terminated",
			"component C(w string, h string) { <div style=css`aspect-ratio: @{w} / @{h};`>x</div> }",
			[][]string{{"aspect-ratio: ", "w", " / ", "h", ";"}},
		},
		{
			// Unterminated: `width: 10px` is an incomplete rule, so it is left
			// to gsx's own @string.special rather than injected with an ERROR.
			"css literal, unterminated",
			"component C(w string) { <div style=css`width: @{w}`>x</div> }",
			nil,
		},
		{
			"style element",
			"component C() { <style>.b { color: red }</style> }",
			[][]string{{".b { color: red }"}},
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			src := []byte(c.src)
			tree := p.Parse(src, nil)
			defer tree.Close()
			if tree.RootNode().HasError() {
				t.Fatalf("fixture does not parse:\n%s", tree.RootNode().ToSexp())
			}
			qc := tree_sitter.NewQueryCursor()
			defer qc.Close()
			matches := qc.Matches(q, tree.RootNode(), src)
			var got [][]string
			for m := matches.Next(); m != nil; m = matches.Next() {
				var ranges []string
				for _, cap := range m.Captures {
					if names[cap.Index] == "injection.content" {
						ranges = append(ranges, cap.Node.Utf8Text(src))
					}
				}
				if len(ranges) > 0 {
					got = append(got, ranges)
				}
			}
			if len(got) != len(c.want) {
				t.Fatalf("injected %d document(s) %q, want %d %q", len(got), got, len(c.want), c.want)
			}
			for i := range got {
				if !slices.Equal(got[i], c.want[i]) {
					t.Errorf("document %d ranges = %q, want %q", i, got[i], c.want[i])
				}
			}
		})
	}
}

// stripQueryComments drops `;`-comment lines from a query source slice.
func stripQueryComments(s string) string {
	var keep []string
	for _, line := range strings.Split(s, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), ";") {
			continue
		}
		keep = append(keep, line)
	}
	return strings.Join(keep, "\n")
}
