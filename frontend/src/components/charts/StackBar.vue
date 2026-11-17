<script setup>
// แถบซ้อนแถบเดียว (100%) + รายการสัดส่วน เช่น อายุสต็อก 0–90 / 91–180 / ... · ลูกหนี้ตามช่วงเกินกำหนด · การยกเลิกตามประเภท
// segments: [{ key, label, value (≥0), text, tone }] · tone = ชื่อ token สี (navy, success, warning, error, violet, faint)
import { computed } from 'vue';

const props = defineProps({
  segments: { type: Array, required: true },
  emptyText: { type: String, default: '' },
});
const total = computed(() => props.segments.reduce((a, s) => a + Math.max(0, Number(s.value) || 0), 0));
const pct = (s) => (total.value ? (Math.max(0, Number(s.value) || 0) * 100) / total.value : 0);
const pctTxt = (s) => `${(Math.round(pct(s) * 10) / 10).toFixed(1)}%`;
const col = (s) => `var(--c-${s.tone || 'navy'})`;
</script>

<template>
  <div v-if="total > 0" class="sb">
    <div class="sb-bar" role="img" :aria-label="segments.map((s) => `${s.label} ${pctTxt(s)}`).join(', ')">
      <div v-for="s in segments.filter((x) => pct(x) > 0)" :key="s.key" class="sb-seg" :style="{ width: `${pct(s)}%`, background: col(s) }" :title="`${s.label} · ${s.text} · ${pctTxt(s)}`" />
    </div>
    <div class="sb-legend">
      <div v-for="s in segments" :key="s.key" class="sb-item" :class="{ zero: !pct(s) }">
        <div class="sb-name"><i :style="{ background: col(s) }" /><span class="clamp1">{{ s.label }}</span></div>
        <div class="sb-val num">{{ s.text }}</div>
        <div class="sb-pct num">{{ pctTxt(s) }}</div>
      </div>
    </div>
  </div>
  <div v-else class="text-center muted py-6">{{ emptyText }}</div>
</template>

<style scoped>
.sb-bar { display: flex; height: 14px; border-radius: 7px; overflow: hidden; background: var(--c-surface-2); gap: 2px; }
.sb-seg { height: 100%; min-width: 3px; }
.sb-seg:first-child { border-radius: 7px 0 0 7px; }
.sb-seg:last-child { border-radius: 0 7px 7px 0; }
.sb-seg:only-child { border-radius: 7px; }
.sb-legend { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--sp-3); margin-top: var(--sp-4); }
.sb-item { min-width: 0; }
.sb-item.zero { opacity: 0.55; }
.sb-name { display: flex; align-items: center; gap: 6px; font-size: var(--fs-xs); color: var(--c-muted); min-width: 0; }
.sb-name i { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.sb-val { text-align: left; font-size: var(--fs-md); font-weight: 700; margin-top: 2px; }
.sb-pct { text-align: left; font-size: var(--fs-xs); color: var(--c-muted); }
.clamp1 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
