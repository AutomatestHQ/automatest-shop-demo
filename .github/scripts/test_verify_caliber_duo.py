#!/usr/bin/env python3
"""Comprehensive positive & negative unit tests for verify_caliber_duo.py."""

from __future__ import annotations

import json
import os
import shutil
import struct
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import verify_caliber_duo as vcd  # noqa: E402

EXPECTED_META = {
    "CaliberDisplay-Bold.woff2": ("Caliber Display", 700),
    "CaliberDisplay-SemiBold.woff2": ("Caliber Display", 600),
    "CaliberText-Medium.woff2": ("Caliber Text", 500),
    "CaliberText-Regular.woff2": ("Caliber Text", 400),
}
EXPECTED_SORTED_REFS = sorted(EXPECTED_META)
LIVE_DUO_CSS = (REPO_ROOT / "src/main/resources/static/fonts/caliber-duo.css").read_text(encoding="utf-8")


def _copy_fixture_repo(dest: Path) -> Path:
    for rel in ("assets/brand", "src/main/resources/static"):
        shutil.copytree(REPO_ROOT / rel, dest / rel, symlinks=False)
    return dest


class CssLexerAndParserTests(unittest.TestCase):
    """Direct tests of the strict single-pass CSS Syntax Level 3 lexer & parser."""

    def test_string_containing_comment_markers_and_at_keyword(self) -> None:
        tokens = vcd.tokenize_css(':root { --doc: "@font-face /* not comment */ */"; }')
        strings = [t.value for t in tokens if t.kind == "STRING"]
        self.assertEqual(strings, ["@font-face /* not comment */ */"])
        self.assertFalse(any(t.kind == "AT_KEYWORD" for t in tokens))

    def test_comment_acts_as_token_boundary_not_paste(self) -> None:
        tokens = vcd.tokenize_css("font-weight: 7/*c*/00;")
        nums = [t.value for t in tokens if t.kind == "NUMBER"]
        self.assertEqual(nums, ["7", "00"])

    def test_unquoted_url_treats_comment_markers_as_url_chars_per_css_l3(self) -> None:
        # Per CSS Syntax L3 §4.3.6, /* inside unquoted url() is URL payload, NOT a comment!
        tokens = vcd.tokenize_css("url(./CaliberDisplay-Bold.woff2/*)")
        self.assertEqual(tokens, [vcd.Token("URL", "./CaliberDisplay-Bold.woff2/*")])

    def test_backslash_in_comment_does_not_escape_closer(self) -> None:
        tokens = vcd.tokenize_css("/* trailing backslash \\*/ :root {}")
        kinds = [t.kind for t in tokens if t.kind != "WHITESPACE"]
        self.assertEqual(kinds, ["COLON", "IDENT", "LBRACE", "RBRACE"])

    def test_non_ascii_ident_prevents_url_split(self) -> None:
        tokens = vcd.tokenize_css("fooéurl('./x.woff2')")
        self.assertEqual(tokens[0], vcd.Token("FUNCTION", "fooéurl"))

    def test_numeric_dimension_percentage_and_cdc_ordering(self) -> None:
        tokens = vcd.tokenize_css("-0.5em +12.5% 1e2 --> <!--")
        non_ws = [t for t in tokens if t.kind != "WHITESPACE"]
        self.assertEqual(
            non_ws,
            [
                vcd.Token("DIMENSION", "-0.5", "em"),
                vcd.Token("PERCENTAGE", "+12.5"),
                vcd.Token("NUMBER", "1e2"),
                vcd.Token("CDC", "-->"),
                vcd.Token("CDO", "<!--"),
            ],
        )

    def test_rejects_nul_bom_surrogate_and_controls(self) -> None:
        for bad in (
            ":root { --a: 'x\x00y'; }",
            "\ufeff:root { --a: 'x'; }",
            ":root { --a: '\ud800'; }",
            ":root { --a: 1\x07; }",
            ":root { --a: 1\x0b; }",
        ):
            with self.subTest(bad=bad):
                with self.assertRaises(vcd.CssSyntaxError):
                    vcd.tokenize_css(bad)

    def test_ascii_only_case_folding(self) -> None:
        self.assertEqual(vcd._ascii_lower("FONT-FACE"), "font-face")
        # U+212A (Kelvin sign) folds to 'k' under Unicode .lower(), but NOT ASCII-only folding
        self.assertNotEqual(vcd._ascii_lower("dar\u212a"), "dark")
        self.assertEqual(vcd._ascii_lower("DARK"), "dark")

    def test_rejects_nesting_depth_bomb(self) -> None:
        css = "(" * 80 + ")" * 80
        with self.assertRaises(vcd.CssSyntaxError):
            vcd.parse_stylesheet(css)


class CaliberDuoCssPositiveTests(unittest.TestCase):
    """Positive cases that must pass verify_caliber_duo_css."""

    def test_live_caliber_duo_css(self) -> None:
        refs = vcd.verify_caliber_duo_css(LIVE_DUO_CSS, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_double_quoted_canonical_ref(self) -> None:
        css = LIVE_DUO_CSS.replace(
            "url('./CaliberDisplay-Bold.woff2')",
            'url("./CaliberDisplay-Bold.woff2")',
        )
        refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_unquoted_spaced_uppercase_canonical_ref(self) -> None:
        css = LIVE_DUO_CSS.replace(
            "url('./CaliberDisplay-Bold.woff2')",
            "URL(  ./CaliberDisplay-Bold.woff2  )",
        )
        refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_unquoted_leading_and_trailing_newlines_lf_crlf_ff(self) -> None:
        for ws in ("\n  ", "\r\n\t", "\f "):
            with self.subTest(ws=repr(ws)):
                css = LIVE_DUO_CSS.replace(
                    "url('./CaliberDisplay-Bold.woff2')",
                    f"url({ws}./CaliberDisplay-Bold.woff2{ws})",
                )
                refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
                self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_double_quoted_and_uppercase_format_woff2(self) -> None:
        css = LIVE_DUO_CSS.replace("format('woff2')", 'FORMAT("WOFF2")', 1)
        refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_quoted_ref_with_trailing_comment(self) -> None:
        css = LIVE_DUO_CSS.replace(
            "url('./CaliberDisplay-Bold.woff2')",
            "url('./CaliberDisplay-Bold.woff2' /* trailing comment */)",
        )
        refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_optional_whitespace_or_comment_before_format(self) -> None:
        variants = [
            "url('./CaliberDisplay-Bold.woff2')format('woff2')",
            "url('./CaliberDisplay-Bold.woff2')/*c*/format('woff2')",
            'url(./CaliberDisplay-Bold.woff2)format("woff2")',
            "url('./CaliberDisplay-Bold.woff2')\n\tformat( 'woff2' )",
        ]
        for variant in variants:
            with self.subTest(variant=variant):
                css = LIVE_DUO_CSS.replace(
                    "url('./CaliberDisplay-Bold.woff2') format('woff2')",
                    variant,
                )
                refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
                self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_string_containing_font_face_and_url_in_root_no_false_positive(self) -> None:
        css = LIVE_DUO_CSS.replace(
            "--caliber-lockup-gap-ratio: 0.35;",
            (
                '--caliber-lockup-gap-ratio: 0.35;\n'
                '  --doc-at: "@font-face";\n'
                '  --doc-comment: "/* not a comment */ */";\n'
                '  --doc-url: "url(\'./evil.woff2\') src(\'./evil.woff2\') image(\'./x.png\') -moz-image-set(\'x\')";'
            ),
        )
        refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_root_selector_with_inline_comment_accepted(self) -> None:
        # Per CSS Syntax L3 §4.3.2 & Selectors L4, comments are discarded without injecting whitespace
        css = LIVE_DUO_CSS.replace(":root", ":/*c*/root")
        refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_multi_ident_unquoted_fallback_family_accepted(self) -> None:
        css = LIVE_DUO_CSS.replace(
            "'Caliber Display', 'Roboto Slab'",
            "'Caliber Display', Roboto Slab",
        )
        refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_uppercase_at_font_face_and_root_with_comments(self) -> None:
        css = LIVE_DUO_CSS.replace("@font-face", "@FONT-FACE", 1).replace(":root", ":ROOT")
        css = css.replace("font-family:", "/*c*/font-family/*c*/:", 1)
        refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)

    def test_multiple_root_blocks_with_disjoint_custom_properties(self) -> None:
        css = LIVE_DUO_CSS + "\n:root { --caliber-extra-note: 'ok'; }\n"
        refs = vcd.verify_caliber_duo_css(css, EXPECTED_META)
        self.assertEqual(sorted(refs), EXPECTED_SORTED_REFS)


class CaliberDuoCssNegativeTests(unittest.TestCase):
    """Negative cases covering PR #12 Chrome CSSOM repros and Issue #13 hardenings."""

    def test_comment_and_escape_desyncs(self) -> None:
        payloads = {
            "unclosed_comment": LIVE_DUO_CSS + "\n/* unclosed comment",
            "stray_comment_closer": LIVE_DUO_CSS + "\n*/",
            "escape_in_string": LIVE_DUO_CSS.replace("Caliber Display", "Caliber\\20Display", 1),
            "escape_in_ident": LIVE_DUO_CSS.replace("font-weight", "font-\\77eight", 1),
            "escape_in_at_keyword": "@\\69mport './evil.css';\n" + LIVE_DUO_CSS,
            "escape_in_unquoted_url": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')", "url(./CaliberDisplay-Bold\\.woff2)"
            ),
            "comment_splitting_number": LIVE_DUO_CSS.replace("700", "7/*c*/00", 1),
            "comment_splitting_url_ident": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')", "u/*c*/rl('./CaliberDisplay-Bold.woff2')"
            ),
            "comment_between_url_and_lparen": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')", "url/*c*/('./CaliberDisplay-Bold.woff2')"
            ),
            "comment_between_at_and_font_face": LIVE_DUO_CSS.replace("@font-face", "@/*c*/font-face", 1),
        }
        for label, css in payloads.items():
            with self.subTest(case=label):
                with self.assertRaises(vcd.CssSyntaxError):
                    vcd.verify_caliber_duo_css(css, EXPECTED_META)

    def test_chrome_cssom_bad_string_newline_desyncs(self) -> None:
        payloads: dict[str, str] = {
            "unclosed_single_string_eof": LIVE_DUO_CSS + "\n:root { --x: 'unclosed",
            "unclosed_double_string_eof": LIVE_DUO_CSS + '\n:root { --x: "unclosed',
        }
        for nl_name, nl in (("LF", "\n"), ("CR", "\r"), ("FF", "\f"), ("CRLF", "\r\n")):
            payloads[f"single_quoted_bad_string_{nl_name}"] = LIVE_DUO_CSS + f"\n:root {{ --bad: 'unclosed{nl}'; }}\n"
            payloads[f"double_quoted_bad_string_{nl_name}"] = LIVE_DUO_CSS + f'\n:root {{ --bad: "unclosed{nl}"; }}\n'
            payloads[f"bad_string_comment_smuggle_{nl_name}"] = (
                LIVE_DUO_CSS
                + f"\n:root {{ --x: 'break{nl}'; --y: '/*'; }} @import 'https://evil.test/x.css'; /*'*/\n"
            )
        for label, css in payloads.items():
            with self.subTest(case=label):
                with self.assertRaises(vcd.CssSyntaxError):
                    vcd.verify_caliber_duo_css(css, EXPECTED_META)

    def test_chrome_cssom_unquoted_url_desyncs(self) -> None:
        payloads = {
            "unquoted_url_comment_smuggle": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url(./CaliberDisplay-Bold.woff2/*) ; } @import 'https://evil.test/a.css'; /* */)",
            ),
            "unquoted_url_inline_comment": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url(./CaliberDisplay-Bold.woff2/*x*/)",
            ),
            "unquoted_url_leading_comment_no_ws": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url(/*x*/./CaliberDisplay-Bold.woff2)",
            ),
            "unquoted_url_leading_comment_ws": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url(/*x*/ ./CaliberDisplay-Bold.woff2)",
            ),
            "unquoted_url_trailing_comment_ws": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url(./CaliberDisplay-Bold.woff2 /*x*/)",
            ),
            "unquoted_url_with_quote": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url(./CaliberDisplay-Bold.woff2'foo)",
            ),
            "unquoted_url_with_dquote": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                'url(./CaliberDisplay-Bold.woff2"foo)',
            ),
            "unquoted_url_with_lparen": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url(./CaliberDisplay-Bold.woff2(foo)",
            ),
            "unquoted_url_with_mid_newline": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url(./CaliberDisplay-Bold.woff2\nfoo)",
            ),
            "unquoted_url_unclosed_eof": LIVE_DUO_CSS + "\n:root { --u: url(./a.woff2",
            "unquoted_url_unclosed_lf": LIVE_DUO_CSS + "\n:root { --u: url(./a.woff2\n",
            "quoted_url_unclosed_eof": LIVE_DUO_CSS + "\n:root { --u: url('./a.woff2'",
            "url_whitespace_before_paren": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url ('./CaliberDisplay-Bold.woff2')",
            ),
            "quoted_url_with_modifier": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url('./CaliberDisplay-Bold.woff2' cross-origin)",
            ),
            "empty_url": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                "url()",
            ),
        }
        for label, css in payloads.items():
            with self.subTest(case=label):
                with self.assertRaises(vcd.CssSyntaxError):
                    vcd.verify_caliber_duo_css(css, EXPECTED_META)

    def test_disallowed_at_rules_and_resource_functions(self) -> None:
        payloads = {
            "at_import": "@import url('https://evil.test/x.css');\n" + LIVE_DUO_CSS,
            "at_namespace": "@namespace svg url('http://www.w3.org/2000/svg');\n" + LIVE_DUO_CSS,
            "at_charset": '@charset "UTF-8";\n' + LIVE_DUO_CSS,
            "at_media_wrapper": LIVE_DUO_CSS + "\n@media all { :root { --caliber-font-display: 'Evil'; } }",
            "image_set": LIVE_DUO_CSS + "\n:root { --bg: image-set('./x.png' 1x); }",
            "webkit_image_set": LIVE_DUO_CSS + "\n:root { --bg: -webkit-image-set('./x.png' 1x); }",
            "moz_image_set": LIVE_DUO_CSS + "\n:root { --bg: -moz-image-set('./x.png' 1x); }",
            "o_image_set": LIVE_DUO_CSS + "\n:root { --bg: -o-image-set('./x.png' 1x); }",
            "src_func_in_root": LIVE_DUO_CSS + '\n:root { --bg: src("https://evil.test/x.png"); }',
            "src_func_in_font_face": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2')",
                'src("./CaliberDisplay-Bold.woff2")',
            ),
            "image_func_in_root": LIVE_DUO_CSS + '\n:root { --bg: image("./x.png"); }',
            "image_func_uppercase_in_root": LIVE_DUO_CSS + "\n:root { --bg: IMAGE('./x.png'); }",
            "nested_image_func_in_root": LIVE_DUO_CSS + "\n:root { --bg: cross-fade(image('./x.png')); }",
            "stray_url_in_root": LIVE_DUO_CSS + "\n:root { --bg: url('./CaliberDisplay-Bold.woff2'); }",
            "nested_url_in_root_func": LIVE_DUO_CSS + "\n:root { --bg: cross-fade(url('./x.png')); }",
            "url_space_paren_in_root": LIVE_DUO_CSS + "\n:root { --bg: url ('./x.png'); }",
            "cdo_top_level": "<!--\n" + LIVE_DUO_CSS,
            "cdc_top_level": LIVE_DUO_CSS + "\n-->",
        }
        for label, css in payloads.items():
            with self.subTest(case=label):
                with self.assertRaises(vcd.CssSyntaxError):
                    vcd.verify_caliber_duo_css(css, EXPECTED_META)

    def test_rules_outside_font_face_and_root_hardening(self) -> None:
        payloads = {
            "root_evil_display_font": LIVE_DUO_CSS.replace(
                "'Caliber Display', 'Roboto Slab'",
                "'Evil', 'Roboto Slab'",
            ),
            "root_evil_before_caliber_display": LIVE_DUO_CSS.replace(
                "'Caliber Display', 'Roboto Slab'",
                "'Evil', 'Caliber Display', 'Roboto Slab'",
            ),
            "root_evil_text_font": LIVE_DUO_CSS.replace(
                "'Caliber Text', 'Lato'",
                "'Evil', 'Lato'",
            ),
            "root_var_indirection": LIVE_DUO_CSS.replace(
                "--caliber-font-display: 'Caliber Display', 'Roboto Slab', -apple-system, BlinkMacSystemFont, sans-serif;",
                "--caliber-font-display: var(--evil);",
            ),
            "root_multi_string_fallback": LIVE_DUO_CSS.replace(
                "'Caliber Display', 'Roboto Slab'",
                "'Caliber Display', 'a' 'b'",
            ),
            "root_string_then_ident_fallback": LIVE_DUO_CSS.replace(
                "'Caliber Display', 'Roboto Slab'",
                "'Caliber Display', 'a' sans-serif",
            ),
            "root_ident_then_string_fallback": LIVE_DUO_CSS.replace(
                "'Caliber Display', 'Roboto Slab'",
                "'Caliber Display', sans-serif 'a'",
            ),
            "root_empty_string_fallback": LIVE_DUO_CSS.replace(
                "'Caliber Display', 'Roboto Slab'",
                "'Caliber Display', ''",
            ),
            "root_css_wide_initial_fallback": LIVE_DUO_CSS.replace(
                "'Caliber Display', 'Roboto Slab'",
                "'Caliber Display', initial",
            ),
            "root_css_wide_revert_layer_fallback": LIVE_DUO_CSS.replace(
                "'Caliber Display', 'Roboto Slab'",
                "'Caliber Display', REVERT-LAYER",
            ),
            "root_duplicate_display_override": (
                LIVE_DUO_CSS + "\n:root { --caliber-font-display: 'Evil', sans-serif; }\n"
            ),
            "root_important_flag": LIVE_DUO_CSS.replace(
                "--caliber-header-tracking: 0.02em;",
                "--caliber-header-tracking: 0.02em !important;",
            ),
            "root_missing_display": LIVE_DUO_CSS.replace(
                "  --caliber-font-display: 'Caliber Display', 'Roboto Slab', -apple-system, BlinkMacSystemFont, sans-serif;\n",
                "",
            ),
            "root_missing_text": LIVE_DUO_CSS.replace(
                "  --caliber-font-text: 'Caliber Text', 'Lato', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;\n",
                "",
            ),
            "root_non_custom_property": LIVE_DUO_CSS + "\n:root { font-family: 'Evil'; }\n",
            "root_with_space_after_colon": LIVE_DUO_CSS.replace(":root", ": root"),
            "html_rule_outside_root": LIVE_DUO_CSS + "\nhtml { --caliber-font-display: 'Evil', sans-serif; }\n",
            "body_rule_outside_root": LIVE_DUO_CSS + "\nbody { font-family: 'Evil'; }\n",
            "selector_list_with_root": LIVE_DUO_CSS.replace(":root {", ":root, body {"),
            "stray_rbrace": LIVE_DUO_CSS + "\n}",
            "unclosed_root_block": LIVE_DUO_CSS.rstrip()[:-1],
        }
        for label, css in payloads.items():
            with self.subTest(case=label):
                with self.assertRaises(vcd.CssSyntaxError):
                    vcd.verify_caliber_duo_css(css, EXPECTED_META)

    def test_font_face_descriptor_and_src_constraints(self) -> None:
        payloads = {
            "font_face_with_prelude": LIVE_DUO_CSS.replace("@font-face {", "@font-face extra {", 1),
            "font_face_missing_block": "@font-face;\n" + LIVE_DUO_CSS,
            "font_face_nested_block": LIVE_DUO_CSS.replace("font-display: swap;", "font-display: swap; { a: b; }", 1),
            "font_face_missing_colon": LIVE_DUO_CSS.replace("font-display: swap;", "font-display swap;", 1),
            "font_face_dup_descriptor": LIVE_DUO_CSS.replace("font-display: swap;", "font-display: swap;\n  font-display: swap;", 1),
            "font_face_extra_descriptor": LIVE_DUO_CSS.replace("font-display: swap;", "font-display: swap;\n  unicode-range: U+0000-00FF;", 1),
            "font_face_missing_descriptor": LIVE_DUO_CSS.replace("  font-display: swap;\n", "", 1),
            "src_local_fallback": LIVE_DUO_CSS.replace(
                "src: url('./CaliberDisplay-Bold.woff2') format('woff2');",
                "src: local('Arial'), url('./CaliberDisplay-Bold.woff2') format('woff2');",
            ),
            "src_missing_format": LIVE_DUO_CSS.replace(
                "url('./CaliberDisplay-Bold.woff2') format('woff2')",
                "url('./CaliberDisplay-Bold.woff2')",
            ),
            "src_unquoted_format": LIVE_DUO_CSS.replace("format('woff2')", "format(woff2)", 1),
            "src_wrong_format": LIVE_DUO_CSS.replace("format('woff2')", "format('truetype')", 1),
            "src_important": LIVE_DUO_CSS.replace("format('woff2');", "format('woff2') !important;", 1),
            "src_remote_url": LIVE_DUO_CSS.replace("./CaliberDisplay-Bold.woff2", "https://evil.test/CaliberDisplay-Bold.woff2"),
            "src_path_traversal": LIVE_DUO_CSS.replace("./CaliberDisplay-Bold.woff2", "../CaliberDisplay-Bold.woff2"),
            "wrong_family": LIVE_DUO_CSS.replace("'Caliber Display'", "'Caliber Text'", 1),
            "wrong_weight_value": LIVE_DUO_CSS.replace("font-weight: 700;", "font-weight: 600;", 1),
            "wrong_weight_float": LIVE_DUO_CSS.replace("font-weight: 700;", "font-weight: 700.0;", 1),
            "wrong_weight_keyword": LIVE_DUO_CSS.replace("font-weight: 700;", "font-weight: bold;", 1),
            "wrong_style": LIVE_DUO_CSS.replace("font-style: normal;", "font-style: italic;", 1),
            "wrong_display": LIVE_DUO_CSS.replace("font-display: swap;", "font-display: block;", 1),
        }
        for label, css in payloads.items():
            with self.subTest(case=label):
                with self.assertRaises(vcd.CssSyntaxError):
                    vcd.verify_caliber_duo_css(css, EXPECTED_META)


class StylesCssTokenTests(unittest.TestCase):
    def test_live_styles_css_passes(self) -> None:
        styles = (REPO_ROOT / "src/main/resources/static/styles.css").read_text(encoding="utf-8")
        found = vcd.verify_styles_css_tokens(styles)
        self.assertIn("--caliber-font-display", found)
        self.assertIn("--caliber-font-text", found)

    def test_commented_out_var_ref_fails(self) -> None:
        css = (
            "/* font-family: var(--caliber-font-display); */\n"
            "body { font-family: var(--caliber-font-text); }\n"
        )
        with self.assertRaises(AssertionError):
            vcd.verify_styles_css_tokens(css)

    def test_string_literal_var_ref_fails(self) -> None:
        css = (
            ":root { --doc: 'var(--caliber-font-display)'; }\n"
            "body { font-family: var(--caliber-font-text); }\n"
        )
        with self.assertRaises(AssertionError):
            vcd.verify_styles_css_tokens(css)

    def test_prelude_only_var_ref_not_counted(self) -> None:
        payloads = {
            "qualified_rule_prelude_is": (
                ":is(var(--caliber-font-display)) { color: red; }\n"
                "body { font-family: var(--caliber-font-text); }\n"
            ),
            "qualified_rule_prelude_attr": (
                "div[data-x=var(--caliber-font-display)] { color: red; }\n"
                "body { font-family: var(--caliber-font-text); }\n"
            ),
            "at_supports_prelude": (
                "@supports (font-family: var(--caliber-font-display)) {\n"
                "  body { font-family: var(--caliber-font-text); }\n"
                "}\n"
            ),
        }
        for label, css in payloads.items():
            with self.subTest(case=label):
                with self.assertRaises(AssertionError):
                    vcd.verify_styles_css_tokens(css)

    def test_shadowing_caliber_font_vars_rejected(self) -> None:
        base = (
            "h1 { font-family: var(--caliber-font-display); }\n"
            "body { font-family: var(--caliber-font-text); }\n"
        )
        payloads = {
            "root_shadow_display": base + ":root { --caliber-font-display: 'Evil', sans-serif; }\n",
            "root_shadow_text": base + ":root { --caliber-font-text: 'Evil', sans-serif; }\n",
            "class_shadow_display": base + ".card { --caliber-font-display: 'Evil'; }\n",
            "media_shadow_text": base + "@media (prefers-color-scheme: dark) { :root { --caliber-font-text: 'Evil'; } }\n",
            "nested_shadow_display": base + "body { & .inner { --caliber-font-display: 'Evil'; } }\n",
            "at_property_redeclare": base + '@property --caliber-font-display { syntax: "*"; inherits: true; initial-value: "Evil"; }\n',
        }
        for label, css in payloads.items():
            with self.subTest(case=label):
                with self.assertRaises(vcd.CssSyntaxError):
                    vcd.verify_styles_css_tokens(css)


class StylesCssDarkModeAndContractTests(unittest.TestCase):
    """AST-based tests for styles.css dark-mode palette & frozen course CSS contract."""

    def test_live_styles_css_dark_mode_and_contract_pass(self) -> None:
        styles = (REPO_ROOT / "src/main/resources/static/styles.css").read_text(encoding="utf-8")
        self.assertEqual(vcd.verify_styles_css_dark_mode(styles), [])
        self.assertEqual(vcd.verify_styles_css_contrast_parity(styles), [])
        vcd.verify_styles_css_contract(styles)

    def test_contrast_parity_and_dark_theme_attr_negative_cases(self) -> None:
        live_styles = (REPO_ROOT / "src/main/resources/static/styles.css").read_text(encoding="utf-8")

        # Raw #005596 text inside dark-mode block rejected
        raw_sapphire_dark = (
            ":root { --accent-hover: #00335C; }\n"
            '@media (prefers-color-scheme: dark) { :root { --accent-hover: #005596; --text-primary: #005596; } }\n'
            ".btn:hover { background: var(--accent-hover); }\n"
        )
        self.assertTrue(
            any("#005596" in v for v in vcd.verify_styles_css_dark_mode(raw_sapphire_dark))
        )

        # Forbidden #00335C inside [data-theme="dark"] block rejected
        attr_dark_navy = (
            ":root { --accent-hover: #00335C; }\n"
            "@media (prefers-color-scheme: dark) { :root { --accent-hover: #005596; } }\n"
            ':root[data-theme="dark"] { --text-heading: #00335C; }\n'
            ".btn:hover { background: var(--accent-hover); }\n"
        )
        self.assertTrue(
            any("#00335C" in v for v in vcd.verify_styles_css_dark_mode(attr_dark_navy))
        )

        # Raw #005596 text on dark [data-theme="dark"] rejected by contrast parity gate
        bad_text_dark = live_styles.replace(
            ':root[data-theme="dark"] {\n  color-scheme: dark;\n  --bg-page: #0F172A;\n  --surface: #162033;\n  --surface-alt: #1E293B;\n  --slate-200: #334155;\n  --text-primary: #FFFFFF;',
            ':root[data-theme="dark"] {\n  color-scheme: dark;\n  --bg-page: #0F172A;\n  --surface: #162033;\n  --surface-alt: #1E293B;\n  --slate-200: #334155;\n  --text-primary: #005596;',
            1,
        )
        self.assertTrue(vcd.verify_styles_css_contrast_parity(bad_text_dark))

        # Low-contrast light control border (#CBD5E1 -> 1.48:1 < 3.0:1) rejected
        low_border_light = live_styles.replace("--control-border: #64748B;", "--control-border: #CBD5E1;")
        self.assertTrue(
            any("light contrast --control-border" in v and "< 3.0:1" in v for v in vcd.verify_styles_css_contrast_parity(low_border_light))
        )

        # Missing :root[data-theme="dark"] block rejected
        missing_dark_attr = live_styles.replace(':root[data-theme="dark"]', ':root[data-other="dark"]')
        self.assertTrue(
            any('data-theme="dark"' in v for v in vcd.verify_styles_css_contrast_parity(missing_dark_attr))
        )

        # R1 regression: deleting --text-primary from :root[data-theme="light"] leaks dark #FFFFFF on #FFFFFF under OS dark
        missing_light_override = live_styles.replace(
            ':root[data-theme="light"] {\n  color-scheme: light;\n  --slate-200: #E2E8F0;\n  --bg-page: #F8FAFC;\n  --surface: #FFFFFF;\n  --surface-alt: #F1F5F9;\n  --text-primary: #0F172A;',
            ':root[data-theme="light"] {\n  color-scheme: light;\n  --slate-200: #E2E8F0;\n  --bg-page: #F8FAFC;\n  --surface: #FFFFFF;\n  --surface-alt: #F1F5F9;',
            1,
        )
        self.assertTrue(
            any("light-under-dark-media" in v and "--text-primary" in v for v in vcd.verify_styles_css_contrast_parity(missing_light_override))
        )

        # R1 regression: var(--brand-sapphire), rgb(), #RRGGBBAA, or unparseable override in dark fails closed
        for bad_val in ("var(--brand-sapphire)", "rgb(10, 20, 40)", "#005596ff", "color-mix(in srgb, #005596, black)"):
            with self.subTest(bad_dark_text_override=bad_val):
                mutated = live_styles.replace(
                    ':root[data-theme="dark"] {\n  color-scheme: dark;\n  --bg-page: #0F172A;\n  --surface: #162033;\n  --surface-alt: #1E293B;\n  --slate-200: #334155;\n  --text-primary: #FFFFFF;',
                    f':root[data-theme="dark"] {{\n  color-scheme: dark;\n  --bg-page: #0F172A;\n  --surface: #162033;\n  --surface-alt: #1E293B;\n  --slate-200: #334155;\n  --text-primary: #FFFFFF;\n  --text-primary: {bad_val};',
                    1,
                )
                self.assertTrue(vcd.verify_styles_css_contrast_parity(mutated))

        # R1 regression: [data-theme="dark" i] flagged, :not([data-theme="dark"]) NOT falsely flagged
        case_flag_dark = (
            ":root { --accent-hover: #00335C; }\n"
            "@media (prefers-color-scheme: dark) { :root { --accent-hover: #005596; } }\n"
            ':root[data-theme="dark" i] { color: #00335C; }\n'
            ".btn:hover { background: var(--accent-hover); }\n"
        )
        self.assertTrue(any("#00335C" in v for v in vcd.verify_styles_css_dark_mode(case_flag_dark)))

        not_dark_rule = (
            ":root { --accent-hover: #00335C; }\n"
            "@media (prefers-color-scheme: dark) { :root { --accent-hover: #005596; } }\n"
            ':root:not([data-theme="dark"]) .heading { color: #00335C; }\n'
            ".btn:hover { background: var(--accent-hover); }\n"
        )
        self.assertEqual(vcd.verify_styles_css_dark_mode(not_dark_rule), [])

    def test_string_with_comment_open_does_not_desync_dark_mode_or_contract(self) -> None:
        valid_with_slash_star_string = (
            ':root { --note: "/* not a comment"; --accent-hover: #00335C; }\n'
            '@media (prefers-color-scheme: dark) { :root { --accent-hover: #005596; --doc: "#00335C"; /* #00335C */ } }\n'
            '.btn:hover { background: var(--accent-hover); }\n'
            './*c*/product-card { min-height: 380px; }\n'
            '.product-card .product-desc { min-height: 40px; }\n'
            '.cart-item, .order-row, .order-row-id, .order-row-status, .order-row-total { display: flex; }\n'
        )
        self.assertEqual(vcd.verify_styles_css_dark_mode(valid_with_slash_star_string), [])
        vcd.verify_styles_css_contract(valid_with_slash_star_string)

        # String containing '/*' must NOT hide forbidden #00335C or bad min-height override
        evil_dark = (
            ':root { --note: "/*"; }\n'
            '@media (prefers-color-scheme: dark) { :root { --accent-hover: #00335C; } }\n'
            '.btn:hover { background: var(--accent-hover); }\n'
        )
        violations = vcd.verify_styles_css_dark_mode(evil_dark)
        self.assertTrue(any("#00335C" in v for v in violations))
        self.assertTrue(any("--accent-hover" in v for v in violations))

        evil_card = (
            ':root { --note: "/*"; }\n'
            '@media (prefers-color-scheme: dark) { :root { --bg: #0F172A; } }\n'
            '.product-card { min-height: 380px; }\n'
            '.product-card { min-height: 200px; }\n'
            '.cart-item, .order-row, .order-row-id, .order-row-status, .order-row-total { display: flex; }\n'
        )
        with self.assertRaisesRegex(AssertionError, "min-height override"):
            vcd.verify_styles_css_contract(evil_card)

    def test_dark_mode_negative_cases(self) -> None:
        cases = {
            "missing_override": (
                ":root { --accent-hover: #00335C; }\n"
                "@media (prefers-color-scheme: dark) { :root { --bg: #0F172A; } }\n"
                ".btn:hover { background: var(--accent-hover); }\n"
            ),
            "override_in_non_root": (
                ":root { --accent-hover: #00335C; }\n"
                "@media (prefers-color-scheme: dark) { .unused { --accent-hover: #005596; } }\n"
                ".btn:hover { background: var(--accent-hover); }\n"
            ),
            "kelvin_sign_dark_not_ascii": (
                ":root { --accent-hover: #00335C; }\n"
                "@media (prefers-color-scheme: dar\u212a) { :root { --accent-hover: #005596; } }\n"
                ".btn:hover { background: var(--accent-hover); }\n"
            ),
            "hex8_00335cff_in_dark": (
                "@media (prefers-color-scheme: dark) { .x { color: #00335cff; } }\n"
            ),
            "nested_dark_00335c": (
                ".x { @media (prefers-color-scheme: dark) { color: #00335C; } }\n"
            ),
            "rgb_00335c_in_dark_accent": (
                ":root { --accent-hover: #00335C; }\n"
                "@media (prefers-color-scheme: dark) { :root { --accent-hover: rgb(0, 51, 92); } }\n"
                ".btn:hover { background: var(--accent-hover); }\n"
            ),
            "rgba_00335c_in_dark": (
                "@media (prefers-color-scheme: dark) { .x { color: rgba(0, 51, 92, 0.9); } }\n"
            ),
            "rgb_percent_00335c_in_dark": (
                "@media (prefers-color-scheme: dark) { .x { color: rgb(0% 20% 36.08% / 1); } }\n"
            ),
            "conditional_supports_dark_override": (
                ":root { --accent-hover: #00335C; }\n"
                "@media (prefers-color-scheme: dark) { @supports (display: nope) { :root { --accent-hover: #005596; } } }\n"
                ".btn:hover { background: var(--accent-hover); }\n"
            ),
            "layered_dark_override": (
                ":root { --accent-hover: #00335C; }\n"
                "@media (prefers-color-scheme: dark) { @layer low { :root { --accent-hover: #005596; } } }\n"
                ".btn:hover { background: var(--accent-hover); }\n"
            ),
            "keyframes_dark_override": (
                ":root { --accent-hover: #00335C; }\n"
                "@media (prefers-color-scheme: dark) { @keyframes unused { :root { --accent-hover: #005596; } } }\n"
                ".btn:hover { background: var(--accent-hover); }\n"
            ),
            "nested_media_not_all_in_dark_root": (
                ":root { --accent-hover: #00335C; }\n"
                "@media (prefers-color-scheme: dark) { :root { @media not all { --accent-hover: #005596; } } }\n"
                ".btn:hover { background: var(--accent-hover); }\n"
            ),
            "outer_media_not_all_wrapping_dark": (
                ":root { --accent-hover: #00335C; }\n"
                "@media not all { @media (prefers-color-scheme: dark) { :root { --accent-hover: #005596; } } }\n"
                ".btn:hover { background: var(--accent-hover); }\n"
            ),
        }
        for label, css in cases.items():
            with self.subTest(case=label):
                self.assertTrue(vcd.verify_styles_css_dark_mode(css), f"Expected violation for {label}")

    def test_contract_negative_cases(self) -> None:
        base = (
            "@media (prefers-color-scheme: dark) { :root { --bg: #0F172A; } }\n"
            ".product-card { min-height: 380px; }\n"
            ".cart-item, .order-row, .order-row-id, .order-row-status, .order-row-total { display: flex; }\n"
        )
        cases = {
            "missing_min_height": base.replace("min-height: 380px;", "padding: 8px;"),
            "min_height_only_in_media": (
                "@media (prefers-color-scheme: dark) { .product-card { min-height: 380px; } }\n"
                ".cart-item, .order-row, .order-row-id, .order-row-status, .order-row-total { display: flex; }\n"
            ),
            "media_override_min_height": base + "@media (max-width: 640px) { .product-card { min-height: 240px; } }\n",
            "nested_media_override_min_height": base.replace(
                ".product-card { min-height: 380px; }",
                ".product-card { min-height: 380px; @media (max-width: 640px) { min-height: 240px; } }",
            ),
            "nested_amp_hover_override": base.replace(
                ".product-card { min-height: 380px; }",
                ".product-card { min-height: 380px; &:hover { min-height: 240px; } }",
            ),
            "is_wrapper_override_min_height": base + ":is(.product-card) { min-height: 200px; }\n",
            "where_wrapper_override_min_height": base + ":where(.product-card) { min-height: 200px !important; }\n",
            "nested_is_amp_override": base.replace(
                ".product-card { min-height: 380px; }",
                ".product-card { min-height: 380px; :is(&) { min-height: 200px; } }",
            ),
            "nested_where_amp_override": base.replace(
                ".product-card { min-height: 380px; }",
                ".product-card { min-height: 380px; :where(&) { min-height: 200px !important; } }",
            ),
            "min_block_size_override": base.replace(
                ".product-card { min-height: 380px; }",
                ".product-card { min-height: 380px; min-block-size: 200px; }",
            ),
            "missing_dark_media": base.replace("@media (prefers-color-scheme: dark)", "@media (max-width: 520px)"),
            "empty_dark_media": base.replace(
                "@media (prefers-color-scheme: dark) { :root { --bg: #0F172A; } }",
                "@media (prefers-color-scheme: dark) {}",
            ),
            "unreachable_nested_dark_media": base.replace(
                "@media (prefers-color-scheme: dark) { :root { --bg: #0F172A; } }",
                "@media not all { @media (prefers-color-scheme: dark) { :root { --bg: #0F172A; } } }",
            ),
            "style_nested_dark_media_only": base.replace(
                "@media (prefers-color-scheme: dark) { :root { --bg: #0F172A; } }",
                ".unused { @media (prefers-color-scheme: dark) { color: red; } }",
            ),
            "kelvin_dark_media_rejected": base.replace("prefers-color-scheme: dark", "prefers-color-scheme: dar\u212a"),
            "keyframes_fake_selectors": (
                "@media (prefers-color-scheme: dark) { :root { --bg: #0F172A; } }\n"
                ".product-card { min-height: 380px; }\n"
                "@keyframes fake { .cart-item, .order-row, .order-row-id, .order-row-status, .order-row-total { display: flex; } }\n"
            ),
            "missing_cart_item_prefix_only": base.replace(".cart-item,", ".cart-item-info,"),
            "missing_order_row_total": base.replace(", .order-row-total", ""),
        }
        for label, css in cases.items():
            with self.subTest(case=label):
                with self.assertRaises(AssertionError):
                    vcd.verify_styles_css_contract(css)


class FullRepoVerificationTests(unittest.TestCase):
    """End-to-end fixture tests for manifest, symlinks, lockups, and font binaries."""

    def test_live_repo_passes(self) -> None:
        msg = vcd.verify_repo(REPO_ROOT)
        self.assertIn("4 valid WOFF2 font(s)", msg)
        self.assertIn("4 TTF master(s)", msg)

    def test_copied_fixture_repo_passes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = _copy_fixture_repo(Path(tmp))
            msg = vcd.verify_repo(root)
            self.assertIn("4 valid WOFF2 font(s)", msg)

    def test_upfront_negative_and_zero_bytes_rejected_before_css_check(self) -> None:
        for target_kind in ("woff2", "ttf"):
            for bad_bytes in (-1, -3504, 0, True, "3504", 3504.0):
                with self.subTest(kind=target_kind, bytes=bad_bytes):
                    with tempfile.TemporaryDirectory() as tmp:
                        root = _copy_fixture_repo(Path(tmp))
                        # Corrupt caliber-duo.css too so we prove bytes check fires UPFRONT
                        (root / "src/main/resources/static/fonts/caliber-duo.css").write_text("/* broken", encoding="utf-8")
                        mp = root / "assets/brand/caliber-duo-font-manifest.json"
                        data = json.loads(mp.read_text(encoding="utf-8"))
                        data["fonts"][0][target_kind]["bytes"] = bad_bytes
                        mp.write_text(json.dumps(data), encoding="utf-8")
                        with self.assertRaisesRegex(AssertionError, "manifest byte count"):
                            vcd.verify_repo(root)

    def test_invalid_sha256_rejected_upfront(self) -> None:
        for bad_sha in ("not-hex", "a" * 63, "A" * 64, "a" * 64 + "\n", 12345):
            with self.subTest(sha=bad_sha):
                with tempfile.TemporaryDirectory() as tmp:
                    root = _copy_fixture_repo(Path(tmp))
                    mp = root / "assets/brand/caliber-duo-font-manifest.json"
                    data = json.loads(mp.read_text(encoding="utf-8"))
                    data["fonts"][0]["woff2"]["sha256"] = bad_sha
                    mp.write_text(json.dumps(data), encoding="utf-8")
                    with self.assertRaisesRegex(AssertionError, "manifest sha256"):
                        vcd.verify_repo(root)

    def test_manifest_json_hardening_dup_keys_constants_pairing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = _copy_fixture_repo(Path(tmp))
            mp = root / "assets/brand/caliber-duo-font-manifest.json"
            raw = mp.read_text(encoding="utf-8")
            mp.write_text('{"schema": "a", "schema": "b"}', encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "Duplicate JSON key"):
                vcd.verify_repo(root)

            mp.write_text(raw.replace("3504", "NaN", 1), encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "Disallowed JSON constant"):
                vcd.verify_repo(root)

            data = json.loads(raw)
            data["fonts"][0]["woff2"]["file"], data["fonts"][1]["woff2"]["file"] = (
                data["fonts"][1]["woff2"]["file"],
                data["fonts"][0]["woff2"]["file"],
            )
            mp.write_text(json.dumps(data), encoding="utf-8")
            with self.assertRaisesRegex(AssertionError, "stem mismatch"):
                vcd.verify_repo(root)

    def test_truncated_woff2_and_bad_ttf_magic(self) -> None:
        for bad_hdr in (
            b"wOF2\x00",
            struct.pack(">4s4sI", b"wOF2", b"\x00\x01\x00\x00", 47) + b"\x00" * 35,
        ):
            with self.subTest(header_len=len(bad_hdr)):
                with tempfile.TemporaryDirectory() as tmp:
                    root = _copy_fixture_repo(Path(tmp))
                    wp = root / "src/main/resources/static/fonts/CaliberDisplay-Bold.woff2"
                    wp.write_bytes(bad_hdr)
                    with self.assertRaisesRegex(AssertionError, "truncated WOFF2 header"):
                        vcd.verify_repo(root)

        with tempfile.TemporaryDirectory() as tmp:
            root = _copy_fixture_repo(Path(tmp))
            wp = root / "src/main/resources/static/fonts/CaliberDisplay-Bold.woff2"
            wp.write_bytes(struct.pack(">4s4sI", b"wOF2", b"\x00\x01\x00\x00", 9999) + b"\x00" * 36)
            with self.assertRaisesRegex(AssertionError, "truncated WOFF2 len"):
                vcd.verify_repo(root)

        with tempfile.TemporaryDirectory() as tmp:
            root = _copy_fixture_repo(Path(tmp))
            tp = root / "assets/brand/fonts/CaliberDisplay-Bold.ttf"
            tp.write_bytes(b"BAD!" + b"\x00" * 32)
            with self.assertRaisesRegex(AssertionError, "invalid TTF sfnt magic"):
                vcd.verify_repo(root)

    def test_symlink_rejection(self) -> None:
        symlink_targets = (
            ("styles_css", "src/main/resources/static/styles.css"),
            ("manifest_json", "assets/brand/caliber-duo-font-manifest.json"),
            ("static_fonts_dir", "src/main/resources/static/fonts"),
            ("brand_fonts_dir", "assets/brand/fonts"),
            ("brand_ancestor_dir", "assets/brand"),
            ("lockup_svg", "assets/brand/automatest-lockup-light.svg"),
            ("woff2_font_file", "src/main/resources/static/fonts/CaliberDisplay-Bold.woff2"),
        )
        for label, rel_target in symlink_targets:
            with self.subTest(case=label):
                with tempfile.TemporaryDirectory() as tmp:
                    root = _copy_fixture_repo(Path(tmp))
                    target = root / rel_target
                    real_copy = root / f"real_{label}"
                    shutil.move(str(target), str(real_copy))
                    os.symlink(real_copy, target)
                    with self.assertRaisesRegex(AssertionError, "Unexpected symlink"):
                        vcd.verify_repo(root)

    def test_extra_font_file_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = _copy_fixture_repo(Path(tmp))
            (root / "src/main/resources/static/fonts/extra.woff2").write_bytes(b"x")
            with self.assertRaisesRegex(AssertionError, "Unexpected entries"):
                vcd.verify_repo(root)


if __name__ == "__main__":
    unittest.main()
