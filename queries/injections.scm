; injections.scm — unified Go+gsx grammar.
;
; Go itself is NATIVE in this grammar (not injected), so there is no Go
; injection. These injections color the SUBLANGUAGE bodies:
;   • <script> raw-text  → javascript
;   • <style>  raw-text  → css
;   • js`…` literal body  → javascript
;   • css`…` literal body → css
; (Interpolation holes inside them — @{ … } / { … } — are parsed by the gsx
; grammar itself and are not part of the injected content ranges.)

; <script> … </script> raw body → JavaScript
((raw_element
   (tag_name) @_tag
   (raw_text) @injection.content)
 (#match? @_tag "^[Ss][Cc][Rr][Ii][Pp][Tt]$")
 (#set! injection.language "javascript")
 (#set! injection.combined))

; <style> … </style> raw body → CSS
((raw_element
   (tag_name) @_tag
   (raw_text) @injection.content)
 (#match? @_tag "^[Ss][Tt][Yy][Ll][Ee]$")
 (#set! injection.language "css")
 (#set! injection.combined))

; js`…` literal → JavaScript, INCLUDING its @{ } holes.
;
; The naive form — capture each (embedded_text) run — is what tree-sitter calls
; redaction, and it is the default the ecosystem lives with. It does not work
; here: a literal with holes is cut into runs that are each syntactically
; incomplete, so
;
;   @change=js`… htmx.ajax('POST', @{url}, {target: '#x'}); …`
;
; became four separate documents, every one of them a JS parse error. This is
; the same unresolved upstream problem as css-in-js interpolation
; (nvim-treesitter#4542, open since 2023).
;
; Four things make it work anyway:
;
;   1. A quantified ALTERNATION over consecutive siblings, anchored to the
;      opener so it can only start at the literal's first child —
;      `[(embedded_text) (at_hole …) (at_hole)]+` — produces ONE match per
;      literal carrying every range, so the runs form a single document. (A
;      plain `(embedded_text)+` cannot: the holes between runs break the
;      consecutive-sibling requirement, so it keeps only the first run.)
;
;   2. Capturing the hole's INNER expression rather than the whole `@{ … }`
;      node. `@{`/`}` are not JS tokens, but the listed Go expression forms all
;      spell something lexically valid in JS, so `go(@{u}, 1)` reaches the JS
;      parser as `go(u, 1)`. That coincidence is what the css-in-js case lacks
;      (there the hole holds JS being spliced into CSS).
;
;      The hole child is anchored (`(at_hole . …)`) because a pipe hole,
;      `@{c |> upper}`, has two identifier children: unanchored, the pattern
;      matched once per child and the editor got two overlapping documents
;      for one literal.
;
;   3. The bare `(at_hole)` alternative at the end. A hole form NOT in the
;      list (a composite literal, `T{}`) used to break the `+` run, and the
;      literal was truncated mid-expression — one ERROR per Alpine x-data
;      block when `@{textToString(props.X)}` was missing. Now such a hole is
;      merely redacted (contributes no text) and the run carries on to the
;      closer; tree-sitter does not double-match a hole that fits both an
;      inner form and the bare alternative. The list is still what to extend
;      when a redacted hole leaves the JS incomplete.
;
;   4. `injection.include-children`. nvim — alone among consumers — injects
;      only the parts of a captured node NOT covered by its named children
;      unless told otherwise. A hole capture is a whole Go expression, so
;      `@{a.b}` reached the JS parser as `.` (the one gap between `a` and
;      `b`), and `@{f(x)}` as nothing at all. Other editors ignore the
;      directive and always inject the full node.
;
; Measured on ui/admin_license_usage.gsx: redacted = 4 documents, 4 with parse
; errors; this form = 2 documents (one per literal), 0 errors.
;
; NOT injection.combined: that concatenates every match of the pattern across
; the whole tree into one document, which merged unrelated literals. Grouping
; is per-match, which is exactly per-literal.
((embedded_js_literal
   (embedded_open)
   .
   [(embedded_text) @injection.content
    (at_hole
      .
      [(identifier)
       (selector_expression)
       (call_expression)
       (index_expression)
       (parenthesized_expression)
       (unary_expression)
       (binary_expression)
       (int_literal)
       (float_literal)
       (interpreted_string_literal)] @injection.content)
    (at_hole)]+)
 (#set! injection.language "javascript")
 (#set! injection.include-children))
((embedded_js_literal
   (embedded_open)
   .
   [(embedded_text_dq) @injection.content
    (at_hole
      .
      [(identifier)
       (selector_expression)
       (call_expression)
       (index_expression)
       (parenthesized_expression)
       (unary_expression)
       (binary_expression)
       (int_literal)
       (float_literal)
       (interpreted_string_literal)] @injection.content)
    (at_hole)]+)
 (#set! injection.language "javascript")
 (#set! injection.include-children))

; css`…` literal text → CSS, but ONLY when its last declaration is
; `;`-terminated.
;
; Same grouping as js above (one match per literal, redacting fallback,
; anchored hole child), but a hole is handled differently: CSS sees a
; STAND-IN token, not the Go text.
;
; A gsx hole in a css literal sits in VALUE position — `aspect-ratio: @{w} /
; @{h};` — or in NAME position — gsxui's chart.gsx has
; `--color-@{s.Key}: @{color};`. Spelling the hole in Go works for a bare
; identifier in either position (`--color-key: color;`) but not for a
; compound expression in name position: `--color-s.Key` is an ERROR, a `.`
; cannot appear in a property name. Redacting the hole is no better —
; `--color-: color;` is an ERROR too. What both positions accept is one
; identifier, so that is what each hole contributes: its LEFTMOST leaf, the
; `operand`/`function`/`left` chain of the expression walked down to a name or
; a literal. `--color-@{s.Key}` reaches CSS as `--color-s`, `@{gsx.RawCSS(id)}`
; as `gsx`, `@{-x}` as `x`, `@{100 - value}` as `100`. The stand-in is drawn
; from the hole's own text so it is a real node to highlight, and being a
; leaf it needs no include-children.
;
; The trailing `;` is the other half, and it is not cosmetic. tree-sitter-css
; roots at `stylesheet`, where a top-level declaration is only complete once
; terminated:
;
;   color: red     -> ERROR (incomplete rule)
;   color: red;    -> (declaration), clean
;
; So the #match? gate is the same "inject only a complete document" rule the js
; patterns follow. An unterminated literal is left alone and keeps gsx's own
; @string.special from highlights.scm — no colours, but no ERROR nodes over
; correct source either. Adding the trailing `;` is how an author opts in.
;
; Verified clean for `aspect-ratio: w / h;`, `--fill: 42%;`,
; `transform: translateX(-58%);`, `--color-s: color;` and multi-declaration
; bodies.
((embedded_css_literal
   (embedded_open)
   .
   [(embedded_text) @injection.content
    (at_hole
      .
      [(identifier) @injection.content
       (int_literal) @injection.content
       (float_literal) @injection.content
       (interpreted_string_literal) @injection.content
       (selector_expression operand: (identifier) @injection.content)
       (call_expression function: (identifier) @injection.content)
       (call_expression function: (selector_expression operand: (identifier) @injection.content))
       (index_expression operand: (identifier) @injection.content)
       (parenthesized_expression (identifier) @injection.content)
       (unary_expression operand: (identifier) @injection.content)
       (binary_expression left: [(identifier) (int_literal) (float_literal)] @injection.content)])
    (at_hole)]+) @_css_lit
 (#match? @_css_lit ";[ \t\r\n]*[`\"]$")
 (#set! injection.language "css"))
