<script setup>
// ช่องรถ (ไม่บังคับ) ในฟอร์มเพิ่มลูกค้า — กรอกทะเบียน = สร้างรถให้ลูกค้าคนนี้ตอนบันทึก · ว่าง = ลูกค้าอย่างเดียว
// ยี่ห้อ/รุ่น เลือกจากค่าที่เคยใช้จริง (พิมพ์ใหม่ได้) และเป็นตัวพิมพ์ใหญ่เสมอ (กฎ C66)
import { ref, reactive, computed, watch, onMounted } from 'vue';
import api from '../api';

const props = defineProps({ modelValue: { type: Object, default: null } });
const emit = defineEmits(['update:modelValue']);
const opts = ref({ brands: [], models: {} });
onMounted(async () => { try { opts.value = await api.get('/vehicles/value-options'); } catch { /* ไม่มีตัวเลือก = พิมพ์เอง */ } });

// เก็บค่าในตัวเอง (หลายช่องเปลี่ยนติดกันไม่ทับกัน) แล้วส่งสำเนาออก · ฟอร์มเปิดใหม่ (ค่าว่าง) = ล้าง
const car = reactive({ plate: '', brand: '', model: '' });
watch(() => props.modelValue, (v) => { if (!v) Object.assign(car, { plate: '', brand: '', model: '' }); }, { immediate: true });
function set(k, v) {
  car[k] = k === 'plate' ? (v || '') : String(v || '').toUpperCase();
  emit('update:modelValue', { ...car });
}
const models = computed(() => opts.value.models[car.brand] || [...new Set(Object.values(opts.value.models).flat())]);
</script>

<template>
  <div class="car-fields">
    <div class="text-body-2 font-weight-medium mb-2">{{ $t('veh.optional') }}</div>
    <v-row dense>
      <v-col cols="12" sm="4"><v-text-field :model-value="car.plate" :label="$t('veh.plate')" autocomplete="off" data-testid="car-plate" @update:model-value="set('plate', $event)" /></v-col>
      <v-col cols="12" sm="4"><v-combobox :model-value="car.brand" :items="opts.brands" :label="$t('veh.brand')" :return-object="false" hide-no-data class="upper" data-testid="car-brand" @update:model-value="set('brand', $event)" /></v-col>
      <v-col cols="12" sm="4"><v-combobox :model-value="car.model" :items="models" :label="$t('veh.model')" :return-object="false" hide-no-data class="upper" data-testid="car-model" @update:model-value="set('model', $event)" /></v-col>
    </v-row>
    <div class="muted text-caption">{{ $t('veh.optionalHint') }}</div>
  </div>
</template>

<style scoped>
.car-fields { border-top: 1px solid var(--c-border); padding-top: var(--sp-3); margin-top: var(--sp-2); }
</style>
