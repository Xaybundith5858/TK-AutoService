<script setup>
// ช่างพบปัญหา (T-2, C83): แตะเลือก ระบบ → ปัญหา → ความด่วน + รูป + อะไหล่ที่ควรใช้ · ไม่ต้องพิมพ์ ไม่มีราคา ฝ่ายขายได้รับแจ้งเพื่อเสนอราคา
// รายการปัญหาจาก ຂໍ້ມູນຫຼັກ › ບັນຫາທີ່ພົບ · client_ref เดิมจนกว่าจะส่งสำเร็จ → เน็ตหลุดแล้วกดซ้ำไม่ได้สองใบ
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { locName, newRef } from '../utils/format';
import { plateOf, carOf } from '../utils/repair';
import { shrinkPhoto } from '../utils/photo';
import ProductPicker from './ProductPicker.vue';

const props = defineProps({ job: { type: Object, required: true } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t, locale } = useI18n();
const show = ref(false);
const busy = ref(false);
const loading = ref(false);
const loadError = ref('');
const systems = ref([]);
const problems = ref([]);
const f = ref({});
const q = ref('');

async function load() {
  loading.value = true; loadError.value = '';
  try {
    const [s, p] = await Promise.all([api.get('/repair-systems', { active: 1, limit: 100 }), api.get('/repair-problems', { active: 1, limit: 500 })]);
    systems.value = s.rows.filter((x) => x.is_active); problems.value = p.rows.filter((x) => x.kind === 'problem' && x.is_active);
  } catch (e) { loadError.value = app.errText(e); } finally { loading.value = false; }
}
function open() {
  dropPhoto();
  const mine = props.job.system_ids || [];
  f.value = { ref: newRef(), system: mine.length === 1 ? mine[0] : null, problems: [], severity: null, product: null, qty: 1, text: '', more: false, file: null, url: '' };
  q.value = ''; show.value = true;
  load();
}
defineExpose({ open });

// ระบบของงานนี้ขึ้นก่อน
const sysList = computed(() => { const mine = new Set(props.job.system_ids || []); return [...systems.value].sort((a, b) => mine.has(b.id) - mine.has(a.id)); });
const ofSystem = computed(() => problems.value.filter((x) => x.repair_system_id === f.value.system));
const MANY = 14; // รายการยาวเกินนี้ = มีช่องค้น
const shown = computed(() => { const s = q.value.trim().toLowerCase(); return s ? ofSystem.value.filter((x) => [x.name, x.name_th, x.name_en].some((v) => (v || '').toLowerCase().includes(s))) : ofSystem.value; });
function pickSystem(id) { if (f.value.system !== id) { f.value.system = id; f.value.problems = []; q.value = ''; } }
function toggle(id) { const l = f.value.problems; const i = l.indexOf(id); if (i < 0) l.push(id); else l.splice(i, 1); }
const valid = computed(() => !!f.value.severity && (f.value.problems?.length > 0 || !!f.value.text?.trim()));
const missing = computed(() => (!(f.value.problems?.length || f.value.text?.trim()) ? t('tw.needProblem') : !f.value.severity ? t('tw.needSeverity') : ''));

function dropPhoto() { if (f.value.url) URL.revokeObjectURL(f.value.url); f.value.url = ''; f.value.file = null; }
function photo(e) {
  const file = e.target.files?.[0]; e.target.value = '';
  if (!file) return;
  dropPhoto(); f.value.file = file; f.value.url = URL.createObjectURL(file);
}
async function send() {
  if (!valid.value || busy.value) return;
  const x = f.value;
  const body = { kind: 'finding', client_ref: x.ref, severity: x.severity, repair_system_id: x.system || undefined, problem_ids: x.problems, text: x.text.trim() || undefined, ...(x.product ? { product_id: x.product.id, product_qty: x.qty } : {}) };
  busy.value = true;
  try {
    const job = x.file ? await api.upload(`/jobs/${props.job.id}/notes`, await shrinkPhoto(x.file), { data: JSON.stringify(body) }) : await api.post(`/jobs/${props.job.id}/notes`, body);
    show.value = false; dropPhoto(); emit('changed', job); app.ok(t('jn.findingOk'));
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
</script>

<template>
  <v-dialog v-model="show" max-width="620" :fullscreen="$vuetify.display.smAndDown" scrollable>
    <v-card data-testid="finding-dlg">
      <v-card-title class="fd-h">{{ $t('jn.add.finding') }}<div class="muted sub">{{ plateOf(job.vehicle) }} · {{ carOf(job.vehicle) }}</div></v-card-title>
      <v-card-text class="fd-b">
        <v-alert v-if="loadError" type="error" variant="tonal">{{ loadError }}<template #append><v-btn variant="text" @click="load">{{ $t('c.retry') }}</v-btn></template></v-alert>
        <v-skeleton-loader v-else-if="loading && !systems.length" type="list-item-two-line, list-item-two-line" />
        <template v-else>
          <div role="group" :aria-label="$t('tw.system')">
            <div class="lb">{{ $t('tw.system') }}</div>
            <div class="picks"><button v-for="s in sysList" :key="s.id" type="button" class="pick" :class="{ on: f.system === s.id }" :aria-pressed="f.system === s.id" @click="pickSystem(s.id)">{{ locName(s, locale) }}</button></div>
          </div>
          <div v-if="f.system" role="group" :aria-label="$t('tw.problem')">
            <div class="lb">{{ $t('tw.problem') }}</div>
            <v-text-field v-if="ofSystem.length > MANY" v-model="q" :label="$t('c.search')" prepend-inner-icon="mdi-magnify" hide-details class="mb-2" />
            <div class="picks" data-testid="problem-picks"><button v-for="p in shown" :key="p.id" type="button" class="pick" :class="{ on: f.problems.includes(p.id) }" :aria-pressed="f.problems.includes(p.id)" @click="toggle(p.id)"><v-icon v-if="f.problems.includes(p.id)" icon="mdi-check" size="18" />{{ locName(p, locale) }}</button></div>
            <div v-if="!ofSystem.length" class="muted sub">{{ $t('tw.noProblems') }}</div>
          </div>
        </template>
        <div role="group" :aria-label="$t('tw.severity')">
          <div class="lb">{{ $t('tw.severity') }}</div>
          <div class="two">
            <button type="button" class="sev tone-warning" :class="{ on: f.severity === 'watch' }" :aria-pressed="f.severity === 'watch'" @click="f.severity = 'watch'"><v-icon icon="mdi-eye-outline" />{{ $t('ck.st.watch') }}</button>
            <button type="button" class="sev tone-error" :class="{ on: f.severity === 'critical' }" :aria-pressed="f.severity === 'critical'" @click="f.severity = 'critical'"><v-icon icon="mdi-alert" />{{ $t('ck.st.critical') }}</button>
          </div>
        </div>
        <div class="ph">
          <img v-if="f.url" :src="f.url" :alt="$t('tw.photo')">
          <v-btn tag="label" variant="tonal" height="48" prepend-icon="mdi-camera" class="ph-btn">{{ f.url ? $t('tw.photoAgain') : $t('tw.photo') }}<input type="file" accept="image/jpeg,image/png,image/webp" class="vh" @change="photo"></v-btn>
        </div>
        <div>
          <div v-if="f.product" class="part">
            <div class="min0"><div>{{ f.product.name }}</div><div class="muted sub">{{ $t('tw.suggestPart') }} · {{ $t('sale.inStock', { n: f.product.stock_qty ?? 0 }) }}</div></div>
            <div class="stp"><v-btn icon="mdi-minus" size="44" variant="tonal" :disabled="f.qty <= 1" :aria-label="$t('tw.less')" @click="f.qty -= 1" /><b>{{ f.qty }}</b><v-btn icon="mdi-plus" size="44" variant="tonal" :aria-label="$t('tw.plus')" @click="f.qty += 1" /></div>
            <v-btn icon="mdi-close" size="44" variant="text" :aria-label="$t('c.delete')" @click="f.product = null" />
          </div>
          <ProductPicker v-else :label="$t('tw.suggestPartOpt')" hide-details @pick="(p) => { f.product = p; f.qty = 1; }" />
        </div>
        <v-textarea v-if="f.more" v-model="f.text" :label="$t('tw.writeMore')" rows="2" auto-grow maxlength="800" hide-details data-testid="finding-text" />
        <v-btn v-else variant="text" prepend-icon="mdi-pencil-outline" height="44" class="align-self-start" data-testid="finding-more" @click="f.more = true">{{ $t('tw.writeMore') }}</v-btn>
      </v-card-text>
      <v-card-actions class="fd-f">
        <div class="muted sub hint">{{ missing || $t('tw.noCharge') }}</div>
        <v-btn variant="text" height="48" @click="show = false">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" height="48" prepend-icon="mdi-send" :disabled="!valid" :loading="busy" data-testid="finding-send" @click="send">{{ $t('tw.sendFinding') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.fd-h { padding: var(--sp-4) var(--sp-4) var(--sp-2); font-size: var(--fs-lg); white-space: normal; }
.fd-b { display: flex; flex-direction: column; gap: var(--sp-5); padding: var(--sp-2) var(--sp-4) var(--sp-4) !important; }
.sub { font-size: var(--fs-xs); font-weight: 400; }
.lb { font-weight: 700; margin-bottom: var(--sp-2); }
.picks { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.pick { min-height: 44px; padding: 0 14px; border-radius: var(--r-sm); background: var(--c-surface-3); display: inline-flex; align-items: center; gap: 6px; text-align: left; }
.pick.on { background: var(--c-select-bg); color: var(--c-select-on); font-weight: 700; }
.pick:focus-visible, .sev:focus-visible { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-2); }
.sev { min-height: 52px; border-radius: var(--r-sm); display: flex; align-items: center; justify-content: center; gap: var(--sp-2); font-weight: 700; border: 2px solid transparent; }
.sev.on { border-color: currentColor; }
.ph { display: flex; gap: var(--sp-3); align-items: center; }
.ph img { width: 96px; height: 72px; object-fit: cover; border-radius: var(--r-sm); }
.ph-btn:focus-within { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.part { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: var(--sp-2); align-items: center; }
.min0 { min-width: 0; overflow-wrap: anywhere; }
.stp { display: flex; align-items: center; gap: var(--sp-2); }
.stp b { min-width: 24px; text-align: center; font-variant-numeric: tabular-nums; }
.fd-f { padding: var(--sp-3) var(--sp-4) var(--sp-4); border-top: 1px solid var(--c-border); flex-wrap: wrap; gap: var(--sp-2); }
.hint { flex: 1 1 200px; }
@media (max-width: 600px) { .hint { flex-basis: 100%; text-align: center; } .fd-f .v-btn--variant-flat { flex: 1; } }
</style>
