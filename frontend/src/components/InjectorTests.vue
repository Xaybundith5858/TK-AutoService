<script setup>
// ใบทดสอบหัวฉีดทีละหัว ก่อน/หลังซ่อม (C95) · ช่างในงาน/ผู้จัดการบันทึก คนอื่นดูและพิมพ์ · ไม่แตะราคา
import { ref, computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { useDocLang } from '../utils/docLang';
import { date, dateTime, locName } from '../utils/format';
import { plateOf, carOf } from '../utils/repair';
import PrintDoc from './PrintDoc.vue';
import DocLangToggle from './DocLangToggle.vue';
import DocShare from './DocShare.vue';

const props = defineProps({ job: { type: Object, required: true }, systems: { type: Array, default: () => [] } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t, locale } = useI18n();
const rows = computed(() => props.job.injectors || []);
const show = computed(() => rows.value.length > 0 || props.systems.some((s) => s.injector_test && (props.job.system_ids || []).includes(s.id)));
const canEdit = computed(() => !props.job.closed_at && !['delivered', 'cancelled'].includes(props.job.repair_status)
  && (app.can('jobs.approve') || (app.can('jobs.work') && (props.job.technicians || []).some((x) => x.user_id === app.user?.id))));
const PHASES = ['before', 'after'];
const RESULT = { pass: ['success', 'mdi-check'], repair: ['warning', 'mdi-wrench-outline'], replace: ['error', 'mdi-swap-horizontal'] };
const testOf = (x, phase) => (x?.tests || []).find((y) => y.phase === phase) || null;
const doneN = (phase) => rows.value.filter((x) => testOf(x, phase)?.result).length;
/** จุดทดสอบที่มีค่าของหัวนี้: ก่อน → หลัง */
function points(x) {
  const m = new Map();
  for (const p of PHASES) for (const r of testOf(x, p)?.readings || []) m.set(r.item_id, { ...(m.get(r.item_id) || r), [p]: r.value });
  return [...m.values()];
}

const items = ref([]);
onMounted(async () => {
  if (!canEdit.value) return;
  try { items.value = (await api.get('/check-items', { kind: 'injector', active: '1', limit: 100 })).rows.sort((a, b) => a.sort - b.sort || a.id - b.id); } catch (e) { app.fail(e); }
});

const busy = ref(false);
async function put(body, msg) {
  if (busy.value) return false;
  busy.value = true;
  try { emit('changed', await api.put(`/jobs/${props.job.id}/injectors`, body)); app.ok(msg); return true; } catch (e) { app.fail(e); return false; } finally { busy.value = false; }
}
const setUp = (n) => put({ rows: Array.from({ length: n }, (_, i) => ({ position: i + 1 })) }, t('inj.added'));
const freePos = computed(() => { const used = new Set(rows.value.map((x) => x.position)); let p = 1; while (used.has(p)) p += 1; return p; });
const addOne = () => put({ rows: [{ position: freePos.value }] }, t('inj.added'));

const f = ref({ show: false });
/** จุดที่กรอก = จุดที่เปิดใช้ + จุดที่ใบนี้เคยบันทึก (แม้ปิดใช้แล้ว) */
function blankPhase(x, phase) {
  const old = testOf(x, phase);
  const have = new Map((old?.readings || []).map((r) => [r.item_id, r]));
  const list = [...items.value.map((i) => have.get(i.id) || { item_id: i.id, name: i.name, name_th: i.name_th, name_en: i.name_en, unit: i.unit }), ...[...have.values()].filter((r) => !items.value.some((i) => i.id === r.item_id))];
  return { result: old?.result || null, note: old?.note || '', values: list.map((r) => ({ ...r, value: r.value == null ? '' : String(r.value) })) };
}
function openRow(x, phase) {
  const like = rows.value.find((y) => y.brand || y.part_no);
  f.value = {
    show: true, position: x.position, tested: x.tests.length > 0, phase: phase || (props.job.started_at && testOf(x, 'before')?.result ? 'after' : 'before'),
    brand: x.brand ?? like?.brand ?? '', part_no: x.part_no ?? like?.part_no ?? '', serial: x.serial || '', before: blankPhase(x, 'before'), after: blankPhase(x, 'after'),
  };
}
const NUM = /^\d{1,6}(\.\d{1,2})?$/;
const valOk = (v) => v === '' || v == null || NUM.test(String(v).trim());
const fOk = computed(() => PHASES.every((p) => (f.value[p]?.values || []).every((v) => valOk(v.value))));
const body = (p) => ({ result: p.result, note: p.note.trim() || null, readings: p.values.filter((v) => String(v.value ?? '').trim() !== '').map((v) => ({ item_id: v.item_id, value: String(v.value).trim() })) });
const nextRow = computed(() => rows.value.find((x) => x.position > f.value.position));
async function save(next = false) {
  const x = f.value;
  const after = nextRow.value;
  const row = { position: x.position, brand: x.brand || '', part_no: x.part_no || '', serial: x.serial || '', [x.phase]: body(x[x.phase]) };
  const other = x.phase === 'before' ? 'after' : 'before';
  if (other === 'before' || props.job.started_at) row[other] = body(x[other]);
  if (!(await put({ rows: [row] }, t('inj.saved', { n: x.position })))) return;
  if (next && after) openRow(rows.value.find((r) => r.position === after.position) || after, x.phase); else f.value.show = false;
}
async function remove() {
  if (await put({ remove: [f.value.position] }, t('inj.removed'))) f.value.show = false;
}
const brands = computed(() => [...new Set(['Bosch', 'Denso', 'Delphi', 'Siemens / VDO', ...rows.value.map((x) => x.brand).filter(Boolean)])]);

// ----- พิมพ์ -----
const { docLang, docPick, dt } = useDocLang();
const pr = ref(false);
const doc = computed(() => {
  if (!pr.value) return null;
  const x = props.job;
  const res = (r) => (r?.result ? dt(`inj.r.${r.result}`) : '–');
  return {
    title: dt('inj.title'), number: x.number,
    party: { label: dt('doc.signCustomer'), name: x.customer?.name, lines: [x.customer?.phone, [plateOf(x), carOf(x.vehicle)].filter(Boolean).join(' · ')] },
    meta: [[dt('c.date'), date(new Date())], [dt('job.technicians'), (x.technicians || []).map((y) => y.user?.full_name).join(', ')]],
    columns: [{ key: 'no', title: dt('inj.head') }, { key: 'point', title: dt('inj.point') }, { key: 'before', title: dt('inj.before'), align: 'r' }, { key: 'after', title: dt('inj.after'), align: 'r' }],
    rows: rows.value.flatMap((r) => {
      const b = testOf(r, 'before'); const a = testOf(r, 'after');
      const notes = [b?.note && `${dt('inj.before')}: ${b.note}`, a?.note && `${dt('inj.after')}: ${a.note}`].filter(Boolean).join(' · ');
      return [
        { no: `${dt('inj.n', { n: r.position })}`, point: [[r.brand, r.part_no, r.serial && `S/N ${r.serial}`].filter(Boolean).join(' '), notes].filter(Boolean).join('\n') || dt('inj.result'), before: res(b), after: res(a) },
        ...points(r).map((p) => ({ no: '', point: `${locName(p, docLang.value)}${p.unit ? ` (${p.unit})` : ''}`, before: p.before ?? '–', after: p.after ?? '–' })),
      ];
    }),
    signatures: [dt('doc.signCustomer'), dt('rc.signShop')],
  };
});
const doPrint = () => window.print();
</script>

<template>
  <section v-if="show" class="card card-pad" data-testid="injector-tests">
    <div class="d-flex align-center ga-2 flex-wrap mb-2">
      <div class="section-title mb-0">{{ $t('inj.title') }}</div>
      <span v-if="rows.length" class="small muted">{{ $t('inj.before') }} {{ doneN('before') }}/{{ rows.length }} · {{ $t('inj.after') }} {{ doneN('after') }}/{{ rows.length }}</span>
      <v-spacer />
      <v-btn v-if="canEdit && rows.length && rows.length < 24" variant="outlined" min-height="40" prepend-icon="mdi-plus" :loading="busy" data-testid="inj-add" @click="addOne">{{ $t('inj.addOne') }}</v-btn>
      <v-btn v-if="rows.some((x) => x.tests.length)" variant="outlined" min-height="40" prepend-icon="mdi-printer-outline" data-testid="inj-print" @click="pr = true">{{ $t('c.print') }}</v-btn>
    </div>
    <template v-if="!rows.length">
      <p class="small muted">{{ $t(canEdit ? 'inj.howMany' : 'inj.none') }}</p>
      <div v-if="canEdit" class="d-flex ga-2 flex-wrap"><v-btn v-for="n in [1, 3, 4, 6, 8]" :key="n" variant="tonal" min-height="44" min-width="56" :disabled="busy" :data-testid="`inj-set-${n}`" @click="setUp(n)">{{ n }}</v-btn></div>
    </template>
    <component :is="canEdit ? 'button' : 'div'" v-for="x in rows" :key="x.id" :type="canEdit ? 'button' : undefined" class="inj" :data-testid="`inj-row-${x.position}`" @click="canEdit && openRow(x)">
      <span class="no">{{ x.position }}</span>
      <span class="bd">
        <span class="fw">{{ $t('inj.n', { n: x.position }) }}<span v-if="x.brand || x.part_no || x.serial" class="muted sm"> · {{ [x.brand, x.part_no, x.serial && `S/N ${x.serial}`].filter(Boolean).join(' · ') }}</span></span>
        <span class="chips">
          <span v-for="p in PHASES" :key="p" class="chip" :class="`tone-${RESULT[testOf(x, p)?.result]?.[0] || 'neutral'}`">{{ $t(`inj.${p}`) }}: {{ testOf(x, p)?.result ? $t(`inj.r.${testOf(x, p).result}`) : $t('inj.notYet') }}</span>
        </span>
        <span v-if="points(x).length" class="pts sm"><span v-for="p in points(x)" :key="p.item_id"><span class="muted">{{ locName(p, locale) }}</span> <b>{{ p.before ?? '–' }} → {{ p.after ?? '–' }}</b> <span class="muted">{{ p.unit }}</span></span></span>
        <span v-for="p in PHASES.filter((y) => testOf(x, y)?.note)" :key="`n${p}`" class="sm">{{ $t(`inj.${p}`) }}: {{ testOf(x, p).note }}</span>
        <span v-if="x.tests.length" class="sm muted">{{ PHASES.map((p) => testOf(x, p)).filter(Boolean).map((y) => `${$t(`inj.${y.phase}`)} ${y.user?.full_name || '–'} ${dateTime(y.updated_at || y.updatedAt)}`).join(' · ') }}</span>
      </span>
      <v-icon v-if="canEdit" icon="mdi-chevron-right" class="muted" />
    </component>

    <v-dialog v-model="f.show" max-width="560" persistent scrollable :aria-label="$t('inj.title')">
      <v-card v-if="f.show" data-testid="inj-dlg">
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('inj.n', { n: f.position }) }} · {{ plateOf(job) }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <div class="g3">
            <v-combobox v-model="f.brand" :items="brands" :label="$t('inj.brand')" maxlength="60" hide-details hide-no-data />
            <v-text-field v-model="f.part_no" :label="$t('inj.partNo')" maxlength="60" hide-details />
            <v-text-field v-model="f.serial" label="S/N" maxlength="80" hide-details class="sn" />
          </div>
          <div class="two" role="group" :aria-label="$t('inj.title')">
            <button v-for="p in PHASES" :key="p" type="button" class="pick" :class="{ on: f.phase === p }" :aria-pressed="f.phase === p" :disabled="p === 'after' && !job.started_at" :data-testid="`inj-${p}`" @click="f.phase = p">{{ $t(`inj.${p}`) }}</button>
          </div>
          <div v-if="!job.started_at" class="sm muted">{{ $t('inj.afterLater') }}</div>
          <div class="gp">
            <v-text-field
              v-for="v in f[f.phase].values" :key="`${f.phase}${v.item_id}`" v-model="v.value" :label="locName(v, locale)" :suffix="v.unit || ''" inputmode="decimal" :error="!valOk(v.value)"
              :hint="f.phase === 'after' && f.before.values.find((b) => b.item_id === v.item_id)?.value ? `${$t('inj.before')} ${f.before.values.find((b) => b.item_id === v.item_id).value}` : ''" persistent-hint :data-testid="`inj-v-${v.item_id}`"
            />
          </div>
          <div v-if="!f[f.phase].values.length" class="sm muted">{{ $t('inj.noPoints') }}</div>
          <div>
            <div class="sm muted mb-1">{{ $t('inj.result') }}</div>
            <div class="three" role="group" :aria-label="$t('inj.result')">
              <button v-for="(r, k) in RESULT" :key="k" type="button" class="pick" :class="f[f.phase].result === k ? `on tone-${r[0]}` : ''" :aria-pressed="f[f.phase].result === k" :data-testid="`inj-r-${k}`" @click="f[f.phase].result = f[f.phase].result === k ? null : k"><v-icon :icon="r[1]" size="20" /> {{ $t(`inj.r.${k}`) }}</button>
            </div>
          </div>
          <v-text-field v-model="f[f.phase].note" :label="$t('c.note')" maxlength="255" hide-details />
        </v-card-text>
        <v-card-actions class="px-5 pb-4 flex-wrap">
          <v-btn v-if="!f.tested" variant="text" color="error" min-height="44" @click="remove">{{ $t('c.remove') }}</v-btn>
          <v-spacer /><v-btn variant="text" min-height="44" @click="f.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn :variant="nextRow ? 'outlined' : 'flat'" :color="nextRow ? undefined : 'primary'" min-height="44" :disabled="!fOk" :loading="busy" data-testid="inj-save" @click="save()">{{ $t('c.save') }}</v-btn>
          <v-btn v-if="nextRow" variant="flat" color="primary" min-height="44" :disabled="!fOk" :loading="busy" data-testid="inj-next" @click="save(true)">{{ $t('inj.saveNext', { n: nextRow.position }) }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <v-dialog v-model="pr" :aria-label="$t('inj.title')" max-width="900" class="dlg-view">
      <v-card v-if="doc">
        <v-card-text class="pa-4"><PrintDoc v-bind="doc" :locale="docLang" class="inj-doc" /></v-card-text>
        <v-card-actions class="px-5 pb-4 no-print">
          <DocLangToggle :model-value="docLang" @update:model-value="docPick = $event" /><v-spacer />
          <DocShare :doc="doc" :phone="job.customer?.phone || ''" :to="job.customer?.name || ''" />
          <v-btn variant="text" @click="pr = false">{{ $t('c.close') }}</v-btn>
          <v-btn variant="flat" color="primary" prepend-icon="mdi-printer-outline" @click="doPrint">{{ $t('c.print') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<style scoped>
.small, .sm { font-size: var(--fs-xs); } .fw { font-weight: 600; }
.inj { display: flex; align-items: center; gap: var(--sp-3); width: 100%; padding: var(--sp-3) 0; border-top: 1px solid var(--c-border); text-align: left; color: inherit; min-height: 56px; }
button.inj:hover { background: var(--c-hover); } .inj:focus-visible, .pick:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 1px; }
.no { flex: 0 0 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; background: var(--c-steel-soft); }
.bd { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; overflow-wrap: anywhere; }
.chips, .pts { display: flex; flex-wrap: wrap; gap: 4px var(--sp-3); } .chips { gap: 6px; }
.chip { padding: 2px 10px; border-radius: 999px; font-size: var(--fs-xs); font-weight: 600; }
.g3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-2); } .gp { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--sp-2); } .two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); } .three { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-2); }
.pick { min-height: 48px; padding: var(--sp-2); border: 1px solid var(--c-border-strong); border-radius: var(--r-sm); font-weight: 600; color: var(--c-text); }
.pick.on { border-color: currentColor; } .two .pick.on { background: var(--c-select-bg); color: var(--c-select-on); }
.pick:disabled { opacity: .5; }
.pick.tone-success { color: var(--c-success); } .pick.tone-warning { color: var(--c-warning); } .pick.tone-error { color: var(--c-error); }
@media (max-width: 480px) { .g3 { grid-template-columns: 1fr 1fr; } .sn { grid-column: 1 / -1; } }
</style>
