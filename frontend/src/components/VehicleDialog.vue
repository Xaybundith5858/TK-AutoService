<script setup>
// เพิ่ม/แก้ไขรถของลูกค้า · ยี่ห้อ/รุ่น/สี เลือกจากค่าที่เคยใช้จริง (พิมพ์ใหม่ได้)
// customerId ระบุ → ผูกกับลูกค้าคนนั้น · ไม่ระบุ → ให้เลือกลูกค้า (หน้าแท็บรถ)
import { ref, computed, watch } from 'vue';
import api from '../api';
import { useI18n } from 'vue-i18n';
import { useApp } from '../stores/app';
import { formatPlate } from '../utils/plate';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  vehicle: { type: Object, default: null },
  customerId: { type: Number, default: null },
});
const emit = defineEmits(['update:modelValue', 'saved']);
const app = useApp();
const { t } = useI18n();

const blank = () => ({ customer_id: null, plate: '', brand: '', model: '', year: null, color: '', vin: '', note: '' });
const form = ref(blank());
const err = ref({});
const busy = ref(false);
const opts = ref({ brands: [], models: {}, colors: [] });
const customers = ref([]);
const custQ = ref('');

watch(() => props.modelValue, async (open) => {
  if (!open) return;
  err.value = {};
  form.value = { ...blank(), ...(props.vehicle || {}) };
  if (props.customerId) form.value.customer_id = props.customerId;
  if (props.vehicle?.customer) customers.value = [props.vehicle.customer];
  try { opts.value = await api.get('/vehicles/value-options'); } catch (e) { app.fail(e); }
}, { immediate: true });

let timer = null;
watch(custQ, (q) => {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try { customers.value = (await api.get('/customers', { q, limit: 20 })).rows; } catch (e) { app.fail(e); }
  }, 250);
});
const models = computed(() => opts.value.models[form.value.brand] || [...new Set(Object.values(opts.value.models).flat())]);
const custTitle = (c) => (c ? [c.name, c.phone].filter(Boolean).join(' · ') : '');

async function save() {
  err.value = {};
  if (!form.value.customer_id) err.value.customer_id = t('c.required');
  if (!String(form.value.plate || '').trim()) err.value.plate = t('c.required');
  if (Object.keys(err.value).length) return;
  busy.value = true;
  try {
    const body = { ...form.value };
    delete body.customer; delete body.id;
    body.plate = formatPlate(body.plate); // C68
    for (const k of ['brand', 'model', 'vin']) if (typeof body[k] === 'string') body[k] = body[k].trim().toUpperCase(); // กฎ C66
    const saved = props.vehicle?.id ? await api.put(`/vehicles/${props.vehicle.id}`, body) : await api.post('/vehicles', body);
    app.ok();
    emit('saved', saved);
    emit('update:modelValue', false);
  } catch (e) { app.fail(e); } finally { busy.value = false; }
}
</script>

<template>
  <v-dialog :model-value="modelValue" max-width="640" @update:model-value="emit('update:modelValue', $event)">
    <v-card>
      <v-card-title class="pt-4 px-5 text-subtitle-1 font-weight-bold">{{ vehicle?.id ? $t('veh.edit') : $t('veh.add') }}</v-card-title>
      <v-card-text class="px-5">
        <v-row dense>
          <v-col v-if="!customerId" cols="12">
            <v-autocomplete
              v-model="form.customer_id" v-model:search="custQ" :items="customers" item-value="id" :item-title="custTitle"
              :label="$t('c.customer') + ' *'" :error-messages="err.customer_id" no-filter hide-no-data autofocus
            />
          </v-col>
          <v-col cols="12" sm="6"><v-text-field v-model="form.plate" :label="$t('veh.plate') + ' *'" :error-messages="err.plate" placeholder="ດຈ 0425" autocomplete="off" @blur="form.plate = formatPlate(form.plate)" /></v-col>
          <v-col cols="12" sm="6"><v-combobox v-model="form.brand" :items="opts.brands" :label="$t('veh.brand')" :return-object="false" hide-no-data class="upper" /></v-col>
          <v-col cols="12" sm="6"><v-combobox v-model="form.model" :items="models" :label="$t('veh.model')" :return-object="false" hide-no-data class="upper" /></v-col>
          <v-col cols="6" sm="3"><v-text-field v-model.number="form.year" :label="$t('veh.year')" type="number" /></v-col>
          <v-col cols="6" sm="3"><v-combobox v-model="form.color" :items="opts.colors" :label="$t('veh.color')" :return-object="false" hide-no-data /></v-col>
          <v-col cols="12"><v-text-field v-model="form.vin" label="VIN" class="upper" /></v-col>
          <v-col cols="12"><v-textarea v-model="form.note" :label="$t('c.note')" rows="2" /></v-col>
        </v-row>
      </v-card-text>
      <v-card-actions class="px-5 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="emit('update:modelValue', false)">{{ $t('c.cancel') }}</v-btn>
        <v-btn variant="flat" color="primary" :loading="busy" @click="save">{{ $t('c.save') }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
