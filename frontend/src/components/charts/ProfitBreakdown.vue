<script setup>
// "ขายได้ 100 เงินไปไหนบ้าง" — แถบเดียว 100% แบ่ง ต้นทุนสินค้า / ค่าใช้จ่ายร้าน / กำไรสุทธิ (แทนกราฟน้ำตกที่อ่านเป็นติดลบได้)
// ฐาน = รายรับทั้งหมด (ยอดขาย + รายรับอื่น) ⇒ ต้นทุน + ค่าใช้จ่าย + กำไรสุทธิ = ฐานพอดี
// ขาดทุน: ฐาน = ต้นทุน + ค่าใช้จ่าย, มีเส้นบอกตำแหน่งรายรับ, ส่วนเกินเป็นแถบลายสีแดง — ไม่มีแถบกำไร
// ตัวเลขเงินมาจาก server ทั้งหมด (หน่วยย่อยของสกุล) · % ใช้แสดงผลเท่านั้น
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

const props = defineProps({
  revenue: { type: Number, required: true },
  cost: { type: Number, required: true },
  expenses: { type: Number, required: true },
  other: { type: Number, default: 0 }, // รายรับอื่น + มัดจำที่ริบ
  net: { type: Number, required: true },
  fmt: { type: Function, required: true },
  sym: { type: String, default: '฿' },
});
const { t } = useI18n();
const pct2 = (a, z) => (z > 0 ? Math.round((a * 10000) / z) / 100 : 0);
const fix2 = (v) => v.toFixed(2);

const income = computed(() => props.revenue + props.other);
const loss = computed(() => props.net < 0);
const base = computed(() => (loss.value ? props.cost + props.expenses : income.value));
const segs = computed(() => {
  const list = [
    { key: 'cost', label: t('rep.cogs'), value: props.cost, tone: 'navy' },
    { key: 'exp', label: t('rep.expenses'), value: props.expenses, tone: 'violet' },
  ];
  if (!loss.value) list.push({ key: 'net', label: t('rep.netProfit'), value: props.net, tone: 'success' });
  return list.filter((s) => s.value > 0).map((s) => ({
    ...s,
    w: pct2(s.value, base.value), // ความกว้างแถบ
    p: pct2(s.value, income.value), // % ของรายรับ
  }));
});
// ขาดทุน: ตำแหน่งรายรับบนแถบ และส่วนที่จ่ายเกิน
const mark = computed(() => (loss.value && base.value > 0 ? pct2(Math.max(0, income.value), base.value) : null));
const keep = computed(() => pct2(Math.max(0, props.net), income.value));
</script>

<template>
  <div class="pb">
    <div class="pb-head">
      <div v-if="!loss" class="pb-big">{{ $t('rep.bd.headline', { s: sym, v: fix2(keep) }) }}</div>
      <div v-else class="pb-big text-error">{{ $t('rep.bd.loss', { v: fmt(-net) }) }}</div>
      <div class="pb-base small muted">
        {{ $t('rep.bd.base', { v: fmt(income) }) }}
        <template v-if="other"> · {{ $t('rep.bd.baseOther', { a: fmt(revenue), b: fmt(other) }) }}</template>
      </div>
    </div>

    <div class="pb-bar" role="img" :aria-label="segs.map((s) => `${s.label} ${s.p}%`).join(', ')">
      <div v-for="s in segs" :key="s.key" class="pb-seg" :class="`t-${s.tone}`" :style="{ width: `${s.w}%` }" :title="`${s.label} · ${fmt(s.value)} · ${s.p}%`">
        <span v-if="s.w >= 14" class="pb-in">{{ s.label }} <b>{{ s.p }}%</b></span>
      </div>
      <div v-if="mark !== null" class="pb-over" :style="{ left: `${mark}%` }" />
      <div v-if="mark !== null" class="pb-mark" :style="{ left: `${mark}%` }"><span>{{ $t('rep.bd.incomeMark') }}</span></div>
    </div>

    <div class="pb-legend">
      <div v-for="s in segs" :key="s.key" class="pb-item">
        <div class="pb-name"><i :class="`t-${s.tone}`" />{{ s.label }}</div>
        <div class="pb-amt num" :class="{ 'text-success': s.key === 'net' }">{{ fmt(s.value) }}</div>
        <div class="pb-pct small">
          <b class="num">{{ s.p }}%</b>
          <span class="muted">· {{ $t(s.key === 'net' ? 'rep.bd.per100Keep' : 'rep.bd.per100Spend', { s: sym, v: fix2(s.p) }) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pb-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-1) var(--sp-4); margin-bottom: var(--sp-4); }
.pb-big { font-size: var(--fs-lg); font-weight: 700; line-height: 1.5; }
.pb-bar { position: relative; display: flex; gap: 2px; height: 40px; border-radius: var(--r-sm); overflow: visible; background: var(--c-surface-2); }
.pb-seg { position: relative; display: flex; align-items: center; min-width: 3px; overflow: hidden; transition: width 0.4s ease; }
.pb-seg:first-child { border-radius: var(--r-sm) 0 0 var(--r-sm); }
.pb-seg:last-of-type { border-radius: 0 var(--r-sm) var(--r-sm) 0; }
.pb-seg:only-of-type { border-radius: var(--r-sm); }
.pb-in { padding: 0 10px; color: var(--c-surface); font-weight: 600; font-size: var(--fs-xs); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.t-navy { background: var(--c-navy); }
.t-violet { background: var(--c-violet); }
.t-success { background: var(--c-success); }
/* ขาดทุน: ส่วนที่จ่ายเกินรายรับ เป็นลายทับ + เส้นบอกรายรับ */
.pb-over { position: absolute; top: 0; bottom: 0; right: 0; border-radius: 0 var(--r-sm) var(--r-sm) 0; pointer-events: none;
  background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--c-error) 55%, transparent) 0 4px, transparent 4px 8px); }
.pb-mark { position: absolute; top: -6px; bottom: -6px; width: 2px; background: var(--c-error); transform: translateX(-1px); }
.pb-mark span { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); margin-top: 2px; font-size: var(--fs-xs); color: var(--c-error); white-space: nowrap; }
.pb-legend { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: var(--sp-3) var(--sp-4); margin-top: var(--sp-5); }
.pb-item { min-width: 0; padding-left: var(--sp-3); border-left: 1px solid var(--c-border); }
.pb-name { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); color: var(--c-muted); }
.pb-name i { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.pb-amt { font-size: var(--fs-lg); font-weight: 700; margin: 2px 0; text-align: left; }
.pb-pct { display: flex; flex-wrap: wrap; gap: 4px; }
</style>
