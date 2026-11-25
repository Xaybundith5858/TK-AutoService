<script setup>
// หน้างานซ่อม (R-1): ข้อมูลใบรับรถ, ขั้นตอน (ย้ายได้), ช่าง, รูปตอนรับ/หลังซ่อม, ประวัติรถ
// ใบประเมิน/อนุมัติ (R-2) และออกบิล/ส่งรถ (R-3) ยังไม่อยู่ในหน้านี้
import { ref, computed, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import PageHeader from '../components/PageHeader.vue';
import DateField from '../components/DateField.vue';
import { dateTime, date, num, locName, toLocalInput, fromLocalInput } from '../utils/format';
import { LANES, STEPS, laneOf, plateOf, carOf } from '../utils/repair';

const props = defineProps({ id: { type: String, required: true } });
const app = useApp();
const { t, locale } = useI18n();
const j = ref(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);
const systems = ref([]);
const history = ref([]);
const warranties = ref([]);

async function load() {
  error.value = '';
  try {
    j.value = await api.get(`/jobs/${props.id}`);
    if (j.value.vehicle_id) {
      [history.value, warranties.value] = await Promise.all([
        api.get('/jobs', { vehicle_id: j.value.vehicle_id, limit: 8 }).then((r) => r.rows.filter((x) => x.id !== j.value.id)),
        app.can('jobs.view') ? api.get('/warranties', { vehicle_id: j.value.vehicle_id, active: '1' }) : Promise.resolve([]),
      ]);
    }
  } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(async () => {
  load();
  try { systems.value = (await api.get('/repair-systems', { limit: 100 })).rows; } catch (e) { app.fail(e); }
});
watch(() => props.id, load);

const manage = app.can('jobs.manage');
const mine = computed(() => manage || (app.can('jobs.work') && j.value?.technicians.some((x) => x.user_id === app.user.id)));
const open = computed(() => j.value && !['delivered', 'cancelled'].includes(j.value.repair_status));
const late = computed(() => open.value && j.value.promised_at && j.value.repair_status !== 'ready' && new Date(j.value.promised_at).getTime() < Date.now());
const stepIdx = computed(() => STEPS.indexOf(j.value?.repair_status));
const nextLane = computed(() => LANES[LANES.findIndex((l) => l.key === j.value?.repair_status) + 1] || null);
const sysNames = computed(() => (j.value?.system_ids || []).map((id) => locName(systems.value.find((s) => s.id === id), locale.value)).filter(Boolean));
const FUEL = computed(() => [t('rp.fuel0'), '¼', '½', '¾', t('rp.fuel4')]);
const photos = (kind) => (j.value?.photos || []).filter((p) => p.kind === kind);
const ownWarranties = computed(() => warranties.value.filter((w) => w.job_id !== j.value?.id));

async function move(to) {
  busy.value = true;
  try { j.value = { ...j.value, ...(await api.post(`/jobs/${props.id}/repair-status`, { status: to })) }; app.ok(t('rp.moved', { n: plateOf(j.value.vehicle), s: t(`rp.st.${to}`) })); } catch (e) { app.fail(e); } finally { busy.value = false; }
}
async function cancel() {
  if (!(await app.confirm(t('job.cancel'), t('rp.cancelConfirm'), true))) return;
  busy.value = true;
  try { await api.post(`/jobs/${props.id}/cancel`); await load(); } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// ----- แก้ใบรับรถ -----
const edit = ref({ show: false });
async function openEdit() {
  let techs = [];
  try { techs = await api.get('/staff', { role: 'technician' }); } catch (e) { app.fail(e); }
  const x = j.value;
  edit.value = {
    show: true, techs, odometer_in: String(x.odometer_in ?? ''), fuel_level: x.fuel_level, system_ids: [...(x.system_ids || [])], symptom: x.symptom || '',
    belongings: x.belongings || '', promised_at: toLocalInput(x.promised_at), technician_ids: x.technicians.map((y) => y.user_id), note: x.note || '',
  };
}
async function saveEdit() {
  const e = edit.value;
  busy.value = true;
  try {
    await api.put(`/jobs/${props.id}`, {
      odometer_in: e.odometer_in === '' ? null : Number(e.odometer_in), fuel_level: e.fuel_level, system_ids: e.system_ids, symptom: e.symptom,
      belongings: e.belongings, promised_at: fromLocalInput(e.promised_at), technician_ids: e.technician_ids, note: e.note || null,
    });
    edit.value.show = false; app.ok(); await load();
  } catch (err) { app.fail(err); } finally { busy.value = false; }
}

// ----- รูป -----
const uploading = ref('');
async function upload(kind, e) {
  const files = [...(e.target.files || [])];
  e.target.value = '';
  if (!files.length) return;
  uploading.value = kind;
  try { for (const f of files) await api.upload(`/jobs/${props.id}/photos`, f, { kind }); await load(); } catch (err) { app.fail(err); } finally { uploading.value = ''; }
}
async function removePhoto(p) {
  if (!(await app.confirm(t('job.removePhoto'), '', true))) return;
  try { await api.del(`/jobs/${props.id}/photos/${p.id}`); await load(); } catch (e) { app.fail(e); }
}
</script>

<template>
  <div class="page">
    <div v-if="loading" class="muted">…</div>
    <div v-else-if="error" class="card card-pad text-error">{{ error }}</div>
    <template v-else-if="j">
      <PageHeader :title="`${j.number} · ${plateOf(j.vehicle)}`" back="/repairs">
        <template #subtitle>
          <span class="chip" :class="`tone-${laneOf(j.repair_status)?.tone || 'neutral'}`">{{ $t(`rp.st.${j.repair_status}`) }}</span>
          <span>{{ j.customer?.name }}<template v-if="j.customer?.phone"> · {{ j.customer.phone }}</template></span>
          <span v-if="carOf(j.vehicle)">· {{ carOf(j.vehicle) }}</span>
        </template>
        <v-btn v-if="manage && open" variant="outlined" color="error" :disabled="busy" @click="cancel">{{ $t('job.cancel') }}</v-btn>
        <v-btn v-if="manage && open" variant="outlined" prepend-icon="mdi-pencil-outline" @click="openEdit">{{ $t('rp.editIntake') }}</v-btn>
        <v-btn v-if="mine && open && nextLane" variant="flat" color="primary" :prepend-icon="nextLane.icon" :loading="busy" @click="move(nextLane.key)">{{ $t('rp.next', { s: $t(`rp.st.${nextLane.key}`) }) }}</v-btn>
      </PageHeader>

      <div class="stepper mb-4" role="list">
        <button
          v-for="(s, i) in STEPS" :key="s" type="button" role="listitem" class="step"
          :class="{ done: j.repair_status !== 'cancelled' && i < stepIdx, cur: s === j.repair_status }"
          :disabled="!mine || !open || s === 'delivered' || s === j.repair_status || busy" :title="s === 'delivered' ? $t('rp.handbackLater') : ''" @click="move(s)"
        >
          <v-icon v-if="j.repair_status !== 'cancelled' && i < stepIdx" icon="mdi-check" size="14" />{{ $t(`rp.st.${s}`) }}
        </button>
      </div>

      <div v-if="ownWarranties.length" class="alert tone-warning mb-4">
        <v-icon icon="mdi-shield-alert-outline" />
        <div><b>{{ $t('rp.warrantyAlert') }}</b>
          <div v-for="w in ownWarranties" :key="w.id" class="txt">{{ $t('rp.warrantyLeft', { d: w.description, e: date(w.end_date) }) }} · {{ w.job?.number }}</div>
        </div>
      </div>

      <div class="grid">
        <div class="d-flex flex-column ga-4">
          <section class="card card-pad">
            <div class="section-title">{{ $t('rp.symptom') }}</div>
            <div class="symptom">{{ j.symptom }}</div>
            <div v-if="sysNames.length" class="d-flex ga-2 flex-wrap mt-3">
              <span v-for="n in sysNames" :key="n" class="chip tone-primary">{{ n }}</span>
            </div>
          </section>

          <section class="card card-pad">
            <div class="section-title">{{ $t('rp.photos') }}</div>
            <div class="ph-cols">
              <div v-for="kind in ['before', 'after']" :key="kind">
                <div class="d-flex align-center mb-2">
                  <span class="font-weight-medium">{{ kind === 'before' ? $t('rp.photosBefore') : $t('rp.photosAfter') }}</span><v-spacer />
                  <v-btn v-if="mine && open" tag="label" variant="text" size="small" color="primary" prepend-icon="mdi-camera-plus-outline" :loading="uploading === kind">
                    {{ $t('job.addPhoto') }}
                    <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden @change="upload(kind, $event)">
                  </v-btn>
                </div>
                <div v-if="!photos(kind).length" class="no-photo muted">{{ $t('job.noPhoto') }}</div>
                <div v-else class="thumbs">
                  <div v-for="p in photos(kind)" :key="p.id" class="thumb">
                    <a :href="p.path" target="_blank" rel="noopener"><img :src="p.path" :alt="kind" loading="lazy"></a>
                    <v-btn v-if="mine && open" icon="mdi-close" size="x-small" variant="flat" class="rm" :aria-label="$t('c.delete')" @click="removePhoto(p)" />
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        <aside class="d-flex flex-column ga-4">
          <section class="card card-pad">
            <dl class="info">
              <dt>{{ $t('rp.checkedIn') }}</dt><dd>{{ dateTime(j.scheduled_at) }}</dd>
              <dt>{{ $t('rp.odometerIn') }}</dt><dd class="tn">{{ j.odometer_in != null ? `${num(j.odometer_in)} km` : '–' }}</dd>
              <dt>{{ $t('rp.fuel') }}</dt><dd>{{ j.fuel_level != null ? FUEL[j.fuel_level] : '–' }}</dd>
              <dt>{{ $t('rp.belongings') }}</dt><dd>{{ j.belongings || '–' }}</dd>
              <dt>{{ $t('rp.promisedAt') }}</dt><dd :class="{ 'text-error': late }">{{ j.promised_at ? dateTime(j.promised_at) : '–' }}<span v-if="late"> · {{ $t('rp.promisedLate') }}</span></dd>
              <dt>{{ $t('job.technicians') }}</dt><dd>{{ j.technicians.map((x) => x.user?.full_name).join(', ') || $t('rp.noTech') }}</dd>
              <template v-if="j.started_at"><dt>{{ $t('job.startedAt') }}</dt><dd>{{ dateTime(j.started_at) }}</dd></template>
              <template v-if="j.note"><dt>{{ $t('c.note') }}</dt><dd>{{ j.note }}</dd></template>
            </dl>
            <div v-if="open" class="small muted mt-3">{{ $t('rp.handbackLater') }}</div>
          </section>

          <section class="card card-pad">
            <div class="section-title"><v-icon icon="mdi-history" size="18" class="muted" /> {{ $t('rp.history') }}</div>
            <div v-if="!history.length" class="small muted">{{ $t('rp.noHistory') }}</div>
            <router-link v-for="h in history" :key="h.id" :to="h.job_type === 'repair' ? `/repairs/${h.id}` : `/jobs/${h.id}`" class="hist">
              <span class="ic-tile" :class="h.job_type === 'repair' ? 'tone-primary' : 'tone-violet'"><v-icon :icon="h.job_type === 'repair' ? 'mdi-car-wrench' : 'mdi-wrench-outline'" /></span>
              <div class="min0">
                <div class="font-weight-medium">{{ h.number }} <span class="small muted">· {{ h.job_type === 'repair' ? $t(`rp.st.${h.repair_status}`) : $t(`st.${h.status}`) }}</span></div>
                <div class="small muted ell">{{ date(h.scheduled_at) }}<template v-if="h.odometer_in != null"> · {{ num(h.odometer_in) }} km</template><template v-if="h.symptom"> · {{ h.symptom }}</template></div>
              </div>
            </router-link>
          </section>
        </aside>
      </div>

      <v-dialog v-model="edit.show" max-width="720" persistent>
        <v-card>
          <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('rp.editIntake') }}</v-card-title>
          <v-card-text class="px-5">
            <div class="form">
              <v-text-field v-model="edit.odometer_in" :label="`${$t('rp.odometerIn')} *`" inputmode="numeric" suffix="km" @update:model-value="(v) => (edit.odometer_in = String(v || '').replace(/\D/g, '').slice(0, 7))" />
              <div>
                <div class="lbl">{{ $t('rp.fuel') }}</div>
                <v-btn-toggle v-model="edit.fuel_level" density="comfortable" variant="outlined" divided color="primary" style="height: 40px">
                  <v-btn v-for="(f, i) in FUEL" :key="i" :value="i" size="small">{{ f }}</v-btn>
                </v-btn-toggle>
              </div>
              <div class="span2">
                <div class="lbl">{{ $t('rp.systems') }}</div>
                <v-chip-group v-model="edit.system_ids" multiple filter column color="primary">
                  <v-chip v-for="s in systems.filter((x) => x.is_active || edit.system_ids.includes(x.id))" :key="s.id" :value="s.id" variant="outlined" size="small">{{ locName(s, locale) }}</v-chip>
                </v-chip-group>
              </div>
              <v-textarea v-model="edit.symptom" :label="`${$t('rp.symptom')} *`" rows="3" auto-grow class="span2" maxlength="2000" />
              <v-text-field v-model="edit.belongings" :label="$t('rp.belongings')" maxlength="255" />
              <DateField v-model="edit.promised_at" time :label="$t('rp.promisedAt')" />
              <v-select v-model="edit.technician_ids" :items="edit.techs" item-title="full_name" item-value="id" multiple chips closable-chips :label="$t('job.technicians')" class="span2" />
              <v-text-field v-model="edit.note" :label="$t('c.note')" class="span2" />
            </div>
          </v-card-text>
          <v-card-actions class="px-5 pb-4">
            <v-spacer /><v-btn variant="text" @click="edit.show = false">{{ $t('c.cancel') }}</v-btn>
            <v-btn variant="flat" color="primary" :loading="busy" :disabled="edit.odometer_in === '' || !edit.symptom?.trim()" @click="saveEdit">{{ $t('c.save') }}</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </template>
  </div>
</template>

<style scoped>
.chip { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.stepper { display: flex; border: 1px solid var(--c-border); border-radius: var(--r-md); overflow: hidden; background: var(--c-surface); }
.step { flex: 1; min-width: 0; padding: 10px 6px; font-size: var(--fs-xs); color: var(--c-faint); background: transparent; border: 0; border-right: 1px solid var(--c-border); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: inline-flex; align-items: center; justify-content: center; gap: 4px; cursor: pointer; font-family: inherit; }
.step:last-child { border-right: 0; }
.step:not(:disabled):hover { background: var(--c-hover); color: var(--c-text); }
.step:disabled { cursor: default; }
.step.done { color: var(--c-success); }
.step.cur { background: var(--c-primary-soft); color: var(--c-primary-text); font-weight: 700; }
.alert { display: flex; gap: var(--sp-3); align-items: flex-start; padding: var(--sp-3) var(--sp-4); border-radius: var(--r-md); font-size: var(--fs-sm); }
.alert .txt { color: var(--c-text); }
.grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
.symptom { white-space: pre-wrap; font-size: var(--fs-md); }
.info { display: grid; grid-template-columns: auto 1fr; gap: var(--sp-2) var(--sp-4); margin: 0; font-size: var(--fs-sm); }
.info dt { color: var(--c-muted); white-space: nowrap; } .info dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.tn { font-variant-numeric: tabular-nums; }
.ph-cols { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-4); }
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: var(--sp-2); }
.thumb { position: relative; aspect-ratio: 4 / 3; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.thumb .rm { position: absolute; top: 4px; right: 4px; }
.no-photo { border: 1px dashed var(--c-border); border-radius: var(--r-sm); padding: var(--sp-4); text-align: center; font-size: var(--fs-xs); }
.hist { display: flex; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; text-decoration: none; color: inherit; border-top: 1px solid var(--c-border); }
.hist:first-of-type { border-top: 0; }
.min0 { min-width: 0; } .ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2) var(--sp-3); }
.form > * { align-self: start; }
.span2 { grid-column: span 2; }
.lbl { font-size: var(--fs-xs); color: var(--c-muted); margin-bottom: 4px; }
@media (max-width: 1100px) { .grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 700px) { .ph-cols { grid-template-columns: minmax(0, 1fr); } .step { font-size: 11px; } }
</style>
