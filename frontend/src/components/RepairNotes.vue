<script setup>
// บันทึกของช่างระหว่างซ่อม (W-2): โน้ต / พบเพิ่ม (แจ้งฝ่ายขาย) / ชั่วโมงจริง · เพิ่มอย่างเดียว ใส่ผิดกดยกเลิก (ยังเห็นขีดฆ่า)
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { dateTime } from '../utils/format';
import FindingDialog from './FindingDialog.vue';

const props = defineProps({ job: { type: Object, required: true } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t } = useI18n();
const KIND = { work: ['mdi-note-text-outline', 'neutral'], finding: ['mdi-alert-circle-outline', 'warning'], hours: ['mdi-timer-outline', 'info'] };
const open = computed(() => !props.job.closed_at && !['delivered', 'cancelled'].includes(props.job.repair_status));
const approve = app.can('jobs.approve');
const canWrite = computed(() => open.value && (approve || (app.can('jobs.work') && props.job.technicians.some((x) => x.user_id === app.user.id))));
const labor = computed(() => (props.job.estimate_lines || []).filter((l) => l.line_type === 'labor' && l.status === 'approved'));
const notes = computed(() => [...(props.job.notes || [])].reverse());
const LIMIT = 5; // แสดงล่าสุดก่อน ที่เหลือกดดู
const all = ref(false);
const shown = computed(() => (all.value ? notes.value : notes.value.slice(0, LIMIT)));
const lineName = (id) => (props.job.estimate_lines || []).find((l) => l.id === id)?.description || '';
const cents = (h) => Math.round(Number(h) * 100);
const total = computed(() => notes.value.filter((n) => n.kind === 'hours' && !n.voided_at).reduce((a, n) => a + cents(n.hours), 0) / 100);

const busy = ref(false);
async function run(fn, msg) {
  busy.value = true;
  try { emit('changed', await fn()); app.ok(msg); return true; } catch (e) { app.fail(e); return false; } finally { busy.value = false; }
}
const dlg = ref({ show: false });
const findRef = ref(null); // พบปัญหา = แตะเลือกจากรายการ (T-2)
function add(kind) { dlg.value = { show: true, kind, text: '', hours: '', line: labor.value.length === 1 ? labor.value[0].id : null }; }
const hoursOk = computed(() => /^\d{1,2}(\.\d{1,2})?$/.test(dlg.value.hours || '') && Number(dlg.value.hours) > 0 && Number(dlg.value.hours) <= 24);
const valid = computed(() => (dlg.value.kind === 'hours' ? hoursOk.value && !!dlg.value.line : !!dlg.value.text?.trim()));
async function save() {
  const d = dlg.value;
  if (!valid.value || busy.value) return;
  const body = { kind: d.kind, text: d.text.trim() || undefined, ...(d.kind === 'hours' ? { hours: d.hours, estimate_line_id: d.line } : {}) };
  if (await run(() => api.post(`/jobs/${props.job.id}/notes`, body), t('ck.saved'))) dlg.value.show = false;
}
async function voidNote(n) {
  if (await app.confirm(t('jn.voidTitle'), n.kind === 'hours' ? `${n.hours} ${t('est.h')} · ${lineName(n.estimate_line_id)}` : n.text, true)) run(() => api.post(`/job-notes/${n.id}/void`), t('jn.voided'));
}
const toEstimate = (n) => run(() => api.post(`/job-notes/${n.id}/estimate`), t('ck.addedToEstimate', { n: n.text }));
</script>

<template>
  <section v-if="canWrite || notes.length" class="card card-pad" data-testid="job-notes">
    <div class="d-flex align-center ga-2 flex-wrap mb-2">
      <div class="section-title mb-0"><v-icon icon="mdi-notebook-edit-outline" size="18" class="muted" /> {{ $t('jn.title') }}</div>
      <span v-if="total" class="small muted">{{ $t('jn.total', { h: total }) }}</span>
      <v-spacer />
      <div v-if="canWrite" class="jn-btns">
        <v-btn variant="tonal" size="small" prepend-icon="mdi-note-plus-outline" @click="add('work')">{{ $t('jn.add.work') }}</v-btn>
        <v-btn v-if="job.started_at && labor.length" variant="tonal" size="small" prepend-icon="mdi-timer-outline" @click="add('hours')">{{ $t('jn.add.hours') }}</v-btn>
        <v-btn variant="tonal" color="warning" size="small" prepend-icon="mdi-alert-circle-outline" @click="findRef.open()">{{ $t('jn.add.finding') }}</v-btn>
      </div>
    </div>
    <div v-if="!notes.length" class="small muted">{{ $t('jn.empty') }}</div>
    <div v-for="n in shown" :key="n.id" class="jn" :class="{ off: n.voided_at }">
      <v-icon :icon="KIND[n.kind][0]" size="18" :class="KIND[n.kind][1] === 'neutral' ? 'muted' : `text-${KIND[n.kind][1]}`" />
      <div class="min0">
        <div class="jn-t">
          <template v-if="n.kind === 'hours'"><b class="tn">{{ n.hours }} {{ $t('est.h') }}</b> · {{ lineName(n.estimate_line_id) }}<template v-if="n.text"> — {{ n.text }}</template></template>
          <template v-else><b v-if="n.kind === 'finding'">{{ $t('jn.kind.finding') }}: </b>{{ n.text }}<span v-if="n.severity" class="chip ml-2" :class="n.severity === 'critical' ? 'tone-error' : 'tone-warning'">{{ $t(`ck.st.${n.severity}`) }}</span></template>
        </div>
        <div v-if="n.product" class="small muted">{{ $t('tw.suggestPart') }}: {{ n.product.name }} × {{ n.product_qty }}</div>
        <a v-if="n.photo_path" :href="n.photo_path" target="_blank" rel="noopener"><img class="jn-pic" :src="n.photo_path" :alt="$t('tw.photo')" loading="lazy"></a>
        <div class="small muted">{{ n.user?.full_name || '–' }} · {{ dateTime(n.created_at || n.createdAt) }}<template v-if="n.voided_at"> · {{ $t('jn.voided') }}</template></div>
      </div>
      <div class="jn-act">
        <template v-if="!n.voided_at && n.kind === 'finding'">
          <span v-if="n.estimate_line_id" class="small text-success"><v-icon icon="mdi-check" size="14" /> {{ $t('ck.inEstimate') }}</span>
          <v-btn v-else-if="open && app.can('jobs.manage')" variant="text" size="small" color="primary" prepend-icon="mdi-plus" :loading="busy" @click="toEstimate(n)">{{ $t('ck.toEstimate') }}</v-btn>
        </template>
        <v-btn v-if="open && !n.voided_at && !(n.kind === 'finding' && n.estimate_line_id) && (approve || n.user_id === app.user.id)" icon="mdi-close" size="small" variant="text" :aria-label="$t('jn.voidTitle')" :title="$t('jn.voidTitle')" @click="voidNote(n)" />
      </div>
    </div>
    <v-btn v-if="notes.length > LIMIT" variant="text" size="small" color="primary" class="mt-1" @click="all = !all">{{ all ? $t('jn.less') : $t('jn.more', { n: notes.length - LIMIT }) }}</v-btn>

    <FindingDialog ref="findRef" :job="job" @changed="emit('changed', $event)" />
    <v-dialog v-model="dlg.show" max-width="480">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t(`jn.add.${dlg.kind}`) }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <template v-if="dlg.kind === 'hours'">
            <v-select v-model="dlg.line" :items="labor" item-title="description" item-value="id" :label="$t('jn.line')" hide-details />
            <v-text-field v-model="dlg.hours" :label="$t('rc.actualHours')" :suffix="$t('est.h')" inputmode="decimal" placeholder="1.5" autofocus :error="!!dlg.hours && !hoursOk" :hint="$t('jn.hoursHint')" persistent-hint @keydown.enter="save" />
            <v-text-field v-model="dlg.text" :label="$t('c.note')" maxlength="1000" hide-details @keydown.enter="save" />
          </template>
          <v-textarea v-else v-model="dlg.text" :label="$t(`jn.kind.${dlg.kind}`)" rows="3" auto-grow maxlength="1000" autofocus />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="dlg.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :disabled="!valid" :loading="busy" @click="save">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<style scoped>
.min0 { min-width: 0; }
.small { font-size: var(--fs-xs); }
.tn { font-variant-numeric: tabular-nums; }
.jn { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--sp-2) var(--sp-3); align-items: start; padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); }
.jn-t { font-size: var(--fs-sm); overflow-wrap: anywhere; white-space: pre-line; }
.jn.off .jn-t { text-decoration: line-through; color: var(--c-muted); }
.jn-pic { width: 96px; height: 72px; object-fit: cover; border-radius: var(--r-sm); margin-top: var(--sp-1); display: block; }
.jn-btns { display: flex; gap: var(--sp-2); }
.jn-act { display: flex; align-items: center; gap: var(--sp-1); }
@media (max-width: 700px) {
  .jn-btns { width: 100%; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .jn-btns .v-btn { min-height: 40px; }
  .jn-act:has(.v-btn--variant-text.text-primary) { grid-column: 2 / -1; }
  .jn-act .v-btn { min-height: 40px; min-width: 40px; }
}
</style>
