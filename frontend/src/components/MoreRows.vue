<script setup>
// แถวท้ายตารางรายงานยาว: แสดงทีละชุด ไม่โหลดทั้งหมดลงหน้าจอ (Excel / พิมพ์ ยังได้ครบ)
defineProps({ shown: { type: Number, required: true }, total: { type: Number, required: true }, step: { type: Number, default: 50 } });
defineEmits(['more', 'all']);
</script>

<template>
  <div v-if="total > shown" class="more-rows no-print">
    <span class="small muted">{{ $t('rep.shownOf', { n: shown.toLocaleString('en-US'), t: total.toLocaleString('en-US') }) }}</span>
    <v-btn variant="tonal" size="small" prepend-icon="mdi-chevron-down" @click="$emit('more')">{{ $t('rep.showMore', { n: Math.min(step, total - shown) }) }}</v-btn>
    <v-btn variant="text" size="small" @click="$emit('all')">{{ $t('rep.showAll') }}</v-btn>
  </div>
</template>

<style scoped>
.more-rows { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-4); border-top: 1px solid var(--c-border); }
.more-rows .muted { margin-right: auto; }
@media (max-width: 599px) {
  .more-rows { flex-wrap: wrap; }
  .more-rows .muted { width: 100%; }
  .more-rows .v-btn { min-height: 40px; flex: 1; }
}
</style>
