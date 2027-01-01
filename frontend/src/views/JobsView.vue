<script setup>
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { syncQuery } from '../utils/routeQuery';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { dateTime, date, num } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import ListTable from '../components/ListTable.vue';
import StatStrip from '../components/StatStrip.vue';
import StatusChip from '../components/StatusChip.vue';
import DateField from '../components/DateField.vue';

const app = useApp();
const router = useRouter();
const { t } = useI18n();
const tab = ref('jobs');
const status = ref(null);
// ขั้นใบงานติดตั้ง (C98) · ข้อมูลเก่าย้ายแล้วใน migration 035
const STATES = ['scheduled', 'in_progress', 'paused', 'qc', 'ready', 'delivered', 'cancelled'];
const overdue = ref(false); // ผ่านวันนัดแล้วแต่ยังไม่จบ
const from = ref('');
const to = ref('');
syncQuery({ status: [status, STATES], overdue: [overdue, 'bool'], from, to });
const params = computed(() => ({ job_type: 'install', install_status: overdue.value ? undefined : status.value, overdue: overdue.value ? '1' : undefined, from: from.value, to: to.value }));
const headers = computed(() => [
  { key: 'number', title: t('c.docNo') }, { key: 'scheduled_at', title: t('job.scheduledAt') },
  { key: 'customer', title: t('c.customer'), sortable: false }, { key: 'vehicle', title: t('c.vehicle'), sortable: false },
  { key: 'technicians', title: t('job.technicians'), sortable: false }, { key: 'status', title: t('c.status') },
]);
const wHeaders = computed(() => [
  { key: 'description', title: t('c.item') }, { key: 'customer', title: t('c.customer'), sortable: false },
  { key: 'vehicle', title: t('c.vehicle'), sortable: false }, { key: 'job', title: t('nav.jobs'), sortable: false },
  { key: 'start_date', title: t('job.warrantyStart') }, { key: 'end_date', title: t('job.warrantyEnd') },
]);
const veh = (v) => (v ? [v.brand, v.model, v.plate].filter(Boolean).join(' ') : '–');
const expired = (w) => !!w.end_date && w.end_date < new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const stats = computed(() => [
  { key: 'overdue', label: t('job.overdue'), icon: 'mdi-alarm', tone: 'error', endpoint: '/jobs', params: { job_type: 'install', overdue: '1' }, filter: { overdue: true } },
  ...['scheduled', 'in_progress', 'qc', 'ready', 'delivered'].map((st, i) => ({
    key: st, label: t(`st.${st}`), icon: ['mdi-calendar-clock', 'mdi-progress-wrench', 'mdi-clipboard-check-outline', 'mdi-car-key', 'mdi-check-circle-outline'][i],
    tone: ['info', 'warning', 'info', 'success', 'neutral'][i], endpoint: '/jobs', params: { job_type: 'install', install_status: st }, filter: { status: st },
  })),
]);
// ป้ายตัวกรองที่ใช้อยู่
const active = computed(() => [
  overdue.value && { key: 'overdue', label: t('job.overdue'), clear: () => { overdue.value = false; } },
  status.value && { key: 'status', label: `${t('c.status')}: ${t(`st.${status.value}`)}`, clear: () => { status.value = null; } },
  from.value && { key: 'from', label: `${t('c.from')} ${date(from.value)}`, clear: () => { from.value = ''; } },
  to.value && { key: 'to', label: `${t('c.to')} ${date(to.value)}`, clear: () => { to.value = ''; } },
].filter(Boolean));
function pick(i) { overdue.value = !!i?.filter.overdue; status.value = i?.filter.status || null; }
watch(status, (v) => { if (v) overdue.value = false; });
// วันที่ตามเวลาลาว (+07:00) · งานที่ยังไม่จบและนัดก่อนวันนี้ = เกินกำหนด
const todayLa = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const lateDays = (j) => {
  if (!['scheduled', 'in_progress'].includes(j.status) || !j.scheduled_at) return 0;
  const d = new Date(new Date(j.scheduled_at).getTime() + 7 * 3600e3).toISOString().slice(0, 10);
  return Math.max(0, Math.round((Date.parse(todayLa()) - Date.parse(d)) / 86400000));
};
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.jobs')">
      <v-btn variant="flat" v-if="app.can('jobs.manage')" color="primary" prepend-icon="mdi-plus" to="/jobs/new">{{ $t('sale.newJob') }}</v-btn>
    </PageHeader>
    <v-tabs v-model="tab" class="mb-4">
      <v-tab value="jobs">{{ $t('nav.jobs') }}</v-tab>
      <v-tab value="warranties">{{ $t('job.warranties') }}</v-tab>
    </v-tabs>

    <StatStrip v-if="tab === 'jobs'" :items="stats" :active="overdue ? 'overdue' : status || ''" @pick="pick" />
    <ListTable v-if="tab === 'jobs'" endpoint="/jobs" :headers="headers" :params="params" :active="active" clickable @row="(r) => router.push(`/jobs/${r.id}`)">
      <template #filters>
        <v-select
          v-model="status" clearable :label="$t('c.status')" style="max-width: 180px"
          :items="STATES.map((v) => ({ value: v, title: $t(`st.${v}`) }))"
        />
        <DateField v-model="from" :label="$t('c.from')" style="max-width: 160px" />
        <DateField v-model="to" :label="$t('c.to')" style="max-width: 160px" />
      </template>
      <template #item.scheduled_at="{ item }">{{ dateTime(item.scheduled_at) }}</template>
      <template #item.customer="{ item }">{{ item.customer?.name || $t('c.walkIn') }}</template>
      <template #item.vehicle="{ item }">{{ veh(item.vehicle) }}</template>
      <template #item.technicians="{ item }">{{ item.technicians.map((x) => x.user?.full_name).join(', ') || '–' }}</template>
      <template #item.status="{ item }">
        <StatusChip :status="item.install_status || item.status" />
        <span v-if="item.waiting_parts" class="small text-warning ml-2"><v-icon icon="mdi-package-variant-remove" size="14" /> {{ $t('ij.waiting') }}</span>
        <span v-if="lateDays(item)" class="small text-error ml-2">{{ $t('job.lateBy', { n: lateDays(item) }) }}</span>
      </template>
    </ListTable>

    <ListTable v-else endpoint="/warranties" :headers="wHeaders">
      <template #item.customer="{ item }">{{ item.customer?.name || '–' }}</template>
      <template #item.vehicle="{ item }">{{ veh(item.vehicle) }}</template>
      <template #item.job="{ item }"><router-link class="link tap-link" :to="`/jobs/${item.job_id}`">{{ item.job?.number }}</router-link></template>
      <template #item.start_date="{ item }">{{ date(item.start_date) }}</template>
      <template #item.end_date="{ item }"><span :class="expired(item) ? 'muted' : 'text-success font-weight-medium'">{{ item.end_date ? date(item.end_date) : '' }}<template v-if="item.end_km != null">{{ item.end_date ? ' · ' : '' }}{{ num(item.end_km) }} km</template></span></template>
    </ListTable>
  </div>
</template>
