// One folder per namespace, each owned by one feature area, so parallel work never edits the same messages file.
// Add a namespace here only together with both locale files.
import authJa from "./auth/ja.json";
import authVi from "./auth/vi.json";
import budgetJa from "./budget/ja.json";
import budgetVi from "./budget/vi.json";
import commonJa from "./common/ja.json";
import commonVi from "./common/vi.json";
import errorsJa from "./errors/ja.json";
import errorsVi from "./errors/vi.json";
import giftsJa from "./gifts/ja.json";
import giftsVi from "./gifts/vi.json";
import guestsJa from "./guests/ja.json";
import guestsVi from "./guests/vi.json";
import legalJa from "./legal/ja.json";
import legalVi from "./legal/vi.json";
import mailJa from "./mail/ja.json";
import mailVi from "./mail/vi.json";
import opsJa from "./ops/ja.json";
import opsVi from "./ops/vi.json";
import overviewJa from "./overview/ja.json";
import overviewVi from "./overview/vi.json";
import platformJa from "./platform/ja.json";
import platformVi from "./platform/vi.json";
import printJa from "./print/ja.json";
import printVi from "./print/vi.json";
import publicJa from "./public/ja.json";
import publicVi from "./public/vi.json";
import rsvpJa from "./rsvp/ja.json";
import rsvpVi from "./rsvp/vi.json";
import scheduleJa from "./schedule/ja.json";
import scheduleVi from "./schedule/vi.json";
import settingsJa from "./settings/ja.json";
import settingsVi from "./settings/vi.json";
import weddingJa from "./wedding/ja.json";
import weddingVi from "./wedding/vi.json";

export const vi = {
  common: commonVi,
  wedding: weddingVi,
  guests: guestsVi,
  rsvp: rsvpVi,
  public: publicVi,
  mail: mailVi,
  schedule: scheduleVi,
  budget: budgetVi,
  gifts: giftsVi,
  print: printVi,
  auth: authVi,
  settings: settingsVi,
  ops: opsVi,
  overview: overviewVi,
  platform: platformVi,
  errors: errorsVi,
  legal: legalVi,
};

export const ja = {
  common: commonJa,
  wedding: weddingJa,
  guests: guestsJa,
  rsvp: rsvpJa,
  public: publicJa,
  mail: mailJa,
  schedule: scheduleJa,
  budget: budgetJa,
  gifts: giftsJa,
  print: printJa,
  auth: authJa,
  settings: settingsJa,
  ops: opsJa,
  overview: overviewJa,
  platform: platformJa,
  errors: errorsJa,
  legal: legalJa,
};
