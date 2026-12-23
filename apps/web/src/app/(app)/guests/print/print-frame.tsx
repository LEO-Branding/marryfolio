"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";

/** The print document in a same-origin frame, printed from the frame so the app shell stays off the paper. */
export function PrintFrame({ src, title, printLabel }: { src: string; title: string; printLabel: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button type="button" variant="outline" onClick={() => frame.current?.contentWindow?.print()}>
          {printLabel}
        </Button>
      </div>
      {/* bg-white: the frame previews paper, which stays white in dark mode. */}
      <iframe
        ref={frame}
        src={src}
        title={title}
        className="h-screen w-full rounded-lg border border-border bg-white"
      />
    </div>
  );
}
