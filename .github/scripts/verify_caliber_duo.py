#!/usr/bin/env python3
"""Verify Caliber Duo fonts, lockups, manifest integrity, and CSS contracts.

Uses a strict single-pass W3C CSS Syntax Level 3 lexer and recursive-descent
parser (stdlib-only) to eliminate comment/string/url() desyncs and fail closed
on malformed or disallowed CSS constructs.
"""

from __future__ import annotations

import hashlib
import json
import re
import struct
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Sequence, Union

CANONICAL_FONTS: dict[tuple[str, str, int], tuple[str, str]] = {
    ("Caliber Display", "Bold", 700): ("CaliberDisplay-Bold.woff2", "CaliberDisplay-Bold.ttf"),
    ("Caliber Display", "SemiBold", 600): ("CaliberDisplay-SemiBold.woff2", "CaliberDisplay-SemiBold.ttf"),
    ("Caliber Text", "Medium", 500): ("CaliberText-Medium.woff2", "CaliberText-Medium.ttf"),
    ("Caliber Text", "Regular", 400): ("CaliberText-Regular.woff2", "CaliberText-Regular.ttf"),
}
CANONICAL_WOFF2 = {w for w, _ in CANONICAL_FONTS.values()}
CANONICAL_TTFS = {t for _, t in CANONICAL_FONTS.values()}
REQUIRED_FONT_FACE_DESCRIPTORS = frozenset(
    {"font-family", "src", "font-weight", "font-style", "font-display"}
)
REQUIRED_ROOT_FONT_VARS: dict[str, str] = {
    "--caliber-font-display": "Caliber Display",
    "--caliber-font-text": "Caliber Text",
}
SHA256_HEX_RE = re.compile(r"[0-9a-f]{64}")
CANONICAL_URL_RE = re.compile(r"\./([A-Za-z0-9._-]+)")
MAX_PARSE_DEPTH = 64
WOFF2_HEADER_BYTES = 48
_ASCII_LOWER_TABLE = str.maketrans(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "abcdefghijklmnopqrstuvwxyz",
)
_RULE_LIST_AT_RULES = frozenset(
    {
        "media",
        "supports",
        "container",
        "layer",
        "document",
    }
)
_KEYFRAMES_AT_RULES = frozenset({"keyframes", "-webkit-keyframes"})
_MATCHING_SELECTOR_FUNCS = frozenset(
    {"is", "where", "matches", "-webkit-any", "-moz-any"}
)
_CSS_WIDE_FONT_KEYWORDS = frozenset(
    {"initial", "inherit", "unset", "revert", "revert-layer", "default"}
)
REQUIRED_STYLES_CONTRACT_CLASSES = (
    "cart-item",
    "order-row",
    "order-row-id",
    "order-row-status",
    "order-row-total",
)


def _ascii_lower(text: str) -> str:
    """ASCII-only case-folding per W3C CSS Syntax Level 3 §4.2."""
    return text.translate(_ASCII_LOWER_TABLE)


class CssSyntaxError(AssertionError):
    """Raised when CSS fails strict CSS Syntax Level 3 lexing or parsing."""


@dataclass(frozen=True)
class Token:
    kind: str
    value: str
    unit: str = ""


@dataclass(frozen=True)
class SimpleBlock:
    token: str  # "{", "(", "["
    values: tuple["ComponentValue", ...]


@dataclass(frozen=True)
class FunctionBlock:
    name: str
    values: tuple["ComponentValue", ...]


ComponentValue = Union[Token, SimpleBlock, FunctionBlock]


@dataclass(frozen=True)
class AtRule:
    name: str
    prelude: tuple[ComponentValue, ...]
    block: SimpleBlock | None


@dataclass(frozen=True)
class QualifiedRule:
    prelude: tuple[ComponentValue, ...]
    block: SimpleBlock


Rule = Union[AtRule, QualifiedRule]


def _is_ws(ch: str) -> bool:
    return ch in (" ", "\t", "\n")


def _is_digit(ch: str) -> bool:
    return "0" <= ch <= "9"


def _is_ident_start(ch: str) -> bool:
    return ("a" <= ch <= "z") or ("A" <= ch <= "Z") or ch == "_" or ord(ch) >= 0x80


def _is_ident(ch: str) -> bool:
    return _is_ident_start(ch) or _is_digit(ch) or ch == "-"


def _is_non_printable(ch: str) -> bool:
    code = ord(ch)
    return code <= 0x08 or code == 0x0B or (0x0E <= code <= 0x1F) or code == 0x7F


def _starts_ident(css: str, i: int) -> bool:
    n = len(css)
    if i >= n:
        return False
    ch = css[i]
    if ch == "\\":
        raise CssSyntaxError("Unexpected CSS escape")
    if _is_ident_start(ch):
        return True
    if ch == "-":
        if i + 1 < n:
            nxt = css[i + 1]
            if nxt == "\\":
                raise CssSyntaxError("Unexpected CSS escape")
            if _is_ident_start(nxt) or nxt == "-":
                return True
    return False


def _starts_number(css: str, i: int) -> bool:
    n = len(css)
    if i >= n:
        return False
    ch = css[i]
    if ch in ("+", "-"):
        if i + 1 < n and _is_digit(css[i + 1]):
            return True
        if i + 2 < n and css[i + 1] == "." and _is_digit(css[i + 2]):
            return True
        return False
    if ch == ".":
        return i + 1 < n and _is_digit(css[i + 1])
    return _is_digit(ch)


def _consume_ident(css: str, i: int) -> tuple[str, int]:
    n = len(css)
    start = i
    while i < n:
        ch = css[i]
        if ch == "\\":
            raise CssSyntaxError("Unexpected CSS escape in identifier")
        if _is_ident(ch):
            i += 1
        else:
            break
    return css[start:i], i


def _consume_number(css: str, i: int) -> tuple[str, int]:
    n = len(css)
    start = i
    if i < n and css[i] in ("+", "-"):
        i += 1
    while i < n and _is_digit(css[i]):
        i += 1
    if i + 1 < n and css[i] == "." and _is_digit(css[i + 1]):
        i += 2
        while i < n and _is_digit(css[i]):
            i += 1
    if i < n and css[i] in ("e", "E"):
        j = i + 1
        if j < n and css[j] in ("+", "-"):
            j += 1
        if j < n and _is_digit(css[j]):
            i = j + 1
            while i < n and _is_digit(css[i]):
                i += 1
    return css[start:i], i


def _consume_unquoted_url(css: str, i: int) -> tuple[str, int]:
    """CSS Syntax L3 §4.3.6 consume a url token (strict fail-closed)."""
    n = len(css)
    if i >= n:
        raise CssSyntaxError("Unclosed CSS url()")
    if css[i] == ")":
        return "", i + 1
    buf: list[str] = []
    while i < n:
        ch = css[i]
        if ch == ")":
            return "".join(buf), i + 1
        if _is_ws(ch):
            while i < n and _is_ws(css[i]):
                i += 1
            if i < n and css[i] == ")":
                return "".join(buf), i + 1
            raise CssSyntaxError("Malformed unquoted CSS url() (<bad-url-token>)")
        if ch == "\\":
            raise CssSyntaxError("Unexpected CSS escape in unquoted url()")
        if ch in ('"', "'", "(") or _is_non_printable(ch):
            raise CssSyntaxError(
                f"Disallowed character {ch!r} in unquoted CSS url() (<bad-url-token>)"
            )
        buf.append(ch)
        i += 1
    raise CssSyntaxError("Unclosed CSS url()")


def tokenize_css(css: str) -> list[Token]:
    """Strict single-pass CSS Syntax Level 3 tokenizer (fail-closed)."""
    if "\x00" in css:
        raise CssSyntaxError("Disallowed NUL byte in CSS")
    if "\ufeff" in css:
        raise CssSyntaxError("Disallowed UTF-8 BOM (U+FEFF) in CSS")
    for ch in css:
        if 0xD800 <= ord(ch) <= 0xDFFF:
            raise CssSyntaxError("Disallowed surrogate code point in CSS")

    # CSS Syntax L3 §3.3 input preprocessing
    css = css.replace("\r\n", "\n").replace("\r", "\n").replace("\f", "\n")

    tokens: list[Token] = []
    i = 0
    n = len(css)

    single_tokens = {
        ":": "COLON",
        ";": "SEMICOLON",
        ",": "COMMA",
        "(": "LPAREN",
        ")": "RPAREN",
        "[": "LBRACKET",
        "]": "RBRACKET",
        "{": "LBRACE",
        "}": "RBRACE",
    }

    while i < n:
        ch = css[i]

        # CSS Syntax L3 §4.3.2 comments (discarded as token boundaries)
        if ch == "/" and i + 1 < n and css[i + 1] == "*":
            end = css.find("*/", i + 2)
            if end == -1:
                raise CssSyntaxError("Unclosed CSS comment")
            i = end + 2
            continue
        if ch == "*" and i + 1 < n and css[i + 1] == "/":
            raise CssSyntaxError("Stray CSS comment closer '*/'")

        # Whitespace
        if _is_ws(ch):
            start = i
            while i < n and _is_ws(css[i]):
                i += 1
            tokens.append(Token("WHITESPACE", css[start:i]))
            continue

        # Control chars outside comments/strings
        if _is_non_printable(ch):
            raise CssSyntaxError(f"Disallowed control character {ch!r} in CSS")

        # Escapes forbidden everywhere outside comments
        if ch == "\\":
            raise CssSyntaxError("Unexpected CSS escape")

        # Strings (§4.3.5)
        if ch in ("'", '"'):
            quote = ch
            i += 1
            start = i
            while i < n and css[i] != quote:
                c = css[i]
                if c == "\n":
                    raise CssSyntaxError("Unescaped newline in CSS string (<bad-string-token>)")
                if c == "\\":
                    raise CssSyntaxError("Unexpected CSS escape in CSS string")
                i += 1
            if i >= n:
                raise CssSyntaxError("Unclosed CSS string")
            tokens.append(Token("STRING", css[start:i]))
            i += 1
            continue

        # Hash (§4.3.1)
        if ch == "#":
            if i + 1 < n and css[i + 1] == "\\":
                raise CssSyntaxError("Unexpected CSS escape after '#'")
            if i + 1 < n and _is_ident(css[i + 1]):
                name, i = _consume_ident(css, i + 1)
                tokens.append(Token("HASH", name))
            else:
                tokens.append(Token("DELIM", "#"))
                i += 1
            continue

        # At-keyword (§4.3.1)
        if ch == "@":
            if _starts_ident(css, i + 1):
                name, i = _consume_ident(css, i + 1)
                tokens.append(Token("AT_KEYWORD", name))
            else:
                tokens.append(Token("DELIM", "@"))
                i += 1
            continue

        # CDO (§4.3.1)
        if ch == "<" and css[i : i + 4] == "<!--":
            tokens.append(Token("CDO", "<!--"))
            i += 4
            continue

        # Numeric tokens (§4.3.1 / §4.3.3) — checked before '-' CDC/ident
        if _starts_number(css, i):
            num_raw, i = _consume_number(css, i)
            if _starts_ident(css, i):
                unit, i = _consume_ident(css, i)
                tokens.append(Token("DIMENSION", num_raw, unit))
            elif i < n and css[i] == "%":
                tokens.append(Token("PERCENTAGE", num_raw))
                i += 1
            else:
                tokens.append(Token("NUMBER", num_raw))
            continue

        # CDC (§4.3.1) — checked after numeric and before '-' ident
        if ch == "-" and css[i : i + 3] == "-->":
            tokens.append(Token("CDC", "-->"))
            i += 3
            continue

        # Ident-like tokens (§4.3.4): ident, function, url
        if _starts_ident(css, i):
            name, i = _consume_ident(css, i)
            if i < n and css[i] == "(":
                i += 1
                if _ascii_lower(name) == "url":
                    k = i
                    while k < n and _is_ws(css[k]):
                        k += 1
                    if k < n and css[k] in ("'", '"'):
                        tokens.append(Token("FUNCTION", name))
                    else:
                        url_val, i = _consume_unquoted_url(css, k)
                        tokens.append(Token("URL", url_val))
                else:
                    tokens.append(Token("FUNCTION", name))
            else:
                tokens.append(Token("IDENT", name))
            continue

        # Single-char structural tokens
        tok_kind = single_tokens.get(ch)
        if tok_kind is not None:
            tokens.append(Token(tok_kind, ch))
            i += 1
            continue

        # Fallback DELIM
        tokens.append(Token("DELIM", ch))
        i += 1

    return tokens


class _CssParser:
    """Strict CSS Syntax Level 3 recursive-descent parser."""

    _OPEN_TO_CLOSE = {
        "LBRACE": ("{", "RBRACE"),
        "LPAREN": ("(", "RPAREN"),
        "LBRACKET": ("[", "RBRACKET"),
    }
    _CLOSERS = frozenset({"RBRACE", "RPAREN", "RBRACKET"})

    def __init__(self, tokens: Sequence[Token]) -> None:
        self._tokens = tokens
        self._pos = 0
        self._n = len(tokens)

    def _peek(self) -> Token | None:
        return self._tokens[self._pos] if self._pos < self._n else None

    def _next(self) -> Token:
        tok = self._tokens[self._pos]
        self._pos += 1
        return tok

    def parse_stylesheet(self) -> list[Rule]:
        rules: list[Rule] = []
        while self._pos < self._n:
            tok = self._peek()
            assert tok is not None
            if tok.kind == "WHITESPACE":
                self._next()
                continue
            if tok.kind in ("CDO", "CDC"):
                raise CssSyntaxError(f"Disallowed CSS token {tok.value!r}")
            if tok.kind in self._CLOSERS:
                raise CssSyntaxError(f"Unexpected closing token {tok.value!r}")
            if tok.kind == "SEMICOLON":
                raise CssSyntaxError("Unexpected stray ';' at top level")
            if tok.kind == "AT_KEYWORD":
                rules.append(self._consume_at_rule(depth=0))
            else:
                rules.append(self._consume_qualified_rule(depth=0))
        return rules

    def _consume_component_value(self, depth: int) -> ComponentValue:
        if depth > MAX_PARSE_DEPTH:
            raise CssSyntaxError("CSS nesting depth limit exceeded")
        tok = self._next()
        if tok.kind in self._OPEN_TO_CLOSE:
            open_ch, close_kind = self._OPEN_TO_CLOSE[tok.kind]
            return self._consume_simple_block(open_ch, close_kind, depth + 1)
        if tok.kind == "FUNCTION":
            return self._consume_function(tok.value, depth + 1)
        if tok.kind in self._CLOSERS:
            raise CssSyntaxError(f"Unexpected closing token {tok.value!r}")
        if tok.kind in ("CDO", "CDC"):
            raise CssSyntaxError(f"Disallowed CSS token {tok.value!r}")
        return tok

    def _consume_simple_block(self, open_ch: str, close_kind: str, depth: int) -> SimpleBlock:
        values: list[ComponentValue] = []
        while self._pos < self._n:
            tok = self._peek()
            assert tok is not None
            if tok.kind == close_kind:
                self._next()
                return SimpleBlock(open_ch, tuple(values))
            if tok.kind in self._CLOSERS:
                raise CssSyntaxError(f"Mismatched closing token {tok.value!r} for {open_ch!r}")
            values.append(self._consume_component_value(depth))
        raise CssSyntaxError(f"Unclosed {open_ch!r} block in CSS")

    def _consume_function(self, name: str, depth: int) -> FunctionBlock:
        values: list[ComponentValue] = []
        while self._pos < self._n:
            tok = self._peek()
            assert tok is not None
            if tok.kind == "RPAREN":
                self._next()
                return FunctionBlock(name, tuple(values))
            if tok.kind in self._CLOSERS:
                raise CssSyntaxError(f"Mismatched closing token {tok.value!r} in {name}()")
            values.append(self._consume_component_value(depth))
        raise CssSyntaxError(f"Unclosed CSS function {name}(")

    def _consume_at_rule(self, depth: int) -> AtRule:
        at_tok = self._next()
        prelude: list[ComponentValue] = []
        while self._pos < self._n:
            tok = self._peek()
            assert tok is not None
            if tok.kind == "SEMICOLON":
                self._next()
                return AtRule(at_tok.value, tuple(prelude), None)
            if tok.kind == "LBRACE":
                self._next()
                block = self._consume_simple_block("{", "RBRACE", depth + 1)
                return AtRule(at_tok.value, tuple(prelude), block)
            if tok.kind in self._CLOSERS:
                raise CssSyntaxError(f"Unexpected closing token {tok.value!r} in @{at_tok.value}")
            prelude.append(self._consume_component_value(depth))
        raise CssSyntaxError(f"Unterminated @{at_tok.value} rule")

    def _consume_qualified_rule(self, depth: int) -> QualifiedRule:
        prelude: list[ComponentValue] = []
        while self._pos < self._n:
            tok = self._peek()
            assert tok is not None
            if tok.kind == "LBRACE":
                self._next()
                block = self._consume_simple_block("{", "RBRACE", depth + 1)
                if not _strip_ws(prelude):
                    raise CssSyntaxError("Empty qualified rule selector before '{'")
                return QualifiedRule(tuple(prelude), block)
            if tok.kind in self._CLOSERS:
                raise CssSyntaxError(f"Unexpected closing token {tok.value!r} in qualified rule")
            prelude.append(self._consume_component_value(depth))
        raise CssSyntaxError("Unterminated qualified rule (missing '{')")


def parse_stylesheet(css: str) -> list[Rule]:
    """Lex and parse CSS into a strict list of top-level rules."""
    tokens = tokenize_css(css)
    return _CssParser(tokens).parse_stylesheet()


def _strip_ws(values: Sequence[ComponentValue]) -> list[ComponentValue]:
    return [v for v in values if not (isinstance(v, Token) and v.kind == "WHITESPACE")]


def _trim_ws(values: Sequence[ComponentValue]) -> list[ComponentValue]:
    start = 0
    end = len(values)
    while start < end and isinstance(values[start], Token) and values[start].kind == "WHITESPACE":
        start += 1
    while end > start and isinstance(values[end - 1], Token) and values[end - 1].kind == "WHITESPACE":
        end -= 1
    return list(values[start:end])


def _split_declarations(block: SimpleBlock, context: str) -> list[tuple[str, list[ComponentValue]]]:
    """Strictly parse a semicolon-delimited declaration block (no nested blocks/at-rules)."""
    chunks: list[list[ComponentValue]] = []
    cur: list[ComponentValue] = []
    for item in block.values:
        if isinstance(item, SimpleBlock) and item.token == "{":
            raise CssSyntaxError(f"Nested '{{' block disallowed inside {context}")
        if isinstance(item, Token) and item.kind == "AT_KEYWORD":
            raise CssSyntaxError(f"Nested at-rule @{item.value} disallowed inside {context}")
        if isinstance(item, Token) and item.kind == "SEMICOLON":
            chunks.append(cur)
            cur = []
        else:
            cur.append(item)
    chunks.append(cur)

    decls: list[tuple[str, list[ComponentValue]]] = []
    for raw in chunks:
        trimmed = _trim_ws(raw)
        if not trimmed:
            continue
        colon_idx = next(
            (idx for idx, item in enumerate(trimmed) if isinstance(item, Token) and item.kind == "COLON"),
            None,
        )
        if colon_idx is None:
            raise CssSyntaxError(f"Malformed declaration missing ':' in {context}")
        name_part = _strip_ws(trimmed[:colon_idx])
        if len(name_part) != 1 or not isinstance(name_part[0], Token) or name_part[0].kind != "IDENT":
            raise CssSyntaxError(f"Malformed property name in {context}")
        val_part = _trim_ws(trimmed[colon_idx + 1 :])
        if not val_part:
            raise CssSyntaxError(f"Empty declaration value for {name_part[0].value!r} in {context}")
        decls.append((name_part[0].value, val_part))
    return decls


def _scan_disallowed_constructs(
    values: Sequence[ComponentValue],
    allowed_url_ids: set[int],
) -> None:
    """Recursively reject forbidden resource functions, stray url(), and 'url (' patterns."""
    non_ws = _strip_ws(values)
    for idx, item in enumerate(non_ws):
        if isinstance(item, Token) and item.kind == "IDENT" and _ascii_lower(item.value) == "url":
            if idx + 1 < len(non_ws) and isinstance(non_ws[idx + 1], SimpleBlock) and non_ws[idx + 1].token == "(":
                raise CssSyntaxError("Disallowed whitespace or comment before '(' in CSS url()")

    for item in values:
        if isinstance(item, Token):
            if item.kind == "URL" and id(item) not in allowed_url_ids:
                raise CssSyntaxError(f"Disallowed CSS url({item.value!r}) outside @font-face src")
        elif isinstance(item, FunctionBlock):
            fname = _ascii_lower(item.name)
            if fname == "image-set" or fname.endswith("-image-set"):
                raise CssSyntaxError(f"Disallowed {item.name}() in caliber-duo.css")
            if fname in ("src", "image"):
                raise CssSyntaxError(f"Disallowed CSS {item.name}() function in caliber-duo.css")
            if fname == "url" and id(item) not in allowed_url_ids:
                raise CssSyntaxError("Disallowed CSS url() outside @font-face src")
            _scan_disallowed_constructs(item.values, allowed_url_ids)
        elif isinstance(item, SimpleBlock):
            _scan_disallowed_constructs(item.values, allowed_url_ids)


def _extract_canonical_url(cv: ComponentValue) -> str:
    if isinstance(cv, Token) and cv.kind == "URL":
        raw = cv.value
    elif isinstance(cv, FunctionBlock) and _ascii_lower(cv.name) == "url":
        args = _strip_ws(cv.values)
        if len(args) != 1 or not isinstance(args[0], Token) or args[0].kind != "STRING":
            raise CssSyntaxError("Malformed quoted CSS url() in @font-face src")
        raw = args[0].value
    else:
        raise CssSyntaxError(f"Expected url() in @font-face src, got {cv!r}")

    m = CANONICAL_URL_RE.fullmatch(raw)
    if not m or m.group(1) in (".", ".."):
        raise CssSyntaxError(f"Disallowed CSS url({raw!r}) in caliber-duo.css")
    return m.group(1)


def _validate_font_face_src(val_tokens: Sequence[ComponentValue]) -> tuple[str, ComponentValue]:
    items = _strip_ws(val_tokens)
    if len(items) != 2:
        raise CssSyntaxError("Disallowed @font-face src: expected strictly url(...) format('woff2')")
    url_cv, fmt_cv = items
    ref = _extract_canonical_url(url_cv)

    if not isinstance(fmt_cv, FunctionBlock) or _ascii_lower(fmt_cv.name) != "format":
        raise CssSyntaxError("Disallowed @font-face src: missing format('woff2')")
    fmt_args = _strip_ws(fmt_cv.values)
    if (
        len(fmt_args) != 1
        or not isinstance(fmt_args[0], Token)
        or fmt_args[0].kind != "STRING"
        or _ascii_lower(fmt_args[0].value) != "woff2"
    ):
        raise CssSyntaxError("Disallowed @font-face src format(): expected 'woff2' or \"woff2\"")
    return ref, url_cv


def _has_important_flag(values: Sequence[ComponentValue]) -> bool:
    non_ws = _strip_ws(values)
    return (
        len(non_ws) >= 2
        and isinstance(non_ws[-2], Token)
        and non_ws[-2].kind == "DELIM"
        and non_ws[-2].value == "!"
        and isinstance(non_ws[-1], Token)
        and non_ws[-1].kind == "IDENT"
        and _ascii_lower(non_ws[-1].value) == "important"
    )


def _validate_font_stack(prop_name: str, expected_primary: str, val_tokens: Sequence[ComponentValue]) -> None:
    if _has_important_flag(val_tokens):
        raise CssSyntaxError(f"Disallowed !important on {prop_name} in :root")
    segments: list[list[ComponentValue]] = []
    cur: list[ComponentValue] = []
    for item in val_tokens:
        if isinstance(item, Token) and item.kind == "COMMA":
            segments.append(_strip_ws(cur))
            cur = []
        else:
            cur.append(item)
    segments.append(_strip_ws(cur))

    if not segments or not segments[0]:
        raise CssSyntaxError(f"Empty font stack for {prop_name} in :root")
    first = segments[0]
    if len(first) != 1 or not isinstance(first[0], Token) or first[0].kind != "STRING" or first[0].value != expected_primary:
        raise CssSyntaxError(
            f":root {prop_name} must start with {expected_primary!r}"
        )
    for seg in segments[1:]:
        if not seg:
            raise CssSyntaxError(f"Empty fallback entry in :root {prop_name}")
        is_single_string = (
            len(seg) == 1
            and isinstance(seg[0], Token)
            and seg[0].kind == "STRING"
            and seg[0].value != ""
        )
        is_ident_seq = all(isinstance(t, Token) and t.kind == "IDENT" for t in seg)
        if is_ident_seq and len(seg) == 1 and isinstance(seg[0], Token):
            if _ascii_lower(seg[0].value) in _CSS_WIDE_FONT_KEYWORDS:
                raise CssSyntaxError(f"Disallowed CSS-wide keyword {seg[0].value!r} in :root {prop_name}")
        if not (is_single_string or is_ident_seq):
            raise CssSyntaxError(f"Invalid fallback family in :root {prop_name}")


def _is_root_selector(prelude: Sequence[ComponentValue]) -> bool:
    trimmed = _trim_ws(prelude)
    return (
        len(trimmed) == 2
        and isinstance(trimmed[0], Token)
        and trimmed[0].kind == "COLON"
        and isinstance(trimmed[1], Token)
        and trimmed[1].kind == "IDENT"
        and _ascii_lower(trimmed[1].value) == "root"
    )


def verify_caliber_duo_css(
    duo_css: str,
    expected_meta: dict[str, tuple[str, int]],
) -> list[str]:
    """Validate caliber-duo.css via CSS Syntax L3 AST and return referenced WOFF2 filenames."""
    rules = parse_stylesheet(duo_css)

    allowed_url_ids: set[int] = set()
    ff_refs: list[str] = []
    ff_seen: set[str] = set()
    root_props: dict[str, list[ComponentValue]] = {}

    for rule in rules:
        if isinstance(rule, AtRule):
            if _ascii_lower(rule.name) != "font-face":
                raise CssSyntaxError(f"Disallowed CSS at-rule @{rule.name} in caliber-duo.css")
            if _strip_ws(rule.prelude):
                raise CssSyntaxError("Malformed @font-face rule: unexpected prelude before '{'")
            if rule.block is None:
                raise CssSyntaxError("Malformed @font-face rule: missing '{ ... }' block")

            decls = _split_declarations(rule.block, "@font-face")
            props: dict[str, list[ComponentValue]] = {}
            for raw_name, val in decls:
                prop = _ascii_lower(raw_name)
                if prop in props:
                    raise CssSyntaxError(f"Duplicate @font-face descriptor {prop!r}")
                props[prop] = val
            if set(props) != REQUIRED_FONT_FACE_DESCRIPTORS:
                raise CssSyntaxError(f"Unexpected @font-face descriptors: {sorted(props)}")

            ref, url_cv = _validate_font_face_src(props["src"])
            if ref not in expected_meta or ref in ff_seen:
                raise CssSyntaxError(f"Unexpected or duplicate @font-face url: {ref!r}")
            allowed_url_ids.add(id(url_cv))

            exp_fam, exp_wt = expected_meta[ref]
            fam_vals = _strip_ws(props["font-family"])
            if (
                len(fam_vals) != 1
                or not isinstance(fam_vals[0], Token)
                or fam_vals[0].kind != "STRING"
                or fam_vals[0].value != exp_fam
            ):
                raise CssSyntaxError(f"{ref}: font-family mismatch (expected {exp_fam!r})")

            wt_vals = _strip_ws(props["font-weight"])
            if (
                len(wt_vals) != 1
                or not isinstance(wt_vals[0], Token)
                or wt_vals[0].kind != "NUMBER"
                or wt_vals[0].value != str(exp_wt)
            ):
                raise CssSyntaxError(f"{ref}: font-weight mismatch (expected {exp_wt})")

            style_vals = _strip_ws(props["font-style"])
            if (
                len(style_vals) != 1
                or not isinstance(style_vals[0], Token)
                or style_vals[0].kind != "IDENT"
                or _ascii_lower(style_vals[0].value) != "normal"
            ):
                raise CssSyntaxError(f"{ref}: font-style must be 'normal'")

            disp_vals = _strip_ws(props["font-display"])
            if (
                len(disp_vals) != 1
                or not isinstance(disp_vals[0], Token)
                or disp_vals[0].kind != "IDENT"
                or _ascii_lower(disp_vals[0].value) != "swap"
            ):
                raise CssSyntaxError(f"{ref}: font-display must be 'swap'")

            ff_seen.add(ref)
            ff_refs.append(ref)
        else:
            if not _is_root_selector(rule.prelude):
                raise CssSyntaxError("Disallowed CSS rule outside @font-face/:root in caliber-duo.css")
            decls = _split_declarations(rule.block, ":root")
            for prop_name, val in decls:
                if not prop_name.startswith("--"):
                    raise CssSyntaxError(f"Disallowed non-custom property {prop_name!r} in :root")
                if _has_important_flag(val):
                    raise CssSyntaxError(f"Disallowed !important on {prop_name!r} in :root")
                if prop_name in root_props:
                    raise CssSyntaxError(f"Duplicate :root custom property {prop_name!r}")
                root_props[prop_name] = val

    # Walk entire AST to guarantee zero stray url(), src(), image-set(), or 'url (' anywhere
    for rule in rules:
        _scan_disallowed_constructs(rule.prelude, allowed_url_ids)
        if rule.block is not None:
            _scan_disallowed_constructs(rule.block.values, allowed_url_ids)

    if len(ff_refs) != len(expected_meta) or ff_seen != set(expected_meta):
        raise CssSyntaxError(
            f"@font-face refs {sorted(ff_seen)} != expected {sorted(expected_meta)}"
        )

    for var_name, expected_family in REQUIRED_ROOT_FONT_VARS.items():
        if var_name not in root_props:
            raise CssSyntaxError(f"caliber-duo.css :root missing {var_name}")
        _validate_font_stack(var_name, expected_family, root_props[var_name])

    return ff_refs


def _parse_rule_list(values: Sequence[ComponentValue]) -> list[Rule]:
    """Parse a CSS rule list (e.g. body of @media, @supports, @layer)."""
    rules: list[Rule] = []
    i = 0
    n = len(values)
    while i < n:
        item = values[i]
        if isinstance(item, Token) and item.kind == "WHITESPACE":
            i += 1
            continue
        if isinstance(item, Token) and item.kind == "SEMICOLON":
            raise CssSyntaxError("Unexpected stray ';' in rule list")
        if isinstance(item, Token) and item.kind == "AT_KEYWORD":
            at_name = item.value
            i += 1
            prelude: list[ComponentValue] = []
            while i < n:
                cur = values[i]
                if isinstance(cur, Token) and cur.kind == "SEMICOLON":
                    i += 1
                    rules.append(AtRule(at_name, tuple(prelude), None))
                    break
                if isinstance(cur, SimpleBlock) and cur.token == "{":
                    i += 1
                    rules.append(AtRule(at_name, tuple(prelude), cur))
                    break
                prelude.append(cur)
                i += 1
            else:
                raise CssSyntaxError(f"Unterminated nested @{at_name} rule")
            continue

        prelude = []
        while i < n:
            cur = values[i]
            if isinstance(cur, SimpleBlock) and cur.token == "{":
                i += 1
                if not _strip_ws(prelude):
                    raise CssSyntaxError("Empty qualified rule selector before '{'")
                rules.append(QualifiedRule(tuple(prelude), cur))
                break
            prelude.append(cur)
            i += 1
        else:
            raise CssSyntaxError("Unterminated nested qualified rule (missing '{')")
    return rules


def _parse_decl_and_nested_rules(
    block: SimpleBlock, context: str
) -> tuple[list[tuple[str, list[ComponentValue]]], list[Rule]]:
    """Parse a style block containing declarations and optional CSS Nesting rules."""
    decls: list[tuple[str, list[ComponentValue]]] = []
    nested_rules: list[Rule] = []
    values = block.values
    i = 0
    n = len(values)

    def _emit_decl(raw: list[ComponentValue]) -> None:
        trimmed = _trim_ws(raw)
        if not trimmed:
            return
        colon_idx = next(
            (idx for idx, it in enumerate(trimmed) if isinstance(it, Token) and it.kind == "COLON"),
            None,
        )
        if colon_idx is None:
            raise CssSyntaxError(f"Malformed declaration missing ':' in {context}")
        name_part = _strip_ws(trimmed[:colon_idx])
        if len(name_part) != 1 or not isinstance(name_part[0], Token) or name_part[0].kind != "IDENT":
            raise CssSyntaxError(f"Malformed property name in {context}")
        val_part = _trim_ws(trimmed[colon_idx + 1 :])
        if not val_part:
            raise CssSyntaxError(f"Empty declaration value for {name_part[0].value!r} in {context}")
        decls.append((name_part[0].value, val_part))

    while i < n:
        item = values[i]
        if isinstance(item, Token) and item.kind in ("WHITESPACE", "SEMICOLON"):
            i += 1
            continue
        if isinstance(item, Token) and item.kind == "AT_KEYWORD":
            at_name = item.value
            i += 1
            prelude: list[ComponentValue] = []
            while i < n:
                cur = values[i]
                if isinstance(cur, Token) and cur.kind == "SEMICOLON":
                    i += 1
                    nested_rules.append(AtRule(at_name, tuple(prelude), None))
                    break
                if isinstance(cur, SimpleBlock) and cur.token == "{":
                    i += 1
                    nested_rules.append(AtRule(at_name, tuple(prelude), cur))
                    break
                prelude.append(cur)
                i += 1
            else:
                raise CssSyntaxError(f"Unterminated nested @{at_name} rule in {context}")
            continue

        buf: list[ComponentValue] = []
        while i < n:
            cur = values[i]
            if isinstance(cur, Token) and cur.kind == "SEMICOLON":
                i += 1
                _emit_decl(buf)
                buf = []
                break
            if isinstance(cur, SimpleBlock) and cur.token == "{":
                non_ws = _strip_ws(buf)
                is_custom_prop_val = (
                    len(non_ws) >= 2
                    and isinstance(non_ws[0], Token)
                    and non_ws[0].kind == "IDENT"
                    and non_ws[0].value.startswith("--")
                    and isinstance(non_ws[1], Token)
                    and non_ws[1].kind == "COLON"
                )
                if is_custom_prop_val:
                    buf.append(cur)
                    i += 1
                    continue
                i += 1
                if not non_ws:
                    raise CssSyntaxError(f"Empty nested rule selector before '{{' in {context}")
                nested_rules.append(QualifiedRule(tuple(buf), cur))
                buf = []
                break
            buf.append(cur)
            i += 1
        if buf:
            _emit_decl(buf)

    return decls, nested_rules


def _collect_var_refs(values: Iterable[ComponentValue], found: set[str]) -> None:
    for item in values:
        if isinstance(item, FunctionBlock):
            if _ascii_lower(item.name) == "var":
                non_ws = _strip_ws(item.values)
                if (
                    non_ws
                    and isinstance(non_ws[0], Token)
                    and non_ws[0].kind == "IDENT"
                    and non_ws[0].value.startswith("--")
                    and (
                        len(non_ws) == 1
                        or (isinstance(non_ws[1], Token) and non_ws[1].kind == "COMMA")
                    )
                ):
                    found.add(non_ws[0].value)
            _collect_var_refs(item.values, found)
        elif isinstance(item, SimpleBlock):
            _collect_var_refs(item.values, found)


def _is_dark_media_feature(cv: ComponentValue) -> bool:
    if not (isinstance(cv, SimpleBlock) and cv.token == "("):
        return False
    non_ws = _strip_ws(cv.values)
    return (
        len(non_ws) == 3
        and isinstance(non_ws[0], Token)
        and non_ws[0].kind == "IDENT"
        and _ascii_lower(non_ws[0].value) == "prefers-color-scheme"
        and isinstance(non_ws[1], Token)
        and non_ws[1].kind == "COLON"
        and isinstance(non_ws[2], Token)
        and non_ws[2].kind == "IDENT"
        and _ascii_lower(non_ws[2].value) == "dark"
    )


def _is_exact_dark_media(rule: AtRule) -> bool:
    if _ascii_lower(rule.name) != "media" or rule.block is None:
        return False
    non_ws = _strip_ws(rule.prelude)
    return len(non_ws) == 1 and _is_dark_media_feature(non_ws[0])


def _prelude_has_dark_media(values: Sequence[ComponentValue]) -> bool:
    for item in values:
        if _is_dark_media_feature(item):
            return True
        if isinstance(item, SimpleBlock) and _prelude_has_dark_media(item.values):
            return True
    return False


def _parse_rgb_channel(tok: ComponentValue) -> int | None:
    if not isinstance(tok, Token):
        return None
    if tok.kind == "PERCENTAGE":
        val = float(tok.value) * 2.55
    elif tok.kind == "NUMBER":
        val = float(tok.value)
    else:
        return None
    return max(0, min(255, round(val)))


def _contains_forbidden_color(
    values: Sequence[ComponentValue],
    hex6_lower: str,
    rgb_triple: tuple[int, int, int],
) -> bool:
    for item in values:
        if isinstance(item, Token) and item.kind == "HASH":
            hv = _ascii_lower(item.value)
            if hv == hex6_lower or (len(hv) == 8 and hv.startswith(hex6_lower)):
                return True
        elif isinstance(item, FunctionBlock):
            if _ascii_lower(item.name) in ("rgb", "rgba"):
                args = [
                    v
                    for v in _strip_ws(item.values)
                    if not (
                        isinstance(v, Token)
                        and (v.kind == "COMMA" or (v.kind == "DELIM" and v.value == "/"))
                    )
                ]
                if len(args) >= 3:
                    triple = (
                        _parse_rgb_channel(args[0]),
                        _parse_rgb_channel(args[1]),
                        _parse_rgb_channel(args[2]),
                    )
                    if triple == rgb_triple:
                        return True
            if _contains_forbidden_color(item.values, hex6_lower, rgb_triple):
                return True
        elif isinstance(item, SimpleBlock):
            if _contains_forbidden_color(item.values, hex6_lower, rgb_triple):
                return True
    return False


def _split_selector_list(prelude: Sequence[ComponentValue]) -> list[list[ComponentValue]]:
    selectors: list[list[ComponentValue]] = []
    cur: list[ComponentValue] = []
    for item in prelude:
        if isinstance(item, Token) and item.kind == "COMMA":
            selectors.append(_trim_ws(cur))
            cur = []
        else:
            cur.append(item)
    selectors.append(_trim_ws(cur))
    return [s for s in selectors if s]


def _selector_classes(selector: Sequence[ComponentValue]) -> set[str]:
    classes: set[str] = set()
    for idx in range(len(selector) - 1):
        a, b = selector[idx], selector[idx + 1]
        if (
            isinstance(a, Token)
            and a.kind == "DELIM"
            and a.value == "."
            and isinstance(b, Token)
            and b.kind == "IDENT"
        ):
            classes.add(b.value)
    return classes


def _is_exact_class_selector(selector: Sequence[ComponentValue], class_name: str) -> bool:
    trimmed = _trim_ws(selector)
    return (
        len(trimmed) == 2
        and isinstance(trimmed[0], Token)
        and trimmed[0].kind == "DELIM"
        and trimmed[0].value == "."
        and isinstance(trimmed[1], Token)
        and trimmed[1].kind == "IDENT"
        and trimmed[1].value == class_name
    )


def _selector_subject(selector: Sequence[ComponentValue]) -> list[ComponentValue]:
    trimmed = _trim_ws(selector)
    last_sep = -1
    for idx, item in enumerate(trimmed):
        if isinstance(item, Token) and (
            item.kind == "WHITESPACE"
            or (item.kind == "DELIM" and item.value in (">", "+", "~"))
        ):
            last_sep = idx
    return trimmed[last_sep + 1 :]


def _subject_targets_product_card(
    selector: Sequence[ComponentValue],
    *,
    in_product_card: bool,
) -> bool:
    subj = _selector_subject(selector)
    if "product-card" in _selector_classes(subj):
        return True
    if in_product_card and any(
        isinstance(t, Token) and t.kind == "DELIM" and t.value == "&"
        for t in subj
    ):
        return True
    for item in subj:
        if isinstance(item, FunctionBlock) and _ascii_lower(item.name) in _MATCHING_SELECTOR_FUNCS:
            for inner_sel in _split_selector_list(item.values):
                if _subject_targets_product_card(inner_sel, in_product_card=in_product_card):
                    return True
    return False


def _is_380px(val_tokens: Sequence[ComponentValue]) -> bool:
    items = _strip_ws(val_tokens)
    return (
        len(items) == 1
        and isinstance(items[0], Token)
        and items[0].kind == "DIMENSION"
        and items[0].value == "380"
        and _ascii_lower(items[0].unit) == "px"
    )


def verify_styles_css_tokens(styles_css: str) -> set[str]:
    """Verify styles.css uses Caliber Duo font tokens in declaration values without shadowing."""
    rules = parse_stylesheet(styles_css)
    var_refs: set[str] = set()

    def _check_decls(decls: Sequence[tuple[str, list[ComponentValue]]]) -> None:
        for prop_name, val_tokens in decls:
            if prop_name in REQUIRED_ROOT_FONT_VARS:
                raise CssSyntaxError(f"styles.css must not shadow {prop_name}")
            _collect_var_refs(val_tokens, var_refs)

    def _walk(rule_list: Sequence[Rule], *, in_style_rule: bool) -> None:
        for rule in rule_list:
            if isinstance(rule, AtRule):
                at_name = _ascii_lower(rule.name)
                if at_name == "property":
                    for item in rule.prelude:
                        if isinstance(item, Token) and item.kind == "IDENT" and item.value in REQUIRED_ROOT_FONT_VARS:
                            raise CssSyntaxError(
                                f"styles.css must not redeclare {item.value} via @property"
                            )
                if rule.block is None:
                    continue
                if at_name in _KEYFRAMES_AT_RULES:
                    for stop in _parse_rule_list(rule.block.values):
                        if stop.block is not None:
                            stop_decls, _ = _parse_decl_and_nested_rules(stop.block, f"@{rule.name}")
                            _check_decls(stop_decls)
                    continue
                if not in_style_rule and at_name in _RULE_LIST_AT_RULES:
                    _walk(_parse_rule_list(rule.block.values), in_style_rule=False)
                else:
                    decls, nested = _parse_decl_and_nested_rules(rule.block, f"@{rule.name}")
                    _check_decls(decls)
                    _walk(nested, in_style_rule=in_style_rule)
            else:
                decls, nested = _parse_decl_and_nested_rules(rule.block, "style rule")
                _check_decls(decls)
                _walk(nested, in_style_rule=True)

    _walk(rules, in_style_rule=False)
    for required_var in REQUIRED_ROOT_FONT_VARS:
        assert required_var in var_refs, f"styles.css missing var({required_var})"
    return var_refs


_DARK_TEXT_PROPS = frozenset(
    {
        "color",
        "caret-color",
        "text-decoration-color",
        "-webkit-text-fill-color",
        "--text-primary",
        "--text-heading",
        "--text-muted",
        "--text-subtle",
        "--nav-fg",
        "--nav-tag-fg",
        "--nav-btn-fg",
        "--nav-logout-fg",
        "--danger-fg",
        "--add-btn-fg",
        "--brand-pill-fg",
        "--status-ok-fg",
    }
)


def _selector_is_root_data_theme(prelude: Sequence[ComponentValue], expected: str) -> bool:
    """Match exact `:root[data-theme="light"]` or `:root[data-theme="dark"]`."""
    trimmed = _trim_ws(prelude)
    if len(trimmed) != 3:
        return False
    if not (
        isinstance(trimmed[0], Token)
        and trimmed[0].kind == "COLON"
        and isinstance(trimmed[1], Token)
        and trimmed[1].kind == "IDENT"
        and _ascii_lower(trimmed[1].value) == "root"
        and isinstance(trimmed[2], SimpleBlock)
        and trimmed[2].token == "["
    ):
        return False
    inner = _strip_ws(trimmed[2].values)
    return (
        len(inner) == 3
        and isinstance(inner[0], Token)
        and inner[0].kind == "IDENT"
        and _ascii_lower(inner[0].value) == "data-theme"
        and isinstance(inner[1], Token)
        and inner[1].kind == "DELIM"
        and inner[1].value == "="
        and isinstance(inner[2], Token)
        and inner[2].kind in ("STRING", "IDENT")
        and _ascii_lower(inner[2].value) == expected
    )


def _is_dark_theme_attr_block(block: SimpleBlock) -> bool:
    """Match [data-theme="dark"] (including case flags and CSS attribute substring operators)."""
    if block.token != "[":
        return False
    inner = _strip_ws(block.values)
    if len(inner) < 3:
        return False
    if not (
        isinstance(inner[0], Token)
        and inner[0].kind == "IDENT"
        and _ascii_lower(inner[0].value) == "data-theme"
    ):
        return False
    idx = 1
    if (
        idx + 1 < len(inner)
        and isinstance(inner[idx], Token)
        and inner[idx].kind == "DELIM"
        and inner[idx].value in ("~", "|", "^", "$", "*")
        and isinstance(inner[idx + 1], Token)
        and inner[idx + 1].kind == "DELIM"
        and inner[idx + 1].value == "="
    ):
        idx += 2
    elif isinstance(inner[idx], Token) and inner[idx].kind == "DELIM" and inner[idx].value == "=":
        idx += 1
    else:
        return False
    if idx >= len(inner):
        return False
    val_tok = inner[idx]
    return (
        isinstance(val_tok, Token)
        and val_tok.kind in ("STRING", "IDENT")
        and _ascii_lower(val_tok.value) == "dark"
    )


def _prelude_has_dark_theme_attr(values: Sequence[ComponentValue]) -> bool:
    """Return True if any positive selector fragment targets [data-theme="dark"]."""
    for item in values:
        if isinstance(item, SimpleBlock):
            if _is_dark_theme_attr_block(item):
                return True
            if _prelude_has_dark_theme_attr(item.values):
                return True
        elif isinstance(item, FunctionBlock):
            if _ascii_lower(item.name) == "not":
                continue
            if _prelude_has_dark_theme_attr(item.values):
                return True
    return False


def verify_styles_css_dark_mode(styles_css: str) -> list[str]:
    """Verify dark-mode palette invariants in styles.css using the CSS Syntax L3 parser."""
    rules = parse_stylesheet(styles_css)
    violations: list[str] = []
    var_refs: set[str] = set()
    dark_accent_override = False
    dark_hex_violation_seen = False
    dark_sapphire_text_violation_seen = False

    def _check_decls(
        decls: Sequence[tuple[str, list[ComponentValue]]],
        *,
        in_dark: bool,
        in_exact_dark_root: bool,
    ) -> None:
        nonlocal dark_accent_override, dark_hex_violation_seen, dark_sapphire_text_violation_seen
        for prop_name, val_tokens in decls:
            _collect_var_refs(val_tokens, var_refs)
            has_forbidden_navy = _contains_forbidden_color(val_tokens, "00335c", (0, 51, 92))
            if in_dark and has_forbidden_navy and not dark_hex_violation_seen:
                dark_hex_violation_seen = True
                violations.append("styles.css: forbidden #00335C inside dark-mode block")
            if (
                in_dark
                and _ascii_lower(prop_name) in _DARK_TEXT_PROPS
                and _contains_forbidden_color(val_tokens, "005596", (0, 85, 150))
                and not dark_sapphire_text_violation_seen
            ):
                dark_sapphire_text_violation_seen = True
                violations.append(
                    f"styles.css: forbidden raw #005596 text color on {prop_name} inside dark-mode block"
                )
            if in_exact_dark_root and prop_name == "--accent-hover" and not has_forbidden_navy:
                dark_accent_override = True

    def _walk(
        rule_list: Sequence[Rule],
        *,
        is_top_level: bool,
        in_style_rule: bool,
        in_dark: bool,
        in_exact_dark: bool,
        in_top_level_root: bool,
    ) -> None:
        for rule in rule_list:
            if isinstance(rule, AtRule):
                at_name = _ascii_lower(rule.name)
                if rule.block is None:
                    continue
                if at_name in _KEYFRAMES_AT_RULES:
                    for stop in _parse_rule_list(rule.block.values):
                        if stop.block is not None:
                            stop_decls, _ = _parse_decl_and_nested_rules(stop.block, f"@{rule.name}")
                            _check_decls(stop_decls, in_dark=in_dark, in_exact_dark_root=False)
                    continue
                is_dark_at = at_name == "media" and _prelude_has_dark_media(rule.prelude)
                is_exact_dark_at = _is_exact_dark_media(rule)
                next_dark = in_dark or is_dark_at
                if not in_style_rule and at_name in _RULE_LIST_AT_RULES:
                    _walk(
                        _parse_rule_list(rule.block.values),
                        is_top_level=False,
                        in_style_rule=False,
                        in_dark=next_dark,
                        in_exact_dark=is_top_level and is_exact_dark_at,
                        in_top_level_root=False,
                    )
                else:
                    decls, nested = _parse_decl_and_nested_rules(rule.block, f"@{rule.name}")
                    _check_decls(
                        decls,
                        in_dark=next_dark,
                        in_exact_dark_root=in_top_level_root and is_exact_dark_at,
                    )
                    _walk(
                        nested,
                        is_top_level=False,
                        in_style_rule=in_style_rule,
                        in_dark=next_dark,
                        in_exact_dark=False,
                        in_top_level_root=False,
                    )
            else:
                is_root = _is_root_selector(rule.prelude)
                is_dark_attr = _prelude_has_dark_theme_attr(rule.prelude)
                next_dark = in_dark or is_dark_attr
                decls, nested = _parse_decl_and_nested_rules(rule.block, "style rule")
                _check_decls(
                    decls,
                    in_dark=next_dark,
                    in_exact_dark_root=in_exact_dark and is_root,
                )
                _walk(
                    nested,
                    is_top_level=False,
                    in_style_rule=True,
                    in_dark=next_dark,
                    in_exact_dark=False,
                    in_top_level_root=is_top_level and is_root,
                )

    _walk(
        rules,
        is_top_level=True,
        in_style_rule=False,
        in_dark=False,
        in_exact_dark=False,
        in_top_level_root=False,
    )
    if "--accent-hover" in var_refs and not dark_accent_override:
        violations.append("styles.css: dark-mode must override --accent-hover away from #00335C")
    return violations


_RawColorVal = Union[str, tuple[str, str], None]


def _parse_alpha_token(tok: ComponentValue) -> float | None:
    if not isinstance(tok, Token):
        return None
    if tok.kind == "PERCENTAGE":
        return float(tok.value) / 100.0
    if tok.kind == "NUMBER":
        return float(tok.value)
    return None


def _parse_color_or_var(val_tokens: Sequence[ComponentValue]) -> _RawColorVal:
    """Parse an opaque CSS color (#RGB/#RRGGBB/#RRGGBBAA/rgb()/rgba()) or var(--x); else None."""
    items = _strip_ws(val_tokens)
    if len(items) != 1:
        return None
    tok = items[0]
    if isinstance(tok, Token) and tok.kind == "HASH":
        hv = _ascii_lower(tok.value)
        if not all(c in "0123456789abcdef" for c in hv):
            return None
        if len(hv) == 3:
            return f"#{hv[0]*2}{hv[1]*2}{hv[2]*2}"
        if len(hv) == 4 and hv[3] == "f":
            return f"#{hv[0]*2}{hv[1]*2}{hv[2]*2}"
        if len(hv) == 6:
            return f"#{hv}"
        if len(hv) == 8 and hv[6:] == "ff":
            return f"#{hv[:6]}"
        return None
    if isinstance(tok, FunctionBlock):
        fname = _ascii_lower(tok.name)
        if fname == "var":
            args = _strip_ws(tok.values)
            if (
                len(args) == 1
                and isinstance(args[0], Token)
                and args[0].kind == "IDENT"
                and args[0].value.startswith("--")
            ):
                return ("var", args[0].value)
            return None
        if fname in ("rgb", "rgba"):
            args = [
                v
                for v in _strip_ws(tok.values)
                if not (
                    isinstance(v, Token)
                    and (v.kind == "COMMA" or (v.kind == "DELIM" and v.value == "/"))
                )
            ]
            if len(args) not in (3, 4):
                return None
            r = _parse_rgb_channel(args[0])
            g = _parse_rgb_channel(args[1])
            b = _parse_rgb_channel(args[2])
            if r is None or g is None or b is None:
                return None
            if len(args) == 4:
                a = _parse_alpha_token(args[3])
                if a is None or a < 0.999:
                    return None
            return f"#{r:02x}{g:02x}{b:02x}"
    return None


def _resolve_color_tokens(raw_tokens: dict[str, _RawColorVal]) -> dict[str, str | None]:
    """Resolve var(--...) references within a merged token map (fail closed on cycles/unknowns)."""
    resolved: dict[str, str | None] = {}

    def _resolve_one(key: str, seen: set[str]) -> str | None:
        if key in resolved:
            return resolved[key]
        if key in seen or key not in raw_tokens:
            return None
        val = raw_tokens[key]
        if val is None or isinstance(val, str):
            resolved[key] = val
            return val
        _, ref = val
        out = _resolve_one(ref, seen | {key})
        resolved[key] = out
        return out

    for k in raw_tokens:
        _resolve_one(k, set())
    return resolved


def _relative_luminance(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))

    def _lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * _lin(r) + 0.7152 * _lin(g) + 0.0722 * _lin(b)


def wcag_contrast_ratio(hex_a: str, hex_b: str) -> float:
    """Compute WCAG 2.2 relative luminance contrast ratio between two #RRGGBB colors."""
    la = _relative_luminance(hex_a)
    lb = _relative_luminance(hex_b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def verify_styles_css_contrast_parity(styles_css: str) -> list[str]:
    """Verify Caliber v2.1 Light/Dark theme parity and WCAG 2.2 AA / SC 1.4.11 token contrast."""
    rules = parse_stylesheet(styles_css)
    violations: list[str] = []

    light_root: dict[str, _RawColorVal] = {}
    light_attr: dict[str, _RawColorVal] = {}
    dark_media: dict[str, _RawColorVal] = {}
    dark_attr: dict[str, _RawColorVal] = {}
    has_light_attr = False
    has_dark_attr = False

    def _capture_vars(decls: Sequence[tuple[str, list[ComponentValue]]], target: dict[str, _RawColorVal]) -> None:
        for prop, val_tokens in decls:
            if not prop.startswith("--"):
                continue
            # Always overwrite so non-color/unparseable overrides fail closed instead of keeping stale values.
            target[prop] = _parse_color_or_var(val_tokens)

    for rule in rules:
        if isinstance(rule, QualifiedRule):
            if _is_root_selector(rule.prelude):
                decls, _ = _parse_decl_and_nested_rules(rule.block, ":root")
                _capture_vars(decls, light_root)
            elif _selector_is_root_data_theme(rule.prelude, "light"):
                has_light_attr = True
                decls, _ = _parse_decl_and_nested_rules(rule.block, ':root[data-theme="light"]')
                _capture_vars(decls, light_attr)
            elif _selector_is_root_data_theme(rule.prelude, "dark"):
                has_dark_attr = True
                decls, _ = _parse_decl_and_nested_rules(rule.block, ':root[data-theme="dark"]')
                _capture_vars(decls, dark_attr)
        elif isinstance(rule, AtRule) and _is_exact_dark_media(rule) and rule.block is not None:
            for inner in _parse_rule_list(rule.block.values):
                if isinstance(inner, QualifiedRule) and _is_root_selector(inner.prelude):
                    decls, _ = _parse_decl_and_nested_rules(inner.block, "@media dark :root")
                    _capture_vars(decls, dark_media)

    if not has_light_attr:
        violations.append('styles.css: missing :root[data-theme="light"] explicit theme override block')
    if not has_dark_attr:
        violations.append('styles.css: missing :root[data-theme="dark"] explicit theme override block')

    light_default = _resolve_color_tokens(light_root)
    light_under_dark_media = _resolve_color_tokens({**light_root, **dark_media, **light_attr})
    dark_media_effective = _resolve_color_tokens({**light_root, **dark_media})
    dark_attr_effective = _resolve_color_tokens({**light_root, **dark_attr})
    dark_attr_under_dark_media = _resolve_color_tokens({**light_root, **dark_media, **dark_attr})

    # Exact Caliber v2.1 palette invariants across all real CSS cascade combinations
    for label, tokens in (
        ("light :root", light_default),
        ('light [data-theme="light"] under OS dark', light_under_dark_media),
    ):
        if tokens.get("--bg-page") != "#f8fafc":
            violations.append(f"styles.css: {label} --bg-page must be #F8FAFC (got {tokens.get('--bg-page')!r})")
        if tokens.get("--surface") != "#ffffff":
            violations.append(f"styles.css: {label} --surface must be #FFFFFF (got {tokens.get('--surface')!r})")
        if tokens.get("--primary-btn-bg") != "#005596" or tokens.get("--primary-btn-fg") != "#ffffff":
            violations.append(f"styles.css: {label} primary button must use #005596 fill with #FFFFFF text")

    for label, tokens in (
        ("dark @media", dark_media_effective),
        ('dark [data-theme="dark"]', dark_attr_effective),
        ('dark [data-theme="dark"] under OS dark', dark_attr_under_dark_media),
    ):
        if tokens.get("--bg-page") != "#0f172a":
            violations.append(f"styles.css: {label} --bg-page must be Stealth Obsidian #0F172A (got {tokens.get('--bg-page')!r})")
        if tokens.get("--surface") != "#162033":
            violations.append(f"styles.css: {label} --surface must be Stealth Obsidian #162033 (got {tokens.get('--surface')!r})")
        if tokens.get("--control-border") != "#64748b":
            violations.append(f"styles.css: {label} --control-border must be #64748B (3.75:1) (got {tokens.get('--control-border')!r})")
        if tokens.get("--primary-btn-bg") != "#005596" or tokens.get("--primary-btn-fg") != "#ffffff":
            violations.append(f"styles.css: {label} primary button must use #005596 fill with #FFFFFF text")
        for text_prop in (
            "--text-primary",
            "--text-heading",
            "--text-muted",
            "--text-subtle",
            "--nav-fg",
            "--nav-tag-fg",
            "--nav-btn-fg",
            "--nav-logout-fg",
            "--danger-fg",
            "--add-btn-fg",
            "--brand-pill-fg",
        ):
            if tokens.get(text_prop) == "#005596":
                violations.append(f"styles.css: {label} {text_prop} must never use raw #005596 text on dark surface")

    # WCAG 2.2 AA (>= 4.5:1 text) and SC 1.4.11 (>= 3.0:1 UI borders) contrast verification
    text_checks = (
        ("--text-primary", "--bg-page", 4.5),
        ("--text-primary", "--surface", 4.5),
        ("--text-heading", "--surface", 4.5),
        ("--text-muted", "--bg-page", 4.5),
        ("--text-muted", "--surface", 4.5),
        ("--text-subtle", "--bg-page", 4.5),
        ("--text-subtle", "--surface", 4.5),
        ("--primary-btn-fg", "--primary-btn-bg", 4.5),
        ("--add-btn-fg", "--add-btn-bg", 4.5),
        ("--nav-fg", "--nav-bg", 4.5),
        ("--nav-tag-fg", "--nav-bg", 4.5),
        ("--nav-btn-fg", "--nav-btn-bg", 4.5),
        ("--nav-logout-fg", "--nav-bg", 4.5),
    )
    border_checks = (
        ("--control-border", "--bg-page", 3.0),
        ("--control-border", "--surface", 3.0),
        ("--control-border", "--control-bg", 3.0),
        ("--nav-btn-border", "--nav-bg", 3.0),
        ("--nav-logout-border", "--nav-bg", 3.0),
        ("--primary-btn-border", "--surface", 3.0),
        ("--danger-border", "--surface", 3.0),
    )

    for theme_label, tokens in (
        ("light", light_default),
        ("light-under-dark-media", light_under_dark_media),
        ("dark-media", dark_media_effective),
        ("dark-attr", dark_attr_effective),
        ("dark-attr-under-dark-media", dark_attr_under_dark_media),
    ):
        for fg_key, bg_key, min_ratio in text_checks + border_checks:
            fg = tokens.get(fg_key)
            bg = tokens.get(bg_key)
            if fg is None or bg is None:
                violations.append(f"styles.css: {theme_label} missing or invalid opaque color token for contrast pair ({fg_key}, {bg_key})")
                continue
            ratio = wcag_contrast_ratio(fg, bg)
            if ratio < min_ratio:
                violations.append(
                    f"styles.css: {theme_label} contrast {fg_key} ({fg}) vs {bg_key} ({bg}) = {ratio:.2f}:1 < {min_ratio:.1f}:1"
                )

    return violations


def verify_styles_css_contract(styles_css: str) -> None:
    """Verify frozen course CSS selectors and .product-card min-height contract via CSS L3 AST."""
    rules = parse_stylesheet(styles_css)
    has_product_card_min_height = False
    has_dark_media = False
    found_classes: set[str] = set()

    def _check_product_card_decls(
        decls: Sequence[tuple[str, list[ComponentValue]]],
        *,
        allow_base_satisfaction: bool,
    ) -> None:
        nonlocal has_product_card_min_height
        for prop_name, val_tokens in decls:
            prop_lower = _ascii_lower(prop_name)
            if prop_lower in ("min-height", "min-block-size"):
                if not _is_380px(val_tokens):
                    raise AssertionError(
                        f"Unexpected .product-card {prop_lower} override: {val_tokens!r}"
                    )
                if prop_lower == "min-height" and allow_base_satisfaction:
                    has_product_card_min_height = True

    def _walk(
        rule_list: Sequence[Rule],
        *,
        is_top_level: bool,
        in_style_rule: bool,
        in_product_card: bool,
    ) -> None:
        nonlocal has_dark_media
        for rule in rule_list:
            if isinstance(rule, AtRule):
                at_name = _ascii_lower(rule.name)
                if rule.block is None:
                    continue
                if at_name in _KEYFRAMES_AT_RULES:
                    # Validate syntax of keyframe blocks without registering selectors or contracts.
                    for stop in _parse_rule_list(rule.block.values):
                        if stop.block is not None:
                            _parse_decl_and_nested_rules(stop.block, f"@{rule.name}")
                    continue
                if not in_style_rule and at_name in _RULE_LIST_AT_RULES:
                    nested_rules = _parse_rule_list(rule.block.values)
                    if is_top_level and _is_exact_dark_media(rule) and nested_rules:
                        has_dark_media = True
                    _walk(
                        nested_rules,
                        is_top_level=False,
                        in_style_rule=False,
                        in_product_card=False,
                    )
                else:
                    decls, nested = _parse_decl_and_nested_rules(rule.block, f"@{rule.name}")
                    if in_product_card:
                        _check_product_card_decls(decls, allow_base_satisfaction=False)
                    _walk(
                        nested,
                        is_top_level=False,
                        in_style_rule=in_style_rule,
                        in_product_card=in_product_card,
                    )
            else:
                sels = _split_selector_list(rule.prelude)
                for sel in sels:
                    found_classes.update(_selector_classes(sel))
                exact_card = any(_is_exact_class_selector(sel, "product-card") for sel in sels)
                targets_card = any(
                    _subject_targets_product_card(sel, in_product_card=in_product_card)
                    for sel in sels
                )
                decls, nested = _parse_decl_and_nested_rules(rule.block, "style rule")
                if targets_card:
                    _check_product_card_decls(
                        decls,
                        allow_base_satisfaction=is_top_level and exact_card,
                    )
                _walk(
                    nested,
                    is_top_level=False,
                    in_style_rule=True,
                    in_product_card=targets_card,
                )

    _walk(rules, is_top_level=True, in_style_rule=False, in_product_card=False)

    assert has_product_card_min_height, "Missing min-height: 380px on .product-card"
    assert has_dark_media, "Missing CSS contract @media (prefers-color-scheme: dark)"
    for cls in REQUIRED_STYLES_CONTRACT_CLASSES:
        assert cls in found_classes, f"Missing CSS contract selector: .{cls}"


def _assert_no_symlink_ancestors(root: Path, rel_path: Path) -> None:
    assert not rel_path.is_absolute(), f"Expected relative path, got {rel_path}"
    cur = root
    for part in rel_path.parts:
        cur = cur / part
        assert not cur.is_symlink(), f"Unexpected symlink in path: {cur}"


def _no_dup_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    obj: dict[str, object] = {}
    for k, v in pairs:
        if k in obj:
            raise AssertionError(f"Duplicate JSON key in manifest: {k!r}")
        obj[k] = v
    return obj


def _no_json_const(tok: str) -> object:
    raise AssertionError(f"Disallowed JSON constant in manifest: {tok!r}")


def _assert_unique_names(names: Sequence[object], label: str) -> None:
    assert all(isinstance(n, str) and n for n in names), f"Invalid {label} font filename(s): {names}"
    seen: set[str] = set()
    dups: list[str] = []
    seen_cf: set[str] = set()
    cf_dups: list[str] = []
    for n in names:
        assert isinstance(n, str)
        if n in seen:
            dups.append(n)
        seen.add(n)
        cf = n.casefold()
        if cf in seen_cf and n not in dups:
            cf_dups.append(n)
        seen_cf.add(cf)
    assert not dups, f"Duplicate {label} font filename(s) in manifest: {dups}"
    assert not cf_dups, f"Case-colliding {label} font filename(s) in manifest: {cf_dups}"


def _assert_exact_dir(root: Path, rel_dir: Path, expected_names: set[str]) -> None:
    _assert_no_symlink_ancestors(root, rel_dir)
    directory = root / rel_dir
    assert directory.is_dir(), f"Invalid font directory: {directory}"
    entries = list(directory.iterdir())
    for entry in entries:
        assert not entry.is_symlink() and entry.is_file(), (
            f"Unexpected symlink or non-file in {directory}: {entry}"
        )
    names = {e.name for e in entries}
    assert names == expected_names, (
        f"Unexpected entries in {directory}: {sorted(names)} != {sorted(expected_names)}"
    )


def verify_repo(root: Path = Path(".")) -> str:
    """Run complete Caliber Duo asset, manifest, CSS, and font binary verification."""
    for name in ("automatest-lockup-light.svg", "automatest-lockup-dark.svg"):
        brand_rel = Path("assets/brand") / name
        static_rel = Path("src/main/resources/static") / name
        for rel in (brand_rel, static_rel):
            _assert_no_symlink_ancestors(root, rel)
            fp = root / rel
            assert fp.is_file(), f"Missing {fp}"
        brand_file = root / brand_rel
        static_file = root / static_rel
        assert brand_file.read_bytes() == static_file.read_bytes(), (
            f"{name} mismatch between assets/brand and static"
        )
        assert 'data-geometry="caliber-v1"' in brand_file.read_text(encoding="utf-8"), (
            f"{name} missing caliber-v1 marker"
        )

    manifest_rel = Path("assets/brand/caliber-duo-font-manifest.json")
    _assert_no_symlink_ancestors(root, manifest_rel)
    manifest_path = root / manifest_rel
    assert manifest_path.is_file(), f"Missing {manifest_path}"
    manifest = json.loads(
        manifest_path.read_text(encoding="utf-8"),
        object_pairs_hook=_no_dup_keys,
        parse_constant=_no_json_const,
    )
    assert isinstance(manifest, dict), "manifest root must be a JSON object"
    assert "pendingUpstream" not in manifest, (
        "Unexpected pendingUpstream after full Caliber Duo v1.0.0 sync"
    )

    fonts = manifest.get("fonts")
    assert isinstance(fonts, list), "manifest['fonts'] must be a list"
    assert all(
        isinstance(e, dict) and isinstance(e.get("woff2"), dict) and isinstance(e.get("ttf"), dict)
        for e in fonts
    ), "Invalid font entry structure"
    woff2_files = [entry["woff2"].get("file") for entry in fonts]
    ttf_files = [entry["ttf"].get("file") for entry in fonts]
    _assert_unique_names(woff2_files, "WOFF2")
    _assert_unique_names(ttf_files, "TTF")
    assert len(fonts) == len(CANONICAL_FONTS), len(fonts)
    assert set(woff2_files) == CANONICAL_WOFF2, (
        f"Unexpected WOFF2 set: {sorted(set(woff2_files))} != {sorted(CANONICAL_WOFF2)}"
    )
    assert set(ttf_files) == CANONICAL_TTFS, (
        f"Unexpected TTF set: {sorted(set(ttf_files))} != {sorted(CANONICAL_TTFS)}"
    )

    expected: dict[str, tuple[int, str]] = {}
    expected_ttfs: dict[str, tuple[int, str]] = {}
    expected_meta: dict[str, tuple[str, int]] = {}
    for entry in fonts:
        wfile, tfile = entry["woff2"]["file"], entry["ttf"]["file"]
        assert Path(wfile).stem == Path(tfile).stem, f"WOFF2/TTF stem mismatch: {wfile!r} vs {tfile!r}"
        family, style, weight = entry.get("family"), entry.get("style"), entry.get("weight")
        assert isinstance(family, str) and isinstance(style, str) and type(weight) is int, (
            f"Invalid metadata for {wfile!r}: {(family, style, weight)!r}"
        )
        key = (family, style, weight)
        assert key in CANONICAL_FONTS, f"Unexpected font metadata for {wfile!r}: {key!r}"
        assert CANONICAL_FONTS[key] == (wfile, tfile), (
            f"Font metadata/file mismatch for {key!r}: {(wfile, tfile)!r} != {CANONICAL_FONTS[key]!r}"
        )
        wbytes, wsha = entry["woff2"].get("bytes"), entry["woff2"].get("sha256")
        tbytes, tsha = entry["ttf"].get("bytes"), entry["ttf"].get("sha256")
        assert type(wbytes) is int and wbytes > 0, (
            f"Invalid WOFF2 manifest byte count for {wfile!r}: {wbytes!r}"
        )
        assert isinstance(wsha, str) and SHA256_HEX_RE.fullmatch(wsha), (
            f"Invalid WOFF2 manifest sha256 for {wfile!r}"
        )
        assert type(tbytes) is int and tbytes > 0, (
            f"Invalid TTF manifest byte count for {tfile!r}: {tbytes!r}"
        )
        assert isinstance(tsha, str) and SHA256_HEX_RE.fullmatch(tsha), (
            f"Invalid TTF manifest sha256 for {tfile!r}"
        )
        expected[wfile] = (wbytes, wsha)
        expected_ttfs[tfile] = (tbytes, tsha)
        expected_meta[wfile] = (family, weight)

    _assert_exact_dir(root, Path("src/main/resources/static/fonts"), CANONICAL_WOFF2 | {"caliber-duo.css"})
    _assert_exact_dir(root, Path("assets/brand/fonts"), CANONICAL_TTFS)

    duo_css_path = root / "src/main/resources/static/fonts/caliber-duo.css"
    duo_css = duo_css_path.read_text(encoding="utf-8")
    refs = verify_caliber_duo_css(duo_css, expected_meta)

    for ref in refs:
        p = root / "src/main/resources/static/fonts" / ref
        assert p.is_file(), f"Missing font referenced by caliber-duo.css: {p}"
        data = p.read_bytes()
        assert len(data) >= WOFF2_HEADER_BYTES, f"{ref}: truncated WOFF2 header len={len(data)}"
        sig, _flavor, length = struct.unpack(">4s4sI", data[:12])
        assert sig == b"wOF2", f"{ref}: invalid WOFF2 signature {sig!r}"
        assert len(data) == length, f"{ref}: truncated WOFF2 len={len(data)} hdr={length}"
        exp_bytes, exp_sha = expected[ref]
        assert len(data) == exp_bytes, f"{ref}: manifest byte mismatch"
        assert hashlib.sha256(data).hexdigest() == exp_sha, f"{ref}: manifest sha256 mismatch"

    for tname, (exp_bytes, exp_sha) in sorted(expected_ttfs.items()):
        tp = root / "assets/brand/fonts" / tname
        assert tp.is_file(), f"Missing TTF master: {tp}"
        tdata = tp.read_bytes()
        assert len(tdata) >= 12 and tdata[:4] == b"\x00\x01\x00\x00", (
            f"{tname}: invalid TTF sfnt magic"
        )
        assert len(tdata) == exp_bytes, f"{tname}: manifest byte mismatch"
        assert hashlib.sha256(tdata).hexdigest() == exp_sha, f"{tname}: manifest sha256 mismatch"

    styles_rel = Path("src/main/resources/static/styles.css")
    _assert_no_symlink_ancestors(root, styles_rel)
    styles_path = root / styles_rel
    assert styles_path.is_file(), f"Missing {styles_path}"
    styles_text = styles_path.read_text(encoding="utf-8")
    verify_styles_css_tokens(styles_text)
    contrast_violations = verify_styles_css_contrast_parity(styles_text)
    assert not contrast_violations, "\n".join(contrast_violations)

    return (
        f"Caliber Duo verified ({len(refs)} valid WOFF2 font(s), "
        f"{len(expected_ttfs)} TTF master(s), 2 mirrored lockup SVGs, WCAG 2.2 AA/SC 1.4.11 contrast parity)."
    )


def main(argv: Sequence[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    root = Path(args[0]) if args else Path(".")
    print(verify_repo(root))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
