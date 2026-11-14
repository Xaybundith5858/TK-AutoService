<script setup>
// ช่องกรอกจำนวนเต็ม (LAK / จำนวน) แสดงคั่นหลักพัน — decimals > 0 สำหรับสกุลต่างประเทศ (ค่าเป็น string)
import { computed } from 'vue';

const props = defineProps({
  modelValue: { type: [Number, String], default: null },
  decimals: { type: Number, default: 0 },
  suffix: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue']);

const text = computed(() => {
  if (props.modelValue === null || props.modelValue === undefined || props.modelValue === '') return '';
  const [i, d] = String(props.modelValue).split('.');
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return d !== undefined ? `${int}.${d}` : int;
});

function onInput(v) {
  let s = String(v || '').replace(/,/g, '').replace(props.decimals ? /[^\d.]/g : /\D/g, '');
  if (props.decimals) {
    const [i, ...rest] = s.split('.');
    s = rest.length ? `${i}.${rest.join('').slice(0, props.decimals)}` : i;
    emit('update:modelValue', s === '' ? null : s);
  } else {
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
