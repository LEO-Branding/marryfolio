"use client";
import { useTranslations } from "next-intl";
import { RefusalLink, Result } from "@/components/action-result";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useActionForm } from "@/lib/use-action-form";
import { resolveReviewAction } from "../actions";

export type ReviewGuestOption = { id: string; label: string };

export function ReviewControls({
  id,
  suggestion,
  guests,
}: {
  id: string;
  /** Already linked by code (`confirm` keeps the link) or proposed from the payer's name (`assign`); "unknown" rejects either. */
  suggestion: { guestId: string; label: string; by: "code" | "name" } | null;
  guests: ReviewGuestOption[];
}) {
  const t = useTranslations("gifts.queue");
  const [suggestState, suggestProps, suggestPending] = useActionForm(resolveReviewAction);
  const [state, formProps, pending] = useActionForm(resolveReviewAction);
  return (
    <div className="flex flex-col gap-3">
      {suggestion && (
        <form {...suggestProps} className="flex flex-col gap-1">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="kind" value={suggestion.by === "code" ? "confirm" : "assign"} />
          <input type="hidden" name="guestId" value={suggestion.guestId} />
          <p className="text-xs text-muted-foreground">
            {suggestion.by === "code" ? t("suggestionByCode") : t("suggestionByName")}
          </p>
          <div>
            <Button variant="outline" disabled={suggestPending} className="h-11 md:h-8">
              {t("suggestion", { guest: suggestion.label })}
            </Button>
          </div>
          <Result state={suggestState} />
          <RefusalLink state={suggestState} />
        </form>
      )}
      <form {...formProps} className="flex flex-col gap-2">
        <input type="hidden" name="id" value={id} />
        <fieldset disabled={pending} className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs">
            {t("pick")}
            <NativeSelect name="guestId" defaultValue="" className="h-11 md:h-8">
              <option value="">–</option>
              {guests.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </NativeSelect>
          </label>
          <Button name="kind" value="assign" className="h-11 md:h-8">
            {t("assign")}
          </Button>
          <Button name="kind" value="unknown" variant="outline" className="h-11 md:h-8">
            {t("unknownPayer")}
          </Button>
          <Button name="kind" value="ignore" variant="ghost" className="h-11 md:h-8">
            {t("ignore")}
          </Button>
        </fieldset>
        <Result state={state} />
        <RefusalLink state={state} />
      </form>
    </div>
  );
}
