import { describe, expect, it } from "vitest";
import * as db from "./index.js";

describe("operator re-exports", () => {
  it.each(["eq", "desc", "count", "and", "or", "sql", "inArray", "isNull", "lt", "lte", "gte", "asc", "ilike", "gt", "ne", "isNotNull"])(
    "%s is exported as a function",
    (name) => {
      expect(typeof (db as Record<string, unknown>)[name]).toBe("function");
    },
  );
});
