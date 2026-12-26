<script setup>
// คำขอเบิกอะไหล่ (W-3): ใช้ทั้งหน้างานซ่อมและคิวในหน้าสาง · คลังจ่าย/ไม่จ่าย · ผู้ขอยกเลิกเอง — server ตรวจซ้ำทุกปุ่ม
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { dateTime, num } from '../utils/format';

// rows: { id, name, sku, qty, status, requester, on_hand, job? … } · jobWarehouse(row) = คลังที่งานนี้เบิกไปแล้ว (ต้องคลังเดียวกัน)
const props = defineProps({ rows: { type: Array, required: true }, warehouses: { type: Array, default: () => [] } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t } = useI18n();
const store = app.can('stock.manage') || app.can('jobs.approve');
const TONE = { requested: 'warning', issued: 'success', partially_returned: 'info', returned: 'neutral', consumed: 'neutral', rejected: 'error', cancelled: 'neutral' };
const dlg = ref({ show: false, busy: false });
const openDlg = (row, mode) => { dlg.value = { show: true, busy: false, row, mode, qty: String(mode === 'issue' && row.on_hand != null ? Math.max(1, Math.min(row.qty, row.on_hand)) : row.qty), reason: '', warehouse_id: null }; };
const qtyOk = computed(() => /^\d+$/.test(dlg.value.qty || '') && Number(dlg.value.qty) >= 1 && Number(dlg.value.qty) <= (dlg.value.row?.qty || 0));
const valid = computed(() => (dlg.value.mode === 'issue' ? qtyOk.value : !!dlg.value.reason.trim()));
async function send(url, body, msg) {
  dlg.value.busy = true;
  try { emit('changed', await api.post(url, body)); dlg.value.show = false; app.ok(msg); } catch (e) { app.fail(e); } finally { dlg.value.busy = false; }
}
function save() {
  const d = dlg.value;
  if (!valid.value || d.busy) return;
  if (d.mode === 'issue') send(`/part-requests/${d.row.id}/issue`, { qty: Number(d.qty), warehouse_id: d.warehouse_id || undefined }, t('pr.issuedOk', { d: d.row.name, n: d.qty }));
  else send(`/part-requests/${d.row.id}/decline`, { reason: d.reason.trim() }, t('pr.declinedOk'));
}
async function cancelOwn(r) {
  if (await app.confirm(t('pr.cancelTitle'), `${r.name} × ${r.qty}`)) send(`/part-requests/${r.id}/decline`, {}, t('pr.cancelledOk'));
}
</script>

<template>
  <div>
    <div v-for="r in rows" :key="r.id" class="pr" data-testid="part-request">
      <div class="min0">
        <div class="pr-n">{{ r.name }} <b class="tn">× {{ num(r.qty) }}</b></div>
        <div class="small muted">
          <template v-if="r.job"><router-link :to="`/repairs/${r.job.id}`" class="tap-link">{{ r.job.vehicle?.plate || r.job.number }} · {{ r.job.number }}</router-link> · </template>
          <template v-if="r.sku">{{ r.sku }} · </template>{{ $t('pr.by', { n: r.requester?.full_name || '–' }) }} · {{ dateTime(r.created_at || r.createdAt) }}
        </div>
        <div v-if="r.note" class="small">{{ r.note }}</div>
        <div v-if="r.issuer" class="small muted">{{ $t('pr.issuedBy', { q: r.issued_qty, n: r.issuer.full_name }) }} · {{ dateTime(r.issued_at) }}<template v-if="r.returned_qty"> · {{ $t('pr.returnedBy', { q: r.returned_qty, n: r.returner?.full_name || '–' }) }}</template></div>
        <div v-if="r.reason" class="small" :class="r.status === 'rejected' ? 'text-error' : 'muted'">{{ $t('c.reason') }}: {{ r.reason }}<template v-if="r.handler"> · {{ r.handler.full_name }}</template></div>
        <div v-if="r.status === 'requested' && r.on_hand != null" class="small" :class="r.on_hand < r.qty ? 'text-error' : 'muted'">{{ $t('rc.onHand', { n: num(r.on_hand) }) }}</div>
      </div>
      <div class="pr-act">
        <span class="chip" :class="`tone-${TONE[r.status]}`">{{ $t(`pr.st.${r.status}`) }}</span>
        <template v-if="r.status === 'requested'">
          <template v-if="store">
            <v-btn variant="text" size="small" @click="openDlg(r, 'decline')">{{ $t('pr.decline') }}</v-btn>
            <v-btn variant="flat" color="primary" size="small" prepend-icon="mdi-tray-arrow-up" :disabled="r.on_hand === 0" @click="openDlg(r, 'issue')">{{ $t('pr.issue') }}</v-btn>
          </template>
          <v-btn v-else-if="r.requested_by === app.user.id" variant="text" size="small" @click="cancelOwn(r)">{{ $t('pr.cancel') }}</v-btn>
        </template>
      </div>
    </div>

    <v-dialog v-model="dlg.show" max-width="440">
      <v-card v-if="dlg.row">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t(dlg.mode === 'issue' ? 'pr.issueTitle' : 'pr.declineTitle') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <div><b>{{ dlg.row.name }}</b><div class="small muted">{{ $t('pr.asked', { n: dlg.row.qty }) }} · {{ dlg.row.requester?.full_name }}</div></div>
          <template v-if="dlg.mode === 'issue'">
            <v-text-field v-model="dlg.qty" :label="$t('c.qty')" inputmode="numeric" :error="!qtyOk" :hint="$t('pr.partHint')" persistent-hint autofocus @keydown.enter="save" />
            <v-select v-if="warehouses.length > 1" v-model="dlg.warehouse_id" :items="warehouses" item-title="name" item-value="id" :label="$t('stock.warehouse')" clearable hide-details />
          </template>
          <v-text-field v-else v-model="dlg.reason" :label="$t('c.reason')" maxlength="255" autofocus hide-details @keydown.enter="save" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="dlg.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!valid" :loading="dlg.busy" @click="save">{{ $t(dlg.mode === 'issue' ? 'pr.issue' : 'pr.decline') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.min0 { min-width: 0; }
.small { font-size: var(--fs-xs); line-height: 1.6; overflow-wrap: anywhere; }
.tn { font-variant-numeric: tabular-nums; white-space: nowrap; }
.pr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--sp-2) var(--sp-3); align-items: center; padding: var(--sp-3) 0; border-top: 1px solid var(--c-border); }
.pr:first-child { border-top: 0; }
.chip { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.pr-n { font-size: var(--fs-sm); font-weight: 500; overflow-wrap: anywhere; }
.pr-act { display: flex; align-items: center; justify-content: flex-end; gap: var(--sp-2); }
@media (max-width: 700px) { .pr { grid-template-columns: minmax(0, 1fr); } .pr-act .chip { margin-right: auto; } .pr-act .v-btn { min-height: 40px; } }
</style>
