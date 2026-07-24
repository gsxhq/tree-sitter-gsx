package treesittergsx_test

import (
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
