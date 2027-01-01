<script setup>
// แนวโน้ม: แท่ง = ยอดขาย · เส้น = กำไรขั้นต้น / กำไรสุทธิ (แกนเดียว ทุกค่าเป็นเงินสกุลเดียวกัน)
// ค่าติดลบได้ (วันที่จ่ายค่าเช่า กำไรสุทธิต่ำกว่า 0) เส้น 0 เป็นเส้นทึบ · วางเมาส์ดูค่าทุกตัวของช่วงนั้น
// bar: { label, color, values } · lines: [{ key, label, color, values }] · extra: [{ key, label, values }] แสดงใน tooltip เท่านั้น
import { computed, ref, onMounted, onBeforeUnmount } from 'vue';

const props = defineProps({
  labels: { type: Array, required: true },
  bar: { type: Object, required: true },
  lines: { type: Array, default: () => [] },
  extra: { type: Array, default: () => [] },
  fmt: { type: Function, required: true },
  short: { type: Function, required: true },
  height: { type: Number, default: 260 },
  ariaLabel: { type: String, default: '' },
});
const box = ref(null);
const W = ref(600);
let ro;
onMounted(() => {
  ro = new ResizeObserver(([e]) => { W.value = Math.max(260, Math.round(e.contentRect.width)); });
  if (box.value) ro.observe(box.value);
});
onBeforeUnmount(() => ro?.disconnect());

const AX = 52;
const TOP = 10;
const BOT = 24;
const nice = (v) => { const p = 10 ** Math.floor(Math.log10(v)); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
const scale = computed(() => {
  const vals = [...props.bar.values, ...props.lines.flatMap((l) => l.values)].map((v) => Number(v) || 0);
  const hi0 = Math.max(1, ...vals); const lo0 = Math.min(0, ...vals);
  const step = nice((hi0 - lo0) / 4);
  const lo = Math.floor(lo0 / step) * step; const hi = Math.ceil(hi0 / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(v);
  return { lo, hi, ticks };
});
const plotH = computed(() => props.height - TOP - BOT);
const y = (v) => TOP + ((scale.value.hi - v) / (scale.value.hi - scale.value.lo)) * plotH.value;
const n = computed(() => Math.max(1, props.labels.length));
const slot = computed(() => (W.value - AX) / n.value);
const bw = computed(() => Math.max(3, Math.min(36, slot.value * 0.56)));
const cx = (i) => AX + slot.value * i + slot.value / 2;
const every = computed(() => Math.max(1, Math.ceil(n.value / Math.floor((W.value - AX) / 60))));
const bars = computed(() => props.bar.values.map((v0, i) => {
  const v = Number(v0) || 0; const a = y(Math.max(0, v)); const b = y(Math.min(0, v));
  return { i, x: cx(i) - bw.value / 2, y: a, h: Math.max(v ? 1 : 0, b - a) };
}));
const paths = computed(() => props.lines.map((l) => ({ ...l, d: l.values.map((v, i) => `${i ? 'L' : 'M'}${cx(i).toFixed(1)},${y(Number(v) || 0).toFixed(1)}`).join(' ') })));
const hover = ref(null);
const tipLeft = computed(() => (hover.value === null ? 0 : Math.min(Math.max(cx(hover.value), 120), W.value - 120)));
</script>

<template>
  <div ref="box" class="tc">
    <svg :width="W" :height="height" :viewBox="`0 0 ${W} ${height}`" role="img" :aria-label="ariaLabel" @mouseleave="hover = null">
      <g v-for="tk in scale.ticks" :key="tk">
        <line :x1="AX" :x2="W" :y1="y(tk)" :y2="y(tk)" :class="tk === 0 ? 'base' : 'grid'" />
        <text :x="AX - 8" :y="y(tk) + 4" text-anchor="end" class="axis">{{ short(tk) }}</text>
      </g>
      <rect v-if="hover !== null" :x="AX + slot * hover + 1" :y="TOP" :width="Math.max(2, slot - 2)" :height="plotH" class="hl" rx="4" />
      <rect v-for="b in bars" :key="`b${b.i}`" :x="b.x" :y="b.y" :width="bw" :height="b.h" rx="3" :style="{ fill: bar.color }" class="bar" />
      <path v-for="p in paths" :key="p.key" :d="p.d" :style="{ stroke: p.color }" class="line" />
      <template v-for="p in paths" :key="`d${p.key}`">
        <circle v-if="hover !== null || n === 1" :cx="cx(hover ?? 0)" :cy="y(Number(p.values[hover ?? 0]) || 0)" r="4" :style="{ fill: p.color }" class="dot" />
      </template>
      <g v-for="(lb, i) in labels" :key="`l${i}`">
        <rect :x="AX + slot * i" y="0" :width="slot" :height="height" fill="transparent" @mouseenter="hover = i" />
        <text v-if="i % every === 0" :x="cx(i)" :y="height - 6" text-anchor="middle" class="axis">{{ lb }}</text>
      </g>
    </svg>
    <div v-if="hover !== null" class="tip" :style="{ left: `${tipLeft}px` }">
      <div class="tip-h">{{ labels[hover] }}</div>
      <div class="tip-r"><i :style="{ background: bar.color }" /><span>{{ bar.label }}</span><b class="num">{{ fmt(bar.values[hover] || 0) }}</b></div>
      <div v-for="e in extra" :key="e.key" class="tip-r sub"><i /><span>{{ e.label }}</span><b class="num">{{ fmt(e.values[hover] || 0) }}</b></div>
      <div v-for="l in lines" :key="l.key" class="tip-r"><i class="ln" :style="{ background: l.color }" /><span>{{ l.label }}</span>
        <b class="num" :class="{ 'text-error': (l.values[hover] || 0) < 0 }">{{ fmt(l.values[hover] || 0) }}</b></div>
    </div>
    <div class="legend">
      <span><i :style="{ background: bar.color }" />{{ bar.label }}</span>
      <span v-for="l in lines" :key="l.key"><i class="ln" :style="{ background: l.color }" />{{ l.label }}</span>
    </div>
  </div>
</template>

<style scoped>
.tc { position: relative; width: 100%; }
svg { display: block; overflow: visible; }
.grid { stroke: var(--c-border); stroke-width: 1; stroke-dasharray: 2 4; }
.base { stroke: var(--c-border-strong); stroke-width: 1; }
.axis { font-size: 12px; fill: var(--c-faint); font-variant-numeric: tabular-nums; }
.hl { fill: var(--c-hover); }
.bar { opacity: 0.8; } /* เดิม 0.32 จางเกิน (เจ้าของ 2026-12-08) — เส้นกำไรใช้สีอื่นที่ไม่ใช่สีแท่ง จึงยังเห็นเส้นบนแท่ง */
.line { fill: none; stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
.dot { stroke: var(--c-surface); stroke-width: 2; }
.tip {
  position: absolute; top: 0; transform: translateX(-50%); pointer-events: none; z-index: 2; min-width: 230px;
  background: var(--c-surface); border: 1px solid var(--c-border-strong); border-radius: var(--r-sm); box-shadow: var(--shadow-overlay);
  padding: 8px 10px; font-size: var(--fs-xs);
}
.tip-h { font-weight: 700; margin-bottom: 4px; }
.tip-r { display: flex; align-items: center; gap: 6px; white-space: nowrap; line-height: 1.7; }
.tip-r b { margin-left: auto; padding-left: 12px; }
.tip-r.sub { color: var(--c-muted); }
.tip-r i, .legend i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; flex: none; }
.tip-r.sub i { background: transparent; }
.tip-r i.ln, .legend i.ln { height: 3px; border-radius: 2px; width: 14px; }
.legend { display: flex; gap: var(--sp-4); flex-wrap: wrap; font-size: var(--fs-xs); color: var(--c-muted); margin-top: var(--sp-2); }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
.legend span:first-child i { opacity: 0.8; }
</style>
