<script setup>
// การ์ดตัวเลขหลักของรายงาน: ไอคอน + ชื่อ + ตัวเลข + (เส้นแนวโน้ม) + (แถบสัดส่วน %)
// progress = { pct: 0–100, text } เช่น "ອັດຕາກຳໄລ 27.9%" · ค่าเป็นสัดส่วนจากข้อมูลจริงเท่านั้น
import Spark from './Spark.vue';

const props = defineProps({
  label: { type: String, required: true },
  value: { type: String, required: true },
  icon: { type: String, default: '' },
  tone: { type: String, default: 'navy' }, // navy | primary | success | violet | warning | error
  sub: { type: String, default: '' },
  valueClass: { type: String, default: '' },
  spark: { type: Array, default: null },
  progress: { type: Object, default: null },
});
const color = (t) => `var(--c-${t === 'primary' ? 'primary' : t})`;
</script>

<template>
  <div class="kpi card">
    <div class="kpi-top">
      <span v-if="icon" class="kpi-ic" :class="`tone-${tone}`"><v-icon :icon="icon" size="18" /></span>
      <span class="kpi-label clamp2" :title="label">{{ label }}</span>
      <div v-if="spark && spark.length > 1" class="kpi-spark"><Spark :values="spark" :color="color(tone)" /></div>
    </div>
    <div class="kpi-mid">
      <div class="min-w-0">
        <div class="kpi-num" :class="valueClass">{{ value }}</div>
        <div v-if="sub" class="kpi-sub2 clamp1">{{ sub }}</div>
        <slot />
      </div>
    </div>
    <div v-if="progress" class="kpi-prog">
      <div v-if="progress.pct === null" class="kpi-track none" />
      <div v-else class="kpi-track" role="progressbar" :aria-valuenow="Math.round(progress.pct)" aria-valuemin="0" aria-valuemax="100" :aria-label="progress.text">
        <div class="kpi-fill" :style="{ width: `${Math.max(0, Math.min(100, progress.pct))}%`, background: color(progress.tone || tone) }" />
      </div>
      <div class="kpi-prog-text">{{ progress.text }}</div>
    </div>
  </div>
</template>

<style scoped>
.kpi { padding: var(--sp-4); display: flex; flex-direction: column; gap: var(--sp-2); min-width: 0; }
.kpi-top { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; }
.kpi-ic { width: 30px; height: 30px; border-radius: var(--r-sm); display: inline-flex; align-items: center; justify-content: center; flex: none; }
.tone-navy { background: var(--c-navy-soft); color: var(--c-navy); }
.tone-primary { background: var(--c-primary-soft); color: var(--c-primary-text); }
.tone-success { background: var(--c-success-soft); color: var(--c-success); }
.tone-violet { background: var(--c-violet-soft); color: var(--c-violet); }
.tone-warning { background: var(--c-warning-soft); color: var(--c-warning); }
.tone-error { background: var(--c-error-soft); color: var(--c-error); }
.kpi-mid { min-height: 44px; }
.kpi-num { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.3; white-space: nowrap; }
.kpi-sub2 { font-size: var(--fs-xs); color: var(--c-muted); font-variant-numeric: tabular-nums; }
.kpi-spark { margin-left: auto; flex: 0 1 84px; min-width: 48px; height: 30px; }
.kpi-spark :deep(.spark) { height: 30px; }
.kpi-prog { margin-top: auto; }
.kpi-track { height: 6px; border-radius: 3px; background: var(--c-surface-2); overflow: hidden; border: 1px solid var(--c-border); }
.kpi-track.none { background: none; border-color: transparent; }
.kpi-fill { height: 100%; border-radius: 3px; transition: width 0.4s ease; }
.kpi-prog-text { font-size: var(--fs-xs); color: var(--c-muted); margin-top: 4px; font-variant-numeric: tabular-nums; }
.min-w-0 { min-width: 0; }
.clamp2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-width: 0; flex: 1 1 auto; line-height: 1.35; }
.clamp1 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 560px) { /* 2 การ์ดต่อแถว: ตัดเส้นแนวโน้ม ตัวเลขเล็กลง ตัดบรรทัดได้แทนล้น */
  .kpi { padding: var(--sp-3); }
  .kpi-spark { display: none; }
  .kpi-num { font-size: 17px; white-space: normal; overflow-wrap: anywhere; }
  .kpi-sub2.clamp1 { white-space: normal; overflow-wrap: anywhere; } /* ยอดในบรรทัดรองเห็นครบ (เดิม "ເງິນສົດ 1,534,957.50 TH…") */
  .kpi-mid { min-height: 0; }
}
</style>
