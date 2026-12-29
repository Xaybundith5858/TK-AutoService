<script setup>
// ใบรับรถเข้าซ่อม (หมวด J, R-1): ลูกค้า + รถ + เลขไมล์ (บังคับ, ใช้กับประกันแบบ กม.) + อาการ + สภาพรถ/รูป → งานซ่อมขั้น "ຮັບລົດ / ກວດ"
// ยังไม่มีบิล ไม่แตะเงินหรือ stock
import { ref, computed, watch, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import PageHeader from '../components/PageHeader.vue';
import DateField from '../components/DateField.vue';
import CustomerQuickAdd from '../components/CustomerQuickAdd.vue';
import VehicleDialog from '../components/VehicleDialog.vue';
import { fromLocalInput, date, num, locName } from '../utils/format';
import { carOf } from '../utils/repair';

const app = useApp();
const router = useRouter();
// OD-2: มาจากหน้าลูกค้า (router state { customer, vehicle }) — ไม่ใช้ query เพราะ router-view ผูก key กับ fullPath
const fromCustomer = { ...(window.history.state || {}) };
let wantVehicle = Number(fromCustomer.vehicle) || null;
const { t, locale } = useI18n();

// ----- ลูกค้า / รถ -----
const customers = ref([]);
const customer = ref(null);
const custQ = ref('');
const quickCust = ref(false);
const canAddCust = app.can('customers.manage');
let custTimer;
function searchCustomers(q) {
  clearTimeout(custTimer);
  custTimer = setTimeout(async () => {
    try { customers.value = (await api.get('/customers', { q, active: 1, limit: 30 })).rows; } catch (e) { app.fail(e); }
  }, 250);
}
const custTitle = (c) => (c ? `${c.name}${c.phone ? ` · ${c.phone}` : ''}` : '');
// ลูกค้าใหม่ในใบรับรถ: งานซ่อมต้องมีรถ → เปิดหน้าต่างเพิ่มรถให้เลย (C67)
function onCustCreated(c) { customers.value = [c, ...customers.value]; customer.value = c; if (!loose.value) carDlg.value = true; }
const vehicles = ref([]);
const vehicleId = ref(null);
const carDlg = ref(false);
// C96: ลูกค้าถอดชิ้นส่วนมาเอง (หัวฉีด/ปั๊ม) ไม่มีรถ → ไม่ต้องเลือกรถ/เลขไมล์ แต่ต้องบอกว่ารับอะไรมา
const loose = ref(false);
const looseItems = ref('');
watch(loose, (v) => { if (v) { vehicleId.value = null; odometer.value = ''; fuel.value = null; } else if (vehicles.value.length === 1) vehicleId.value = vehicles.value[0].id; });
const vehicleTitle = (v) => [v.plate, carOf(v)].filter(Boolean).join(' · ');
watch(customer, async (c) => {
  vehicleId.value = null; vehicles.value = [];
  if (!c) return;
  try { vehicles.value = (await api.get('/vehicles', { customer_id: c.id, limit: 100 })).rows; } catch (e) { app.fail(e); }
  if (loose.value) return;
  if (wantVehicle && vehicles.value.some((v) => v.id === wantVehicle)) vehicleId.value = wantVehicle;
  else if (vehicles.value.length === 1) vehicleId.value = vehicles.value[0].id;
  wantVehicle = null;
});
function onCarSaved(v) { vehicles.value = [...vehicles.value, v]; vehicleId.value = v.id; }

// ----- ประวัติรถ + ประกันที่ยังไม่หมด -----
const history = ref([]);
const warranties = ref([]);
watch(vehicleId, async (id) => {
  history.value = []; warranties.value = [];
  if (!id) return;
  try {
    [history.value, warranties.value] = await Promise.all([
      api.get('/jobs', { vehicle_id: id, limit: 6 }).then((r) => r.rows),
      api.get('/warranties', { vehicle_id: id, active: '1' }),
    ]);
  } catch (e) { app.fail(e); }
});
// C41: ใบงานซ่อมที่เปิดอยู่และยังไม่ปิดบิลของรถคันนี้ → ไม่เปิดใบใหม่ ให้ไปเพิ่มรายการในใบเดิม (server ตรวจซ้ำ)
const openJob = computed(() => history.value.find((h) => h.job_type === 'repair' && !h.closed_at && !['delivered', 'cancelled'].includes(h.repair_status)) || null);
const lastOdo = computed(() => Math.max(0, ...history.value.map((j) => j.odometer_in || 0)));

// ----- ฟอร์ม -----
const odometer = ref('');
const fuel = ref(null);
const systems = ref([]);
const systemIds = ref([]);
const symptom = ref('');
const belongings = ref('');
const promisedAt = ref('');
const techs = ref([]);
const techIds = ref([]);
const note = ref('');
const photos = ref([]); // { file, url }
const busy = ref(false);
const odoNum = computed(() => (odometer.value === '' ? null : Number(odometer.value)));
const odoLow = computed(() => odoNum.value != null && lastOdo.value > 0 && odoNum.value < lastOdo.value);
const ready = computed(() => customer.value && (loose.value ? looseItems.value.trim() : vehicleId.value && !openJob.value && odoNum.value != null) && symptom.value.trim());
const FUEL = computed(() => [t('rp.fuel0'), '¼', '½', '¾', t('rp.fuel4')]);

onMounted(async () => {
  searchCustomers('');
  const cid = Number(fromCustomer.customer);
  if (cid) {
    window.history.replaceState({ ...window.history.state, customer: null, vehicle: null }, '');
    try { const c = await api.get(`/customers/${cid}`); customers.value = [c, ...customers.value.filter((x) => x.id !== c.id)]; customer.value = c; } catch (e) { app.fail(e); }
  }
  try {
    [systems.value, techs.value] = await Promise.all([
      api.get('/repair-systems', { active: '1', limit: 100 }).then((r) => r.rows),
      api.get('/staff', { role: 'technician' }),
    ]);
  } catch (e) { app.fail(e); }
});
function onOdo(v) { odometer.value = String(v || '').replace(/\D/g, '').slice(0, 7); }
function addPhotos(e) {
  for (const file of e.target.files || []) photos.value.push({ file, url: URL.createObjectURL(file) });
  e.target.value = '';
}
function removePhoto(i) { URL.revokeObjectURL(photos.value[i].url); photos.value.splice(i, 1); }

async function save() {
  if (!ready.value || busy.value) return;
  busy.value = true;
  try {
    const j = await api.post('/repairs', {
      customer_id: customer.value.id,
      ...(loose.value ? { loose_items: looseItems.value.trim() } : { vehicle_id: vehicleId.value, odometer_in: odoNum.value, fuel_level: fuel.value }),
      system_ids: systemIds.value, symptom: symptom.value.trim(), belongings: belongings.value.trim() || null,
      promised_at: fromLocalInput(promisedAt.value), technician_ids: techIds.value, note: note.value.trim() || null,
    });
    let failed = 0;
    for (const p of photos.value) {
      try { await api.upload(`/jobs/${j.id}/photos`, p.file, { kind: 'before' }); } catch { failed += 1; }
    }
    if (failed) app.warn(t('rp.photoFailed', { n: failed })); else app.ok(t('rp.saved', { n: j.number }));
    router.push(`/repairs/${j.id}`);
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
</script>

<template>
  <div class="page">
    <PageHeader :title="$t('nav.repairIntake')" :subtitle="$t('rp.intakeSub')" back="/repairs">
      <v-btn variant="text" to="/repairs">{{ $t('c.cancel') }}</v-btn>
      <v-btn variant="flat" color="primary" prepend-icon="mdi-check" :disabled="!ready" :loading="busy" @click="save">{{ $t('rp.save') }}</v-btn>
    </PageHeader>

    <div v-if="openJob" class="alert tone-error mb-4">
      <v-icon icon="mdi-car-wrench" />
      <div class="flex-grow-1">
        <b>{{ $t('err.REPAIR_OPEN_JOB', { number: openJob.number }) }}</b>
        <div class="small">{{ $t('rp.openJobHint') }}</div>
      </div>
      <v-btn variant="flat" color="primary" size="small" :to="`/repairs/${openJob.id}`" append-icon="mdi-arrow-right">{{ $t('rp.openJobGo', { n: openJob.number }) }}</v-btn>
    </div>
    <div v-if="warranties.length" class="alert tone-warning mb-4">
      <v-icon icon="mdi-shield-alert-outline" />
      <div>
        <b>{{ $t('rp.warrantyAlert') }}</b>
        <div v-for="w in warranties" :key="w.id" class="txt">{{ $t('rp.warrantyLeft', { d: w.description, e: [w.end_date ? date(w.end_date) : '', w.end_km != null ? `${num(w.end_km)} km` : ''].filter(Boolean).join(' · ') }) }} · {{ w.job?.number }}</div>
        <div class="small">{{ $t('rp.warrantyHint') }}</div>
      </div>
    </div>

    <div class="grid">
      <div class="d-flex flex-column ga-4">
        <section class="card card-pad">
          <div class="section-title"><v-icon icon="mdi-car-outline" size="18" class="muted" /> {{ $t('rp.customerCar') }}</div>
          <v-btn-toggle v-model="loose" mandatory divided variant="outlined" color="primary" class="kind mb-3" data-testid="intake-kind">
            <v-btn :value="false" prepend-icon="mdi-car-outline">{{ $t('ls.car') }}</v-btn>
            <v-btn :value="true" prepend-icon="mdi-engine-outline" data-testid="intake-loose">{{ $t('ls.parts') }}</v-btn>
          </v-btn-toggle>
          <div class="form">
            <v-autocomplete
              v-model="customer" :items="customers" :item-title="custTitle" return-object clearable no-filter :label="`${$t('c.customer')} *`"
              prepend-inner-icon="mdi-account-outline" class="span2" @update:search="(v) => { custQ = v || ''; searchCustomers(v); }"
            >
              <template v-if="canAddCust && customers.length" #append-item>
                <v-divider />
                <v-list-item prepend-icon="mdi-account-plus-outline" class="text-primary" @click="quickCust = true">
                  <v-list-item-title>{{ custQ ? $t('cust.addNamed', { q: custQ }) : $t('cust.quickAdd') }}</v-list-item-title>
                </v-list-item>
              </template>
              <template v-if="canAddCust" #no-data>
                <v-list-item prepend-icon="mdi-account-plus-outline" class="text-primary" @click="quickCust = true">
                  <v-list-item-title>{{ custQ ? $t('cust.addNamed', { q: custQ }) : $t('cust.quickAdd') }}</v-list-item-title>
                </v-list-item>
              </template>
            </v-autocomplete>
            <v-text-field v-if="loose" v-model="looseItems" :label="`${$t('ls.what')} *`" :hint="$t('ls.whatHint')" persistent-hint maxlength="255" class="span2" data-testid="loose-items" />
            <div v-else class="span2 d-flex ga-2 align-start">
              <v-select
                v-model="vehicleId" :items="vehicles" :item-title="vehicleTitle" item-value="id" :label="`${$t('c.vehicle')} *`" :disabled="!customer"
                :no-data-text="$t('rp.noCar')" :placeholder="$t('rp.pickCar')" prepend-inner-icon="mdi-car-outline" class="flex-grow-1"
              />
              <v-btn v-if="canAddCust" variant="tonal" color="primary" :disabled="!customer" prepend-icon="mdi-plus" style="height: 40px" @click="carDlg = true">{{ $t('rp.addCar') }}</v-btn>
            </div>
            <v-text-field
              v-if="!loose" :model-value="odometer" :label="`${$t('rp.odometerIn')} *`" inputmode="numeric" suffix="km" autocomplete="off"
              :hint="odoLow ? $t('rp.odometerLower', { n: num(lastOdo) }) : ''" persistent-hint class="span2" :class="{ warn: odoLow }" @update:model-value="onOdo"
            />
            <div v-if="!loose" class="span2">
              <div class="lbl">{{ $t('rp.fuel') }}</div>
              <v-btn-toggle v-model="fuel" density="comfortable" variant="outlined" divided class="fuel" color="primary">
                <v-btn v-for="(f, i) in FUEL" :key="i" :value="i" size="small">{{ f }}</v-btn>
              </v-btn-toggle>
            </div>
            <div class="span4">
              <div class="lbl">{{ $t('rp.systems') }}</div>
              <!-- ระบบงานซ่อมมาจากข้อมูล (เพิ่มได้ไม่จำกัด): แถวเดียว + เมนู "ອື່ນໆ" เลือกได้ครบ ไม่ขึ้นบรรทัดใหม่ (กฎ design-for-growth) -->
              <div class="sys-row">
                <v-chip-group v-model="systemIds" multiple filter color="primary" class="sys-chips">
                  <v-chip v-for="s in systems" :key="s.id" :value="s.id" variant="outlined" size="small">{{ locName(s, locale) }}</v-chip>
                </v-chip-group>
                <v-menu v-if="systems.length > 5" :close-on-content-click="false" location="bottom end">
                  <template #activator="{ props: mp }">
                    <v-btn v-bind="mp" variant="outlined" size="small" append-icon="mdi-chevron-down" class="sys-more">{{ $t('c.more') }}<template v-if="systemIds.length"> · {{ systemIds.length }}</template></v-btn>
                  </template>
                  <v-list density="comfortable" max-height="360">
                    <v-list-item v-for="s in systems" :key="s.id" :title="locName(s, locale)" @click="systemIds = systemIds.includes(s.id) ? systemIds.filter((x) => x !== s.id) : [...systemIds, s.id]">
                      <template #prepend><v-checkbox-btn :model-value="systemIds.includes(s.id)" density="compact" tabindex="-1" /></template>
                    </v-list-item>
                  </v-list>
                </v-menu>
              </div>
            </div>
            <v-textarea v-model="symptom" :label="`${$t('rp.symptom')} *`" rows="3" auto-grow class="span4" counter="2000" maxlength="2000" />
            <v-text-field v-model="belongings" :label="$t('rp.belongings')" maxlength="255" class="span2" />
            <DateField v-model="promisedAt" time :label="$t('rp.promisedAt')" class="span2" />
            <v-select v-model="techIds" :items="techs" item-title="full_name" item-value="id" multiple chips closable-chips :label="$t('job.technicians')" class="span2" />
            <v-text-field v-model="note" :label="$t('c.note')" class="span2" />
          </div>
        </section>

        <section class="card card-pad">
          <div class="section-title d-flex align-center ga-2">
            <v-icon icon="mdi-camera-outline" size="18" class="muted" /> {{ $t('rp.photosIntake') }}
            <v-spacer /><span class="small muted">{{ photos.length }}</span>
          </div>
          <div class="photos">
            <div v-for="(p, i) in photos" :key="p.url" class="ph has">
              <img :src="p.url" :alt="$t('rp.photosIntake')">
              <v-btn icon="mdi-close" size="x-small" variant="flat" class="rm" :aria-label="$t('c.delete')" @click="removePhoto(i)" />
            </div>
            <label class="ph add">
              <v-icon icon="mdi-camera-plus-outline" size="24" /><span>{{ $t('rp.addPhotos') }}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden @change="addPhotos">
            </label>
          </div>
          <div class="small muted mt-2">{{ $t('rp.photoHint') }}</div>
        </section>
      </div>

      <aside class="d-flex flex-column ga-4">
        <section class="card card-pad">
          <div class="section-title"><v-icon icon="mdi-history" size="18" class="muted" /> {{ $t('rp.history') }}</div>
          <div v-if="!vehicleId" class="small muted">{{ $t(loose ? 'ls.noHistory' : 'rp.pickCar') }}</div>
          <div v-else-if="!history.length" class="small muted">{{ $t('rp.noHistory') }}</div>
          <router-link v-for="h in history" :key="h.id" :to="h.job_type === 'repair' ? `/repairs/${h.id}` : `/jobs/${h.id}`" class="hist">
            <span class="ic-tile" :class="h.job_type === 'repair' ? 'tone-primary' : 'tone-violet'"><v-icon :icon="h.job_type === 'repair' ? 'mdi-car-wrench' : 'mdi-wrench-outline'" /></span>
            <div class="min0">
              <div class="font-weight-medium">{{ h.number }} <span class="small muted">· {{ h.job_type === 'repair' ? $t(`rp.st.${h.returned_at ? 'returned' : h.repair_status}`) : $t(`st.${h.status}`) }}</span></div>
              <div class="small muted ell">{{ date(h.scheduled_at) }}<template v-if="h.odometer_in != null"> · {{ num(h.odometer_in) }} km</template><template v-if="h.symptom"> · {{ h.symptom }}</template></div>
            </div>
          </router-link>
        </section>
      </aside>
    </div>

    <CustomerQuickAdd v-model="quickCust" :seed="custQ" :hint="$t('rp.phoneHint')" @created="onCustCreated" />
    <VehicleDialog v-model="carDlg" :customer-id="customer?.id || null" @saved="onCarSaved" />
  </div>
</template>

<style scoped>
.sys-row { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; }
.sys-chips { flex: 1 1 auto; min-width: 0; }
.sys-chips :deep(.v-slide-group__container) { mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); } /* ขอบขวาจาง = บอกว่าเลื่อนดูต่อได้ */
.sys-more { flex: 0 0 auto; }
.grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: var(--sp-4); align-items: start; }
.form { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-2) var(--sp-3); }
.span2 { grid-column: span 2; } .span4 { grid-column: span 4; }
.lbl { font-size: var(--fs-xs); color: var(--c-muted); margin-bottom: 4px; }
.form > * { align-self: start; }
@media (max-width: 480px) { .kind { width: 100%; } .kind :deep(.v-btn) { flex: 1 1 0; min-width: 0; } }
.fuel { height: 40px !important; width: 100%; }
.fuel :deep(.v-btn) { flex: 1 1 0; min-width: 0; }
.warn :deep(.v-messages__message) { color: var(--c-warning); }
.alert { display: flex; gap: var(--sp-3); align-items: flex-start; padding: var(--sp-3) var(--sp-4); border-radius: var(--r-md); font-size: var(--fs-sm); }
.alert .txt { color: var(--c-text); }
.photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: var(--sp-2); }
.ph { position: relative; aspect-ratio: 4 / 3; border-radius: var(--r-sm); border: 1px solid var(--c-border); overflow: hidden; }
.ph img { width: 100%; height: 100%; object-fit: cover; display: block; }
.ph .rm { position: absolute; top: 4px; right: 4px; }
.ph.add { border-style: dashed; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; color: var(--c-muted); font-size: var(--fs-xs); cursor: pointer; background: var(--c-surface-2); }
.ph.add:hover { color: var(--c-text); border-color: var(--c-border-strong); }
.hist { display: flex; gap: var(--sp-3); align-items: center; padding: var(--sp-2) 0; text-decoration: none; color: inherit; border-top: 1px solid var(--c-border); }
.hist:first-of-type { border-top: 0; }
.min0 { min-width: 0; } .ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 1100px) { .grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 700px) { .form { grid-template-columns: repeat(2, minmax(0, 1fr)); } .span4 { grid-column: span 2; } .span2 { grid-column: span 2; } }
</style>
