// Checks help content: every [[key]] / field key exists in dict.js, related ids exist, shot files exist.
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../..');
const fe = (p) => pathToFileURL(path.join(root, 'frontend/src', p)).href;
const dictMod = await import(fe('i18n/dict.js'));
const dict = dictMod.default || dictMod.dict || dictMod;
const flat = typeof dict === 'object' && !Array.isArray(dict) ? dict : {};
const has = (k) => k in flat;
const mods = ['start', 'sales', 'install', 'repair', 'stock', 'finance', 'system'];
const arts = [];
for (const m of mods) arts.push(...(await import(fe(`help/content/${m}.js`))).default);
const help = await import(fe('help/index.js'));
const ids = new Set(arts.map((a) => a.id));
const errs = []; const shots = new Set();
const walk = (v, a) => {
  if (typeof v === 'string') for (const m of v.matchAll(/\[\[([\w.]+)\]\]/g)) if (!has(m[1])) errs.push(`${a.id}: missing key ${m[1]}`);
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, a));
};
for (const a of arts) {
  walk(a, a);
  for (const f of [...(a.fields || []), ...(a.buttons || [])]) if (f.k && !has(f.k)) errs.push(`${a.id}: missing field key ${f.k}`);
  for (const r of a.related || []) if (!ids.has(r)) errs.push(`${a.id}: related ${r} not found`);
  for (const s of a.shots || []) { shots.add(s.src); if (!existsSync(path.join(root, 'frontend/public/help/screens', s.src + '.jpg'))) errs.push(`${a.id}: shot ${s.src}.jpg missing`); }
}
for (const m of help.MODULES) for (const id of m.articles) if (!ids.has(id)) errs.push(`module ${m.id}: article ${id} not written`);
for (const id of ids) if (!help.MODULES.some((m) => m.articles.includes(id))) errs.push(`article ${id} not in any module`);
console.log(`articles ${arts.length}, shots referenced ${shots.size}`);
console.log(errs.length ? errs.join('\n') : 'OK');
process.exitCode = errs.length ? 1 : 0;
