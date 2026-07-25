// Package treesittergsx exposes the grammar's highlight and injection queries
// as embedded bytes, so Go consumers version them together with the parser
// they were written against instead of copying .scm files out of this repo.
//
// The parser itself lives in the bindings/go subpackage (cgo); queries are
// served from the module root because //go:embed cannot reach up out of a
// package directory.
package treesittergsx

import _ "embed"

// Highlights is queries/highlights.scm — the unified Go+gsx highlight query.
// Go is native in this grammar, so this single query colors Go tokens and
// gsx-specific nodes alike.
//
//go:embed queries/highlights.scm
var Highlights []byte

// Injections is queries/injections.scm — the embedded-language regions
// (e.g. <script>/<style> bodies) that a highlighter should hand to another
// grammar.
//
//go:embed queries/injections.scm
var Injections []byte
