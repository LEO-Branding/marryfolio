import { defineModule } from "@app/core";
import { scheduleExport } from "./export.js";
import { SCHEDULE_READ, SCHEDULE_WRITE } from "./permissions.js";

// Ceremony run-of-show. Tables: schedule_items.
export const scheduleModule = defineModule({
  id: "schedule",
  actions: [SCHEDULE_READ, SCHEDULE_WRITE],
  nav: [{ href: "/schedule", label: { vi: "Lịch trình", ja: "当日のスケジュール" }, action: SCHEDULE_READ, order: 40 }],
  exports: [scheduleExport],
});
