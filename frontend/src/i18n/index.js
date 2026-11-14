import { createI18n } from 'vue-i18n';
import dict from './dict';

export const LOCALES = [
  { code: 'lo', name: 'ລາວ', short: 'ລາວ' },
  { code: 'th', name: 'ไทย', short: 'ไทย' },
  { code: 'en', name: 'English', short: 'EN' },
];

// แปลง 'a.b': [lo, th, en] → { lo: { a: { b } }, th: ..., en: ... }
const messages = { lo: {}, th: {}, en: {} };
for (const [key, values] of Object.entries(dict)) {
  const [ns, name] = key.split('.');
  LOCALES.forEach((l, i) => {
    messages[l.code][ns] = messages[l.code][ns] || {};
    messages[l.code][ns][name] = values[i].replace(/[@|]/g, (c) => `{'${c}'}`);
  });
}

const saved = localStorage.getItem('tk_locale');
const i18n = createI18n({
  legacy: false,
  locale: LOCALES.some((l) => l.code === saved) ? saved : 'lo', // ลาวเป็นภาษาหลัก
  fallbackLocale: 'en',
  messages,
  missingWarn: false,
  fallbackWarn: false,
});

export function setLocale(code) {
  i18n.global.locale.value = code;
  localStorage.setItem('tk_locale', code);
  document.documentElement.lang = code;
}
document.documentElement.lang = i18n.global.locale.value;

export default i18n;
