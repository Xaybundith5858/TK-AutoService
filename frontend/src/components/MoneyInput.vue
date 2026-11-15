<script setup>
// ช่องกรอกตัวเลข แสดงคั่นหลักพัน
// - satang: ผู้ใช้พิมพ์เป็นบาท (ทศนิยม 2) ค่าใน v-model เป็นสตางค์จำนวนเต็ม (เงินฐาน THB กฎ E1)
// - decimals > 0: ยอดสกุลต่างประเทศ ค่าเป็น string · ไม่ระบุ: จำนวนเต็ม (จำนวน / กีบ)
import { computed, ref, watch } from 'vue';
import D from '../utils/decimal';

const props = defineProps({
  modelValue: { type: [Number, String], default: null },
  decimals: { type: Number, default: 0 },
  satang: { type: Boolean, default: false },
  suffix: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue']);

const group = (s) => {
  const [i, d] = String(s).split('.');
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return d !== undefined ? `${int}.${d}` : int;
};
const empty = (v) => v === null || v === undefined || v === '';

// โหมดสตางค์เก็บข้อความที่พิมพ์ไว้เอง เพื่อพิมพ์ "5700." ต่อได้โดยไม่ถูกจัดรูปใหม่ระหว่างพิมพ์
const raw = ref('');
const fromModel = (v) => (empty(v) ? '' : D.fromCents(v).replace(/\.00$/, ''));
watch(() => props.modelValue, (v) => {
  if (!props.satang) return;
  if (empty(v) ? raw.value !== '' : D.cents(raw.value || '0') !== Number(v)) raw.value = fromModel(v);
}, { immediate: true });

const dec = computed(() => (props.satang ? 2 : props.decimals));
const text = computed(() => {
  if (props.satang) return raw.value === '' ? '' : group(raw.value);
  return empty(props.modelValue) ? '' : group(props.modelValue);
});

function onInput(v) {
  let s = String(v || '').replace(/,/g, '').replace(dec.value ? /[^\d.]/g : /\D/g, '');
  if (dec.value) {
    const [i, ...rest] = s.split('.');
    s = rest.length ? `${i.replace(/^0+(?=\d)/, '').slice(0, 13)}.${rest.join('').slice(0, dec.value)}` : i.replace(/^0+(?=\d)/, '').slice(0, 13);
    if (props.satang) {
      raw.value = s;
      emit('update:modelValue', s === '' || s === '.' ? null : D.cents(s));
    } else emit('update:modelValue', s === '' ? null : s);
  } else {
    // จำนวนเต็ม (กีบ/จำนวน): ตัดส่วนหลังจุดทิ้ง ไม่ใช่ลบจุดแล้วต่อเลข (พิมพ์ 2500000.75 ต้องได้ 2,500,000 ไม่ใช่ 250,000,075)
    s = String(v || '').replace(/,/g, '').split('.')[0].replace(/\D/g, '');
    s = s.replace(/^0+(?=\d)/, '').slice(0, 15);
    emit('update:modelValue', s === '' ? null : Number(s));
  }
}
</script>

<template>
  <v-text-field :model-value="text" inputmode="decimal" class="money" :suffix="suffix" @update:model-value="onInput" />
</template>

<style scoped>
.money :deep(input) { text-align: right; font-variant-numeric: tabular-nums; }
</style>
