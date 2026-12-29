<script setup>
// รถห้ามขับ (C97): ขออนุญาต → ผู้จัดการตัดสิน → ลูกค้ารับทราบ + หลักฐาน → ส่งมอบได้ · server ตรวจทุกขั้น
// อนุญาตแล้วก็ยังห้ามขับ: ไม่ใช้สีเขียว/คำว่าปลอดภัย แถบแดงด้านบนยังอยู่
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { useDocLang } from '../utils/docLang';
import { dateTime, date, num } from '../utils/format';
import { plateOf, carOf } from '../utils/repair';
import PrintDoc from './PrintDoc.vue';
import DocLangToggle from './DocLangToggle.vue';
import DocShare from './DocShare.vue';

const props = defineProps({ job: { type: Object, required: true } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t } = useI18n();
const h = computed(() => props.job.handover || { state: 'none', rows: [] });
const rows = computed(() => h.value.rows || []);
const open = computed(() => h.value.required && !['delivered', 'cancelled'].includes(props.job.repair_status));
const boss = app.can('jobs.approve');
const front = boss || app.can('jobs.manage', 'sales.manage');
const state = computed(() => (h.value.ack ? 'ready' : h.value.state));
const TONE = { needed: 'warning', waiting: 'warning', approved: 'warning', refused: 'error', ready: 'info' };
const KIND_ICON = { requested: 'mdi-hand-extended-outline', approved: 'mdi-account-check-outline', refused: 'mdi-close-octagon-outline', acknowledged: 'mdi-draw-pen' };

const busy = ref(false);
async function run(fn, msg) {
  if (busy.value) return;
  busy.value = true;
  try { emit('changed', await fn()); dlg.value = { kind: '' }; app.ok(msg); } catch (e) { app.fail(e); } finally { busy.value = false; }
}
const dlg = ref({ kind: '' });
const askWhy = computed(() => state.value === 'refused');
const openAsk = () => (askWhy.value ? (dlg.value = { kind: 'ask', reason: '' }) : run(() => api.post(`/jobs/${props.job.id}/handover-request`, {}), t('hv.asked')));
const sendAsk = () => run(() => api.post(`/jobs/${props.job.id}/handover-request`, { reason: dlg.value.reason.trim() }), t('hv.asked'));
const openDecide = () => { dlg.value = { kind: 'decide', decision: null, reason: '', note_ids: props.job.unsafe.map((x) => x.note_id) }; };
const sendDecide = () => run(() => api.post(`/jobs/${props.job.id}/handover-decision`, { decision: dlg.value.decision, reason: dlg.value.reason.trim(), note_ids: dlg.value.note_ids }), t('hv.decided'));
const riskText = (tt) => props.job.unsafe.map((x) => `- ${x.text}${x.reason ? ` (${x.reason})` : ''}`).join('\n').concat('\n', tt('hv.warnText'));
const openAck = () => { dlg.value = { kind: 'ack', person: props.job.customer?.name || '', warning: riskText(t), file: null }; };
const ackOk = computed(() => dlg.value.person?.trim() && dlg.value.warning?.trim() && dlg.value.file);
const sendAck = () => run(() => api.upload(`/jobs/${props.job.id}/risk-ack`, dlg.value.file, { person: dlg.value.person.trim(), warning: dlg.value.warning.trim() }), t('hv.acked'));

// ใบเตือนให้ลูกค้าเซ็น (เลือกภาษาได้ D53)
const { docLang, docPick, dt } = useDocLang();
const show = ref(false);
const doc = computed(() => (!show.value ? null : {
  title: dt('hv.docTitle'), number: props.job.number,
  party: { label: dt('doc.signCustomer'), name: props.job.customer?.name, lines: [props.job.customer?.phone, [plateOf(props.job), carOf(props.job.vehicle)].filter(Boolean).join(' · ')] },
  meta: [[dt('c.date'), date(new Date())], [dt('rp.odometerIn'), props.job.odometer_in != null ? `${num(props.job.odometer_in)} km` : '']],
  columns: [{ key: 'no', title: '#', align: 'c' }, { key: 'text', title: dt('hv.problem') }, { key: 'reason', title: dt('urg.whyUnsafe') }],
  rows: props.job.unsafe.map((x, i) => ({ no: i + 1, text: x.text, reason: x.reason || '–' })),
  note: `${dt('hv.warnText')}\n${dt('hv.ackText')}`, signatures: [dt('doc.signCustomer'), dt('rc.signShop')],
}));
const doPrint = () => window.print();
</script>

<template>
  <section v-if="open || rows.length" class="card card-pad" data-testid="handover-approval">
    <div class="d-flex align-center ga-2 flex-wrap">
      <div class="section-title mb-0">{{ $t('hv.title') }}</div>
      <span v-if="open" class="hv-chip" :class="`tone-${TONE[state]}`" data-testid="hv-state">{{ $t(`hv.st.${state}`) }}</span>
    </div>
    <template v-if="open">
      <p class="hv-p">{{ $t(`hv.next.${state}`) }}</p>
      <p v-if="['approved', 'ready'].includes(state)" class="hv-p strong"><v-icon icon="mdi-car-off" size="18" class="text-error" /> {{ $t('hv.notSafe') }}</p>
      <div class="d-flex ga-2 flex-wrap mt-3">
        <v-btn v-if="boss && state !== 'ready'" :variant="state === 'approved' ? 'outlined' : 'flat'" :color="state === 'approved' ? undefined : 'primary'" min-height="40" prepend-icon="mdi-gavel" data-testid="hv-decide" @click="openDecide">{{ $t('hv.decide') }}</v-btn>
        <v-btn v-if="!boss && front && ['needed', 'refused'].includes(state)" variant="flat" color="primary" min-height="40" prepend-icon="mdi-hand-extended-outline" :loading="busy" data-testid="hv-ask" @click="openAsk">{{ $t(askWhy ? 'hv.askAgain' : 'hv.ask') }}</v-btn>
        <v-btn v-if="front && state === 'approved'" variant="flat" color="primary" min-height="40" prepend-icon="mdi-draw-pen" data-testid="hv-ack" @click="openAck">{{ $t('hv.ack') }}</v-btn>
        <v-btn v-if="front && ['approved', 'ready'].includes(state)" variant="outlined" min-height="40" prepend-icon="mdi-printer-outline" data-testid="hv-print" @click="show = true">{{ $t('hv.print') }}</v-btn>
      </div>
    </template>
    <ol v-if="rows.length" class="hv-log">
      <li v-for="r in rows" :key="r.id">
        <v-icon :icon="KIND_ICON[r.kind]" size="18" class="muted" />
        <div>
          <b>{{ $t(`hv.kind.${r.kind}`) }}</b><template v-if="r.person"> · {{ r.person }}</template><template v-if="r.reason"> — {{ r.reason }}</template>
          <div class="small muted">{{ r.risks.map((x) => x.text).join(', ') }}</div>
          <details v-if="r.warning" class="small"><summary>{{ $t('hv.warning') }}</summary><div class="pre">{{ r.warning }}</div></details>
          <div class="small muted">{{ dateTime(r.created_at || r.createdAt) }} · {{ r.user?.full_name || '–' }}<template v-if="r.evidence_path"> · <a :href="r.evidence_path" target="_blank" rel="noopener">{{ $t('hv.evidence') }}</a></template></div>
        </div>
      </li>
    </ol>

    <v-dialog :model-value="!!dlg.kind" max-width="520" persistent :aria-label="$t('hv.title')" @update:model-value="(v) => { if (!v) dlg = { kind: '' }; }">
      <v-card v-if="dlg.kind" data-testid="hv-dlg">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5 text-wrap">{{ $t({ ask: 'hv.askAgain', decide: 'hv.decideT', ack: 'hv.ack' }[dlg.kind]) }} · {{ plateOf(job) }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <ul class="hv-risks"><li v-for="x in job.unsafe" :key="x.note_id"><b>{{ x.text }}</b><template v-if="x.reason"> — {{ x.reason }}</template></li></ul>
          <template v-if="dlg.kind === 'decide'">
            <div class="hv-two" role="group" :aria-label="$t('hv.decideT')">
              <button v-for="d in ['refused', 'approved']" :key="d" type="button" class="hv-pick" :class="{ on: dlg.decision === d }" :aria-pressed="dlg.decision === d" :data-testid="`hv-${d}`" @click="dlg.decision = d"><v-icon :icon="KIND_ICON[d]" /> {{ $t(`hv.do.${d}`) }}</button>
            </div>
            <div class="small muted">{{ $t('hv.decideHint') }}</div>
          </template>
          <template v-if="dlg.kind === 'ack'">
            <v-text-field v-model="dlg.person" :label="`${$t('hv.person')} *`" maxlength="150" hide-details="auto" />
            <v-textarea v-model="dlg.warning" :label="`${$t('hv.warning')} *`" rows="4" auto-grow maxlength="2000" hide-details="auto" />
            <div class="d-flex align-center ga-3 flex-wrap">
              <v-btn tag="label" variant="outlined" min-height="40" prepend-icon="mdi-camera">{{ $t('hv.file') }} *<input type="file" accept="image/jpeg,image/png,image/webp" hidden data-testid="hv-file" @change="(e) => (dlg.file = e.target.files?.[0] || null)"></v-btn>
              <span class="small muted">{{ dlg.file?.name || $t('hv.fileHint') }}</span>
            </div>
          </template>
          <v-textarea v-else v-model="dlg.reason" :label="`${$t('c.reason')} *`" rows="2" auto-grow maxlength="500" hide-details="auto" data-testid="hv-reason" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="dlg = { kind: '' }">{{ $t('c.cancel') }}</v-btn>
          <v-btn v-if="dlg.kind === 'ask'" variant="flat" color="primary" :disabled="!dlg.reason.trim()" :loading="busy" @click="sendAsk">{{ $t('hv.ask') }}</v-btn>
          <v-btn v-else-if="dlg.kind === 'decide'" variant="flat" color="primary" :disabled="!dlg.decision || !dlg.reason.trim()" :loading="busy" data-testid="hv-save" @click="sendDecide">{{ $t('c.save') }}</v-btn>
          <v-btn v-else variant="flat" color="primary" :disabled="!ackOk" :loading="busy" data-testid="hv-ack-save" @click="sendAck">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <v-dialog v-model="show" :aria-label="$t('hv.docTitle')" max-width="900" class="dlg-view">
      <v-card v-if="doc">
        <v-card-text class="pa-4"><PrintDoc v-bind="doc" :locale="docLang" /></v-card-text>
        <v-card-actions class="px-5 pb-4 no-print">
          <DocLangToggle :model-value="docLang" @update:model-value="docPick = $event" /><v-spacer />
          <DocShare :doc="doc" :phone="job.customer?.phone || ''" :to="job.customer?.name || ''" />
          <v-btn variant="text" @click="show = false">{{ $t('c.close') }}</v-btn>
          <v-btn variant="flat" color="primary" prepend-icon="mdi-printer-outline" @click="doPrint">{{ $t('c.print') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<style scoped>
.hv-chip { padding: 2px 10px; border-radius: 999px; font-size: var(--fs-xs); font-weight: 600; }
.hv-p { margin: var(--sp-2) 0 0; font-size: var(--fs-sm); } .strong { font-weight: 600; }
.small { font-size: var(--fs-xs); } .pre { white-space: pre-wrap; }
.hv-log { list-style: none; margin: var(--sp-3) 0 0; padding: 0; font-size: var(--fs-sm); }
.hv-log li { display: flex; gap: var(--sp-2); padding: var(--sp-2) 0; border-top: 1px solid var(--c-border); overflow-wrap: anywhere; }
.hv-log li > div { min-width: 0; }
.hv-risks { margin: 0; padding-left: 20px; font-size: var(--fs-sm); overflow-wrap: anywhere; }
.hv-two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); }
.hv-pick { min-height: 52px; padding: var(--sp-2) var(--sp-3); border: 1px solid var(--c-border-strong); border-radius: var(--r-sm); font-weight: 600; color: var(--c-text); }
.hv-pick.on { background: var(--c-select-bg); color: var(--c-select-on); border-color: var(--c-select-bg); }
.hv-pick:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
</style>
