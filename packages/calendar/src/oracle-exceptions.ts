/**
 * Days (inclusive ISO ranges) where `toLunar(..., 8)` is allowed to differ from the
 * lunar-javascript oracle. At most 10 entries; every day in a range must still differ.
 */
export type OracleException = { from: string; to: string; reason: string };

export const ORACLE_EXCEPTIONS: readonly OracleException[] = [
  {
    from: "1914-11-17",
    to: "1914-12-16",
    reason: "new moon 00:01.7 UTC+8; before 1929 China used Beijing mean time (UTC+7:45:40)",
  },
  {
    from: "1916-02-03",
    to: "1916-03-03",
    reason: "new moon 00:05.3 UTC+8; before 1929 China used Beijing mean time (UTC+7:45:40)",
  },
  {
    from: "1920-11-10",
    to: "1920-12-09",
    reason: "new moon 00:04.8 UTC+8; before 1929 China used Beijing mean time (UTC+7:45:40)",
  },
  {
    from: "2057-09-28",
    to: "2057-10-27",
    reason: "new moon 23:59:57 UTC+8, 3 s before midnight: inside the uncertainty of 2057 Delta T",
  },
];
