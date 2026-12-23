const TRIGGER = /^[=+\-@\t\r]/;

/** Spreadsheet apps evaluate cells starting with these characters as formulas; a leading quote makes them text. */
export function neutralizeFormula(v: string): string {
  return TRIGGER.test(v) ? `'${v}` : v;
}

/** Inverse of neutralizeFormula: drops exactly one leading quote when a trigger character follows. */
export function unneutralize(v: string): string {
  return v.startsWith("'") && TRIGGER.test(v.slice(1)) ? v.slice(1) : v;
}
