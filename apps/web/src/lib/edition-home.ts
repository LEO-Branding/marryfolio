import type { Metadata } from "next";
import type { ComponentType } from "react";

export type EditionHome = { Page: ComponentType; metadata: () => Promise<Metadata> };

/** What a visitor without a session sees at "/". The community edition has no such page: null leads to sign-in. */
export const editionHome: () => EditionHome | null = () => null;
