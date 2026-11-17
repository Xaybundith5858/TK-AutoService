<script setup>
// กราฟน้ำตก (waterfall) สำหรับงบกำไร-ขาดทุน: ยอดขาย → −ต้นทุน → กำไรขั้นต้น → +รายรับอื่น → −ค่าใช้จ่าย → กำไรสุทธิ
// steps: [{ label, value (ขนาดเป็นบวก ยกเว้น total ที่ติดลบได้), kind: 'total' | 'up' | 'down', text, tone? }]
// ชื่อแท่งเป็น HTML ใต้กราฟ (อักษรลาวตัดบรรทัดได้) ความกว้างช่องเท่ากับแท่ง
import { computed, ref, onMounted, onBeforeUnmount } from 'vue';

const props = defineProps({
  steps: { type: Array, required: true },
  height: { type: Number, default: 240 },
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

const TOP = 26; // ที่ว่างให้ตัวเลขบนแท่ง
const BOT = 8;
const bars = computed(() => {
  let run = 0;
  const out = props.steps.map((s) => {
    let a; let b;
    if (s.kind === 'total') { a = 0; b = s.value; run = s.value; } else if (s.kind === 'up') { a = run; b = run + s.value; run = b; } else { a = run; b = run - s.value; run = b; }
    return { ...s, a, b };
  });
  const lo = Math.min(0, ...out.flatMap((x) => [x.a, x.b]));
  const hi = Math.max(1, ...out.flatMap((x) => [x.a, x.b]));
  const H = props.height - TOP - BOT;
  const y = (v) => TOP + ((hi - v) / (hi - lo)) * H;
  const slot = W.value / out.length;
  const bw = Math.min(72, slot * 0.56);
  const full = out.every((x) => String(x.text || '').length * 7.4 + 10 <= slot); // ~7.4px ต่ออักษรที่ 12px
  return {
    zero: y(0),
    list: out.map((x, i) => {
      const top = Math.min(y(x.a), y(x.b));
      const h = Math.max(2, Math.abs(y(x.a) - y(x.b)));
      const neg = x.kind === 'total' ? x.b < 0 : x.kind === 'down';
      const tone = x.tone || (x.kind === 'total' ? (x.b < 0 ? 'error' : 'navy') : x.kind === 'up' ? 'success' : 'error');
      // ตัวเลขเต็มบนแท่ง (เช่น ฿190,866.66) ถ้าช่องกว้างพอ · จอแคบใช้ตัวย่อ (191K) — ทุกแท่งใช้แบบเดียวกัน
      return { ...x, label2: full ? x.text : x.short, i, cx: slot * i + slot / 2, x: slot * i + (slot - bw) / 2, bw, top, h, end: y(x.b), neg, tone, labelY: x.kind === 'total' && x.b < 0 ? top + h + 16 : top - 8 };
    }),
  };
});
const hover = ref(null);
</script>

<template>
  <div ref="box" class="wf">
    <svg :width="W" :height="height" :viewBox="`0 0 ${W} ${height}`" role="img" :aria-label="ariaLabel" @mouseleave="hover = null">
      <line :x1="0" :x2="W" :y1="bars.zero" :y2="bars.zero" class="base" />
      <!-- เส้นต่อระหว่างแท่ง -->
      <line v-for="b in bars.list.slice(0, -1)" :key="`c${b.i}`" :x1="b.x + b.bw" :x2="bars.list[b.i + 1].x" :y1="b.end" :y2="b.end" class="conn" />
      <g v-for="b in bars.list" :key="b.i" @mouseenter="hover = b.i">
        <rect :x="b.cx - W / bars.list.length / 2" y="0" :width="W / bars.list.length" :height="height" fill="transparent" />
        <rect :x="b.x" :y="b.top" :width="b.bw" :height="b.h" rx="4" :class="['bar', `t-${b.tone}`, { total: b.kind === 'total', dim: hover !== null && hover !== b.i }]" />
        <text :x="b.cx" :y="b.labelY" text-anchor="middle" class="val" :class="{ strong: b.kind === 'total' }">{{ b.kind === 'down' ? '−' : b.kind === 'up' ? '+' : '' }}{{ b.label2 }}</text>
      </g>
    </svg>
    <div class="labels" :style="{ gridTemplateColumns: `repeat(${bars.list.length}, 1fr)` }">
      <div v-for="b in bars.list" :key="b.i" class="lb" :class="{ on: hover === b.i, strong: b.kind === 'total' }">{{ b.label }}</div>
    </div>
    <div class="tip" :class="{ show: hover !== null }">
      <template v-if="hover !== null">{{ bars.list[hover].label }} · <b class="num">{{ bars.list[hover].text }}</b></template>
    </div>
  </div>
</template>

<style scoped>
.wf { position: relative; width: 100%; }
svg { display: block; overflow: visible; }
.base { stroke: var(--c-border-strong); stroke-width: 1; }
.conn { stroke: var(--c-faint); stroke-width: 1; stroke-dasharray: 3 3; }
.bar { transition: opacity 0.15s; }
.bar.dim { opacity: 0.45; }
.t-navy { fill: var(--c-navy); }
.t-success { fill: var(--c-success); }
.t-error { fill: var(--c-error); }
.t-primary { fill: var(--c-primary); }
.bar:not(.total) { fill-opacity: 0.75; }
.val { font-size: 12px; fill: var(--c-muted); font-variant-numeric: tabular-nums; }
.val.strong { fill: var(--c-text); font-weight: 700; }
.labels { display: grid; margin-top: 6px; }
.lb { font-size: var(--fs-xs); color: var(--c-muted); text-align: center; padding: 0 4px; line-height: 1.4; }
.lb.strong { color: var(--c-text); font-weight: 600; }
.lb.on { color: var(--c-primary-text); }
.tip { min-height: 22px; margin-top: 6px; font-size: var(--fs-xs); color: var(--c-muted); text-align: center; opacity: 0; transition: opacity 0.15s; }
.tip.show { opacity: 1; }
</style>
