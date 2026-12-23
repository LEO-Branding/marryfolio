import { MAIN_RECEPTION_KINDS } from "@app/module-wedding";
import { todayIn } from "@app/shared/dates";

type DeskEvent = { kind: string; startsAt: Date };

/** The event the reception desk opens on: the banquet, preferring today's events, else the last event. */
export function deskEvent<E extends DeskEvent>(events: readonly E[], timeZone: string, now: Date): E | undefined {
  const today = todayIn(timeZone, now);
  const todays = events.filter((e) => todayIn(timeZone, e.startsAt) === today);
  if (todays.length > 0) return todays.find((e) => MAIN_RECEPTION_KINDS.has(e.kind)) ?? todays[0];
  return events.findLast((e) => MAIN_RECEPTION_KINDS.has(e.kind)) ?? events.at(-1);
}
