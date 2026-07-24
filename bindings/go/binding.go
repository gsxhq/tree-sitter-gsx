// Package tree_sitter_gsx exposes the gsx grammar as a tree-sitter Language.
//
// The cgo preamble #includes the generated parser and scanner from ../../src
// rather than listing them as package files, because cgo only compiles C
// sources living in the package directory. This is the layout every official
// tree-sitter grammar binding uses (see tree-sitter-css, tree-sitter-go).
package tree_sitter_gsx

// #cgo CFLAGS: -std=c11 -fPIC
// #include "../../src/parser.c"
// #if __has_include("../../src/scanner.c")
// #include "../../src/scanner.c"
// #endif
import "C"

import "unsafe"

// Language returns the gsx TSLanguage, for tree_sitter.NewLanguage.
func Language() unsafe.Pointer {
	return unsafe.Pointer(C.tree_sitter_gsx())
}
