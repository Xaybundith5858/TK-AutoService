<script setup>
import { LOGO_SMALL } from '../utils/brand';
import { lak } from '../utils/format';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { signOut } from '../router';
import { useDisplay, useTheme } from 'vuetify';
import { THEME_KEY, applyThemeAttr } from '../plugins/vuetify';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { setLocale, LOCALES } from '../i18n';
import api, { setToken } from '../api';
import GlobalSearch from '../components/GlobalSearch.vue';
import HelpButton from '../components/help/HelpButton.vue';
import NotificationBell from '../components/NotificationBell.vue';

const app = useApp();
const route = useRoute();
// key ของหน้า = ที่อยู่ไม่รวม ?tab= → สลับแท็บ (syncQuery เขียน ?tab= ผ่าน router) ไม่สร้างหน้าใหม่ทั้งหน้า
// เดิมผูก fullPath: กดแท็บรายงาน/การเงิน/สาง = หน้าโหลดใหม่ทั้งหมด ค้าง 2–3 วินาที · ลิงก์ ?tab= ไปหน้าเดิม syncQuery ตามเอง
const viewKey = computed(() => {
  const { tab, ...rest } = route.query;
  const q = new URLSearchParams(Object.entries(rest).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x ?? '']) : [[k, v ?? '']]))).toString();
  return q ? `${route.path}?${q}` : route.path;
});
const { mdAndUp } = useDisplay();
const { locale, t } = useI18n();
const drawer = ref(null);
// ยุบแถบเมนูเหลือไอคอน (จอใหญ่) เก็บต่อเครื่อง
const RAIL_KEY = 'tk_rail';
const rail = ref((() => { try { return localStorage.getItem(RAIL_KEY) === '1'; } catch { return false; } })());
function toggleRail() {
  rail.value = !rail.value;
  try { localStorage.setItem(RAIL_KEY, rail.value ? '1' : '0'); } catch { /* โหมดส่วนตัว */ }
}
const isRail = computed(() => mdAndUp.value && rail.value);
// สลับธีม มืด/สว่าง เก็บต่อเครื่อง
const theme = useTheme();
const isDark = computed(() => theme.global.name.value === 'dark');
function toggleTheme() {
  const next = isDark.value ? 'light' : 'dark';
  theme.global.name.value = next;
  applyThemeAttr(next);
  try { localStorage.setItem(THEME_KEY, next); } catch { /* โหมดส่วนตัว: ใช้ได้เฉพาะรอบนี้ */ }
}
const isTest = __APP_MODE__ === 'test';

const CUSTOMER_READ = ['customers.manage', 'sales.view', 'jobs.view', 'finance.view'];
const groups = [
  { items: [{ to: '/', icon: 'mdi-view-dashboard-outline', label: 'nav.dashboard' }] },
  { title: 'nav.gSales', items: [
    { to: '/sell', icon: 'mdi-cash-register', label: 'nav.sell', perms: ['sales.manage'] },
    { to: '/orders', icon: 'mdi-receipt-text-outline', label: 'nav.orders', perms: ['sales.view'] },
    { to: '/quotations', icon: 'mdi-file-document-outline', label: 'nav.quotations', perms: ['sales.view'] },
    { to: '/customers', icon: 'mdi-account-group-outline', label: 'nav.customers', perms: CUSTOMER_READ },
  ] },
  // ร้าน 3 ส่วนงาน (หมวด J): ขายสินค้า / ติดตั้งและตกแต่ง / ซ่อม
  { title: 'nav.gInstall', items: [
    { to: '/jobs', icon: 'mdi-wrench-outline', label: 'nav.jobs', perms: ['jobs.view', 'jobs.work'] },
  ] },
  { title: 'nav.gRepair', items: [
    { to: '/repairs/new', icon: 'mdi-car-arrow-right', label: 'nav.repairIntake', perms: ['jobs.manage'] },
    { to: '/repairs', icon: 'mdi-car-wrench', label: 'nav.repairs', perms: ['jobs.view', 'jobs.work'], count: true },
  ] },
  { title: 'nav.gStock', items: [
    { to: '/products', icon: 'mdi-tag-outline', label: 'nav.products' },
    { to: '/products/prices', icon: 'mdi-tag-multiple-outline', label: 'nav.prices', perms: ['sales.price_override'] },
    { to: '/products/warranty', icon: 'mdi-shield-check-outline', label: 'nav.warranty', perms: ['products.manage'] },
    { to: '/stock', icon: 'mdi-warehouse', label: 'nav.stock', perms: ['stock.view'] },
    { to: '/purchases', icon: 'mdi-truck-delivery-outline', label: 'nav.purchases', perms: ['purchase.view'] },
  ] },
  { title: 'nav.gFinance', items: [
    { to: '/finance', icon: 'mdi-wallet-outline', label: 'nav.finance', perms: ['finance.view'] },
    { to: '/reports', icon: 'mdi-chart-box-outline', label: 'nav.reports', perms: ['reports.sales', 'stock.view'] },
    { to: '/accountant-pack', icon: 'mdi-folder-zip-outline', label: 'nav.accountantPack', perms: ['reports.finance'], feature: 'accountant_pack' },
  ] },
  { title: 'nav.gSystem', items: [
    { to: '/master', icon: 'mdi-database-outline', label: 'nav.master', perms: ['products.manage', 'suppliers.manage', 'stock.manage', 'finance.manage', 'purchase.view'] },
    { to: '/settings', icon: 'mdi-cog-outline', label: 'nav.settings', perms: ['settings.manage', 'rates.manage', 'users.manage'] },
  ] },
];
const todoText = computed(() => (app.todo > 99 ? '99+' : String(app.todo)));
const navLabel = (i) => (i.count && app.todo ? `${t(i.label)} · ${t('rp.todoN', { n: app.todo })}` : t(i.label));
const allTo = groups.flatMap((g) => g.items.map((i) => i.to));
const SECTION = { '/rfqs': '/purchases' }; // หน้าลูกที่ไม่ได้อยู่ใต้ path ของเมนู (ใบขอราคา → สั่งซื้อ)
const isOn = (to, p) => {
  const alias = Object.keys(SECTION).find((x) => p === x || p.startsWith(`${x}/`));
  const path = alias ? SECTION[alias] + p.slice(alias.length) : p;
  if (to === '/') return path === '/';
  const hit = (x) => x !== '/' && (path === x || path.startsWith(`${x}/`));
  return hit(to) && !allTo.some((x) => x.length > to.length && hit(x));
};
const visible = computed(() => groups
  .map((g) => ({ ...g, items: g.items.filter((i) => (!i.perms || app.can(...i.perms)) && (!i.feature || app.feat(i.feature))) }))
  .filter((g) => g.items.length));

const initials = computed(() => (app.user?.full_name || app.user?.username || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());

// เมนูที่เลือกอยู่ล่างสุด (การเงิน/ตั้งค่า) ต้องเห็นเสมอ: เลื่อนแถบเมนูไปหาเมื่อเปลี่ยนหน้า
const revealActive = () => nextTick(() => document.querySelector('.side .nav-item.on')?.scrollIntoView({ block: 'nearest' }));
watch(() => route.path, revealActive);
onMounted(revealActive);

// เปลี่ยนรหัสผ่านตัวเอง
const pw = ref({ show: false, current: '', next: '', busy: false });
async function changePassword() {
  pw.value.busy = true;
  try {
    const r = await api.post('/auth/password', { current_password: pw.value.current, new_password: pw.value.next });
    if (r?.token) setToken(r.token); // token เก่าถูกยกเลิกเมื่อเปลี่ยนรหัส
    pw.value = { show: false, current: '', next: '', busy: false };
    app.ok(t('auth.passwordChanged'));
  } catch (e) { app.fail(e); pw.value.busy = false; }
}
</script>

<template>
  <v-navigation-drawer
    v-model="drawer" :permanent="mdAndUp" :rail="isRail" width="248" rail-width="72" class="side" :class="{ 'is-rail': isRail }" border="0"
  >
    <template #prepend>
      <router-link to="/" class="brand" :aria-label="isRail ? 'TK Offroad' : undefined">
        <span class="tk-logo brand-mark"><img :src="LOGO_SMALL" alt="" width="44" height="44" /></span>
        <div v-if="!isRail" class="brand-txt">
          <div class="brand-name">TK <span class="r">OFFROAD</span></div>
          <div class="brand-sub">Auto Service</div>
        </div>
      </router-link>
    </template>
    <nav class="nav" :aria-label="$t('nav.menu')">
      <template v-for="(g, gi) in visible" :key="gi">
        <div v-if="g.title && !isRail" class="nav-group">{{ $t(g.title) }}</div>
        <div v-else-if="gi > 0 && isRail" class="nav-sep" />
        <router-link
          v-for="i in g.items" :key="i.to" :to="i.to" class="nav-item" :class="{ on: isOn(i.to, $route.path) }"
          :title="isRail || i.count ? navLabel(i) : undefined" :aria-label="isRail ? navLabel(i) : undefined"
        >
          <v-icon :icon="i.icon" size="20" /><span v-if="!isRail">{{ $t(i.label) }}</span>
          <span v-if="i.count && app.todo" class="nav-n" data-testid="nav-todo" aria-hidden="true">{{ todoText }}</span><span v-if="i.count && app.todo && !isRail" class="d-sr-only">{{ $t('rp.todoN', { n: app.todo }) }}</span>
        </router-link>
      </template>
    </nav>
    <template v-if="mdAndUp" #append>
      <button type="button" class="rail-btn" :title="$t(isRail ? 'nav.expand' : 'nav.collapse')" :aria-label="$t(isRail ? 'nav.expand' : 'nav.collapse')" @click="toggleRail">
        <v-icon :icon="isRail ? 'mdi-chevron-double-right' : 'mdi-chevron-double-left'" size="20" />
        <span v-if="!isRail">{{ $t('nav.collapse') }}</span>
      </button>
    </template>
  </v-navigation-drawer>

  <v-app-bar flat height="60" class="topbar">
    <v-btn v-if="!mdAndUp" icon class="menu-btn" :aria-label="app.todo ? `${$t('nav.menu')} · ${$t('rp.todoN', { n: app.todo })}` : $t('nav.menu')" @click="drawer = !drawer">
      <v-icon icon="mdi-menu" /><span v-if="app.todo" class="nav-n" data-testid="menu-todo" aria-hidden="true">{{ todoText }}</span>
    </v-btn>
    <router-link v-if="!mdAndUp" to="/" class="top-brand" aria-label="TK Offroad">
      <span class="tk-logo"><img :src="LOGO_SMALL" alt="" width="34" height="34" /></span>
    </router-link>
    <div class="ml-2 ml-md-4 d-flex align-center ga-3 min-w-0 top-search">
      <GlobalSearch />
      <v-chip v-if="isTest" color="warning" prepend-icon="mdi-flask-outline" class="test-chip" :title="$t('c.testMode')"><span class="test-t">{{ $t('c.testMode') }}</span></v-chip>
    </div>
    <v-spacer />
    <div v-if="app.rates.LAK || app.rates.USD" class="rates d-none d-lg-flex">
      <span v-if="app.rates.LAK">1 THB = <b>{{ lak(app.rates.LAK) }}</b> LAK</span>
      <span v-if="app.rates.USD">1 USD = <b>{{ Number(app.rates.USD).toFixed(2) }}</b> THB</span>
    </div>
    <NotificationBell v-if="app.can('jobs.work', 'jobs.manage', 'jobs.approve', 'stock.manage')" />
    <HelpButton />
    <v-btn
      :icon="isDark ? 'mdi-weather-sunny' : 'mdi-weather-night'" variant="text" size="small"
      :aria-label="$t(isDark ? 'c.themeLight' : 'c.themeDark')" :title="$t(isDark ? 'c.themeLight' : 'c.themeDark')" @click="toggleTheme"
    />
    <v-menu>
      <template #activator="{ props }">
        <v-btn v-bind="props" variant="text" prepend-icon="mdi-translate" class="mx-1 lang-btn" :aria-label="`${LOCALES.find((l) => l.code === locale)?.short} ${$t('c.language')}`"><span class="lang-t">{{ LOCALES.find((l) => l.code === locale)?.short }}</span></v-btn>
      </template>
      <v-list density="compact">
        <v-list-item v-for="l in LOCALES" :key="l.code" :title="l.name" :active="l.code === locale" @click="setLocale(l.code)" />
      </v-list>
    </v-menu>
    <v-menu>
      <template #activator="{ props }">
        <button v-bind="props" type="button" data-testid="user-menu" class="user mr-2 mr-sm-4">
          <span class="avatar" aria-hidden="true">{{ initials }}</span>
          <span class="user-txt flex-column text-left">
            <b>{{ app.user?.full_name }}</b>
            <small>{{ $t(`role.${app.user?.role}`) }}</small>
          </span>
          <v-icon icon="mdi-chevron-down" size="16" class="muted" />
        </button>
      </template>
      <v-list density="compact" min-width="200">
        <v-list-item prepend-icon="mdi-book-open-page-variant-outline" :title="$t('nav.manual')" to="/help" />
        <v-list-item prepend-icon="mdi-key-outline" :title="$t('auth.changePassword')" @click="pw.show = true" />
        <v-list-item prepend-icon="mdi-logout" :title="$t('auth.logout')" data-testid="sign-out" @click="signOut()" />
      </v-list>
    </v-menu>
  </v-app-bar>

  <v-main>
    <router-view :key="viewKey" />
  </v-main>

  <v-dialog v-model="pw.show" max-width="400">
    <v-card>
      <v-card-title class="text-subtitle-1 font-weight-bold pt-4">{{ $t('auth.changePassword') }}</v-card-title>
      <v-card-text class="d-flex flex-column ga-3">
        <v-text-field v-model="pw.current" :label="$t('auth.currentPassword')" type="password" autocomplete="current-password" />
        <v-text-field v-model="pw.next" :label="$t('auth.newPassword')" type="password" autocomplete="new-password" :hint="$t('auth.passwordHint')" persistent-hint />
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="pw.show = false">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" :loading="pw.busy" :disabled="!pw.current || pw.next.length < 8" @click="changePassword">{{ $t('c.save') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.user-txt { display: flex; }
@media (max-width: 599px) { .user-txt { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; } } /* มือถือ: ชื่อ+บทบาทยังเป็นชื่อปุ่มให้ screen reader */
.side { background: var(--c-side) !important; border-right: 1px solid var(--c-side-border) !important; color: var(--c-side-text); }
.side :deep(.v-navigation-drawer__content) { scrollbar-width: thin; scrollbar-color: var(--c-side-scroll) transparent; }
.brand:focus-visible, .top-brand:focus-visible { outline: 2px solid var(--c-focus); outline-offset: -2px; border-radius: var(--r-sm); }
.brand { text-decoration: none; display: flex; align-items: center; gap: var(--sp-3); padding: 0 var(--sp-4); height: 68px; border-bottom: 1px solid var(--c-side-border); }
.is-rail .brand { padding: 0; justify-content: center; }
.brand-mark { width: 44px; height: 44px; padding: 2px; }
.brand-txt { min-width: 0; }
.brand-name { font-weight: 800; font-size: 16px; line-height: 1.15; color: var(--c-side-text); }
.brand-name .r { color: var(--c-side-accent); }
.brand-sub { font-size: 12px; color: var(--c-side-faint); line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nav { display: flex; flex-direction: column; gap: 2px; padding: var(--sp-2) var(--sp-3) var(--sp-4); }
.is-rail .nav { padding: var(--sp-2) var(--sp-2) var(--sp-4); }
.nav-group { font-size: 12px; font-weight: 600; color: var(--c-side-faint); padding: var(--sp-4) var(--sp-3) var(--sp-1); }
.nav-sep { height: 1px; background: var(--c-side-border); margin: var(--sp-2) var(--sp-2); }
.nav-item { position: relative; display: flex; align-items: center; gap: var(--sp-3); padding: 9px var(--sp-3); border-radius: var(--r-sm); color: var(--c-side-muted); text-decoration: none; font-size: var(--fs-sm); transition: background 0.12s, color 0.12s; }
.nav-n { margin-left: auto; min-width: 22px; height: 20px; padding: 0 6px; border-radius: 999px; background: var(--c-primary-fill); color: #fff; font-size: 12px; font-weight: 700; line-height: 20px; text-align: center; font-variant-numeric: tabular-nums; flex-shrink: 0; }
.is-rail .nav-n, .menu-btn .nav-n { position: absolute; top: 2px; right: 4px; min-width: 18px; height: 18px; padding: 0 4px; line-height: 18px; }
.is-rail .nav-item { justify-content: center; padding: 10px 0; }
.nav-item:hover { background: var(--c-side-hover); color: var(--c-side-text); }
/* เมนูที่เลือก: พื้นเทาอ่อน + แถบแดงซ้าย + ไอคอนแดง (แดงใช้น้อย ไม่ระบายทั้งแถบ) */
.nav-item.on { background: var(--c-side-active); color: var(--c-side-text); font-weight: 700; }
.nav-item.on::before { content: ''; position: absolute; left: -12px; top: 8px; bottom: 8px; width: 3px; border-radius: 0 3px 3px 0; background: var(--c-primary-fill); }
.is-rail .nav-item.on::before { left: -8px; }
.nav-item.on .v-icon { color: var(--c-side-accent); }
.nav-item:focus-visible { outline: 2px solid var(--c-side-accent); outline-offset: 1px; }
.rail-btn { display: flex; align-items: center; gap: var(--sp-3); width: 100%; padding: var(--sp-3) var(--sp-5); border-top: 1px solid var(--c-side-border); color: var(--c-side-faint); font-size: var(--fs-xs); }
.is-rail .rail-btn { justify-content: center; padding: var(--sp-3) 0; }
.rail-btn:hover { color: var(--c-side-text); background: var(--c-side-hover); }
.top-brand { display: inline-flex; margin-left: 2px; }
.top-brand .tk-logo { width: 38px; height: 38px; padding: 2px; }
.min-w-0 { min-width: 0; }
.topbar { background: var(--c-bg) !important; border-bottom: 1px solid var(--c-border) !important; }
.rates, .test-chip { flex: none; white-space: nowrap; }
.top-search { flex: 0 1 auto; } /* จอแคบ: ช่องค้นหาหดก่อน ไม่ทับป้าย/เรต */
.rates { margin-left: var(--sp-3); gap: var(--sp-4); font-size: var(--fs-xs); color: var(--c-muted); margin-right: var(--sp-3); font-variant-numeric: tabular-nums; }
.rates b { color: var(--c-text); font-weight: 600; }
.user { flex: none; white-space: nowrap; display: flex; align-items: center; gap: var(--sp-2); padding: 4px 8px; border-radius: var(--r-sm); }
.user:hover { background: var(--c-hover); }
/* จอ 320–380px: ปุ่มผู้ใช้เคยเกินขอบขวา 8px → ซ่อนลูกศร ลดระยะ */
@media (max-width: 380px) { .user { padding: 4px; margin-right: 4px !important; } .user .v-icon { display: none; } .lang-btn { margin-left: 0 !important; margin-right: 0 !important; } }
.user b { font-size: 13px; font-weight: 600; line-height: 1.2; }
.user small { font-size: 12px; color: var(--c-muted); line-height: 1.2; }
.avatar { width: 34px; height: 34px; border-radius: 50%; background: var(--c-steel-soft); color: var(--c-text); border: 1px solid var(--c-border-strong); display: grid; place-items: center; font-weight: 700; font-size: 13px; }
/* มือถือ: ป้ายชุดทดสอบเหลือไอคอน — ข้อความเคยดันเมนูผู้ใช้หลุดขอบขวา */
@media (max-width: 599px) {
  .test-chip { padding: 0; width: 20px; justify-content: center; background: none; }
  .top-search { gap: 4px !important; }
  .test-chip :deep(.v-chip__prepend) { margin: 0; }
  .test-t { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
}
/* จอ ≤420px (360): ปุ่มบนแถบไม่ทับกัน — ช่องค้นหาไม่ถูกบีบ, ปุ่มภาษาเหลือไอคอน (UX close-out T5) */
@media (max-width: 420px) {
  .top-search { flex-shrink: 0; margin-left: 4px !important; }
  .lang-btn { min-width: 40px !important; padding: 0 8px !important; margin: 0 !important; }
  .lang-btn .lang-t, .user .v-icon { display: none; }
  .user { padding: 4px; margin-right: 4px !important; }
  .lang-btn :deep(.v-btn__prepend) { margin: 0 !important; }
}
</style>
