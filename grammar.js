const goGrammar = require('tree-sitter-go/grammar.js');

module.exports = grammar(goGrammar, {
  name: 'gsx',

  externals: $ => [
    $.embedded_text, $.embedded_text_dq, $.raw_text,
    $.case_body_text, $._case_kw, $._default_kw,
  ],

  conflicts: $ => [
    // tree-sitter-go's own 8 internal conflicts — MUST be re-included:
    // a `conflicts` array in the overrides REPLACES the base grammar's
    // conflicts (it does not merge), so omitting these resurfaces Go's own
    // ambiguities (e.g. identifier '.' → selector_expression vs
    // qualified_type). Copied verbatim from tree-sitter-go's grammar.js;
    // re-verify on every upstream version bump.
    [$._simple_type, $._expression],
    [$._simple_type, $.generic_type, $._expression],
    [$.qualified_type, $._expression],
    [$.generic_type, $._simple_type],
    [$.parameter_declaration, $._simple_type],
    [$.type_parameter_declaration, $._simple_type, $._expression],
    [$.type_parameter_declaration, $._expression],
    [$.type_parameter_declaration, $._simple_type, $.generic_type, $._expression],
    // gsx-added: a composable value's first part reduces to class_part
    // (multi-part path) or composable_first_part (single-part path); the
    // next token (',' vs '}') resolves it.
    [$.class_part, $.composable_first_part],
    // A `{ x |> f … }` value is a piped `hole` (expr_attribute), the first
    // `class_part` of a composable multi-list, or a single
    // `composable_first_part` (when a `: cond` guard follows the stages); the
    // stages are a shared `|>`-repeat, so the disambiguating token after them
    // (',' → class_part list, ':' → composable_first_part, '}' → hole)
    // resolves it via GLR lookahead.
    [$.class_part, $.composable_first_part, $.hole],
  ],

  rules: {
    // Redeclares Go's own top-level-declaration choice list (rule NAMES
    // only) plus component_declaration — same redeclaration pattern as
    // _expression in Phase 1.
    _top_level_declaration: $ => choice(
      $.package_clause,
      $.function_declaration,
      $.method_declaration,
      $.import_declaration,
      $.component_declaration,
    ),

    // Reuses Go's own parameter_list (receiver + parameters) and
    // type_parameter_list (generics) verbatim — no custom regex-blob
    // capture needed now that Go is native.
    component_declaration: $ => seq(
      'component',
      optional(field('receiver', $.parameter_list)),
      field('name', $.identifier),
      optional(field('type_parameters', $.type_parameter_list)),
      field('parameters', $.parameter_list),
      field('body', $.component_body),
    ),

    component_body: $ => seq('{', repeat($._child), '}'),

    // Go 1.26: `new` takes a value as well as a type (`new(f(v))`,
    // `new("x")`). tree-sitter-go 0.25.0 accepts only a type here; this is the
    // change proposed upstream (tree-sitter/tree-sitter-go#202) — drop the
    // override once a release carries it. The type reading is preferred, so
    // `new(T)` and `make([]int, n)` parse as before.
    special_argument_list: $ => seq(
      '(',
      optional(seq(
        choice(prec.dynamic(2, $._type), $._expression),
        repeat(seq(',', $._expression)),
        optional(','),
      )),
      ')',
    ),

    _expression: $ => choice(
      $.unary_expression,
      $.binary_expression,
      $.selector_expression,
      $.index_expression,
      $.slice_expression,
      $.call_expression,
      $.type_assertion_expression,
      $.type_conversion_expression,
      $.type_instantiation_expression,
      $.identifier,
      alias(choice('new', 'make'), $.identifier),
      $.composite_literal,
      $.func_literal,
      $._string_literal,
      $.int_literal,
      $.float_literal,
      $.imaginary_literal,
      $.rune_literal,
      $.nil,
      $.true,
      $.false,
      $.iota,
      $.parenthesized_expression,
      $.element,
      $.fragment,
      // f/js/css literals are all valid as bare Go values (var initializers,
      // call arguments, go_block statements, …), not just attribute values —
      // the sublanguage tag only changes how the literal's text is escaped
      // at codegen time, not where it's syntactically permitted.
      $.embedded_f_literal,
      $.embedded_js_literal,
      $.embedded_css_literal,
    ),

    // f`…`/f"…": generic interpolating literal. js/css embed their
    // sublanguage; f does not — all three take @{ } holes and support both
    // delimiters (embedded_text stops at a backtick; embedded_text_dq stops
    // at a double-quote — external scanner, lifted from the pre-existing
    // shipped grammar's scan_embedded_text/scan_embedded_text_dq).
    // The prefix+delimiter is ONE combined token (`` f` ``, `f"`, etc.), not a
    // bare `'f'`/`'js'`/`'css'` string token — otherwise those literals shadow
    // Go identifiers named exactly `f`/`js`/`css` (a `'f'` token wins over the
    // `identifier` regex for the string "f", breaking e.g. a receiver named
    // `f`). Combining prefix+delimiter means `f` alone is never a special
    // token. The opener is aliased to `embedded_open` (highlighting colors the
    // prefix+delimiter as the literal marker); the matching closing delimiter
    // follows. `token(prec(1, …))` keeps `` f` `` winning over `<` etc.
    embedded_f_literal: $ => choice(
      seq(alias($._f_bt_open, $.embedded_open), repeat(choice($.embedded_text, $.at_hole)), '`'),
      seq(alias($._f_dq_open, $.embedded_open), repeat(choice($.embedded_text_dq, $.at_hole)), '"'),
    ),
    embedded_js_literal: $ => choice(
      seq(alias($._js_bt_open, $.embedded_open), repeat(choice($.embedded_text, $.at_hole)), '`'),
      seq(alias($._js_dq_open, $.embedded_open), repeat(choice($.embedded_text_dq, $.at_hole)), '"'),
    ),
    embedded_css_literal: $ => choice(
      seq(alias($._css_bt_open, $.embedded_open), repeat(choice($.embedded_text, $.at_hole)), '`'),
      seq(alias($._css_dq_open, $.embedded_open), repeat(choice($.embedded_text_dq, $.at_hole)), '"'),
    ),
    _f_bt_open: $ => token(prec(1, seq('f', '`'))),
    _f_dq_open: $ => token(prec(1, seq('f', '"'))),
    _js_bt_open: $ => token(prec(1, seq('js', '`'))),
    _js_dq_open: $ => token(prec(1, seq('js', '"'))),
    _css_bt_open: $ => token(prec(1, seq('css', '`'))),
    _css_dq_open: $ => token(prec(1, seq('css', '"'))),

    // @{ expr } / @{ expr |> stage |> stage } hole inside f/js/css literal
    // text. A pipe stage is syntactically just a real Go expression
    // (typically identifier or call_expression) — codegen handles seed-first
    // forward-application, the grammar only needs the shape.
    at_hole: $ => seq('@{', $._expression, repeat(seq('|>', $._pipe_stage)), '}'),

    // A single pipeline stage: `name` or `name(args)`. gsx validates a stage's
    // NAME with isStageName (parser/pipe.go) — an (optionally dotted)
    // identifier — NOT as a Go expression, so Go keywords are legal filter
    // names (e.g. std's `default`, from std.Default lowerFirst'd). Ordinary
    // Go-named stages (`upper`, `truncate(10)`, `strings.ToUpper`) still parse
    // via $._expression, keeping their identifier/call_expression/
    // selector_expression node shapes; only keyword-named filters need the
    // extra pipe_keyword_stage arm.
    _pipe_stage: $ => choice(
      $._expression,
      $.pipe_keyword_stage,
    ),
    // A keyword-named filter: bare `default` or `default(args)`. Its own node
    // (not aliased to identifier/call_expression) because tree-sitter cannot
    // faithfully re-alias an inline call shape onto Go's call_expression here;
    // a dedicated node keeps the name highlightable and the args a real
    // argument_list. `function` is the keyword-as-filter name.
    pipe_keyword_stage: $ => seq(
      field('function', alias($._pipe_filter_keyword, $.identifier)),
      optional(field('arguments', $.argument_list)),
    ),
    // Go keywords that pass isStageName yet never begin a Go expression or
    // type, so they can head a filter without ambiguity. The expression/type
    // starters (`func`, `map`, `chan`, `struct`, `interface`) are deliberately
    // excluded: they are irreducibly ambiguous with a func literal / composite
    // type in the $._expression arm and are never real filter names (std's only
    // keyword-named filter is `default`).
    _pipe_filter_keyword: $ => choice(
      'break', 'case', 'const', 'continue', 'default', 'defer', 'else',
      'fallthrough', 'for', 'go', 'goto', 'if', 'import', 'package', 'range',
      'return', 'select', 'switch', 'type', 'var',
    ),

    embedded_attribute: $ => prec(1, seq(
      field('name', $.attribute_name),
      '=',
      choice(
        field('value', $.embedded_f_literal),
        field('value', $.embedded_js_literal),
        field('value', $.embedded_css_literal),
      ),
    )),

    element: $ => choice(
      seq('<', field('name', $.tag_name), optional(field('type_arguments', alias($._tag_type_arguments, $.type_arguments))), repeat($.attribute), '/>'),
      seq(
        '<', field('open_name', $.tag_name), optional(field('type_arguments', alias($._tag_type_arguments, $.type_arguments))), repeat($.attribute), '>',
        repeat($._child),
        '</', field('close_name', $.tag_name), '>',
      ),
    ),

    // Generic tag type arguments: <List[int] …>. The gsx parser reads `[` as
    // the type-argument opener only when it immediately follows the tag name
    // (parser/markup.go); with whitespace between, `[prop]="x"` is an
    // attribute whose name starts with `[` (attribute_name admits it). The
    // opener is therefore an immediate token, outranking attribute_name's
    // longer `[int]` match in the no-whitespace case only.
    _tag_type_arguments: $ => seq(
      token.immediate(prec(1, '[')),
      $.type_elem, repeat(seq(',', $.type_elem)),
      optional(','),
      ']',
    ),

    // Tag name: one token covering plain (<div>), dotted/qualified
    // (<ui.Button>, <p.Content>), and hyphenated custom-element/web-component
    // (<el-dialog>, <turbo-frame>) names. A dedicated token (a Unicode Go
    // identifier start, then identifier continuations/./-) is used instead of
    // composing identifiers because a hyphen can't be a token boundary (it's
    // the minus operator). It does
    // NOT shadow Go's `identifier`: tree-sitter's lexer is context-sensitive,
    // so tag_name is only a candidate in element-name position (right after a
    // markup `<`), never where a Go identifier is expected — verified.
    tag_name: $ => token(/[\p{XID_Start}][_\p{XID_Continue}.\-]*/),

    attribute: $ => choice(
      $.embedded_attribute,
      $.ordered_attrs_attribute,
      $.composable_attribute,
      $.markup_attribute,
      $.static_attribute,
      $.expr_attribute,
      $.bool_attribute,
      $.spread_attribute,
      $.conditional_attribute,
      $.switch_attribute,
      $.content_comment,
    ),

    // The HTML authoring rule (mirrors gsx internal/htmlattr.NameRune): any
    // rune except controls, space, `"` `'` `>` `/` `=` and noncharacters, minus
    // gsx's `<` `{` `}` and the value-literal backtick. No distinct first rune:
    // `.prop`, `?attr`, `#ref`, `[prop]`, `(event)`, `on:click|mod` are
    // ordinary names.
    attribute_name: $ => /[^\s"'<>/={}`\p{Cc}\p{Noncharacter_Code_Point}]+/,

    // Ordered-attrs literal value: name={{ "k": v, "b", ... }} — a `{{ }}`
    // comma-list of key(:value)? pairs (an ast.Attrs literal). `key` is a Go
    // expression (usually a string), value a Go expression; a bare key is a
    // boolean attr. Distinct from go_block `{{ }}` (statements) by position
    // (attribute value) and content (pairs, not statements).
    ordered_attrs_attribute: $ => seq(
      field('name', $.attribute_name), '=',
      '{{', optional($._attr_pair_list), '}}',
    ),
    _attr_pair_list: $ => seq($.attr_pair, repeat(seq(',', $.attr_pair)), optional(',')),
    attr_pair: $ => seq(
      field('key', $._expression),
      optional(seq(':', field('value', $._expression))),
    ),

    // A composable value (class/style in real gsx) — distinguished from a
    // single-expression expr_attribute by VALUE SHAPE, not by the attribute
    // name: it requires either 2+ comma-separated parts, or a single part
    // that is itself composable-only (has a `: cond` guard, `|>` stages, or
    // is a value-form if/switch). A bare `{ single_expr }` stays
    // expr_attribute. Restricting composable to the class/style NAMES is
    // deferred to the compiler (tree-sitter is a highlighter and doesn't run
    // that semantic check) — special-casing the names at the token level
    // shadows attribute_name and needs GLR conflicts; value-shape avoids it.
    composable_attribute: $ => seq(
      field('name', $.attribute_name),
      '=', '{',
      $._composable_value,
      '}',
    ),

    _composable_value: $ => choice(
      // 2+ parts — the unambiguously-composable comma list.
      seq($.class_part, repeat1(seq(',', $.class_part)), optional(',')),
      // single composable-only part (cond/stages/value-form) + optional
      // trailing comma. A plain single expr is NOT here — that's expr_attribute.
      seq($.composable_first_part, optional(',')),
    ),

    class_part: $ => choice(
      $.class_value_form,
      seq(
        field('expr', $._expression),
        repeat(seq('|>', field('stage', $._pipe_stage))),
        optional(seq(':', field('cond', $._expression))),
      ),
    ),

    // A single part that can't be confused with a bare Go expression OR a
    // single piped hole (so a one-part composable value is unambiguous vs
    // expr_attribute's `hole`, which now also carries `|>` stages). Only a
    // `: cond` guard or a value-form qualifies here; a single piped part
    // (`{ x |> f }`) routes to the hole instead — semantically identical for a
    // class value, and it removes the hole-vs-composable-single-pipe conflict.
    // Visible (no leading _) so it can appear in `conflicts`.
    composable_first_part: $ => choice(
      $.class_value_form,
      seq(
        field('expr', $._expression),
        repeat(seq('|>', field('stage', $._pipe_stage))),
        seq(':', field('cond', $._expression)),
      ),
    ),

    // A value-form arm inside class/style: if/switch whose block bodies are
    // themselves class-part lists (class strings), not markup children.
    // Condition is a plain Go expression — class value-forms don't loop
    // (no for/range), so no for_clause/range_clause here. The block body is
    // `_class_body` (a plain 1+ comma-list, single bare expr OK) — NOT
    // `_composable_value`: inside a block there's no expr_attribute to
    // disambiguate from, so a lone `{ "extra" }` string is valid.
    class_value_form: $ => choice($.class_if_form, $.class_switch_form),

    class_if_form: $ => seq(
      alias('if', $.keyword),
      field('condition', $._cf_condition),
      '{', optional($._class_body), '}',
      repeat($.class_else_clause),
    ),

    class_else_clause: $ => seq(
      alias('else', $.keyword),
      optional(seq(alias('if', $.keyword), field('condition', $._cf_condition))),
      '{', optional($._class_body), '}',
    ),

    // switch value-form: `switch EXPR { case L,L: body  default: body }`.
    // Each case body runs to the next case/default/} (unbraced).
    class_switch_form: $ => seq(
      alias('switch', $.keyword),
      // condition: a plain expr, or a type-switch guard `x.(type)`.
      optional(field('condition', choice($._expression, $._type_switch_guard))),
      '{', repeat($.class_switch_case), '}',
    ),

    // `v.(type)` — a type-switch guard. Not a normal expression (`.(type)`
    // uses the `type` keyword), so it needs its own shape.
    _type_switch_guard: $ => seq($._expression, '.', '(', 'type', ')'),

    class_switch_case: $ => seq(
      choice(
        // case values are Go expressions — a type name in a type-switch
        // (`case string:`) parses fine as an identifier; the type-vs-value
        // distinction is semantic, not syntactic.
        seq(alias('case', $.keyword), $._expression, repeat(seq(',', $._expression))),
        alias('default', $.keyword),
      ),
      ':',
      // case body: an unbraced class-part list, or a `{ … }`-braced value.
      optional(choice($._class_body, seq('{', optional($._class_body), '}'))),
    ),

    // A plain comma-list of class parts (single bare expr allowed) — used
    // only inside value-form blocks, where no expr_attribute competes.
    _class_body: $ => seq(
      $.class_part,
      repeat(seq(',', $.class_part)),
      optional(','),
    ),

    static_attribute: $ => seq(
      field('name', $.attribute_name),
      '=',
      field('value', choice($.attribute_value_string, $.raw_string_literal)),
    ),

    // A plain double-quoted attribute value (`class="…"`, `x-data="{ … }"`).
    // Deliberately NOT Go's interpreted_string_literal: that rule's content
    // token is `/[^"\n\\]+/`, which forbids newlines (faithful Go semantics —
    // Go strings can't span lines). But a gsx static attribute value is opaque
    // HTML-ish text: the real parser (parser/attrs.go) scans from the opening
    // `"` to the next `"` with no newline and no escape handling, so a value may
    // freely span multiple lines (e.g. an inline Alpine `x-data="{ … }"` blob).
    // A single token keeps it robust — the whole value is one @string and a
    // multi-line value no longer collapses the enclosing element into ERROR.
    // Bare-backtick values (`name=`foo``) stay a Go raw_string_literal.
    attribute_value_string: $ => token(seq('"', /[^"]*/, '"')),

    // name={ <markup/> … } — markup passed as an attribute value (gsx's
    // ast.MarkupAttr, a.k.a. a child prop / slot). gsx decides between markup
    // and a Go expression with Babel's rule, in parser/markup.go
    // parseAttrBraceValue: if the first non-space byte inside the braces is
    // `<` AND what follows starts a tag (`startsTagAt`: an identifier start,
    // `>` for a fragment, `?` for a PI, `/` for a close tag), the braces hold
    // MARKUP CHILDREN — otherwise a Go expression. Mirrored here by requiring
    // the value's FIRST child to be one of the `<`-leading child kinds; the
    // rest is the full `_child` set (more elements, text, holes, control
    // flow, comments). `<!DOCTYPE>`/`<!-- -->` are deliberately absent:
    // startsTagAt does not accept `!`, so `name={<!-- x -->}` takes the Go
    // expression path in gsx too.
    //
    // Precedence over `expr_attribute` (which is prec -1) makes a
    // single-child `header={<span/>}` a markup slot rather than a `hole`
    // wrapping an element literal — again matching gsx, where the Babel rule
    // fires on child count 1 exactly as it does on 2+.
    markup_attribute: $ => prec(1, seq(
      field('name', $.attribute_name), '=',
      '{', $._markup_attr_first, repeat($._child), '}',
    )),
    // prec(1) resolves the reduce/reduce conflict at `name={<span/>•}`:
    // `element` can reduce to `_expression` (→ hole → expr_attribute) or to
    // `_markup_attr_first` (→ markup_attribute). gsx's Babel rule says markup
    // wins, so this arm is the higher-precedence reduction.
    _markup_attr_first: $ => prec(1, choice(
      $.raw_element,
      $.element,
      $.fragment,
      $.marker,
      $.marker_region,
    )),

    // Reuses 2a's `hole` rule directly for the value — name={ expr }.
    expr_attribute: $ => prec(-1, seq(field('name', $.attribute_name), '=', field('value', $.hole))),

    bool_attribute: $ => prec(-1, field('name', $.attribute_name)),

    // Spread: `{ expr... }` or a pipelined spread `{ expr |> f(args)... }`
    // whose final stage yields the attrs slice. gsx also accepts the canonical
    // parenthesized form `{ (seed |> f)... }`, which parses via the
    // parenthesized_expression $._expression arm without extra rules here.
    spread_attribute: $ => seq(
      '{',
      field('value', $._expression),
      repeat(seq('|>', field('stage', $._pipe_stage))),
      '...',
      '}',
    ),

    // The condition is _cf_condition, as in markup control flow: an `if` may
    // carry an initializer (`{ if v := f(); v != nil { a={v} } }`), which the
    // compiler passes through as Go (corpus attrs/cond_attr_init_native).
    conditional_attribute: $ => seq(
      '{',
      alias(choice('if', 'for'), $.keyword),
      field('condition', $._cf_condition),
      '{', repeat($.attribute), '}',
      repeat($.attribute_else_clause),
      '}',
    ),

    attribute_else_clause: $ => seq(
      alias('else', $.keyword),
      optional(seq(alias('if', $.keyword), field('condition', $._cf_condition))),
      '{', repeat($.attribute), '}',
    ),

    // In-tag `{ switch [TAG] { case L, L: attrs  default: attrs } }` — the
    // switch counterpart of conditional_attribute, mirroring class_switch_form
    // but with attribute bodies. Each case body runs to the next
    // case/default/} (unbraced), like class_switch_case. There is deliberately
    // no `fallthrough`: an attribute list is not a statement list, so falling
    // through would emit two arms' attributes and duplicate names.
    switch_attribute: $ => seq(
      '{',
      alias('switch', $.keyword),
      optional(field('condition', choice($._expression, $._type_switch_guard))),
      '{', repeat($.attribute_case_clause), '}',
      '}',
    ),

    // The clause head outranks the body's attribute list: without the dynamic
    // precedence, `case 1: a="1" default: b="2"` lexes `default` as an
    // attribute_name (bool attribute) and swallows the next clause, because
    // attribute_name's regex matches the bare keyword just as well.
    // `case`/`default` here are lexical-precedence tokens, not bare strings.
    // attribute_name's regex matches those words just as well, so without the
    // precedence `case 1: a="1" default: b="2"` lexes `default` as a bool
    // attribute and swallows the following clause. tree-sitter only applies
    // lexical precedence where both tokens are valid in the current parse
    // state, so this does NOT stop `<div default="x">` elsewhere — only inside
    // a switch attribute's case body, where the Go parser draws exactly the
    // same boundary.
    attribute_case_clause: $ => seq(
      choice(
        seq(alias($._attr_case_kw, $.keyword), $._expression, repeat(seq(',', $._expression))),
        alias($._attr_default_kw, $.keyword),
      ),
      ':',
      repeat($.attribute),
    ),

    _attr_case_kw: $ => token(prec(1, 'case')),
    _attr_default_kw: $ => token(prec(1, 'default')),

    fragment: $ => seq(
      token(seq('<', '>')),
      repeat($._child),
      token(seq('<', '/', '>')),
    ),

    // Processing instructions: gsx markup the runtime never renders as an
    // element, for client-side patching (see parser/markup.go parsePI).
    // `marker`/`start`/`end` are bare string-literal tokens (not a
    // tag_name-shaped token), so tree-sitter's keyword extraction (this
    // grammar inherits `word: $ => $.identifier` from tree-sitter-go) keeps
    // them from matching a longer identifier prefix — `<?markerx name="a">`
    // does not collapse into `marker` + a bogus `x` attribute, and an
    // ordinary Go identifier named `start`/`end`/`marker` elsewhere is
    // unaffected, mirroring how `component`/`if`/`for`/`switch` already
    // coexist with identifiers of the same spelling. Only `static_attribute`/
    // `expr_attribute` are valid here (not the full `attribute` choice):
    // parsePIName rejects a bare bool `name`, a spread, etc., matching
    // parser/markup.go's own switch over StaticAttr/ExprAttr.
    //
    // <?marker name=VALUE> — a void placeholder, no children.
    marker: $ => seq(
      token(seq('<', '?')), alias('marker', $.pi_target),
      field('name', choice($.static_attribute, $.expr_attribute)),
      '>',
    ),

    // <?start name=VALUE> …children… <?end> — a region. Regions nest: each
    // `<?end>` closes its nearest open `<?start>` (parseChildrenTerm), which
    // repeat($._child) mirrors structurally the same way it does for
    // element/fragment bodies. `<?end>` takes no attributes.
    marker_region: $ => seq(
      token(seq('<', '?')), alias('start', $.pi_target),
      field('name', choice($.static_attribute, $.expr_attribute)),
      '>',
      repeat($._child),
      token(seq('<', '?')), alias('end', $.pi_target), '>',
    ),

    _child: $ => choice(
      $.raw_element,
      $.element,
      $.fragment,
      $.marker,
      $.marker_region,
      $.doctype,
      $.html_comment,
      $.content_comment,
      $.line_comment,
      $.hole,
      $.go_block,
      $.control_flow,
      $.text,
    ),

    // Bare `//` line comment in child content: `//` that is the first
    // non-whitespace on its source line runs to end of line (the real gsx
    // parser, parser/children.go, strips it before rendering — it never
    // reaches the DOM). Mid-line `//` (anything else precedes it on the same
    // line) is literal text, handled by falling through to `text` below.
    //
    // tree-sitter has no lookbehind, so "line start" is approximated as
    // "preceded, within this token, by whitespace that contains a newline" —
    // the leading `\n`-containing run is folded INTO the token so the DFA can
    // even begin matching at that position. It outranks the whitespace extra
    // (prec 0), so it gets first refusal at the newline and falls back to
    // plain whitespace when no `//` follows.
    //
    // Lexical prec 2 — one above `text` — is load-bearing. `text` starts one
    // position later (at the `//`, since the newline is skippable extra) and
    // runs further (to the next `<`), so on equal precedence tree-sitter
    // picks `text` for being the longer match and the comment disappears.
    // Precedence beats length, so this must stay strictly above `text`.
    //
    // The converse half of the rule — a mid-line `//` staying literal text
    // even when it is the first token of a child — lives on `text`, which
    // outranks Go's inherited `comment` extra. See the note there.
    //
    // Known infidelity: gsx exempts `<pre>`/`<textarea>` subtrees (verbatim
    // display content) from recognition. Threading a preserve flag through
    // the child rules would mean duplicating every markup rule, so a
    // line-start `//` inside `<pre>` is comment-shaped here. Cosmetic only
    // (colour, never an ERROR node) — pinned in test/corpus/line_comments.txt.
    line_comment: $ => token(prec(2, seq(
      /[ \t]*\r?\n[ \t\r\n]*/,
      '//',
      /[^\n]*/,
    ))),

    // <script>/<style> raw-text elements: bodies are NOT markup (braces are
    // literal). Interpolation is @{ expr } (at_hole), same as f/js/css
    // literals — raw_text (external scanner) stops before @{ or the matching
    // </script>/</style>. The close tag name is a plain identifier
    // (case-insensitive match handled by the scanner's stop, node is generic).
    raw_element: $ => seq(
      '<', field('open_name', alias($._raw_tag_token, $.tag_name)),
      repeat($.attribute), '>',
      repeat(choice($.raw_text, $.at_hole)),
      '</', field('close_name', alias(/[A-Za-z]+/, $.tag_name)), '>',
    ),
    // script/style tag-name token with precedence over `identifier` so a
    // raw-text element wins over a regular element at `<script`/`<style`.
    _raw_tag_token: $ => token(prec(1, /[Ss][Cc][Rr][Ii][Pp][Tt]|[Ss][Tt][Yy][Ll][Ee]/)),

    // {{ Go statements }} — the escape hatch for pure statements between
    // markup siblings. Body is Go statements (native), reusing Go's own
    // statement_list.
    go_block: $ => seq('{{', optional($.statement_list), '}}'),

    // <!DOCTYPE html>
    doctype: $ => seq('<!', /[Dd][Oo][Cc][Tt][Yy][Pp][Ee]/, /[^>]*/, '>'),

    // <!-- comment -->
    html_comment: $ => seq('<!--', /([^-]|-[^-]|--[^>])*/, '-->'),

    // Comment-only brace: a `{ … }` whose interior holds no real Go token —
    // only comments and whitespace, in any number and mix (`{/* a */}`,
    // `{ /* a */ }`, `{ // note \n }`, `{ /* a */ // b \n }`, `{}`). Valid in
    // both child and attribute position. The rule is just the two braces: the
    // interior is consumed by the inherited `comment` extra, which is exactly
    // gsx's commentOnly() boundary (parser/markup.go) — including the empty
    // brace, which gsx also treats as a dropped comment. Spelling it as fused
    // `{/*`…`*/}` tokens (the previous shape) rejected whitespace between
    // brace and delimiter, and the resulting ERROR let error recovery hand the
    // rest of the file to the embedded-text scanner.
    content_comment: $ => seq('{', '}'),

    // Prototype-only: hole body is just a real Go expression (element/fragment
    // already included via _expression). Testing whether this is sufficient
    // vs. needing a separate markup-sequence alternative.
    // { expr } or { expr |> stage |> stage } — a hole may carry a pipe chain
    // (same shape as at_hole). A pipe stage is syntactically a Go expression;
    // codegen does seed-first forward-application.
    // A hole value is any Go expression — f/js/css literals are all valid
    // bare _expression alternatives, so no separate listing is needed here.
    // Inlined (not a shared hidden rule) so the composable-vs-hole ambiguity
    // resolves to `hole`, which `conflicts` can name.
    hole: $ => seq('{', $._expression, repeat(seq('|>', $._pipe_stage)), '}'),

    // Prototype-only: condition reuses Go's own for_statement condition shape
    // (plain expr, or a real for_clause/range_clause for `for`) — no
    // go_cond_text scanner needed; the block body is markup children, not Go
    // statements (can't reuse Go's native if_statement — its block holds
    // _statement).
    control_flow: $ => seq(
      '{',
      choice(
        seq(
          choice(
            seq(alias('if', $.keyword), field('condition', $._cf_condition)),
            seq(alias('for', $.keyword), field('condition', $._cf_condition)),
          ),
          '{', repeat($._child), '}',
          repeat($.else_clause),
        ),
        // switch body holds only case/default arms (parser/markup.go
        // parseSwitchMarkup) — never bare children, and never an else.
        seq(
          alias('switch', $.keyword), optional(field('condition', $._cf_condition)),
          '{', repeat($.case_clause), '}',
        ),
      ),
      '}',
    ),

    // One `case List:` / `default:` arm of a markup switch, mirroring
    // attribute_case_clause but with a markup-children body that runs
    // unbraced to the next case/default/} (parser/markup.go parseCaseClause).
    //
    // The keywords AND the body text are external-scanner tokens: the
    // regex `text` token runs to the next `<`/`{`/`}` and nothing else, so
    // it would swallow a following line-start `case`/`default:` label into
    // the current arm's prose (parser/markup.go fixed the same defect with
    // caseBodyTextEnd), while a plain keyword token has neither a word
    // boundary (`cases` would mislex as `case`+`s`) nor clean extents (the
    // internal lexer's line_comment DFA-sharing quirk — see `text` below —
    // folds preceding whitespace into whatever token follows). The scanner
    // makes the one judgement all of that hangs on — "does a valid arm
    // label start here?" (word boundary + a depth-0 `:` on the label's own
    // line) — and hands back either the bare keyword or a text run that
    // stops exactly where the reference parser's does.
    case_clause: $ => seq(
      choice(
        seq(alias($._case_kw, $.keyword), $._expression, repeat(seq(',', $._expression))),
        alias($._default_kw, $.keyword),
      ),
      ':',
      repeat($._case_child),
    ),

    // _child with the label-aware external standing in for `text` (aliased
    // back to text so the tree shape is identical). Everything else is the
    // same node set: a case body holds ordinary markup children
    // (parser/markup.go parseCaseBody).
    _case_child: $ => choice(
      $.raw_element,
      $.element,
      $.fragment,
      $.marker,
      $.marker_region,
      $.doctype,
      $.html_comment,
      $.content_comment,
      $.line_comment,
      $.hole,
      $.go_block,
      $.control_flow,
      alias($.case_body_text, $.text),
    ),

    // if/switch condition may carry an initializer (`if x := f(); x != ""`);
    // for uses a for_clause/range_clause. Mirrors Go's own
    // if_statement/expression_switch_statement initializer shape.
    _cf_condition: $ => choice(
      seq(optional(seq(field('initializer', $._simple_statement), ';')), $._expression),
      $.for_clause,
      $.range_clause,
    ),

    else_clause: $ => seq(
      alias('else', $.keyword),
      optional(seq(alias('if', $.keyword), field('condition', $._cf_condition))),
      '{', repeat($._child), '}',
    ),

    // Child text. The first character class is spelled out longhand
    // (`[^ \t\r\n<{}]`) rather than with `\s`: tree-sitter SILENTLY DROPS an
    // `\s` escape inside a negated character class, so `[^\s<{}]` compiles to
    // plain `[^<{}]` and the constraint vanishes. Verified by node extents —
    // with `\s` the token started on the preceding newline.
    //
    // That first character must be non-whitespace so leading inter-node
    // whitespace still goes to the `extras` whitespace rule. It used to get
    // there on lexical precedence (text was prec -1); now text outranks the
    // extra, so the character class is the only thing keeping the matched
    // extent unchanged.
    //
    // Lexical prec 1 is load-bearing: it beats Go's inherited `comment`
    // extra (prec 0) so a MID-LINE `//` in child content is text, per gsx.
    // Without it `<p>// hi</p>` lexes `// hi</p>` as one Go comment and the
    // element loses its close tag entirely. This is the other half of the
    // `line_comment` rule, and it also closes the approximation gap that
    // rule shipped with: `<span>x</span>// same line` is text now, not a
    // comment. Go's `comment` extra is untouched, so real Go code (function
    // bodies, go_block, attribute values) keeps its comments — `text` is
    // simply not a valid token in those states.
    //
    // Line-start `//` is still a comment: `line_comment` folds the preceding
    // newline into its own token, so it starts matching one position earlier
    // than `text` can.
    //
    // KNOWN REMAINING GAP, pinned by TestTextTokenExtent_LeadingWhitespace
    // (token_extents_test.go): despite the correct longhand spelling above,
    // `text`'s reported extent STILL includes leading whitespace in the
    // generated parser — the paragraph two above ("leading inter-node
    // whitespace still goes to extras") does not currently hold. Root cause
    // is not the character class: an isolated reproduction with only a
    // `text`-shaped rule excludes leading whitespace correctly, but adding a
    // `line_comment`-shaped competitor (a rule whose OWN pattern opens on a
    // whitespace-then-newline run, at higher lexical precedence) reproduces
    // the swallow — even on input with no newline at all, and identically
    // whether `text`'s first-char class is unrestricted, the buggy `\s`
    // form, or this longhand form. The two rules' automatons share DFA
    // states at the shared `_child` lex position, and `text` inherits
    // whitespace `line_comment` optimistically consumed while failing to
    // find a `//`. Fixing this for real likely needs `text` off the regex
    // lexer entirely (an external scanner, like `raw_text`/`embedded_text`
    // already are) — not attempted here; not a `\s`-class problem.
    text: $ => token(prec(1, /[^ \t\r\n<{}][^<{}]*/)),
  },
});
