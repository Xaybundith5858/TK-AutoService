// E2E: เปิดสวิตช์ฟังก์ชันทุกตัว (C64) บนฐานทดสอบก่อนรัน — เทสต์เดิมทดสอบทุกฟังก์ชัน · ไม่ใช่ฐานทดสอบ = ไม่ทำอะไร (สเปกแต่ละตัวปฏิเสธเอง)
import { request } from '@playwright/test';
import { readFileSync } from 'node:fs';

export const FEATS = ['rfq', 'purchase_insights', 'all_reports', 'accountant_pack', 'commission', 'inspection', 'customer_display'];

export default async function globalSetup(config) {
  const baseURL = config.projects[0].use.baseURL;
  let envTest = '';
  try { envTest = readFileSync(new URL('../../backend/.env.test', import.meta.url), 'utf8'); } catch { /* ใช้ E2E_PASSWORD */ }
  const password = process.env.E2E_PASSWORD || envTest.match(/^TEST_PASSWORD=(.*)$/m)?.[1]?.trim();
  const ctx = await request.newContext({ baseURL });
  try {
    const health = await (await ctx.get('/api/health')).json();
    if (!health.test || !password) return;
    const { token } = await (await ctx.post('/api/auth/login', { data: { username: 'owner', password } })).json();
    const res = await ctx.put('/api/settings', { headers: { Authorization: `Bearer ${token}` }, data: { features: Object.fromEntries(FEATS.map((k) => [k, true])) } });
    if (!res.ok()) throw new Error(`enable features failed: ${res.status()}`);
  } finally { await ctx.dispose(); }
}
