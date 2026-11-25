import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import vuetify from 'vite-plugin-vuetify';
import { fileURLToPath } from 'node:url';

// โหมดปกติ → backend จริง 4100, โหมด test → backend ทดสอบ 4101
export default defineConfig(({ mode }) => {
  // API_PORT ใน frontend/.env.<mode> ใช้ชี้ backend พอร์ตอื่นได้ (เช่น ชุดตรวจแยกเมื่อ 4101 ถูกใช้อยู่)
  const port = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), '').API_PORT || (mode === 'test' ? 4101 : 4100);
  const target = `http://localhost:${port}`;
  return {
    // แยกแคช dependency ตามโหมด: define ต่างกันทำให้ hash ต่างกัน ถ้าใช้โฟลเดอร์เดียว dev server หลายตัว (5180/5181/5182)
    // จะเขียนทับกัน หน้าที่เปิดอยู่ได้ Vue 2 ชุด ตารางขึ้นว่าง (พบ 2026-11-25)
    cacheDir: `node_modules/.vite-${mode}`,
    plugins: [vue(), vuetify({ autoImport: true })],
    define: { __APP_MODE__: JSON.stringify(mode) },
    server: { proxy: { '/api': target, '/uploads': target } },
  };
});
