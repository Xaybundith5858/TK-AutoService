<script setup>
// แถบสรุปเหนือตาราง: นับจำนวนจาก API รายการเดิม (limit=1 → count) ไม่มีตัวเลขสมมติ
// items: [{ label, icon, tone, endpoint, params, filter? }] · กดแล้ว emit('pick', filter) เพื่อกรองตาราง
import { onMounted, ref } from 'vue';
import api from '../api';

const props = defineProps({ items: { type: Array, required: true }, active: { type: String, default: '' } });
const emit = defineEmits(['pick']);
const values = ref({});

async function load() {
  const res = await Promise.allSettled(props.items.map((i) => api.get(i.endpoint, { ...i.params, page: 1, limit: 1 })));
  const v = {};
  props.items.forEach((i, k) => {
    const r = res[k];
    if (r.status !== 'fulfilled') { v[i.key] = null; return; }
    const d = r.value;
    v[i.key] = typeof d?.count === 'number' ? d.count : Array.isArray(d) ? d.length : Array.isArray(d?.rows) ? d.rows.length : null;
  });
  values.value = v;
}
onMounted(load);
defineExpose({ reload: load });
</script>

<template>
  <div class="stat-strip">
    <button
      v-for="i in items" :key="i.key" type="button" class="stat st-btn" :class="{ on: active && active === i.key }" :aria-pressed="i.filter ? String(!!active && active === i.key) : undefined"
      :disabled="!i.filter" @click="emit('pick', i.key === active ? null : i)"
    >
      <span class="ic-tile" :class="`tone-${i.tone || 'neutral'}`"><v-icon :icon="i.icon" /></span>
      <span class="st-txt">
        <span class="stat-label">{{ i.label }}</span>
        <span class="stat-value">
          <v-progress-circular v-if="!(i.key in values)" indeterminate size="16" width="2" />
          <template v-else>{{ values[i.key] === null ? '–' : values[i.key].toLocaleString('en-US') }}</template>
        </span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.st-btn { text-align: left; transition: border-color 0.15s, background 0.15s; }
.st-btn:not(:disabled):hover { border-color: var(--c-border-strong); }
.st-btn:disabled { cursor: default; }
.st-btn.on { border-color: var(--c-text); box-shadow: inset 0 0 0 1px var(--c-text); }
.st-btn:focus-visible { outline: 2px solid var(--c-primary); outline-offset: 1px; }
.st-txt { display: flex; flex-direction: column; min-width: 0; }
/* มือถือ: แถวเดียวเลื่อนข้าง (UX A1) — เห็นรายการตั้งแต่จอแรก แทน 3 แถว 2 คอลัมน์ */
@media (max-width: 600px) {
  .stat-strip { display: flex; gap: var(--sp-2); overflow-x: auto; scroll-snap-type: x proximity; scrollbar-width: none; margin-inline: calc(-1 * var(--sp-4)); padding: 0 var(--sp-4) 2px; }
  .stat-strip::-webkit-scrollbar { display: none; }
  .st-btn { flex: 0 0 auto; scroll-snap-align: start; padding: var(--sp-2) var(--sp-3); gap: var(--sp-2); min-height: 52px; max-width: 70vw; }
  .st-btn .ic-tile { width: 28px; height: 28px; border-radius: 8px; }
  .st-btn .stat-value { font-size: var(--fs-md); }
  .st-btn .stat-label { line-height: 1.35; white-space: nowrap; }
}
</style>
