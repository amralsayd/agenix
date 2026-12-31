import { ARABIC_ONLY, createLanguage } from '@domain/lang/index.js';
// Only modules without texts of their own: anything else would be read before the language is known.
import { alike, VALUE_NAMES } from '@domain/names.js';

const KEY = 'agenix-language';
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const keep = (language) => { try { localStorage.setItem(KEY, language); } catch { /* private window */ } };

export const OTHER_NAME = 'العربية';
export let LANG = 'ar';
export let RTL = true;
let words = ARABIC_ONLY;

/** Called once, before the pages load: their texts are read while they load. Changing the language opens the page again. */
export async function startLanguage() {
  const chosen = stored() ?? (await fetch('/api/settings').then((r) => r.json()).then((s) => s.language, () => null)) ?? 'ar';
  if (chosen === 'en') { words = createLanguage((await import('@domain/lang/en.json')).default); LANG = 'en'; RTL = false; }
  keep(LANG);
  Object.assign(document.documentElement, { lang: LANG, dir: RTL ? 'rtl' : 'ltr' });
  document.title = words.t('أجينيكس');
}
/** The server keeps it too: runs that start by themselves write in this language. */
export async function changeLanguage(save) {
  const language = LANG === 'en' ? 'ar' : 'en';
  await save(language);
  keep(language);
  location.reload();
}

/** The build puts this around every Arabic text. */
export const t = (key, ...values) => words.t(key, ...values);
/** For a finished text that came from the server. */
export const say = (text) => words.say(text);
export const sayAll = (value, only) => words.sayAll(value, only);
/** A stored value name as the user should read and write it. */
export const named = (label) => (LANG === 'en' ? alike(label, VALUE_NAMES.result[1]) : label);
export const locale = () => LANG;

/** The board runs with the language: a design is stored from right to left and mirrored for the other direction. */
export const mirrorPoint = (p) => (RTL ? p : { x: -p.x, y: p.y });
export const mirrorCard = (p, width) => (RTL ? p : { x: -p.x - width, y: p.y });
