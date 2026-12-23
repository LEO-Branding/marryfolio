// lunar-javascript ships no typings; only the part the oracle test uses is declared.
declare module "lunar-javascript" {
  interface OracleLunar {
    getYear(): number;
    getMonth(): number;
    getDay(): number;
  }
  interface OracleSolar {
    getLunar(): OracleLunar;
  }
  export const Solar: {
    fromYmd(year: number, month: number, day: number): OracleSolar;
  };
}
