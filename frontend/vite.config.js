import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import vuetify from 'vite-plugin-vuetify';

// โหมดปกติ → backend จริง 4100, โหมด test → backend ทดสอบ 4101
export default defineConfig(({ mode }) => {
  const target = `http://localhost:${mode === 'test' ? 4101 : 4100}`;
  return {
    plugins: [vue(), vuetify({ autoImport: true })],
    define: { __APP_MODE__: JSON.stringify(mode) },
    server: { proxy: { '/api': target, '/uploads': target } },
  };
});
