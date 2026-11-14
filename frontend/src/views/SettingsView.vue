<script setup>
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { lak, date, dateTime, today } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import CrudTable from '../components/CrudTable.vue';
import ListTable from '../components/ListTable.vue';
import MoneyInput from '../components/MoneyInput.vue';

const app = useApp();
const { t } = useI18n();
const tabs = [
  { key: 'rates', perm: app.can('rates.manage') }, { key: 'shop', perm: app.can('settings.manage') },
  { key: 'users', perm: app.can('users.manage') }, { key: 'audit', perm: app.can('users.manage') },
].filter((x) => x.perm);
const tab = ref(tabs[0]?.key);

// ----- เรต -----
const rateTable = ref(null);
const rate = ref({ rate_date: today(), USD: null, THB: null, busy: false });
onMounted(() => { rate.value.USD = app.rates.USD ? String(Number(app.rates.USD)) : null; rate.value.THB = app.rates.THB ? String(Number(app.rates.THB)) : null; });
async function saveRates() {
  rate.value.busy = true;
  try {
    for (const c of ['USD', 'THB']) if (rate.value[c]) await api.post('/rates', { currency: c, rate: rate.value[c], rate_date: rate.value.rate_date });
    await app.loadMeta(); app.ok(); rateTable.value?.reload();
  } catch (e) { app.fail(e); } finally { rate.value.busy = false; }
}
const rateHeaders = computed(() => [{ key: 'rate_date', title: t('c.date') }, { key: 'currency', title: t('c.currency') }, { key: 'rate', title: t('set.rateLak'), align: 'end' }]);

// ----- ร้าน -----
const shop = ref({ ...app.settings, busy: false });
async function saveShop() {
  shop.value.busy = true;
  try {
    const { shop_name, shop_address, shop_phone, shop_tax_id, vat_enabled, vat_rate } = shop.value;
    await api.put('/settings', { shop_name, shop_address, shop_phone, shop_tax_id, vat_enabled, vat_rate });
    await app.loadMeta(); app.ok();
  } catch (e) { app.fail(e); } finally { shop.value.busy = false; }
}

// ----- ผู้ใช้ -----
const roleOptions = computed(() => (app.meta?.roles || []).map((r) => ({ value: r, title: t(`role.${r}`) })));
const userHeaders = computed(() => [
  { key: 'username', title: t('auth.username') }, { key: 'full_name', title: t('c.name') }, { key: 'role', title: t('set.role') },
  { key: 'phone', title: t('c.phone') }, { key: 'is_active', title: t('c.status') },
]);
const userFields = computed(() => [
  { key: 'username', label: t('auth.username'), required: true, hint: t('set.usernameHint') }, { key: 'full_name', label: t('c.name'), required: true },
  { key: 'role', label: t('set.role'), type: 'select', required: true, options: roleOptions.value }, { key: 'phone', label: t('c.phone') },
  { key: 'password', label: t('auth.password'), type: 'password', hint: t('set.passwordHint') }, { key: 'is_active', label: t('c.active'), type: 'switch', default: true },
]);
const cleanUser = (body, row) => { const b = { ...body }; if (!b.password) delete b.password; if (row) delete b.username; return b; };

const auditHeaders = computed(() => [
  { key: 'created_at', title: t('c.date') }, { key: 'user', title: t('c.by'), sortable: false }, { key: 'action', title: t('set.action') },
  { key: 'entity', title: t('set.entity') }, { key: 'detail', title: t('set.detail'), sortable: false },
]);
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.settings')" />
    <v-tabs v-model="tab" class="mb-4" show-arrows>
      <v-tab v-for="x in tabs" :key="x.key" :value="x.key">{{ $t(`set.${x.key}`) }}</v-tab>
    </v-tabs>

    <template v-if="tab === 'rates'">
      <div class="card card-pad mb-4 narrow">
        <div class="section-title">{{ $t('set.setRate') }}</div>
        <div class="text-caption muted mb-3">{{ $t('set.rateHint') }}</div>
        <div class="rate-row">
          <v-text-field v-model="rate.rate_date" type="date" :label="$t('c.date')" />
          <MoneyInput v-model="rate.USD" :decimals="4" label="1 USD" suffix="LAK" />
          <MoneyInput v-model="rate.THB" :decimals="4" label="1 THB" suffix="LAK" />
          <v-btn variant="flat" color="primary" :loading="rate.busy" :disabled="!rate.USD && !rate.THB" height="40" @click="saveRates">{{ $t('c.save') }}</v-btn>
        </div>
      </div>
      <ListTable ref="rateTable" endpoint="/rates" :headers="rateHeaders" :searchable="false" class="narrow">
        <template #item.rate_date="{ item }">{{ date(item.rate_date) }}</template>
        <template #item.rate="{ item }"><span class="num">{{ lak(Number(item.rate)) }}</span></template>
      </ListTable>
    </template>

    <div v-else-if="tab === 'shop'" class="card card-pad narrow">
      <div class="section-title">{{ $t('set.shopInfo') }}</div>
      <div class="d-flex flex-column ga-3">
        <v-text-field v-model="shop.shop_name" :label="$t('set.shopName')" />
        <v-textarea v-model="shop.shop_address" :label="$t('c.address')" />
        <v-text-field v-model="shop.shop_phone" :label="$t('c.phone')" />
        <v-text-field v-model="shop.shop_tax_id" :label="$t('doc.taxId')" />
      </div>
      <div class="section-title mt-6">VAT</div>
      <div class="d-flex align-center ga-4 flex-wrap">
        <v-switch v-model="shop.vat_enabled" :label="$t('set.vatEnabled')" />
        <v-text-field v-model.number="shop.vat_rate" type="number" :label="$t('set.vatRate')" suffix="%" style="max-width: 140px" :disabled="!shop.vat_enabled" />
      </div>
      <div class="text-caption muted mt-1">{{ $t('set.vatHint') }}</div>
      <div class="d-flex justify-end mt-4"><v-btn variant="flat" color="primary" :loading="shop.busy" @click="saveShop">{{ $t('c.save') }}</v-btn></div>
    </div>

    <CrudTable v-else-if="tab === 'users'" endpoint="/users" :headers="userHeaders" :fields="userFields" can-write :add-text="$t('set.addUser')" :transform="cleanUser">
      <template #item.role="{ item }">{{ $t(`role.${item.role}`) }}</template>
    </CrudTable>

    <ListTable v-else-if="tab === 'audit'" endpoint="/audit-logs" :headers="auditHeaders" :searchable="false">
      <template #item.created_at="{ item }">{{ dateTime(item.createdAt) }}</template>
      <template #item.user="{ item }">{{ item.user?.full_name || '–' }}</template>
      <template #item.detail="{ item }"><span class="text-caption muted detail">{{ item.detail ? JSON.stringify(item.detail) : '' }}</span></template>
    </ListTable>
  </div>
</template>

<style scoped>
.narrow { max-width: 760px; }
.rate-row { display: grid; grid-template-columns: 170px 1fr 1fr auto; gap: var(--sp-3); align-items: start; }
@media (max-width: 700px) { .rate-row { grid-template-columns: 1fr 1fr; } }
.detail { display: inline-block; max-width: 420px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; }
</style>
