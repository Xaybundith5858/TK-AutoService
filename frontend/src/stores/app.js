import { defineStore } from 'pinia';
import api, { setToken, getToken } from '../api';
import i18n from '../i18n';

export const useApp = defineStore('app', {
  state: () => ({
    user: null,
    meta: null, // { settings, rates, currencies, methods }
    ready: false,
    snack: { show: false, text: '', color: 'success' },
    confirmState: { show: false, title: '', text: '', danger: false, resolve: null },
  }),
  getters: {
    settings: (s) => s.meta?.settings || {},
    rates: (s) => s.meta?.rates || {},
  },
  actions: {
    can(...perms) { return !!this.user && perms.some((p) => this.user.permissions.includes(p)); },
    async init() {
      if (getToken()) {
        try { this.user = await api.get('/auth/me'); await this.loadMeta(); } catch { this.clear(); }
      }
      this.ready = true;
    },
    async loadMeta() { this.meta = await api.get('/meta'); },
    async login(username, password) {
      const r = await api.post('/auth/login', { username, password });
      setToken(r.token);
      this.user = r.user;
      await this.loadMeta();
    },
    clear() { setToken(null); this.user = null; this.meta = null; },
    ok(text) { this.snack = { show: true, text: text || i18n.global.t('c.saved'), color: 'success' }; },
    /** แสดงข้อผิดพลาดจาก ApiError: แปลตาม code ถ้ามี ไม่มีก็แสดงข้อความจาก server */
    fail(e) {
      const { t, te } = i18n.global;
      const key = `err.${e?.code}`;
      let text = e?.code && te(key) ? t(key, e.details || {}) : (e?.message || String(e));
      if (e?.code === 'INSUFFICIENT_STOCK' && e.details) text += ` — ${e.details.sku || ''} ${e.details.name || ''} (${e.details.available}/${e.details.need})`;
      this.snack = { show: true, text, color: 'error' };
    },
    confirm(title, text = '', danger = false) {
      return new Promise((resolve) => { this.confirmState = { show: true, title, text, danger, resolve }; });
    },
    answer(v) { this.confirmState.resolve?.(v); this.confirmState.show = false; },
  },
});
