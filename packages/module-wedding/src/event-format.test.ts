import { describe, expect, it } from "vitest";
import { formatDateLabel, formatEventDisplay, localParts } from "./event-format.js";

const at = (iso: string) => new Date(iso);

describe("localParts", () => {
  it("reads the wall clock in the time zone, not UTC", () => {
    // 23:30 UTC on 16 Feb is 06:30 on 17 Feb in Ho Chi Minh City and 08:30 in Tokyo.
    expect(localParts(at("2026-02-16T23:30:00Z"), "Asia/Ho_Chi_Minh")).toEqual({
      year: 2026,
      month: 2,
      day: 17,
      hour: 6,
      minute: 30,
      weekday: 2,
    });
    expect(localParts(at("2026-02-16T23:30:00Z"), "Asia/Tokyo")).toMatchObject({ day: 17, hour: 8 });
  });
});

describe("formatEventDisplay", () => {
  it("vi: Vietnamese month and weekday, dd/mm/yyyy, 24 h time, no doors time", () => {
    const d = formatEventDisplay(
      { kind: "vn_vu_quy", startsAt: at("2026-12-19T01:30:00Z"), doorsAt: null },
      "vi",
      "Asia/Ho_Chi_Minh",
    );
    expect(d).toEqual({
      day: "19",
      month: "Tháng 12",
      year: "2026",
      dd: "19",
      mm: "12",
      weekday: "Thứ Bảy",
      date: "19/12/2026",
      time: "08:30",
      doorsTime: "",
      startLabel: "Vào lúc",
    });
  });

  it("vi: a doors time turns the start label into Khai tiệc; Sunday is Chủ Nhật", () => {
    const d = formatEventDisplay(
      { kind: "vn_tiec_cuoi", startsAt: at("2026-12-20T11:30:00Z"), doorsAt: at("2026-12-20T10:30:00Z") },
      "vi",
      "Asia/Ho_Chi_Minh",
    );
    expect(d).toMatchObject({ weekday: "Chủ Nhật", time: "18:30", doorsTime: "17:30", startLabel: "Khai tiệc" });
  });

  it("vi: single-digit day and month are not padded except in the date", () => {
    const d = formatEventDisplay({ kind: "other", startsAt: at("2027-05-01T03:00:00Z"), doorsAt: null }, "vi", "Asia/Ho_Chi_Minh");
    expect(d).toMatchObject({ day: "1", month: "Tháng 5", date: "01/05/2027", time: "10:00", startLabel: "Vào lúc" });
  });

  it("dd and mm are zero-padded two digits of the local date", () => {
    const d = formatEventDisplay({ kind: "other", startsAt: at("2027-04-09T03:00:00Z"), doorsAt: null }, "vi", "Asia/Ho_Chi_Minh");
    expect(d).toMatchObject({ day: "9", dd: "09", mm: "04" });
  });

  it("dd and mm follow the event time zone when the UTC date differs", () => {
    // 20:00 UTC on 27 Dec is 03:00 on 28 Dec in Ho Chi Minh City; 31 Jan 23:30 UTC is 1 Feb in Tokyo.
    const vn = formatEventDisplay({ kind: "other", startsAt: at("2026-12-27T20:00:00Z"), doorsAt: null }, "vi", "Asia/Ho_Chi_Minh");
    expect(vn).toMatchObject({ dd: "28", mm: "12" });
    const jp = formatEventDisplay({ kind: "other", startsAt: at("2027-01-31T23:30:00Z"), doorsAt: null }, "ja", "Asia/Tokyo");
    expect(jp).toMatchObject({ dd: "01", mm: "02" });
  });

  it("ja: 月 / 曜日 / 年月日 and the start label per kind", () => {
    const base = { startsAt: at("2027-04-17T02:00:00Z"), doorsAt: at("2027-04-17T01:30:00Z") };
    const kyoshiki = formatEventDisplay({ ...base, kind: "jp_kyoshiki" }, "ja", "Asia/Tokyo");
    expect(kyoshiki).toEqual({
      day: "17",
      month: "4月",
      year: "2027",
      dd: "17",
      mm: "04",
      weekday: "土曜日",
      date: "2027年4月17日",
      time: "11:00",
      doorsTime: "10:30",
      startLabel: "開式",
    });
    expect(formatEventDisplay({ ...base, kind: "jp_hiroen" }, "ja", "Asia/Tokyo").startLabel).toBe("開宴");
    expect(formatEventDisplay({ ...base, kind: "jp_nijikai" }, "ja", "Asia/Tokyo").startLabel).toBe("開始");
    expect(formatEventDisplay({ ...base, kind: "other" }, "ja", "Asia/Tokyo").startLabel).toBe("開始");
  });
});

describe("formatDateLabel", () => {
  it("formats an ISO date per locale without any time zone shift", () => {
    expect(formatDateLabel("2026-12-10", "vi")).toBe("10/12/2026");
    expect(formatDateLabel("2027-03-07", "ja")).toBe("2027年3月7日");
  });
});
