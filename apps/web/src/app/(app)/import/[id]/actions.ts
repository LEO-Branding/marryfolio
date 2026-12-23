"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { importById } from "@app/app-config";
import { NotFoundError } from "@app/core";
import { commitImport } from "@app/core/import";
import { appLocale } from "@/lib/app-locale";
import { translatorFor } from "@/lib/i18n";
import { runAction, type ActionState } from "@/lib/action";
import { importDeps } from "@/lib/import-deps";

const commitSchema = z.object({ importId: z.string().min(1), fileId: z.uuid() });

// commitImport asserts the import's own action and that the file is the caller's own upload.
export async function commitImportAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  return runAction(commitSchema, formData, async ({ importId, fileId }, ctx) => {
    if (!importById(importId)) throw new NotFoundError("import");
    const { created, updated } = await commitImport(ctx, importDeps, importId, fileId);
    revalidatePath("/", "layout");
    return translatorFor(await appLocale(), "settings")("import.done", {
      created: String(created),
      updated: String(updated),
    });
  });
}
