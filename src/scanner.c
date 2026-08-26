#include "tree_sitter/parser.h"
#include <stdbool.h>

enum TokenType {
  EMBEDDED_TEXT,
  EMBEDDED_TEXT_DQ,
  RAW_TEXT,
  CASE_BODY_TEXT,
  CASE_KW,
  DEFAULT_KW,
};

void *tree_sitter_gsx_external_scanner_create(void) { return NULL; }
void tree_sitter_gsx_external_scanner_destroy(void *p) {}
unsigned tree_sitter_gsx_external_scanner_serialize(void *p, char *b) { return 0; }
void tree_sitter_gsx_external_scanner_deserialize(void *p, const char *b, unsigned n) {}

static void advance(TSLexer *l) { l->advance(l, false); }

// Lifted near-verbatim from the pre-existing shipped grammar's scanner.c
// (scan_embedded_text) — self-contained, no dependency on Go-blob-boundary
// logic (which is obsolete in the unified grammar).
static bool scan_embedded_text(TSLexer *l) {
  bool consumed = false;
  while (!l->eof(l)) {
    if (l->lookahead == '`') {
      l->mark_end(l);
      return consumed;
    }
    if (l->lookahead == '@') {
      l->mark_end(l);
      advance(l);
      if (l->lookahead == '{') return consumed;
      consumed = true;
      continue;
    }
    if (l->lookahead == '\\') {
      // A backslash escapes the next char as literal text: `\`` (escaped
      // delimiter), `\@` (so `\@{` is literal `@{`, not a hole), `\\`
      // (escaped backslash). Consuming `\X` as a PAIR also gives correct
      // backslash-parity: `\\` + backtick leaves the backtick unescaped so
      // it terminates. Matches the real gsx parser (parser/attrs.go
      // embeddedDelimEscaped/embeddedAtBraceEscaped).
      advance(l);
      if (!l->eof(l)) advance(l);
      consumed = true;
      l->mark_end(l);
      continue;
    }
    advance(l);
    consumed = true;
    l->mark_end(l);
  }
  l->mark_end(l);
  return consumed;
}

static bool scan_embedded_text_dq(TSLexer *l) {
  bool consumed = false;
  while (!l->eof(l)) {
    if (l->lookahead == '"') {
      l->mark_end(l);
      return consumed;
    }
    if (l->lookahead == '@') {
      l->mark_end(l);
      advance(l);
      if (l->lookahead == '{') return consumed;
      consumed = true;
      continue;
    }
    if (l->lookahead == '\\') {
      // `\X` consumed as a pair — see scan_embedded_text for the rationale
      // (escaped delimiter/`@`, correct backslash-parity).
      advance(l);
      if (!l->eof(l)) advance(l);
      consumed = true;
      l->mark_end(l);
      continue;
    }
    advance(l);
    consumed = true;
    l->mark_end(l);
  }
  l->mark_end(l);
  return consumed;
}

// ── raw_text (inside <script>/<style>) ──────────────────────────────────
// Lifted near-verbatim from the pre-existing shipped scanner. Raw text that
// stops BEFORE an '@{' interpolation hole or a matching </script>/</style>
// close tag; a bare '@' and a non-close '<' are ordinary raw content.
static bool is_ident_char(int32_t c) {
  return (c == '_' || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'));
}

static int peek_raw(TSLexer *l, int32_t *buf, int maxn) {
  int n = 0;
  while (!l->eof(l) && n < maxn) {
    int32_t c = l->lookahead;
    if (c == '<') break;
    buf[n++] = c;
    advance(l);
  }
  return n;
}

static bool matches_close_tag(const int32_t *buf, int len, const char *tag) {
  int j = 0;
  while (tag[j]) {
    if (j >= len) return false;
    int32_t c = buf[j];
    if (c >= 'A' && c <= 'Z') c += 32;
    if (c != (int32_t)(unsigned char)tag[j]) return false;
    j++;
  }
  if (j < len && is_ident_char(buf[j])) return false;
  return true;
}

static bool scan_raw_text(TSLexer *l) {
  bool consumed = false;
  while (!l->eof(l)) {
    if (l->lookahead == '@') {
      l->mark_end(l);
      advance(l);
      if (l->lookahead == '{') return consumed;
      consumed = true;
      continue;
    }
    if (l->lookahead == '<') {
      l->mark_end(l);
      advance(l);
      if (l->lookahead != '/') {
        consumed = true;
        continue;
      }
      advance(l);
      int32_t peek[7];
      int peek_len = peek_raw(l, peek, 7);
      if (matches_close_tag(peek, peek_len, "script") ||
          matches_close_tag(peek, peek_len, "style")) {
        return consumed;
      }
      consumed = true;
      l->mark_end(l);
      continue;
    }
    advance(l);
    consumed = true;
    l->mark_end(l);
  }
  l->mark_end(l);
  return consumed;
}

// ── markup switch arms: case_body_text / _case_kw / _default_kw ─────────
// Inside a `{ switch … }` markup body the scanner owns one judgement —
// "does a valid arm label start here?" — and everything the parser sees
// hangs off it: a genuine label yields the bare `case`/`default` keyword
// token (exact extents, real word boundary), anything else yields a text
// run that stops exactly where the real gsx parser's does. This ports
// parser/markup.go's boundary logic (caseBodyTextEnd / caseBodyLabelAfterWS
// / caseBodyLabelStart): a text run ends at '<'/'{'/'}' — or BEFORE a
// whitespace run that crosses a line break and leads to a valid arm label;
// a run that merely opens on the word `case`/`default` without forming a
// label (`cases…`, `case closed, no colon`) is text.
//
// A label is valid per the reference parser when the keyword sits at a word
// boundary and (for `case`) a depth-0 `:` follows on the same physical line
// — scanToCaseColonBounded's rule, reimplemented over the char stream with
// bracket depth, string/rune literals, and comments tracked directly; or
// (for `default`) whitespace (newlines included) then ':'.
//
// TSLexer cannot rewind, so the token end is managed with mark_end: marks
// trail the consumed chars and freeze where a keyword-or-text decision
// still hangs on lookahead. Two deliberate divergences from the reference,
// in cornercases with identical char coverage: a text run whose label probe
// fails only AFTER passing a stop-char is split into two text nodes at the
// probe point instead of ending at the stop-char.

static bool is_case_ws(int32_t c) {
  return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

static bool is_case_text_stop(int32_t c) {
  return c == '<' || c == '{' || c == '}';
}

// goIdentifierContinueAt's stream shape: ASCII ident chars exactly; every
// non-ASCII codepoint is treated as identifier-continue (over-broad for
// non-letter runes, erring toward text — never toward a label).
static bool is_go_ident_continue(int32_t c) {
  return c == '_' || (c >= '0' && c <= '9') ||
         (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c > 127;
}

// Consumes lookahead while streaming-matching `word`; marks each consumed
// char when do_marks. Returns true when the whole word matched AND the next
// char is not identifier-continue (atWordAt). On false the chars consumed
// so far are ordinary text (callers with do_marks just keep scanning).
static bool probe_word(TSLexer *l, const char *word, bool do_marks) {
  for (int i = 0; word[i]; i++) {
    if (l->eof(l) || l->lookahead != (int32_t)(unsigned char)word[i]) return false;
    advance(l);
    if (do_marks) l->mark_end(l);
  }
  return l->eof(l) || !is_go_ident_continue(l->lookahead);
}

// Scans (pure lookahead) from just after a `case` word for a depth-0 `:`
// on the same physical line (scanToCaseColonBounded, minus the full Go
// tokenizer): bracket depth, interpreted/raw string and rune literals,
// `:=`, and comments are tracked; `//` ends the line early. *stop_seen
// reports whether a text stop-char was passed along the way. Returns true
// on a label colon.
static bool case_label_colon_ahead(TSLexer *l, bool *stop_seen) {
  int depth = 0;
  *stop_seen = false;
  while (!l->eof(l) && l->lookahead != '\n' && l->lookahead != '\r') {
    int32_t c = l->lookahead;
    if (is_case_text_stop(c)) *stop_seen = true;
    advance(l);
    switch (c) {
      case '(': case '[': case '{':
        depth++;
        break;
      case ')': case ']': case '}':
        depth--;
        break;
      case '"': case '\'':
        // Interpreted string / rune literal: `\X` consumed as a pair.
        while (!l->eof(l) && l->lookahead != c &&
               l->lookahead != '\n' && l->lookahead != '\r') {
          int32_t s = l->lookahead;
          if (is_case_text_stop(s)) *stop_seen = true;
          advance(l);
          if (s == '\\' && !l->eof(l) &&
              l->lookahead != '\n' && l->lookahead != '\r') {
            if (is_case_text_stop(l->lookahead)) *stop_seen = true;
            advance(l);
          }
        }
        if (l->eof(l) || l->lookahead == '\n' || l->lookahead == '\r') return false;
        advance(l);  // closing quote
        break;
      case '`':
        // Raw string, bounded to the line like the reference's scan.
        while (!l->eof(l) && l->lookahead != '`' &&
               l->lookahead != '\n' && l->lookahead != '\r') {
          if (is_case_text_stop(l->lookahead)) *stop_seen = true;
          advance(l);
        }
        if (l->eof(l) || l->lookahead == '\n' || l->lookahead == '\r') return false;
        advance(l);
        break;
      case '/':
        if (l->lookahead == '/') return false;  // comment runs to EOL: no colon
        if (l->lookahead == '*') {
          advance(l);
          bool star = false;
          for (;;) {
            if (l->eof(l) || l->lookahead == '\n' || l->lookahead == '\r') return false;
            int32_t b = l->lookahead;
            if (is_case_text_stop(b)) *stop_seen = true;
            advance(l);
            if (star && b == '/') break;
            star = (b == '*');
          }
        }
        break;
      case ':':
        if (l->lookahead == '=') break;  // `:=` — not a label colon
        if (depth == 0) return true;
        break;
    }
  }
  return false;
}

// The `default` label tail: whitespace (newlines included, per
// parseCaseClause's skipSpace) then ':'. Pure lookahead — never marks.
// *ws_saw_nl reports whether the skipped whitespace crossed a line break,
// *ws_any whether any whitespace was skipped at all.
static bool default_label_colon_ahead(TSLexer *l, bool *ws_any, bool *ws_saw_nl) {
  *ws_any = false;
  *ws_saw_nl = false;
  while (!l->eof(l) && is_case_ws(l->lookahead)) {
    *ws_any = true;
    if (l->lookahead == '\n' || l->lookahead == '\r') *ws_saw_nl = true;
    advance(l);
  }
  return !l->eof(l) && l->lookahead == ':';
}

static bool scan_case_arm(TSLexer *l, const bool *valid) {
  bool want_text = valid[CASE_BODY_TEXT];
  // The scanner runs once per token attempt, BEFORE the internal lexer
  // touches extras — so leading inter-node whitespace must be skipped here
  // (skip=true keeps it out of the token's extent).
  bool led_nl = false;
  while (!l->eof(l) && is_case_ws(l->lookahead)) {
    if (l->lookahead == '\n' || l->lookahead == '\r') led_nl = true;
    l->advance(l, true);
  }
  if (l->eof(l)) return false;
  int32_t c0 = l->lookahead;
  // Stop-chars open other nodes ('<' element, '{' hole/control-flow/
  // go_block, '}' closes the arm) — decline and let the parser have them.
  if (is_case_text_stop(c0)) return false;
  if (c0 != 'c' && c0 != 'd' && !want_text) return false;

  bool consumed = false;
  bool stop_seen = false;
  l->result_symbol = CASE_BODY_TEXT;  // the keyword outcomes override this

  if (c0 == '/') {
    advance(l);
    if (led_nl && l->lookahead == '/') {
      // Line-start `//` is a line_comment (whose token folds the preceding
      // newline into itself) — decline; consumed lookahead is discarded.
      return false;
    }
    // Mid-line `/` (including mid-line `//`) is ordinary text, the same
    // prec-over-comment rule the regex `text` token implements.
    l->mark_end(l);
    consumed = true;
  }

  // Token start: a run opening on a label keyword is an arm boundary with
  // no line-start requirement (parseCaseBody checks atWord at every node
  // boundary). Marks trail through the word, so on a genuine label the
  // token is exactly the keyword; the validation beyond it is lookahead.
  if (c0 == 'c') {
    if (probe_word(l, "case", true)) {
      if (case_label_colon_ahead(l, &stop_seen)) {
        if (!valid[CASE_KW]) return false;
        l->result_symbol = CASE_KW;
        return true;
      }
      // Prose (`case closed, no colon`): the word is text. With a stop-char
      // somewhere in the lookahead the run can't extend past the marks —
      // end it at the word; the rest re-lexes from there.
      if (!want_text) return false;
      if (stop_seen) return true;
      l->mark_end(l);  // no stop passed: fold the scanned line back in
    } else if (!want_text) {
      return false;
    }
    consumed = true;
  } else if (c0 == 'd') {
    if (probe_word(l, "default", true)) {
      bool ws_any, ws_saw_nl;
      if (default_label_colon_ahead(l, &ws_any, &ws_saw_nl)) {
        if (!valid[DEFAULT_KW]) return false;
        l->result_symbol = DEFAULT_KW;
        return true;
      }
      if (!want_text) return false;
      if (ws_saw_nl) return true;  // run ends at `default`; next call re-judges the rest
      if (ws_any && !l->eof(l)) {
        l->mark_end(l);  // same-line prose (`default hello`): fold the space back in
      }
    } else if (!want_text) {
      return false;
    }
    consumed = true;
  }

  for (;;) {
    if (l->eof(l)) return consumed;
    int32_t c = l->lookahead;
    if (is_case_text_stop(c)) return consumed;  // marks trail: ends before c
    if (!is_case_ws(c)) {
      advance(l);
      l->mark_end(l);
      consumed = true;
      continue;
    }
    // Whitespace run: the text end candidate (caseBodyTextEnd stops at the
    // START of a ws run leading to a line-start label). Scan it as pure
    // lookahead; marks stay at the pre-run char.
    bool saw_nl = false;
    while (!l->eof(l) && is_case_ws(l->lookahead)) {
      if (l->lookahead == '\n' || l->lookahead == '\r') saw_nl = true;
      advance(l);
    }
    if (l->eof(l)) return consumed;  // trailing ws stays outside the token
    if (is_case_text_stop(l->lookahead)) {
      // Interior ws before '<'/'{'/'}' is part of the text, as in element
      // bodies (parseTextCtx has no line-start rule for these).
      l->mark_end(l);
      return consumed;
    }
    if (saw_nl && (l->lookahead == 'c' || l->lookahead == 'd')) {
      // Line-start label candidate (caseBodyLabelAfterWS: only a run that
      // crossed a newline can end at a label).
      if (l->lookahead == 'c') {
        if (probe_word(l, "case", false)) {
          if (case_label_colon_ahead(l, &stop_seen)) return consumed;  // ends pre-run
          if (stop_seen) return consumed;  // can't extend past the stop-char: split here
        }
      } else {
        if (probe_word(l, "default", false)) {
          bool ws_any, ws_saw_nl;
          if (default_label_colon_ahead(l, &ws_any, &ws_saw_nl)) return consumed;
          if (ws_saw_nl) return consumed;
        }
      }
    }
    // Not a label boundary: the run and whatever the probes consumed are
    // ordinary text — fold them in and keep going.
    l->mark_end(l);
    consumed = true;
  }
}

bool tree_sitter_gsx_external_scanner_scan(void *payload, TSLexer *l, const bool *valid) {
  if (valid[EMBEDDED_TEXT]) {
    if (scan_embedded_text(l)) { l->result_symbol = EMBEDDED_TEXT; return true; }
  }
  if (valid[EMBEDDED_TEXT_DQ]) {
    if (scan_embedded_text_dq(l)) { l->result_symbol = EMBEDDED_TEXT_DQ; return true; }
  }
  if (valid[RAW_TEXT]) {
    if (scan_raw_text(l)) { l->result_symbol = RAW_TEXT; return true; }
  }
  if (valid[CASE_BODY_TEXT] || valid[CASE_KW] || valid[DEFAULT_KW]) {
    if (scan_case_arm(l, valid)) return true;
  }
  return false;
}
