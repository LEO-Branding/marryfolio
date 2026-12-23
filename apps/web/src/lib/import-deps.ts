import "server-only";
import { importById } from "@app/app-config";
import type { ImportDeps } from "@app/core/import";
import { fileDeps } from "@/lib/api-context";

export const importDeps: ImportDeps = { ...fileDeps, importById };
