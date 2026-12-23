"use client";

import { Noto_Sans_JP, Zen_Old_Mincho } from "next/font/google";

// Their ~370 unicode-range @font-face rules would block first paint of every page if
// imported by the root layout, so this client module is loaded with next/dynamic and
// only rendered for ja. preload is off: kana and kanji slices load on demand.
const notoJp = Noto_Sans_JP({
  weight: ["400", "500"],
  subsets: ["latin"],
  preload: false,
  display: "swap",
});

const zenMincho = Zen_Old_Mincho({
  weight: ["500"],
  subsets: ["latin"],
  preload: false,
  display: "swap",
});

// A <style> element React owns: the :lang(ja) rules in globals.css read these variables at the
// root, and unlike a class added to <html> by hand it survives a layout re-render (theme toggle).
const rootVars = `:root{--font-noto-jp:${notoJp.style.fontFamily};--font-zen-mincho:${zenMincho.style.fontFamily}}`;

export default function JapaneseFonts() {
  return <style>{rootVars}</style>;
}
