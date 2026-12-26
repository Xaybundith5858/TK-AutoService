import './styles/tokens.css';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import createVuetify from './plugins/vuetify';
import i18n from './i18n';
import router, { signOut } from './router';
import App from './App.vue';
import { useApp } from './stores/app';
import { setUnauthorizedHandler } from './api';
import { installDialogKeys } from './utils/dialogKeys';
import { vStack } from './utils/stackTable';
import { installA11yFix } from './utils/a11yFix';

const app = createApp(App);
app.use(createPinia());
app.use(i18n);
app.use(createVuetify());
app.directive('stack', vStack);

const store = useApp();
// ตอนเปิดหน้าครั้งแรก (ยังไม่มีผู้ใช้) = ล้าง token เฉยๆ แล้ว guard พาไปหน้าเข้าสู่ระบบเอง
setUnauthorizedHandler(() => (store.user ? signOut({ expired: true }) : store.clear()));

store.init().then(() => {
  app.use(router);
  app.mount('#app');
  installA11yFix(); // ตารางเลื่อนข้างให้ Tab เข้าได้ · การ์ดที่มีลิงก์ข้างในไม่เป็นปุ่มซ้อน (axe)
  installDialogKeys(); // ฟอร์มใน dialog: คลิกนอกกรอบไม่ปิด, Enter บันทึก, Esc ถามก่อนทิ้ง, โฟกัสช่องแรก
});
