<script setup>
// แจ้งเตือนงานซ่อมในระบบ (W-1): กระดิ่งบนแถบบน · ดึงใหม่ทุก 30 วินาทีเมื่อหน้าจอเปิดอยู่ · ข้อความแปลจาก type (nt.*)
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { since } from '../utils/repair';

const ICON = {
  assigned: ['mdi-account-wrench-outline', 'info'], inspection_done: ['mdi-clipboard-check-outline', 'warning'], diagnosis_done: ['mdi-stethoscope', 'warning'],
  customer_answered: ['mdi-account-check-outline', 'info'], deposit_needed: ['mdi-cash-clock', 'warning'], deposit_paid: ['mdi-cash-check', 'success'],
  deposit_waived: ['mdi-account-key-outline', 'warning'], finding: ['mdi-alert-circle-outline', 'warning'], parts_requested: ['mdi-package-variant', 'warning'],
  parts_issued: ['mdi-package-variant-closed-check', 'success'], parts_rejected: ['mdi-package-variant-remove', 'error'], qc_ready: ['mdi-shield-search', 'warning'],
  test_passed: ['mdi-car-cog', 'success'], qc_failed: ['mdi-shield-alert-outline', 'error'], qc_passed: ['mdi-shield-check-outline', 'success'], ready: ['mdi-car-key', 'success'],
  handover_approval: ['mdi-gavel', 'error'], handover_approved: ['mdi-account-check-outline', 'warning'], handover_refused: ['mdi-close-octagon-outline', 'error'],
};
const app = useApp();
const route = useRoute();
const router = useRouter();
const { t, te } = useI18n();
const show = ref(false);
const unread = ref(0);
const rows = ref([]);
const error = ref('');
const now = ref(Date.now());
const take = (r) => { app.todo = r.todo || 0; unread.value = r.unread; rows.value = r.rows; now.value = Date.now(); error.value = ''; readOpenJob(); };
let seq = 0;
async function load() {
  if (document.visibilityState === 'hidden') return;
  const mine = ++seq; // คำตอบเก่ามาช้ากว่า ไม่ทับเลขใหม่
  try { const r = await api.get('/notifications'); if (mine === seq) take(r); } catch (e) { error.value = app.errText(e); } // แสดงในกล่อง ไม่เด้งซ้ำทุก 30 วินาที
}
async function read(body) {
  try { take(await api.post('/notifications/read', body)); } catch (e) { app.fail(e); }
}
// เปิดหน้างานอยู่ = รู้เรื่องของงานนั้นแล้ว
function readOpenJob() {
  const id = Number(/^\/repairs\/(\d+)$/.exec(route.path)?.[1]);
  if (id && rows.value.some((x) => x.job_id === id && !x.read_at)) read({ job_id: id });
}
async function open(n) {
  show.value = false;
  if (!n.read_at) read({ ids: [n.id] });
  router.push(n.type === 'parts_requested' && app.can('stock.manage') ? '/stock?tab=requests' : `/repairs/${n.job_id}`);
}
const unsafe = (n) => n.type === 'finding' && n.data?.severity === 'critical'; // ห้ามขับ
const icon = (n) => (unsafe(n) ? ['mdi-car-off', 'error'] : ICON[n.type] || ['mdi-bell-outline', 'neutral']);
const text = (n) => (unsafe(n) ? t('nt.findingUnsafe') : te(`nt.${n.type}`) ? t(`nt.${n.type}`, n.data || {}) : n.type);
const sub = (n) => [n.data?.part ? `${n.data.part} × ${n.data.qty}` : '', n.data?.text || ''].filter(Boolean).join(' · ');
const badge = computed(() => (unread.value > 99 ? '99+' : String(unread.value)));
let timer;
let soon;
const onSaved = () => { clearTimeout(soon); soon = setTimeout(load, 400); };
const onVisible = () => { if (document.visibilityState === 'visible') load(); };
onMounted(() => { load(); timer = setInterval(load, 30000); document.addEventListener('visibilitychange', onVisible); window.addEventListener('tk:job-saved', onSaved); });
onBeforeUnmount(() => { clearInterval(timer); clearTimeout(soon); window.removeEventListener('tk:job-saved', onSaved); document.removeEventListener('visibilitychange', onVisible); });
watch(() => route.path, readOpenJob);
watch(show, (v) => { if (v) load(); });
</script>

<template>
  <v-menu v-model="show" :close-on-content-click="false" location="bottom end" offset="6">
    <template #activator="{ props }">
      <v-btn v-bind="props" icon variant="text" size="small" class="bell" data-testid="bell" :aria-label="unread ? $t('nt.bellN', { n: unread }) : $t('nt.bell')" :title="$t('nt.bell')">
        <v-icon :icon="unread ? 'mdi-bell' : 'mdi-bell-outline'" />
        <span v-if="unread" class="bell-n" data-testid="bell-count" aria-hidden="true">{{ badge }}</span>
      </v-btn>
    </template>
    <div class="nt-box card" data-testid="bell-list">
      <div class="nt-head">
        <b>{{ $t('nt.bell') }}</b><v-spacer />
        <v-btn v-if="unread" variant="text" size="small" color="primary" class="nt-all" @click="read({ all: true })">{{ $t('nt.readAll') }}</v-btn>
      </div>
      <div v-if="error" class="nt-empty text-error">{{ error }}</div>
      <div v-else-if="!rows.length" class="nt-empty muted">{{ $t('nt.empty') }}</div>
      <div class="nt-rows">
        <button v-for="n in rows" :key="n.id" type="button" class="nt-row" :class="{ new: !n.read_at }" @click="open(n)">
          <span class="ic-tile" :class="`tone-${icon(n)[1]}`"><v-icon :icon="icon(n)[0]" size="18" /></span>
          <span class="nt-txt">
            <span class="nt-t"><b>{{ n.data?.car || n.data?.number }}</b> {{ text(n) }}</span>
            <span v-if="sub(n)" class="nt-s">{{ sub(n) }}</span>
            <span class="nt-m">{{ n.data?.number }} · {{ since(t, n.created_at || n.createdAt, now) }}<template v-if="n.actor"> · {{ n.actor.full_name }}</template></span>
          </span>
          <span v-if="!n.read_at" class="nt-dot" :aria-label="$t('nt.new')" />
        </button>
      </div>
    </div>
  </v-menu>
</template>

<style scoped>
.bell { position: relative; }
.bell-n { position: absolute; top: 0; right: -2px; min-width: 18px; height: 18px; padding: 0 4px; border-radius: 999px; background: var(--c-primary-fill); color: #fff; font-size: 12px; font-weight: 700; line-height: 18px; text-align: center; font-variant-numeric: tabular-nums; }
.nt-box { width: min(380px, calc(100vw - 24px)); max-height: min(560px, calc(100vh - 90px)); display: flex; flex-direction: column; overflow: hidden; }
.nt-head { display: flex; align-items: center; min-height: 48px; padding: var(--sp-1) var(--sp-2) var(--sp-1) var(--sp-4); border-bottom: 1px solid var(--c-border); }
.nt-all { min-height: 40px; }
.nt-empty { padding: var(--sp-6) var(--sp-4); text-align: center; font-size: var(--fs-sm); }
.nt-rows { overflow-y: auto; overscroll-behavior: contain; }
.nt-row { display: flex; align-items: flex-start; gap: var(--sp-3); width: 100%; padding: var(--sp-3) var(--sp-4); text-align: left; border-bottom: 1px solid var(--c-border); color: var(--c-text); }
.nt-row:last-child { border-bottom: 0; }
.nt-row:hover { background: var(--c-hover); }
.nt-row:focus-visible { outline: 2px solid var(--c-focus); outline-offset: -2px; }
.nt-row.new { background: var(--c-surface-2); }
.nt-txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.nt-t { font-size: var(--fs-sm); line-height: 1.5; }
.nt-s { font-size: var(--fs-xs); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.nt-m { font-size: var(--fs-xs); color: var(--c-muted); }
.nt-dot { width: 9px; height: 9px; margin-top: 7px; border-radius: 50%; background: var(--c-primary-fill); flex-shrink: 0; }
</style>
