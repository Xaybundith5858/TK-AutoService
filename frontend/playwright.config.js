// Playwright E2E — รันกับชุดทดสอบเท่านั้น (backend-test ฐาน tk_autoservice_test + frontend-verify 5182)
// เปิด server ก่อน: backend-test (ได้ 4102 เมื่อ 4101 ไม่ว่าง) + frontend-verify (5182 → API 4102) แล้ว `npx playwright test`
// ใช้ Microsoft Edge ที่มีในเครื่อง (ไม่ต้องดาวน์โหลด browser) · เปลี่ยนด้วย E2E_CHANNEL=chrome
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.js', // เปิดสวิตช์ฟังก์ชันทุกตัวบนฐานทดสอบ (C64)
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  outputDir: '../.playwright-mcp/e2e-results',
  use: {
    baseURL: process.env.E2E_BASE || 'http://localhost:5182',
    channel: process.env.E2E_CHANNEL || 'msedge',
    viewport: { width: 1366, height: 900 },
    trace: 'retain-on-failure',
  },
});
