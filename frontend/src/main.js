import './styles/tokens.css';
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import createVuetify from './plugins/vuetify';
import i18n from './i18n';
import router from './router';
import App from './App.vue';
import { useApp } from './stores/app';
import { setUnauthorizedHandler } from './api';

const app = createApp(App);
app.use(createPinia());
app.use(i18n);
app.use(createVuetify());

const store = useApp();
setUnauthorizedHandler(() => {
  store.clear();
  if (router.currentRoute.value.name !== 'login') router.push({ name: 'login' });
});

store.init().then(() => {
  app.use(router);
  app.mount('#app');
});
