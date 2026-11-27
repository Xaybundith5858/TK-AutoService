<script setup>
import { LOGO_SMALL } from '../utils/brand';
import { lak } from '../utils/format';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useDisplay, useTheme } from 'vuetify';
import { THEME_KEY, applyThemeAttr } from '../plugins/vuetify';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { setLocale, LOCALES } from '../i18n';
import api, { setToken } from '../api';
import GlobalSearch from '../components/GlobalSearch.vue';
import HelpButton from '../components/help/HelpButton.vue';

const app = useApp();
const router = useRouter();
const { mdAndUp } = useDisplay();
const { locale, t } = useI18n();
const drawer = ref(null);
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
    { to: '/repairs', icon: 'mdi-car-wrench', label: 'nav.repairs', perms: ['jobs.view', 'jobs.work'] },
  ] },
  { title: 'nav.gStock', items: [
    { to: '/products', icon: 'mdi-tag-outline', label: 'nav.products' },
    { to: '/stock', icon: 'mdi-warehouse', label: 'nav.stock', perms: ['stock.view'] },
    { to: '/purchases', icon: 'mdi-truck-delivery-outline', label: 'nav.purchases', perms: ['purchase.view'] },
  ] },
  { title: 'nav.gFinance', items: [
    { to: '/finance', icon: 'mdi-wallet-outline', label: 'nav.finance', perms: ['finance.view'] },
    { to: '/reports', icon: 'mdi-chart-box-outline', label: 'nav.reports', perms: ['reports.sales', 'stock.view'] },
    { to: '/accountant-pack', icon: 'mdi-folder-zip-outline', label: 'nav.accountantPack', perms: ['reports.finance'] },
  ] },
  { title: 'nav.gSystem', items: [
    { to: '/master', icon: 'mdi-database-outline', label: 'nav.master', perms: ['products.manage', 'suppliers.manage', 'stock.manage', 'finance.manage', 'purchase.view'] },
    { to: '/settings', icon: 'mdi-cog-outline', label: 'nav.settings', perms: ['settings.manage', 'rates.manage', 'users.manage'] },
  ] },
];
const allTo = groups.flatMap((g) => g.items.map((i) => i.to));
const isOn = (to, path) => {
  if (to === '/') return path === '/';
  const hit = (x) => x !== '/' && (path === x || path.startsWith(`${x}/`));
  return hit(to) && !allTo.some((x) => x.length > to.length && hit(x));
};
const visible = computed(() => groups
  .map((g) => ({ ...g, items: g.items.filter((i) => !i.perms || app.can(...i.perms)) }))
  .filter((g) => g.items.length));

const initials = computed(() => (app.user?.full_name || app.user?.username || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());

function logout() {
  app.clear();
  router.push({ name: 'login' });
}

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
  <v-navigation-drawer v-model="drawer" :permanent="mdAndUp" width="244" class="side" border="0">
    <div class="brand">
      <img class="brand-mark" :src="LOGO_SMALL" alt="TK Offroad" width="40" height="40" />
      <div class="brand-txt">
        <div class="brand-name">TK Auto Service</div>
        <div class="brand-sub">{{ app.settings.shop_name }}</div>
      </div>
    </div>
    <nav class="nav">
      <template v-for="(g, gi) in visible" :key="gi">
        <div v-if="g.title" class="nav-group">{{ $t(g.title) }}</div>
        <router-link v-for="i in g.items" :key="i.to" :to="i.to" class="nav-item" :class="{ on: isOn(i.to, $route.path) }">
          <v-icon :icon="i.icon" size="20" /><span>{{ $t(i.label) }}</span>
        </router-link>
      </template>
    </nav>
  </v-navigation-drawer>

  <v-app-bar flat height="60" class="topbar">
    <v-app-bar-nav-icon v-if="!mdAndUp" :aria-label="$t('nav.menu')" @click="drawer = !drawer" />
    <div class="ml-4 d-flex align-center ga-3">
      <GlobalSearch />
      <v-chip v-if="isTest" color="warning" prepend-icon="mdi-flask-outline">{{ $t('c.testMode') }}</v-chip>
    </div>
    <v-spacer />
    <div v-if="app.rates.LAK || app.rates.USD" class="rates d-none d-lg-flex">
      <span v-if="app.rates.LAK">1 THB = <b>{{ lak(app.rates.LAK) }}</b> LAK</span>
      <span v-if="app.rates.USD">1 USD = <b>{{ Number(app.rates.USD).toFixed(2) }}</b> THB</span>
    </div>
    <HelpButton />
    <v-btn
      :icon="isDark ? 'mdi-weather-sunny' : 'mdi-weather-night'" variant="text" size="small"
      :aria-label="$t(isDark ? 'c.themeLight' : 'c.themeDark')" :title="$t(isDark ? 'c.themeLight' : 'c.themeDark')" @click="toggleTheme"
    />
    <v-menu>
      <template #activator="{ props }">
        <v-btn v-bind="props" variant="text" prepend-icon="mdi-translate" class="mx-1">{{ LOCALES.find((l) => l.code === locale)?.short }}</v-btn>
      </template>
      <v-list density="compact">
        <v-list-item v-for="l in LOCALES" :key="l.code" :title="l.name" :active="l.code === locale" @click="setLocale(l.code)" />
      </v-list>
    </v-menu>
    <v-menu>
      <template #activator="{ props }">
        <button v-bind="props" type="button" class="user mr-4">
          <span class="avatar">{{ initials }}</span>
          <span class="d-none d-sm-flex flex-column text-left">
            <b>{{ app.user?.full_name }}</b>
            <small>{{ $t(`role.${app.user?.role}`) }}</small>
          </span>
          <v-icon icon="mdi-chevron-down" size="16" class="muted" />
        </button>
      </template>
      <v-list density="compact" min-width="200">
        <v-list-item prepend-icon="mdi-book-open-page-variant-outline" :title="$t('nav.manual')" to="/help" />
        <v-list-item prepend-icon="mdi-key-outline" :title="$t('auth.changePassword')" @click="pw.show = true" />
        <v-list-item prepend-icon="mdi-logout" :title="$t('auth.logout')" @click="logout" />
      </v-list>
    </v-menu>
  </v-app-bar>

  <v-main>
    <router-view :key="$route.fullPath" />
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
.side { background: var(--c-side) !important; border-right: 1px solid var(--c-border) !important; }
.brand { display: flex; align-items: center; gap: var(--sp-3); padding: 0 var(--sp-5); height: 60px; }
.brand-mark { width: 40px; height: 40px; object-fit: contain; flex-shrink: 0; }
.brand-txt { min-width: 0; }
.brand-name { font-weight: 700; font-size: 15px; line-height: 1.2; color: var(--c-text); }
.brand-sub { font-size: 12px; color: var(--c-faint); line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nav { display: flex; flex-direction: column; gap: 2px; padding: var(--sp-2) var(--sp-3) var(--sp-6); }
.nav-group { font-size: 12.5px; font-weight: 600; color: var(--c-faint); padding: var(--sp-4) var(--sp-3) var(--sp-1); }
.nav-item { display: flex; align-items: center; gap: var(--sp-3); padding: 9px var(--sp-3); border-radius: var(--r-sm); color: var(--c-muted); text-decoration: none; font-size: var(--fs-sm); transition: background 0.15s, color 0.15s; }
.nav-item:hover { background: var(--c-hover); color: var(--c-text); }
.nav-item.on { background: var(--c-primary-fill); color: var(--c-on-primary); font-weight: 600; }
.nav-item:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 1px; }
.topbar { background: var(--c-bg) !important; border-bottom: 1px solid var(--c-border) !important; }
.rates { gap: var(--sp-4); font-size: var(--fs-xs); color: var(--c-muted); margin-right: var(--sp-3); font-variant-numeric: tabular-nums; }
.rates b { color: var(--c-text); font-weight: 600; }
.user { display: flex; align-items: center; gap: var(--sp-2); padding: 4px 8px; border-radius: var(--r-sm); }
.user:hover { background: var(--c-hover); }
.user b { font-size: 13px; font-weight: 600; line-height: 1.2; }
.user small { font-size: 12px; color: var(--c-muted); line-height: 1.2; }
.avatar { width: 34px; height: 34px; border-radius: 50%; background: var(--c-navy-soft); color: var(--c-navy); display: grid; place-items: center; font-weight: 700; font-size: 13px; }
</style>
