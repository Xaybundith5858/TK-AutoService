<script setup>
// ช่างพบปัญหา (T-2, C83 · C85–C88): ระบบ → ปัญหา → ความด่วน 4 ระดับ + ตำแหน่ง / คำแนะนำ / รูปหลายใบ / อะไหล่ · แตะเป็นหลัก ไม่มีราคา ฝ่ายขายได้รับแจ้งเพื่อเสนอราคา
// รายการจาก ຂໍ້ມູນຫຼັກ › ບັນຫາທີ່ພົບ · client_ref เดิมจนกว่าจะส่งสำเร็จ → เน็ตหลุดแล้วกดซ้ำไม่ได้สองใบ
import { ref, computed, nextTick, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { locName, newRef, dateTime } from '../utils/format';
import { plateOf, carOf, reasonOf, LOCATIONS, ADVICE } from '../utils/repair';
import { shrinkPhoto } from '../utils/photo';
import ProductPicker from './ProductPicker.vue';
import PickTiles from './PickTiles.vue';
import UrgencyPick from './UrgencyPick.vue';

const props = defineProps({ job: { type: Object, required: true } });
const emit = defineEmits(['changed']);
const app = useApp();
const { t, locale } = useI18n();
const MAX_PARTS = 30; // ตรงกับ repairFlowService MAX_PARTS (C89)
const MAX_PHOTOS = 6; // ตรงกับ backend/src/middleware MAX_PHOTOS
const show = ref(false);
const busy = ref(false);
const over = ref(false); // เลือกรูปเกินเพดาน
const loading = ref(false);
const loadError = ref('');
const systems = ref([]);
const rows = ref([]);
const f = ref({ problems: [], photos: [], parts: [], urgency: {} });
const partList = ref(null);

async function load() {
  loading.value = true; loadError.value = '';
  try {
    const [s, p] = await Promise.all([api.get('/repair-systems', { active: 1, limit: 100 }), api.get('/repair-problems', { active: 1, limit: 500 })]);
    systems.value = s.rows.filter((x) => x.is_active); rows.value = p.rows.filter((x) => x.is_active);
    // ระบบของงานถูกปิดใช้แล้ว = ให้เลือกจากทุกระบบแทน (ไม่งั้นเห็นเลข id และไม่มีรายการปัญหา)
    if (f.value.system && !systems.value.some((x) => x.id === f.value.system)) f.value.system = null;
  } catch (e) { loadError.value = app.errText(e); } finally { loading.value = false; }
}
function open() {
  dropPhotos();
  const mine = props.job.system_ids || [];
  f.value = { ref: newRef(), system: mine.length === 1 ? mine[0] : null, problems: [], urgency: { severity: null, picks: [], text: '' }, locations: [], advice: null, parts: [], observed: '', text: '', more: false, photos: [] };
  over.value = false; show.value = true;
  load();
}
defineExpose({ open });

const sysName = (id) => locName(systems.value.find((s) => s.id === id), locale.value) || '';
// ระบบของงานนี้ขึ้นก่อน
const sysList = computed(() => { const mine = new Set(props.job.system_ids || []); return [...systems.value].sort((a, b) => mine.has(b.id) - mine.has(a.id)).map((s) => ({ value: s.id, title: locName(s, locale.value) })); });
// ยังไม่เลือกระบบ = เลือกจากทุกระบบได้ (ค้นหา) แล้วระบบตั้งตามปัญหาแรกให้เอง
const problems = computed(() => {
  const all = rows.value.filter((x) => x.kind === 'problem' && systems.value.some((s) => s.id === x.repair_system_id));
  if (f.value.system) return all.filter((x) => x.repair_system_id === f.value.system);
  const order = sysList.value.map((s) => s.value);
  return all.sort((a, b) => order.indexOf(a.repair_system_id) - order.indexOf(b.repair_system_id));
});
const unsafe = computed(() => rows.value.filter((x) => x.kind === 'unsafe'));
const pickSystem = (id) => { f.value.system = id; f.value.problems = []; };
const onPick = (x) => { if (!f.value.system) f.value.system = x.repair_system_id; };
const opts = (list, key) => list.map((x) => ({ value: x, title: t(`${key}.${x}`) }));

// อะไหล่ที่ควรใช้หลายรายการ (C89) · เลือกตัวเดิมซ้ำ = เพิ่มจำนวน ไม่เพิ่มแถว
async function addPart(p) {
  let i = f.value.parts.findIndex((x) => x.product.id === p.id);
  if (i >= 0) f.value.parts[i].qty = Math.min(1000, f.value.parts[i].qty + 1);
  else i = f.value.parts.push({ product: p, qty: 1 }) - 1;
  await nextTick();
  const box = partList.value; const row = box?.children[i];
  if (row) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight; // เห็นตัวที่เพิ่งเลือกเสมอ
}

const hasProblem = computed(() => f.value.problems.length > 0 || !!f.value.text?.trim() || !!f.value.observed?.trim());
const reason = computed(() => reasonOf(f.value.urgency, unsafe.value));
const missing = computed(() => (!hasProblem.value ? t('tw.needProblem') : !f.value.urgency.severity ? t('tw.needSeverity') : f.value.urgency.severity === 'critical' && !reason.value ? t('urg.needReason') : ''));
const valid = computed(() => !missing.value);

function dropPhotos() { f.value.photos.forEach((p) => URL.revokeObjectURL(p.url)); f.value.photos = []; }
onBeforeUnmount(dropPhotos);
function addPhotos(e) {
  const files = [...(e.target.files || [])]; e.target.value = '';
  const room = MAX_PHOTOS - f.value.photos.length;
  over.value = files.length > room;
  f.value.photos.push(...files.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) })));
}
function removePhoto(i) { URL.revokeObjectURL(f.value.photos[i].url); f.value.photos.splice(i, 1); }
async function send(again = false) {
  if (!valid.value || busy.value) return;
  const x = f.value;
  const body = {
    kind: 'finding', client_ref: x.ref, severity: x.urgency.severity, severity_reason: x.urgency.severity === 'critical' ? reason.value : undefined,
    repair_system_id: x.system || undefined, problem_ids: x.problems, locations: x.locations, advice: x.advice || undefined,
    observed: x.observed.trim() || undefined, text: x.text.trim() || undefined, parts: x.parts.map((p) => ({ product_id: p.product.id, qty: p.qty })), allow_same: again === true || undefined,
  };
  let same = null;
  busy.value = true;
  try {
    const url = `/jobs/${props.job.id}/notes`;
    const job = x.photos.length ? await api.upload(url, await Promise.all(x.photos.map((p) => shrinkPhoto(p.file))), { data: JSON.stringify(body) }) : await api.post(url, body);
    show.value = false; dropPhotos(); emit('changed', job); app.ok(t('jn.findingOk'));
  } catch (e) { if (e.code === 'SAME_FINDING') same = e.details; else app.fail(e); } finally { busy.value = false; }
  // เรื่องเดียวกันแจ้งแล้ว (C91): ถามก่อน · ไม่ส่ง = กลับมาที่ฟอร์ม ข้อมูลยังอยู่
  if (same && await app.confirm(t('fd.sameTitle'), t('fd.sameText', { d: same.text, by: same.by || '–', at: dateTime(same.at) }), false, { ok: t('fd.sameSend'), cancel: t('fd.sameStop') })) send(true);
}
</script>

<template>
  <v-dialog v-model="show" max-width="1000" :fullscreen="$vuetify.display.smAndDown" scrollable persistent>
    <v-card data-testid="finding-dlg">
      <v-card-title class="fd-h">{{ $t('jn.add.finding') }}<div class="muted sub">{{ plateOf(job.vehicle) }} · {{ carOf(job.vehicle) }}</div></v-card-title>
      <v-card-text class="fd-b">
        <div class="col">
          <div v-if="job.symptom" class="said"><span class="muted sub">{{ $t('rp.symptom') }}</span><div>{{ job.symptom }}</div></div>
          <v-alert v-if="loadError" type="error" variant="tonal">{{ loadError }}<template #append><v-btn variant="text" @click="load">{{ $t('c.retry') }}</v-btn></template></v-alert>
          <v-skeleton-loader v-else-if="loading && !systems.length" type="list-item-two-line, list-item-two-line" />
          <template v-else>
            <v-select :model-value="f.system" :items="sysList" :label="$t('tw.system')" :placeholder="$t('fd.anySystem')" persistent-placeholder clearable hide-details data-testid="finding-system" @update:model-value="pickSystem" />
            <div data-testid="problem-picks">
              <div class="lb">{{ $t('tw.problem') }} *</div>
              <PickTiles v-model="f.problems" :items="problems" :label="$t('tw.problem')" :group-of="(x) => sysName(x.repair_system_id)" @pick="onPick" />
              <div v-if="!problems.length" class="muted sub">{{ $t('tw.noProblems') }}</div>
            </div>
          </template>
          <div class="two">
            <v-select v-model="f.locations" :items="opts(LOCATIONS, 'loc')" :label="$t('fd.location')" multiple hide-details data-testid="finding-location"><template #selection="{ item, index }"><span v-if="!index" class="one">{{ item.title }}<template v-if="f.locations.length > 1"> +{{ f.locations.length - 1 }}</template></span></template></v-select>
            <v-select v-model="f.advice" :items="opts(ADVICE, 'adv')" :label="$t('fd.advice')" clearable hide-details data-testid="finding-advice" />
          </div>
        </div>
        <div class="col">
          <div><div class="lb">{{ $t('tw.severity') }} *</div><UrgencyPick v-model="f.urgency" :reasons="unsafe" /></div>
          <div class="ph">
            <div v-for="(p, i) in f.photos" :key="p.url" class="th"><img :src="p.url" :alt="`${$t('fd.photo')} ${i + 1}`"><v-btn icon="mdi-close" size="32" variant="flat" class="x" :aria-label="`${$t('c.delete')} ${i + 1}`" @click="removePhoto(i)" /></div>
            <v-btn v-if="f.photos.length < MAX_PHOTOS" tag="label" variant="tonal" height="56" prepend-icon="mdi-camera" class="ph-btn">{{ $t('tw.photo') }}<template v-if="f.photos.length"> {{ f.photos.length }}/{{ MAX_PHOTOS }}</template><input type="file" accept="image/jpeg,image/png,image/webp" multiple class="vh" data-testid="finding-photos" @change="addPhotos"></v-btn>
            <div v-if="over" class="sub text-error" role="alert">{{ $t('fd.maxPhotos', { n: MAX_PHOTOS }) }}</div>
          </div>
          <template v-if="f.more">
            <v-textarea v-model="f.observed" :label="$t('fd.observed')" rows="2" auto-grow maxlength="500" hide-details data-testid="finding-observed" />
            <v-textarea v-model="f.text" :label="$t('fd.description')" rows="2" auto-grow maxlength="800" hide-details data-testid="finding-text" />
          </template>
          <v-btn v-else variant="text" prepend-icon="mdi-pencil-outline" height="44" class="align-self-start" data-testid="finding-more" @click="f.more = true">{{ $t('tw.writeMore') }}</v-btn>
        </div>
        <div class="col-p" data-testid="finding-parts">
          <template v-if="f.parts.length">
            <div class="lb">{{ $t('tw.suggestPart') }} ({{ f.parts.length }})</div>
            <div ref="partList" class="parts">
              <div v-for="(x, i) in f.parts" :key="x.product.id" class="part">
                <div class="nm">{{ x.product.name }}</div><div class="muted sub st">{{ $t('sale.inStock', { n: x.product.stock_qty ?? 0 }) }}</div>
                <div class="stp"><v-btn icon="mdi-minus" size="44" variant="tonal" :disabled="x.qty <= 1" :aria-label="`${$t('tw.less')}: ${x.product.name}`" @click="x.qty -= 1" /><b>{{ x.qty }}</b><v-btn icon="mdi-plus" size="44" variant="tonal" :disabled="x.qty >= 1000" :aria-label="`${$t('tw.plus')}: ${x.product.name}`" @click="x.qty += 1" /></div>
                <v-btn icon="mdi-close" size="44" variant="text" class="rm" :aria-label="`${$t('c.delete')}: ${x.product.name}`" @click="f.parts.splice(i, 1)" />
              </div>
            </div>
          </template>
          <ProductPicker v-if="f.parts.length < MAX_PARTS" :label="f.parts.length ? $t('fd.addPart') : $t('tw.suggestPartOpt')" hide-details @pick="addPart" />
          <div v-else class="muted sub">{{ $t('fd.maxParts', { n: MAX_PARTS }) }}</div>
        </div>
      </v-card-text>
      <v-card-actions class="fd-f">
        <div class="muted sub hint" data-testid="finding-missing">{{ missing || $t('tw.noCharge') }}</div>
        <v-btn variant="text" height="48" @click="show = false">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" height="48" prepend-icon="mdi-send" :disabled="!valid" :loading="busy" data-testid="finding-send" @click="send()">{{ $t('tw.sendFinding') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.fd-h { padding: var(--sp-4) var(--sp-4) var(--sp-2); font-size: var(--fs-lg); white-space: normal; border-bottom: 1px solid var(--c-border); }
.fd-b { display: grid; gap: var(--sp-4); padding: var(--sp-4) !important; align-items: start; align-content: start; }
.col { display: flex; flex-direction: column; gap: var(--sp-4); min-width: 0; }
.col-p { min-width: 0; }
@media (min-width: 960px) { /* อะไหล่อยู่ใต้ช่องซ้าย สองฝั่งสูงใกล้กัน */
  .fd-b { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: auto 1fr; gap: var(--sp-4) var(--sp-6); }
  .fd-b > :nth-child(2) { grid-column: 2; grid-row: 1 / 3; }
  .col-p { grid-column: 1; grid-row: 2; }
}
.sub { font-size: var(--fs-xs); font-weight: 400; }
.said { padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); background: var(--c-surface-2); overflow-wrap: anywhere; }
.lb { font-weight: 700; margin-bottom: var(--sp-2); }
.two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); }
.one { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ph { display: flex; flex-wrap: wrap; gap: var(--sp-2); align-items: center; }
.th { position: relative; }
.th img { width: 88px; height: 72px; object-fit: cover; border-radius: var(--r-sm); display: block; }
.x { position: absolute; top: 2px; right: 2px; }
.ph-btn:focus-within { outline: 2px solid var(--c-focus); outline-offset: 2px; }
.parts { position: relative; max-height: 212px; overflow-y: auto; margin-bottom: var(--sp-2); border: 1px solid var(--c-border); border-radius: var(--r-sm); } /* 3 แถวครึ่ง ที่เหลือเลื่อนในกรอบ */
.part { display: grid; grid-template: 'nm q x' auto 'st q x' auto / minmax(0, 1fr) auto auto; column-gap: var(--sp-2); align-items: center; padding: var(--sp-1) var(--sp-1) var(--sp-1) var(--sp-3); }
.part + .part { border-top: 1px solid var(--c-border); }
.nm { grid-area: nm; min-width: 0; overflow-wrap: anywhere; line-height: 1.45; }
.st { grid-area: st; }
.rm { grid-area: x; }
.part .stp { grid-area: q; }
.stp { display: flex; align-items: center; gap: var(--sp-2); }
.stp b { min-width: 24px; text-align: center; font-variant-numeric: tabular-nums; }
.fd-f { padding: var(--sp-3) var(--sp-4) var(--sp-4); border-top: 1px solid var(--c-border); flex-wrap: wrap; gap: var(--sp-2); }
.hint { flex: 1 1 200px; }
@media (max-width: 600px) { .parts { max-height: 250px; } .part { grid-template: 'nm nm x' auto 'st q q' auto / minmax(0, 1fr) auto 44px; } .part .stp { justify-self: end; } /* ชื่อเต็มแถว ปุ่มลบชิดขวา */ .hint { flex-basis: 100%; text-align: center; } .fd-f .v-btn--variant-flat { flex: 1; } }
</style>
