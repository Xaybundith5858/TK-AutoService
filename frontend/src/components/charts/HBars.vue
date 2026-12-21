<script setup>
// แถบแนวนอนจัดอันดับ เช่น สินค้าขายดี 10 อันดับ / ยอดต่อพนักงาน / ต่อ supplier
// rows: [{ key, label, sub?, value (ตัวเลขใช้วัดความยาว), text (ข้อความที่แสดง), tone? }] เรียงมาแล้ว
// ความยาวเทียบกับแถวที่มากที่สุด · ค่าติดลบ = แถบสีแดงยาวตามขนาด (เช่น กำไรติดลบ)
import { computed } from 'vue';

const props = defineProps({
  rows: { type: Array, required: true },
  limit: { type: Number, default: 10 },
  tone: { type: String, default: 'navy' },
  rank: { type: Boolean, default: false },
  emptyText: { type: String, default: '' },
});
const shown = computed(() => props.rows.slice(0, props.limit));
const max = computed(() => Math.max(1, ...shown.value.map((r) => Math.abs(Number(r.value) || 0))));
const w = (r) => { const v = Math.abs(Number(r.value) || 0); return v ? `${Math.max(1.5, (v / max.value) * 100)}%` : '0%'; };
const col = (r) => `var(--c-${(Number(r.value) < 0 ? 'error' : r.tone || props.tone)})`;
</script>

<template>
  <div v-if="shown.length" class="hb">
    <div v-for="(r, i) in shown" :key="r.key ?? i" class="hb-row">
      <div class="hb-top">
        <span v-if="rank" class="hb-rank">{{ i + 1 }}</span>
        <span class="hb-label clamp1" :title="r.label">{{ r.label }}</span>
        <span v-if="r.sub" class="hb-sub clamp1">{{ r.sub }}</span>
        <span class="hb-val num">{{ r.text }}</span>
      </div>
      <div class="hb-track"><div class="hb-fill" :style="{ width: w(r), background: col(r) }" /></div>
    </div>
  </div>
  <div v-else class="text-center muted py-6">{{ emptyText }}</div>
</template>

<style scoped>
.hb { display: flex; flex-direction: column; gap: 10px; container-type: inline-size; }
.hb-top { display: flex; align-items: baseline; gap: var(--sp-2); min-width: 0; font-size: var(--fs-sm); }
.hb-rank { width: 18px; flex: none; color: var(--c-faint); font-size: var(--fs-xs); font-variant-numeric: tabular-nums; }
.hb-label { min-width: 0; flex: 0 1 auto; }
.hb-sub { color: var(--c-muted); font-size: var(--fs-xs); flex: 0 1 auto; min-width: 0; }
.hb-val { margin-left: auto; padding-left: var(--sp-3); font-weight: 600; flex: none; }
.hb-track { height: 8px; border-radius: 4px; background: var(--c-surface-2); margin-top: 4px; overflow: hidden; }
.hb-fill { height: 100%; border-radius: 4px; opacity: 0.85; transition: width 0.4s ease; }
.clamp1 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* กล่องแคบ (มือถือ): บรรทัดรองลงบรรทัดใหม่ ชื่อได้ที่เต็ม (เดิมชื่อผู้ขายเหลือ "Import…") */
@container (max-width: 420px) {
  .hb-top { flex-wrap: wrap; row-gap: 0; }
  .hb-label { flex: 1 1 0; white-space: normal; overflow-wrap: anywhere; } /* ชื่อสินค้าเต็ม (เดิม "AVIRAX AX066(YA061) 20x9…") */
  .hb-sub { order: 3; flex: 1 1 100%; padding-left: 26px; }
  .hb-top:not(:has(.hb-rank)) .hb-sub { padding-left: 0; }
}
</style>
