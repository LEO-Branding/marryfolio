// Asia/Saigon is the legacy alias of Asia/Ho_Chi_Minh, which Intl does not list on Node 22.
export const TIMEZONES = [
  "Asia/Ho_Chi_Minh",
  "UTC",
  ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "Asia/Saigon"),
];
