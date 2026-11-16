import { createI18n } from 'vue-i18n';
import dict from './dict';

export const LOCALES = [
  { code: 'lo', name: 'ລາວ', short: 'ລາວ' },
  { code: 'th', name: 'ไทย', short: 'ไทย' },
  { code: 'en', name: 'English', short: 'EN' },
];

// แปลง 'a.b.c': [lo, th, en] → { lo: { a: { b: { c } } }, th: ..., en: ... } — ซ้อนทุกระดับ (เดิมตัดแค่จุดแรก ทำให้คีย์ 3 ระดับเช่น imp.err.* ทับกัน)
const messages = { lo: {}, th: {}, en: {} };
for (const [key, values] of Object.entries(dict)) {
  const path = key.split('.');
  const last = path.pop();
  LOCALES.forEach((l, i) => {
    let node = messages[l.code];
    for (const p of path) node = node[p] = node[p] || {};
    node[last] = values[i].replace(/[@|]/g, (c) => `{'${c}'}`);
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
