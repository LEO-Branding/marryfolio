# Licences: jp-yui

| Item | Files | Licence |
| --- | --- | --- |
| Template code, layout, CSS, JS | `template.html`, `style.css`, `invite.js`, `print.html`, `print.css` | Original work, owned by the product owner; licensed under the GNU AGPL-3.0 with the rest of this repository (root `LICENSE`) |
| Mizuhiki knot, ornaments, sample art | inline SVG in `template.html`, `assets/*.svg`, `assets/share.jpg` | Original work (hand-written SVG; share image rendered from this template with one of the AI-generated sample photos below) |
| Sample photos | `assets/sample/*.jpg` | AI-generated for this product (OpenAI image model via Codex, 2026-12-01); fictional people, demo content only; replace them with the couple's own photos |
| Shippori Mincho B1 | `assets/fonts/shippori-mincho-b1-*.woff2` | SIL Open Font License 1.1, `assets/fonts/OFL-shipporiminchob1.txt` |

The font is the full Google Fonts build split into unicode-range slices (about 11 MB on disk); browsers download only
the slices a page uses, and rare kanji in names still render. Form controls use the system Japanese sans-serif.
OFL allows bundling and selling the font with software; it may not be sold on its own, and the licence file must stay
next to it. No third-party runtime library is used.
