import { defineStore } from 'pinia';
import api, { setToken, getToken } from '../api';
import i18n from '../i18n';

export const useApp = defineStore('app', {
  state: () => ({
    user: null,
    meta: null, // { settings, rates, currencies, methods }
    accounts: [], // บัญชีเงินที่เปิดใช้ (ไม่มียอด) สำหรับเลือกตอนรับ/จ่าย
    ready: false,
    todo: 0, // งานซ่อมที่ถึงคิวผู้ใช้คนนี้ (C90) มากับแจ้งเตือน
    leaving: '', // กำลังออกจากระบบ: 'ask' = กดออกเอง · 'expired' = หมดเวลาเข้าใช้ (ดู signOut ใน router.js)
    offline: false, // มี token แต่ server ไม่ตอบตอนเปิดหน้า → แสดงหน้า "ລະບົບຍັງບໍ່ພ້ອມ" แทนการเด้งไปหน้าเข้าสู่ระบบ
    snack: { show: false, text: '', color: 'success' },
    confirmState: { show: false, title: '', text: '', danger: false, okText: '', cancelText: '', resolve: null },
  }),
  getters: {
    settings: (s) => s.meta?.settings || {},
    /** สวิตช์ฟังก์ชัน (C64) ตั้งค่า › ฟังก์ชัน · ไม่มีค่า = ปิด */
    feat: (s) => (k) => !!s.meta?.settings?.features?.[k],
    rates: (s) => s.meta?.rates || {},
    /** สกุลที่เปิดรับ [{ code, decimals, due_step, change_step, ... }] (THB อยู่แรก) */
    currencies: (s) => (s.meta?.currencies || [{ code: 'THB', decimals: 2, due_step: '0.01', change_step: '1.00', is_active: true }]).filter((c) => c.is_active),
    /** สกุลที่รับเงินได้ตอนนี้ = เปิดรับ + มีเรต (กฎ E3: ไม่มีเรต → ห้ามรับ) */
    payable: (s) => (s.meta?.currencies || []).filter((c) => c.is_active && (c.code === 'THB' || s.meta?.rates?.[c.code])).map((c) => c.code),
    stepOf: (s) => (code, kind = 'due') => {
      const c = (s.meta?.currencies || []).find((x) => x.code === code);
      return c ? String(kind === 'due' ? c.due_step : c.change_step) : (kind === 'due' ? '0.01' : '1');
    },
    /** บัญชีที่ใช้กับช่องทาง+สกุลนี้ได้: เงินสด → ลิ้นชัก, โอน → ธนาคาร */
    accountsFor: (s) => (method, currency) => s.accounts.filter((a) => a.currency === currency && a.type === (method === 'cash' ? 'cash' : 'bank')),
  },
  actions: {
    can(...perms) { return !!this.user && perms.some((p) => this.user.permissions.includes(p)); },
    async init() {
      if (getToken()) {
        // ออกจากระบบเฉพาะเมื่อ token ใช้ไม่ได้ (401) · server ล่ม/กำลังเริ่ม → ไม่ลบ token, แจ้ง error แทน
        try { this.user = await api.get('/auth/me'); await this.loadMeta(); this.offline = false; } catch (e) {
          if (e?.status === 401) { this.clear(); this.offline = false; } else { this.user = null; this.offline = true; }
        }
      }
      this.ready = true;
    },
    /** ลองเชื่อมต่อใหม่จากหน้า "ລະບົບຍັງບໍ່ພ້ອມ" — สำเร็จแล้วกลับไปหน้าเดิม */
    async reconnect() {
      await this.init();
      return !this.offline;
    },
    async loadMeta() {
      this.meta = await api.get('/meta');
      await this.loadAccounts();
    },
    async loadAccounts() {
      if (!this.can('finance.view', 'sales.pay', 'purchase.pay', 'purchase.receive')) { this.accounts = []; return; }
      try { this.accounts = await api.get('/finance/accounts/options'); } catch (e) { this.accounts = []; this.fail(e); }
    },
    async login(username, password) {
      const r = await api.post('/auth/login', { username, password });
      setToken(r.token);
      this.user = r.user;
      await this.loadMeta();
    },
    clear() { setToken(null); this.user = null; this.meta = null; this.todo = 0; },
    ok(text) { this.snack = { show: true, text: text || i18n.global.t('c.saved'), color: 'success' }; },
    warn(text) { this.snack = { show: true, text, color: 'warning' }; },
    /** แสดงข้อผิดพลาดจาก ApiError: แปลตาม code ถ้ามี ไม่มีก็แสดงข้อความจาก server */
    fail(e) { this.snack = { show: true, text: this.errText(e), color: 'error' }; },
    /** ข้อความ error ภาษาคนตาม code (ใช้ทั้ง snack และกล่อง error ในหน้า) */
    errText(e) {
      const { t, te } = i18n.global;
      const key = `err.${e?.code}`;
      let text = e?.code && te(key) ? t(key, e.details || {}) : (e?.message || String(e));
      if (e?.code === 'INSUFFICIENT_STOCK' && e.details) text += ` — ${e.details.sku || ''} ${e.details.name || ''} (${e.details.available}/${e.details.need})`;
      return text;
    },
    /** ถามยืนยัน · opts.ok / opts.cancel = ข้อความปุ่ม (ไม่ใส่ = ຢືນຢັນ / ຍົກເລີກ) */
    confirm(title, text = '', danger = false, opts = {}) {
      if (this.leaving === 'expired') return Promise.resolve(true); // บันทึกไม่ได้แล้ว ไม่ต้องถาม
      return new Promise((resolve) => { this.confirmState = { show: true, title, text, danger, okText: opts.ok || '', cancelText: opts.cancel || '', resolve }; });
    },
    answer(v) { this.confirmState.resolve?.(v); this.confirmState.show = false; },
  },
});
