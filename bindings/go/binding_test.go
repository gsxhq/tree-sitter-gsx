package tree_sitter_gsx_test

import (
	"testing"

	tree_sitter "github.com/tree-sitter/go-tree-sitter"

	tree_sitter_gsx "github.com/gsxhq/tree-sitter-gsx/bindings/go"
)

// TestParsesGSX is the binding's smoke test: the generated parser links, the
// ABI matches the go-tree-sitter version in go.mod, and a component with an
// element body parses clean.
func TestParsesGSX(t *testing.T) {
	lang := tree_sitter.NewLanguage(tree_sitter_gsx.Language())
	if lang == nil {
		t.Fatal("nil language")
	}
	p := tree_sitter.NewParser()
	defer p.Close()
	if err := p.SetLanguage(lang); err != nil {
		t.Fatalf("SetLanguage: %v (tree-sitter ABI mismatch — bump go-tree-sitter or regenerate the parser)", err)
	}
	src := []byte("component Card(title string) {\n\t<h2 class=\"font-bold\">{ title }</h2>\n}\n")
	tree := p.Parse(src, nil)
	defer tree.Close()
	if root := tree.RootNode(); root.HasError() {
		t.Fatalf("parse produced ERROR node; sexp:\n%s", root.ToSexp())
	}
}

// TestParsesNativeGo covers the unified grammar's Go half — Go is parsed
// natively here, not injected, so a plain Go declaration outside any
// component must parse without error too.
func TestParsesNativeGo(t *testing.T) {
	lang := tree_sitter.NewLanguage(tree_sitter_gsx.Language())
	p := tree_sitter.NewParser()
	defer p.Close()
	if err := p.SetLanguage(lang); err != nil {
		t.Fatalf("SetLanguage: %v", err)
	}
	src := []byte("package ui\n\nimport \"strings\"\n\nfunc Title(s string) string { return strings.ToUpper(s) }\n")
	tree := p.Parse(src, nil)
	defer tree.Close()
	if root := tree.RootNode(); root.HasError() {
		t.Fatalf("parse produced ERROR node; sexp:\n%s", root.ToSexp())
	}
}
