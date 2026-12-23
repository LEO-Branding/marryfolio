# Licences: vn-lich-son

| Item | Files | Licence |
| --- | --- | --- |
| Template code, layout, CSS, JS | `template.html`, `style.css`, `invite.js`, `print.html`, `print.css` | Original work, owned by the product owner; licensed under the GNU AGPL-3.0 with the rest of this repository (root `LICENSE`) |
| Ornaments and sample art | `assets/*.svg`, `assets/sample/qr-mau.svg`, `assets/share.jpg` | Original work (hand-written SVG; share image rendered from this template with one of the AI-generated sample photos below) |
| Sample photos | `assets/sample/*.jpg` | AI-generated for this product (OpenAI image model via Codex, 2026-12-01); fictional people, demo content only; replace them with the couple's own photos |
| Cormorant Garamond | `assets/fonts/cormorant-garamond-*.woff2` | SIL Open Font License 1.1, `assets/fonts/OFL-cormorantgaramond.txt` |
| Alegreya Sans | `assets/fonts/alegreya-sans-*.woff2` | SIL Open Font License 1.1, `assets/fonts/OFL-alegreyasans.txt` |
| Noto Serif SC (one glyph, 囍) | `assets/fonts/noto-serif-sc-700-glyphs.woff2` | SIL Open Font License 1.1, `assets/fonts/OFL-notoserifsc.txt` |

Fonts were downloaded from Google Fonts as woff2 subsets (latin, latin-ext, vietnamese) with `tools/fetch-fonts.ts`. OFL allows bundling and selling them with software; the font files may not be sold on their own, and the licence files must stay next to them.

`assets/sample/qr-mau.svg` is a deliberately unscannable placeholder marked "MẪU". No third-party runtime library is used: animations are the Web Animations API and CSS.
