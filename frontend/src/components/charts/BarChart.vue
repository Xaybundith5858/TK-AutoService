<script setup>
// กราฟแท่งแนวตั้ง (ซ้อนได้) — ช่วงเวลา × ชุดข้อมูล เช่น ยอดขายสินค้า + ค่าบริการ ต่อวัน/เดือน
// series: [{ key, label, color, values: number[] }] · fmt(v) = ข้อความเต็มใน tooltip · short(v) = ตัวเลขย่อบนแกน
// แกนเดียว ฐานที่ 0 · ช่องว่าง 2px ระหว่างชั้น · วางเมาส์ดูค่าทุกชุดของช่วงนั้น
import { computed, ref, onMounted, onBeforeUnmount } from 'vue';

const props = defineProps({
  labels: { type: Array, required: true },
  series: { type: Array, required: true },
  fmt: { type: Function, required: true },
  short: { type: Function, required: true },
  height: { type: Number, default: 240 },
  ariaLabel: { type: String, default: '' },
  totalLabel: { type: String, default: '' },
});
const box = ref(null);
const W = ref(600);
let ro;
onMounted(() => {
  ro = new ResizeObserver(([e]) => { W.value = Math.max(260, Math.round(e.contentRect.width)); });
  if (box.value) ro.observe(box.value);
});
onBeforeUnmount(() => ro?.disconnect());

const AX = 48; // แกนซ้าย
const TOP = 10;
const BOT = 24; // ชื่อช่วงเวลา
const totals = computed(() => props.labels.map((_, i) => props.series.reduce((a, s) => a + Math.max(0, Number(s.values[i]) || 0), 0)));
const max = computed(() => {
  const m = Math.max(1, ...totals.value);
  const p = 10 ** Math.floor(Math.log10(m));
  return Math.ceil(m / p) * p; // ปัดขึ้นเป็นเลขกลม
});
const plotH = computed(() => props.height - TOP - BOT);
const y = (v) => TOP + plotH.value - (v / max.value) * plotH.value;
const slot = computed(() => (W.value - AX) / Math.max(1, props.labels.length));
const bw = computed(() => Math.max(4, Math.min(44, slot.value * 0.62)));
const every = computed(() => Math.max(1, Math.ceil(props.labels.length / Math.floor((W.value - AX) / 64))));
const ticks = computed(() => [0, 0.5, 1].map((f) => ({ v: max.value * f, y: y(max.value * f) })));
const stacks = computed(() => props.labels.map((_, i) => {
  let base = 0;
  const segs = [];
  props.series.forEach((s, k) => {
    const v = Math.max(0, Number(s.values[i]) || 0);
    if (!v) return;
    const y1 = y(base + v);
    const y0 = y(base);
    segs.push({ k, color: s.color, y: y1, h: Math.max(1, y0 - y1 - (segs.length ? 2 : 0)) });
    base += v;
  });
  if (segs.length) segs[segs.length - 1].top = true;
  return { x: AX + slot.value * i + (slot.value - bw.value) / 2, cx: AX + slot.value * i + slot.value / 2, segs };
}));
const hover = ref(null);
const tipLeft = computed(() => {
  if (hover.value === null) return 0;
  const x = stacks.value[hover.value].cx;
  return Math.min(Math.max(x, 110), W.value - 110);
});
</script>

<template>
  <div ref="box" class="bc">
    <svg :width="W" :height="height" :viewBox="`0 0 ${W} ${height}`" role="img" :aria-label="ariaLabel" @mouseleave="hover = null">
      <g v-for="tk in ticks" :key="tk.v">
        <line :x1="AX" :x2="W" :y1="tk.y" :y2="tk.y" :class="tk.v ? 'grid' : 'base'" />
        <text :x="AX - 8" :y="tk.y + 4" text-anchor="end" class="axis">{{ short(tk.v) }}</text>
      </g>
      <g v-for="(st, i) in stacks" :key="i" @mouseenter="hover = i">
        <rect :x="AX + slot * i" :y="0" :width="slot" :height="height - BOT" fill="transparent" />
        <rect v-if="hover === i" :x="AX + slot * i + 2" :y="TOP" :width="slot - 4" :height="plotH" class="hl" rx="4" />
        <path
          v-for="sg in st.segs" :key="sg.k"
          :d="sg.top
            ? `M${st.x},${sg.y + sg.h} V${sg.y + Math.min(4, sg.h)} Q${st.x},${sg.y} ${st.x + Math.min(4, bw / 2)},${sg.y} H${st.x + bw - Math.min(4, bw / 2)} Q${st.x + bw},${sg.y} ${st.x + bw},${sg.y + Math.min(4, sg.h)} V${sg.y + sg.h} Z`
            : `M${st.x},${sg.y} H${st.x + bw} V${sg.y + sg.h} H${st.x} Z`"
          :style="{ fill: sg.color }" class="seg"
        />
        <text v-if="i % every === 0" :x="st.cx" :y="height - 6" text-anchor="middle" class="axis">{{ labels[i] }}</text>
      </g>
    </svg>
    <div v-if="hover !== null" class="tip" :style="{ left: `${tipLeft}px` }">
      <div class="tip-h">{{ labels[hover] }}</div>
      <div v-for="s in series" :key="s.key" class="tip-r"><i :style="{ background: s.color }" /><span>{{ s.label }}</span><b class="num">{{ fmt(s.values[hover] || 0) }}</b></div>
      <div v-if="series.length > 1" class="tip-r tot"><span>{{ totalLabel }}</span><b class="num">{{ fmt(totals[hover]) }}</b></div>
    </div>
    <div v-if="series.length > 1" class="legend">
      <span v-for="s in series" :key="s.key"><i :style="{ background: s.color }" />{{ s.label }}</span>
    </div>
  </div>
</template>

<style scoped>
.bc { position: relative; width: 100%; }
svg { display: block; overflow: visible; }
.grid { stroke: var(--c-border); stroke-width: 1; stroke-dasharray: 2 4; }
.base { stroke: var(--c-border-strong); stroke-width: 1; }
.axis { font-size: 12px; fill: var(--c-faint); font-variant-numeric: tabular-nums; }
.hl { fill: var(--c-hover); }
.seg { transition: opacity 0.15s; }
.tip {
  position: absolute; top: 0; transform: translateX(-50%); pointer-events: none; z-index: 2; min-width: 220px;
  background: var(--c-surface); border: 1px solid var(--c-border-strong); border-radius: var(--r-sm); box-shadow: var(--shadow-overlay);
  padding: 8px 10px; font-size: var(--fs-xs);
}
.tip-h { font-weight: 700; margin-bottom: 4px; }
.tip-r { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.tip-r b { margin-left: auto; padding-left: 12px; }
.tip-r.tot { border-top: 1px solid var(--c-border); margin-top: 4px; padding-top: 4px; color: var(--c-muted); }
.tip-r i, .legend i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; flex: none; }
.legend { display: flex; gap: var(--sp-4); flex-wrap: wrap; font-size: var(--fs-xs); color: var(--c-muted); margin-top: var(--sp-2); }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
</style>
