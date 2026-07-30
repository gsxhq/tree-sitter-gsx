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

; js`…` / css`…` literal text → JavaScript / CSS.
;
; Deliberately NOT injection.combined, unlike the raw_element patterns above.
; That directive concatenates EVERY match of a pattern in the region into ONE
; injected document, so N sibling literals in an element were handed to the CSS
; parser as a single stylesheet — their bodies plus the gsx syntax between them
; — which cannot parse, leaving a spurious (stylesheet (ERROR …)) spanning all
; of them.
;
; Each text run therefore becomes its own small document. Within one literal
; that does fragment at every @{ } hole, so `color: ` and `;` are parsed
; separately rather than as one declaration — but combined never gave
; per-literal grouping either (its scope is the whole pattern across the tree,
; which is precisely the bug), and a tree-sitter query cannot express
; "combine only within this parent". A quantified capture was tried and does
; not work: `(embedded_text)+ @injection.content` keeps only the first run and
; silently drops the rest. Fragmenting degrades to less highlighting; combining
; across literals produced ERROR nodes over correct source, so this is the
; strictly better failure mode.
;
; combined remains correct for the raw_element patterns above, where a
; <style>/<script> element's chunks genuinely are one document.

; js`…` literal text → JavaScript
((embedded_js_literal
   (embedded_text) @injection.content)
 (#set! injection.language "javascript"))
((embedded_js_literal
   (embedded_text_dq) @injection.content)
 (#set! injection.language "javascript"))

; css`…` literal text → CSS
((embedded_css_literal
   (embedded_text) @injection.content)
 (#set! injection.language "css"))
((embedded_css_literal
   (embedded_text_dq) @injection.content)
 (#set! injection.language "css"))
