import type { Cell, CORE_ACTIONS } from "@app/core";
import type { WEDDING_ACTIONS } from "@app/module-wedding";

export const ROLES = ["admin", "member", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = { admin: "Quản trị", member: "Thành viên", viewer: "Người xem" };

// Add each plugged module's actions here; a missing cell is a compile error.
export type Action = (typeof CORE_ACTIONS)[number] | (typeof WEDDING_ACTIONS)[number];

export const MATRIX: Record<Role, Record<Action, Cell>> = {
  admin: {
    "settings.manage": true,
    "staff.manage": true,
    "audit.read": true,
    "mailTemplates.manage": true,
    "wedding.read": true,
    "wedding.write": true,
    "wedding.publish": true,
    "guests.read": true,
    "guests.write": true,
    "guests.print": true,
    "rsvp.read": true,
    "schedule.read": true,
    "schedule.write": true,
    "budget.read": true,
    "budget.write": true,
    "gifts.read": true,
    "gifts.write": true,
  },
  member: {
    "settings.manage": false,
    "staff.manage": false,
    "audit.read": false,
    "mailTemplates.manage": false,
    "wedding.read": true,
    "wedding.write": true,
    "wedding.publish": false,
    "guests.read": true,
    "guests.write": true,
    "guests.print": false,
    "rsvp.read": true,
    "schedule.read": true,
    "schedule.write": true,
    "budget.read": true,
    "budget.write": true,
    "gifts.read": true,
    "gifts.write": true,
  },
  viewer: {
    "settings.manage": false,
    "staff.manage": false,
    "audit.read": false,
    "mailTemplates.manage": false,
    "wedding.read": true,
    "wedding.write": false,
    "wedding.publish": false,
    "guests.read": true,
    "guests.write": false,
    "guests.print": false,
    "rsvp.read": true,
    "schedule.read": true,
    "schedule.write": false,
    "budget.read": false,
    "budget.write": false,
    "gifts.read": false,
    "gifts.write": false,
  },
};
