export type LunarDate = { year: number; month: number; day: number; leap: boolean };

const RAD = Math.PI / 180;
const SYNODIC_MONTH = 29.530588861;
const J2000 = 2451545;

const sin = (deg: number): number => Math.sin(deg * RAD);
const cos = (deg: number): number => Math.cos(deg * RAD);

/** Julian Day Number of a Gregorian calendar date (the day starting at local midnight). */
export function julianDayNumber(y: number, m: number, d: number): number {
  const a = Math.floor((14 - m) / 12);
  const yy = y + 4800 - a;
  const mm = m + 12 * a - 3;
  return (
    d +
    Math.floor((153 * mm + 2) / 5) +
    365 * yy +
    Math.floor(yy / 4) -
    Math.floor(yy / 100) +
    Math.floor(yy / 400) -
    32045
  );
}

// TT - UT in seconds: Espenak & Meeus polynomials (NASA TP-2006-214141, "Five Millennium Canon
// of Solar Eclipses"). Only the segments covering 1860-2150 are needed for 1900-2100 input.
function deltaTSeconds(year: number): number {
  if (year < 1900) {
    const t = year - 1860;
    return (
      7.62 +
      0.5737 * t -
      0.251754 * t ** 2 +
      0.01680668 * t ** 3 -
      0.0004473624 * t ** 4 +
      t ** 5 / 233174
    );
  }
  if (year < 1920) {
    const t = year - 1900;
    return -2.79 + 1.494119 * t - 0.0598939 * t ** 2 + 0.0061966 * t ** 3 - 0.000197 * t ** 4;
  }
  if (year < 1941) {
    const t = year - 1920;
    return 21.2 + 0.84493 * t - 0.0761 * t ** 2 + 0.0020936 * t ** 3;
  }
  if (year < 1961) {
    const t = year - 1950;
    return 29.07 + 0.407 * t - t ** 2 / 233 + t ** 3 / 2547;
  }
  if (year < 1986) {
    const t = year - 1975;
    return 45.45 + 1.067 * t - t ** 2 / 260 - t ** 3 / 718;
  }
  if (year < 2005) {
    const t = year - 2000;
    return (
      63.86 +
      0.3345 * t -
      0.060374 * t ** 2 +
      0.0017275 * t ** 3 +
      0.000651814 * t ** 4 +
      0.00002373599 * t ** 5
    );
  }
  if (year < 2050) {
    const t = year - 2000;
    return 62.92 + 0.32217 * t + 0.005589 * t ** 2;
  }
  const u = (year - 1820) / 100;
  return -20 + 32 * u ** 2 - 0.5628 * (2150 - year);
}

function ttToUt(jde: number): number {
  const year = 2000 + (jde - J2000) / 365.25;
  return jde - deltaTSeconds(year) / 86400;
}

function utToTt(jd: number): number {
  const year = 2000 + (jd - J2000) / 365.25;
  return jd + deltaTSeconds(year) / 86400;
}

// Meeus, Astronomical Algorithms (2nd ed.), ch. 49: true new moon (JDE, TT) for lunation k,
// k = 0 being the new moon of 2000-01-06. All periodic and planetary terms of the chapter.
function newMoonJde(k: number): number {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const T4 = T3 * T;
  const jde =
    2451550.09766 + SYNODIC_MONTH * k + 0.00015437 * T2 - 0.00000015 * T3 + 0.00000000073 * T4;
  const E = 1 - 0.002516 * T - 0.0000074 * T2;
  const M = 2.5534 + 29.1053567 * k - 0.0000014 * T2 - 0.00000011 * T3;
  const Mp = 201.5643 + 385.81693528 * k + 0.0107582 * T2 + 0.00001238 * T3 - 0.000000058 * T4;
  const F = 160.7108 + 390.67050284 * k - 0.0016118 * T2 - 0.00000227 * T3 + 0.000000011 * T4;
  const Om = 124.7746 - 1.56375588 * k + 0.0020672 * T2 + 0.00000215 * T3;

  const periodic =
    -0.4072 * sin(Mp) +
    0.17241 * E * sin(M) +
    0.01608 * sin(2 * Mp) +
    0.01039 * sin(2 * F) +
    0.00739 * E * sin(Mp - M) -
    0.00514 * E * sin(Mp + M) +
    0.00208 * E * E * sin(2 * M) -
    0.00111 * sin(Mp - 2 * F) -
    0.00057 * sin(Mp + 2 * F) +
    0.00056 * E * sin(2 * Mp + M) -
    0.00042 * sin(3 * Mp) +
    0.00042 * E * sin(M + 2 * F) +
    0.00038 * E * sin(M - 2 * F) -
    0.00024 * E * sin(2 * Mp - M) -
    0.00017 * sin(Om) -
    0.00007 * sin(Mp + 2 * M) +
    0.00004 * sin(2 * Mp - 2 * F) +
    0.00004 * sin(3 * M) +
    0.00003 * sin(Mp + M - 2 * F) +
    0.00003 * sin(2 * Mp + 2 * F) -
    0.00003 * sin(Mp + M + 2 * F) +
    0.00003 * sin(Mp - M + 2 * F) -
    0.00002 * sin(Mp - M - 2 * F) -
    0.00002 * sin(3 * Mp + M) +
    0.00002 * sin(4 * Mp);

  const planetary =
    0.000325 * sin(299.77 + 0.107408 * k - 0.009173 * T2) +
    0.000165 * sin(251.88 + 0.016321 * k) +
    0.000164 * sin(251.83 + 26.651886 * k) +
    0.000126 * sin(349.42 + 36.412478 * k) +
    0.00011 * sin(84.66 + 18.206239 * k) +
    0.000062 * sin(141.74 + 53.303771 * k) +
    0.00006 * sin(207.14 + 2.453732 * k) +
    0.000056 * sin(154.84 + 7.30686 * k) +
    0.000047 * sin(34.52 + 27.261239 * k) +
    0.000042 * sin(207.19 + 0.121824 * k) +
    0.00004 * sin(291.34 + 1.844379 * k) +
    0.000037 * sin(161.72 + 24.198154 * k) +
    0.000035 * sin(239.56 + 25.513099 * k) +
    0.000023 * sin(331.55 + 3.592518 * k);

  return jde + periodic + planetary;
}

// Meeus ch. 25 (geometric Sun, mean equinox of date) made apparent with nutation in longitude
// (ch. 22, the 0.5" series) and annual aberration -20.4898"/R.
function sunApparentLongitude(jde: number): number {
  const T = (jde - J2000) / 36525;
  const T2 = T * T;
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T2;
  const M = 357.52911 + 35999.05029 * T - 0.0001537 * T2;
  const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T2;
  const C =
    (1.914602 - 0.004817 * T - 0.000014 * T2) * sin(M) +
    (0.019993 - 0.000101 * T) * sin(2 * M) +
    0.000289 * sin(3 * M);
  const R = (1.000001018 * (1 - e * e)) / (1 + e * cos(M + C));

  const omega = 125.04452 - 1934.136261 * T;
  const Lsun = 280.4665 + 36000.7698 * T;
  const Lmoon = 218.3165 + 481267.8813 * T;
  const nutation =
    (-17.2 * sin(omega) - 1.32 * sin(2 * Lsun) - 0.23 * sin(2 * Lmoon) + 0.21 * sin(2 * omega)) /
    3600;
  const aberration = -20.4898 / 3600 / R;

  const lambda = (L0 + C + nutation + aberration) % 360;
  return lambda < 0 ? lambda + 360 : lambda;
}

/** Local civil day (JDN) on which lunation k's new moon falls. */
function newMoonDay(k: number, offset: number): number {
  return Math.floor(ttToUt(newMoonJde(k)) + 0.5 + offset / 24);
}

/** 30-degree sector (0 = 0..30 deg) of the Sun at local midnight starting day `day`. */
function sunSectorAtDayStart(day: number, offset: number): number {
  return Math.floor(sunApparentLongitude(utToTt(day - 0.5 - offset / 24)) / 30);
}

/** Lunation index of the month containing local day `day`. */
function lunationContaining(day: number, offset: number): number {
  let k = Math.floor((day - 2451550.09766) / SYNODIC_MONTH) + 1;
  while (newMoonDay(k, offset) > day) k--;
  while (newMoonDay(k + 1, offset) <= day) k++;
  return k;
}

// A major term (中氣) lies in a month when the Sun's 30-degree sector changes between the local
// midnight that starts the month and the one that starts the next month.
function hasMajorTerm(k: number, offset: number): boolean {
  return (
    sunSectorAtDayStart(newMoonDay(k, offset), offset) !==
    sunSectorAtDayStart(newMoonDay(k + 1, offset), offset)
  );
}

/** Lunation index of month 11: the month containing the December solstice of `year`. */
function month11(year: number, offset: number): number {
  let k = lunationContaining(julianDayNumber(year, 12, 1), offset);
  // Sectors 8 (240-270) and 9 (270-300) bracket the solstice at 270 degrees.
  while (sunSectorAtDayStart(newMoonDay(k + 1, offset), offset) <= 8) k++;
  return k;
}

type LunarYearInfo = { firstK: number; nextFirstK: number; leapIndex: number };

const yearCache = new Map<string, LunarYearInfo>();

/** Lunar year running from month 11 of `year` to month 11 of `year + 1`. */
function lunarYearInfo(year: number, offset: number): LunarYearInfo {
  const key = `${offset}:${year}`;
  const cached = yearCache.get(key);
  if (cached) return cached;
  const firstK = month11(year, offset);
  const nextFirstK = month11(year + 1, offset);
  let leapIndex = -1;
  if (nextFirstK - firstK === 13) {
    for (let i = 1; i < 13; i++) {
      if (!hasMajorTerm(firstK + i, offset)) {
        leapIndex = i;
        break;
      }
    }
    if (leapIndex === -1) {
      throw new Error(`toLunar: 13-month year after the ${year} solstice has no leap month`);
    }
  }
  const info = { firstK, nextFirstK, leapIndex };
  yearCache.set(key, info);
  return info;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Lunisolar (Chinese-rule) date of a Gregorian date in the time zone `utcOffsetHours`:
 * 7 for Vietnamese âm lịch, 8 for China, 9 for the Japanese 旧暦. Valid for 1900-2100.
 */
export function toLunar(y: number, m: number, d: number, utcOffsetHours: number): LunarDate {
  if (!Number.isInteger(y) || y < 1900 || y > 2100) {
    throw new RangeError(`toLunar: year ${y} is outside 1900-2100`);
  }
  if (!Number.isInteger(m) || m < 1 || m > 12) {
    throw new RangeError(`toLunar: month ${m} is invalid`);
  }
  if (!Number.isInteger(d) || d < 1 || d > daysInMonth(y, m)) {
    throw new RangeError(`toLunar: day ${d} is invalid for ${y}-${m}`);
  }
  if (!Number.isFinite(utcOffsetHours) || utcOffsetHours < -12 || utcOffsetHours > 14) {
    throw new RangeError(`toLunar: UTC offset ${utcOffsetHours} is invalid`);
  }

  const day = julianDayNumber(y, m, d);
  const k = lunationContaining(day, utcOffsetHours);
  let solsticeYear = y;
  let info = lunarYearInfo(solsticeYear, utcOffsetHours);
  if (k < info.firstK) {
    solsticeYear = y - 1;
    info = lunarYearInfo(solsticeYear, utcOffsetHours);
  }

  const diff = k - info.firstK;
  let index = diff;
  let leap = false;
  if (info.leapIndex !== -1 && diff >= info.leapIndex) {
    index = diff - 1;
    leap = diff === info.leapIndex;
  }
  // index 0 is month 11 and 1 is month 12 of the lunar year that started before the solstice.
  const month = ((index + 10) % 12) + 1;
  return {
    year: index < 2 ? solsticeYear : solsticeYear + 1,
    month,
    day: day - newMoonDay(k, utcOffsetHours) + 1,
    leap,
  };
}
