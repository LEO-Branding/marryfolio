"use client";

import dynamic from "next/dynamic";

// ssr:false keeps the Japanese font CSS out of the server-rendered stylesheet list, so
// vi pages never wait on it. next/dynamic only accepts ssr:false inside a client module.
const JapaneseFonts = dynamic(() => import("./japanese-fonts"), { ssr: false });

export default function JapaneseFontsLoader() {
  return <JapaneseFonts />;
}
