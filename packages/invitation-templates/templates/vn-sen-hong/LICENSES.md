# Licences: vn-sen-hong

| Item | Files | Licence |
| --- | --- | --- |
| Template code, layout, CSS, JS (envelope sequence) | `template.html`, `style.css`, `invite.js`, `print.html`, `print.css` | Original work, owned by the product owner; licensed under the GNU AGPL-3.0 with the rest of this repository (root `LICENSE`) |
| Envelope, lotus seal and ornaments, sample art | inline SVG in `template.html`, `assets/*.svg`, `assets/sample/qr-mau.svg`, `assets/share.jpg` | Original work (hand-written SVG/CSS; share image rendered from this template with one of the AI-generated sample photos below) |
| Sample photos | `assets/sample/*.jpg` | AI-generated for this product (OpenAI image model via Codex, 2026-12-01); fictional people, demo content only; replace them with the couple's own photos |
| Ephesis | `assets/fonts/ephesis-*.woff2` | SIL Open Font License 1.1, `assets/fonts/OFL-ephesis.txt` |
| Petrona | `assets/fonts/petrona-*.woff2` | SIL Open Font License 1.1, `assets/fonts/OFL-petrona.txt` |

Fonts are Google Fonts woff2 subsets (latin, latin-ext, vietnamese) fetched with `tools/fetch-fonts.ts`; OFL allows
bundling and selling them with software, not on their own, and the licence files must stay next to them.
`assets/sample/qr-mau.svg` is a deliberately unscannable placeholder. No third-party runtime library is used.
