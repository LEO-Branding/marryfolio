import { defineModule } from "@app/core";
import { budgetExport } from "./export.js";
import { BUDGET_READ, BUDGET_WRITE } from "./permissions.js";

// Budget tracker. Tables: budget_categories, budget_items; amounts in weddings.currency.
export const budgetModule = defineModule({
  id: "budget",
  actions: [BUDGET_READ, BUDGET_WRITE],
  nav: [{ href: "/budget", label: { vi: "Ngân sách", ja: "予算" }, action: BUDGET_READ, order: 50 }],
  exports: [budgetExport],
});
