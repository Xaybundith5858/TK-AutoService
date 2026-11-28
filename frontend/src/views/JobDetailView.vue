<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '../api';
import { useApp } from '../stores/app';
import { thb, date, dateTime, toLocalInput, fromLocalInput } from '../utils/format';
import PageHeader from '../components/PageHeader.vue';
import StatusChip from '../components/StatusChip.vue';
import DateField from '../components/DateField.vue';

const props = defineProps({ id: { type: [String, Number], required: true } });
const app = useApp();
const { t } = useI18n();
const j = ref(null);
const loading = ref(true);
const error = ref('');
const busy = ref(false);

async function load() {
  loading.value = true; error.value = '';
  try {
    j.value = await api.get(`/jobs/${props.id}`);
    // งานซ่อมมีหน้าของตัวเอง (ลิงก์ /jobs/:id จากหน้าลูกค้า/ค้นหา/รายงานยังพามาที่นี่)
    if (j.value.job_type === 'repair') { router.replace(`/repairs/${props.id}`); return; }
  } catch (e) { error.value = app.errText(e); } finally { loading.value = false; }
}
onMounted(load);

const router = useRouter();
const manage = app.can('jobs.manage');
const mine = computed(() => manage || j.value?.technicians.some((x) => x.user_id === app.user.id));
const open = computed(() => ['scheduled', 'in_progress'].includes(j.value?.status));
const balance = computed(() => (j.value ? j.value.order.total_thb - j.value.order.returned_thb - j.value.order.paid_thb : 0));

async function act(action, confirmKey) {
  if (confirmKey && !(await app.confirm(t(confirmKey), j.value.number, action === 'cancel'))) return;
  busy.value = true;
  try { j.value = await api.post(`/jobs/${props.id}/${action}`, {}); app.ok(); } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// แก้นัดหมาย / ช่าง
const edit = ref({ show: false, scheduled_at: '', technician_ids: [], note: '', technicians: [] });
async function openEdit() {
  try {
    edit.value = {
      show: true, scheduled_at: toLocalInput(j.value.scheduled_at), technician_ids: j.value.technicians.map((x) => x.user_id), note: j.value.note || '',
      technicians: await api.get('/staff', { role: 'technician' }),
    };
  } catch (e) { app.fail(e); }
}
async function saveEdit() {
  busy.value = true;
  try {
    j.value = await api.put(`/jobs/${props.id}`, { scheduled_at: fromLocalInput(edit.value.scheduled_at), technician_ids: edit.value.technician_ids, note: edit.value.note });
    edit.value.show = false; app.ok();
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}

// รูปก่อน-หลัง
const uploading = ref('');
async function upload(kind, e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  uploading.value = kind;
  try { await api.upload(`/jobs/${props.id}/photos`, file, { kind }); await load(); } catch (err) { app.fail(err); } finally { uploading.value = ''; }
}
async function removePhoto(p) {
  if (!(await app.confirm(t('job.removePhoto'), '', true))) return;
  try { await api.del(`/jobs/${props.id}/photos/${p.id}`); await load(); } catch (e) { app.fail(e); }
}
const photos = (kind) => j.value.photos.filter((p) => p.kind === kind);
const veh = (v) => (v ? [v.brand, v.model, v.year, v.plate].filter(Boolean).join(' ') : '–');

// แก้วันหมดประกัน
const wEdit = ref({ show: false, id: null, end_date: '' });
async function saveWarranty() {
  try { await api.put(`/warranties/${wEdit.value.id}`, { end_date: wEdit.value.end_date }); wEdit.value.show = false; app.ok(); await load(); } catch (e) { app.fail(e); }
}
</script>

<template>
  <div class="page">
    <v-progress-linear v-if="loading && !j" indeterminate color="primary" />
    <v-alert v-if="error" type="error" variant="tonal">{{ error }} <v-btn size="small" variant="text" @click="load">{{ $t('c.retry') }}</v-btn></v-alert>

    <template v-if="j">
      <PageHeader :title="j.number" back="/jobs">
        <template #subtitle><StatusChip :status="j.status" /> <span>{{ $t('job.scheduledAt') }}: {{ dateTime(j.scheduled_at) }}</span></template>
        <v-btn v-if="manage && open" variant="outlined" prepend-icon="mdi-pencil-outline" @click="openEdit">{{ $t('c.edit') }}</v-btn>
        <!-- ยกเลิกงาน (ทำลาย) ไม่วางข้างปุ่มเริ่มงาน → เมนู ⋮ (UX audit F8) -->
        <v-menu v-if="manage && open">
          <template #activator="{ props: mp }"><v-btn v-bind="mp" variant="outlined" icon="mdi-dots-vertical" :aria-label="$t('c.more')" :title="$t('c.more')" /></template>
          <v-list density="comfortable">
            <v-list-item prepend-icon="mdi-close-circle-outline" base-color="error" :disabled="busy" :title="$t('job.cancel')" @click="act('cancel', 'job.cancelConfirm')" />
          </v-list>
        </v-menu>
        <v-btn variant="flat" v-if="mine && j.status === 'scheduled'" color="primary" prepend-icon="mdi-play" :loading="busy" @click="act('start')">{{ $t('job.start') }}</v-btn>
        <v-btn variant="flat" v-if="mine && j.status === 'in_progress'" color="primary" prepend-icon="mdi-check" :loading="busy" @click="act('complete', 'job.completeConfirm')">{{ $t('job.complete') }}</v-btn>
      </PageHeader>

      <div class="layout">
        <div class="d-flex flex-column ga-4">
          <div class="card">
            <div class="card-pad section-title mb-0">{{ $t('job.workItems') }}</div>
            <v-table>
              <thead><tr><th>{{ $t('c.item') }}</th><th>{{ $t('c.type') }}</th><th class="num">{{ $t('c.qty') }}</th><th v-if="app.can('sales.view')" class="num">{{ $t('c.total') }}</th></tr></thead>
              <tbody>
                <tr v-for="i in j.order.items" :key="i.id">
                  <td><div class="font-weight-medium">{{ i.description }}</div><div v-if="i.product" class="small muted">{{ i.product.sku }}</div></td>
                  <td>{{ i.item_type === 'service' ? $t('c.service') : $t('job.part') }}</td>
                  <td class="num">{{ i.qty }}</td>
                  <td v-if="app.can('sales.view')" class="num">{{ thb(i.line_total_thb) }}</td>
                </tr>
              </tbody>
            </v-table>
            <div v-if="open" class="card-pad small muted">{{ $t('job.stockHint') }}</div>
          </div>

          <div class="card card-pad">
            <div class="section-title">{{ $t('job.photos') }}</div>
            <div class="photo-grid">
              <div v-for="kind in ['before', 'after']" :key="kind">
                <div class="d-flex align-center mb-2">
                  <span class="font-weight-medium">{{ $t(`job.${kind}`) }}</span>
                  <v-spacer />
                  <v-btn v-if="mine" tag="label" variant="text" size="small" color="primary" prepend-icon="mdi-camera-plus-outline" :loading="uploading === kind">
                    {{ $t('job.addPhoto') }}
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden @change="upload(kind, $event)">
                  </v-btn>
                </div>
                <div v-if="!photos(kind).length" class="no-photo muted">{{ $t('job.noPhoto') }}</div>
                <div class="thumbs">
                  <div v-for="p in photos(kind)" :key="p.id" class="thumb">
                    <a :href="p.path" target="_blank" rel="noopener"><img :src="p.path" :alt="$t(`job.${kind}`)" loading="lazy"></a>
                    <v-btn v-if="mine" icon="mdi-close" size="x-small" class="del" :aria-label="$t('c.remove')" @click="removePhoto(p)" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div v-if="j.warranties.length" class="card">
            <div class="card-pad section-title mb-0">{{ $t('job.warranties') }}</div>
            <v-table>
              <thead><tr><th>{{ $t('c.item') }}</th><th>{{ $t('job.warrantyStart') }}</th><th>{{ $t('job.warrantyEnd') }}</th><th /></tr></thead>
              <tbody>
                <tr v-for="w in j.warranties" :key="w.id">
                  <td>{{ w.description }}</td><td>{{ date(w.start_date) }}</td><td>{{ date(w.end_date) }}</td>
                  <td class="text-right"><v-btn v-if="app.can('jobs.approve')" icon="mdi-pencil-outline" variant="text" size="small" :aria-label="$t('c.edit')" @click="wEdit = { show: true, id: w.id, end_date: w.end_date }" /></td>
                </tr>
              </tbody>
            </v-table>
          </div>
        </div>

        <div class="d-flex flex-column ga-4">
          <div class="card card-pad">
            <dl class="dl">
              <dt>{{ $t('c.customer') }}</dt><dd>{{ j.customer?.name || $t('c.walkIn') }}<span v-if="j.customer?.phone" class="muted"> · {{ j.customer.phone }}</span></dd>
              <dt>{{ $t('c.vehicle') }}</dt><dd>{{ veh(j.vehicle) }}</dd>
              <template v-if="j.vehicle?.vin"><dt>VIN</dt><dd>{{ j.vehicle.vin }}</dd></template>
              <dt>{{ $t('job.technicians') }}</dt><dd>{{ j.technicians.map((x) => x.user?.full_name).join(', ') || '–' }}</dd>
              <template v-if="j.started_at"><dt>{{ $t('job.startedAt') }}</dt><dd>{{ dateTime(j.started_at) }}</dd></template>
              <template v-if="j.completed_at"><dt>{{ $t('job.completedAt') }}</dt><dd>{{ dateTime(j.completed_at) }}</dd></template>
              <template v-if="j.note"><dt>{{ $t('c.note') }}</dt><dd>{{ j.note }}</dd></template>
            </dl>
          </div>
          <div v-if="app.can('sales.view')" class="card card-pad">
            <div class="d-flex align-center mb-2">
              <div class="section-title mb-0">{{ $t('job.billing') }}</div><v-spacer />
              <v-btn variant="text" size="small" color="primary" :to="`/orders/${j.order.id}`">{{ j.order.number }}</v-btn>
            </div>
            <div class="sum-row"><span class="muted">{{ $t('c.grandTotal') }}</span><span class="num">{{ thb(j.order.total_thb) }}</span></div>
            <div class="sum-row"><span class="muted">{{ $t('c.paid') }}</span><span class="num">{{ thb(j.order.paid_thb) }}</span></div>
            <div class="sum-row font-weight-bold" :class="{ 'text-warning': balance > 0 }"><span>{{ $t('c.balance') }}</span><span class="num">{{ thb(balance) }}</span></div>
          </div>
        </div>
      </div>
    </template>

    <v-dialog v-model="edit.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('c.edit') }}</v-card-title>
        <v-card-text class="px-5 d-flex flex-column ga-3">
          <DateField v-model="edit.scheduled_at" time :label="$t('job.scheduledAt')" />
          <v-select v-model="edit.technician_ids" :items="edit.technicians" item-title="full_name" item-value="id" multiple chips closable-chips :label="$t('job.technicians')" />
          <v-textarea v-model="edit.note" :label="$t('c.note')" />
        </v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="edit.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" :loading="busy" @click="saveEdit">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="wEdit.show" max-width="460">
      <v-card>
        <v-card-title class="text-subtitle-1 font-weight-bold pt-4 px-5">{{ $t('job.warrantyEnd') }}</v-card-title>
        <v-card-text class="px-5"><DateField v-model="wEdit.end_date" /></v-card-text>
        <v-card-actions class="px-5 pb-4">
          <v-spacer /><v-btn variant="text" @click="wEdit.show = false">{{ $t('c.cancel') }}</v-btn>
          <v-btn variant="flat" color="primary" @click="saveWarranty">{{ $t('c.save') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: var(--sp-4); align-items: start; }
@media (max-width: 1100px) { .layout { grid-template-columns: minmax(0, 1fr); } }
.small { font-size: var(--fs-xs); }
.sum-row { display: flex; justify-content: space-between; padding: var(--sp-1) 0; }
.photo-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-6); }
@media (max-width: 700px) { .photo-grid { grid-template-columns: 1fr; } }
.thumbs { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: var(--sp-2); }
.thumb { position: relative; aspect-ratio: 4 / 3; border: 1px solid var(--c-border); border-radius: var(--r-sm); overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.thumb .del { position: absolute; top: 4px; right: 4px; }
.no-photo { border: 1px dashed var(--c-border); border-radius: var(--r-sm); padding: var(--sp-4); text-align: center; font-size: var(--fs-xs); }
</style>
