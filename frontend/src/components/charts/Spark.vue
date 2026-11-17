<script setup>
// เส้นแนวโน้มเล็กในการ์ด KPI — ไม่มีแกน/ตัวเลข ใช้ดูทิศทางอย่างเดียว (ค่าจริงอยู่ในการ์ด/ตาราง)
// น้อยกว่า 2 จุด = ไม่วาด (เส้นจุดเดียวไม่มีความหมาย)
import { computed } from 'vue';

const props = defineProps({
  values: { type: Array, default: () => [] },
  color: { type: String, default: 'var(--c-navy)' },
});
const W = 120;
const H = 36;
const pts = computed(() => {
  const v = props.values.map((x) => Number(x) || 0);
  if (v.length < 2) return null;
  const max = Math.max(...v);
  const min = Math.min(0, ...v);
  const span = max - min || 1;
  return v.map((x, i) => [(i / (v.length - 1)) * W, H - 3 - ((x - min) / span) * (H - 6)]);
});
const line = computed(() => pts.value?.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
const area = computed(() => (pts.value ? `${line.value} L${W},${H} L0,${H} Z` : ''));
</script>

<template>
  <svg v-if="pts" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="spark" aria-hidden="true">
    <path :d="area" :style="{ fill: color }" class="spark-area" />
    <path :d="line" :style="{ stroke: color }" class="spark-line" vector-effect="non-scaling-stroke" />
  </svg>
</template>

<style scoped>
.spark { width: 100%; height: 36px; display: block; overflow: visible; }
.spark-area { opacity: 0.12; }
.spark-line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
</style>
