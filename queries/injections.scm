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

; js`…` literal text → JavaScript.
;
; Deliberately NOT injection.combined, unlike the raw_element patterns above.
; That directive concatenates EVERY match of a pattern in the region into ONE
; injected document, so N sibling literals in an element were handed to the JS
; parser as a single program — their bodies plus the gsx syntax between them —
; which cannot parse, leaving a spurious tree of ERROR nodes spanning all of
; them. combined remains correct for the raw_element patterns above, where a
; <style>/<script> element's chunks genuinely are one document.

; js`…` literal text → JavaScript
((embedded_js_literal
   (embedded_text) @injection.content)
 (#set! injection.language "javascript"))
((embedded_js_literal
   (embedded_text_dq) @injection.content)
 (#set! injection.language "javascript"))

; css`…` literal text is deliberately NOT injected.
;
; A css`…` literal's body is a DECLARATION LIST (`aspect-ratio: 16 / 9`), but
; tree-sitter-css's root rule is `stylesheet`, so a bare declaration is an
; incomplete rule. Injecting it produced an ERROR node over correct source AND
; mis-coloured it: `color` in `css`color: red`` captured as @tag (a selector),
; not @property. Splitting at each @{ } hole makes it worse still — every text
; run is its own fragment.
;
; Without the injection the body keeps gsx's own @string.special from
; highlights.scm, which reads cleanly and never errors. <style> elements are
; unaffected (see the raw_element pattern above): their content really is a
; stylesheet, so injecting it is both correct and useful.
;
; js`…` keeps its injection: a literal's body there is a valid JS program.
