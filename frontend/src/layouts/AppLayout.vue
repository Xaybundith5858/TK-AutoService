<script setup>
import { rateLabel } from '../utils/format';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useDisplay } from 'vuetify';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { setLocale, LOCALES } from '../i18n';
import api from '../api';

const app = useApp();
const router = useRouter();
const { mdAndUp } = useDisplay();
const { locale, t } = useI18n();
const drawer = ref(null);
const isTest = __APP_MODE__ === 'test';

const CUSTOMER_READ = ['customers.manage', 'sales.view', 'jobs.view', 'finance.view'];
const groups = [
  { items: [{ to: '/', icon: 'mdi-view-dashboard-outline', label: 'nav.dashboard' }] },
  { title: 'nav.gSales', items: [
    { to: '/sell', icon: 'mdi-cash-register', label: 'nav.sell', perms: ['sales.manage'] },
    { to: '/orders', icon: 'mdi-receipt-text-outline', label: 'nav.orders', perms: ['sales.view'] },
    { to: '/quotations', icon: 'mdi-file-document-outline', label: 'nav.quotations', perms: ['sales.view'] },
    { to: '/jobs', icon: 'mdi-wrench-outline', label: 'nav.jobs', perms: ['jobs.view', 'jobs.work'] },
    { to: '/customers', icon: 'mdi-account-group-outline', label: 'nav.customers', perms: CUSTOMER_READ },
  ] },
  { title: 'nav.gStock', items: [
    { to: '/products', icon: 'mdi-tag-outline', label: 'nav.products' },
    { to: '/stock', icon: 'mdi-warehouse', label: 'nav.stock', perms: ['stock.view'] },
    { to: '/purchases', icon: 'mdi-truck-delivery-outline', label: 'nav.purchases', perms: ['purchase.view'] },
  ] },
  { title: 'nav.gFinance', items: [
    { to: '/finance', icon: 'mdi-wallet-outline', label: 'nav.finance', perms: ['finance.view'] },
    { to: '/reports', icon: 'mdi-chart-box-outline', label: 'nav.reports', perms: ['reports.sales', 'stock.view'] },
  ] },
  { title: 'nav.gSystem', items: [
    { to: '/master', icon: 'mdi-database-outline', label: 'nav.master', perms: ['products.manage', 'suppliers.manage', 'stock.manage', 'finance.manage', 'purchase.view'] },
    { to: '/settings', icon: 'mdi-cog-outline', label: 'nav.settings', perms: ['settings.manage', 'rates.manage', 'users.manage'] },
  ] },
];
const visible = computed(() => groups
  .map((g) => ({ ...g, items: g.items.filter((i) => !i.perms || app.can(...i.perms)) }))
  .filter((g) => g.items.length));

function logout() {
  app.clear();
  router.push({ name: 'login' });
}

// เปลี่ยนรหัสผ่านตัวเอง
const pw = ref({ show: false, current: '', next: '', busy: false });
async function changePassword() {
  pw.value.busy = true;
  try {
    await api.post('/auth/password', { current_password: pw.value.current, new_password: pw.value.next });
    pw.value = { show: false, current: '', next: '', busy: false };
    app.ok(t('auth.passwordChanged'));
  } catch (e) { app.fail(e); pw.value.busy = false; }
}
</script>

<template>
  <v-navigation-drawer v-model="drawer" :permanent="mdAndUp" width="232" color="surface" border="e">
    <div class="brand">
      <div class="brand-mark">TK</div>
      <div>
        <div class="brand-name">TK Auto Service</div>
        <div class="brand-sub">{{ app.settings.shop_name }}</div>
      </div>
    </div>
    <v-list density="compact" nav class="px-2">
      <template v-for="(g, gi) in visible" :key="gi">
        <v-list-subheader v-if="g.title" class="nav-group">{{ $t(g.title) }}</v-list-subheader>
        <v-list-item
          v-for="i in g.items" :key="i.to" :to="i.to" :exact="i.to === '/'" :prepend-icon="i.icon" :title="$t(i.label)"
          rounded="md" color="primary" class="nav-item"
        />
      </template>
    </v-list>
  </v-navigation-drawer>

  <v-app-bar flat border="b" color="surface" height="56">
    <v-app-bar-nav-icon v-if="!mdAndUp" :aria-label="$t('nav.menu')" @click="drawer = !drawer" />
    <v-chip v-if="isTest" color="warning" class="ml-4" prepend-icon="mdi-flask-outline">{{ $t('c.testMode') }}</v-chip>
    <v-spacer />
    <div v-if="app.rates.LAK || app.rates.USD" class="rates muted d-none d-sm-flex">
      <span v-if="app.rates.LAK">{{ rateLabel('LAK', app.rates.LAK) }}</span>
      <span v-if="app.rates.USD">{{ rateLabel('USD', app.rates.USD) }}</span>
    </div>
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
        <v-btn v-bind="props" variant="text" prepend-icon="mdi-account-circle-outline" class="mr-2">
          <span class="d-none d-sm-inline">{{ app.user?.full_name }}</span>
        </v-btn>
      </template>
      <v-list density="compact" min-width="200">
        <v-list-item :title="app.user?.full_name" :subtitle="$t(`role.${app.user?.role}`)" />
        <v-divider />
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
.brand { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-4); height: 56px; border-bottom: 1px solid var(--c-border); }
.brand-mark {
  width: 32px; height: 32px; border-radius: var(--r-sm); background: var(--c-primary); color: #fff;
  display: grid; place-items: center; font-weight: 700; font-size: var(--fs-sm); border-bottom: 3px solid var(--c-accent);
}
.brand-name { font-weight: 700; font-size: var(--fs-sm); line-height: 1.2; }
.brand-sub { font-size: 11px; color: var(--c-muted); line-height: 1.3; max-width: 150px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nav-group { font-size: 11px; letter-spacing: 0.04em; text-transform: uppercase; color: var(--c-muted); min-height: 28px; margin-top: var(--sp-2); }
.nav-item { margin-bottom: 2px; }
.nav-item :deep(.v-list-item__prepend .v-icon) { opacity: 0.75; margin-inline-end: var(--sp-3); }
.nav-item :deep(.v-list-item__spacer) { width: var(--sp-3) !important; }
.rates { gap: var(--sp-4); font-size: var(--fs-xs); margin-right: var(--sp-3); font-variant-numeric: tabular-nums; }
</style>
